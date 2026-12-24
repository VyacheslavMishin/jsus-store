import { describe, expect, it } from 'vitest';
import { StdError } from '../../../src/errors';
import { IteratorKind, MRUCache, StdArray, StdMap } from '../../../src';

const pair = <K, V>(k: K, v: V): [K, V] => [k, v];

describe('MRUCache', () => {
  describe('Construction & capacity validation', () => {
    it('initializes an empty cache with valid capacity', () => {
      const cache = new MRUCache<string, number>(4);

      expect(cache.size).toBe(0);
      expect(cache.capacity).toBe(4);
      expect(cache.isEmpty).toBe(true);
      expect(cache.isFull).toBe(false);
      expect(cache.front).toBeUndefined();
      expect(cache.back).toBeUndefined();
      expect(cache.frontKey).toBeUndefined();
      expect(cache.frontValue).toBeUndefined();
      expect(cache.backKey).toBeUndefined();
      expect(cache.backValue).toBeUndefined();
    });

    it('pre-populates entries via optional constructor iterable using MRU eviction', () => {
      // a -> [a]
      // b -> [b, a]
      // c -> [c, b, a]
      // d -> evicts 'c' (MRU) -> [d, b, a]
      const cache = new MRUCache<string, number>(3, [
        pair('a', 1),
        pair('b', 2),
        pair('c', 3),
        pair('d', 4)
      ]);

      expect(cache.size).toBe(3);
      expect(cache.isFull).toBe(true);
      expect(cache.has('c')).toBe(false);
      expect(cache.toArray()).toEqual([pair('d', 4), pair('b', 2), pair('a', 1)]);
    });

    it('throws RangeError for invalid capacities', () => {
      expect(() => new MRUCache(0)).toThrow(StdError);
      expect(() => new MRUCache(-5)).toThrow(StdError);
      expect(() => new MRUCache(2.5)).toThrow(StdError);
      expect(() => new MRUCache(Number.NaN)).toThrow(StdError);
      expect(() => new MRUCache(Number.POSITIVE_INFINITY)).toThrow(StdError);
      expect(() => new MRUCache(0x40000000)).toThrow(StdError);
      expect(new MRUCache(0x3fffffff).capacity).toBe(0x3fffffff);
    });

    it('identifies instances accurately via isMRUCache()', () => {
      const cache = new MRUCache<string, number>(2);

      expect(MRUCache.isMRUCache(cache)).toBe(true);
      expect(MRUCache.isMRUCache(null)).toBe(false);
      expect(MRUCache.isMRUCache(undefined)).toBe(false);
      expect(MRUCache.isMRUCache(123)).toBe(false);
      expect(MRUCache.isMRUCache([])).toBe(false);
      expect(MRUCache.isMRUCache(new Map())).toBe(false);
      expect(MRUCache.isMRUCache({})).toBe(false);
      expect(MRUCache.isMRUCache({ _isMRUCache: false })).toBe(false);
    });
  });

  describe('Core CRUD, recency promotion & MRU eviction policy', () => {
    it('handles undefined values distinctly from cache misses', () => {
      const cache = new MRUCache<string, number | undefined>(2);
      cache.set('missing', undefined);

      expect(cache.has('missing')).toBe(true);
      expect(cache.get('missing')).toBeUndefined();
      expect(cache.peek('missing')).toBeUndefined();
      expect(cache.has('absent')).toBe(false);
    });

    it('promotes entries on get() and set() update, but not on peek() or has()', () => {
      const cache = new MRUCache<string, number>(3);
      cache.set('a', 1).set('b', 2).set('c', 3);
      // Order: c (front), b, a (back)

      expect(cache.peek('a')).toBe(1);
      expect(cache.has('a')).toBe(true);
      expect(cache.frontKey).toBe('c');
      expect(cache.backKey).toBe('a');

      // get('a') promotes 'a' to front -> order: a, c, b
      expect(cache.get('a')).toBe(1);
      expect(cache.frontKey).toBe('a');
      expect(cache.backKey).toBe('b');

      // set('b', 20) updates value and promotes 'b' to front -> order: b, a, c
      cache.set('b', 20);
      expect(cache.front).toEqual(pair('b', 20));
      expect(cache.back).toEqual(pair('c', 3));
    });

    it('evicts the most recently used (front) entry when full', () => {
      const cache = new MRUCache<string, number>(3);
      cache.set('a', 1).set('b', 2).set('c', 3);
      // Order: c (front), b, a (back)

      // Touch 'a' so 'a' becomes MRU (front) -> order: a (front), c, b (back)
      cache.get('a');

      // Inserting 'd' must evict 'a' (front), preserving 'c' and 'b'
      cache.set('d', 4);

      expect(cache.size).toBe(3);
      expect(cache.has('a')).toBe(false);
      expect(cache.get('a')).toBeUndefined();
      expect(cache.toArray()).toEqual([pair('d', 4), pair('c', 3), pair('b', 2)]);
    });

    it('works accurately with single-element capacity (capacity = 1)', () => {
      const cache = new MRUCache<string, number>(1);
      cache.set('a', 1);

      expect(cache.isFull).toBe(true);
      expect(cache.front).toEqual(pair('a', 1));
      expect(cache.back).toEqual(pair('a', 1));

      cache.set('b', 2);
      expect(cache.size).toBe(1);
      expect(cache.has('a')).toBe(false);
      expect(cache.front).toEqual(pair('b', 2));
      expect(cache.back).toEqual(pair('b', 2));
    });

    it('deletes head, middle, and tail entries cleanly', () => {
      const cache = new MRUCache<string, number>(4);
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      // Order: d (head), c, b, a (tail)

      expect(cache.delete('nonexistent')).toBe(false);

      // Delete middle
      expect(cache.delete('c')).toBe(true);
      expect(cache.toArray()).toEqual([pair('d', 4), pair('b', 2), pair('a', 1)]);

      // Delete head
      expect(cache.delete('d')).toBe(true);
      expect(cache.frontKey).toBe('b');

      // Delete tail
      expect(cache.delete('a')).toBe(true);
      expect(cache.frontKey).toBe('b');
      expect(cache.backKey).toBe('b');

      // Delete last remaining
      expect(cache.delete('b')).toBe(true);
      expect(cache.isEmpty).toBe(true);
      expect(cache.front).toBeUndefined();
      expect(cache.back).toBeUndefined();
    });
  });
  describe('resize(), clear(), trim() & Zero-Allocation Node Pool', () => {
    it('resizes capacity upward and downward with MRU (front) eviction', () => {
      const cache = new MRUCache<string, number>(4, [
        pair('a', 1),
        pair('b', 2),
        pair('c', 3),
        pair('d', 4)
      ]);
      // Order: d (head), c, b, a (tail)

      // Resizing down to 2 evicts the 2 most recently used entries ('d' and 'c')
      cache.resize(2);
      expect(cache.capacity).toBe(2);
      expect(cache.size).toBe(2);
      expect(cache.toArray()).toEqual([pair('b', 2), pair('a', 1)]);

      cache.resize(5);
      expect(cache.capacity).toBe(5);
      expect(cache.isFull).toBe(false);
      cache.set('e', 5);
      expect(cache.size).toBe(3);

      expect(() => cache.resize(0)).toThrow(StdError);
      expect(() => cache.resize(-1)).toThrow(StdError);
    });

    it('overwrites the MRU head node in-place on eviction and reuses pooled nodes after delete()', () => {
      const cache = new MRUCache<string, number>(2);
      cache.set('a', 1);
      const nodeA = cache._head;
      cache.set('b', 2);
      const nodeB = cache._head;

      expect(nodeA).not.toBeNull();
      expect(nodeB).not.toBeNull();

      // Evicting 'b' (head) must overwrite nodeB in-place without allocating a new node
      cache.set('c', 3);
      expect(cache._head).toBe(nodeB);
      expect(cache._head?.key).toBe('c');
      expect(cache._head?.value).toBe(3);
      expect(cache.backKey).toBe('a');

      // Deleting 'c' returns nodeB to freeList; subsequent set('d', 4) must reuse nodeB
      cache.delete('c');
      cache.set('d', 4);
      expect(cache._head).toBe(nodeB);

      // clear() pools all nodes; trim() purges the pool cleanly
      cache.clear();
      expect(cache.isEmpty).toBe(true);
      cache.trim();
      cache.set('fresh', 100);
      expect(cache.size).toBe(1);
    });
  });

  describe('extend(), Lazy Pipelines & Debugging helpers', () => {
    it('supports bulk extend() and preserves pipeline iterator capabilities', () => {
      const cache = new MRUCache<string, number>(4);
      cache.extend([pair('a', 1), pair('b', 2), pair('c', 3), pair('d', 4)]);
      // Order: d, c, b, a

      const mapped = cache.map(([k, v]) => `${k}:${v}`);
      expect(mapped.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(mapped.collect(StdArray).toArray()).toEqual(['d:4', 'c:3', 'b:2', 'a:1']);

      const filtered = cache.filter(([, v]) => v % 2 === 0);
      expect(filtered.iterator().kind).toBe(IteratorKind.Forward);
      expect(filtered.collect(StdMap).toArray()).toEqual([pair('d', 4), pair('b', 2)]);

      const sliced = cache.slice(1, 3);
      expect(sliced.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(sliced.map(([k, v]) => pair(k, v)).collect(StdArray).toArray()).toEqual([
        pair('c', 3),
        pair('b', 2)
      ]);
    });

    it('creates an independent clone preserving capacity and MRU->LRU eviction order', () => {
      const emptyCopy = new MRUCache<string, number>(4).clone();
      expect(emptyCopy.capacity).toBe(4);
      expect(emptyCopy.isEmpty).toBe(true);

      const mru = new MRUCache<string, number>(3);
      mru.set('a', 1).set('b', 2).set('c', 3); // MRU -> LRU: c, b, a
      mru.get('a'); // MRU -> LRU: a, c, b

      const copy = mru.clone();
      expect(copy).not.toBe(mru);
      expect(copy.capacity).toBe(3);
      expect(copy.toArray()).toEqual([
        ['a', 1],
        ['c', 3],
        ['b', 2]
      ]);

      // Eviction on clone must evict 'a' (MRU) and never mutate original
      copy.set('d', 4);
      expect(copy.has('a')).toBe(false);
      expect(mru.peek('a')).toBe(1);
      expect(mru.has('d')).toBe(false);
    });

    it('implements toString(), toMap(), toJSON(), valueOf(), and Node inspect', () => {
      const empty = new MRUCache<string, number>(3);
      expect(Object.prototype.toString.call(empty)).toBe('[object MRUCache]');
      expect(empty.toString()).toBe('MRUCache(0/3) {}');

      const cache = new MRUCache<string, number>(3, [pair('x', 10), pair('y', 20)]);
      expect(cache.toString()).toBe("MRUCache(2/3) { 'y' => 20, 'x' => 10 }");
      const inspectFn = Reflect.get(cache, Symbol.for('nodejs.util.inspect.custom')) as () => string;
      expect(inspectFn.call(cache)).toBe(cache.toString());
      expect(cache.toJSON()).toEqual([pair('y', 20), pair('x', 10)]);
      expect(cache.valueOf()).toEqual([pair('y', 20), pair('x', 10)]);

      const nativeMap = cache.toMap();
      expect(nativeMap).toBeInstanceOf(Map);
      expect(Array.from(nativeMap.entries())).toEqual([pair('y', 20), pair('x', 10)]);
    });
  });

  describe('Pull eviction API (setEvict, peekVictimKey, popVictimKey)', () => {
    it('returns undefined on empty cache and evicts in MRU order', () => {
      const cache = new MRUCache<string, number>(3);
      expect(cache.peekVictimKey()).toBeUndefined();
      expect(cache.popVictimKey()).toBeUndefined();

      expect(cache.setEvict('a', 1)).toBeUndefined();
      expect(cache.setEvict('b', 2)).toBeUndefined();
      expect(cache.setEvict('c', 3)).toBeUndefined();
      // Order: c (front), b, a (back)

      expect(cache.setEvict('a', 10)).toBeUndefined();
      // Order: a (front), c, b (back)
      expect(cache.peekVictimKey()).toBe('a');
      expect(cache.frontKey).toBe('a');

      expect(cache.setEvict('d', 4)).toBe('a');
      // Order: d (front), c, b (back)
      expect(cache.has('a')).toBe(false);
      expect(cache.peekVictimKey()).toBe('d');

      expect(cache.popVictimKey()).toBe('d');
      expect(cache.popVictimKey()).toBe('c');
      expect(cache.popVictimKey()).toBe('b');
      expect(cache.popVictimKey()).toBeUndefined();
      expect(cache.isEmpty).toBe(true);
    });

    it('handles undefined values, capacity === 1, and node pool reuse', () => {
      const undefCache = new MRUCache<string, number | undefined>(2);
      expect(undefCache.setEvict('u', undefined)).toBeUndefined();
      expect(undefCache.setEvict('v', 2)).toBeUndefined();
      expect(undefCache.get('u')).toBeUndefined(); // promotes 'u' to MRU
      expect(undefCache.setEvict('w', 3)).toBe('u');
      expect(undefCache.has('u')).toBe(false);

      const single = new MRUCache<string, number>(1);
      expect(single.setEvict('x', 1)).toBeUndefined();
      expect(single.peekVictimKey()).toBe('x');
      expect(single.setEvict('y', 2)).toBe('x');
      expect(single.popVictimKey()).toBe('y');
      expect(single.popVictimKey()).toBeUndefined();

      const pooled = new MRUCache<string, number>(2);
      pooled.set('a', 1);
      pooled.set('b', 2);
      const nodeB = pooled._head;

      expect(pooled.popVictimKey()).toBe('b');
      expect(pooled.setEvict('c', 3)).toBeUndefined();
      expect(pooled._head).toBe(nodeB);
    });
  });
});
