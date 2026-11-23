import { describe, expect, it } from 'vitest';
import { BiMap, IteratorKind } from '../../../src';

const pair = <K, V>(k: K, v: V): [K, V] => [k, v];

describe('BiMap Iterators', () => {
  describe('BiMapEntryIterator - forward bidirectional traversal and reset', () => {
    it('exposes Bidirectional kind and starts at index 0', () => {
      const biMap = BiMap.of(pair('a', 1), pair('b', 2));
      const it = biMap.bidirIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
    });

    it('handles empty bi-map immediately as done', () => {
      const biMap = new BiMap<string, number>();
      const it = biMap.bidirIter();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('returns done when prev() is called at initial head boundary without advancing', () => {
      const biMap = BiMap.of(pair('a', 10), pair('b', 20));
      const it = biMap.bidirIter();

      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: pair('a', 10), done: false });
      expect(it.index).toBe(1);
    });

    it('iterates forward sequentially and recovers from exhausted tail via prev()', () => {
      const biMap = BiMap.of(pair('a', 10), pair('b', 20), pair('c', 30));
      const it = biMap.bidirIter();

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
      const biMap = BiMap.of(pair('k1', 1), pair('k2', 2));
      const it = biMap.bidirIter();

      it.next();
      it.next();
      expect(it.next().done).toBe(true);

      biMap.moveToFront('k2');
      biMap.set('k3', 3);
      it.reset();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: pair('k2', 2), done: false });
      expect(it.next()).toEqual({ value: pair('k1', 1), done: false });
      expect(it.next()).toEqual({ value: pair('k3', 3), done: false });
      expect(it.next().done).toBe(true);
    });
  });

  describe('BiMapReverseEntryIterator - reverse bidirectional traversal', () => {
    it('traverses from tail to head and recovers from head boundary via prev()', () => {
      const biMap = BiMap.of(pair('first', 1), pair('second', 2));
      const it = biMap.reverseIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: undefined, done: true });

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

      biMap.set('third', 3);
      it.reset();
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: pair('third', 3), done: false });
    });
  });

  describe('BiMapInverseEntryIterator & BiMapInverseReverseEntryIterator', () => {
    it('handles empty inverse view immediately as done', () => {
      const biMap = new BiMap<string, number>();
      const fwd = biMap.inverse.bidirIter();
      const rev = biMap.inverse.reverseIter();

      expect(fwd.kind).toBe(IteratorKind.Bidirectional);
      expect(fwd.next()).toEqual({ value: undefined, done: true });
      expect(fwd.prev()).toEqual({ value: undefined, done: true });

      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev()).toEqual({ value: undefined, done: true });
    });

    it('traverses [V, K] pairs forward and recovers via prev() and reset()', () => {
      const biMap = BiMap.of(pair('a', 10), pair('b', 20), pair('c', 30));
      const invIt = biMap.inverse.bidirIter();

      expect(invIt.kind).toBe(IteratorKind.Bidirectional);
      expect(invIt.index).toBe(0);
      expect(invIt.next()).toEqual({ value: pair(10, 'a'), done: false });
      expect(invIt.next()).toEqual({ value: pair(20, 'b'), done: false });
      expect(invIt.next()).toEqual({ value: pair(30, 'c'), done: false });
      expect(invIt.next()).toEqual({ value: undefined, done: true });

      expect(invIt.prev()).toEqual({ value: pair(30, 'c'), done: false });
      expect(invIt.index).toBe(2);
      expect(invIt.prev()).toEqual({ value: pair(20, 'b'), done: false });
      expect(invIt.index).toBe(1);

      biMap.inverse.set(20, 'b_updated');
      invIt.reset();
      expect(invIt.index).toBe(0);
      expect(invIt.next()).toEqual({ value: pair(10, 'a'), done: false });
      expect(invIt.next()).toEqual({ value: pair(20, 'b_updated'), done: false });
      expect(invIt.next()).toEqual({ value: pair(30, 'c'), done: false });
    });

    it('traverses [V, K] pairs in reverse and recovers from head boundary via prev()', () => {
      const biMap = BiMap.of(pair('first', 1), pair('second', 2));
      const invRev = biMap.inverse.reverseIter();

      expect(invRev.kind).toBe(IteratorKind.Bidirectional);
      expect(invRev.index).toBe(1);
      expect(invRev.next()).toEqual({ value: pair(2, 'second'), done: false });
      expect(invRev.next()).toEqual({ value: pair(1, 'first'), done: false });
      expect(invRev.next()).toEqual({ value: undefined, done: true });

      expect(invRev.prev()).toEqual({ value: pair(1, 'first'), done: false });
      expect(invRev.index).toBe(0);
      expect(invRev.prev()).toEqual({ value: pair(2, 'second'), done: false });
      expect(invRev.index).toBe(1);
      expect(invRev.prev()).toEqual({ value: undefined, done: true });

      biMap.inverse.moveToFront(2);
      invRev.reset();
      expect(invRev.next()).toEqual({ value: pair(1, 'first'), done: false });
      expect(invRev.next()).toEqual({ value: pair(2, 'second'), done: false });
    });
  });

  describe('BiMapKeyIterator & BiMapReverseKeyIterator', () => {
    it('traverses keys forward and backward with pendulum recovery', () => {
      const biMap = BiMap.of(pair('k1', 10), pair('k2', 20), pair('k3', 30));
      const fwd = biMap.keys();

      expect(fwd.kind).toBe(IteratorKind.Bidirectional);
      expect(fwd.next()).toEqual({ value: 'k1', done: false });
      expect(fwd.next()).toEqual({ value: 'k2', done: false });
      expect(fwd.next()).toEqual({ value: 'k3', done: false });
      expect(fwd.next()).toEqual({ value: undefined, done: true });

      expect(fwd.prev()).toEqual({ value: 'k3', done: false });
      expect(fwd.index).toBe(2);

      const rev = biMap.reverseKeys();
      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.next()).toEqual({ value: 'k3', done: false });
      expect(rev.next()).toEqual({ value: 'k2', done: false });
      expect(rev.next()).toEqual({ value: 'k1', done: false });
      expect(rev.next()).toEqual({ value: undefined, done: true });

      expect(rev.prev()).toEqual({ value: 'k1', done: false });
      expect(rev.index).toBe(0);
    });
  });

  describe('BiMapValueIterator & BiMapReverseValueIterator', () => {
    it('traverses values forward and backward with pendulum recovery and reset()', () => {
      const biMap = BiMap.of(pair('a', 100), pair('b', 200));
      const fwd = biMap.values();

      expect(fwd.kind).toBe(IteratorKind.Bidirectional);
      expect(fwd.next()).toEqual({ value: 100, done: false });
      expect(fwd.next()).toEqual({ value: 200, done: false });
      expect(fwd.next().done).toBe(true);
      expect(fwd.prev()).toEqual({ value: 200, done: false });

      fwd.reset();
      expect(fwd.index).toBe(0);
      expect(fwd.next()).toEqual({ value: 100, done: false });

      const rev = biMap.reverseValues();
      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.next()).toEqual({ value: 200, done: false });
      expect(rev.next()).toEqual({ value: 100, done: false });
      expect(rev.next().done).toBe(true);
      expect(rev.prev()).toEqual({ value: 100, done: false });
    });
  });

  describe('Zero-allocation & Native Iterable protocol', () => {
    it('reuses a single IteratorStep and mutable tuple reference across steps in direct and inverse iterators', () => {
      const biMap = BiMap.of(pair('x', 1), pair('y', 2));

      const fwd = biMap.bidirIter();
      const step1 = fwd.next();
      const pairRef = step1.value;
      const step2 = fwd.next();
      expect(step1).toBe(step2);
      expect(step2.value).toBe(pairRef);
      expect(pairRef).toEqual(pair('y', 2));

      const rev = biMap.reverseIter();
      const revStep1 = rev.next();
      const revPairRef = revStep1.value;
      const revStep2 = rev.next();
      expect(revStep1).toBe(revStep2);
      expect(revStep2.value).toBe(revPairRef);

      const invFwd = biMap.inverse.bidirIter();
      const invStep1 = invFwd.next();
      const invPairRef = invStep1.value;
      const invStep2 = invFwd.next();
      expect(invStep1).toBe(invStep2);
      expect(invStep2.value).toBe(invPairRef);
      expect(invPairRef).toEqual(pair(2, 'y'));

      const invRev = biMap.inverse.reverseIter();
      const invRevStep1 = invRev.next();
      const invRevPairRef = invRevStep1.value;
      const invRevStep2 = invRev.next();
      expect(invRevStep1).toBe(invRevStep2);
      expect(invRevStep2.value).toBe(invRevPairRef);
    });

    it('supports native Array.from and spread on keys(), values(), and inverse keys/values()', () => {
      const biMap = BiMap.of(pair(1, 'one'), pair(2, 'two'), pair(3, 'three'));

      expect(Array.from(biMap.keys())).toEqual(Array.of(1, 2, 3));
      expect(Array.from(biMap.reverseKeys())).toEqual(Array.of(3, 2, 1));
      expect(Array.from(biMap.values())).toEqual(Array.of('one', 'two', 'three'));
      expect(Array.from(biMap.reverseValues())).toEqual(Array.of('three', 'two', 'one'));

      expect(Array.from(biMap.inverse.keys())).toEqual(Array.of('one', 'two', 'three'));
      expect(Array.from(biMap.inverse.reverseKeys())).toEqual(Array.of('three', 'two', 'one'));
      expect(Array.from(biMap.inverse.values())).toEqual(Array.of(1, 2, 3));
      expect(Array.from(biMap.inverse.reverseValues())).toEqual(Array.of(3, 2, 1));
    });
  });
});