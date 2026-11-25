// tests/containers/multi-map/iterators.test.ts
import { describe, expect, it } from 'vitest';
import { IteratorKind, MultiMap } from '../../../src';

const pair = <K, V>(k: K, v: V): [K, V] => [k, v];

describe('MultiMap Iterators', () => {
  describe('MultiMapEntryIterator - forward grouped bidirectional traversal and reset', () => {
    it('exposes Bidirectional kind and starts at index 0', () => {
      const mm = MultiMap.of(pair('a', 1), pair('b', 2));
      const it = mm.bidirIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
    });

    it('handles empty multi-map immediately as done', () => {
      const mm = new MultiMap<string, number>();
      const it = mm.bidirIter();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('returns done when prev() is called at initial head boundary without advancing', () => {
      const mm = MultiMap.of(pair('a', 10), pair('a', 20));
      const it = mm.bidirIter();

      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: pair('a', 10), done: false });
      expect(it.index).toBe(1);
    });

    it('iterates grouped entries across buckets and recovers from exhausted tail via prev()', () => {
      const mm = MultiMap.of(pair('a', 10), pair('b', 100), pair('a', 20), pair('c', 200));
      const it = mm.bidirIter();

      expect(it.next()).toEqual({ value: pair('a', 10), done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: pair('a', 20), done: false });
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: pair('b', 100), done: false });
      expect(it.index).toBe(3);
      expect(it.next()).toEqual({ value: pair('c', 200), done: false });
      expect(it.index).toBe(4);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum recovery across bucket boundaries from exhausted tail
      expect(it.prev()).toEqual({ value: pair('c', 200), done: false });
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: pair('b', 100), done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: pair('a', 20), done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: pair('a', 10), done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('resets cursor and reflects mutations dynamically on reset()', () => {
      const mm = MultiMap.of(pair('k1', 1), pair('k2', 2));
      const it = mm.bidirIter();

      it.next();
      it.next();
      expect(it.next().done).toBe(true);

      mm.replace('k1', [10, 11]);
      mm.deleteKey('k2');
      mm.set('k3', 30);
      it.reset();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: pair('k1', 10), done: false });
      expect(it.next()).toEqual({ value: pair('k1', 11), done: false });
      expect(it.next()).toEqual({ value: pair('k3', 30), done: false });
      expect(it.next().done).toBe(true);
    });
  });

  describe('MultiMapReverseEntryIterator - reverse grouped bidirectional traversal', () => {
    it('handles empty multi-map immediately as done', () => {
      const mm = new MultiMap<string, number>();
      const it = mm.reverseIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('traverses across buckets in reverse and recovers from head boundary via prev()', () => {
      const mm = MultiMap.of(pair('a', 10), pair('b', 100), pair('a', 20), pair('c', 200));
      const it = mm.reverseIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      expect(it.next()).toEqual({ value: pair('c', 200), done: false });
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: pair('b', 100), done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: pair('a', 20), done: false });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: pair('a', 10), done: false });
      expect(it.index).toBe(-1);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum recovery from left boundary (-1) across bucket boundaries
      expect(it.prev()).toEqual({ value: pair('a', 10), done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: pair('a', 20), done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: pair('b', 100), done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: pair('c', 200), done: false });
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      mm.set('d', 300);
      it.reset();
      expect(it.index).toBe(4);
      expect(it.next()).toEqual({ value: pair('d', 300), done: false });
    });
  });

  describe('MultiMapKeyIterator & MultiMapReverseKeyIterator', () => {
    it('handles empty multi-map for key iterators', () => {
      const mm = new MultiMap<string, number>();
      const fwd = mm.keys();
      const rev = mm.reverseKeys();

      expect(fwd.index).toBe(0);
      expect(fwd.next()).toEqual({ value: undefined, done: true });
      expect(fwd.prev()).toEqual({ value: undefined, done: true });

      expect(rev.index).toBe(-1);
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev()).toEqual({ value: undefined, done: true });
    });

    it('traverses distinct keys forward and backward with pendulum recovery and reset()', () => {
      const mm = MultiMap.of(
        pair('k1', 10),
        pair('k2', 20),
        pair('k1', 11),
        pair('k3', 30),
        pair('k2', 21)
      );

      const fwd = mm.keys();
      expect(fwd.kind).toBe(IteratorKind.Bidirectional);
      expect(fwd.index).toBe(0);
      expect(fwd.prev()).toEqual({ value: undefined, done: true });
      expect(fwd.next()).toEqual({ value: 'k1', done: false });
      expect(fwd.next()).toEqual({ value: 'k2', done: false });
      expect(fwd.next()).toEqual({ value: 'k3', done: false });
      expect(fwd.index).toBe(3);
      expect(fwd.next()).toEqual({ value: undefined, done: true });

      expect(fwd.prev()).toEqual({ value: 'k3', done: false });
      expect(fwd.index).toBe(2);
      expect(fwd.prev()).toEqual({ value: 'k2', done: false });
      expect(fwd.index).toBe(1);

      const rev = mm.reverseKeys();
      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.index).toBe(2);
      expect(rev.prev()).toEqual({ value: undefined, done: true });
      expect(rev.next()).toEqual({ value: 'k3', done: false });
      expect(rev.next()).toEqual({ value: 'k2', done: false });
      expect(rev.next()).toEqual({ value: 'k1', done: false });
      expect(rev.index).toBe(-1);
      expect(rev.next()).toEqual({ value: undefined, done: true });

      expect(rev.prev()).toEqual({ value: 'k1', done: false });
      expect(rev.index).toBe(0);

      mm.deleteKey('k1');
      mm.set('k4', 40);
      fwd.reset();
      rev.reset();
      expect(Array.from(fwd)).toEqual(Array.of('k2', 'k3', 'k4'));
      expect(Array.from(rev)).toEqual(Array.of('k4', 'k3', 'k2'));
    });
  });

  describe('MultiMapValueIterator & MultiMapReverseValueIterator (per-key)', () => {
    it('returns immediately done iterators for absent keys and dynamically rebinds on reset()', () => {
      const mm = MultiMap.of(pair('other', 1));
      const fwd = mm.values('target');
      const rev = mm.reverseValues('target');

      expect(fwd.kind).toBe(IteratorKind.Bidirectional);
      expect(fwd.index).toBe(0);
      expect(fwd.next()).toEqual({ value: undefined, done: true });
      expect(fwd.prev()).toEqual({ value: undefined, done: true });

      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.index).toBe(-1);
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev()).toEqual({ value: undefined, done: true });

      mm.setAll('target', Array.of(10, 20));
      fwd.reset();
      rev.reset();

      expect(fwd.index).toBe(0);
      expect(Array.from(fwd)).toEqual(Array.of(10, 20));
      expect(rev.index).toBe(1);
      expect(Array.from(rev)).toEqual(Array.of(20, 10));
    });

    it('traverses single-value and multi-value buckets forward and backward with pendulum recovery', () => {
      const mm = MultiMap.of(pair('single', 42), pair('multi', 100), pair('multi', 200), pair('multi', 300));

      const singleFwd = mm.values('single');
      expect(singleFwd.next()).toEqual({ value: 42, done: false });
      expect(singleFwd.next()).toEqual({ value: undefined, done: true });
      expect(singleFwd.prev()).toEqual({ value: 42, done: false });
      expect(singleFwd.prev()).toEqual({ value: undefined, done: true });

      const multiFwd = mm.values('multi');
      expect(multiFwd.next()).toEqual({ value: 100, done: false });
      expect(multiFwd.next()).toEqual({ value: 200, done: false });
      expect(multiFwd.next()).toEqual({ value: 300, done: false });
      expect(multiFwd.index).toBe(3);
      expect(multiFwd.next()).toEqual({ value: undefined, done: true });
      expect(multiFwd.prev()).toEqual({ value: 300, done: false });
      expect(multiFwd.index).toBe(2);

      const multiRev = mm.reverseValues('multi');
      expect(multiRev.index).toBe(2);
      expect(multiRev.next()).toEqual({ value: 300, done: false });
      expect(multiRev.next()).toEqual({ value: 200, done: false });
      expect(multiRev.next()).toEqual({ value: 100, done: false });
      expect(multiRev.index).toBe(-1);
      expect(multiRev.next()).toEqual({ value: undefined, done: true });
      expect(multiRev.prev()).toEqual({ value: 100, done: false });
      expect(multiRev.index).toBe(0);
    });

    it('never reads stale pooled buckets on reset() after key deletion and bucket reuse', () => {
      const mm = MultiMap.of(pair('a', 1), pair('a', 2));
      const fwd = mm.values('a');
      const rev = mm.reverseValues('a');

      expect(fwd.next()).toEqual({ value: 1, done: false });
      expect(rev.next()).toEqual({ value: 2, done: false });

      // Deleting 'a' returns its BucketRecord to the pool; 'b' reuses it
      mm.deleteKey('a');
      mm.set('b', 999);

      fwd.reset();
      rev.reset();
      expect(fwd.index).toBe(0);
      expect(fwd.next()).toEqual({ value: undefined, done: true });
      expect(fwd.prev()).toEqual({ value: undefined, done: true });

      expect(rev.index).toBe(-1);
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev()).toEqual({ value: undefined, done: true });

      // Re-adding 'a' binds reset() to the fresh bucket
      mm.setAll('a', Array.of(10, 20));
      fwd.reset();
      rev.reset();
      expect(Array.from(fwd)).toEqual(Array.of(10, 20));
      expect(Array.from(rev)).toEqual(Array.of(20, 10));
    });
  });

  describe('MultiMapAllValueIterator & MultiMapReverseAllValueIterator', () => {
    it('traverses all values across buckets (preserving cross-key duplicates) with pendulum recovery', () => {
      const mm = MultiMap.of(pair('a', 1), pair('b', 2), pair('a', 2), pair('b', 3));

      const fwd = mm.allValues();
      expect(fwd.kind).toBe(IteratorKind.Bidirectional);
      expect(fwd.index).toBe(0);
      expect(fwd.prev()).toEqual({ value: undefined, done: true });
      expect(fwd.next()).toEqual({ value: 1, done: false });
      expect(fwd.next()).toEqual({ value: 2, done: false });
      expect(fwd.next()).toEqual({ value: 2, done: false });
      expect(fwd.next()).toEqual({ value: 3, done: false });
      expect(fwd.index).toBe(4);
      expect(fwd.next()).toEqual({ value: undefined, done: true });

      expect(fwd.prev()).toEqual({ value: 3, done: false });
      expect(fwd.prev()).toEqual({ value: 2, done: false });
      expect(fwd.index).toBe(2);

      const rev = mm.reverseAllValues();
      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.index).toBe(3);
      expect(rev.prev()).toEqual({ value: undefined, done: true });
      expect(rev.next()).toEqual({ value: 3, done: false });
      expect(rev.next()).toEqual({ value: 2, done: false });
      expect(rev.next()).toEqual({ value: 2, done: false });
      expect(rev.next()).toEqual({ value: 1, done: false });
      expect(rev.index).toBe(-1);
      expect(rev.next()).toEqual({ value: undefined, done: true });

      expect(rev.prev()).toEqual({ value: 1, done: false });
      expect(rev.index).toBe(0);

      fwd.reset();
      rev.reset();
      expect(Array.from(fwd)).toEqual(Array.of(1, 2, 2, 3));
      expect(Array.from(rev)).toEqual(Array.of(3, 2, 2, 1));
    });
  });

  describe('Zero-allocation & Native Iterable protocol', () => {
    it('reuses a single IteratorStep and mutable tuple reference across steps', () => {
      const mm = MultiMap.of(pair('x', 1), pair('y', 2), pair('x', 3));

      const fwd = mm.bidirIter();
      const step1 = fwd.next();
      const pairRef = step1.value;
      const step2 = fwd.next();
      expect(step1).toBe(step2);
      expect(step2.value).toBe(pairRef);
      expect(pairRef).toEqual(pair('x', 3));

      const rev = mm.reverseIter();
      const revStep1 = rev.next();
      const revPairRef = revStep1.value;
      const revStep2 = rev.next();
      expect(revStep1).toBe(revStep2);
      expect(revStep2.value).toBe(revPairRef);
      expect(revPairRef).toEqual(pair('x', 3));

      const keyIt = mm.keys();
      expect(keyIt.next()).toBe(keyIt.next());

      const valIt = mm.values('x');
      expect(valIt.next()).toBe(valIt.next());

      const allValIt = mm.allValues();
      expect(allValIt.next()).toBe(allValIt.next());
    });

    it('supports native Array.from and spread on scalar iterators', () => {
      const mm = MultiMap.of(pair(1, 'a'), pair(2, 'b'), pair(1, 'c'));

      expect(Array.from(mm.keys())).toEqual(Array.of(1, 2));
      expect(Array.from(mm.reverseKeys())).toEqual(Array.of(2, 1));
      expect(Array.from(mm.values(1))).toEqual(Array.of('a', 'c'));
      expect(Array.from(mm.reverseValues(1))).toEqual(Array.of('c', 'a'));
      expect(Array.from(mm.allValues())).toEqual(Array.of('a', 'c', 'b'));
      expect(Array.from(mm.reverseAllValues())).toEqual(Array.of('b', 'c', 'a'));
    });
  });
});