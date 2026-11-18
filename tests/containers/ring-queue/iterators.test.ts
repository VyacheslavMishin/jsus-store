import { describe, expect, it } from 'vitest';
import { IteratorKind, StdRingDeque } from '../../../src';

describe('StdRingDeque Iterators', () => {
  describe('StdRingRandomAccessIterator - forward traversal and reset', () => {
    it('exposes RandomAccess kind and direction 1', () => {
      const deque = StdRingDeque.of('a', 'b');
      const it = deque.randomAccess();

      expect(it.kind).toBe(IteratorKind.RandomAccess);
      expect(it.direction).toBe(1);
      expect(it.index).toBe(0);
    });

    it('handles empty deque immediately as done', () => {
      const deque = new StdRingDeque<string>();
      const it = deque.randomAccess();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('iterates forward sequentially and stays done after exhaustion', () => {
      const deque = StdRingDeque.of('x', 'y', 'z');
      const it = deque.randomAccess();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 'x', done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 'y', done: false });
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 'z', done: false });
      expect(it.index).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(3);
    });

    it('traverses wrapped circular buffer segments seamlessly', () => {
      const deque = new StdRingDeque<number>({ initialCapacity: 4 });
      deque.pushBack(1, 2, 3);
      deque.popFront();
      deque.popFront();
      // Buffer wraps around index 0: logical [3, 4, 5, 6]
      deque.pushBack(4, 5, 6);

      const it = deque.randomAccess();
      expect(it.next()).toEqual({ value: 3, done: false });
      expect(it.next()).toEqual({ value: 4, done: false });
      expect(it.next()).toEqual({ value: 5, done: false });
      expect(it.next()).toEqual({ value: 6, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('resets cursor and updates buffer boundary dynamically on reset() even after resize', () => {
      const deque = new StdRingDeque<number>({ initialCapacity: 2 });
      deque.pushBack(10, 20);
      const it = deque.randomAccess();

      it.next();
      it.next();
      expect(it.next().done).toBe(true);

      // Triggers internal buffer reallocation (capacity 2 -> 4)
      deque.pushBack(30, 40);
      it.reset();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.next()).toEqual({ value: 20, done: false });
      expect(it.next()).toEqual({ value: 30, done: false });
      expect(it.next()).toEqual({ value: 40, done: false });
      expect(it.next().done).toBe(true);
    });
  });

  describe('StdRingRandomAccessIterator - backward traversal (prev) and pendulum recovery', () => {
    it('steps backward with prev() and stops at index 0', () => {
      const deque = StdRingDeque.of('a', 'b', 'c');
      const it = deque.randomAccess();

      it.next(); // 'a', index -> 1
      it.next(); // 'b', index -> 2

      expect(it.prev()).toEqual({ value: 'b', done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 'a', done: false });
      expect(it.index).toBe(0);

      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
    });

    it('recovers from exhausted right boundary via pendulum prev()', () => {
      const deque = StdRingDeque.of(100, 200);
      const it = deque.randomAccess();

      expect(it.next()).toEqual({ value: 100, done: false });
      expect(it.next()).toEqual({ value: 200, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(2);

      // Pendulum step back into the last element
      expect(it.prev()).toEqual({ value: 200, done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 100, done: false });
      expect(it.index).toBe(0);
    });
  });

  describe('StdRingRandomAccessIterator - random access seek()', () => {
    it('seeks to positive, negative, and fractional indices', () => {
      const deque = StdRingDeque.of('first', 'second', 'third', 'fourth');
      const it = deque.randomAccess();

      expect(it.seek(2)).toBe(it);
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 'third', done: false });

      expect(it.seek(-1)).toBe(it);
      expect(it.index).toBe(3);
      expect(it.next()).toEqual({ value: 'fourth', done: false });

      // Truncates fractional part and normalizes -0
      expect(it.seek(1.9)).toBe(it);
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 'second', done: false });

      expect(it.seek(-0)).toBe(it);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 'first', done: false });
    });

    it('marks iterator as done on out-of-bounds, NaN, or Infinity seek()', () => {
      const deque = StdRingDeque.of(1, 2, 3);
      const it = deque.randomAccess();

      it.seek(10);
      expect(it.index).toBe(3);
      expect(it.next()).toEqual({ value: undefined, done: true });
      // Pendulum recovery still works from right boundary
      expect(it.prev()).toEqual({ value: 3, done: false });

      it.seek(-10);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });

      it.seek(Number.NaN);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });

      it.seek(Number.POSITIVE_INFINITY);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });
  });

  describe('StdRingReverseIterator - reverse traversal, prev(), and seek()', () => {
    it('exposes RandomAccess kind and direction -1', () => {
      const deque = StdRingDeque.of(10, 20, 30);
      const it = deque.reverseIter();

      expect(it.kind).toBe(IteratorKind.RandomAccess);
      expect(it.direction).toBe(-1);
      expect(it.index).toBe(2);
    });

    it('handles empty deque immediately as done', () => {
      const deque = new StdRingDeque<number>();
      const it = deque.reverseIter();

      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('traverses from back to front across wrapped ring segments', () => {
      const deque = new StdRingDeque<string>({ initialCapacity: 4 });
      deque.pushBack('old1', 'old2', 'a', 'b');
      deque.popFront();
      deque.popFront();
      deque.pushBack('c', 'd'); // Logical: ['a', 'b', 'c', 'd']

      const it = deque.reverseIter();

      expect(it.next()).toEqual({ value: 'd', done: false });
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 'c', done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 'b', done: false });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 'a', done: false });
      expect(it.index).toBe(-1);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('recovers from exhausted left boundary (-1) via pendulum prev()', () => {
      const deque = StdRingDeque.of('head', 'tail');
      const it = deque.reverseIter();

      expect(it.next()).toEqual({ value: 'tail', done: false });
      expect(it.next()).toEqual({ value: 'head', done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(-1);

      expect(it.prev()).toEqual({ value: 'head', done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: 'tail', done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('supports seek() and dynamic reset() in reverse iterator', () => {
      const deque = StdRingDeque.of(1, 2, 3, 4);
      const it = deque.reverseIter();

      it.seek(1);
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 2, done: false });
      expect(it.next()).toEqual({ value: 1, done: false });
      expect(it.next().done).toBe(true);

      it.seek(-2);
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 3, done: false });

      it.seek(Number.NaN);
      expect(it.index).toBe(-1);
      expect(it.next().done).toBe(true);

      deque.pushFront(0);
      it.reset();
      expect(it.index).toBe(4);
      expect(it.next()).toEqual({ value: 4, done: false });
    });
  });

  describe('Zero-allocation & Native Iterable protocol', () => {
    it('reuses a single IteratorStep object reference across steps', () => {
      const deque = StdRingDeque.of(1, 2, 3);
      const fwd = deque.randomAccess();

      const step1 = fwd.next();
      const step2 = fwd.next();
      expect(step1).toBe(step2);

      const step3 = fwd.prev();
      expect(step3).toBe(step1);

      const rev = deque.reverseIter();
      const revStep1 = rev.next();
      const revStep2 = rev.next();
      expect(revStep1).toBe(revStep2);
    });

    it('works with native for...of and spread syntax', () => {
      const deque = StdRingDeque.of(10, 20, 30);
      expect([...deque]).toEqual([10, 20, 30]);
      expect([...deque.reverseIter()]).toEqual([30, 20, 10]);
    });
  });
});
