// tests/containers/cache/ttl-cache/iterators.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  IteratorKind,
  StdArray,
  TTLCache,
  toLazyPipeline
} from '../../../../src';
import type { IForwardIterator } from '../../../../src';

interface FakeClock {
  now: () => number;
  advance: (ms: number) => number;
  set: (ts: number) => void;
}

function createFakeClock(initial = 1000): FakeClock {
  let time = initial;
  return {
    now: () => time,
    advance: (ms: number) => {
      time += ms;
      return time;
    },
    set: (ts: number) => {
      time = ts;
    }
  };
}

function createPopulatedTTLCache(clock: FakeClock): TTLCache<string, number> {
  const cache = new TTLCache<string, number>({
    ttl: 1000,
    now: clock.now,
    updateAgeOnGet: true
  });
  cache.set('a', 10, 100); // expires at 1100
  cache.set('b', 20, 500); // expires at 1500
  cache.set('c', 30, 100); // expires at 1100
  cache.set('d', 40, 1000); // expires at 2000
  cache.set('inf', 50, Number.POSITIVE_INFINITY); // never expires
  return cache;
}

describe('TTLCache Iterators', () => {
  describe('TTLCacheEntryIterator - iterator() and [Symbol.iterator]()', () => {
    it('exposes Forward kind and handles empty cache boundaries', () => {
      const clock = createFakeClock();
      const cache = new TTLCache<string, number>({ ttl: 500, now: clock.now });
      const it = cache.iterator();

      expect(it.kind).toBe(IteratorKind.Forward);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('traverses live entries reusing step and tuple without mutating TTLs or heap state', () => {
      const clock = createFakeClock(1000);
      const cache = createPopulatedTTLCache(clock);
      const it = cache.iterator();
      const observed: [string, number][] = [];

      const step1 = it.next();
      expect(step1.done).toBe(false);
      expect(it.index).toBe(1);
      const sharedPair = step1.value!;
      observed.push([sharedPair[0], sharedPair[1]]);

      while (true) {
        const step = it.next();
        if (step.done) {
          break;
        }
        expect(step).toBe(step1);
        expect(step.value).toBe(sharedPair);
        observed.push([step.value[0], step.value[1]]);
      }

      expect(it.index).toBe(5);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(5);

      // Same set of entries as toArray() (heap order)
      expect(observed).toEqual(cache.toArray());
      expect(new Map(observed)).toEqual(
        new Map([
          ['a', 10],
          ['b', 20],
          ['c', 30],
          ['d', 40],
          ['inf', 50]
        ])
      );

      // Traversal must not refresh TTLs even when updateAgeOnGet is true
      clock.advance(50); // t = 1050
      expect(cache.remainingTtl('a')).toBe(50);
      expect(cache.remainingTtl('b')).toBe(450);
      expect(cache.remainingTtl('inf')).toBe(Number.POSITIVE_INFINITY);
    });

    it('skips expired entries at half-open boundary without mutating cache and refreshes snapshot on reset()', () => {
      const clock = createFakeClock(1000);
      const cache = createPopulatedTTLCache(clock);

      // Advance to exact expiration timestamp of 'a' and 'c' (1100) without calling size/prune
      clock.set(1100);
      const it = cache.iterator();
      const observedAt1100 = new Map<string, number>();

      for (const [k, v] of it) {
        observedAt1100.set(k, v);
      }

      expect(it.index).toBe(3);
      expect(observedAt1100).toEqual(
        new Map([
          ['b', 20],
          ['d', 40],
          ['inf', 50]
        ])
      );

      // Advance clock AFTER iterator snapshot was taken: reset() picks up new timestamp
      const snapshotIt = cache.iterator(); // snapshot at t = 1100
      clock.set(1600); // 'b' (1500) is now expired, but snapshotIt captured t = 1100
      const firstPass: string[] = [];
      for (const [k] of snapshotIt) {
        firstPass.push(k);
      }
      expect(firstPass.sort()).toEqual(['b', 'd', 'inf']);

      // reset() refreshes _snapshotNow to 1600 -> skips 'b'
      snapshotIt.reset();
      expect(snapshotIt.index).toBe(0);
      const secondPass: string[] = [];
      for (const [k] of snapshotIt) {
        secondPass.push(k);
      }
      expect(snapshotIt.index).toBe(2);
      expect(secondPass.sort()).toEqual(['d', 'inf']);
    });

    it('reflects set(), touch(), prune(), and clear() after reset()', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({ ttl: 200, now: clock.now });
      cache.set('x', 1).set('y', 2);

      const it = cache.iterator();
      expect(it.next().done).toBe(false);
      expect(it.next().done).toBe(false);
      expect(it.next()).toEqual({ value: undefined, done: true });

      clock.advance(150); // t = 1150 (both expire at 1200)
      cache.touch('x', 500); // 'x' now expires at 1650
      cache.set('z', 3, 400); // 'z' expires at 1550
      clock.advance(100); // t = 1250 ('y' is now expired)

      it.reset();
      const entries = new Map<string, number>();
      for (const [k, v] of it) {
        entries.set(k, v);
      }
      expect(it.index).toBe(2);
      expect(entries).toEqual(
        new Map([
          ['x', 1],
          ['z', 3]
        ])
      );

      cache.clear();
      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('interoperates with for..of, new Map(), and toLazyPipeline', () => {
      const clock = createFakeClock(1000);
      const cache = createPopulatedTTLCache(clock);
      clock.set(1100); // expire 'a' and 'c'

      const mapFromSpread = new Map(cache);
      expect(mapFromSpread).toEqual(
        new Map([
          ['b', 20],
          ['d', 40],
          ['inf', 50]
        ])
      );

      const collected = toLazyPipeline(cache)
        .filter(([, v]) => v >= 30)
        .map(([k, v]) => `${k}:${v}`)
        .collect(StdArray<string>);
      expect(collected.toArray().sort()).toEqual(['d:40', 'inf:50']);
    });
  });

  describe('TTLCacheKeyIterator - keys()', () => {
    it('handles empty cache, step reuse, expiration skipping, and reset()', () => {
      const clock = createFakeClock(1000);
      const empty = new TTLCache<string, number>({ ttl: 100, now: clock.now });
      const emptyKeys = empty.keys();
      expect(emptyKeys.kind).toBe(IteratorKind.Forward);
      expect(emptyKeys.index).toBe(0);
      expect(emptyKeys.next()).toEqual({ value: undefined, done: true });
      expect(emptyKeys.index).toBe(0);

      const cache = createPopulatedTTLCache(clock);
      const it = cache.keys();

      const s1 = it.next();
      expect(s1.done).toBe(false);
      expect(it.index).toBe(1);
      const s2 = it.next();
      expect(s2.done).toBe(false);
      expect(s2).toBe(s1);
      expect(it.index).toBe(2);

      // Drain remaining keys
      const seen = [s1.value!, s2.value!];
      // Note: s1 and s2 share reference, so capture s1's value before s2 overwrote it?
      // Wait: extract explicitly to verify exact set via reset():
      expect(seen.length).toBe(2);
      it.reset();
      expect(it.index).toBe(0);
      expect([...it].sort()).toEqual(['a', 'b', 'c', 'd', 'inf']);
      expect(it.index).toBe(5);

      // Advance clock so 'a', 'b', 'c' expire (t = 1500)
      clock.set(1500);
      it.reset();
      expect([...it].sort()).toEqual(['d', 'inf']);
      expect(it.index).toBe(2);
    });
  });

  describe('TTLCacheValueIterator - values()', () => {
    it('handles empty cache, undefined values, step reuse, expiration skipping, and reset()', () => {
      const clock = createFakeClock(1000);
      const empty = new TTLCache<string, number | undefined>({
        ttl: 100,
        now: clock.now
      });
      const emptyVals = empty.values();
      expect(emptyVals.kind).toBe(IteratorKind.Forward);
      expect(emptyVals.next()).toEqual({ value: undefined, done: true });

      const cache = new TTLCache<string, number | undefined>({
        ttl: 100,
        now: clock.now
      });
      cache.set('short', 10, 50);
      cache.set('undef', undefined, 200);
      cache.set('long', 30, 300);

      const it = cache.values();
      const s1 = it.next();
      expect(s1.done).toBe(false);
      const s2 = it.next();
      expect(s2).toBe(s1);
      expect(s2.done).toBe(false);
      const s3 = it.next();
      expect(s3).toBe(s1);
      expect(s3.done).toBe(false);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(3);

      // Advance so 'short' expires, 'undef' and 'long' stay alive
      clock.advance(60); // t = 1060
      it.reset();
      const liveValues = [...it];
      expect(it.index).toBe(2);
      expect(liveValues).toHaveLength(2);
      expect(liveValues).toContain(undefined);
      expect(liveValues).toContain(30);

      // Update 'undef' value and verify reset picks it up
      cache.set('undef', 99, 500);
      it.reset();
      expect([...it].sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([30, 99]);
    });
  });

  describe('Compile-time iterator type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const cache = new TTLCache<string, number>();
      const it = cache.iterator();

      // @ts-expect-error TTLCache forward iterator does not expose prev()
      it.prev();
      // @ts-expect-error TTLCache does not implement IBidirectionalCache bidirIter()
      cache.bidirIter();
      // @ts-expect-error TTLCache does not implement IBidirectionalCache reverseIter()
      cache.reverseIter();
      // @ts-expect-error TTLCache does not implement IBidirectionalCache reverseKeys()
      cache.reverseKeys();
      // @ts-expect-error TTLCache does not implement IBidirectionalCache reverseValues()
      cache.reverseValues();
    };

    it('exposes exact forward iterator signatures', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const cache = new TTLCache<string, number>();

      expectTypeOf(cache.iterator()).toExtend<IForwardIterator<[string, number]>>();
      expectTypeOf(cache.keys()).toExtend<IForwardIterator<string>>();
      expectTypeOf(cache.values()).toExtend<IForwardIterator<number>>();
      expectTypeOf(cache[Symbol.iterator]()).toExtend<Iterator<[string, number]>>();
    });
  });
});