// tests/containers/cache/two-q-cache/two-q-cache.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../../src/errors';
import { StdArray } from '../../../../src';
import type { IExtendable } from '../../../../src';
import type {
  IBidirectionalCache,
  IBoundedCache,
  ICache,
  IReadonlyCache
} from '../../../../src/containers/cache/interfaces';
import { TwoQCache } from '../../../../src';
import type { ITwoQCache, ITwoQCacheOptions } from '../../../../src';

function assertTwoQInvariants<K, V>(
  cache: TwoQCache<K, V>,
  expectedSize: number,
  expectedCapacity: number
): void {
  expect(cache.size).toBe(expectedSize);
  expect(cache.capacity).toBe(expectedCapacity);
  expect(cache.isEmpty).toBe(expectedSize === 0);
  expect(cache.isFull).toBe(expectedSize === expectedCapacity);
  expect(cache.inSize + cache.mainSize).toBe(expectedSize);
  expect(cache.ghostSize).toBeGreaterThanOrEqual(0);
  expect(cache.ghostSize).toBeLessThanOrEqual(cache.outCapacity);

  const snapshot = cache.toArray();
  expect(snapshot.length).toBe(expectedSize);

  if (expectedSize === 0) {
    expect(cache.front).toBeUndefined();
    expect(cache.back).toBeUndefined();
    expect(cache.frontKey).toBeUndefined();
    expect(cache.frontValue).toBeUndefined();
    expect(cache.backKey).toBeUndefined();
    expect(cache.backValue).toBeUndefined();
    return;
  }

  for (let i = 0; i < expectedSize; i++) {
    const [k, v] = snapshot[i];
    expect(cache.has(k)).toBe(true);
    expect(cache.peek(k)).toBe(v);
    expect(cache.hasGhost(k)).toBe(false);
  }

  const [firstKey, firstVal] = snapshot[0];
  const [lastKey, lastVal] = snapshot[expectedSize - 1];

  expect(cache.front).toEqual([firstKey, firstVal]);
  expect(cache.frontKey).toBe(firstKey);
  expect(cache.frontValue).toBe(firstVal);
  expect(cache.back).toEqual([lastKey, lastVal]);
  expect(cache.backKey).toBe(lastKey);
  expect(cache.backValue).toBe(lastVal);
}

describe('TwoQCache', () => {
  describe('Initialization, quota configuration, factories, and type guards', () => {
    it('initializes empty cache with default 25%/50% ratios and validates bounds', () => {
      const cache = new TwoQCache<string, number>(8);

      assertTwoQInvariants(cache, 0, 8);
      expect(cache.inRatio).toBe(0.25);
      expect(cache.outRatio).toBe(0.5);
      expect(cache.inCapacity).toBe(2);
      expect(cache.outCapacity).toBe(4);
      expect(cache.inSize).toBe(0);
      expect(cache.mainSize).toBe(0);
      expect(cache.ghostSize).toBe(0);
      expect(cache.has('missing')).toBe(false);
      expect(cache.hasGhost('missing')).toBe(false);
      expect(cache.peek('missing')).toBeUndefined();
      expect(cache.get('missing')).toBeUndefined();
      expect(cache.delete('missing')).toBe(false);
      expect(cache.toMap().size).toBe(0);
      expect(cache.toJSON()).toEqual([]);
      expect(cache.valueOf()).toEqual([]);
      expect(cache.toString()).toBe('TwoQCache(0/8) {}');
      expect(Object.prototype.toString.call(cache)).toBe('[object TwoQCache]');

      // Invalid capacities
      expect(() => new TwoQCache<string, number>(0)).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(-3)).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(1.5)).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(Number.NaN)).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(Number.POSITIVE_INFINITY)).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(Number.NEGATIVE_INFINITY)).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(0x40000000)).toThrow(StdError);

      // Invalid ratios
      expect(() => new TwoQCache<string, number>(4, undefined, { inRatio: 0 })).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(4, undefined, { inRatio: -0.2 })).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(4, undefined, { inRatio: 1.01 })).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(4, undefined, { inRatio: Number.NaN })).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(4, undefined, { inRatio: Number.POSITIVE_INFINITY })).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(4, undefined, { outRatio: -0.1 })).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(4, undefined, { outRatio: Number.NaN })).toThrow(StdError);
      expect(() => new TwoQCache<string, number>(4, undefined, { outRatio: Number.POSITIVE_INFINITY })).toThrow(StdError);
    });

    it('computes custom and clamped Smi quotas accurately', () => {
      const tiny = new TwoQCache<string, number>(1);
      expect(tiny.inCapacity).toBe(1);
      expect(tiny.outCapacity).toBe(1);

      const custom = new TwoQCache<string, number>(100, undefined, {
        inRatio: 0.1,
        outRatio: 2.0
      });
      expect(custom.inRatio).toBe(0.1);
      expect(custom.outRatio).toBe(2.0);
      expect(custom.inCapacity).toBe(10);
      expect(custom.outCapacity).toBe(200);

      const noGhost = new TwoQCache<string, number>(8, undefined, {
        inRatio: 1,
        outRatio: 0
      });
      expect(noGhost.inCapacity).toBe(8);
      expect(noGhost.outCapacity).toBe(0);

      // Large Smi capacity with large outRatio must clamp outCapacity safely to MAX_CAPACITY
      const maxSmi = new TwoQCache<string, number>(0x3fffffff, undefined, {
        inRatio: 0.25,
        outRatio: 4
      });
      expect(maxSmi.inCapacity).toBe(0x3fffffff >> 2);
      expect(maxSmi.outCapacity).toBe(0x3fffffff);
    });

    it('accepts initial entries in constructor and TwoQCache.from()', () => {
      const opts: ITwoQCacheOptions = { inRatio: 0.25, outRatio: 0.5 };
      const source: [string, number][] = [
        ['a', 1],
        ['b', 2],
        ['c', 3],
        ['d', 4],
        ['e', 5], // evicts 'a' to A1out
        ['f', 6], // evicts 'b' to A1out -> A1out = [b, a]
        ['a', 10] // promotes 'a' from A1out to Am (evicts 'c' to A1out -> A1out = [c, b])
      ];

      const fromCtor = new TwoQCache<string, number>(4, source, opts);
      assertTwoQInvariants(fromCtor, 4, 4);
      expect(fromCtor.mainSize).toBe(1);
      expect(fromCtor.inSize).toBe(3);
      expect(fromCtor.ghostSize).toBe(2);
      expect(fromCtor.hasGhost('a')).toBe(false);
      expect(fromCtor.hasGhost('b')).toBe(true);
      expect(fromCtor.hasGhost('c')).toBe(true);
      expect(fromCtor.toArray()).toEqual([
        ['a', 10],
        ['f', 6],
        ['e', 5],
        ['d', 4]
      ]);

      const fromFactory = TwoQCache.from<string, number>(4, source, opts);
      expect(fromFactory.toArray()).toEqual(fromCtor.toArray());
      expect(fromFactory.ghostSize).toBe(fromCtor.ghostSize);
    });

    it('identifies instances accurately via isTwoQCache()', () => {
      const cache = new TwoQCache<string, number>(4);

      expect(TwoQCache.isTwoQCache(cache)).toBe(true);
      expect(TwoQCache.isTwoQCache(null)).toBe(false);
      expect(TwoQCache.isTwoQCache(undefined)).toBe(false);
      expect(TwoQCache.isTwoQCache(123)).toBe(false);
      expect(TwoQCache.isTwoQCache([])).toBe(false);
      expect(TwoQCache.isTwoQCache(new Map())).toBe(false);
      expect(TwoQCache.isTwoQCache({})).toBe(false);
      expect(TwoQCache.isTwoQCache({ _isTwoQCache: false })).toBe(false);
    });

    it('formats toString(), inspect, toJSON(), valueOf(), and toMap()', () => {
      const cache = new TwoQCache<string, string | number>(4);
      cache.set('x', 'hello').set('y', 42);

      expect(cache.toString()).toBe("TwoQCache(2/4) { 'y' => 42, 'x' => 'hello' }");
      const inspectFn = (cache as unknown as Record<symbol, () => string>)[
        Symbol.for('nodejs.util.inspect.custom')
        ];
      expect(inspectFn.call(cache)).toBe(cache.toString());
      expect(cache.toJSON()).toEqual([
        ['y', 42],
        ['x', 'hello']
      ]);
      expect(cache.valueOf()).toEqual(cache.toJSON());

      const map = cache.toMap();
      expect(map).toBeInstanceOf(Map);
      expect([...map.entries()]).toEqual([
        ['y', 42],
        ['x', 'hello']
      ]);
    });
  });

  describe('Core O(1) 2Q mechanics (A1in FIFO, A1out ghosts, Am LRU, scan resistance)', () => {
    it('handles capacity === 1 through A1in -> A1out -> Am cycle and outRatio === 0', () => {
      const cache = new TwoQCache<string, number>(1);

      expect(cache.set('a', 1)).toBe(cache);
      assertTwoQInvariants(cache, 1, 1);
      expect(cache.inSize).toBe(1);
      expect(cache.mainSize).toBe(0);

      // 'b' evicts 'a' into A1out
      cache.set('b', 2);
      assertTwoQInvariants(cache, 1, 1);
      expect(cache.has('a')).toBe(false);
      expect(cache.hasGhost('a')).toBe(true);
      expect(cache.get('a')).toBeUndefined();

      // Re-inserting 'a' promotes from A1out into Am (evicting 'b' into A1out)
      cache.set('a', 10);
      assertTwoQInvariants(cache, 1, 1);
      expect(cache.mainSize).toBe(1);
      expect(cache.inSize).toBe(0);
      expect(cache.hasGhost('b')).toBe(true);
      expect(cache.get('a')).toBe(10);

      // New key 'c' evicts sole Am entry 'a' (Am victims do not go to A1out)
      cache.set('c', 30);
      assertTwoQInvariants(cache, 1, 1);
      expect(cache.inSize).toBe(1);
      expect(cache.mainSize).toBe(0);
      expect(cache.hasGhost('a')).toBe(false);
      expect(cache.hasGhost('b')).toBe(true);

      // capacity === 1 with outRatio === 0 (in-place reuse without ghosts)
      const noGhost = new TwoQCache<string, number>(1, undefined, { outRatio: 0 });
      noGhost.set('x', 1).set('y', 2);
      assertTwoQInvariants(noGhost, 1, 1);
      expect(noGhost.ghostSize).toBe(0);
      expect(noGhost.hasGhost('x')).toBe(false);
      expect(noGhost.get('y')).toBe(2);
    });

    it('keeps A1in strictly FIFO on repeated get() and set() updates (correlated bursts)', () => {
      const cache = new TwoQCache<string, number>(4, undefined, {
        inRatio: 0.5,
        outRatio: 0.5
      });
      // inCapacity = 2, outCapacity = 2
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      // A1in = [d, c, b, a]

      // Repeated hits & updates on oldest entry 'a' in A1in must NOT promote or reorder it
      expect(cache.get('a')).toBe(1);
      expect(cache.get('a')).toBe(1);
      cache.set('a', 100);
      expect(cache.inSize).toBe(4);
      expect(cache.mainSize).toBe(0);
      expect(cache.toArray()).toEqual([
        ['d', 4],
        ['c', 3],
        ['b', 2],
        ['a', 100]
      ]);

      // Next insertion still evicts 'a' first (strict FIFO) and sends it to A1out
      cache.set('e', 5);
      expect(cache.has('a')).toBe(false);
      expect(cache.hasGhost('a')).toBe(true);
    });

    it('protects hot Am working set from one-time sequential scan bursts', () => {
      // capacity = 8 -> inCapacity = 2, Am steady quota = 6, outCapacity = 4
      const cache = new TwoQCache<string, number>(8);

      // Warm up 6 keys into Am through A1in -> A1out -> Am
      const hotKeys = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
      for (const k of hotKeys) {
        cache.set(k, 1);
      }
      // Push hotKeys out to A1out via dummy keys
      for (let i = 0; i < 8; i++) {
        cache.set(`pad-${i}`, i);
        // Promote evicted hot keys as soon as they land in A1out
        for (const hk of hotKeys) {
          if (cache.hasGhost(hk)) {
            cache.set(hk, 999);
          }
        }
      }

      for (const hk of hotKeys) {
        expect(cache.has(hk)).toBe(true);
      }
      expect(cache.mainSize).toBe(6);
      expect(cache.inSize).toBe(2);

      // Run a 100-key one-time sequential scan
      for (let i = 0; i < 100; i++) {
        cache.set(`scan-${i}`, i);
      }

      // Every single hot key in Am survives the scan untouched
      for (const hk of hotKeys) {
        expect(cache.peek(hk)).toBe(999);
      }
      expect(cache.mainSize).toBe(6);
      expect(cache.inSize).toBe(2);
      expect(cache.ghostSize).toBe(4);
      assertTwoQInvariants(cache, 8, 8);
    });

    it('reclaims Am LRU tail when inSize < inCapacity and trims A1out to outCapacity', () => {
      // capacity = 4, inRatio = 0.5, outRatio = 0.5 -> inCapacity = 2, outCapacity = 2
      const cache = new TwoQCache<string, number>(4, undefined, {
        inRatio: 0.5,
        outRatio: 0.5
      });
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      cache.set('e', 5); // a -> A1out = [a]
      cache.set('f', 6); // b -> A1out = [b, a]
      cache.set('g', 7); // c -> A1out = [c, b] ('a' evicted from A1out)
      expect(cache.hasGhost('a')).toBe(false);
      expect(cache.hasGhost('b')).toBe(true);
      expect(cache.hasGhost('c')).toBe(true);
      expect(cache.ghostSize).toBe(2);

      // Promote 'b' and 'c' into Am -> Am = [c, b], A1in = [g, f], A1out = [e, d]
      cache.set('b', 20); // inSize(4) > 2 -> d -> A1out = [d, c], A1in = [g, f, e]
      cache.set('c', 30); // inSize(3) > 2 -> e -> A1out = [e, d], A1in = [g, f]
      expect(cache.mainSize).toBe(2);
      expect(cache.inSize).toBe(2);

      // Delete 'f' from A1in so inSize drops below inCapacity (1 < 2), then promote 'd' from A1out
      expect(cache.delete('f')).toBe(true);
      expect(cache.inSize).toBe(1);
      cache.set('d', 40); // size becomes 4 -> Am = [d, c, b] (3), A1in = [g] (1), A1out = [e]
      expect(cache.mainSize).toBe(3);
      expect(cache.inSize).toBe(1);

      // Now inSize (1) < inCapacity (2) and cache is full:
      // new key 'x' reclaims Am LRU ('b') directly (not sent to A1out) and enters A1in
      cache.set('x', 100);
      expect(cache.has('b')).toBe(false);
      expect(cache.hasGhost('b')).toBe(false);
      expect(cache.mainSize).toBe(2);
      expect(cache.inSize).toBe(2);
      expect(cache.toArray()).toEqual([
        ['d', 40],
        ['c', 30],
        ['x', 100],
        ['g', 7]
      ]);
      assertTwoQInvariants(cache, 4, 4);
    });

    it('updates Am recency on get() and set() while peek() and hasGhost() remain non-mutating', () => {
      const cache = new TwoQCache<string, number>(3);
      cache.set('a', 1).set('b', 2).set('c', 3);
      cache.set('d', 4); // a -> A1out
      cache.set('a', 10); // a -> Am (b -> A1out)
      cache.set('b', 20); // b -> Am (c -> A1out)
      // Am = [b:20, a:10], A1in = [d:4], A1out = [c]

      expect(cache.get('a')).toBe(10); // Am -> [a:10, b:20]
      expect(cache.frontKey).toBe('a');

      cache.set('b', 200); // Am -> [b:200, a:10]
      expect(cache.front).toEqual(['b', 200]);

      const before = cache.toArray();
      expect(cache.peek('a')).toBe(10);
      expect(cache.peek('c')).toBeUndefined();
      expect(cache.has('c')).toBe(false);
      expect(cache.hasGhost('c')).toBe(true);
      expect(cache.toArray()).toEqual(before);
    });
  });

  describe('Key and value edge cases (SameValueZero and undefined)', () => {
    it('supports objects, symbols, undefined keys/values, NaN, and -0/+0', () => {
      const objA = { id: 'a' };
      const sym = Symbol('k');
      const cache = new TwoQCache<unknown, unknown>(6);

      cache.set(objA, 1);
      cache.set(sym, 2);
      cache.set(undefined, 'undef-key');
      cache.set('undef-val', undefined);
      cache.set(Number.NaN, 'nan');
      cache.set(-0, 'zero');

      assertTwoQInvariants(cache, 6, 6);
      expect(cache.has(undefined)).toBe(true);
      expect(cache.get(undefined)).toBe('undef-key');
      expect(cache.has('undef-val')).toBe(true);
      expect(cache.peek('undef-val')).toBeUndefined();
      expect(cache.get('undef-val')).toBeUndefined();
      expect(cache.get(Number.NaN)).toBe('nan');
      expect(cache.get(+0)).toBe('zero');

      // Evict -0 into A1out and verify ghost lookup works with +0 (SameValueZero)
      cache.set('push', 7);
      expect(cache.has(objA)).toBe(false);
      expect(cache.hasGhost(objA)).toBe(true);

      cache.set('push2', 8);
      expect(cache.has(sym)).toBe(false);
      expect(cache.hasGhost(sym)).toBe(true);

      // Re-insert objA from ghost -> enters Am with undefined-safe handling
      cache.set(objA, undefined);
      expect(cache.has(objA)).toBe(true);
      expect(cache.peek(objA)).toBeUndefined();
      expect(cache.hasGhost(objA)).toBe(false);
    });
  });

  describe('delete(), resize(), clear(), trim(), and pool reuse', () => {
    it('deletes entries across A1in, Am, and A1out ghosts (returning false for ghosts)', () => {
      const cache = new TwoQCache<string, number>(4);
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      cache.set('e', 5); // a -> A1out
      cache.set('f', 6); // b -> A1out
      cache.set('a', 10); // a -> Am (c -> A1out)
      cache.set('b', 20); // b -> Am (d -> A1out)
      // Am = [b, a], A1in = [f, e], A1out = [d, c]

      // Delete from A1out ghost -> returns false and removes ghost for GC
      expect(cache.hasGhost('c')).toBe(true);
      expect(cache.delete('c')).toBe(false);
      expect(cache.hasGhost('c')).toBe(false);
      expect(cache.ghostSize).toBe(1);
      assertTwoQInvariants(cache, 4, 4);

      // Delete from A1in head and tail
      expect(cache.delete('f')).toBe(true);
      expect(cache.delete('f')).toBe(false);
      expect(cache.delete('e')).toBe(true);
      expect(cache.inSize).toBe(0);
      assertTwoQInvariants(cache, 2, 4);

      // Delete from Am head and sole remaining node
      expect(cache.delete('b')).toBe(true);
      expect(cache.delete('a')).toBe(true);
      assertTwoQInvariants(cache, 0, 4);
      expect(cache.ghostSize).toBe(1);

      // Re-insert 'd' (still a ghost) -> promotes to Am
      cache.set('d', 40);
      expect(cache.mainSize).toBe(1);
      expect(cache.ghostSize).toBe(0);
      assertTwoQInvariants(cache, 1, 4);
    });

    it('resize() validates bounds, recomputes quotas, and shrinks resident and ghost lists', () => {
      const cache = new TwoQCache<string, number>(8);
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4)
        .set('e', 5).set('f', 6).set('g', 7).set('h', 8);
      cache.set('i', 9);  // a -> A1out
      cache.set('j', 10); // b -> A1out
      cache.set('a', 100); // a -> Am (c -> A1out)
      cache.set('b', 200); // b -> Am (d -> A1out)
      // Am = [b, a], A1in = [j, i, h, g, f, e], A1out = [d, c]

      expect(() => cache.resize(0)).toThrow(StdError);
      expect(() => cache.resize(-2)).toThrow(StdError);
      expect(() => cache.resize(0x40000000)).toThrow(StdError);

      // Grow
      expect(cache.resize(16)).toBe(cache);
      expect(cache.inCapacity).toBe(4);
      expect(cache.outCapacity).toBe(8);
      assertTwoQInvariants(cache, 8, 16);

      // No-op same capacity
      expect(cache.resize(16)).toBe(cache);

      // Shrink to 3 -> inCapacity = 1, outCapacity = 1
      // Evicts A1in tails while inSize > 1, then trims A1out to outCapacity (1)
      expect(cache.resize(3)).toBe(cache);
      expect(cache.inCapacity).toBe(1);
      expect(cache.outCapacity).toBe(1);
      expect(cache.ghostSize).toBe(1);
      assertTwoQInvariants(cache, 3, 3);
      expect(cache.toArray()).toEqual([
        ['b', 200],
        ['a', 100],
        ['j', 10]
      ]);

      // Shrink to 1 with outRatio === 0
      const noGhost = new TwoQCache<string, number>(4, undefined, { outRatio: 0 });
      noGhost.set('k1', 1).set('k2', 2).set('k3', 3);
      noGhost.resize(1);
      expect(noGhost.outCapacity).toBe(0);
      expect(noGhost.ghostSize).toBe(0);
      assertTwoQInvariants(noGhost, 1, 1);
    });

    it('clear() and trim() handle residents, ghost-only states, and pool reuse', () => {
      const cache = new TwoQCache<string, number>(4);
      expect(cache.clear()).toBe(cache);
      expect(cache.trim()).toBe(cache);

      // Populate residents and ghosts
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4).set('e', 5);
      expect(cache.ghostSize).toBe(1);

      // Delete all residents while leaving a ghost, then clear() must purge ghost too
      cache.delete('b');
      cache.delete('c');
      cache.delete('d');
      cache.delete('e');
      expect(cache.size).toBe(0);
      expect(cache.ghostSize).toBe(1);

      expect(cache.clear()).toBe(cache);
      expect(cache.ghostSize).toBe(0);
      expect(cache.hasGhost('a')).toBe(false);
      assertTwoQInvariants(cache, 0, 4);

      // Reuse pooled shells and verify trim() preserves active residents & ghosts
      cache.set('k1', 1).set('k2', 2).set('k3', 3).set('k4', 4).set('k5', 5);
      cache.delete('k5');
      expect(cache.trim()).toBe(cache);
      assertTwoQInvariants(cache, 3, 4);
      expect(cache.hasGhost('k1')).toBe(true);
    });
  });

  describe('clone(), copyFrom(), and toArray() isolation', () => {
    it('clone() preserves ratios, Am/A1in order, and A1out ghosts without sharing pools', () => {
      const emptyClone = new TwoQCache<string, number>(4, undefined, {
        inRatio: 0.3,
        outRatio: 0.8
      }).clone();
      assertTwoQInvariants(emptyClone, 0, 4);
      expect(emptyClone.inRatio).toBe(0.3);
      expect(emptyClone.outRatio).toBe(0.8);

      const origin = new TwoQCache<string, number>(4, undefined, {
        inRatio: 0.25,
        outRatio: 0.75
      });
      origin.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      origin.set('e', 5).set('f', 6); // a, b -> A1out
      origin.set('a', 10); // a -> Am, c -> A1out

      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      assertTwoQInvariants(cloned, 4, 4);
      expect(cloned.inRatio).toBe(0.25);
      expect(cloned.outRatio).toBe(0.75);
      expect(cloned.inCapacity).toBe(origin.inCapacity);
      expect(cloned.outCapacity).toBe(origin.outCapacity);
      expect(cloned.toArray()).toEqual(origin.toArray());
      expect(cloned.ghostSize).toBe(origin.ghostSize);
      expect(cloned.hasGhost('b')).toBe(true);
      expect(cloned.hasGhost('c')).toBe(true);

      // Divergent ghost promotion on clone must not mutate origin's ghosts
      cloned.set('b', 200);
      expect(cloned.hasGhost('b')).toBe(false);
      expect(origin.hasGhost('b')).toBe(true);
      expect(origin.has('b')).toBe(false);

      // toArray returns isolated tuples
      const arr = origin.toArray();
      arr[0][1] = 9999;
      expect(origin.peek('a')).toBe(10);
    });

    it('copyFrom() handles self, populated, empty, and invalid sources', () => {
      const src = new TwoQCache<string, number>(4, undefined, {
        inRatio: 0.5,
        outRatio: 1.0
      });
      src.set('a', 1).set('b', 2).set('c', 3).set('d', 4).set('e', 5);
      src.set('a', 10); // a -> Am

      expect(src.copyFrom(src)).toBe(src);

      const dst = new TwoQCache<string, number>(2);
      dst.set('old1', 1).set('old2', 2).set('old3', 3);

      expect(dst.copyFrom(src)).toBe(dst);
      assertTwoQInvariants(dst, 4, 4);
      expect(dst.inRatio).toBe(0.5);
      expect(dst.outRatio).toBe(1.0);
      expect(dst.inCapacity).toBe(2);
      expect(dst.outCapacity).toBe(4);
      expect(dst.toArray()).toEqual(src.toArray());
      expect(dst.ghostSize).toBe(src.ghostSize);
      expect(dst.hasGhost('b')).toBe(true);
      expect(dst.has('old1')).toBe(false);

      const empty = new TwoQCache<string, number>(2);
      expect(dst.copyFrom(empty)).toBe(dst);
      assertTwoQInvariants(dst, 0, 2);
      expect(dst.ghostSize).toBe(0);

      expect(() =>
        dst.copyFrom({} as unknown as TwoQCache<string, number>)
      ).toThrow(StdError);
    });
  });

  describe('Randomized reference oracle churn', () => {
    it('matches exact 2Q reference oracle across 1,000 mixed operations', () => {
      let cap = 8;
      const inRatio = 0.25;
      const outRatio = 0.5;
      let kin = Math.max(1, cap >> 2);
      let kout = Math.max(1, cap >> 1);

      const cache = new TwoQCache<number, number>(cap, undefined, {
        inRatio,
        outRatio
      });

      const am: [number, number][] = [];
      const a1in: [number, number][] = [];
      const a1out: number[] = [];

      let seed = 0x9e3779b9;
      const nextRand = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed;
      };

      const findInPairs = (arr: [number, number][], key: number): number => {
        for (let i = 0; i < arr.length; i++) {
          if (Object.is(arr[i][0], key)) {
            return i;
          }
        }
        return -1;
      };

      const evictInToOutOracle = (): void => {
        const evicted = a1in.pop()!;
        if (kout > 0) {
          a1out.unshift(evicted[0]);
          if (a1out.length > kout) {
            a1out.pop();
          }
        }
      };

      for (let step = 0; step < 1000; step++) {
        const op = nextRand() % 10;
        const key = nextRand() % 20;

        if (op <= 2) {
          // get
          const got = cache.get(key);
          const mainIdx = findInPairs(am, key);
          if (mainIdx !== -1) {
            const [entry] = am.splice(mainIdx, 1);
            am.unshift(entry);
            expect(got).toBe(entry[1]);
          } else {
            const inIdx = findInPairs(a1in, key);
            if (inIdx !== -1) {
              expect(got).toBe(a1in[inIdx][1]);
            } else {
              expect(got).toBeUndefined();
            }
          }
        } else if (op <= 5) {
          // set
          const val = nextRand() % 1000;
          cache.set(key, val);

          const mainIdx = findInPairs(am, key);
          if (mainIdx !== -1) {
            const [entry] = am.splice(mainIdx, 1);
            entry[1] = val;
            am.unshift(entry);
          } else {
            const inIdx = findInPairs(a1in, key);
            if (inIdx !== -1) {
              a1in[inIdx][1] = val;
            } else {
              const outIdx = a1out.indexOf(key);
              if (outIdx !== -1) {
                a1out.splice(outIdx, 1);
                if (am.length + a1in.length === cap) {
                  if (a1in.length > kin || am.length === 0) {
                    evictInToOutOracle();
                  } else {
                    am.pop();
                  }
                }
                am.unshift([key, val]);
              } else {
                if (am.length + a1in.length === cap) {
                  if (a1in.length >= kin && a1in.length > 0) {
                    evictInToOutOracle();
                  } else {
                    am.pop();
                  }
                }
                a1in.unshift([key, val]);
              }
            }
          }
        } else if (op === 6) {
          // peek & has & hasGhost
          const mainIdx = findInPairs(am, key);
          const inIdx = findInPairs(a1in, key);
          const isRes = mainIdx !== -1 || inIdx !== -1;
          expect(cache.has(key)).toBe(isRes);
          expect(cache.peek(key)).toBe(
            mainIdx !== -1 ? am[mainIdx][1] : inIdx !== -1 ? a1in[inIdx][1] : undefined
          );
          expect(cache.hasGhost(key)).toBe(a1out.indexOf(key) !== -1);
        } else if (op === 7) {
          // delete
          const res = cache.delete(key);
          const mainIdx = findInPairs(am, key);
          const inIdx = findInPairs(a1in, key);
          const outIdx = a1out.indexOf(key);
          if (mainIdx !== -1) {
            am.splice(mainIdx, 1);
            expect(res).toBe(true);
          } else if (inIdx !== -1) {
            a1in.splice(inIdx, 1);
            expect(res).toBe(true);
          } else if (outIdx !== -1) {
            a1out.splice(outIdx, 1);
            expect(res).toBe(false);
          } else {
            expect(res).toBe(false);
          }
        } else if (op === 8 && step % 50 === 0) {
          // occasional resize
          cap = 1 + (nextRand() % 14);
          kin = Math.max(1, cap >> 2);
          kout = Math.max(1, cap >> 1);
          cache.resize(cap);

          while (am.length + a1in.length > cap) {
            if (a1in.length > kin || am.length === 0) {
              evictInToOutOracle();
            } else {
              am.pop();
            }
          }
          while (a1out.length > kout) {
            a1out.pop();
          }
        } else if (op === 9 && step % 190 === 0) {
          cache.clear();
          am.length = 0;
          a1in.length = 0;
          a1out.length = 0;
        }

        if (step % 25 === 0) {
          assertTwoQInvariants(cache, am.length + a1in.length, cap);
          expect(cache.mainSize).toBe(am.length);
          expect(cache.inSize).toBe(a1in.length);
          expect(cache.ghostSize).toBe(a1out.length);
          expect(cache.inCapacity).toBe(kin);
          expect(cache.outCapacity).toBe(kout);
          expect(cache.toArray()).toEqual([...am, ...a1in]);
          for (const g of a1out) {
            expect(cache.hasGhost(g)).toBe(true);
          }
        }
      }

      assertTwoQInvariants(cache, am.length + a1in.length, cap);
      expect(cache.toArray()).toEqual([...am, ...a1in]);
      expect(cache.ghostSize).toBe(a1out.length);
    });
  });

  describe('Lazy pipelines (map, filter, slice) without mutating queues', () => {
    it('supports map(), filter(), and slice() with negative/infinite/NaN bounds', () => {
      const cache = new TwoQCache<string, number>(4);
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      cache.set('e', 5); // a -> A1out
      cache.set('a', 10); // a -> Am (b -> A1out)
      // Order: Am [a:10], A1in [e:5, d:4, c:3], A1out [b]

      const snapshotBefore = cache.toArray();
      const sizesBefore = [cache.mainSize, cache.inSize, cache.ghostSize];

      const mapped = cache
        .map(([k, v], i) => `${i}:${k}=${v}`)
        .collect(StdArray<string>);
      expect(mapped.toArray()).toEqual(['0:a=10', '1:e=5', '2:d=4', '3:c=3']);

      const filtered = cache
        .filter(([, v]) => v % 2 === 0)
        .map(([k]) => k)
        .collect(StdArray<string>);
      expect(filtered.toArray()).toEqual(['a', 'd']);

      expect(cache.slice(1, 3).map(([k]) => k).collect(StdArray<string>).toArray()).toEqual([
        'e',
        'd'
      ]);
      expect(cache.slice(-2).map(([k]) => k).collect(StdArray<string>).toArray()).toEqual([
        'd',
        'c'
      ]);
      expect(cache.slice(0, Number.NaN).collect(StdArray<[string, number]>).toArray()).toEqual([]);
      expect(
        cache
          .slice(Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY)
          .map(([k]) => k)
          .collect(StdArray<string>)
          .toArray()
      ).toEqual(['a', 'e', 'd', 'c']);

      // Ensure lazy pipelines never altered queue state
      expect(cache.toArray()).toEqual(snapshotBefore);
      expect([cache.mainSize, cache.inSize, cache.ghostSize]).toEqual(sizesBefore);
      expect(cache.hasGhost('b')).toBe(true);
    });
  });

  describe('Pull eviction API (setEvict, peekVictimKey, popVictimKey)', () => {
    it('returns evicted resident key (never discarded ghost) and preserves A1out on popVictimKey()', () => {
      const cache = new TwoQCache<string, number>(4, undefined, {
        inRatio: 0.5,
        outRatio: 0.5
      });
      // inCapacity = 2, outCapacity = 2
      expect(cache.peekVictimKey()).toBeUndefined();
      expect(cache.popVictimKey()).toBeUndefined();

      expect(cache.setEvict('a', 1)).toBeUndefined();
      expect(cache.setEvict('b', 2)).toBeUndefined();
      expect(cache.setEvict('c', 3)).toBeUndefined();
      expect(cache.setEvict('d', 4)).toBeUndefined();
      expect(cache.peekVictimKey()).toBe('a');
      expect(cache.backKey).toBe('a');

      expect(cache.setEvict('e', 5)).toBe('a'); // a -> A1out = [a]
      expect(cache.setEvict('f', 6)).toBe('b'); // b -> A1out = [b, a]
      // Drops oldest ghost 'a' from A1out, must return evicted resident 'c' (not 'a')
      expect(cache.setEvict('g', 7)).toBe('c'); // c -> A1out = [c, b]
      expect(cache.hasGhost('a')).toBe(false);
      expect(cache.hasGhost('b')).toBe(true);
      expect(cache.hasGhost('c')).toBe(true);

      // Ghost hits while inSize > inCapacity evict from A1in
      expect(cache.setEvict('b', 20)).toBe('d'); // Am=[b], A1in=[g, f, e], A1out=[d, c]
      expect(cache.setEvict('c', 30)).toBe('e'); // Am=[c, b], A1in=[g, f], A1out=[e, d]

      // Drop A1in below quota so peekVictimKey() diverges from backKey
      expect(cache.delete('f')).toBe(true);
      expect(cache.setEvict('d', 40)).toBeUndefined(); // Am=[d, c, b], A1in=[g], A1out=[e]
      expect(cache.backKey).toBe('g');
      expect(cache.peekVictimKey()).toBe('b');

      // Regular miss reclaims Am LRU ('b'), without sending it to A1out
      expect(cache.setEvict('x', 100)).toBe('b');
      expect(cache.has('b')).toBe(false);
      expect(cache.hasGhost('b')).toBe(false);
      // Am=[d, c], A1in=[x, g] (inSize === inCapacity === 2), A1out=[e]

      // popVictimKey() evicts 'g' from A1in into A1out
      expect(cache.peekVictimKey()).toBe('g');
      expect(cache.popVictimKey()).toBe('g');
      expect(cache.has('g')).toBe(false);
      expect(cache.hasGhost('g')).toBe(true);

      // Now inSize (1) < inCapacity (2) -> popVictimKey() evicts Am tails, then remaining A1in
      expect(cache.popVictimKey()).toBe('c');
      expect(cache.popVictimKey()).toBe('d');
      expect(cache.popVictimKey()).toBe('x');
      expect(cache.hasGhost('x')).toBe(true);
      expect(cache.popVictimKey()).toBeUndefined();
      assertTwoQInvariants(cache, 0, 4);
    });

    it('evicts Am LRU on ghost hit when inSize === inCapacity and handles outRatio === 0', () => {
      const gCache = new TwoQCache<string, number>(4, undefined, {
        inRatio: 0.5,
        outRatio: 0.5
      });
      gCache.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      gCache.set('e', 5); // a -> A1out
      gCache.set('f', 6); // b -> A1out
      gCache.set('a', 10); // c -> A1out, Am=[a], A1in=[f, e, d]
      gCache.set('b', 20); // d -> A1out, Am=[b, a], A1in=[f, e] (inSize === inCapacity === 2)

      expect(gCache.setEvict('c', 30)).toBe('a');
      expect(gCache.has('e')).toBe(true);
      expect(gCache.has('a')).toBe(false);
      assertTwoQInvariants(gCache, 4, 4);

      const noGhost = new TwoQCache<string, number | undefined>(2, undefined, { outRatio: 0 });
      expect(noGhost.setEvict('u', undefined)).toBeUndefined();
      expect(noGhost.setEvict('v', 2)).toBeUndefined();
      expect(noGhost.setEvict('w', 3)).toBe('u');
      expect(noGhost.hasGhost('u')).toBe(false);
      expect(noGhost.popVictimKey()).toBe('v');
      expect(noGhost.hasGhost('v')).toBe(false);
      expect(noGhost.popVictimKey()).toBe('w');
      expect(noGhost.popVictimKey()).toBeUndefined();
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlyCache<string, number> = new TwoQCache<string, number>(2);

      // @ts-expect-error get is absent on readonly cache view
      ro.get('a');
      // @ts-expect-error set is absent on readonly cache view
      ro.set('a', 1);
      // @ts-expect-error delete is absent on readonly cache view
      ro.delete('a');
      // @ts-expect-error clear is absent on readonly cache view
      ro.clear();

      const cache = new TwoQCache<string, number>(2);
      // @ts-expect-error key must be string
      cache.set(123, 1);
      // @ts-expect-error value must be number
      cache.set('a', 'invalid');
      // @ts-expect-error hasGhost key must be string
      cache.hasGhost(123);
      // @ts-expect-error copyFrom requires matching type arguments
      cache.copyFrom(new TwoQCache<string, string>(2));
    };

    it('satisfies full cache interface hierarchy', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<TwoQCache<string, number>>().toExtend<ITwoQCache<string, number>>();
      expectTypeOf<TwoQCache<string, number>>().toExtend<IBidirectionalCache<string, number>>();
      expectTypeOf<TwoQCache<string, number>>().toExtend<IBoundedCache<string, number>>();
      expectTypeOf<TwoQCache<string, number>>().toExtend<ICache<string, number>>();
      expectTypeOf<TwoQCache<string, number>>().toExtend<IReadonlyCache<string, number>>();
      expectTypeOf<TwoQCache<string, number>>().toExtend<IExtendable<readonly [string, number]>>();
    });
  });
});