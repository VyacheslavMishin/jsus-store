// benchmarks/slru-cache.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LRUCache } from 'jsus-store/cache';
import { SLRUCache } from 'jsus-store/slru-cache';
import { defineCase, runSuite } from './_shared/runner.js';

const CAPACITY = 1_024;
const KEY_POOL_SIZE = 3_072;
const OPS_PER_RUN = 5_000;
const HOT_SET_SIZE = 256;
const SCAN_BURST_SIZE = 768;

/**
 * Naive O(1) SLRU baseline composed from two native JS `Map` instances
 * (`Map` for `protected` LRU and `Map` for `probationary` LRU via delete+set).
 */
class NaiveMapSLRU<K, V> {
  private readonly _cap: number;
  private readonly _protCap: number;
  private readonly _prot = new Map<K, V>();
  private readonly _prob = new Map<K, V>();

  constructor(cap: number, protectedRatio = 0.8) {
    this._cap = cap;
    this._protCap = Math.max(1, Math.min(cap, Math.floor(cap * protectedRatio)));
  }

  get size(): number {
    return this._prot.size + this._prob.size;
  }

  get(key: K): V | undefined {
    const protVal = this._prot.get(key);
    if (protVal !== undefined) {
      this._prot.delete(key);
      this._prot.set(key, protVal);
      return protVal;
    }

    const probVal = this._prob.get(key);
    if (probVal !== undefined) {
      this._promote(key, probVal);
      return probVal;
    }

    return undefined;
  }

  set(key: K, value: V): void {
    if (this._prot.has(key)) {
      this._prot.delete(key);
      this._prot.set(key, value);
      return;
    }

    if (this._prob.has(key)) {
      this._promote(key, value);
      return;
    }

    if (this._prot.size + this._prob.size === this._cap) {
      if (this._prob.size > 0) {
        this._prob.delete(this._prob.keys().next().value as K);
      } else {
        this._prot.delete(this._prot.keys().next().value as K);
      }
    }

    this._prob.set(key, value);
  }

  sumValues(this: NaiveMapSLRU<K, number>): number {
    let sum = 0;
    for (const v of this._prot.values()) {
      sum += v;
    }
    for (const v of this._prob.values()) {
      sum += v;
    }
    return sum;
  }

  private _promote(key: K, value: V): void {
    this._prob.delete(key);
    if (this._prot.size === this._protCap) {
      const demotedKey = this._prot.keys().next().value as K;
      const demotedVal = this._prot.get(demotedKey)!;
      this._prot.delete(demotedKey);
      this._prob.set(demotedKey, demotedVal);
    }
    this._prot.set(key, value);
  }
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

function createScanBurstOps(): number[] {
  // Repeat: 256 hot reads -> 768 sequential one-off scan keys (> CAPACITY=512!)
  const ops: number[] = [];
  for (let cycle = 0; cycle < 4; cycle++) {
    for (let h = 0; h < HOT_SET_SIZE; h++) {
      ops.push(h);
    }
    const base = HOT_SET_SIZE + cycle * SCAN_BURST_SIZE;
    for (let s = 0; s < SCAN_BURST_SIZE; s++) {
      ops.push(base + s);
    }
  }
  return ops;
}

interface IBasicSLRU<K, V> {
  get(key: K): V | undefined;
  set(key: K, value: V): unknown;
}

/**
 * Populates a 1024-capacity SLRU cache into steady state (80% protected / 20% probationary):
 * keys `0..818` promoted into `protected` and keys `819..1023` residing in `probationary`.
 */
function populateSteadySLRU(
  cache: IBasicSLRU<string, number>,
  keys: readonly string[]
): void {
  const protCap = Math.floor(CAPACITY * 0.8); // 819
  for (let i = 0; i < protCap; i++) {
    cache.set(keys[i], i + 1);
    cache.get(keys[i]);
  }
  for (let i = protCap; i < CAPACITY; i++) {
    cache.set(keys[i], i + 1);
  }
}

function fillSLRU(keys: readonly string[], count: number): SLRUCache<string, number> {
  const cache = new SLRUCache<string, number>(count);
  populateSteadySLRU(cache, keys);
  return cache;
}

function fillNaiveSLRU(
  keys: readonly string[],
  count: number
): NaiveMapSLRU<string, number> {
  const cache = new NaiveMapSLRU<string, number>(count);
  populateSteadySLRU(cache, keys);
  return cache;
}

export async function runSLRUCacheBenchmarks(): Promise<void> {
  await runSuite({
    name: `SLRUCache — 80% Hit / 20% Miss+Eviction (capacity = ${CAPACITY}, ${OPS_PER_RUN} ops)`,
    cases: [
      defineCase({
        name: 'Naive Dual-Map SLRU: get() / set()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            keys,
            ops: create8020Ops(OPS_PER_RUN),
            cache: fillNaiveSLRU(keys, CAPACITY)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              sum += val;
            } else {
              cache.set(key, i + 1);
              sum += i + 1;
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'SLRUCache (jsus-store): get() / set()',
        allocIterations: 100,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            keys,
            ops: create8020Ops(OPS_PER_RUN),
            cache: fillSLRU(keys, CAPACITY)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              sum += val;
            } else {
              cache.set(key, i + 1);
              sum += i + 1;
            }
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `SLRUCache — 100% Cache Hit / Promotion & LRU Churn (capacity = ${CAPACITY}, ${OPS_PER_RUN} reads)`,
    cases: [
      defineCase({
        name: 'Naive Dual-Map SLRU: get()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillNaiveSLRU(keys, CAPACITY)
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
        name: 'SLRUCache (jsus-store): get()',
        allocIterations: 100,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillSLRU(keys, CAPACITY)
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
        name: 'SLRUCache (jsus-store): peek() [no LRU update]',
        allocIterations: 200,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillSLRU(keys, CAPACITY)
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
    name: `SLRUCache — 100% Miss / Probationary Scan Eviction (capacity = ${CAPACITY}, ${OPS_PER_RUN} sets)`,
    cases: [
      defineCase({
        name: 'Naive Dual-Map SLRU: set()',
        baseline: true,
        allocIterations: 5,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, cache: fillNaiveSLRU(keys, CAPACITY), cursor: 0 };
        },
        fn(s) {
          const { keys, cache } = s;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            cache.set(keys[CAPACITY + (cur & 2_047)], i);
            cur++;
          }
          s.cursor = cur & 2_047;
          return cache.size;
        }
      }),
      defineCase({
        name: 'SLRUCache (jsus-store): set() [in-place reuse, 0 B/op]',
        allocIterations: 10,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, cache: fillSLRU(keys, CAPACITY), cursor: 0 };
        },
        fn(s) {
          const { keys, cache } = s;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            cache.set(keys[CAPACITY + (cur & 2_047)], i);
            cur++;
          }
          s.cursor = cur & 2_047;
          return cache.size;
        }
      })
    ]
  });

  await runSuite({
    name: `SLRUCache — Ordered Traversal (protected MRU -> probationary LRU, capacity = ${CAPACITY})`,
    cases: [
      defineCase({
        name: 'Naive Dual-Map SLRU: iterate Map values()',
        baseline: true,
        allocIterations: 500,
        setup: () => fillNaiveSLRU(createKeyPool(KEY_POOL_SIZE), CAPACITY),
        fn(cache) {
          return cache.sumValues();
        }
      }),
      defineCase({
        name: 'SLRUCache: values() + reset() [0 B/op]',
        allocIterations: 5_000,
        setup: () => fillSLRU(createKeyPool(KEY_POOL_SIZE), CAPACITY).values(),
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
        name: 'SLRUCache: for (const entry of cache)',
        allocIterations: 200,
        setup: () => fillSLRU(createKeyPool(KEY_POOL_SIZE), CAPACITY),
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

  await runSuite({
    name: `SLRUCache vs LRUCache — Hot Set (${HOT_SET_SIZE}) + Scan Burst (${SCAN_BURST_SIZE}), cap = 512`,
    cases: [
      defineCase({
        name: 'LRUCache(512): hot set washed out by scan bursts',
        baseline: true,
        allocIterations: 50,
        setup: () => {
          const poolSize = HOT_SET_SIZE + 4 * SCAN_BURST_SIZE;
          const keys = createKeyPool(poolSize);
          const cache = new LRUCache<string, number>(512);
          for (let i = 0; i < HOT_SET_SIZE; i++) {
            cache.set(keys[i], i + 1);
          }
          return { keys, ops: createScanBurstOps(), cache };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let hits = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              hits++;
            } else {
              cache.set(key, i + 1);
            }
          }
          return hits;
        }
      }),
      defineCase({
        name: 'SLRUCache(512): hot set protected across scan bursts',
        allocIterations: 50,
        setup: () => {
          const poolSize = HOT_SET_SIZE + 4 * SCAN_BURST_SIZE;
          const keys = createKeyPool(poolSize);
          const cache = new SLRUCache<string, number>(512);
          for (let i = 0; i < HOT_SET_SIZE; i++) {
            cache.set(keys[i], i + 1);
            cache.get(keys[i]);
          }
          return { keys, ops: createScanBurstOps(), cache };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let hits = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              hits++;
            } else {
              cache.set(key, i + 1);
            }
          }
          return hits;
        }
      })
    ]
  });
}

const entryHref =
  process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runSLRUCacheBenchmarks();
}