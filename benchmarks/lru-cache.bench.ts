import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LRUCache, MRUCache } from 'jsus-store/cache';
import { defineCase, runSuite } from './_shared/runner.js';

const CAPACITY = 1_024;
const KEY_POOL_SIZE = 3_072;
const OPS_PER_RUN = 5_000;
const SCAN_KEYS = 1_200;
const SCAN_OPS = 4_800;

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

function fillMap(keys: readonly string[], count: number): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    map.set(keys[i], i + 1);
  }
  return map;
}

function fillLRU(keys: readonly string[], count: number): LRUCache<string, number> {
  const cache = new LRUCache<string, number>(count);
  for (let i = 0; i < count; i++) {
    cache.set(keys[i], i + 1);
  }
  return cache;
}

function fillMRU(keys: readonly string[], count: number): MRUCache<string, number> {
  const cache = new MRUCache<string, number>(count);
  for (let i = 0; i < count; i++) {
    cache.set(keys[i], i + 1);
  }
  return cache;
}

export async function runCacheBenchmarks(): Promise<void> {
  await runSuite({
    name: `Cache — 80% Hit / 20% Miss+Eviction (capacity = ${CAPACITY}, ${OPS_PER_RUN} ops)`,
    cases: [
      defineCase({
        name: 'Map (manual LRU): get/delete/set + keys().next()',
        baseline: true,
        allocIterations: 5,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, ops: create8020Ops(OPS_PER_RUN), map: fillMap(keys, CAPACITY) };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = map.get(key);
            if (val !== undefined) {
              map.delete(key);
              map.set(key, val);
              sum += val;
            } else {
              const oldest = map.keys().next().value;
              if (oldest !== undefined) map.delete(oldest);
              map.set(key, i + 1);
              sum += i + 1;
            }
          }
          return sum;
        },
      }),
      defineCase({
        name: 'LRUCache: get() / set()',
        allocIterations: 100,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, ops: create8020Ops(OPS_PER_RUN), cache: fillLRU(keys, CAPACITY) };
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
        },
      }),
    ],
  });

  await runSuite({
    name: `Cache — 100% Cache Hit (capacity = ${CAPACITY}, ${OPS_PER_RUN} reads)`,
    cases: [
      defineCase({
        name: 'Map (manual LRU): get + delete + set',
        baseline: true,
        allocIterations: 50,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return { keys, ops: createHitOps(OPS_PER_RUN), map: fillMap(keys, CAPACITY) };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = map.get(key);
            if (val !== undefined) {
              map.delete(key);
              map.set(key, val);
              sum += val;
            }
          }
          return sum;
        },
      }),
      defineCase({
        name: 'LRUCache: get()',
        allocIterations: 200,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return { keys, ops: createHitOps(OPS_PER_RUN), cache: fillLRU(keys, CAPACITY) };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.get(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'MRUCache: get()',
        allocIterations: 200,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return { keys, ops: createHitOps(OPS_PER_RUN), cache: fillMRU(keys, CAPACITY) };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.get(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'Map: raw get() [no recency update]',
        allocIterations: 200,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return { keys, ops: createHitOps(OPS_PER_RUN), map: fillMap(keys, CAPACITY) };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = map.get(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'LRUCache: peek() [no recency update]',
        allocIterations: 200,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return { keys, ops: createHitOps(OPS_PER_RUN), cache: fillLRU(keys, CAPACITY) };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.peek(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        },
      }),
    ],
  });

  await runSuite({
    name: `Cache — 100% Miss / Constant Eviction (capacity = ${CAPACITY}, ${OPS_PER_RUN} sets)`,
    cases: [
      defineCase({
        name: 'Map (manual LRU): keys().next() + delete + set',
        baseline: true,
        allocIterations: 3,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, map: fillMap(keys, CAPACITY), cursor: 0 };
        },
        fn(s) {
          const { keys, map } = s;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            const key = keys[CAPACITY + (cur & 2_047)];
            const oldest = map.keys().next().value;
            if (oldest !== undefined) map.delete(oldest);
            map.set(key, i);
            cur++;
          }
          s.cursor = cur & 2_047;
          return map.size;
        },
      }),
      defineCase({
        name: 'LRUCache: set() [evict tail + reuse node]',
        allocIterations: 3,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, cache: fillLRU(keys, CAPACITY), cursor: 0 };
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
        },
      }),
      defineCase({
        name: 'MRUCache: set() [overwrite head in-place]',
        allocIterations: 2,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, cache: fillMRU(keys, CAPACITY), cursor: 0 };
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
        },
      }),
    ],
  });

  await runSuite({
    name: `Cache — Values Traversal (capacity = ${CAPACITY})`,
    cases: [
      defineCase({
        name: 'Map: for (const v of map.values())',
        baseline: true,
        allocIterations: 5_000,
        setup: () => fillMap(createKeyPool(CAPACITY), CAPACITY),
        fn(map) {
          let sum = 0;
          for (const v of map.values()) {
            sum += v;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'LRUCache: values() + reset()',
        allocIterations: 5_000,
        setup: () => fillLRU(createKeyPool(CAPACITY), CAPACITY).values(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value;
            step = iter.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'LRUCache: for (const entry of cache)',
        allocIterations: 200,
        setup: () => fillLRU(createKeyPool(CAPACITY), CAPACITY),
        fn(cache) {
          let sum = 0;
          for (const entry of cache) {
            sum += entry[1];
          }
          return sum;
        },
      }),
    ],
  });

  await runSuite({
    name: `Cache — Cyclic Scan > Capacity (${SCAN_KEYS} keys / capacity ${CAPACITY}, ${SCAN_OPS} ops)`,
    cases: [
      defineCase({
        name: 'Map (manual LRU): get/set [0% hit thrashing]',
        baseline: true,
        allocIterations: 3,
        setup: () => {
          const keys = createKeyPool(SCAN_KEYS);
          return { keys, map: fillMap(keys, CAPACITY) };
        },
        fn(s) {
          const { keys, map } = s;
          let sum = 0;
          for (let i = 0; i < SCAN_OPS; i++) {
            const key = keys[i % SCAN_KEYS];
            const val = map.get(key);
            if (val !== undefined) {
              map.delete(key);
              map.set(key, val);
              sum += val;
            } else {
              const oldest = map.keys().next().value;
              if (oldest !== undefined) map.delete(oldest);
              map.set(key, i);
              sum += i;
            }
          }
          return sum;
        },
      }),
      defineCase({
        name: 'LRUCache: get/set [0% hit thrashing]',
        allocIterations: 50,
        setup: () => {
          const keys = createKeyPool(SCAN_KEYS);
          return { keys, cache: fillLRU(keys, CAPACITY) };
        },
        fn(s) {
          const { keys, cache } = s;
          let sum = 0;
          for (let i = 0; i < SCAN_OPS; i++) {
            const key = keys[i % SCAN_KEYS];
            const val = cache.get(key);
            if (val !== undefined) {
              sum += val;
            } else {
              cache.set(key, i);
              sum += i;
            }
          }
          return sum;
        },
      }),
      defineCase({
        name: 'MRUCache: get/set [~85% hit on cyclic scan]',
        allocIterations: 50,
        setup: () => {
          const keys = createKeyPool(SCAN_KEYS);
          return { keys, cache: fillMRU(keys, CAPACITY) };
        },
        fn(s) {
          const { keys, cache } = s;
          let sum = 0;
          for (let i = 0; i < SCAN_OPS; i++) {
            const key = keys[i % SCAN_KEYS];
            const val = cache.get(key);
            if (val !== undefined) {
              sum += val;
            } else {
              cache.set(key, i);
              sum += i;
            }
          }
          return sum;
        },
      }),
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runCacheBenchmarks();
}