import { describe, expect, it } from 'vitest';
import { StdError } from '../../../src/errors';
import {nthElement, reverseComparator, StdArray, StdRingDeque} from '../../../src';

function createWrappedDeque(items: number[]): StdRingDeque<number> {
  const deque = new StdRingDeque<number>({ initialCapacity: 8 });
  deque.pushBack(999, 998, 997, 996, 995);
  deque.popFront();
  deque.popFront();
  deque.popFront();
  deque.popFront();
  deque.popFront();
  deque.pushBack(...items);
  return deque;
}

function assertNthInvariant(
  actual: number[],
  original: number[],
  nth: number,
  cmp: (a: number, b: number) => number = (a, b) => a - b
): void {
  const expectedSorted = [...original].sort(cmp);
  expect(actual.length).toBe(original.length);
  expect(actual[nth]).toBe(expectedSorted[nth]);

  const pivotVal = actual[nth];
  for (let i = 0; i < nth; i++) {
    expect(cmp(actual[i], pivotVal) <= 0).toBe(true);
  }
  for (let i = nth + 1; i < actual.length; i++) {
    expect(cmp(actual[i], pivotVal) >= 0).toBe(true);
  }
  expect([...actual].sort(cmp)).toEqual(expectedSorted);
}

describe('algorithms/sorting: nthElement', () => {
  it('handles single-element sequences across all containers', () => {
    const arr = Array.of(42);
    nthElement(arr, 0);
    expect(arr).toEqual(Array.of(42));

    const stdArr = StdArray.of(42);
    nthElement(stdArr, 0);
    expect(stdArr.toArray()).toEqual(Array.of(42));

    const deque = createWrappedDeque(Array.of(42));
    nthElement(deque, 0);
    expect(deque.toArray()).toEqual(Array.of(42));
  });

  it('selects min, median, and max order statistics on native T[]', () => {
    const source = Array.of(19, 3, 27, 8, 1, 45, 12, 33, 6);

    for (const nth of Array.of(0, 4, source.length - 1)) {
      const copy = [...source];
      nthElement(copy, nth);
      assertNthInvariant(copy, source, nth);
    }
  });

  it('works on StdArray<T> and wrapped StdRingDeque<T> with duplicates', () => {
    const source = Array.of(5, 1, 5, 3, 5, 2, 5, 4, 1, 3);

    const stdArr = StdArray.from(source);
    nthElement(stdArr, 5);
    assertNthInvariant(stdArr.toArray(), source, 5);

    const deque = createWrappedDeque(source);
    nthElement(deque, 3);
    assertNthInvariant(deque.toArray(), source, 3);
  });

  it('supports custom comparators and reverseComparator', () => {
    const source = Array.of(10, 40, 20, 50, 30);
    const stdArr = StdArray.from(source);

    nthElement(stdArr, 1, reverseComparator);
    assertNthInvariant(stdArr.toArray(), source, 1, reverseComparator);
    expect(stdArr.at(1)).toBe(40);
  });

  it('handles large inputs and adversarial patterns triggering Heapsort fallback', () => {
    const n = 2048;
    const adversarial: number[] = new Array(n);
    for (let i = 0; i < n; i++) {
      // Deterministic pseudo-adversarial saw/organ-pipe distribution
      adversarial[i] = i % 2 === 0 ? i : n - i;
    }

    const deque = createWrappedDeque(adversarial);
    const medianIdx = n >>> 1;
    nthElement(deque, medianIdx);
    assertNthInvariant(deque.toArray(), adversarial, medianIdx);
  });

  it('throws RangeError for empty sequences or invalid nth indices', () => {
    expect(() => nthElement(Array.of<number>(), 0)).toThrow(StdError);
    expect(() => nthElement(new StdArray<number>(), 0)).toThrow(StdError);
    expect(() => nthElement(new StdRingDeque<number>(), 0)).toThrow(StdError);

    const arr = Array.of(1, 2, 3);
    expect(() => nthElement(arr, -1)).toThrow(StdError);
    expect(() => nthElement(arr, 3)).toThrow(StdError);
    expect(() => nthElement(arr, 1.5)).toThrow(StdError);
    expect(() => nthElement(arr, Number.NaN)).toThrow(StdError);
    expect(() => nthElement(arr, Number.POSITIVE_INFINITY)).toThrow(StdError);
  });
});
