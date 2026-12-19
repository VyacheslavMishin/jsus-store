import { describe, expect, it } from 'vitest';
import { StdError } from '../../../src/errors';
import { partitionPoint, inPlacePartition, StdArray, StdRingDeque } from '../../../src';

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

describe('algorithms/sorting: partition', () => {
  it('handles empty sequences across all container types', () => {
    const arr: number[] = [];
    const stdArr = new StdArray<number>();
    const deque = new StdRingDeque<number>();

    expect(inPlacePartition(arr, (x) => x > 0)).toBe(0);
    expect(inPlacePartition(stdArr, (x) => x > 0)).toBe(0);
    expect(inPlacePartition(deque, (x) => x > 0)).toBe(0);
  });

  it('handles single-element sequences', () => {
    const arrTrue = Array.of(4);
    expect(inPlacePartition(arrTrue, (x) => x % 2 === 0)).toBe(1);
    expect(arrTrue).toEqual(Array.of(4));

    const arrFalse = Array.of(5);
    expect(inPlacePartition(arrFalse, (x) => x % 2 === 0)).toBe(0);
    expect(arrFalse).toEqual(Array.of(5));
  });

  it('partitions native T[] and matches binary-search partitionPoint', () => {
    const data = Array.of(1, 2, 3, 4, 5, 6, 7, 8);
    const isEven = (x: number): boolean => x % 2 === 0;

    const boundary = inPlacePartition(data, isEven);

    expect(boundary).toBe(4);
    expect(partitionPoint(data, isEven)).toBe(boundary);
    for (let i = 0; i < boundary; i++) {
      expect(isEven(data[i])).toBe(true);
    }
    for (let i = boundary; i < data.length; i++) {
      expect(isEven(data[i])).toBe(false);
    }
    expect([...data].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('partitions StdArray<T> in-place without changing length', () => {
    const stdArr = StdArray.from([10, -5, 3, -1, 0, 8, -9, 2]);
    const isNegative = (x: number): boolean => x < 0;

    const boundary = inPlacePartition(stdArr, isNegative);

    expect(boundary).toBe(3);
    expect(stdArr.length).toBe(8);
    expect(partitionPoint(stdArr, isNegative)).toBe(boundary);
    for (let i = 0; i < boundary; i++) {
      expect(stdArr.at(i)! < 0).toBe(true);
    }
    for (let i = boundary; i < stdArr.length; i++) {
      expect(stdArr.at(i)! >= 0).toBe(true);
    }
  });

  it('partitions StdRingDeque<T> correctly even across wrapped buffer boundaries', () => {
    const source = Array.of(15, 3, 22, 7, 11, 1, 9, 18);
    const deque = createWrappedDeque(source);
    const lessThanTen = (x: number): boolean => x < 10;

    const boundary = inPlacePartition(deque, lessThanTen);

    expect(boundary).toBe(4);
    expect(deque.length).toBe(source.length);
    expect(partitionPoint(deque, lessThanTen)).toBe(boundary);

    const result = deque.toArray();
    for (let i = 0; i < boundary; i++) {
      expect(result[i] < 10).toBe(true);
    }
    for (let i = boundary; i < result.length; i++) {
      expect(result[i] >= 10).toBe(true);
    }
    expect([...result].sort((a, b) => a - b)).toEqual([...source].sort((a, b) => a - b));
  });

  it('handles all-true and all-false predicates without out-of-bounds access', () => {
    const allTrue = StdArray.from([2, 4, 6, 8]);
    expect(inPlacePartition(allTrue, (x) => x % 2 === 0)).toBe(4);
    expect(allTrue.toArray()).toEqual([2, 4, 6, 8]);

    const allFalse = createWrappedDeque([1, 3, 5, 7]);
    expect(inPlacePartition(allFalse, (x) => x % 2 === 0)).toBe(0);
    expect(allFalse.toArray()).toEqual([1, 3, 5, 7]);
  });

  it('passes original logical index to predicate during scan', () => {
    const arr = ['a', 'b', 'c', 'd'];
    const boundary = inPlacePartition(arr, (_val, idx) => idx < 2);
    expect(boundary).toBe(2);
    expect(arr).toEqual(['a', 'b', 'c', 'd']);
  });

  it('throws TypeError when passed an invalid runtime object from untyped JS', () => {
    expect(() => inPlacePartition({} as unknown as number[], () => true)).toThrow(StdError);
  });
});
