import { describe, expect, it } from 'vitest';
import { StdError } from '../../../src/errors';
import {reverseComparator, sort, StdArray, StdRingDeque} from '../../../src';
import type { Comparator } from '../../../src/';

function createWrappedDeque<T>(items: T[]): StdRingDeque<T> {
  const deque = new StdRingDeque<T>({ initialCapacity: 8 });
  const dummy = undefined as unknown as T;
  deque.pushBack(dummy, dummy, dummy, dummy, dummy);
  deque.popFront();
  deque.popFront();
  deque.popFront();
  deque.popFront();
  deque.popFront();
  deque.pushBack(...items);
  return deque;
}

describe('algorithms/sorting: sort', () => {
  it('handles empty and single-element sequences without errors', () => {
    const emptyArr: number[] = [];
    const emptyStd = new StdArray<number>();
    const emptyDeque = new StdRingDeque<number>();

    sort(emptyArr);
    sort(emptyStd);
    sort(emptyDeque);

    expect(emptyArr).toEqual([]);
    expect(emptyStd.toArray()).toEqual([]);
    expect(emptyDeque.toArray()).toEqual([]);

    const singleDeque = createWrappedDeque(Array.of(99));
    sort(singleDeque);
    expect(singleDeque.toArray()).toEqual(Array.of(99));
  });

  it('sorts numbers numerically by default (avoiding JS string coercion)', () => {
    const source = Array.of(10, 2, -15, 100, 1, 0, -3, 25, 2);
    const expected = Array.of(-15, -3, 0, 1, 2, 2, 10, 25, 100);

    const arr = [...source];
    sort(arr);
    expect(arr).toEqual(expected);

    const stdArr = StdArray.from(source);
    sort(stdArr);
    expect(stdArr.toArray()).toEqual(expected);

    const deque = createWrappedDeque(source);
    sort(deque);
    expect(deque.toArray()).toEqual(expected);
  });

  it('sorts strings and supports reverseComparator', () => {
    const words = StdArray.of('delta', 'alpha', 'charlie', 'bravo');
    sort(words);
    expect(words.toArray()).toEqual(['alpha', 'bravo', 'charlie', 'delta']);

    sort(words, reverseComparator);
    expect(words.toArray()).toEqual(['delta', 'charlie', 'bravo', 'alpha']);
  });

  it('sorts arrays and deques of objects using a custom Comparator', () => {
    interface Task {
      readonly id: string;
      readonly priority: number;
    }

    const byPriority: Comparator<Task> = (a, b) => a.priority - b.priority;
    const tasks: Task[] = [
      { id: 'c', priority: 30 },
      { id: 'a', priority: 10 },
      { id: 'd', priority: 40 },
      { id: 'b', priority: 20 }
    ];

    const deque = createWrappedDeque(tasks);
    sort(deque, byPriority);

    expect(deque.toArray().map((t) => t.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('preserves reusable iterator validity when StdRingDeque is sorted mid-traversal', () => {
    const deque = createWrappedDeque(Array.of(40, 10, 50, 20, 30));
    const iter = deque.randomAccess();

    // Advance iterator partway through the unsorted deque
    expect(iter.next().value).toBe(40);
    expect(iter.next().value).toBe(10);

    // Sort in-place without invalidating buffer geometry
    sort(deque);

    // Remaining steps read cleanly without out-of-bounds errors
    const tail: number[] = [];
    let step = iter.next();
    while (!step.done) {
      tail.push(step.value);
      step = iter.next();
    }
    expect(tail.length).toBe(3);

    // Resetting traverses the entire sorted sequence cleanly
    iter.reset();
    const fullSorted: number[] = [];
    step = iter.next();
    while (!step.done) {
      fullSorted.push(step.value);
      step = iter.next();
    }
    expect(fullSorted).toEqual(Array.of(10, 20, 30, 40, 50));
  });

  it('stress-tests 50,000 pseudo-random and adversarial elements on wrapped StdRingDeque', () => {
    const n = 50_000;
    const randomSource: number[] = new Array(n);
    const adversarialSource: number[] = new Array(n);

    // Deterministic LCG PRNG for reproducible stress testing
    let seed = 123456789;
    for (let i = 0; i < n; i++) {
      seed = (1664525 * seed + 1013904223) | 0;
      randomSource[i] = seed;
      adversarialSource[i] = i % 2 === 0 ? i : n - i;
    }

    const expectedRandom = [...randomSource].sort((a, b) => a - b);
    const randomDeque = createWrappedDeque(randomSource);
    sort(randomDeque);
    expect(randomDeque.toArray()).toEqual(expectedRandom);

    const expectedAdversarial = [...adversarialSource].sort((a, b) => a - b);
    const adversarialDeque = createWrappedDeque(adversarialSource);
    sort(adversarialDeque);
    expect(adversarialDeque.toArray()).toEqual(expectedAdversarial);
  });

  it('throws TypeError when passed an invalid runtime object from untyped JS', () => {
    expect(() => sort({} as unknown as number[])).toThrow(StdError);
  });
});
