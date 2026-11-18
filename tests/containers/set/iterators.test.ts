import { describe, expect, it } from 'vitest';
import { IteratorKind, StdSet } from '../../../src';

describe('StdSet Iterators', () => {
  describe('StdSetIterator - forward bidirectional traversal and reset', () => {
    it('exposes Bidirectional kind and starts at index 0', () => {
      const set = StdSet.of('a', 'b');
      const it = set.bidirIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
    });

    it('handles empty set immediately as done', () => {
      const set = new StdSet<number>();
      const it = set.bidirIter();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('iterates forward sequentially and recovers from exhausted tail via prev()', () => {
      const set = StdSet.of(10, 20, 30);
      const it = set.bidirIter();

      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 20, done: false });
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 30, done: false });
      expect(it.index).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum recovery from exhausted tail
      expect(it.prev()).toEqual({ value: 30, done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: 20, done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 10, done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('resets cursor and reflects set mutations dynamically on reset()', () => {
      const set = StdSet.of('first', 'second');
      const it = set.bidirIter();

      it.next();
      it.next();
      expect(it.next().done).toBe(true);

      set.moveToFront('second');
      set.add('third');
      it.reset();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 'second', done: false });
      expect(it.next()).toEqual({ value: 'first', done: false });
      expect(it.next()).toEqual({ value: 'third', done: false });
      expect(it.next().done).toBe(true);
    });
  });

  describe('StdSetReverseIterator - reverse bidirectional traversal', () => {
    it('traverses from tail to head and recovers from head boundary via prev()', () => {
      const set = StdSet.of('a', 'b', 'c');
      const it = set.reverseIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(2);

      expect(it.next()).toEqual({ value: 'c', done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 'b', done: false });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 'a', done: false });
      expect(it.index).toBe(-1);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum recovery from left boundary (-1)
      expect(it.prev()).toEqual({ value: 'a', done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: 'b', done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 'c', done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      set.add('d');
      it.reset();
      expect(it.index).toBe(3);
      expect(it.next()).toEqual({ value: 'd', done: false });
    });
  });

  describe('Zero-allocation & Native Iterable protocol', () => {
    it('reuses a single IteratorStep object reference across steps', () => {
      const set = StdSet.of(1, 2, 3);
      const fwd = set.bidirIter();

      const step1 = fwd.next();
      const step2 = fwd.next();
      expect(step1).toBe(step2);

      const step3 = fwd.prev();
      expect(step3).toBe(step1);

      const rev = set.reverseIter();
      const revStep1 = rev.next();
      const revStep2 = rev.next();
      expect(revStep1).toBe(revStep2);
    });

    it('supports native Array.from and spread syntax', () => {
      const set = StdSet.of(10, 20, 30);

      expect(Array.from(set)).toEqual(Array.of(10, 20, 30));
      expect(Array.from(set.reverseIter())).toEqual(Array.of(30, 20, 10));
    });
  });
});
