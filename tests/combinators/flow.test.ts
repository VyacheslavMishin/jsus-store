import { describe, expect, it } from 'vitest';
import {
  IteratorKind,
  StdArray,
  StdSet,
  StdArrayRandomAccessIterator,
  TakeWhileIterator,
  DropWhileIterator,
  ChainIterator,
  takeWhile,
  dropWhile,
  chain,
  tap,
  inspect
} from '../../src';
import type { CombinatorSource, IForwardIterator } from '../../src';

describe('takeWhile & TakeWhileIterator', () => {
  it('yields elements while predicate holds and stops immediately on first false', () => {
    let reads = 0;
    function* stream(): Generator<number> {
      const items = Array.of(1, 2, 3, 10, 4, 5);
      for (const item of items) {
        reads++;
        yield item;
      }
    }

    const prefix = takeWhile(stream(), (n) => n < 5)
      .collect(StdArray)
      .toArray();

    expect(prefix).toEqual(Array.of(1, 2, 3));
    // Stops right at 10 without pulling 4 and 5
    expect(reads).toBe(4);
  });

  it('narrows prefix type with a type guard and supports reset()', () => {
    const mixed = Array.of<number | string>(10, 20, 'stop', 30);

    const nums = takeWhile(mixed, (x): x is number => typeof x === 'number')
      .map((n) => n + 1)
      .collect(StdArray)
      .toArray();
    expect(nums).toEqual(Array.of(11, 21));

    const it = new TakeWhileIterator(new StdArrayRandomAccessIterator(Array.of(1, 2, 5, 3)), (x) => x < 4);
    const step1 = it.next();
    expect(step1).toEqual({ value: 1, done: false });
    const step2 = it.next();
    expect(step2).toBe(step1);
    expect(step2).toEqual({ value: 2, done: false });
    expect(it.next().done).toBe(true);

    it.reset();
    expect(it.index).toBe(0);
    expect(Array.from(it)).toEqual(Array.of(1, 2));
  });
});

describe('dropWhile & DropWhileIterator', () => {
  it('skips only the leading prefix matching predicate and stops invoking predicate afterwards', () => {
    let predicateCalls = 0;
    const data = Array.of(1, 2, 3, 10, 1, 2);

    const rest = dropWhile(data, (n) => {
      predicateCalls++;
      return n < 5;
    })
      .collect(StdArray)
      .toArray();

    expect(rest).toEqual(Array.of(10, 1, 2));
    // Called for 1, 2, 3 (true) and 10 (false); never called for trailing 1 and 2
    expect(predicateCalls).toBe(4);
  });

  it('supports reset() and handles streams where all elements match predicate', () => {
    const it = new DropWhileIterator(new StdArrayRandomAccessIterator(Array.of(1, 2, 3)), (x) => x < 10);
    expect(it.next().done).toBe(true);

    it.reset();
    expect(it.index).toBe(0);
    expect(it.next().done).toBe(true);
  });
});

describe('chain & ChainIterator', () => {
  it('concatenates multiple heterogeneous sources lazily without copying', () => {
    const first = new StdArray<number | string>();
    first.push(1, 2);

    const second = Array.of<number | string>();
    const third = Array.of<number | string>('a', 'b');

    const fourth = new StdSet<number | string>();
    fourth.add(true as unknown as string).add('end');

    const combined = chain<readonly CombinatorSource<number | string>[]>(
      first,
      second,
      third,
      fourth
    )
      .collect(StdArray)
      .toArray();

    expect(combined).toEqual(Array.of<unknown>(1, 2, 'a', 'b', true, 'end'));
  });

  it('handles empty chain() and supports reset() on ChainIterator', () => {
    expect(chain().collect(StdArray).toArray()).toEqual(Array.of());

    const it = new ChainIterator<number>(
      Array.of<IForwardIterator<number>>(
        new StdArrayRandomAccessIterator(Array.of(10, 20)),
        new StdArrayRandomAccessIterator(Array.of(30))
      )
    );

    expect(Array.from(it)).toEqual(Array.of(10, 20, 30));
    it.reset();
    expect(it.index).toBe(0);
    expect(Array.from(it)).toEqual(Array.of(10, 20, 30));
  });
});

describe('tap & inspect', () => {
  it('executes side effects lazily per pulled element and preserves RandomAccess capability', () => {
    expect(inspect).toBe(tap);

    const observed = Array.of<string>();
    const arr = new StdArray<number>();
    arr.push(10, 20, 30, 40);

    const pipeline = inspect(arr, (val, idx) => {
      observed.push(`${idx}:${val}`);
    });

    // Preserves O(1) RandomAccess capability
    expect(pipeline.iterator().kind).toBe(IteratorKind.RandomAccess);

    // Nothing executed before consumption
    expect(observed).toEqual(Array.of());

    const taken = pipeline.take(2).collect(StdArray).toArray();
    expect(taken).toEqual(Array.of(10, 20));
    expect(observed).toEqual(Array.of('0:10', '1:20'));
  });
});
