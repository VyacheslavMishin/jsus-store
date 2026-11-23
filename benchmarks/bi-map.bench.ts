import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BiMap } from 'jsus-store/bi-map';
import { defineCase, runSuite } from './_shared/runner.js';

const SIZE = 1_024;
const BUILD_SIZE = 2_048;
const POOL_SIZE = 2_048;
const OPS_PER_RUN = 5_000;

interface DualMap<K, V> {
  fwd: Map<K, V>;
  rev: Map<V, K>;
}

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

function dualMapSet<K, V>(dm: DualMap<K, V>, key: K, val: V): void {
  const { fwd, rev } = dm;
  const oldVal = fwd.get(key);
  if (oldVal !== undefined) {
    if (oldVal === val) return;
    rev.delete(oldVal);
  }
  const oldKey = rev.get(val);
  if (oldKey !== undefined) {
    fwd.delete(oldKey);
  }
  fwd.set(key, val);
  rev.set(val, key);
}

function fillDualMap(keys: readonly string[], vals: readonly string[], count: number): DualMap<string, string> {
  const fwd = new Map<string, string>();
  const rev = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    fwd.set(keys[i], vals[i]);
    rev.set(vals[i], keys[i]);
  }
  return { fwd, rev };
}

function fillBiMap(keys: readonly string[], vals: readonly string[], count: number): BiMap<string, string> {
  const bimap = new BiMap<string, string>();
  for (let i = 0; i < count; i++) {
    bimap.set(keys[i], vals[i]);
  }
  return bimap;
}


export async function runBiMapBenchmarks(): Promise<void> {
  await runSuite({
    name: `BiMap — Bidirectional Lookup (size = ${SIZE}, ${OPS_PER_RUN} forward + ${OPS_PER_RUN} reverse reads)`,
    cases: [
      defineCase({
        name: 'Dual Map: fwd.get() + rev.get()',
        baseline: true,
        allocIterations: 200,
        setup: () => {
          const keys = createPool('k', SIZE);
          const vals = createPool('v', SIZE);
          return {
            keys,
            vals,
            ops: createRandomIndices(OPS_PER_RUN, SIZE, 0x517cc1b7),
            dm: fillDualMap(keys, vals, SIZE),
          };
        },
        fn(s) {
          const { keys, vals, ops, dm } = s;
          const { fwd, rev } = dm;
          let hits = 0;
          for (let i = 0; i < ops.length; i++) {
            const idx = ops[i];
            if (fwd.get(keys[idx]) !== undefined) hits++;
            if (rev.get(vals[idx]) !== undefined) hits++;
          }
          return hits;
        },
      }),
      defineCase({
        name: 'BiMap: get() + getKey()',
        allocIterations: 200,
        setup: () => {
          const keys = createPool('k', SIZE);
          const vals = createPool('v', SIZE);
          return {
            keys,
            vals,
            ops: createRandomIndices(OPS_PER_RUN, SIZE, 0x517cc1b7),
            bimap: fillBiMap(keys, vals, SIZE),
          };
        },
        fn(s) {
          const { keys, vals, ops, bimap } = s;
          let hits = 0;
          for (let i = 0; i < ops.length; i++) {
            const idx = ops[i];
            if (bimap.get(keys[idx]) !== undefined) hits++;
            if (bimap.getKey(vals[idx]) !== undefined) hits++;
          }
          return hits;
        },
      }),
      defineCase({
        name: 'BiMap: get() + inverse.get()',
        allocIterations: 200,
        setup: () => {
          const keys = createPool('k', SIZE);
          const vals = createPool('v', SIZE);
          const bimap = fillBiMap(keys, vals, SIZE);
          return {
            keys,
            vals,
            ops: createRandomIndices(OPS_PER_RUN, SIZE, 0x517cc1b7),
            bimap,
            inv: bimap.inverse,
          };
        },
        fn(s) {
          const { keys, vals, ops, bimap, inv } = s;
          let hits = 0;
          for (let i = 0; i < ops.length; i++) {
            const idx = ops[i];
            if (bimap.get(keys[idx]) !== undefined) hits++;
            if (inv.get(vals[idx]) !== undefined) hits++;
          }
          return hits;
        },
      }),
    ],
  });

  await runSuite({
    name: `BiMap — Cold Insert Build (${BUILD_SIZE} unique pairs)`,
    cases: [
      defineCase({
        name: 'Dual Map: fwd.set() + rev.set()',
        baseline: true,
        allocIterations: 20,
        setup: () => ({
          keys: createPool('k', BUILD_SIZE),
          vals: createPool('v', BUILD_SIZE),
        }),
        fn(s) {
          const { keys, vals } = s;
          const fwd = new Map<string, string>();
          const rev = new Map<string, string>();
          for (let i = 0; i < BUILD_SIZE; i++) {
            fwd.set(keys[i], vals[i]);
            rev.set(vals[i], keys[i]);
          }
          return fwd.size;
        },
      }),
      defineCase({
        name: 'BiMap: set() [dual index + linked list]',
        allocIterations: 20,
        setup: () => ({
          keys: createPool('k', BUILD_SIZE),
          vals: createPool('v', BUILD_SIZE),
        }),
        fn(s) {
          const { keys, vals } = s;
          const bimap = new BiMap<string, string>();
          for (let i = 0; i < BUILD_SIZE; i++) {
            bimap.set(keys[i], vals[i]);
          }
          return bimap.size;
        },
      }),
    ],
  });

  await runSuite({
    name: `BiMap — 1:1 Collision Rebind (size = ${SIZE}, ${OPS_PER_RUN} swaps)`,
    cases: [
      defineCase({
        name: 'Dual Map: strict 1:1 rebind (get/delete/set)',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createPool('k', SIZE);
          const vals = createPool('v', SIZE);
          return {
            keys,
            vals,
            ops: createRandomIndices(OPS_PER_RUN, SIZE, 0x9e3779b9),
            dm: fillDualMap(keys, vals, SIZE),
          };
        },
        fn(s) {
          const { keys, ops, dm } = s;
          const mask = SIZE - 1;
          for (let i = 0; i < ops.length; i++) {
            const a = ops[i];
            const b = (a + 1) & mask;
            const k1 = keys[a];
            const k2 = keys[b];
            const v1 = dm.fwd.get(k1)!;
            const v2 = dm.fwd.get(k2)!;
            dualMapSet(dm, k1, v2);
            dualMapSet(dm, k2, v1);
          }
          return dm.fwd.size;
        },
      }),
      defineCase({
        name: 'BiMap: set() [evict conflicting + reuse freeList]',
        allocIterations: 20,
        setup: () => {
          const keys = createPool('k', SIZE);
          const vals = createPool('v', SIZE);
          return {
            keys,
            vals,
            ops: createRandomIndices(OPS_PER_RUN, SIZE, 0x9e3779b9),
            bimap: fillBiMap(keys, vals, SIZE),
          };
        },
        fn(s) {
          const { keys, ops, bimap } = s;
          const mask = SIZE - 1;
          for (let i = 0; i < ops.length; i++) {
            const a = ops[i];
            const b = (a + 1) & mask;
            const k1 = keys[a];
            const k2 = keys[b];
            const v1 = bimap.get(k1)!;
            const v2 = bimap.get(k2)!;
            bimap.set(k1, v2);
            bimap.set(k2, v1);
          }
          return bimap.size;
        },
      }),
    ],
  });
  await runSuite({
    name: `BiMap — Steady-State Churn (window = ${SIZE}, ${OPS_PER_RUN} delete + set)`,
    cases: [
      defineCase({
        name: 'Dual Map: delete() + set()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createPool('k', POOL_SIZE);
          const vals = createPool('v', POOL_SIZE);
          return { keys, vals, dm: fillDualMap(keys, vals, SIZE), cursor: 0 };
        },
        fn(s) {
          const { keys, vals, dm } = s;
          const { fwd, rev } = dm;
          const mask = POOL_SIZE - 1;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            const outIdx = cur & mask;
            const inIdx = (cur + SIZE) & mask;
            const outKey = keys[outIdx];
            const outVal = fwd.get(outKey);
            if (outVal !== undefined) {
              fwd.delete(outKey);
              rev.delete(outVal);
            }
            const inKey = keys[inIdx];
            const inVal = vals[inIdx];
            fwd.set(inKey, inVal);
            rev.set(inVal, inKey);
            cur++;
          }
          s.cursor = cur & mask;
          return fwd.size;
        },
      }),
      defineCase({
        name: 'BiMap: delete() + set() [freeList node pool]',
        allocIterations: 20,
        setup: () => {
          const keys = createPool('k', POOL_SIZE);
          const vals = createPool('v', POOL_SIZE);
          return { keys, vals, bimap: fillBiMap(keys, vals, SIZE), cursor: 0 };
        },
        fn(s) {
          const { keys, vals, bimap } = s;
          const mask = POOL_SIZE - 1;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            const outIdx = cur & mask;
            const inIdx = (cur + SIZE) & mask;
            bimap.delete(keys[outIdx]);
            bimap.set(keys[inIdx], vals[inIdx]);
            cur++;
          }
          s.cursor = cur & mask;
          return bimap.size;
        },
      }),
    ],
  });

  await runSuite({
    name: `BiMap — Reorder to Front (size = ${SIZE}, ${OPS_PER_RUN} moves)`,
    cases: [
      defineCase({
        name: 'Dual Map: delete + re-insert to update order',
        baseline: true,
        allocIterations: 50,
        setup: () => {
          const keys = createPool('k', SIZE);
          const vals = createPool('v', SIZE);
          return {
            keys,
            ops: createRandomIndices(OPS_PER_RUN, SIZE, 0x27d4eb2f),
            dm: fillDualMap(keys, vals, SIZE),
          };
        },
        fn(s) {
          const { keys, ops, dm } = s;
          const { fwd, rev } = dm;
          let moved = 0;
          for (let i = 0; i < ops.length; i++) {
            const k = keys[ops[i]];
            const v = fwd.get(k);
            if (v !== undefined) {
              fwd.delete(k);
              fwd.set(k, v);
              rev.delete(v);
              rev.set(v, k);
              moved++;
            }
          }
          return moved;
        },
      }),
      defineCase({
        name: 'BiMap: moveToFront() [O(1) pointer relink]',
        allocIterations: 200,
        setup: () => {
          const keys = createPool('k', SIZE);
          const vals = createPool('v', SIZE);
          return {
            keys,
            ops: createRandomIndices(OPS_PER_RUN, SIZE, 0x27d4eb2f),
            bimap: fillBiMap(keys, vals, SIZE),
          };
        },
        fn(s) {
          const { keys, ops, bimap } = s;
          let moved = 0;
          for (let i = 0; i < ops.length; i++) {
            if (bimap.moveToFront(keys[ops[i]])) moved++;
          }
          return moved;
        },
      }),
    ],
  });

  await runSuite({
    name: `BiMap — Entries Traversal (size = ${SIZE})`,
    cases: [
      defineCase({
        name: 'Map: for (const [k, v] of fwd.entries())',
        baseline: true,
        allocIterations: 1_000,
        setup: () => fillDualMap(createPool('k', SIZE), createPool('v', SIZE), SIZE).fwd,
        fn(fwd) {
          let sum = 0;
          for (const [k, v] of fwd.entries()) {
            sum += k.length + v.length;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'BiMap: bidirIter() + reset() [shared tuple]',
        allocIterations: 5_000,
        setup: () => fillBiMap(createPool('k', SIZE), createPool('v', SIZE), SIZE).bidirIter(),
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
        name: 'BiMap: reverseIter() + reset() [shared tuple]',
        allocIterations: 5_000,
        setup: () => fillBiMap(createPool('k', SIZE), createPool('v', SIZE), SIZE).reverseIter(),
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
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runBiMapBenchmarks();
}
