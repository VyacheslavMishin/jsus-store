// benchmarks/two-q-cache.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LRUCache } from 'jsus-store/cache';
import { TwoQCache } from 'jsus-store/two-q-cache';
import { defineCase, runSuite } from './_shared/runner.js';

const CAPACITY = 1_024;
const KEY_POOL_SIZE = 3_072;
const OPS_PER_RUN = 5_000;
const HOT_SET_SIZE = 256;
const SCAN_BURST_SIZE = 768;

/**
 * Naive O(1) 2Q baseline composed from native JS `Map` and `Set` collections
 * (`Map` for `A1in` FIFO, `Set` for `A1out` FIFO ghost, `Map` with delete+set for `Am` LRU).
 */
class NaiveMapSet2Q<K, V> {
  private readonly _cap: number;
  private readonly _kin: number;
  private readonly _kout: number;
  private readonly _a1in = new Map<K, V>();
  private readonly _a1out = new Set<K>();
  private readonly _am = new Map<K, V>();

  constructor(cap: number) {
    this._cap = cap;
    this._kin = Math.max(1, cap >> 2);
    this._kout = Math.max(1, cap >> 1);
  }

  get size(): number {
    return this._am.size + this._a1in.size;
  }

  get(key: K): V | undefined {
    const mainVal = this._am.get(key);
    if (mainVal !== undefined) {
      this._am.delete(key);
      this._am.set(key, mainVal);
      return mainVal;
    }
    return this._a1in.get(key);
  }

  set(key: K, value: V): void {
    if (this._am.has(key)) {
      this._am.delete(key);
      this._am.set(key, value);
      return;
    }

    if (this._a1in.has(key)) {
      this._a1in.set(key, value);
      return;
    }

    if (this._a1out.has(key)) {
      this._a1out.delete(key);
      if (this._am.size + this._a1in.size === this._cap) {
        if (this._a1in.size > this._kin || this._am.size === 0) {
          this._evictInToOut();
        } else {
          this._am.delete(this._am.keys().next().value as K);
        }
      }
      this._am.set(key, value);
      return;
    }

    if (this._am.size + this._a1in.size === this._cap) {
      if (this._a1in.size >= this._kin && this._a1in.size > 0) {
        this._evictInToOut();
      } else {
        this._am.delete(this._am.keys().next().value as K);
      }
    }
    this._a1in.set(key, value);
  }

  sumValues(this: NaiveMapSet2Q<K, number>): number {
    let sum = 0;
    for (const v of this._am.values()) {
      sum += v;
    }
    for (const v of this._a1in.values()) {
      sum += v;
    }
    return sum;
  }

  private _evictInToOut(): void {
    const victim = this._a1in.keys().next().value as K;
    this._a1in.delete(victim);
    this._a1out.add(victim);
    if (this._a1out.size > this._kout) {
      this._a1out.delete(this._a1out.values().next().value as K);
    }
  }
}

function createKeyPool(count: number, prefix = 'k_'): string[] {
  const out = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    out[i] = `${prefix}${i}`;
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

interface IBasic2Q<K, V> {
  set(key: K, value: V): unknown;
}

/**
 * Populates a 1024-capacity 2Q cache into a realistic steady state:
 * keys `0..767` promoted into `Am` (75%) and keys `768..1023` residing in `A1in` (25%).
 */
function populateSteady2Q(
  cache: IBasic2Q<string, number>,
  keys: readonly string[]
): void {
  // 1) Put keys[0..511] into A1in, push them to A1out via temp range, then promote to Am
  for (let i = 0; i < 512; i++) cache.set(keys[i], i + 1);
  for (let i = 1_024; i < 2_048; i++) cache.set(keys[i], i + 1);
  for (let i = 0; i < 512; i++) cache.set(keys[i], i + 1);

  // 2) Put keys[512..767] into A1in, push them to A1out via temp range, then promote to Am
  for (let i = 512; i < 768; i++) cache.set(keys[i], i + 1);
  for (let i = 2_048; i < 2_560; i++) cache.set(keys[i], i + 1);
  for (let i = 512; i < 768; i++) cache.set(keys[i], i + 1);

  // 3) Fill A1in quota (256) with keys[768..1023]
  for (let i = 768; i < 1_024; i++) cache.set(keys[i], i + 1);
}

function fillTwoQ(keys: readonly string[], count: number): TwoQCache<string, number> {
  const cache = new TwoQCache<string, number>(count);
  populateSteady2Q(cache, keys);
  return cache;
}

function fillNaive2Q(
  keys: readonly string[],
  count: number
): NaiveMapSet2Q<string, number> {
  const cache = new NaiveMapSet2Q<string, number>(count);
  populateSteady2Q(cache, keys);
  return cache;
}

export async function runTwoQCacheBenchmarks(): Promise<void> {
  await runSuite({
    name: `TwoQCache — 80% Hit / 20% Miss+Eviction (capacity = ${CAPACITY}, ${OPS_PER_RUN} ops)`,
    cases: [
      defineCase({
        name: 'Naive Map+Set 2Q: get() / set()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            keys,
            ops: create8020Ops(OPS_PER_RUN),
            cache: fillNaive2Q(keys, CAPACITY)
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
        name: 'TwoQCache (jsus-store): get() / set()',
        allocIterations: 100,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            keys,
            ops: create8020Ops(OPS_PER_RUN),
            cache: fillTwoQ(keys, CAPACITY)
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
    name: `TwoQCache — 100% Cache Hit / Steady Am (75%) + A1in (25%) (capacity = ${CAPACITY}, ${OPS_PER_RUN} reads)`,
    cases: [
      defineCase({
        name: 'Naive Map+Set 2Q: get()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillNaive2Q(keys, CAPACITY)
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
        name: 'TwoQCache (jsus-store): get()',
        allocIterations: 100,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillTwoQ(keys, CAPACITY)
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
        name: 'TwoQCache (jsus-store): peek() [no LRU update]',
        allocIterations: 200,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillTwoQ(keys, CAPACITY)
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
    name: `TwoQCache — 100% Miss / Constant Scan + Ghost Churn (capacity = ${CAPACITY}, ${OPS_PER_RUN} sets)`,
    cases: [
      defineCase({
        name: 'Naive Map+Set 2Q: set()',
        baseline: true,
        allocIterations: 5,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, cache: fillNaive2Q(keys, CAPACITY), cursor: 0 };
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
        name: 'TwoQCache (jsus-store): set() [in-place node reuse, 0 B/op]',
        allocIterations: 10,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, cache: fillTwoQ(keys, CAPACITY), cursor: 0 };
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
    name: `TwoQCache — Ordered Traversal (Am MRU -> A1in oldest, capacity = ${CAPACITY})`,
    cases: [
      defineCase({
        name: 'Naive Map+Set 2Q: iterate Map values()',
        baseline: true,
        allocIterations: 500,
        setup: () => fillNaive2Q(createKeyPool(KEY_POOL_SIZE), CAPACITY),
        fn(cache) {
          return cache.sumValues();
        }
      }),
      defineCase({
        name: 'TwoQCache: values() + reset() [0 B/op]',
        allocIterations: 5_000,
        setup: () => fillTwoQ(createKeyPool(KEY_POOL_SIZE), CAPACITY).values(),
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
        name: 'TwoQCache: for (const entry of cache)',
        allocIterations: 200,
        setup: () => fillTwoQ(createKeyPool(KEY_POOL_SIZE), CAPACITY),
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
    name: `TwoQCache vs LRUCache — Hot Set (${HOT_SET_SIZE}) + Scan Burst (${SCAN_BURST_SIZE}), cap = 512`,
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
        name: 'TwoQCache(512): hot set protected in Am across scan bursts',
        allocIterations: 50,
        setup: () => {
          const poolSize = HOT_SET_SIZE + 4 * SCAN_BURST_SIZE;
          const keys = createKeyPool(poolSize);
          const warmup = createKeyPool(512, 'w_');
          const cache = new TwoQCache<string, number>(512);

          // Warm hot set (256) through A1in -> A1out -> Am
          for (let i = 0; i < HOT_SET_SIZE; i++) cache.set(keys[i], i + 1);
          for (let i = 0; i < 512; i++) cache.set(warmup[i], i + 1);
          for (let i = 0; i < HOT_SET_SIZE; i++) cache.set(keys[i], i + 1);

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
  await runTwoQCacheBenchmarks();
}