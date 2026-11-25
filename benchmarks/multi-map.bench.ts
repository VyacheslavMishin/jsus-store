// benchmarks/multi-map.bench.ts
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MultiMap } from 'jsus-store/multi-map';
import { defineCase, runSuite } from './_shared/runner.js';

const SPARSE_SIZE = 1_024;
const BUILD_SPARSE_SIZE = 2_048;
const POOL_SIZE = 2_048;
const DENSE_KEYS = 64;
const DENSE_VALS = 64;
const LOOKUP_DENSE_VALS = 32;
const OPS_PER_RUN = 5_000;
const REPLACE_OPS = 500;
const THICK_BUCKET_SIZE = 4_096;

function createPool(prefix: string, count: number): string[] {
  const out = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    out[i] = `${prefix}_${i}`;
  }
  return out;
}

function createRandomIndices(count: number, max: number, seedInit: number): number[] {
  const out = new Array<number>(count);
  let seed = seedInit;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = (seed >>> 0) % max;
  }
  return out;
}

function vanillaSet(map: Map<string, Set<string>>, key: string, val: string): void {
  let set = map.get(key);
  if (set === undefined) {
    set = new Set<string>();
    map.set(key, set);
  }
  set.add(val);
}

function vanillaDelete(map: Map<string, Set<string>>, key: string, val: string): boolean {
  const set = map.get(key);
  if (set === undefined || !set.delete(val)) {
    return false;
  }
  if (set.size === 0) {
    map.delete(key);
  }
  return true;
}

function fillVanillaSparse(
  keys: readonly string[],
  vals: readonly string[],
  count: number
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (let i = 0; i < count; i++) {
    const set = new Set<string>();
    set.add(vals[i]);
    map.set(keys[i], set);
  }
  return map;
}

function fillMultiMapSparse(
  keys: readonly string[],
  vals: readonly string[],
  count: number
): MultiMap<string, string> {
  const mm = new MultiMap<string, string>();
  for (let i = 0; i < count; i++) {
    mm.set(keys[i], vals[i]);
  }
  return mm;
}

function fillVanillaDense(
  keys: readonly string[],
  vals: readonly string[],
  keyCount: number,
  valCount: number
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (let k = 0; k < keyCount; k++) {
    const set = new Set<string>();
    for (let v = 0; v < valCount; v++) {
      set.add(vals[v]);
    }
    map.set(keys[k], set);
  }
  return map;
}

function fillMultiMapDense(
  keys: readonly string[],
  vals: readonly string[],
  keyCount: number,
  valCount: number
): MultiMap<string, string> {
  const mm = new MultiMap<string, string>();
  for (let k = 0; k < keyCount; k++) {
    const key = keys[k];
    for (let v = 0; v < valCount; v++) {
      mm.set(key, vals[v]);
    }
  }
  return mm;
}

export async function runMultiMapBenchmarks(): Promise<void> {
  await runSuite({
    name: `MultiMap — Sparse Cold Insert (${BUILD_SPARSE_SIZE} keys × 1 value)`,
    cases: [
      defineCase({
        name: 'Vanilla Map<K, Set<V>>: new Set() per key',
        baseline: true,
        allocIterations: 20,
        setup: () => ({
          keys: createPool('k', BUILD_SPARSE_SIZE),
          vals: createPool('v', BUILD_SPARSE_SIZE),
        }),
        fn(s) {
          const { keys, vals } = s;
          const map = new Map<string, Set<string>>();
          for (let i = 0; i < BUILD_SPARSE_SIZE; i++) {
            vanillaSet(map, keys[i], vals[i]);
          }
          return map.size;
        },
      }),
      defineCase({
        name: 'MultiMap: set() [lazy internal Map skipped]',
        allocIterations: 20,
        setup: () => ({
          keys: createPool('k', BUILD_SPARSE_SIZE),
          vals: createPool('v', BUILD_SPARSE_SIZE),
        }),
        fn(s) {
          const { keys, vals } = s;
          const mm = new MultiMap<string, string>();
          for (let i = 0; i < BUILD_SPARSE_SIZE; i++) {
            mm.set(keys[i], vals[i]);
          }
          return mm.size;
        },
      }),
    ],
  });

  await runSuite({
    name: `MultiMap — Dense Cold Insert (${DENSE_KEYS} keys × ${DENSE_VALS} values = ${DENSE_KEYS * DENSE_VALS} pairs)`,
    cases: [
      defineCase({
        name: 'Vanilla Map<K, Set<V>>: set.add()',
        baseline: true,
        allocIterations: 20,
        setup: () => ({
          keys: createPool('k', DENSE_KEYS),
          vals: createPool('v', DENSE_VALS),
        }),
        fn(s) {
          const { keys, vals } = s;
          const map = new Map<string, Set<string>>();
          for (let k = 0; k < DENSE_KEYS; k++) {
            const key = keys[k];
            for (let v = 0; v < DENSE_VALS; v++) {
              vanillaSet(map, key, vals[v]);
            }
          }
          return map.size;
        },
      }),
      defineCase({
        name: 'MultiMap: set() [Map<V, Node> + linked list]',
        allocIterations: 20,
        setup: () => ({
          keys: createPool('k', DENSE_KEYS),
          vals: createPool('v', DENSE_VALS),
        }),
        fn(s) {
          const { keys, vals } = s;
          const mm = new MultiMap<string, string>();
          for (let k = 0; k < DENSE_KEYS; k++) {
            const key = keys[k];
            for (let v = 0; v < DENSE_VALS; v++) {
              mm.set(key, vals[v]);
            }
          }
          return mm.size;
        },
      }),
    ],
  });

  await runSuite({
    name: `MultiMap — Sparse Lookup: hasEntry (size = ${SPARSE_SIZE}×1, ${OPS_PER_RUN} reads, 50% hit)`,
    cases: [
      defineCase({
        name: 'Vanilla Map<K, Set<V>>: map.get(k)?.has(v)',
        baseline: true,
        allocIterations: 200,
        setup: () => {
          const keys = createPool('k', SPARSE_SIZE);
          const vals = createPool('v', SPARSE_SIZE * 2);
          return {
            keys,
            vals,
            kOps: createRandomIndices(OPS_PER_RUN, SPARSE_SIZE, 0x517cc1b7),
            vOps: createRandomIndices(OPS_PER_RUN, SPARSE_SIZE * 2, 0x9e3779b9),
            map: fillVanillaSparse(keys, vals, SPARSE_SIZE),
          };
        },
        fn(s) {
          const { keys, vals, kOps, vOps, map } = s;
          let hits = 0;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            const set = map.get(keys[kOps[i]]);
            if (set !== undefined && set.has(vals[vOps[i]])) {
              hits++;
            }
          }
          return hits;
        },
      }),
      defineCase({
        name: 'MultiMap: hasEntry(k, v) [SameValueZero fast-path]',
        allocIterations: 200,
        setup: () => {
          const keys = createPool('k', SPARSE_SIZE);
          const vals = createPool('v', SPARSE_SIZE * 2);
          return {
            keys,
            vals,
            kOps: createRandomIndices(OPS_PER_RUN, SPARSE_SIZE, 0x517cc1b7),
            vOps: createRandomIndices(OPS_PER_RUN, SPARSE_SIZE * 2, 0x9e3779b9),
            mm: fillMultiMapSparse(keys, vals, SPARSE_SIZE),
          };
        },
        fn(s) {
          const { keys, vals, kOps, vOps, mm } = s;
          let hits = 0;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            if (mm.hasEntry(keys[kOps[i]], vals[vOps[i]])) {
              hits++;
            }
          }
          return hits;
        },
      }),
    ],
  });

  await runSuite({
    name: `MultiMap — Dense Lookup: hasEntry (${DENSE_KEYS}×${LOOKUP_DENSE_VALS}, ${OPS_PER_RUN} reads, 50% hit)`,
    cases: [
      defineCase({
        name: 'Vanilla Map<K, Set<V>>: map.get(k)?.has(v)',
        baseline: true,
        allocIterations: 200,
        setup: () => {
          const keys = createPool('k', DENSE_KEYS);
          const vals = createPool('v', LOOKUP_DENSE_VALS * 2);
          return {
            keys,
            vals,
            kOps: createRandomIndices(OPS_PER_RUN, DENSE_KEYS, 0x517cc1b7),
            vOps: createRandomIndices(OPS_PER_RUN, LOOKUP_DENSE_VALS * 2, 0x85ebca6b),
            map: fillVanillaDense(keys, vals, DENSE_KEYS, LOOKUP_DENSE_VALS),
          };
        },
        fn(s) {
          const { keys, vals, kOps, vOps, map } = s;
          let hits = 0;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            const set = map.get(keys[kOps[i]]);
            if (set !== undefined && set.has(vals[vOps[i]])) {
              hits++;
            }
          }
          return hits;
        },
      }),
      defineCase({
        name: 'MultiMap: hasEntry(k, v) [bucket.map.has]',
        allocIterations: 200,
        setup: () => {
          const keys = createPool('k', DENSE_KEYS);
          const vals = createPool('v', LOOKUP_DENSE_VALS * 2);
          return {
            keys,
            vals,
            kOps: createRandomIndices(OPS_PER_RUN, DENSE_KEYS, 0x517cc1b7),
            vOps: createRandomIndices(OPS_PER_RUN, LOOKUP_DENSE_VALS * 2, 0x85ebca6b),
            mm: fillMultiMapDense(keys, vals, DENSE_KEYS, LOOKUP_DENSE_VALS),
          };
        },
        fn(s) {
          const { keys, vals, kOps, vOps, mm } = s;
          let hits = 0;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            if (mm.hasEntry(keys[kOps[i]], vals[vOps[i]])) {
              hits++;
            }
          }
          return hits;
        },
      }),
    ],
  });

  await runSuite({
    name: `MultiMap — Steady-State Churn (window = ${SPARSE_SIZE}, ${OPS_PER_RUN} delete + set)`,
    cases: [
      defineCase({
        name: 'Vanilla Map<K, Set<V>>: delete + new Set()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createPool('k', POOL_SIZE);
          const vals = createPool('v', POOL_SIZE);
          return {
            keys,
            vals,
            map: fillVanillaSparse(keys, vals, SPARSE_SIZE),
            cursor: 0,
          };
        },
        fn(s) {
          const { keys, vals, map } = s;
          const mask = POOL_SIZE - 1;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            const outIdx = cur & mask;
            const inIdx = (cur + SPARSE_SIZE) & mask;
            vanillaDelete(map, keys[outIdx], vals[outIdx]);
            vanillaSet(map, keys[inIdx], vals[inIdx]);
            cur++;
          }
          s.cursor = cur & mask;
          return map.size;
        },
      }),
      defineCase({
        name: 'MultiMap: delete() + set() [freeBuckets + freeNodes]',
        allocIterations: 20,
        setup: () => {
          const keys = createPool('k', POOL_SIZE);
          const vals = createPool('v', POOL_SIZE);
          return {
            keys,
            vals,
            mm: fillMultiMapSparse(keys, vals, SPARSE_SIZE),
            cursor: 0,
          };
        },
        fn(s) {
          const { keys, vals, mm } = s;
          const mask = POOL_SIZE - 1;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            const outIdx = cur & mask;
            const inIdx = (cur + SPARSE_SIZE) & mask;
            mm.delete(keys[outIdx], vals[outIdx]);
            mm.set(keys[inIdx], vals[inIdx]);
            cur++;
          }
          s.cursor = cur & mask;
          return mm.size;
        },
      }),
    ],
  });

  await runSuite({
    name: `MultiMap — Bulk Key Replace (${DENSE_KEYS} keys × ${LOOKUP_DENSE_VALS} values, ${REPLACE_OPS} replaces)`,
    cases: [
      defineCase({
        name: 'Vanilla Map<K, Set<V>>: new Set(arr)',
        baseline: true,
        allocIterations: 50,
        setup: () => {
          const keys = createPool('k', DENSE_KEYS);
          const valsA = createPool('va', LOOKUP_DENSE_VALS);
          const valsB = createPool('vb', LOOKUP_DENSE_VALS);
          return {
            keys,
            valsA,
            valsB,
            kOps: createRandomIndices(REPLACE_OPS, DENSE_KEYS, 0x27d4eb2f),
            map: fillVanillaDense(keys, valsA, DENSE_KEYS, LOOKUP_DENSE_VALS),
            toggle: false,
          };
        },
        fn(s) {
          const { keys, valsA, valsB, kOps, map } = s;
          const src = s.toggle ? valsA : valsB;
          s.toggle = !s.toggle;
          for (let i = 0; i < REPLACE_OPS; i++) {
            const k = keys[kOps[i]];
            const nextSet = new Set<string>(src);
            map.set(k, nextSet);
          }
          return map.size;
        },
      }),
      defineCase({
        name: 'Vanilla Map<K, Set<V>>: set.clear() + add loop',
        allocIterations: 50,
        setup: () => {
          const keys = createPool('k', DENSE_KEYS);
          const valsA = createPool('va', LOOKUP_DENSE_VALS);
          const valsB = createPool('vb', LOOKUP_DENSE_VALS);
          return {
            keys,
            valsA,
            valsB,
            kOps: createRandomIndices(REPLACE_OPS, DENSE_KEYS, 0x27d4eb2f),
            map: fillVanillaDense(keys, valsA, DENSE_KEYS, LOOKUP_DENSE_VALS),
            toggle: false,
          };
        },
        fn(s) {
          const { keys, valsA, valsB, kOps, map } = s;
          const src = s.toggle ? valsA : valsB;
          s.toggle = !s.toggle;
          for (let i = 0; i < REPLACE_OPS; i++) {
            const k = keys[kOps[i]];
            let set = map.get(k);
            if (set === undefined) {
              set = new Set<string>();
              map.set(k, set);
            } else {
              set.clear();
            }
            for (let j = 0; j < src.length; j++) {
              set.add(src[j]);
            }
          }
          return map.size;
        },
      }),
      defineCase({
        name: 'MultiMap: replace() [pooled nodes & maps]',
        allocIterations: 50,
        setup: () => {
          const keys = createPool('k', DENSE_KEYS);
          const valsA = createPool('va', LOOKUP_DENSE_VALS);
          const valsB = createPool('vb', LOOKUP_DENSE_VALS);
          return {
            keys,
            valsA,
            valsB,
            kOps: createRandomIndices(REPLACE_OPS, DENSE_KEYS, 0x27d4eb2f),
            mm: fillMultiMapDense(keys, valsA, DENSE_KEYS, LOOKUP_DENSE_VALS),
            toggle: false,
          };
        },
        fn(s) {
          const { keys, valsA, valsB, kOps, mm } = s;
          const src = s.toggle ? valsA : valsB;
          s.toggle = !s.toggle;
          for (let i = 0; i < REPLACE_OPS; i++) {
            mm.replace(keys[kOps[i]], src);
          }
          return mm.size;
        },
      }),
    ],
  });

  await runSuite({
    name: `MultiMap — Entries Traversal (${DENSE_KEYS} keys × ${LOOKUP_DENSE_VALS} values = ${DENSE_KEYS * LOOKUP_DENSE_VALS} pairs)`,
    cases: [
      defineCase({
        name: 'Vanilla Map<K, Set<V>>: nested for..of entries',
        baseline: true,
        allocIterations: 1_000,
        setup: () =>
          fillVanillaDense(
            createPool('k', DENSE_KEYS),
            createPool('v', LOOKUP_DENSE_VALS),
            DENSE_KEYS,
            LOOKUP_DENSE_VALS
          ),
        fn(map) {
          let sum = 0;
          for (const [k, set] of map.entries()) {
            for (const v of set) {
              sum += k.length + v.length;
            }
          }
          return sum;
        },
      }),
      defineCase({
        name: 'MultiMap: bidirIter() + reset() [shared tuple]',
        allocIterations: 5_000,
        setup: () =>
          fillMultiMapDense(
            createPool('k', DENSE_KEYS),
            createPool('v', LOOKUP_DENSE_VALS),
            DENSE_KEYS,
            LOOKUP_DENSE_VALS
          ).bidirIter(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const entry = step.value;
            sum += entry[0].length + entry[1].length;
            step = iter.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'MultiMap: reverseIter() + reset() [shared tuple]',
        allocIterations: 5_000,
        setup: () =>
          fillMultiMapDense(
            createPool('k', DENSE_KEYS),
            createPool('v', LOOKUP_DENSE_VALS),
            DENSE_KEYS,
            LOOKUP_DENSE_VALS
          ).reverseIter(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const entry = step.value;
            sum += entry[0].length + entry[1].length;
            step = iter.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'MultiMap: allValues() + reset() [no tuple]',
        allocIterations: 5_000,
        setup: () =>
          fillMultiMapDense(
            createPool('k', DENSE_KEYS),
            createPool('v', LOOKUP_DENSE_VALS),
            DENSE_KEYS,
            LOOKUP_DENSE_VALS
          ).allValues(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value.length;
            step = iter.next();
          }
          return sum;
        },
      }),
    ],
  });

  await runSuite({
    name: `MultiMap — Short-Circuit Take(10) on Thick Bucket (1 key × ${THICK_BUCKET_SIZE} values)`,
    cases: [
      defineCase({
        name: 'Vanilla Set: forward for..of + break at 10',
        baseline: true,
        allocIterations: 5_000,
        setup: () => {
          const map = new Map<string, Set<string>>();
          const vals = createPool('v', THICK_BUCKET_SIZE);
          map.set('hot', new Set(vals));
          return map;
        },
        fn(map) {
          const set = map.get('hot');
          if (set === undefined) return 0;
          let sum = 0;
          let count = 0;
          for (const v of set) {
            sum += v.length;
            if (++count === 10) break;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'Vanilla Set: Array.from(set) reverse take 10',
        allocIterations: 200,
        setup: () => {
          const map = new Map<string, Set<string>>();
          const vals = createPool('v', THICK_BUCKET_SIZE);
          map.set('hot', new Set(vals));
          return map;
        },
        fn(map) {
          const set = map.get('hot');
          if (set === undefined) return 0;
          const arr = Array.from(set);
          let sum = 0;
          for (let i = arr.length - 1, c = 0; i >= 0 && c < 10; i--, c++) {
            sum += arr[i].length;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'MultiMap: values(k) + reset() take 10',
        allocIterations: 5_000,
        setup: () => {
          const mm = new MultiMap<string, string>();
          mm.setAll('hot', createPool('v', THICK_BUCKET_SIZE));
          return mm.values('hot');
        },
        fn(iter) {
          iter.reset();
          let sum = 0;
          let count = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value.length;
            if (++count === 10) break;
            step = iter.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'MultiMap: reverseValues(k) + reset() take 10',
        allocIterations: 5_000,
        setup: () => {
          const mm = new MultiMap<string, string>();
          mm.setAll('hot', createPool('v', THICK_BUCKET_SIZE));
          return mm.reverseValues('hot');
        },
        fn(iter) {
          iter.reset();
          let sum = 0;
          let count = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value.length;
            if (++count === 10) break;
            step = iter.next();
          }
          return sum;
        },
      }),
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runMultiMapBenchmarks();
}