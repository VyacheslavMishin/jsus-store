import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BitSet } from 'jsus-store/bit-set';
import { defineCase, runSuite } from './_shared/runner.js';

const UNIVERSE = 65_536;
const DENSE_COUNT = 10_000;
const ALGEBRA_UNIVERSE = 100_000;
const BITS_VECTOR_LEN = 10_000;

function createDenseIndices(count: number, maxExclusive: number): number[] {
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = (Math.imul(i + 1, 2654435761) >>> 0) % maxExclusive;
  }
  return out;
}

function createStridedIndices(step: number, offset: number, maxExclusive: number): number[] {
  const out: number[] = [];
  for (let i = offset; i < maxExclusive; i += step) {
    out.push(i);
  }
  return out;
}

export async function runBitSetBenchmarks(): Promise<void> {
  await runSuite({
    name: `BitSet vs Set vs boolean[] — Dense Lookup (${DENSE_COUNT} queries in [0, ${UNIVERSE}))`,
    cases: [
      defineCase({
        name: 'Set<number>: has(idx)',
        baseline: true,
        setup: () => {
          const queries = createDenseIndices(DENSE_COUNT, UNIVERSE);
          const set = new Set<number>(createStridedIndices(2, 0, UNIVERSE));
          return { set, queries };
        },
        fn(s) {
          let hits = 0;
          const { set, queries } = s;
          for (let i = 0; i < queries.length; i++) {
            if (set.has(queries[i])) hits++;
          }
          return hits;
        },
      }),
      defineCase({
        name: 'boolean[]: arr[idx]',
        setup: () => {
          const queries = createDenseIndices(DENSE_COUNT, UNIVERSE);
          const arr = new Array<boolean>(UNIVERSE).fill(false);
          for (let i = 0; i < UNIVERSE; i += 2) arr[i] = true;
          return { arr, queries };
        },
        fn(s) {
          let hits = 0;
          const { arr, queries } = s;
          for (let i = 0; i < queries.length; i++) {
            if (arr[queries[i]]) hits++;
          }
          return hits;
        },
      }),
      defineCase({
        name: 'BitSet: has(idx)',
        setup: () => {
          const queries = createDenseIndices(DENSE_COUNT, UNIVERSE);
          const bs = BitSet.from(createStridedIndices(2, 0, UNIVERSE));
          return { bs, queries };
        },
        fn(s) {
          let hits = 0;
          const { bs, queries } = s;
          for (let i = 0; i < queries.length; i++) {
            if (bs.has(queries[i])) hits++;
          }
          return hits;
        },
      }),
      defineCase({
        name: 'BitSet: unsafeHas(idx)',
        setup: () => {
          const queries = createDenseIndices(DENSE_COUNT, UNIVERSE);
          const bs = BitSet.from(createStridedIndices(2, 0, UNIVERSE));
          return { bs, queries };
        },
        fn(s) {
          let hits = 0;
          const { bs, queries } = s;
          for (let i = 0; i < queries.length; i++) {
            if (bs.unsafeHas(queries[i])) hits++;
          }
          return hits;
        },
      }),
    ],
  });

  await runSuite({
    name: `BitSet vs Set vs boolean[] — Mark/Reset Churn (clear + ${DENSE_COUNT} adds)`,
    cases: [
      defineCase({
        name: 'Set<number>: clear() + add(idx)',
        baseline: true,
        allocIterations: 200,
        setup: () => ({
          set: new Set<number>(),
          indices: createDenseIndices(DENSE_COUNT, UNIVERSE),
        }),
        fn(s) {
          const { set, indices } = s;
          set.clear();
          for (let i = 0; i < indices.length; i++) {
            set.add(indices[i]);
          }
          return set.size;
        },
      }),
      defineCase({
        name: 'boolean[]: fill(false) + arr[idx] = true',
        allocIterations: 200,
        setup: () => ({
          arr: new Array<boolean>(UNIVERSE).fill(false),
          indices: createDenseIndices(DENSE_COUNT, UNIVERSE),
        }),
        fn(s) {
          const { arr, indices } = s;
          arr.fill(false);
          let count = 0;
          for (let i = 0; i < indices.length; i++) {
            const idx = indices[i];
            if (!arr[idx]) {
              arr[idx] = true;
              count++;
            }
          }
          return count;
        },
      }),
      defineCase({
        name: 'BitSet: clear() + add(idx)',
        allocIterations: 500,
        setup: () => ({
          bs: new BitSet(UNIVERSE),
          indices: createDenseIndices(DENSE_COUNT, UNIVERSE),
        }),
        fn(s) {
          const { bs, indices } = s;
          bs.clear();
          for (let i = 0; i < indices.length; i++) {
            bs.add(indices[i]);
          }
          return bs.size;
        },
      }),
      defineCase({
        name: 'BitSet: clearChain() + addChain(idx)',
        allocIterations: 500,
        setup: () => ({
          bs: new BitSet(UNIVERSE),
          indices: createDenseIndices(DENSE_COUNT, UNIVERSE),
        }),
        fn(s) {
          const { bs, indices } = s;
          bs.clearChain();
          for (let i = 0; i < indices.length; i++) {
            bs.addChain(indices[i]);
          }
          return bs.size;
        },
      }),
      defineCase({
        name: 'BitSet: clear() + unsafeAdd(idx)',
        allocIterations: 500,
        setup: () => ({
          bs: new BitSet(UNIVERSE),
          indices: createDenseIndices(DENSE_COUNT, UNIVERSE),
        }),
        fn(s) {
          const { bs, indices } = s;
          bs.clear();
          for (let i = 0; i < indices.length; i++) {
            bs.unsafeAdd(indices[i]);
          }
          return bs.size;
        },
      }),
    ],
  });

  await runSuite({
    name: `BitSet vs Set — Intersection Algebra (universe = ${ALGEBRA_UNIVERSE}, 50% density)`,
    cases: [
      defineCase({
        name: 'Set<number>: manual intersection count',
        baseline: true,
        allocIterations: 100,
        setup: () => ({
          a: new Set<number>(createStridedIndices(2, 0, ALGEBRA_UNIVERSE)),
          b: new Set<number>(createStridedIndices(3, 0, ALGEBRA_UNIVERSE)),
        }),
        fn(s) {
          let count = 0;
          const { a, b } = s;
          for (const v of b) {
            if (a.has(v)) count++;
          }
          return count;
        },
      }),
      defineCase({
        name: 'Set<number>: new Set intersection',
        allocIterations: 50,
        setup: () => ({
          a: new Set<number>(createStridedIndices(2, 0, ALGEBRA_UNIVERSE)),
          b: new Set<number>(createStridedIndices(3, 0, ALGEBRA_UNIVERSE)),
        }),
        fn(s) {
          const out = new Set<number>();
          const { a, b } = s;
          for (const v of b) {
            if (a.has(v)) out.add(v);
          }
          return out.size;
        },
      }),
      defineCase({
        name: 'BitSet: intersectCount(other)',
        allocIterations: 2_000,
        setup: () => ({
          a: BitSet.from(createStridedIndices(2, 0, ALGEBRA_UNIVERSE)),
          b: BitSet.from(createStridedIndices(3, 0, ALGEBRA_UNIVERSE)),
        }),
        fn(s) {
          return s.a.intersectCount(s.b);
        },
      }),
      defineCase({
        name: 'BitSet: copyFrom(a).intersectInPlace(b)',
        allocIterations: 2_000,
        setup: () => ({
          a: BitSet.from(createStridedIndices(2, 0, ALGEBRA_UNIVERSE)),
          b: BitSet.from(createStridedIndices(3, 0, ALGEBRA_UNIVERSE)),
          scratch: new BitSet(ALGEBRA_UNIVERSE),
        }),
        fn(s) {
          return s.scratch.copyFrom(s.a).intersectInPlace(s.b).size;
        },
      }),
      defineCase({
        name: 'BitSet: intersection(other) (alloc)',
        allocIterations: 200,
        setup: () => ({
          a: BitSet.from(createStridedIndices(2, 0, ALGEBRA_UNIVERSE)),
          b: BitSet.from(createStridedIndices(3, 0, ALGEBRA_UNIVERSE)),
        }),
        fn(s) {
          return s.a.intersection(s.b).size;
        },
      }),
    ],
  });

  await runSuite({
    name: 'BitSet vs Set vs boolean[] — Range Mark & Count [1_000, 51_000)',
    cases: [
      defineCase({
        name: 'Set<number>: loop add + range count',
        baseline: true,
        allocIterations: 50,
        setup: () => new Set<number>(),
        fn(set) {
          set.clear();
          for (let i = 1_000; i < 51_000; i++) {
            set.add(i);
          }
          let count = 0;
          for (let i = 10_000; i < 40_000; i++) {
            if (set.has(i)) count++;
          }
          return count;
        },
      }),
      defineCase({
        name: 'boolean[]: fill(true) + range count',
        allocIterations: 200,
        setup: () => new Array<boolean>(UNIVERSE).fill(false),
        fn(arr) {
          arr.fill(false);
          arr.fill(true, 1_000, 51_000);
          let count = 0;
          for (let i = 10_000; i < 40_000; i++) {
            if (arr[i]) count++;
          }
          return count;
        },
      }),
      defineCase({
        name: 'BitSet: clear().setRange() + countRange()',
        allocIterations: 2_000,
        setup: () => new BitSet(UNIVERSE),
        fn(bs) {
          return bs.clearChain().setRange(1_000, 51_000).countRange(10_000, 40_000);
        },
      }),
    ],
  });

  await runSuite({
    name: 'BitSet vs Set — Set-Bit Traversal (10_000 set bits in [0, 100_000))',
    cases: [
      defineCase({
        name: 'Set<number>: for..of',
        baseline: true,
        allocIterations: 500,
        setup: () => new Set<number>(createStridedIndices(10, 0, ALGEBRA_UNIVERSE)),
        fn(set) {
          let sum = 0;
          for (const v of set) {
            sum = (sum + v) & 0x3fffffff;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'BitSet: iterator() + reset()',
        allocIterations: 2_000,
        setup: () => BitSet.from(createStridedIndices(10, 0, ALGEBRA_UNIVERSE)).iterator(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum = (sum + step.value) & 0x3fffffff;
            step = iter.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'BitSet: for..of',
        allocIterations: 500,
        setup: () => BitSet.from(createStridedIndices(10, 0, ALGEBRA_UNIVERSE)),
        fn(bs) {
          let sum = 0;
          for (const v of bs) {
            sum = (sum + v) & 0x3fffffff;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'BitSet: rangeIterator(25k, 75k) + reset()',
        allocIterations: 2_000,
        setup: () =>
          BitSet.from(createStridedIndices(10, 0, ALGEBRA_UNIVERSE)).rangeIterator(25_000, 75_000),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum = (sum + step.value) & 0x3fffffff;
            step = iter.next();
          }
          return sum;
        },
      }),
    ],
  });

  await runSuite({
    name: `BitSet vs boolean[] — Full Bit Vector Traversal (N = ${BITS_VECTOR_LEN})`,
    cases: [
      defineCase({
        name: 'boolean[]: index for',
        baseline: true,
        allocIterations: 2_000,
        setup: () => {
          const arr = new Array<boolean>(BITS_VECTOR_LEN).fill(false);
          for (let i = 0; i < BITS_VECTOR_LEN; i += 3) arr[i] = true;
          return arr;
        },
        fn(arr) {
          let count = 0;
          for (let i = 0; i < arr.length; i++) {
            if (arr[i]) count++;
          }
          return count;
        },
      }),
      defineCase({
        name: 'BitSet: bitsIterator() + reset()',
        allocIterations: 2_000,
        setup: () =>
          BitSet.from(createStridedIndices(3, 0, BITS_VECTOR_LEN)).bitsIterator(BITS_VECTOR_LEN),
        fn(iter) {
          iter.reset();
          let count = 0;
          let step = iter.next();
          while (!step.done) {
            if (step.value) count++;
            step = iter.next();
          }
          return count;
        },
      }),
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runBitSetBenchmarks();
}