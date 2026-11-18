import { describe, expect, it } from 'vitest';
import { IteratorKind, StdMap } from '../../../src';

const pair = <K, V>(k: K, v: V): [K, V] => [k, v];

describe('StdMap Iterators', () => {
  describe('StdMapEntryIterator - forward bidirectional traversal and reset', () => {
    it('exposes Bidirectional kind and starts at index 0', () => {
      const map = StdMap.of(pair('a', 1), pair('b', 2));
      const it = map.bidirIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
    });

    it('handles empty map immediately as done', () => {
      const map = new StdMap<string, number>();
      const it = map.bidirIter();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('iterates forward sequentially and recovers from exhausted tail via prev()', () => {
      const map = StdMap.of(pair('a', 10), pair('b', 20), pair('c', 30));
      const it = map.bidirIter();

      expect(it.next()).toEqual({ value: pair('a', 10), done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: pair('b', 20), done: false });
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: pair('c', 30), done: false });
      expect(it.index).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum recovery from exhausted tail
      expect(it.prev()).toEqual({ value: pair('c', 30), done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: pair('b', 20), done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: pair('a', 10), done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('resets cursor and reflects list mutations dynamically on reset()', () => {
      const map = StdMap.of(pair('k1', 1), pair('k2', 2));
      const it = map.bidirIter();

      it.next();
      it.next();
      expect(it.next().done).toBe(true);

      map.moveToFront('k2');
      map.set('k3', 3);
      it.reset();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: pair('k2', 2), done: false });
      expect(it.next()).toEqual({ value: pair('k1', 1), done: false });
      expect(it.next()).toEqual({ value: pair('k3', 3), done: false });
      expect(it.next().done).toBe(true);
    });
  });

  describe('StdMapReverseEntryIterator - reverse bidirectional traversal', () => {
    it('traverses from tail to head and recovers from head boundary via prev()', () => {
      const map = StdMap.of(pair('first', 1), pair('second', 2));
      const it = map.reverseIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(1);

      expect(it.next()).toEqual({ value: pair('second', 2), done: false });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: pair('first', 1), done: false });
      expect(it.index).toBe(-1);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum recovery from left boundary (-1)
      expect(it.prev()).toEqual({ value: pair('first', 1), done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: pair('second', 2), done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      map.set('third', 3);
      it.reset();
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: pair('third', 3), done: false });
    });
  });
  describe('StdMapKeyIterator & StdMapReverseKeyIterator', () => {
    it('traverses keys forward and backward with pendulum recovery', () => {
      const map = StdMap.of(pair('k1', 10), pair('k2', 20), pair('k3', 30));
      const fwd = map.keys();

      expect(fwd.kind).toBe(IteratorKind.Bidirectional);
      expect(fwd.next()).toEqual({ value: 'k1', done: false });
      expect(fwd.next()).toEqual({ value: 'k2', done: false });
      expect(fwd.next()).toEqual({ value: 'k3', done: false });
      expect(fwd.next()).toEqual({ value: undefined, done: true });

      expect(fwd.prev()).toEqual({ value: 'k3', done: false });
      expect(fwd.index).toBe(2);

      const rev = map.reverseKeys();
      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.next()).toEqual({ value: 'k3', done: false });
      expect(rev.next()).toEqual({ value: 'k2', done: false });
      expect(rev.next()).toEqual({ value: 'k1', done: false });
      expect(rev.next()).toEqual({ value: undefined, done: true });

      expect(rev.prev()).toEqual({ value: 'k1', done: false });
      expect(rev.index).toBe(0);
    });
  });

  describe('StdMapValueIterator & StdMapReverseValueIterator', () => {
    it('traverses values forward and backward with pendulum recovery and reset()', () => {
      const map = StdMap.of(pair('a', 100), pair('b', 200));
      const fwd = map.values();

      expect(fwd.kind).toBe(IteratorKind.Bidirectional);
      expect(fwd.next()).toEqual({ value: 100, done: false });
      expect(fwd.next()).toEqual({ value: 200, done: false });
      expect(fwd.next().done).toBe(true);
      expect(fwd.prev()).toEqual({ value: 200, done: false });

      fwd.reset();
      expect(fwd.index).toBe(0);
      expect(fwd.next()).toEqual({ value: 100, done: false });

      const rev = map.reverseValues();
      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.next()).toEqual({ value: 200, done: false });
      expect(rev.next()).toEqual({ value: 100, done: false });
      expect(rev.next().done).toBe(true);
      expect(rev.prev()).toEqual({ value: 100, done: false });
    });
  });

  describe('Zero-allocation & Native Iterable protocol', () => {
    it('reuses a single IteratorStep and mutable [K, V] tuple reference across steps', () => {
      const map = StdMap.of(pair('x', 1), pair('y', 2));
      const fwd = map.bidirIter();

      const step1 = fwd.next();
      const pairRef = step1.value;
      const step2 = fwd.next();

      expect(step1).toBe(step2);
      expect(step2.value).toBe(pairRef);
      expect(pairRef).toEqual(pair('y', 2));

      const rev = map.reverseIter();
      const revStep1 = rev.next();
      const revPairRef = revStep1.value;
      const revStep2 = rev.next();

      expect(revStep1).toBe(revStep2);
      expect(revStep2.value).toBe(revPairRef);
    });

    it('supports native Array.from and spread on keys() and values()', () => {
      const map = StdMap.of(pair(1, 'one'), pair(2, 'two'), pair(3, 'three'));

      expect(Array.from(map.keys())).toEqual(Array.of(1, 2, 3));
      expect(Array.from(map.reverseKeys())).toEqual(Array.of(3, 2, 1));
      expect(Array.from(map.values())).toEqual(Array.of('one', 'two', 'three'));
      expect(Array.from(map.reverseValues())).toEqual(Array.of('three', 'two', 'one'));
    });
  });
});
