// tests/containers/cache/slru-cache/slru-cache.test.ts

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
import { SLRUCache } from '../../../../src';
import type { ISLRUCache, ISLRUCacheOptions } from '../../../../src';

function assertSLRUInvariants<K, V>(
  cache: SLRUCache<K, V>,
  expectedSize: number,
  expectedCapacity: number
): void {
  expect(cache.size).toBe(expectedSize);
  expect(cache.capacity).toBe(expectedCapacity);
  expect(cache.isEmpty).toBe(expectedSize === 0);
  expect(cache.isFull).toBe(expectedSize === expectedCapacity);
  expect(cache.protectedSize + cache.probationarySize).toBe(expectedSize);
  expect(cache.protectedSize).toBeGreaterThanOrEqual(0);
  expect(cache.protectedSize).toBeLessThanOrEqual(cache.protectedCapacity);
  expect(cache.probationarySize).toBeGreaterThanOrEqual(0);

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
    expect(cache.isProtected(k)).toBe(i < cache.protectedSize);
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

describe('SLRUCache', () => {
  describe('Initialization, ratio configuration, factories, and type guards', () => {
    it('initializes empty cache with default 80% protectedRatio and validates bounds', () => {
      const cache = new SLRUCache<string, number>(10);

      assertSLRUInvariants(cache, 0, 10);
      expect(cache.protectedRatio).toBe(0.8);
      expect(cache.protectedCapacity).toBe(8);
      expect(cache.protectedSize).toBe(0);
      expect(cache.probationarySize).toBe(0);
      expect(cache.has('missing')).toBe(false);
      expect(cache.isProtected('missing')).toBe(false);
      expect(cache.peek('missing')).toBeUndefined();
      expect(cache.get('missing')).toBeUndefined();
      expect(cache.delete('missing')).toBe(false);
      expect(cache.toMap().size).toBe(0);
      expect(cache.toJSON()).toEqual([]);
      expect(cache.valueOf()).toEqual([]);
      expect(cache.toString()).toBe('SLRUCache(0/10) {}');
      expect(Object.prototype.toString.call(cache)).toBe('[object SLRUCache]');

      // Invalid capacities
      expect(() => new SLRUCache<string, number>(0)).toThrow(StdError);
      expect(() => new SLRUCache<string, number>(-3)).toThrow(StdError);
      expect(() => new SLRUCache<string, number>(1.5)).toThrow(StdError);
      expect(() => new SLRUCache<string, number>(Number.NaN)).toThrow(StdError);
      expect(() => new SLRUCache<string, number>(Number.POSITIVE_INFINITY)).toThrow(StdError);
      expect(() => new SLRUCache<string, number>(Number.NEGATIVE_INFINITY)).toThrow(StdError);
      expect(() => new SLRUCache<string, number>(0x40000000)).toThrow(StdError);

      // Invalid protectedRatio
      expect(() => new SLRUCache<string, number>(4, undefined, { protectedRatio: -0.01 })).toThrow(StdError);
      expect(() => new SLRUCache<string, number>(4, undefined, { protectedRatio: 1.01 })).toThrow(StdError);
      expect(() => new SLRUCache<string, number>(4, undefined, { protectedRatio: Number.NaN })).toThrow(StdError);
      expect(() => new SLRUCache<string, number>(4, undefined, { protectedRatio: Number.POSITIVE_INFINITY })).toThrow(StdError);
      expect(() => new SLRUCache<string, number>(4, undefined, { protectedRatio: Number.NEGATIVE_INFINITY })).toThrow(StdError);
    });

    it('computes custom and edge Smi protectedCapacity accurately', () => {
      const tiny = new SLRUCache<string, number>(1);
      expect(tiny.protectedCapacity).toBe(1);

      const capTwo = new SLRUCache<string, number>(2);
      expect(capTwo.protectedCapacity).toBe(1);

      const capFour = new SLRUCache<string, number>(4);
      expect(capFour.protectedCapacity).toBe(3);

      const zeroProt = new SLRUCache<string, number>(5, undefined, { protectedRatio: 0 });
      expect(zeroProt.protectedRatio).toBe(0);
      expect(zeroProt.protectedCapacity).toBe(0);

      const fullProt = new SLRUCache<string, number>(5, undefined, { protectedRatio: 1 });
      expect(fullProt.protectedRatio).toBe(1);
      expect(fullProt.protectedCapacity).toBe(5);

      const maxSmi = new SLRUCache<string, number>(0x3fffffff);
      expect(maxSmi.protectedCapacity).toBeLessThanOrEqual(0x3fffffff);
      expect(maxSmi.protectedCapacity).toBeGreaterThan(0);
    });

    it('accepts initial entries in constructor and SLRUCache.from()', () => {
      const opts: ISLRUCacheOptions = { protectedRatio: 0.5 }; // protectedCapacity = 2
      const source: [string, number][] = [
        ['a', 1],
        ['b', 2],
        ['a', 10], // promotes 'a' to protected
        ['c', 3],
        ['d', 4],
        ['e', 5] // evicts probationary LRU ('b')
      ];

      const fromCtor = new SLRUCache<string, number>(4, source, opts);
      assertSLRUInvariants(fromCtor, 4, 4);
      expect(fromCtor.protectedSize).toBe(1);
      expect(fromCtor.probationarySize).toBe(3);
      expect(fromCtor.has('b')).toBe(false);
      expect(fromCtor.isProtected('a')).toBe(true);
      expect(fromCtor.toArray()).toEqual([
        ['a', 10],
        ['e', 5],
        ['d', 4],
        ['c', 3]
      ]);

      const fromFactory = SLRUCache.from<string, number>(4, source, opts);
      expect(fromFactory.toArray()).toEqual(fromCtor.toArray());
      expect(fromFactory.protectedSize).toBe(fromCtor.protectedSize);
    });

    it('identifies instances accurately via isSLRUCache()', () => {
      const cache = new SLRUCache<string, number>(4);

      expect(SLRUCache.isSLRUCache(cache)).toBe(true);
      expect(SLRUCache.isSLRUCache(null)).toBe(false);
      expect(SLRUCache.isSLRUCache(undefined)).toBe(false);
      expect(SLRUCache.isSLRUCache(123)).toBe(false);
      expect(SLRUCache.isSLRUCache([])).toBe(false);
      expect(SLRUCache.isSLRUCache(new Map())).toBe(false);
      expect(SLRUCache.isSLRUCache({})).toBe(false);
      expect(SLRUCache.isSLRUCache({ _isSLRUCache: false })).toBe(false);
    });

    it('formats toString(), inspect, toJSON(), valueOf(), and toMap()', () => {
      const cache = new SLRUCache<string, string | number>(4);
      cache.set('x', 'hello').set('y', 42).get('x');

      expect(cache.toString()).toBe("SLRUCache(2/4) { 'x' => 'hello', 'y' => 42 }");
      const inspectFn = (cache as unknown as Record<symbol, () => string>)[
        Symbol.for('nodejs.util.inspect.custom')
        ];
      expect(inspectFn.call(cache)).toBe(cache.toString());
      expect(cache.toJSON()).toEqual([
        ['x', 'hello'],
        ['y', 42]
      ]);
      expect(cache.valueOf()).toEqual(cache.toJSON());

      const map = cache.toMap();
      expect(map).toBeInstanceOf(Map);
      expect([...map.entries()]).toEqual([
        ['x', 'hello'],
        ['y', 42]
      ]);
    });
  });

  describe('Core O(1) SLRU mechanics (promotion, cascade demotion, scan protection)', () => {
    it('handles capacity === 1 with default ratio and protectedRatio === 0', () => {
      const cache = new SLRUCache<string, number>(1);

      expect(cache.set('a', 1)).toBe(cache);
      assertSLRUInvariants(cache, 1, 1);
      expect(cache.probationarySize).toBe(1);
      expect(cache.protectedSize).toBe(0);

      // get() promotes sole entry to protected
      expect(cache.get('a')).toBe(1);
      assertSLRUInvariants(cache, 1, 1);
      expect(cache.protectedSize).toBe(1);
      expect(cache.probationarySize).toBe(0);
      expect(cache.isProtected('a')).toBe(true);

      // Re-reading protected head is a no-op
      expect(cache.get('a')).toBe(1);

      // New key evicts sole protected entry in place into probationary
      cache.set('b', 2);
      assertSLRUInvariants(cache, 1, 1);
      expect(cache.has('a')).toBe(false);
      expect(cache.isProtected('b')).toBe(false);
      expect(cache.probationarySize).toBe(1);

      // Pure LRU fallback when protectedRatio === 0
      const pureLru = new SLRUCache<string, number>(1, undefined, { protectedRatio: 0 });
      pureLru.set('x', 10);
      expect(pureLru.get('x')).toBe(10);
      expect(pureLru.isProtected('x')).toBe(false);
      expect(pureLru.protectedSize).toBe(0);
    });

    it('promotes probationary hits to protected and cascades protected LRU tail back to probationary MRU', () => {
      // capacity = 4, protectedRatio = 0.5 -> protectedCapacity = 2
      const cache = new SLRUCache<string, number>(4, undefined, { protectedRatio: 0.5 });
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      // prob = [d, c, b, a]
      assertSLRUInvariants(cache, 4, 4);
      expect(cache.protectedSize).toBe(0);

      // Promote 'a' and 'b' into protected -> prot = [b, a], prob = [d, c]
      expect(cache.get('a')).toBe(1);
      expect(cache.get('b')).toBe(2);
      expect(cache.protectedSize).toBe(2);
      expect(cache.probationarySize).toBe(2);
      expect(cache.toArray()).toEqual([
        ['b', 2],
        ['a', 1],
        ['d', 4],
        ['c', 3]
      ]);

      // Promote 'c' when protected is full -> demotes 'a' (protected LRU) to probationary MRU
      expect(cache.get('c')).toBe(3);
      assertSLRUInvariants(cache, 4, 4);
      expect(cache.toArray()).toEqual([
        ['c', 3],
        ['b', 2],
        ['a', 1],
        ['d', 4]
      ]);
      expect(cache.isProtected('a')).toBe(false);
      expect(cache.isProtected('c')).toBe(true);

      // New insertion evicts probationary LRU ('d'), keeping demoted 'a' alive
      cache.set('e', 5);
      expect(cache.has('d')).toBe(false);
      expect(cache.has('a')).toBe(true);
      expect(cache.toArray()).toEqual([
        ['c', 3],
        ['b', 2],
        ['e', 5],
        ['a', 1]
      ]);
    });

    it('protects hot protected working set from sequential scan bursts', () => {
      // capacity = 8, default ratio = 0.8 -> protectedCapacity = 6
      const cache = new SLRUCache<string, number>(8);
      const hotKeys = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];

      for (const hk of hotKeys) {
        cache.set(hk, 100);
        cache.get(hk);
      }
      expect(cache.protectedSize).toBe(6);
      expect(cache.probationarySize).toBe(0);

      // Stream 100 sequential one-off scan keys
      for (let i = 0; i < 100; i++) {
        cache.set(`scan-${i}`, i);
      }

      assertSLRUInvariants(cache, 8, 8);
      expect(cache.protectedSize).toBe(6);
      expect(cache.probationarySize).toBe(2);
      for (const hk of hotKeys) {
        expect(cache.peek(hk)).toBe(100);
        expect(cache.isProtected(hk)).toBe(true);
      }
    });

    it('handles protectedRatio === 0 (pure LRU) and protectedRatio === 1 (full protected fallback)', () => {
      const zeroProt = new SLRUCache<string, number>(3, undefined, { protectedRatio: 0 });
      zeroProt.set('a', 1).set('b', 2).set('c', 3);
      zeroProt.get('a'); // stays in probationary MRU: [a, c, b]
      zeroProt.set('a', 10);
      expect(zeroProt.protectedSize).toBe(0);
      expect(zeroProt.toArray()).toEqual([
        ['a', 10],
        ['c', 3],
        ['b', 2]
      ]);
      zeroProt.set('d', 4);
      expect(zeroProt.has('b')).toBe(false);

      const fullProt = new SLRUCache<string, number>(3, undefined, { protectedRatio: 1 });
      fullProt.set('a', 1).set('b', 2).set('c', 3);
      fullProt.get('a');
      fullProt.get('b');
      fullProt.get('c');
      expect(fullProt.protectedSize).toBe(3);
      expect(fullProt.probationarySize).toBe(0);

      // All slots are protected -> new key evicts protected LRU ('a') and enters probationary
      fullProt.set('d', 4);
      assertSLRUInvariants(fullProt, 3, 3);
      expect(fullProt.has('a')).toBe(false);
      expect(fullProt.protectedSize).toBe(2);
      expect(fullProt.probationarySize).toBe(1);
      expect(fullProt.toArray()).toEqual([
        ['c', 3],
        ['b', 2],
        ['d', 4]
      ]);
    });

    it('updates recency on set() in both segments while peek() and isProtected() remain non-mutating', () => {
      const cache = new SLRUCache<string, number>(4, undefined, { protectedRatio: 0.5 });
      cache.set('a', 1).set('b', 2).set('c', 3);
      cache.get('a'); // prot=[a], prob=[c, b]

      // set() update on probationary key promotes it to protected MRU
      cache.set('b', 20);
      expect(cache.isProtected('b')).toBe(true);
      expect(cache.toArray()).toEqual([
        ['b', 20],
        ['a', 1],
        ['c', 3]
      ]);

      // set() update on protected key moves it to protected MRU
      cache.set('a', 10);
      expect(cache.front).toEqual(['a', 10]);

      const before = cache.toArray();
      expect(cache.peek('c')).toBe(3);
      expect(cache.has('c')).toBe(true);
      expect(cache.isProtected('c')).toBe(false);
      expect(cache.toArray()).toEqual(before);
    });
  });

  describe('Key and value edge cases (SameValueZero and undefined)', () => {
    it('supports objects, symbols, undefined keys/values, NaN, and -0/+0', () => {
      const objA = { id: 'a' };
      const sym = Symbol('k');
      const cache = new SLRUCache<unknown, unknown>(6);

      cache.set(objA, 1);
      cache.set(sym, 2);
      cache.set(undefined, 'undef-key');
      cache.set('undef-val', undefined);
      cache.set(Number.NaN, 'nan');
      cache.set(-0, 'zero');

      assertSLRUInvariants(cache, 6, 6);
      expect(cache.has(undefined)).toBe(true);
      expect(cache.get(undefined)).toBe('undef-key');
      expect(cache.isProtected(undefined)).toBe(true);

      expect(cache.has('undef-val')).toBe(true);
      expect(cache.peek('undef-val')).toBeUndefined();
      expect(cache.get('undef-val')).toBeUndefined();
      expect(cache.isProtected('undef-val')).toBe(true);

      expect(cache.get(Number.NaN)).toBe('nan');
      expect(cache.isProtected(Number.NaN)).toBe(true);

      expect(cache.get(+0)).toBe('zero');
      expect(cache.isProtected(-0)).toBe(true);

      expect(cache.delete(sym)).toBe(true);
      expect(cache.delete(objA)).toBe(true);
      assertSLRUInvariants(cache, 4, 6);
    });
  });

  describe('delete(), resize(), clear(), trim(), and pool reuse', () => {
    it('deletes sole, head, middle, and tail nodes cleanly across both segments', () => {
      const cache = new SLRUCache<string, number>(6, undefined, { protectedRatio: 0.5 });
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4).set('e', 5).set('f', 6);
      cache.get('a');
      cache.get('b');
      cache.get('c');
      // protected = [c, b, a], probationary = [f, e, d]

      // Delete middle of protected and middle of probationary
      expect(cache.delete('b')).toBe(true);
      expect(cache.delete('b')).toBe(false);
      expect(cache.delete('e')).toBe(true);
      assertSLRUInvariants(cache, 4, 6);

      // Delete heads and tails
      expect(cache.delete('c')).toBe(true);
      expect(cache.delete('a')).toBe(true);
      expect(cache.protectedSize).toBe(0);
      expect(cache.delete('f')).toBe(true);
      expect(cache.delete('d')).toBe(true);
      assertSLRUInvariants(cache, 0, 6);

      // Reuse pooled shells
      cache.set('x', 10).set('y', 20).get('x');
      assertSLRUInvariants(cache, 2, 6);
    });

    it('resize() validates bounds, grows cleanly, and shrinks by demoting excess protected then evicting probationary', () => {
      const cache = new SLRUCache<string, number>(8, undefined, { protectedRatio: 0.5 });
      // protectedCapacity = 4
      cache.set('q1', 1).set('q2', 2);
      cache.set('p1', 10).set('p2', 20).set('p3', 30).set('p4', 40);
      cache.get('p1');
      cache.get('p2');
      cache.get('p3');
      cache.get('p4');
      // protected = [p4, p3, p2, p1] (4), probationary = [q2, q1] (2)

      expect(() => cache.resize(0)).toThrow(StdError);
      expect(() => cache.resize(-1)).toThrow(StdError);
      expect(() => cache.resize(0x40000000)).toThrow(StdError);

      // Grow
      expect(cache.resize(12)).toBe(cache);
      expect(cache.protectedCapacity).toBe(6);
      assertSLRUInvariants(cache, 6, 12);

      // No-op same capacity
      expect(cache.resize(12)).toBe(cache);

      // Shrink to 3 -> new protectedCapacity = 1
      // Demotes p1, p2, p3 into probationary MRU ([p3, p2, p1, q2, q1]), then evicts q1, q2, p1
      expect(cache.resize(3)).toBe(cache);
      expect(cache.protectedCapacity).toBe(1);
      assertSLRUInvariants(cache, 3, 3);
      expect(cache.toArray()).toEqual([
        ['p4', 40],
        ['p3', 30],
        ['p2', 20]
      ]);
      expect(cache.protectedSize).toBe(1);
      expect(cache.probationarySize).toBe(2);
    });

    it('clear() and trim() support fluent chaining and safe reuse', () => {
      const cache = new SLRUCache<string, number>(4);
      expect(cache.clear()).toBe(cache);
      expect(cache.trim()).toBe(cache);

      cache.set('a', 1).set('b', 2).get('a');
      expect(cache.clear()).toBe(cache);
      assertSLRUInvariants(cache, 0, 4);

      cache.set('c', 3).set('d', 4).set('e', 5).get('c');
      cache.delete('d');
      expect(cache.trim()).toBe(cache);
      assertSLRUInvariants(cache, 2, 4);
      expect(cache.peek('c')).toBe(3);
      expect(cache.isProtected('c')).toBe(true);
      expect(cache.peek('e')).toBe(5);
    });
  });

  describe('clone(), copyFrom(), and toArray() isolation', () => {
    it('clone() preserves ratio, segments, and recency order without sharing pools', () => {
      const emptyClone = new SLRUCache<string, number>(4, undefined, {
        protectedRatio: 0.6
      }).clone();
      assertSLRUInvariants(emptyClone, 0, 4);
      expect(emptyClone.protectedRatio).toBe(0.6);
      expect(emptyClone.protectedCapacity).toBe(2);

      const origin = new SLRUCache<string, number>(4, undefined, {
        protectedRatio: 0.5
      });
      origin.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      origin.get('a');
      origin.get('b');

      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      assertSLRUInvariants(cloned, 4, 4);
      expect(cloned.protectedRatio).toBe(0.5);
      expect(cloned.protectedCapacity).toBe(2);
      expect(cloned.toArray()).toEqual(origin.toArray());

      // Divergent mutations do not affect each other
      cloned.delete('a');
      cloned.trim();
      cloned.set('e', 5);
      expect(origin.has('a')).toBe(true);
      expect(origin.isProtected('a')).toBe(true);
      expect(origin.has('e')).toBe(false);

      // toArray returns isolated tuples
      const arr = origin.toArray();
      arr[0][1] = 9999;
      expect(origin.peek('b')).toBe(2);
    });

    it('copyFrom() handles self, populated, empty, and invalid sources', () => {
      const src = new SLRUCache<string, number>(4, undefined, { protectedRatio: 0.5 });
      src.set('a', 1).set('b', 2).set('c', 3).get('a');

      expect(src.copyFrom(src)).toBe(src);

      const dst = new SLRUCache<string, number>(6, undefined, { protectedRatio: 0.9 });
      dst.set('old1', 1).set('old2', 2).get('old1');

      expect(dst.copyFrom(src)).toBe(dst);
      assertSLRUInvariants(dst, 3, 4);
      expect(dst.protectedRatio).toBe(0.5);
      expect(dst.protectedCapacity).toBe(2);
      expect(dst.toArray()).toEqual(src.toArray());
      expect(dst.has('old1')).toBe(false);

      const empty = new SLRUCache<string, number>(2);
      expect(dst.copyFrom(empty)).toBe(dst);
      assertSLRUInvariants(dst, 0, 2);

      expect(() =>
        dst.copyFrom({} as unknown as SLRUCache<string, number>)
      ).toThrow(StdError);
    });
  });

  describe('Randomized reference oracle churn', () => {
    it('matches exact SLRU reference oracle across 1,000 mixed operations', () => {
      let cap = 8;
      const ratio = 0.75;
      let protCap = Math.max(1, Math.min(cap, Math.floor(cap * ratio)));

      const cache = new SLRUCache<number, number>(cap, undefined, {
        protectedRatio: ratio
      });

      const prot: [number, number][] = [];
      const prob: [number, number][] = [];

      let seed = 0x9e3779b9;
      const nextRand = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed;
      };

      const findIn = (arr: [number, number][], key: number): number => {
        for (let i = 0; i < arr.length; i++) {
          if (Object.is(arr[i][0], key)) {
            return i;
          }
        }
        return -1;
      };

      const promoteOracle = (probIdx: number, newVal?: number): number => {
        const [entry] = prob.splice(probIdx, 1);
        if (newVal !== undefined) {
          entry[1] = newVal;
        }
        if (protCap === 0) {
          prob.unshift(entry);
          return entry[1];
        }
        if (prot.length === protCap) {
          const demoted = prot.pop()!;
          prob.unshift(demoted);
        }
        prot.unshift(entry);
        return entry[1];
      };

      for (let step = 0; step < 1000; step++) {
        const op = nextRand() % 10;
        const key = nextRand() % 16;

        if (op <= 2) {
          // get
          const got = cache.get(key);
          const protIdx = findIn(prot, key);
          if (protIdx !== -1) {
            const [entry] = prot.splice(protIdx, 1);
            prot.unshift(entry);
            expect(got).toBe(entry[1]);
          } else {
            const probIdx = findIn(prob, key);
            if (probIdx !== -1) {
              expect(got).toBe(promoteOracle(probIdx));
            } else {
              expect(got).toBeUndefined();
            }
          }
        } else if (op <= 5) {
          // set
          const val = nextRand() % 1000;
          cache.set(key, val);

          const protIdx = findIn(prot, key);
          if (protIdx !== -1) {
            const [entry] = prot.splice(protIdx, 1);
            entry[1] = val;
            prot.unshift(entry);
          } else {
            const probIdx = findIn(prob, key);
            if (probIdx !== -1) {
              promoteOracle(probIdx, val);
            } else {
              if (prot.length + prob.length === cap) {
                if (prob.length > 0) {
                  prob.pop();
                } else {
                  prot.pop();
                }
              }
              prob.unshift([key, val]);
            }
          }
        } else if (op === 6) {
          // peek & has & isProtected
          const protIdx = findIn(prot, key);
          const probIdx = findIn(prob, key);
          expect(cache.has(key)).toBe(protIdx !== -1 || probIdx !== -1);
          expect(cache.isProtected(key)).toBe(protIdx !== -1);
          expect(cache.peek(key)).toBe(
            protIdx !== -1 ? prot[protIdx][1] : probIdx !== -1 ? prob[probIdx][1] : undefined
          );
        } else if (op === 7) {
          // delete
          const res = cache.delete(key);
          const protIdx = findIn(prot, key);
          const probIdx = findIn(prob, key);
          if (protIdx !== -1) {
            prot.splice(protIdx, 1);
            expect(res).toBe(true);
          } else if (probIdx !== -1) {
            prob.splice(probIdx, 1);
            expect(res).toBe(true);
          } else {
            expect(res).toBe(false);
          }
        } else if (op === 8 && step % 50 === 0) {
          // occasional resize
          cap = 1 + (nextRand() % 12);
          protCap = Math.max(1, Math.min(cap, Math.floor(cap * ratio)));
          cache.resize(cap);

          while (prot.length > protCap) {
            prob.unshift(prot.pop()!);
          }
          while (prot.length + prob.length > cap) {
            prob.pop();
          }
        } else if (op === 9 && step % 190 === 0) {
          cache.clear();
          prot.length = 0;
          prob.length = 0;
        }

        if (step % 25 === 0) {
          assertSLRUInvariants(cache, prot.length + prob.length, cap);
          expect(cache.protectedSize).toBe(prot.length);
          expect(cache.probationarySize).toBe(prob.length);
          expect(cache.protectedCapacity).toBe(protCap);
          expect(cache.toArray()).toEqual([...prot, ...prob]);
        }
      }

      assertSLRUInvariants(cache, prot.length + prob.length, cap);
      expect(cache.toArray()).toEqual([...prot, ...prob]);
    });
  });

  describe('Lazy pipelines (map, filter, slice) without mutating segments', () => {
    it('supports map(), filter(), and slice() with negative/infinite/NaN bounds', () => {
      const cache = new SLRUCache<string, number>(5);
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      cache.get('a');
      cache.get('b');
      // Order: protected [b:2, a:1], probationary [d:4, c:3]

      const snapshotBefore = cache.toArray();
      const sizesBefore = [cache.protectedSize, cache.probationarySize];

      const mapped = cache
        .map(([k, v], i) => `${i}:${k}=${v}`)
        .collect(StdArray<string>);
      expect(mapped.toArray()).toEqual(['0:b=2', '1:a=1', '2:d=4', '3:c=3']);

      const filtered = cache
        .filter(([, v]) => v % 2 === 0)
        .map(([k]) => k)
        .collect(StdArray<string>);
      expect(filtered.toArray()).toEqual(['b', 'd']);

      expect(cache.slice(1, 3).map(([k]) => k).collect(StdArray<string>).toArray()).toEqual([
        'a',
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
      ).toEqual(['b', 'a', 'd', 'c']);

      // Ensure lazy pipelines never altered segments or order
      expect(cache.toArray()).toEqual(snapshotBefore);
      expect([cache.protectedSize, cache.probationarySize]).toEqual(sizesBefore);
    });
  });

  describe('Pull eviction API (setEvict, peekVictimKey, popVictimKey)', () => {
    it('returns undefined on empty cache and evicts probationary LRU before protected fallback', () => {
      const cache = new SLRUCache<string, number>(4, undefined, { protectedRatio: 0.5 });
      expect(cache.peekVictimKey()).toBeUndefined();
      expect(cache.popVictimKey()).toBeUndefined();

      expect(cache.setEvict('a', 1)).toBeUndefined();
      expect(cache.setEvict('b', 2)).toBeUndefined();
      expect(cache.setEvict('c', 3)).toBeUndefined();
      expect(cache.setEvict('d', 4)).toBeUndefined();
      // prot = [], prob = [d, c, b, a]

      cache.get('a');
      cache.get('b');
      // prot = [b, a], prob = [d, c]
      expect(cache.peekVictimKey()).toBe('c');
      expect(cache.isProtected('c')).toBe(false);

      // Update on probationary promotes 'c' and demotes 'a' to probationary MRU -> prot = [c, b], prob = [a, d]
      expect(cache.setEvict('c', 30)).toBeUndefined();
      expect(cache.peekVictimKey()).toBe('d');

      expect(cache.setEvict('e', 5)).toBe('d');
      // prot = [c, b], prob = [e, a]
      assertSLRUInvariants(cache, 4, 4);

      expect(cache.popVictimKey()).toBe('a');
      expect(cache.popVictimKey()).toBe('e');
      // probationary empty -> falls back to protected LRU
      expect(cache.popVictimKey()).toBe('b');
      expect(cache.popVictimKey()).toBe('c');
      expect(cache.popVictimKey()).toBeUndefined();
      assertSLRUInvariants(cache, 0, 4);
    });

    it('handles protectedRatio === 1 fallback and undefined values', () => {
      const fullProt = new SLRUCache<string, number>(3, undefined, { protectedRatio: 1 });
      fullProt.set('a', 1).set('b', 2).set('c', 3);
      fullProt.get('a');
      fullProt.get('b');
      fullProt.get('c');

      expect(fullProt.probationarySize).toBe(0);
      expect(fullProt.peekVictimKey()).toBe('a');
      expect(fullProt.setEvict('d', 4)).toBe('a');
      assertSLRUInvariants(fullProt, 3, 3);
      expect(fullProt.popVictimKey()).toBe('d');
      expect(fullProt.popVictimKey()).toBe('b');
      expect(fullProt.popVictimKey()).toBe('c');
      expect(fullProt.popVictimKey()).toBeUndefined();

      const undefCache = new SLRUCache<string, number | undefined>(2);
      expect(undefCache.setEvict('u', undefined)).toBeUndefined();
      expect(undefCache.setEvict('v', 2)).toBeUndefined();
      expect(undefCache.setEvict('w', 3)).toBe('u');
      expect(undefCache.has('u')).toBe(false);
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlyCache<string, number> = new SLRUCache<string, number>(2);

      // @ts-expect-error get is absent on readonly cache view
      ro.get('a');
      // @ts-expect-error set is absent on readonly cache view
      ro.set('a', 1);
      // @ts-expect-error delete is absent on readonly cache view
      ro.delete('a');
      // @ts-expect-error clear is absent on readonly cache view
      ro.clear();

      const cache = new SLRUCache<string, number>(2);
      // @ts-expect-error key must be string
      cache.set(123, 1);
      // @ts-expect-error value must be number
      cache.set('a', 'invalid');
      // @ts-expect-error isProtected key must be string
      cache.isProtected(123);
      // @ts-expect-error copyFrom requires matching type arguments
      cache.copyFrom(new SLRUCache<string, string>(2));
    };

    it('satisfies full cache interface hierarchy', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<SLRUCache<string, number>>().toExtend<ISLRUCache<string, number>>();
      expectTypeOf<SLRUCache<string, number>>().toExtend<IBidirectionalCache<string, number>>();
      expectTypeOf<SLRUCache<string, number>>().toExtend<IBoundedCache<string, number>>();
      expectTypeOf<SLRUCache<string, number>>().toExtend<ICache<string, number>>();
      expectTypeOf<SLRUCache<string, number>>().toExtend<IReadonlyCache<string, number>>();
      expectTypeOf<SLRUCache<string, number>>().toExtend<IExtendable<readonly [string, number]>>();
    });
  });
});