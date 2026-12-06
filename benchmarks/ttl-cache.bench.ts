// benchmarks/ttl-cache.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TTLCache } from 'jsus-store/ttl-cache';
import { defineCase, runSuite } from './_shared/runner.js';

const CAPACITY = 1_024;
const KEY_POOL_SIZE = 3_072;
const OPS_PER_RUN = 5_000;

interface NaiveTTLEntry<V> {
  value: V;
  expiresAt: number;
  ttl: number;
}

/**
 * Naive O(1)-read / O(N)-evict TTL cache baseline backed by a native JS `Map`
 * storing per-entry `{ value, expiresAt, ttl }` heap-allocated records.
 */
class NaiveMapTTLCache<K, V> {
  private readonly _maxSize: number;
  private readonly _defaultTtl: number;
  private readonly _updateAgeOnGet: boolean;
  private readonly _now: () => number;
  private readonly _map = new Map<K, NaiveTTLEntry<V>>();

  constructor(options: {
    ttl: number;
    maxSize: number;
    updateAgeOnGet?: boolean;
    now: () => number;
  }) {
    this._defaultTtl = options.ttl;
    this._maxSize = options.maxSize;
    this._updateAgeOnGet = options.updateAgeOnGet ?? false;
    this._now = options.now;
  }

  get honestSize(): number {
    const now = this._now();
    for (const [k, entry] of this._map) {
      if (entry.expiresAt <= now) {
        this._map.delete(k);
      }
    }
    return this._map.size;
  }

  get rawSize(): number {
    return this._map.size;
  }

  get(key: K): V | undefined {
    const entry = this._map.get(key);
    if (entry === undefined) {
      return undefined;
    }

    const now = this._now();
    if (now >= entry.expiresAt) {
      this._map.delete(key);
      return undefined;
    }

    if (this._updateAgeOnGet) {
      entry.expiresAt = now + entry.ttl;
    }

    return entry.value;
  }

  set(key: K, value: V, ttl = this._defaultTtl): void {
    const now = this._now();
    const existing = this._map.get(key);
    if (existing !== undefined) {
      existing.value = value;
      existing.ttl = ttl;
      existing.expiresAt = now + ttl;
      return;
    }

    if (this._map.size >= this._maxSize) {
      let minKey: K | undefined;
      let minExp = Number.POSITIVE_INFINITY;
      for (const [k, e] of this._map) {
        if (e.expiresAt <= now) {
          this._map.delete(k);
        } else if (e.expiresAt < minExp) {
          minExp = e.expiresAt;
          minKey = k;
        }
      }
      if (this._map.size >= this._maxSize && minKey !== undefined) {
        this._map.delete(minKey);
      }
    }

    this._map.set(key, {
      value,
      expiresAt: now + ttl,
      ttl
    });
  }

  sumValues(this: NaiveMapTTLCache<K, number>): number {
    const now = this._now();
    let sum = 0;
    for (const entry of this._map.values()) {
      if (entry.expiresAt > now) {
        sum += entry.value;
      }
    }
    return sum;
  }
}

interface MutableClock {
  time: number;
  now: () => number;
}

function createMutableClock(initial = 100_000): MutableClock {
  const clock: MutableClock = {
    time: initial,
    now: () => clock.time
  };
  return clock;
}

function createKeyPool(count: number): string[] {
  const out = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    out[i] = `k_${i}`;
  }
  return out;
}

function create8020Ops(count: number): number[] {
  const out = new Array<number>(count);
  let seed = 0x9e3779b9;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const r = (seed >>> 0) % 10;
    if (r < 8) {
      out[i] = (seed >>> 0) % 800;
    } else {
      out[i] = CAPACITY + ((seed >>> 0) % 1_024);
    }
  }
  return out;
}

function createHitOps(count: number): number[] {
  const out = new Array<number>(count);
  let seed = 0x517cc1b7;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = (seed >>> 0) % CAPACITY;
  }
  return out;
}

function createTtlPool(count: number): number[] {
  const out = new Array<number>(count);
  let seed = 0x85ebca6b;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = 1_000 + ((seed >>> 0) % 2_000);
  }
  return out;
}

function fillTTLCache(
  keys: readonly string[],
  count: number,
  ttl: number,
  now: () => number,
  updateAgeOnGet = false,
  ttls?: readonly number[]
): TTLCache<string, number> {
  const cache = new TTLCache<string, number>({
    ttl,
    maxSize: count,
    updateAgeOnGet,
    now
  });
  for (let i = 0; i < count; i++) {
    cache.set(keys[i], i + 1, ttls !== undefined ? ttls[i] : ttl);
  }
  return cache;
}

function fillNaiveTTLCache(
  keys: readonly string[],
  count: number,
  ttl: number,
  now: () => number,
  updateAgeOnGet = false,
  ttls?: readonly number[]
): NaiveMapTTLCache<string, number> {
  const cache = new NaiveMapTTLCache<string, number>({
    ttl,
    maxSize: count,
    updateAgeOnGet,
    now
  });
  for (let i = 0; i < count; i++) {
    cache.set(keys[i], i + 1, ttls !== undefined ? ttls[i] : ttl);
  }
  return cache;
}

export async function runTTLCacheBenchmarks(): Promise<void> {
  await runSuite({
    name: `TTLCache — 80% Hit / 20% Miss+Expiry/Eviction (maxSize = ${CAPACITY}, ${OPS_PER_RUN} ops)`,
    cases: [
      defineCase({
        name: 'Naive Map<K, Entry>: get() / set() [O(N) eviction]',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const clock = createMutableClock();
          const keys = createKeyPool(KEY_POOL_SIZE);
          const ttls = createTtlPool(OPS_PER_RUN);
          return {
            clock,
            keys,
            ops: create8020Ops(OPS_PER_RUN),
            ttls,
            cache: fillNaiveTTLCache(keys, CAPACITY, 2_000, clock.now, false, ttls)
          };
        },
        fn(s) {
          const { clock, keys, ops, ttls, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            if ((i & 3) === 0) clock.time++;
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              sum += val;
            } else {
              cache.set(key, i + 1, ttls[i]);
              sum += i + 1;
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'TTLCache (jsus-store): get() / set() [fixed TTL]',
        allocIterations: 100,
        setup: () => {
          const clock = createMutableClock();
          const keys = createKeyPool(KEY_POOL_SIZE);
          const ttls = createTtlPool(OPS_PER_RUN);
          return {
            clock,
            keys,
            ops: create8020Ops(OPS_PER_RUN),
            ttls,
            cache: fillTTLCache(keys, CAPACITY, 2_000, clock.now, false, ttls)
          };
        },
        fn(s) {
          const { clock, keys, ops, ttls, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            if ((i & 3) === 0) clock.time++;
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              sum += val;
            } else {
              cache.set(key, i + 1, ttls[i]);
              sum += i + 1;
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'TTLCache (jsus-store): get() / set() [updateAgeOnGet: true]',
        allocIterations: 100,
        setup: () => {
          const clock = createMutableClock();
          const keys = createKeyPool(KEY_POOL_SIZE);
          const ttls = createTtlPool(OPS_PER_RUN);
          return {
            clock,
            keys,
            ops: create8020Ops(OPS_PER_RUN),
            ttls,
            cache: fillTTLCache(keys, CAPACITY, 2_000, clock.now, true, ttls)
          };
        },
        fn(s) {
          const { clock, keys, ops, ttls, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            if ((i & 3) === 0) clock.time++;
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              sum += val;
            } else {
              cache.set(key, i + 1, ttls[i]);
              sum += i + 1;
            }
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `TTLCache — 100% Cache Hit (maxSize = ${CAPACITY}, ${OPS_PER_RUN} reads)`,
    cases: [
      defineCase({
        name: 'Naive Map<K, Entry>: get() [injected clock]',
        baseline: true,
        allocIterations: 50,
        setup: () => {
          const clock = createMutableClock();
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillNaiveTTLCache(keys, CAPACITY, 1_000_000_000, clock.now)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.get(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'TTLCache (jsus-store): get() [fixed TTL, injected clock]',
        allocIterations: 200,
        setup: () => {
          const clock = createMutableClock();
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillTTLCache(keys, CAPACITY, 1_000_000_000, clock.now)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.get(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'TTLCache (jsus-store): get() [updateAgeOnGet, injected clock]',
        allocIterations: 100,
        setup: () => {
          const clock = createMutableClock();
          const keys = createKeyPool(CAPACITY);
          return {
            clock,
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillTTLCache(keys, CAPACITY, 1_000_000_000, clock.now, true)
          };
        },
        fn(s) {
          const { clock, keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            clock.time++;
            const val = cache.get(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'TTLCache (jsus-store): get() [default Date.now]',
        allocIterations: 100,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillTTLCache(keys, CAPACITY, 60_000_000, Date.now)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.get(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'TTLCache (jsus-store): peek() [read-only]',
        allocIterations: 200,
        setup: () => {
          const clock = createMutableClock();
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillTTLCache(keys, CAPACITY, 1_000_000_000, clock.now, true)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.peek(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `TTLCache — 100% Miss / Scan Eviction + Head Prune (maxSize = ${CAPACITY}, ${OPS_PER_RUN} sets)`,
    cases: [
      defineCase({
        name: 'Naive Map<K, Entry>: set()',
        baseline: true,
        allocIterations: 5,
        setup: () => {
          const clock = createMutableClock();
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            clock,
            keys,
            cache: fillNaiveTTLCache(keys, CAPACITY, 1_500, clock.now),
            cursor: 0
          };
        },
        fn(s) {
          const { clock, keys, cache } = s;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            clock.time++;
            cache.set(keys[CAPACITY + (cur & 2_047)], i, 1_500);
            cur++;
          }
          s.cursor = cur & 2_047;
          return cache.rawSize;
        }
      }),
      defineCase({
        name: 'TTLCache (jsus-store): set() [SoA 4-ary heap, 0 B/op]',
        allocIterations: 10,
        setup: () => {
          const clock = createMutableClock();
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            clock,
            keys,
            cache: fillTTLCache(keys, CAPACITY, 1_500, clock.now),
            cursor: 0
          };
        },
        fn(s) {
          const { clock, keys, cache } = s;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            clock.time++;
            cache.set(keys[CAPACITY + (cur & 2_047)], i, 1_500);
            cur++;
          }
          s.cursor = cur & 2_047;
          return cache.size;
        }
      })
    ]
  });

  await runSuite({
    name: `TTLCache — Honest size Check (0 expired, capacity = ${CAPACITY}, 1,000 checks)`,
    cases: [
      defineCase({
        name: 'Naive Map<K, Entry>: honestSize [O(N) scan]',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const clock = createMutableClock();
          return fillNaiveTTLCache(
            createKeyPool(CAPACITY),
            CAPACITY,
            1_000_000_000,
            clock.now
          );
        },
        fn(cache) {
          let sum = 0;
          for (let i = 0; i < 1_000; i++) {
            sum += cache.honestSize;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'TTLCache (jsus-store): size [O(1) root check]',
        allocIterations: 1_000,
        setup: () => {
          const clock = createMutableClock();
          return fillTTLCache(
            createKeyPool(CAPACITY),
            CAPACITY,
            1_000_000_000,
            clock.now
          );
        },
        fn(cache) {
          let sum = 0;
          for (let i = 0; i < 1_000; i++) {
            sum += cache.size;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `TTLCache — Read-Only Heap Traversal (capacity = ${CAPACITY})`,
    cases: [
      defineCase({
        name: 'Naive Map<K, Entry>: iterate Map values()',
        baseline: true,
        allocIterations: 500,
        setup: () => {
          const clock = createMutableClock();
          return fillNaiveTTLCache(
            createKeyPool(CAPACITY),
            CAPACITY,
            1_000_000_000,
            clock.now
          );
        },
        fn(cache) {
          return cache.sumValues();
        }
      }),
      defineCase({
        name: 'TTLCache: values() + reset() [0 B/op]',
        allocIterations: 5_000,
        setup: () => {
          const clock = createMutableClock();
          return fillTTLCache(
            createKeyPool(CAPACITY),
            CAPACITY,
            1_000_000_000,
            clock.now
          ).values();
        },
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value;
            step = iter.next();
          }
          return sum;
        }
      }),
      defineCase({
        name: 'TTLCache: for (const entry of cache)',
        allocIterations: 200,
        setup: () => {
          const clock = createMutableClock();
          return fillTTLCache(
            createKeyPool(CAPACITY),
            CAPACITY,
            1_000_000_000,
            clock.now
          );
        },
        fn(cache) {
          let sum = 0;
          for (const entry of cache) {
            sum += entry[1];
          }
          return sum;
        }
      })
    ]
  });
}

const entryHref =
  process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runTTLCacheBenchmarks();
}