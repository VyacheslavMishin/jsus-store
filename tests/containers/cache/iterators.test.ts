import { describe, expect, it } from 'vitest';
import { IteratorKind, LRUCache, MRUCache } from '../../../src';

const pair = <K, V>(k: K, v: V): [K, V] => [k, v];

describe('Cache Iterators', () => {
  describe('CacheEntryIterator - forward bidirectional traversal (MRU -> LRU) and reset', () => {
    it('exposes Bidirectional kind and starts at index 0', () => {
      const cache = new LRUCache<string, number>(4, [pair('a', 1), pair('b', 2)]);
      const it = cache.bidirIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
    });

    it('handles empty cache immediately as done', () => {
      const cache = new LRUCache<string, number>(4);
      const it = cache.bidirIter();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('iterates forward from MRU to LRU and recovers from exhausted tail via prev()', () => {
      // Insertion order: a, b, c -> MRU order: c (front), b, a (back)
      const cache = new LRUCache<string, number>(4, [pair('a', 10), pair('b', 20), pair('c', 30)]);
      const it = cache.bidirIter();

      expect(it.next()).toEqual({ value: pair('c', 30), done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: pair('b', 20), done: false });
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: pair('a', 10), done: false });
      expect(it.index).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum recovery from exhausted tail
      expect(it.prev()).toEqual({ value: pair('a', 10), done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: pair('b', 20), done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: pair('c', 30), done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('does not mutate cache recency order during traversal and reflects mutations on reset()', () => {
      const cache = new LRUCache<string, number>(3, [pair('k1', 1), pair('k2', 2)]);
      const it = cache.bidirIter();

      expect(it.next()).toEqual({ value: pair('k2', 2), done: false });
      expect(it.next()).toEqual({ value: pair('k1', 1), done: false });
      expect(it.next().done).toBe(true);

      // Traversal must not have promoted 'k1'
      expect(cache.frontKey).toBe('k2');
      expect(cache.backKey).toBe('k1');

      // Mutate order via get() and trigger eviction via set()
      cache.get('k1'); // order: k1, k2
      cache.set('k3', 3); // order: k3, k1, k2
      cache.set('k4', 4); // evicts k2 -> order: k4, k3, k1
      it.reset();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: pair('k4', 4), done: false });
      expect(it.next()).toEqual({ value: pair('k3', 3), done: false });
      expect(it.next()).toEqual({ value: pair('k1', 1), done: false });
      expect(it.next().done).toBe(true);
    });
  });

  describe('CacheReverseEntryIterator - reverse bidirectional traversal (LRU -> MRU)', () => {
    it('traverses from tail (LRU) to head (MRU) and recovers from head boundary via prev()', () => {
      // MRU order: second (front), first (back)
      const cache = new MRUCache<string, number>(4, [pair('first', 1), pair('second', 2)]);
      const it = cache.reverseIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(1);

      expect(it.next()).toEqual({ value: pair('first', 1), done: false });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: pair('second', 2), done: false });
      expect(it.index).toBe(-1);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum recovery from left boundary (-1)
      expect(it.prev()).toEqual({ value: pair('second', 2), done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: pair('first', 1), done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      cache.set('third', 3);
      it.reset();
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: pair('first', 1), done: false });
    });
  });

  describe('CacheKeyIterator & CacheReverseKeyIterator', () => {
    it('traverses keys forward and backward with pendulum recovery', () => {
      // MRU order: k3, k2, k1
      const cache = new LRUCache<string, number>(5, [pair('k1', 10), pair('k2', 20), pair('k3', 30)]);
      const fwd = cache.keys();

      expect(fwd.kind).toBe(IteratorKind.Bidirectional);
      expect(fwd.next()).toEqual({ value: 'k3', done: false });
      expect(fwd.next()).toEqual({ value: 'k2', done: false });
      expect(fwd.next()).toEqual({ value: 'k1', done: false });
      expect(fwd.next()).toEqual({ value: undefined, done: true });

      expect(fwd.prev()).toEqual({ value: 'k1', done: false });
      expect(fwd.index).toBe(2);

      const rev = cache.reverseKeys();
      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.next()).toEqual({ value: 'k1', done: false });
      expect(rev.next()).toEqual({ value: 'k2', done: false });
      expect(rev.next()).toEqual({ value: 'k3', done: false });
      expect(rev.next()).toEqual({ value: undefined, done: true });

      expect(rev.prev()).toEqual({ value: 'k3', done: false });
      expect(rev.index).toBe(0);
    });
  });

  describe('CacheValueIterator & CacheReverseValueIterator', () => {
    it('traverses values forward and backward with pendulum recovery and reset()', () => {
      // MRU order: b (200), a (100)
      const cache = new MRUCache<string, number>(4, [pair('a', 100), pair('b', 200)]);
      const fwd = cache.values();

      expect(fwd.kind).toBe(IteratorKind.Bidirectional);
      expect(fwd.next()).toEqual({ value: 200, done: false });
      expect(fwd.next()).toEqual({ value: 100, done: false });
      expect(fwd.next().done).toBe(true);
      expect(fwd.prev()).toEqual({ value: 100, done: false });

      fwd.reset();
      expect(fwd.index).toBe(0);
      expect(fwd.next()).toEqual({ value: 200, done: false });

      const rev = cache.reverseValues();
      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.next()).toEqual({ value: 100, done: false });
      expect(rev.next()).toEqual({ value: 200, done: false });
      expect(rev.next().done).toBe(true);
      expect(rev.prev()).toEqual({ value: 200, done: false });
    });
  });

  describe('Zero-allocation & Native Iterable protocol', () => {
    it('reuses a single IteratorStep and mutable [K, V] tuple reference across steps', () => {
      const cache = new LRUCache<string, number>(3, [pair('x', 1), pair('y', 2)]);
      const fwd = cache.bidirIter();

      const step1 = fwd.next();
      const pairRef = step1.value;
      const step2 = fwd.next();

      expect(step1).toBe(step2);
      expect(step2.value).toBe(pairRef);
      expect(pairRef).toEqual(pair('x', 1));

      const rev = cache.reverseIter();
      const revStep1 = rev.next();
      const revPairRef = revStep1.value;
      const revStep2 = rev.next();

      expect(revStep1).toBe(revStep2);
      expect(revStep2.value).toBe(revPairRef);
    });

    it('supports native Array.from on keys(), values(), and default Symbol.iterator', () => {
      const cache = new LRUCache<number, string>(5, [pair(1, 'one'), pair(2, 'two'), pair(3, 'three')]);

      expect(Array.from(cache.keys())).toEqual([3, 2, 1]);
      expect(Array.from(cache.reverseKeys())).toEqual([1, 2, 3]);
      expect(Array.from(cache.values())).toEqual(['three', 'two', 'one']);
      expect(Array.from(cache.reverseValues())).toEqual(['one', 'two', 'three']);
    });
  });
});
