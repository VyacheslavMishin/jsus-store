import { describe, expect, it } from 'vitest';
import {
  binarySearch,
  equalRange,
  lowerBound,
  partitionPoint,
  StdArray,
  StdRingDeque,
  StringUtf16RandomAccessIterator,
  StringUtf16ReverseIterator,
  upperBound
} from '../../../src';

interface Item {
  readonly id: number;
  readonly label: string;
}

const byId = (a: Item, b: Item): number => a.id - b.id;

describe('Binary Search Algorithms', () => {
  describe('Native arrays (readonly T[]) fast path', () => {
    it('handles empty arrays cleanly across all operations', () => {
      const empty: readonly number[] = [];

      expect(lowerBound(empty, 10)).toBe(0);
      expect(upperBound(empty, 10)).toBe(0);
      expect(binarySearch(empty, 10)).toBe(-1);
      expect(equalRange(empty, 10)).toEqual([0, 0]);
      expect(partitionPoint(empty, (x) => x < 10)).toBe(0);
    });

    it('finds exact bounds, first duplicate occurrence, and equalRange on sorted numbers', () => {
      const nums = Array.of(10, 20, 20, 20, 30, 40, 50);

      expect(lowerBound(nums, 20)).toBe(1);
      expect(upperBound(nums, 20)).toBe(4);
      expect(binarySearch(nums, 20)).toBe(1);
      expect(equalRange(nums, 20)).toEqual([1, 4]);

      // Missing elements: smaller than min, between elements, greater than max
      expect(lowerBound(nums, 5)).toBe(0);
      expect(upperBound(nums, 5)).toBe(0);
      expect(binarySearch(nums, 5)).toBe(-1);

      expect(lowerBound(nums, 25)).toBe(4);
      expect(upperBound(nums, 25)).toBe(4);
      expect(binarySearch(nums, 25)).toBe(-1);
      expect(equalRange(nums, 25)).toEqual([4, 4]);

      expect(lowerBound(nums, 99)).toBe(7);
      expect(upperBound(nums, 99)).toBe(7);
      expect(binarySearch(nums, 99)).toBe(-1);
    });

    it('supports custom Comparator<T> on objects and zero-allocation out tuple in equalRange', () => {
      const items: readonly Item[] = [
        { id: 1, label: 'a' },
        { id: 3, label: 'b' },
        { id: 3, label: 'c' },
        { id: 7, label: 'd' }
      ];
      const probe: Item = { id: 3, label: 'probe' };
      const outTuple: [number, number] = [-1, -1];

      expect(binarySearch(items, probe, byId)).toBe(1);
      const range = equalRange(items, probe, byId, outTuple);

      expect(range).toBe(outTuple);
      expect(outTuple).toEqual([1, 3]);
    });
  });

  describe('Random-access containers (StdArray & wrapped StdRingDeque)', () => {
    it('searches StdArray directly and via randomAccessIter() while resetting iterator state', () => {
      const arr = StdArray.of(2, 4, 6, 8, 10);
      const it = arr.randomAccess();

      expect(binarySearch(arr, 8)).toBe(3);
      expect(lowerBound(it, 6)).toBe(2);
      expect(upperBound(it, 6)).toBe(3);

      // Iterator must be cleanly reset after each call
      expect(it.index).toBe(0);
      expect(it.next().value).toBe(2);
    });

    it('searches StdRingDeque accurately even when physical ring buffer wraps around', () => {
      const deque = new StdRingDeque<number>({ initialCapacity: 4 });
      // Force ring head offset wrap-around before populating sorted data
      deque.pushBack(999);
      deque.pushBack(888);
      deque.popFront();
      deque.popFront();

      deque.pushBack(10);
      deque.pushBack(20);
      deque.pushBack(30);
      deque.pushBack(40);
      deque.pushFront(5); // deque logical order: [5, 10, 20, 30, 40]

      expect(binarySearch(deque, 5)).toBe(0);
      expect(binarySearch(deque, 30)).toBe(3);
      expect(binarySearch(deque, 40)).toBe(4);
      expect(binarySearch(deque, 25)).toBe(-1);
      expect(lowerBound(deque, 25)).toBe(3);
    });
  });

  describe('StringUtf16 iterators, reverse iterators (direction = -1) & Lazy Pipelines', () => {
    it('searches StringUtf16RandomAccessIterator and reuses iterator via reset(newBuffer)', () => {
      const iter = new StringUtf16RandomAccessIterator('acegik');

      expect(binarySearch(iter, 'g')).toBe(3);
      expect(lowerBound(iter, 'd')).toBe(2);
      expect(upperBound(iter, 'g')).toBe(4);
      expect(iter.index).toBe(0);

      // Re-initialize the same iterator with a new string without heap allocation
      iter.reset('bbddff');
      expect(binarySearch(iter, 'd')).toBe(2);
      expect(equalRange(iter, 'd')).toEqual(Array.of(2, 4));
      expect(binarySearch(iter, 'z')).toBe(-1);
      expect(iter.index).toBe(0);
    });

    it('supports reverse random-access iterators (direction = -1) in logical traversal order', () => {
      // Physical order:; reverseIter logical order: [10, 20, 30, 40, 50]
      const desc = StdArray.of(50, 40, 30, 20, 10);
      const revIter = desc.reverseIter();

      expect(binarySearch(revIter, 10)).toBe(0);
      expect(binarySearch(revIter, 40)).toBe(3);
      expect(binarySearch(revIter, 50)).toBe(4);
      expect(binarySearch(revIter, 35)).toBe(-1);
      expect(lowerBound(revIter, 35)).toBe(3);
      expect(revIter.index).toBe(4);

      // Also works with StringUtf16ReverseIterator on descending UTF-16 string
      const revStr = new StringUtf16ReverseIterator('fedcba');
      expect(binarySearch(revStr, 'b')).toBe(1);
      expect(binarySearch(revStr, 'e')).toBe(4);
      expect(revStr.index).toBe(5);
    });

    it('searches both unbounded (.map) and bounded (.slice) StdLazyPipeline random-access iterators', () => {
      const base = StdArray.of(1, 2, 3, 4, 5, 6, 7);

      // Unbounded pipeline (windowLength === Infinity) triggers O(log N) exponential galloping
      const doubled = base.map((x) => x * 10).iterator();
      expect(binarySearch(doubled, 50)).toBe(4);
      expect(lowerBound(doubled, 35)).toBe(3);
      expect(upperBound(doubled, 70)).toBe(7);
      expect(doubled.index).toBe(0);

      // Bounded slice pipeline: [3, 4, 5, 6] -> [30, 40, 50, 60]
      const sliced = base.slice(2, 6).map((x) => x * 10).iterator();
      expect(binarySearch(sliced, 30)).toBe(0);
      expect(binarySearch(sliced, 60)).toBe(3);
      expect(binarySearch(sliced, 10)).toBe(-1);
      expect(sliced.index).toBe(2);
      expect(sliced.next().value).toBe(30);
    });

    it('locates transition boundaries via partitionPoint()', () => {
      const nums = Array.of(2, 4, 6, 8, 9, 11, 13);
      const isEven = (n: number): boolean => (n & 1) === 0;

      expect(partitionPoint(nums, isEven)).toBe(4);
      expect(partitionPoint(StdArray.from(nums), isEven)).toBe(4);
      expect(partitionPoint(nums, () => true)).toBe(7);
      expect(partitionPoint(nums, () => false)).toBe(0);
    });
  });
});

