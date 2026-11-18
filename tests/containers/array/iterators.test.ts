import { describe, it, expect } from 'vitest';
import { IteratorKind, StdArray } from '../../../src';

describe('StdArray Iterators', () => {
  describe('StdArrayRandomAccessIterator - forward traversal and reset', () => {
    it('exposes RandomAccess kind and direction 1', () => {
      const arr = StdArray.of('a', 'b');
      const it = arr.randomAccess();

      expect(it.kind).toBe(IteratorKind.RandomAccess);
      expect(it.direction).toBe(1);
      expect(it.index).toBe(0);
    });

    it('handles empty array immediately as done', () => {
      const arr = new StdArray<string>();
      const it = arr.randomAccess();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('iterates forward sequentially and stays done after exhaustion', () => {
      const arr = StdArray.of('x', 'y', 'z');
      const it = arr.randomAccess();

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

    it('resets cursor and updates buffer boundary dynamically on reset()', () => {
      const arr = StdArray.of(10, 20);
      const it = arr.randomAccess();

      it.next();
      it.next();
      expect(it.next().done).toBe(true);

      arr.push(30);
      it.reset();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.next()).toEqual({ value: 20, done: false });
      expect(it.next()).toEqual({ value: 30, done: false });
      expect(it.next().done).toBe(true);
    });
  });
  describe('StdArrayRandomAccessIterator - backward traversal and seek', () => {
    it('steps backward cleanly via prev() from middle and after reaching end', () => {
      const arr = StdArray.of('first', 'second', 'third');
      const it = arr.randomAccess();

      // At start (index 0): prev() cannot move before 0
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      // Walk to the end (index becomes 3, isDone becomes true)
      it.next(); // 'first' -> index 1
      it.next(); // 'second' -> index 2
      it.next(); // 'third' -> index 3 (done)
      expect(it.next().done).toBe(true);

      // Pendulum step back from exhausted tail: recovers last element ('third')
      expect(it.prev()).toEqual({ value: 'third', done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: 'second', done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 'first', done: false });
      expect(it.index).toBe(0);

      // Reached left boundary again
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
    });

    it('jumps to arbitrary positive and negative indices via seek() in O(1)', () => {
      const arr = StdArray.of('a', 'b', 'c', 'd');
      const it = arr.randomAccess();

      const returned = it.seek(2);
      expect(returned).toBe(it);
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 'c', done: false });

      // Negative seek from tail
      it.seek(-1);
      expect(it.index).toBe(3);
      expect(it.next()).toEqual({ value: 'd', done: false });
      expect(it.next().done).toBe(true);

      it.seek(-4);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 'a', done: false });
    });

    it('marks iterator as done on out-of-bounds or NaN seek() and prevents stray prev()', () => {
      const arr = StdArray.of('x', 'y');
      const it = arr.randomAccess();

      // Out of bounds right: index becomes length (2), isDone = true
      it.seek(10);
      expect(it.index).toBe(2);
      expect(it.next().done).toBe(true);

      // Out of bounds left: index becomes 0, isDone = true
      it.seek(-10);
      expect(it.index).toBe(0);
      expect(it.next().done).toBe(true);
      expect(it.prev().done).toBe(true);

      // NaN seek: index becomes 0, isDone = true
      it.seek(Number.NaN);
      expect(it.index).toBe(0);
      expect(it.next().done).toBe(true);
    });

    it('truncates fractional indices and normalizes -0 in seek()', () => {
      const arr = StdArray.of('p', 'q', 'r');
      const it = arr.randomAccess();

      it.seek(1.99);
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 'q', done: false });

      it.seek(-0);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 'p', done: false });
    });
  });
  describe('StdArrayReverseIterator - reverse traversal, pendulum prev, and seek', () => {
    it('exposes RandomAccess kind and direction -1', () => {
      const arr = StdArray.of('a', 'b', 'c');
      const it = arr.reverseIter();

      expect(it.kind).toBe(IteratorKind.RandomAccess);
      expect(it.direction).toBe(-1);
      expect(it.index).toBe(2);
    });

    it('handles empty array immediately as done', () => {
      const arr = new StdArray<string>();
      const it = arr.reverseIter();

      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('traverses backward from tail to head while tracking physical indices', () => {
      const arr = StdArray.of('first', 'second', 'third');
      const it = arr.reverseIter();

      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 'third', done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 'second', done: false });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 'first', done: false });
      expect(it.index).toBe(-1);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(-1);
    });

    it('steps toward tail via prev() and recovers index 0 from exhausted left boundary', () => {
      const arr = StdArray.of('first', 'second', 'third');
      const it = arr.reverseIter();

      // At start (index 2, tail): prev() cannot move beyond tail
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(2);

      // Walk to left boundary (index becomes -1, isDone = true)
      it.next(); // 'third' -> index 1
      it.next(); // 'second' -> index 0
      it.next(); // 'first' -> index -1 (done)
      expect(it.next().done).toBe(true);

      // Pendulum step back from exhausted left boundary: recovers element at index 0
      expect(it.prev()).toEqual({ value: 'first', done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: 'second', done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 'third', done: false });
      expect(it.index).toBe(2);

      // Reached right boundary (tail) again
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(2);
    });

    it('jumps via seek() using physical indices and continues reverse traversal on next()', () => {
      const arr = StdArray.of('a', 'b', 'c', 'd');
      const it = arr.reverseIter();

      const returned = it.seek(2);
      expect(returned).toBe(it);
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 'c', done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 'b', done: false });

      // Negative seek resolves from physical tail (-1 -> index 3)
      it.seek(-1);
      expect(it.index).toBe(3);
      expect(it.next()).toEqual({ value: 'd', done: false });

      // Out-of-bounds and NaN handling
      it.seek(10);
      expect(it.index).toBe(4);
      expect(it.next().done).toBe(true);

      it.seek(-10);
      expect(it.index).toBe(-1);
      expect(it.next().done).toBe(true);

      it.seek(Number.NaN);
      expect(it.index).toBe(-1);
      expect(it.next().done).toBe(true);
    });

    it('resets cursor back to current tail on reset()', () => {
      const arr = StdArray.of(10, 20);
      const it = arr.reverseIter();

      it.next();
      it.next();
      expect(it.next().done).toBe(true);

      arr.push(30);
      it.reset();

      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 30, done: false });
      expect(it.next()).toEqual({ value: 20, done: false });
      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.next().done).toBe(true);
    });
  });
});
