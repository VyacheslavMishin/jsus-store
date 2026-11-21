import { describe, expect, it } from 'vitest';
import {
  IteratorKind,
  StdArray,
  StdArrayRandomAccessIterator,
  HashJoinIterator,
  innerJoin,
  leftJoin
} from '../../src';

interface User {
  readonly id: number;
  readonly name: string;
}

interface Order {
  readonly orderId: string;
  readonly userId: number;
  readonly amount: number;
}

describe('HashJoinIterator', () => {
  it('reuses a single IteratorStep object and rebuilds index cleanly on reset()', () => {
    const users = Array.of<User>(
      { id: 1, name: 'Alice' },
      { id: 2, name: 'Bob' }
    );
    const orders = new StdArray<Order>();
    orders.push(
      { orderId: 'o1', userId: 1, amount: 100 },
      { orderId: 'o2', userId: 1, amount: 250 }
    );

    const it = new HashJoinIterator<User, Order, number, string>(
      new StdArrayRandomAccessIterator(users),
      orders.randomAccess(),
      (u) => u.id,
      (o) => o.userId,
      (u, o) => `${u.name}:${o.orderId}`,
      false
    );

    expect(it.kind).toBe(IteratorKind.Forward);
    expect(it.index).toBe(0);

    const step1 = it.next();
    expect(step1).toEqual({ value: 'Alice:o1', done: false });
    expect(it.index).toBe(1);

    const step2 = it.next();
    expect(step2).toBe(step1);
    expect(step2).toEqual({ value: 'Alice:o2', done: false });
    expect(it.index).toBe(2);

    const doneStep = it.next();
    expect(doneStep).toBe(step1);
    expect(doneStep).toEqual({ value: undefined, done: true });

    // Mutate right collection and verify reset() rebuilds the index
    orders.push({ orderId: 'o3', userId: 2, amount: 500 });
    it.reset();
    expect(it.index).toBe(0);
    expect(Array.from(it)).toEqual(Array.of('Alice:o1', 'Alice:o2', 'Bob:o3'));
  });
});

describe('innerJoin', () => {
  it('performs 1-to-many relational join and omits unmatched records', () => {
    const users = Array.of<User>(
      { id: 1, name: 'Alice' },
      { id: 2, name: 'Bob' },
      { id: 3, name: 'Charlie' }
    );

    const orders = Array.of<Order>(
      { orderId: 'A1', userId: 1, amount: 50 },
      { orderId: 'A2', userId: 1, amount: 75 },
      { orderId: 'C1', userId: 3, amount: 120 },
      { orderId: 'X1', userId: 99, amount: 999 }
    );

    const joined = innerJoin(
      users,
      orders,
      (u) => u.id,
      (o) => o.userId,
      (u, o) => `${u.name}->${o.orderId}(${o.amount})`
    )
      .collect(StdArray)
      .toArray();

    expect(joined).toEqual(
      Array.of(
        'Alice->A1(50)',
        'Alice->A2(75)',
        'Charlie->C1(120)'
      )
    );
  });

  it('evaluates left stream lazily and stops early with take()', () => {
    let leftReads = 0;
    function* leftStream(): Generator<User> {
      const list = Array.of<User>(
        { id: 1, name: 'Alice' },
        { id: 2, name: 'Bob' },
        { id: 3, name: 'Charlie' }
      );
      for (const item of list) {
        leftReads++;
        yield item;
      }
    }

    const orders = Array.of<Order>(
      { orderId: 'A1', userId: 1, amount: 10 },
      { orderId: 'A2', userId: 1, amount: 20 },
      { orderId: 'B1', userId: 2, amount: 30 }
    );

    const firstTwo = innerJoin(
      leftStream(),
      orders,
      (u) => u.id,
      (o) => o.userId,
      (u, o) => `${u.name}:${o.orderId}`
    )
      .take(2)
      .collect(StdArray)
      .toArray();

    expect(firstTwo).toEqual(Array.of('Alice:A1', 'Alice:A2'));
    // Both matches came from the very first left user (Alice); Bob & Charlie were never pulled
    expect(leftReads).toBe(1);
  });
});

describe('leftJoin', () => {
  it('preserves all left records, passing undefined when no right match exists', () => {
    const users = Array.of<User>(
      { id: 1, name: 'Alice' },
      { id: 2, name: 'Bob' },
      { id: 3, name: 'Charlie' }
    );

    const orders = Array.of<Order>(
      { orderId: 'A1', userId: 1, amount: 50 },
      { orderId: 'A2', userId: 1, amount: 75 }
    );

    const report = leftJoin(
      users,
      orders,
      (u) => u.id,
      (o) => o.userId,
      (u, o) => `${u.name}:${o ? o.orderId : 'NO_ORDERS'}`
    )
      .collect(StdArray)
      .toArray();

    expect(report).toEqual(
      Array.of(
        'Alice:A1',
        'Alice:A2',
        'Bob:NO_ORDERS',
        'Charlie:NO_ORDERS'
      )
    );
  });

  it('handles empty left and empty right collections properly', () => {
    const users = Array.of<User>({ id: 1, name: 'Alice' });
    const emptyOrders = Array.of<Order>();

    expect(
      innerJoin(users, emptyOrders, (u) => u.id, (o) => o.userId, (u, o) => `${u.id}:${o.orderId}`)
        .collect(StdArray)
        .toArray()
    ).toEqual(Array.of());

    expect(
      leftJoin(users, emptyOrders, (u) => u.id, (o) => o.userId, (u, o) => `${u.name}:${o ?? 'none'}`)
        .collect(StdArray)
        .toArray()
    ).toEqual(Array.of('Alice:none'));
  });
});
