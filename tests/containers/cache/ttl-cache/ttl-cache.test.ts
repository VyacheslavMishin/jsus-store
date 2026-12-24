// tests/containers/cache/ttl-cache/ttl-cache.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../../src/errors';
import type { IExtendable } from '../../../../src';
import type {
  IBidirectionalCache,
  IBoundedCache,
  ICache,
  IReadonlyCache
} from '../../../../src/containers/cache/interfaces';
import { TTLCache } from '../../../../src';
import type { ITTLCache, ITTLCacheOptions } from '../../../../src';

interface FakeClock {
  now: () => number;
  advance: (ms: number) => number;
  set: (ts: number) => void;
}

interface OracleEntry {
  value: number;
  expiresAt: number;
  ttl: number;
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

function assertTTLInvariants<K>(
  cache: TTLCache<K, number>,
  oracle: Map<K, { value: number; expiresAt: number }>,
  now: number
): void {
  let liveCount = 0;
  let minExp = Number.POSITIVE_INFINITY;

  for (const [, entry] of oracle) {
    if (entry.expiresAt > now) {
      liveCount++;
      if (entry.expiresAt < minExp) {
        minExp = entry.expiresAt;
      }
    }
  }

  expect(cache.size).toBe(liveCount);
  expect(cache.isEmpty).toBe(liveCount === 0);
  expect(cache.isFull).toBe(liveCount >= cache.maxSize);

  const snapshot = cache.toArray();
  expect(snapshot.length).toBe(liveCount);

  if (liveCount === 0) {
    expect(cache.peekEarliest()).toBeUndefined();
    expect(cache.earliestKey()).toBeUndefined();
    return;
  }

  const seen = new Map<K, number>();
  for (let i = 0; i < snapshot.length; i++) {
    const [k, v] = snapshot[i];
    const expected = oracle.get(k);
    expect(expected).toBeDefined();
    expect(expected!.expiresAt).toBeGreaterThan(now);
    expect(v).toBe(expected!.value);
    expect(cache.has(k)).toBe(true);
    expect(cache.peek(k)).toBe(v);
    expect(cache.expiresAt(k)).toBe(expected!.expiresAt);
    expect(cache.remainingTtl(k)).toBe(
      expected!.expiresAt === Number.POSITIVE_INFINITY
        ? Number.POSITIVE_INFINITY
        : expected!.expiresAt - now
    );
    seen.set(k, v);
  }
  expect(seen.size).toBe(liveCount);

  const earliest = cache.peekEarliest();
  const earliestK = cache.earliestKey();
  expect(earliest).toBeDefined();
  expect(earliestK).toBe(earliest![0]);
  const earliestOracle = oracle.get(earliest![0]);
  expect(earliestOracle).toBeDefined();
  expect(earliest![1]).toBe(earliestOracle!.value);
  expect(earliestOracle!.expiresAt).toBe(minExp);
}

describe('TTLCache', () => {
  describe('Initialization, configuration validation, factories, and type guards', () => {
    it('initializes empty cache with default options (Infinity TTL, MAX_CAPACITY, Date.now)', () => {
      const cache = new TTLCache<string, number>();

      expect(cache.size).toBe(0);
      expect(cache.isEmpty).toBe(true);
      expect(cache.isFull).toBe(false);
      expect(cache.maxSize).toBe(0x3fffffff);
      expect(cache.defaultTtl).toBe(Number.POSITIVE_INFINITY);
      expect(cache.updateAgeOnGet).toBe(false);
      expect(cache.has('missing')).toBe(false);
      expect(cache.peek('missing')).toBeUndefined();
      expect(cache.get('missing')).toBeUndefined();
      expect(cache.expiresAt('missing')).toBeUndefined();
      expect(cache.remainingTtl('missing')).toBeUndefined();
      expect(cache.peekEarliest()).toBeUndefined();
      expect(cache.earliestKey()).toBeUndefined();
      expect(cache.touch('missing')).toBe(false);
      expect(cache.delete('missing')).toBe(false);
      expect(cache.prune()).toBe(0);
      expect(cache.toArray()).toEqual([]);
      expect(cache.toMap().size).toBe(0);
      expect(cache.toJSON()).toEqual([]);
      expect(cache.valueOf()).toEqual([]);
      expect(cache.toString()).toBe('TTLCache(0) {}');
      expect(Object.prototype.toString.call(cache)).toBe('[object TTLCache]');

      // Default Date.now smoke test
      const defaultClockCache = new TTLCache<string, number>({ ttl: 60_000 });
      defaultClockCache.set('live', 1);
      expect(defaultClockCache.get('live')).toBe(1);
      expect(defaultClockCache.remainingTtl('live')).toBeGreaterThan(0);
    });

    it('validates constructor options strictly', () => {
      // Invalid default ttl
      expect(() => new TTLCache({ ttl: -1 })).toThrow(StdError);
      expect(() => new TTLCache({ ttl: Number.NEGATIVE_INFINITY })).toThrow(StdError);
      expect(() => new TTLCache({ ttl: Number.NaN })).toThrow(StdError);
      expect(
        () => new TTLCache({ ttl: '100' as unknown as number })
      ).toThrow(StdError);

      // Valid boundary default ttls (0 and Infinity)
      expect(new TTLCache({ ttl: 0 }).defaultTtl).toBe(0);
      expect(new TTLCache({ ttl: Number.POSITIVE_INFINITY }).defaultTtl).toBe(
        Number.POSITIVE_INFINITY
      );

      // Invalid maxSize
      expect(() => new TTLCache({ maxSize: 0 })).toThrow(StdError);
      expect(() => new TTLCache({ maxSize: -4 })).toThrow(StdError);
      expect(() => new TTLCache({ maxSize: 2.5 })).toThrow(StdError);
      expect(() => new TTLCache({ maxSize: Number.NaN })).toThrow(StdError);
      expect(() => new TTLCache({ maxSize: Number.POSITIVE_INFINITY })).toThrow(StdError);
      expect(() => new TTLCache({ maxSize: 0x40000000 })).toThrow(StdError);

      // Invalid initialCapacity
      expect(() => new TTLCache({ initialCapacity: -1 })).toThrow(StdError);
      expect(() => new TTLCache({ initialCapacity: 1.5 })).toThrow(StdError);
      expect(() => new TTLCache({ initialCapacity: Number.NaN })).toThrow(StdError);
      expect(
        () => new TTLCache({ maxSize: 4, initialCapacity: 5 })
      ).toThrow(StdError);

      // Valid initialCapacity boundaries
      const prealloc = new TTLCache<string, number>({
        maxSize: 4,
        initialCapacity: 4
      });
      expect(prealloc.maxSize).toBe(4);
      expect(prealloc.size).toBe(0);

      // Invalid updateAgeOnGet and now
      expect(
        () => new TTLCache({ updateAgeOnGet: 1 as unknown as boolean })
      ).toThrow(StdError);
      expect(
        () => new TTLCache({ now: 'Date.now' as unknown as () => number })
      ).toThrow(StdError);
    });

    it('accepts initial entries in constructor and TTLCache.from()', () => {
      const clock = createFakeClock(1000);
      const opts: ITTLCacheOptions = {
        ttl: 500,
        maxSize: 3,
        now: clock.now
      };
      const source: [string, number][] = [
        ['a', 1],
        ['b', 2],
        ['c', 3],
        ['d', 4] // evicts earliest ('a')
      ];

      const fromCtor = new TTLCache<string, number>(opts, source);
      expect(fromCtor.size).toBe(3);
      expect(fromCtor.has('a')).toBe(false);
      expect(fromCtor.toMap()).toEqual(
        new Map([
          ['b', 2],
          ['c', 3],
          ['d', 4]
        ])
      );

      // TTLCache.from(existing) without options clones cleanly
      const clonedViaFrom = TTLCache.from(fromCtor);
      expect(clonedViaFrom).not.toBe(fromCtor);
      expect(clonedViaFrom.maxSize).toBe(3);
      expect(clonedViaFrom.defaultTtl).toBe(500);
      expect(clonedViaFrom.toMap()).toEqual(fromCtor.toMap());

      // TTLCache.from(existing, newOpts) applies new options
      const rebuilt = TTLCache.from(fromCtor, { ttl: 100, now: clock.now });
      expect(rebuilt.maxSize).toBe(0x3fffffff);
      expect(rebuilt.defaultTtl).toBe(100);
      expect(rebuilt.expiresAt('b')).toBe(1100);
    });

    it('identifies instances via isTTLCache() and formats strings/JSON', () => {
      const clock = createFakeClock(1000);
      const bounded = new TTLCache<string, string | number>({
        ttl: 500,
        maxSize: 4,
        now: clock.now
      });
      expect(bounded.toString()).toBe('TTLCache(0/4) {}');

      bounded.set('x', 'hello').set('y', 42);
      expect(bounded.toString()).toMatch(/^TTLCache\(2\/4\) \{ .+ \}$/);
      expect(bounded.toString()).toContain("'x' => 'hello'");
      expect(bounded.toString()).toContain("'y' => 42");

      const inspectFn = (bounded as unknown as Record<symbol, () => string>)[
        Symbol.for('nodejs.util.inspect.custom')
        ];
      expect(inspectFn.call(bounded)).toBe(bounded.toString());
      expect(bounded.toJSON()).toEqual(bounded.toArray());
      expect(bounded.valueOf()).toEqual(bounded.toArray());

      expect(TTLCache.isTTLCache(bounded)).toBe(true);
      expect(TTLCache.isTTLCache(null)).toBe(false);
      expect(TTLCache.isTTLCache(undefined)).toBe(false);
      expect(TTLCache.isTTLCache(123)).toBe(false);
      expect(TTLCache.isTTLCache([])).toBe(false);
      expect(TTLCache.isTTLCache(new Map())).toBe(false);
      expect(TTLCache.isTTLCache({})).toBe(false);
      expect(TTLCache.isTTLCache({ _isTTLCache: false })).toBe(false);
    });
  });

  describe('Core TTL expiration, boundaries, Infinity, and read-only guarantees', () => {
    it('enforces half-open interval [createdAt, expiresAt) without mutating on peek/has/expiresAt/remainingTtl', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({
        ttl: 100,
        now: clock.now,
        updateAgeOnGet: true
      });

      cache.set('a', 1); // expiresAt = 1100
      clock.set(1099);

      expect(cache.has('a')).toBe(true);
      expect(cache.peek('a')).toBe(1);
      expect(cache.expiresAt('a')).toBe(1100);
      expect(cache.remainingTtl('a')).toBe(1);
      expect(cache.size).toBe(1);

      // Read-only calls did not extend TTL despite updateAgeOnGet: true
      clock.set(1100);
      expect(cache.has('a')).toBe(false);
      expect(cache.peek('a')).toBeUndefined();
      expect(cache.expiresAt('a')).toBeUndefined();
      expect(cache.remainingTtl('a')).toBeUndefined();

      // get() lazily deletes expired entry
      expect(cache.get('a')).toBeUndefined();
      expect(cache.size).toBe(0);
    });

    it('treats finite ttl <= 0 in set() as already expired and validates invalid entry TTLs', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({ ttl: 500, now: clock.now });

      // Invalid per-entry TTLs throw RangeError
      expect(() => cache.set('a', 1, Number.NaN)).toThrow(StdError);
      expect(() => cache.set('a', 1, Number.NEGATIVE_INFINITY)).toThrow(StdError);
      expect(() =>
        cache.set('a', 1, '50' as unknown as number)
      ).toThrow(StdError);

      // Zero/negative ttl does not store absent key
      expect(cache.set('ghost', 10, 0)).toBe(cache);
      expect(cache.set('past', 20, -150)).toBe(cache);
      expect(cache.size).toBe(0);

      // Zero/negative ttl removes existing live key
      cache.set('live', 100, 1000);
      expect(cache.has('live')).toBe(true);
      cache.set('live', 200, 0);
      expect(cache.has('live')).toBe(false);
      expect(cache.size).toBe(0);

      cache.set('live2', 300, 1000);
      cache.set('live2', 400, -1);
      expect(cache.has('live2')).toBe(false);
      expect(cache.size).toBe(0);

      // Default ttl === 0 acts as immediate expiry unless per-entry ttl > 0 is passed
      const zeroDefault = new TTLCache<string, number>({ ttl: 0, now: clock.now });
      zeroDefault.set('drop', 1);
      zeroDefault.set('keep', 2, 200);
      expect(zeroDefault.has('drop')).toBe(false);
      expect(zeroDefault.get('keep')).toBe(2);
    });

    it('supports Infinity entries alongside finite entries and evicts finite entries first', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({
        ttl: 100,
        maxSize: 3,
        now: clock.now
      });

      cache.set('perm1', 1, Number.POSITIVE_INFINITY);
      cache.set('temp1', 2, 50); // expires at 1050
      cache.set('temp2', 3, 200); // expires at 1200

      expect(cache.expiresAt('perm1')).toBe(Number.POSITIVE_INFINITY);
      expect(cache.remainingTtl('perm1')).toBe(Number.POSITIVE_INFINITY);
      expect(cache.earliestKey()).toBe('temp1');

      // Full with all live -> evicts earliest finite ('temp1'), preserving 'perm1'
      cache.set('perm2', 4, Number.POSITIVE_INFINITY);
      expect(cache.has('temp1')).toBe(false);
      expect(cache.has('perm1')).toBe(true);
      expect(cache.has('perm2')).toBe(true);
      expect(cache.earliestKey()).toBe('temp2');

      // Advance clock far into the future: finite entry expires, Infinity entries survive
      clock.advance(10_000_000);
      expect(cache.prune()).toBe(1);
      expect(cache.size).toBe(2);
      expect(cache.get('perm1')).toBe(1);
      expect(cache.get('perm2')).toBe(4);

      // Overflow when only Infinity entries exist
      cache.set('perm3', 5, Number.POSITIVE_INFINITY);
      cache.set('perm4', 6, Number.POSITIVE_INFINITY);
      expect(cache.size).toBe(3);
      expect(cache.has('perm4')).toBe(true);
    });

    it('repositions keys accurately when TTL is shortened, extended, or clock jumps backward', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({
        ttl: 1000,
        now: clock.now,
        updateAgeOnGet: true
      });

      cache.set('a', 1, 100); // 1100
      cache.set('b', 2, 500); // 1500
      cache.set('c', 3, 300); // 1300
      expect(cache.earliestKey()).toBe('a');

      // Extend 'a' past 'b' and 'c'
      cache.set('a', 10, 900); // 1900
      expect(cache.earliestKey()).toBe('c');

      // Shorten 'b' before 'c'
      cache.set('b', 20, 50); // 1050
      expect(cache.earliestKey()).toBe('b');

      // Simulate backward NTP clock jump (1000 -> 800) with updateAgeOnGet
      clock.set(800);
      expect(cache.get('a')).toBe(10); // newExp = 800 + 900 = 1700 < oldExp (1900)
      expect(cache.expiresAt('a')).toBe(1700);
      expect(cache.earliestKey()).toBe('b');
    });
  });

  describe('Sliding expiration (updateAgeOnGet), touch(), and delete()', () => {
    it('extends expiration on get() using each entry own stored TTL', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({
        ttl: 1000,
        now: clock.now,
        updateAgeOnGet: true
      });

      cache.set('short', 1, 100); // stored ttl = 100, expires = 1100
      cache.set('long', 2, 400); // stored ttl = 400, expires = 1400
      cache.set('perm', 3, Number.POSITIVE_INFINITY);

      clock.set(1080);
      // get('short') refreshes by 100 (NOT default 1000) -> 1180
      expect(cache.get('short')).toBe(1);
      expect(cache.expiresAt('short')).toBe(1180);
      // get('perm') remains Infinity
      expect(cache.get('perm')).toBe(3);
      expect(cache.expiresAt('perm')).toBe(Number.POSITIVE_INFINITY);

      clock.set(1179);
      expect(cache.peek('short')).toBe(1);
      clock.set(1180);
      expect(cache.get('short')).toBeUndefined();
      expect(cache.get('long')).toBe(2);
      expect(cache.expiresAt('long')).toBe(1180 + 400);
    });

    it('handles touch() for absent, expired, live, finite, Infinity, and <= 0 TTLs', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({ ttl: 500, now: clock.now });

      expect(() => cache.touch('k', Number.NaN)).toThrow(StdError);
      expect(() => cache.touch('k', Number.NEGATIVE_INFINITY)).toThrow(StdError);
      expect(cache.touch('missing')).toBe(false);

      cache.set('a', 1, 100); // 1100
      cache.set('b', 2, 200); // 1200
      cache.set('c', 3, 300); // 1300

      // touch() without ttl reuses stored ttl (100)
      clock.set(1060);
      expect(cache.touch('a')).toBe(true);
      expect(cache.expiresAt('a')).toBe(1160);
      expect(cache.earliestKey()).toBe('a');

      // touch() with Infinity moves entry out of earliest position
      expect(cache.touch('a', Number.POSITIVE_INFINITY)).toBe(true);
      expect(cache.expiresAt('a')).toBe(Number.POSITIVE_INFINITY);
      expect(cache.earliestKey()).toBe('b');

      // touch() back from Infinity to short finite TTL brings it back to root
      expect(cache.touch('a', 10)).toBe(true); // 1070
      expect(cache.expiresAt('a')).toBe(1070);
      expect(cache.earliestKey()).toBe('a');

      // touch() on already-expired key lazily removes it and returns false
      clock.set(1200); // 'a' (1070) and 'b' (1200) expired
      expect(cache.touch('a', 500)).toBe(false);
      expect(cache.has('a')).toBe(false);
      expect(cache.touch('b')).toBe(false);
      expect(cache.has('b')).toBe(false);

      // touch() on live key with ttl <= 0 deletes immediately and returns true
      expect(cache.has('c')).toBe(true);
      expect(cache.touch('c', 0)).toBe(true);
      expect(cache.has('c')).toBe(false);

      cache.set('d', 4, 100);
      expect(cache.touch('d', -25)).toBe(true);
      expect(cache.size).toBe(0);
    });

    it('delete() returns true for live keys and false for absent or already-expired keys', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({ ttl: 100, now: clock.now });

      cache.set('a', 1, 100);
      cache.set('b', 2, 300);
      cache.set('c', 3, 200);

      expect(cache.delete('b')).toBe(true);
      expect(cache.delete('b')).toBe(false);

      // Advance clock so 'a' expires, without calling size/prune first
      clock.set(1150);
      expect(cache.delete('a')).toBe(false);
      expect(cache.delete('c')).toBe(true);
      expect(cache.size).toBe(0);
    });
  });

  describe('Incremental pruning on set(), maxSize eviction, growth, and trim()', () => {
    it('performs bounded incremental pruning on set() and full pruning on prune()/size', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({ ttl: 100, now: clock.now });

      for (let i = 0; i < 25; i++) {
        cache.set(`k-${i}`, i);
      }

      clock.advance(100); // all 25 entries expired
      // One set() prunes up to incremental budget (8), not all 25 at once
      cache.set('fresh', 999, 500);

      // Honest size/prune still cleans all remaining expired entries deterministically
      const remainingExpired = cache.prune();
      expect(remainingExpired).toBe(17);
      expect(cache.size).toBe(1);
      expect(cache.get('fresh')).toBe(999);
    });

    it('handles maxSize === 1, updates in place when full, and evicts expired before live', () => {
      const clock = createFakeClock(1000);
      const single = new TTLCache<string, number>({
        ttl: 100,
        maxSize: 1,
        now: clock.now
      });

      single.set('a', 1);
      expect(single.isFull).toBe(true);
      // Update existing key when full does not lose it
      single.set('a', 2, 200);
      expect(single.size).toBe(1);
      expect(single.get('a')).toBe(2);

      // Insert new key when full evicts 'a'
      single.set('b', 3);
      expect(single.has('a')).toBe(false);
      expect(single.get('b')).toBe(3);

      // Bounded cache with expired entries evicts expired instead of live entries
      const bounded = new TTLCache<string, number>({
        ttl: 100,
        maxSize: 3,
        now: clock.now
      });
      bounded.set('exp1', 1, 50); // 1050
      bounded.set('live1', 2, 500); // 1500
      bounded.set('live2', 3, 500); // 1500

      clock.set(1050);
      bounded.set('live3', 4, 500);
      expect(bounded.has('exp1')).toBe(false);
      expect(bounded.has('live1')).toBe(true);
      expect(bounded.has('live2')).toBe(true);
      expect(bounded.has('live3')).toBe(true);
    });

    it('grows dynamically across 16 -> 32 -> 64 boundaries and compacts cleanly on trim()/clear()', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<number, number>({ ttl: 500, now: clock.now });

      for (let i = 0; i < 70; i++) {
        cache.set(i, i * 10, 100 + (70 - i));
      }
      expect(cache.size).toBe(70);
      expect(cache.earliestKey()).toBe(69);

      for (let i = 0; i < 60; i++) {
        expect(cache.delete(i)).toBe(true);
      }
      expect(cache.trim()).toBe(cache);
      expect(cache.size).toBe(10);

      for (let i = 60; i < 70; i++) {
        expect(cache.get(i)).toBe(i * 10);
      }

      // Trim when all remaining entries expired
      clock.advance(500);
      expect(cache.trim()).toBe(cache);
      expect(cache.size).toBe(0);

      // Re-grow after trim to empty
      for (let i = 0; i < 20; i++) {
        cache.set(i, i);
      }
      expect(cache.size).toBe(20);

      expect(cache.clear()).toBe(cache);
      expect(cache.size).toBe(0);
      expect(cache.trim()).toBe(cache);
    });
  });

  describe('Key and value edge cases (SameValueZero and undefined)', () => {
    it('supports objects, symbols, undefined keys/values, NaN, and -0/+0', () => {
      const clock = createFakeClock(1000);
      const obj = { id: 1 };
      const sym = Symbol('ttl-key');
      const cache = new TTLCache<unknown, unknown>({ ttl: 1000, now: clock.now });

      cache.set(obj, 'obj-val');
      cache.set(sym, 'sym-val');
      cache.set(undefined, 'undef-key');
      cache.set('undef-val', undefined);
      cache.set(Number.NaN, 'nan-val');
      cache.set(-0, 'zero-val');

      expect(cache.size).toBe(6);
      expect(cache.get(obj)).toBe('obj-val');
      expect(cache.get(sym)).toBe('sym-val');
      expect(cache.has(undefined)).toBe(true);
      expect(cache.get(undefined)).toBe('undef-key');
      expect(cache.has('undef-val')).toBe(true);
      expect(cache.peek('undef-val')).toBeUndefined();
      expect(cache.get('undef-val')).toBeUndefined();
      expect(cache.get(Number.NaN)).toBe('nan-val');
      expect(cache.get(+0)).toBe('zero-val');
      expect(cache.delete(-0)).toBe(true);
      expect(cache.has(+0)).toBe(false);
    });
  });

  describe('clone(), copyFrom(), extend(), and toArray() isolation', () => {
    it('clone() preserves configuration, expiration timestamps, and per-entry TTLs without sharing buffers', () => {
      const clock = createFakeClock(1000);
      const origin = new TTLCache<string, number>({
        ttl: 500,
        maxSize: 5,
        updateAgeOnGet: true,
        now: clock.now
      });
      origin.set('a', 1, 100).set('b', 2, 300).set('c', 3, Number.POSITIVE_INFINITY);

      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      expect(cloned.defaultTtl).toBe(500);
      expect(cloned.maxSize).toBe(5);
      expect(cloned.updateAgeOnGet).toBe(true);
      expect(cloned.expiresAt('a')).toBe(1100);
      expect(cloned.expiresAt('b')).toBe(1300);
      expect(cloned.expiresAt('c')).toBe(Number.POSITIVE_INFINITY);

      // Stored per-entry TTL preserved for touch() without argument
      clock.set(1050);
      expect(cloned.touch('a')).toBe(true);
      expect(cloned.expiresAt('a')).toBe(1150);
      expect(origin.expiresAt('a')).toBe(1100);

      cloned.delete('b');
      cloned.trim();
      expect(origin.has('b')).toBe(true);

      const arr = origin.toArray();
      arr[0][1] = 9999;
      expect(origin.peek('a')).toBe(1);
    });

    it('copyFrom() handles self, live fast path, expired filtered path without mutating source, and invalid sources', () => {
      const clock = createFakeClock(1000);
      const src = new TTLCache<string, number>({
        ttl: 500,
        maxSize: 6,
        now: clock.now
      });
      src.set('a', 1, 100); // 1100
      src.set('b', 2, 300); // 1300
      src.set('c', 3, 400); // 1400

      expect(src.copyFrom(src)).toBe(src);

      // Fast path: all entries live
      const dst = new TTLCache<string, number>({
        ttl: 100,
        maxSize: 20,
        initialCapacity: 15,
        now: clock.now
      });
      dst.set('old', 99);

      expect(dst.copyFrom(src)).toBe(dst);
      expect(dst.maxSize).toBe(6);
      expect(dst.defaultTtl).toBe(500);
      expect(dst.has('old')).toBe(false);
      expect(dst.toMap()).toEqual(src.toMap());

      // Filtered path: advance clock so 'a' expires in src, without pruning src first
      clock.set(1150);
      const dstFiltered = new TTLCache<string, number>({ maxSize: 10, initialCapacity: 8 });
      expect(dstFiltered.copyFrom(src)).toBe(dstFiltered);
      expect(dstFiltered.size).toBe(2);
      expect(dstFiltered.has('a')).toBe(false);
      expect(dstFiltered.get('b')).toBe(2);
      expect(dstFiltered.get('c')).toBe(3);

      // Filtered path where all entries in src are expired
      clock.set(2000);
      expect(dstFiltered.copyFrom(src)).toBe(dstFiltered);
      expect(dstFiltered.size).toBe(0);

      // Empty source
      const empty = new TTLCache<string, number>({ maxSize: 2 });
      expect(dst.copyFrom(empty)).toBe(dst);
      expect(dst.size).toBe(0);
      expect(dst.maxSize).toBe(2);

      // Invalid source
      expect(() =>
        dst.copyFrom({} as unknown as TTLCache<string, number>)
      ).toThrow(StdError);
    });
  });

  describe('Randomized reference oracle churn', () => {
    it('matches exact TTL reference oracle across 1,000 mixed operations (fixed & sliding)', () => {
      for (const updateAgeOnGet of [false, true]) {
        const clock = createFakeClock(10_000);
        const maxSize = 8;
        const defaultTtl = 120;
        const cache = new TTLCache<number, number>({
          ttl: defaultTtl,
          maxSize,
          updateAgeOnGet,
          now: clock.now
        });

        const oracle = new Map<number, OracleEntry>();

        let seed = updateAgeOnGet ? 0xdeadbeef : 0x9e3779b9;
        const nextRand = (): number => {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          return seed;
        };

        const pruneOracle = (now: number): number => {
          let removed = 0;
          for (const [k, entry] of oracle) {
            if (entry.expiresAt <= now) {
              oracle.delete(k);
              removed++;
            }
          }
          return removed;
        };

        const syncEvictionWithOracle = (now: number): void => {
          if (pruneOracle(now) > 0 && oracle.size < maxSize) {
            return;
          }
          if (oracle.size < maxSize) {
            return;
          }

          let minExp = Number.POSITIVE_INFINITY;
          for (const [, entry] of oracle) {
            if (entry.expiresAt < minExp) {
              minExp = entry.expiresAt;
            }
          }

          let evictedKey: number | undefined;
          for (const [k, entry] of oracle) {
            if (entry.expiresAt === minExp && !cache.has(k)) {
              evictedKey = k;
              break;
            }
          }

          expect(evictedKey).toBeDefined();
          oracle.delete(evictedKey!);
        };

        for (let step = 0; step < 1000; step++) {
          clock.advance(nextRand() % 36);
          const now = clock.now();
          const op = nextRand() % 11;
          const key = nextRand() % 14;

          if (op <= 2) {
            // get
            const got = cache.get(key);
            const entry = oracle.get(key);
            if (entry === undefined || entry.expiresAt <= now) {
              oracle.delete(key);
              expect(got).toBeUndefined();
            } else {
              expect(got).toBe(entry.value);
              if (updateAgeOnGet && entry.ttl !== Number.POSITIVE_INFINITY) {
                entry.expiresAt = now + entry.ttl;
              }
            }
          } else if (op <= 5) {
            // set with optional explicit TTL (including <= 0 and Infinity)
            const val = nextRand() % 1000;
            const ttlChoice = nextRand() % 10;
            let explicitTtl: number | undefined;
            if (ttlChoice === 0) {
              explicitTtl = 0;
            } else if (ttlChoice === 1) {
              explicitTtl = -5;
            } else if (ttlChoice === 2) {
              explicitTtl = Number.POSITIVE_INFINITY;
            } else if (ttlChoice <= 6) {
              explicitTtl = 20 + (nextRand() % 250);
            }

            const effTtl = explicitTtl === undefined ? defaultTtl : explicitTtl;
            if (explicitTtl === undefined) {
              cache.set(key, val);
            } else {
              cache.set(key, val, explicitTtl);
            }

            if (effTtl <= 0) {
              oracle.delete(key);
            } else {
              const newExp =
                effTtl === Number.POSITIVE_INFINITY
                  ? Number.POSITIVE_INFINITY
                  : now + effTtl;
              const existing = oracle.get(key);
              if (existing !== undefined) {
                existing.value = val;
                existing.ttl = effTtl;
                existing.expiresAt = newExp;
              } else {
                syncEvictionWithOracle(now);
                oracle.set(key, { value: val, expiresAt: newExp, ttl: effTtl });
              }
            }
          } else if (op === 6) {
            // touch
            const hasArg = (nextRand() & 1) === 1;
            const argTtl = hasArg
              ? (nextRand() % 6 === 0 ? 0 : 30 + (nextRand() % 200))
              : undefined;
            const touched = hasArg ? cache.touch(key, argTtl) : cache.touch(key);

            const entry = oracle.get(key);
            if (entry === undefined || entry.expiresAt <= now) {
              oracle.delete(key);
              expect(touched).toBe(false);
            } else {
              expect(touched).toBe(true);
              const effTtl = argTtl === undefined ? entry.ttl : argTtl;
              if (effTtl <= 0) {
                oracle.delete(key);
              } else {
                entry.ttl = effTtl;
                entry.expiresAt =
                  effTtl === Number.POSITIVE_INFINITY
                    ? Number.POSITIVE_INFINITY
                    : now + effTtl;
              }
            }
          } else if (op === 7) {
            // peek, has, expiresAt, remainingTtl
            const entry = oracle.get(key);
            const alive = entry !== undefined && entry.expiresAt > now;
            expect(cache.has(key)).toBe(alive);
            expect(cache.peek(key)).toBe(alive ? entry!.value : undefined);
            expect(cache.expiresAt(key)).toBe(alive ? entry!.expiresAt : undefined);
            expect(cache.remainingTtl(key)).toBe(
              alive
                ? entry!.expiresAt === Number.POSITIVE_INFINITY
                  ? Number.POSITIVE_INFINITY
                  : entry!.expiresAt - now
                : undefined
            );
          } else if (op === 8) {
            // delete
            const res = cache.delete(key);
            const entry = oracle.get(key);
            const wasAlive = entry !== undefined && entry.expiresAt > now;
            oracle.delete(key);
            expect(res).toBe(wasAlive);
          } else if (op === 9 && step % 20 === 0) {
            // prune
            const removed = cache.prune();
            const expectedRemoved = pruneOracle(now);
            expect(removed).toBe(expectedRemoved);
          } else if (op === 10 && step % 150 === 0) {
            cache.clear();
            oracle.clear();
          }

          if (step % 25 === 0) {
            pruneOracle(now);
            assertTTLInvariants(cache, oracle, now);
          }
        }

        const endNow = clock.now();
        pruneOracle(endNow);
        assertTTLInvariants(cache, oracle, endNow);
        expect(cache.clone().toMap()).toEqual(cache.toMap());
      }
    });
  });

  describe('Pull expiration API (peekEarliestExpiresAt, popExpiredKey, popEarliestKey)', () => {
    it('returns undefined on empty cache and peeks raw root expiresAt without pruning', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({ ttl: 100, now: clock.now });

      expect(cache.peekEarliestExpiresAt()).toBeUndefined();
      expect(cache.popExpiredKey()).toBeUndefined();
      expect(cache.popEarliestKey()).toBeUndefined();

      cache.set('a', 1, 100); // 1100
      cache.set('b', 2, 300); // 1300
      expect(cache.peekEarliestExpiresAt()).toBe(1100);

      // Even after expiry, peekEarliestExpiresAt() must not mutate or prune heap state
      clock.set(1100);
      expect(cache.peekEarliestExpiresAt()).toBe(1100);
      expect(cache.peekEarliestExpiresAt()).toBe(1100);
    });

    it('pops only expired root entries on popExpiredKey() and respects Infinity and boundaries', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, number>({ ttl: 100, now: clock.now });

      cache.set('a', 1, 100); // 1100
      cache.set('b', 2, 300); // 1300
      cache.set('perm', 3, Number.POSITIVE_INFINITY);

      clock.set(1099);
      expect(cache.popExpiredKey()).toBeUndefined();

      clock.set(1100);
      expect(cache.popExpiredKey()).toBe('a');
      expect(cache.has('a')).toBe(false);
      expect(cache.peekEarliestExpiresAt()).toBe(1300);
      expect(cache.popExpiredKey()).toBeUndefined();

      clock.advance(1_000_000);
      expect(cache.popExpiredKey()).toBe('b');
      expect(cache.peekEarliestExpiresAt()).toBe(Number.POSITIVE_INFINITY);
      expect(cache.popExpiredKey()).toBeUndefined();

      // popEarliestKey() removes unconditionally including alive and Infinity entries
      cache.set('c', 10, 500);
      cache.set('d', 20, 200);
      expect(cache.popEarliestKey()).toBe('d');
      expect(cache.popEarliestKey()).toBe('c');
      expect(cache.popEarliestKey()).toBe('perm');
      expect(cache.popEarliestKey()).toBeUndefined();
      expect(cache.size).toBe(0);
    });

    it('returns keys cleanly when cached values are undefined', () => {
      const clock = createFakeClock(1000);
      const cache = new TTLCache<string, undefined>({ ttl: 50, now: clock.now });

      cache.set('u', undefined);
      clock.advance(50);
      expect(cache.popExpiredKey()).toBe('u');
      expect(cache.size).toBe(0);
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlyCache<string, number> = new TTLCache<string, number>();

      // @ts-expect-error get is absent on readonly cache view
      ro.get('a');
      // @ts-expect-error set is absent on readonly cache view
      ro.set('a', 1);
      // @ts-expect-error delete is absent on readonly cache view
      ro.delete('a');
      // @ts-expect-error clear is absent on readonly cache view
      ro.clear();

      const cache = new TTLCache<string, number>();
      // @ts-expect-error key must be string
      cache.set(123, 1);
      // @ts-expect-error value must be number
      cache.set('a', 'invalid');
      // @ts-expect-error ttl must be number
      cache.set('a', 1, '100');
      // @ts-expect-error touch key must be string
      cache.touch(123);
      // @ts-expect-error copyFrom requires matching type arguments
      cache.copyFrom(new TTLCache<string, string>());
      // @ts-expect-error TTLCache is not bidirectional and has no bidirIter
      cache.bidirIter();
      // @ts-expect-error TTLCache is not IBoundedCache and has no resize
      cache.resize(10);
      // @ts-expect-error TTLCache has no front getter
      void cache.front;
    };

    it('satisfies ICache / ITTLCache hierarchy without IBoundedCache or IBidirectionalCache', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<TTLCache<string, number>>().toExtend<ITTLCache<string, number>>();
      expectTypeOf<TTLCache<string, number>>().toExtend<ICache<string, number>>();
      expectTypeOf<TTLCache<string, number>>().toExtend<IReadonlyCache<string, number>>();
      expectTypeOf<TTLCache<string, number>>().toExtend<IExtendable<readonly [string, number]>>();
      expectTypeOf<TTLCache<string, number>>().not.toExtend<IBoundedCache<string, number>>();
      expectTypeOf<TTLCache<string, number>>().not.toExtend<IBidirectionalCache<string, number>>();
    });
  });
});