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
import { LFUCache } from '../../../../src';
import type { ILFUCache } from '../../../../src';

function assertLFUInvariants<K, V>(
  cache: LFUCache<K, V>,
  expectedSize: number,
  expectedCapacity: number
): void {
  expect(cache.size).toBe(expectedSize);
  expect(cache.capacity).toBe(expectedCapacity);
  expect(cache.isEmpty).toBe(expectedSize === 0);
  expect(cache.isFull).toBe(expectedSize === expectedCapacity);

  const snapshot = cache.toArray();
  expect(snapshot.length).toBe(expectedSize);

  if (expectedSize === 0) {
    expect(cache.minFrequency).toBe(0);
    expect(cache.maxFrequency).toBe(0);
    expect(cache.front).toBeUndefined();
    expect(cache.back).toBeUndefined();
    expect(cache.frontKey).toBeUndefined();
    expect(cache.frontValue).toBeUndefined();
    expect(cache.backKey).toBeUndefined();
    expect(cache.backValue).toBeUndefined();
    return;
  }

  let prevFreq = Infinity;
  for (let i = 0; i < expectedSize; i++) {
    const [k, v] = snapshot[i];
    expect(cache.has(k)).toBe(true);
    expect(cache.peek(k)).toBe(v);

    const freq = cache.peekFrequency(k);
    expect(freq).toBeGreaterThanOrEqual(1);
    expect(freq).toBeLessThanOrEqual(prevFreq);
    prevFreq = freq;
  }

  const [firstKey, firstVal] = snapshot[0];
  const [lastKey, lastVal] = snapshot[expectedSize - 1];

  expect(cache.maxFrequency).toBe(cache.peekFrequency(firstKey));
  expect(cache.minFrequency).toBe(cache.peekFrequency(lastKey));
  expect(cache.front).toEqual([firstKey, firstVal]);
  expect(cache.frontKey).toBe(firstKey);
  expect(cache.frontValue).toBe(firstVal);
  expect(cache.back).toEqual([lastKey, lastVal]);
  expect(cache.backKey).toBe(lastKey);
  expect(cache.backValue).toBe(lastVal);
}

describe('LFUCache', () => {
  describe('Initialization, factories, and type guards', () => {
    it('initializes empty cache and validates capacity bounds', () => {
      const cache = new LFUCache<string, number>(4);

      assertLFUInvariants(cache, 0, 4);
      expect(cache.has('missing')).toBe(false);
      expect(cache.peek('missing')).toBeUndefined();
      expect(cache.get('missing')).toBeUndefined();
      expect(cache.peekFrequency('missing')).toBe(0);
      expect(cache.delete('missing')).toBe(false);
      expect(cache.toMap().size).toBe(0);
      expect(cache.toJSON()).toEqual([]);
      expect(cache.valueOf()).toEqual([]);
      expect(cache.toString()).toBe('LFUCache(0/4) {}');
      expect(Object.prototype.toString.call(cache)).toBe('[object LFUCache]');

      expect(() => new LFUCache<string, number>(0)).toThrow(StdError);
      expect(() => new LFUCache<string, number>(-3)).toThrow(StdError);
      expect(() => new LFUCache<string, number>(1.5)).toThrow(StdError);
      expect(() => new LFUCache<string, number>(Number.NaN)).toThrow(StdError);
      expect(() => new LFUCache<string, number>(Number.POSITIVE_INFINITY)).toThrow(StdError);
      expect(() => new LFUCache<string, number>(Number.NEGATIVE_INFINITY)).toThrow(StdError);
      expect(() => new LFUCache<string, number>(0x40000000)).toThrow(StdError);
    });

    it('accepts initial entries in constructor and LFUCache.from()', () => {
      const source: [string, number][] = [
        ['a', 1],
        ['b', 2],
        ['a', 10], // bumps 'a' to freq 2
        ['c', 3],
        ['d', 4] // capacity 3 -> evicts LRU among freq=1 ('b')
      ];

      const fromCtor = new LFUCache<string, number>(3, source);
      assertLFUInvariants(fromCtor, 3, 3);
      expect(fromCtor.has('b')).toBe(false);
      expect(fromCtor.toArray()).toEqual([
        ['a', 10],
        ['d', 4],
        ['c', 3]
      ]);
      expect(fromCtor.peekFrequency('a')).toBe(2);
      expect(fromCtor.peekFrequency('d')).toBe(1);
      expect(fromCtor.peekFrequency('c')).toBe(1);

      const fromFactory = LFUCache.from<string, number>(3, source);
      expect(fromFactory.toArray()).toEqual(fromCtor.toArray());
    });

    it('identifies instances accurately via isLFUCache()', () => {
      const cache = new LFUCache<string, number>(2);

      expect(LFUCache.isLFUCache(cache)).toBe(true);
      expect(LFUCache.isLFUCache(null)).toBe(false);
      expect(LFUCache.isLFUCache(undefined)).toBe(false);
      expect(LFUCache.isLFUCache(123)).toBe(false);
      expect(LFUCache.isLFUCache([])).toBe(false);
      expect(LFUCache.isLFUCache(new Map())).toBe(false);
      expect(LFUCache.isLFUCache({})).toBe(false);
      expect(LFUCache.isLFUCache({ _isLFUCache: false })).toBe(false);
    });

    it('formats toString(), inspect, toJSON(), valueOf(), and toMap()', () => {
      const cache = new LFUCache<string, string | number>(3);
      cache.set('x', 'hello').set('y', 42).get('x');

      expect(cache.toString()).toBe("LFUCache(2/3) { 'x' => 'hello', 'y' => 42 }");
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

  describe('Core O(1) LFU eviction and intra-bucket LRU tie-breaking', () => {
    it('handles capacity === 1 including in-place frequency upgrade and downgrade', () => {
      const cache = new LFUCache<string, number>(1);

      expect(cache.set('a', 1)).toBe(cache);
      assertLFUInvariants(cache, 1, 1);
      expect(cache.minFrequency).toBe(1);
      expect(cache.maxFrequency).toBe(1);

      // In-place bucket upgrade: sole node in bucket freq=1 -> freq=2 -> freq=3
      expect(cache.get('a')).toBe(1);
      expect(cache.peekFrequency('a')).toBe(2);
      expect(cache.set('a', 100)).toBe(cache);
      expect(cache.peekFrequency('a')).toBe(3);
      assertLFUInvariants(cache, 1, 1);

      // Full eviction with minFreq > 1: in-place bucket downgrade to freq=1
      cache.set('b', 2);
      assertLFUInvariants(cache, 1, 1);
      expect(cache.has('a')).toBe(false);
      expect(cache.get('b')).toBe(2);
      expect(cache.peekFrequency('b')).toBe(2);
    });

    it('evicts least-frequently-used entry and breaks ties by LRU order', () => {
      const cache = new LFUCache<string, number>(3);

      cache.set('a', 1).set('b', 2).set('c', 3);
      // Order (MRU->LRU in freq=1): c, b, a -> victim is 'a'
      expect(cache.toArray()).toEqual([
        ['c', 3],
        ['b', 2],
        ['a', 1]
      ]);

      // Promote 'a' to freq=2 -> 'b' becomes LRU victim in freq=1
      expect(cache.get('a')).toBe(1);
      expect(cache.toArray()).toEqual([
        ['a', 1],
        ['c', 3],
        ['b', 2]
      ]);

      // Insert 'd' -> evicts 'b', inserts 'd' at MRU of freq=1
      cache.set('d', 4);
      expect(cache.has('b')).toBe(false);
      expect(cache.toArray()).toEqual([
        ['a', 1],
        ['d', 4],
        ['c', 3]
      ]);

      // Promote 'c' twice (freq=3), 'd' once (freq=2) -> frequencies [3:'c', 2:'d', 2:'a']
      cache.get('c');
      cache.get('c');
      cache.get('d');
      assertLFUInvariants(cache, 3, 3);
      expect(cache.toArray()).toEqual([
        ['c', 3],
        ['d', 4],
        ['a', 1]
      ]);
      expect(cache.minFrequency).toBe(2);
      expect(cache.maxFrequency).toBe(3);

      // Evict when minFrequency > 1 ('a' is LRU in freq=2) -> inserts 'e' at freq=1
      cache.set('e', 5);
      expect(cache.has('a')).toBe(false);
      assertLFUInvariants(cache, 3, 3);
      expect(cache.toArray()).toEqual([
        ['c', 3],
        ['d', 4],
        ['e', 5]
      ]);
      expect(cache.minFrequency).toBe(1);
      expect(cache.maxFrequency).toBe(3);

      // Next eviction evicts 'e' (sole node in freq=1, MRU/LRU) and replaces with 'f' at freq=1
      cache.set('f', 6);
      expect(cache.has('e')).toBe(false);
      expect(cache.toArray()).toEqual([
        ['c', 3],
        ['d', 4],
        ['f', 6]
      ]);
    });

    it('creates intermediate buckets without gaps and updates existing keys on set()', () => {
      const cache = new LFUCache<string, number>(3);
      cache.set('hot', 1).set('mid', 2).set('cold', 3);

      // Push 'hot' to freq=4
      cache.get('hot');
      cache.get('hot');
      cache.get('hot');
      // Push 'mid' to freq=2 via set() update
      cache.set('mid', 20);

      // Buckets: [4:'hot'] <-> [2:'mid'] <-> [1:'cold']
      expect(cache.peekFrequency('hot')).toBe(4);
      expect(cache.peekFrequency('mid')).toBe(2);
      expect(cache.peekFrequency('cold')).toBe(1);
      expect(cache.peek('mid')).toBe(20);

      // Push 'mid' to freq=3 (creates intermediate bucket 3 between 4 and 2/1)
      cache.get('mid');
      expect(cache.peekFrequency('mid')).toBe(3);
      assertLFUInvariants(cache, 3, 3);

      // Push 'cold' to freq=2 (sole node in freq=1 upgraded in-place, minFreq becomes 2)
      cache.get('cold');
      expect(cache.minFrequency).toBe(2);
      assertLFUInvariants(cache, 3, 3);

      // Non-mutating inspections must leave frequencies and order untouched
      const before = cache.toArray();
      expect(cache.peek('cold')).toBe(3);
      expect(cache.has('cold')).toBe(true);
      expect(cache.peekFrequency('cold')).toBe(2);
      expect(cache.toArray()).toEqual(before);
    });
  });

  describe('Key and value edge cases (SameValueZero and undefined)', () => {
    it('supports objects, symbols, undefined keys/values, NaN, and -0/+0', () => {
      const objA = { id: 'a' };
      const sym = Symbol('k');
      const cache = new LFUCache<unknown, unknown>(6);

      cache.set(objA, 1);
      cache.set(sym, 2);
      cache.set(undefined, 'undef-key');
      cache.set('undef-val', undefined);
      cache.set(Number.NaN, 'nan');
      cache.set(-0, 'zero');

      expect(cache.size).toBe(6);
      expect(cache.has(undefined)).toBe(true);
      expect(cache.get(undefined)).toBe('undef-key');
      expect(cache.peekFrequency(undefined)).toBe(2);

      // Stored undefined value still counts as a cache hit and increments frequency
      expect(cache.has('undef-val')).toBe(true);
      expect(cache.peek('undef-val')).toBeUndefined();
      expect(cache.peekFrequency('undef-val')).toBe(1);
      expect(cache.get('undef-val')).toBeUndefined();
      expect(cache.peekFrequency('undef-val')).toBe(2);

      // SameValueZero equality for NaN and -0/+0
      expect(cache.get(Number.NaN)).toBe('nan');
      expect(cache.peekFrequency(Number.NaN)).toBe(2);
      expect(cache.get(+0)).toBe('zero');
      expect(cache.peekFrequency(-0)).toBe(2);

      expect(cache.delete(sym)).toBe(true);
      expect(cache.delete(objA)).toBe(true);
      expect(cache.size).toBe(4);
      assertLFUInvariants(cache, 4, 6);
    });
  });

  describe('delete(), resize(), clear(), trim(), and pool reuse', () => {
    it('deletes sole, head, middle, and tail nodes cleanly across buckets', () => {
      const cache = new LFUCache<string, number>(5);
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4).set('e', 5);
      cache.get('a');
      cache.get('a'); // freq=3
      cache.get('b'); // freq=2
      cache.get('c'); // freq=2 -> bucket 2: [c, b]
      // bucket 1: [e, d]

      // Delete middle of bucket 2 ('c')
      expect(cache.delete('c')).toBe(true);
      expect(cache.delete('c')).toBe(false);
      assertLFUInvariants(cache, 4, 5);

      // Delete sole node of front bucket ('a') -> maxFrequency drops to 2
      expect(cache.delete('a')).toBe(true);
      expect(cache.maxFrequency).toBe(2);
      assertLFUInvariants(cache, 3, 5);

      // Delete both nodes of back bucket ('d', 'e') -> minFrequency rises to 2
      expect(cache.delete('d')).toBe(true);
      expect(cache.delete('e')).toBe(true);
      expect(cache.minFrequency).toBe(2);
      expect(cache.maxFrequency).toBe(2);
      assertLFUInvariants(cache, 1, 5);

      // Delete last remaining node ('b')
      expect(cache.delete('b')).toBe(true);
      assertLFUInvariants(cache, 0, 5);

      // Re-populate after deletions (exercises freeNodeHead & freeBucketHead reuse)
      cache.set('x', 10).set('y', 20);
      assertLFUInvariants(cache, 2, 5);
    });

    it('resize() validates bounds, grows without eviction, and shrinks in LFU+LRU order', () => {
      const cache = new LFUCache<string, number>(5);
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4).set('e', 5);
      cache.get('a');
      cache.get('a'); // a: f=3
      cache.get('b'); // b: f=2
      cache.get('c'); // c: f=2
      // bucket 3: [a], bucket 2: [c, b], bucket 1: [e, d]

      expect(() => cache.resize(0)).toThrow(StdError);
      expect(() => cache.resize(-1)).toThrow(StdError);
      expect(() => cache.resize(0x40000000)).toThrow(StdError);

      expect(cache.resize(8)).toBe(cache);
      assertLFUInvariants(cache, 5, 8);

      // Same capacity is a no-op
      expect(cache.resize(8)).toBe(cache);

      // Shrink to 2 -> evicts 'd' (f=1), 'e' (f=1), 'b' (f=2 LRU)
      expect(cache.resize(2)).toBe(cache);
      assertLFUInvariants(cache, 2, 2);
      expect(cache.toArray()).toEqual([
        ['a', 1],
        ['c', 3]
      ]);
      expect(cache.minFrequency).toBe(2);
      expect(cache.maxFrequency).toBe(3);
    });

    it('clear() and trim() support fluent chaining and safe reuse', () => {
      const cache = new LFUCache<string, number>(3);
      expect(cache.clear()).toBe(cache);
      expect(cache.trim()).toBe(cache);

      cache.set('a', 1).set('b', 2).get('a');
      expect(cache.clear()).toBe(cache);
      assertLFUInvariants(cache, 0, 3);

      // Reuse pooled shells
      cache.set('c', 3).set('d', 4).set('e', 5).get('c');
      assertLFUInvariants(cache, 3, 3);

      // Trim pools while active entries remain intact
      cache.delete('d');
      expect(cache.trim()).toBe(cache);
      assertLFUInvariants(cache, 2, 3);
      expect(cache.peek('c')).toBe(3);
      expect(cache.peek('e')).toBe(5);
    });
  });

  describe('clone(), copyFrom(), and toArray() isolation', () => {
    it('clone() preserves frequencies and intra-bucket order without sharing pools', () => {
      const emptyClone = new LFUCache<string, number>(4).clone();
      assertLFUInvariants(emptyClone, 0, 4);

      const origin = new LFUCache<string, number>(4);
      origin.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      origin.get('a');
      origin.get('a');
      origin.get('b');
      origin.get('c');

      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      assertLFUInvariants(cloned, 4, 4);
      expect(cloned.toArray()).toEqual(origin.toArray());
      expect(cloned.peekFrequency('a')).toBe(3);
      expect(cloned.peekFrequency('b')).toBe(2);
      expect(cloned.peekFrequency('c')).toBe(2);
      expect(cloned.peekFrequency('d')).toBe(1);

      // Divergent mutations do not affect each other
      cloned.delete('a');
      cloned.trim();
      cloned.set('e', 5);
      expect(origin.has('a')).toBe(true);
      expect(origin.has('e')).toBe(false);
      expect(origin.peekFrequency('a')).toBe(3);

      // toArray returns isolated tuples
      const arr = origin.toArray();
      arr[0][1] = 9999;
      expect(origin.peek('a')).toBe(1);
    });

    it('copyFrom() handles self, populated, smaller, empty, and invalid sources', () => {
      const src = new LFUCache<string, number>(3);
      src.set('x', 10).set('y', 20).get('x');

      expect(src.copyFrom(src)).toBe(src);

      const dst = new LFUCache<string, number>(5);
      dst.set('old1', 1).set('old2', 2).set('old3', 3).set('old4', 4);

      expect(dst.copyFrom(src)).toBe(dst);
      assertLFUInvariants(dst, 2, 3);
      expect(dst.toArray()).toEqual([
        ['x', 10],
        ['y', 20]
      ]);
      expect(dst.peekFrequency('x')).toBe(2);
      expect(dst.has('old1')).toBe(false);

      const empty = new LFUCache<string, number>(2);
      expect(dst.copyFrom(empty)).toBe(dst);
      assertLFUInvariants(dst, 0, 2);

      expect(() =>
        dst.copyFrom({} as unknown as LFUCache<string, number>)
      ).toThrow(StdError);
    });
  });

  describe('Randomized reference oracle churn', () => {
    it('matches exact LFU+LRU oracle across 1,000 mixed operations', () => {
      interface IOracleEntry {
        value: number;
        freq: number;
        tick: number;
      }

      let cap = 8;
      const cache = new LFUCache<number, number>(cap);
      const oracle = new Map<number, IOracleEntry>();
      let tick = 0;
      let seed = 0x9e3779b9;

      const nextRand = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed;
      };

      const expectedOrdered = (): [number, number][] =>
        [...oracle.entries()]
          .sort((a, b) => b[1].freq - a[1].freq || b[1].tick - a[1].tick)
          .map(([k, e]) => [k, e.value]);

      for (let step = 0; step < 1000; step++) {
        const op = nextRand() % 10;
        const key = nextRand() % 16;

        if (op <= 2) {
          // get
          const got = cache.get(key);
          const entry = oracle.get(key);
          if (entry === undefined) {
            expect(got).toBeUndefined();
          } else {
            expect(got).toBe(entry.value);
            entry.freq++;
            entry.tick = ++tick;
          }
        } else if (op <= 5) {
          // set
          const val = nextRand() % 1000;
          cache.set(key, val);
          const existing = oracle.get(key);
          if (existing !== undefined) {
            existing.value = val;
            existing.freq++;
            existing.tick = ++tick;
          } else {
            if (oracle.size === cap) {
              let victimKey = -1;
              let minFreq = Infinity;
              let minTick = Infinity;
              for (const [k, e] of oracle) {
                if (e.freq < minFreq || (e.freq === minFreq && e.tick < minTick)) {
                  minFreq = e.freq;
                  minTick = e.tick;
                  victimKey = k;
                }
              }
              oracle.delete(victimKey);
            }
            oracle.set(key, { value: val, freq: 1, tick: ++tick });
          }
        } else if (op === 6) {
          // peek & has & peekFrequency
          const entry = oracle.get(key);
          expect(cache.has(key)).toBe(entry !== undefined);
          expect(cache.peek(key)).toBe(entry?.value);
          expect(cache.peekFrequency(key)).toBe(entry?.freq ?? 0);
        } else if (op === 7) {
          // delete
          expect(cache.delete(key)).toBe(oracle.delete(key));
        } else if (op === 8 && step % 50 === 0) {
          // occasional resize
          cap = 1 + (nextRand() % 12);
          cache.resize(cap);
          while (oracle.size > cap) {
            let victimKey = -1;
            let minFreq = Infinity;
            let minTick = Infinity;
            for (const [k, e] of oracle) {
              if (e.freq < minFreq || (e.freq === minFreq && e.tick < minTick)) {
                minFreq = e.freq;
                minTick = e.tick;
                victimKey = k;
              }
            }
            oracle.delete(victimKey);
          }
        } else if (op === 9 && step % 190 === 0) {
          cache.clear();
          oracle.clear();
        }

        if (step % 25 === 0) {
          assertLFUInvariants(cache, oracle.size, cap);
          expect(cache.toArray()).toEqual(expectedOrdered());
        }
      }

      assertLFUInvariants(cache, oracle.size, cap);
      expect(cache.toArray()).toEqual(expectedOrdered());
    });
  });

  describe('Lazy pipelines (map, filter, slice) without mutating frequencies', () => {
    it('supports map(), filter(), and slice() with negative/infinite/NaN bounds', () => {
      const cache = new LFUCache<string, number>(5);
      cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
      cache.get('a');
      cache.get('a'); // a: f=3
      cache.get('b'); // b: f=2
      // Order: [a:1, b:2, d:4, c:3]

      const snapshotBefore = cache.toArray();
      const freqsBefore = snapshotBefore.map(([k]) => cache.peekFrequency(k));

      const mapped = cache
        .map(([k, v], i) => `${i}:${k}=${v}`)
        .collect(StdArray<string>);
      expect(mapped.toArray()).toEqual(['0:a=1', '1:b=2', '2:d=4', '3:c=3']);

      const filtered = cache
        .filter(([, v]) => v % 2 === 0)
        .map(([k]) => k)
        .collect(StdArray<string>);
      expect(filtered.toArray()).toEqual(['b', 'd']);

      expect(cache.slice(1, 3).map(([k]) => k).collect(StdArray<string>).toArray()).toEqual([
        'b',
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
      ).toEqual(['a', 'b', 'd', 'c']);

      // Ensure lazy pipelines never altered frequencies or order
      expect(cache.toArray()).toEqual(snapshotBefore);
      expect(snapshotBefore.map(([k]) => cache.peekFrequency(k))).toEqual(freqsBefore);
    });
  });

  describe('Pull eviction API (setEvict, peekVictimKey, popVictimKey)', () => {
    it('returns undefined on empty cache and evicts in LFU+LRU order', () => {
      const cache = new LFUCache<string, number>(3);
      expect(cache.peekVictimKey()).toBeUndefined();
      expect(cache.popVictimKey()).toBeUndefined();

      expect(cache.setEvict('a', 1)).toBeUndefined();
      expect(cache.setEvict('b', 2)).toBeUndefined();
      expect(cache.setEvict('c', 3)).toBeUndefined();
      // freq 1: [c, b, a]

      cache.get('a');
      expect(cache.setEvict('b', 20)).toBeUndefined();
      // freq 2: [b, a], freq 1: [c]
      expect(cache.peekVictimKey()).toBe('c');
      expect(cache.peekFrequency('c')).toBe(1);

      expect(cache.setEvict('d', 4)).toBe('c');
      assertLFUInvariants(cache, 3, 3);
      // freq 2: [b, a], freq 1: [d]

      cache.get('d');
      // freq 2: [d, b, a]
      expect(cache.minFrequency).toBe(2);
      expect(cache.peekVictimKey()).toBe('a');
      expect(cache.setEvict('e', 5)).toBe('a');
      assertLFUInvariants(cache, 3, 3);
      // freq 2: [d, b], freq 1: [e]

      expect(cache.popVictimKey()).toBe('e');
      expect(cache.minFrequency).toBe(2);
      expect(cache.popVictimKey()).toBe('b');
      expect(cache.popVictimKey()).toBe('d');
      expect(cache.popVictimKey()).toBeUndefined();
      assertLFUInvariants(cache, 0, 3);
    });

    it('handles undefined values and capacity === 1 with minFrequency > 1', () => {
      const undefCache = new LFUCache<string, number | undefined>(2);
      expect(undefCache.setEvict('u', undefined)).toBeUndefined();
      expect(undefCache.setEvict('v', 2)).toBeUndefined();
      expect(undefCache.setEvict('w', 3)).toBe('u');
      expect(undefCache.has('u')).toBe(false);

      const single = new LFUCache<string, number>(1);
      expect(single.setEvict('x', 1)).toBeUndefined();
      single.get('x');
      expect(single.minFrequency).toBe(2);
      expect(single.peekVictimKey()).toBe('x');
      expect(single.setEvict('y', 2)).toBe('x');
      expect(single.minFrequency).toBe(1);
      expect(single.has('y')).toBe(true);
      expect(single.popVictimKey()).toBe('y');
      expect(single.popVictimKey()).toBeUndefined();
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlyCache<string, number> = new LFUCache<string, number>(2);

      // @ts-expect-error get is absent on readonly cache view
      ro.get('a');
      // @ts-expect-error set is absent on readonly cache view
      ro.set('a', 1);
      // @ts-expect-error delete is absent on readonly cache view
      ro.delete('a');
      // @ts-expect-error clear is absent on readonly cache view
      ro.clear();

      const cache = new LFUCache<string, number>(2);
      // @ts-expect-error key must be string
      cache.set(123, 1);
      // @ts-expect-error value must be number
      cache.set('a', 'invalid');
      // @ts-expect-error peekFrequency key must be string
      cache.peekFrequency(123);
      // @ts-expect-error copyFrom requires matching type arguments
      cache.copyFrom(new LFUCache<string, string>(2));
    };

    it('satisfies full cache interface hierarchy', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<LFUCache<string, number>>().toExtend<ILFUCache<string, number>>();
      expectTypeOf<LFUCache<string, number>>().toExtend<IBidirectionalCache<string, number>>();
      expectTypeOf<LFUCache<string, number>>().toExtend<IBoundedCache<string, number>>();
      expectTypeOf<LFUCache<string, number>>().toExtend<ICache<string, number>>();
      expectTypeOf<LFUCache<string, number>>().toExtend<IReadonlyCache<string, number>>();
      expectTypeOf<LFUCache<string, number>>().toExtend<IExtendable<readonly [string, number]>>();
    });
  });
});