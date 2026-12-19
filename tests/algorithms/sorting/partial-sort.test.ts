import { describe, expect, it } from 'vitest';
import { StdError } from '../../../src/errors';
import {partialSort, reverseComparator, StdArray, StdRingDeque} from '../../../src';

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

function assertPartialSortInvariant(
  actual: number[],
  original: number[],
  k: number,
  cmp: (a: number, b: number) => number = (a, b) => a - b
): void {
  const expectedSorted = [...original].sort(cmp);
  expect(actual.length).toBe(original.length);
  expect(actual.slice(0, k)).toEqual(expectedSorted.slice(0, k));

  if (k > 0) {
    const boundaryVal = actual[k - 1];
    for (let i = k; i < actual.length; i++) {
      expect(cmp(actual[i], boundaryVal) >= 0).toBe(true);
    }
  }
  expect([...actual].sort(cmp)).toEqual(expectedSorted);
}

describe('algorithms/sorting: partialSort', () => {
  it('handles k = 0 as a no-op across all containers including empty ones', () => {
    const emptyArr: number[] = [];
    partialSort(emptyArr, 0);
    expect(emptyArr).toEqual([]);

    const source = Array.of(9, 4, 7, 1);
    const arr = [...source];
    partialSort(arr, 0);
    expect(arr).toEqual(source);

    const stdArr = StdArray.from(source);
    partialSort(stdArr, 0);
    expect(stdArr.toArray()).toEqual(source);

    const deque = createWrappedDeque(source);
    partialSort(deque, 0);
    expect(deque.toArray()).toEqual(source);
  });

  it('sorts top-k smallest elements on native T[] for k = 1, middle k, and k = length', () => {
    const source = Array.of(42, 7, 19, 3, 88, 12, 5, 31, 1);

    for (const k of Array.of(1, 4, source.length)) {
      const copy = [...source];
      partialSort(copy, k);
      assertPartialSortInvariant(copy, source, k);
    }
  });

  it('works on StdArray<T> and wrapped StdRingDeque<T> with duplicate values', () => {
    const source = Array.of(10, 2, 8, 2, 5, 1, 8, 3, 1, 7);

    const stdArr = StdArray.from(source);
    partialSort(stdArr, 5);
    assertPartialSortInvariant(stdArr.toArray(), source, 5);

    const deque = createWrappedDeque(source);
    partialSort(deque, 6);
    assertPartialSortInvariant(deque.toArray(), source, 6);
  });

  it('supports reverseComparator to extract top-k largest elements', () => {
    const source = Array.of(15, 3, 99, 24, 67, 8, 51);
    const deque = createWrappedDeque(source);

    partialSort(deque, 3, reverseComparator);
    assertPartialSortInvariant(deque.toArray(), source, 3, reverseComparator);
    expect(deque.toArray().slice(0, 3)).toEqual(Array.of(99, 67, 51));
  });

  it('throws RangeError when k is negative, exceeds length, or is non-integer', () => {
    const stdArr = StdArray.of(1, 2, 3, 4);

    expect(() => partialSort(stdArr, -1)).toThrow(StdError);
    expect(() => partialSort(stdArr, 5)).toThrow(StdError);
    expect(() => partialSort(stdArr, 2.2)).toThrow(StdError);
    expect(() => partialSort(stdArr, Number.NaN)).toThrow(StdError);
    expect(() => partialSort(stdArr, Number.POSITIVE_INFINITY)).toThrow(StdError);
  });
});
