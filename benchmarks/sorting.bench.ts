import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StdArray } from 'jsus-store/array';
import { StdRingDeque } from 'jsus-store/ring-queue';
import { nthElement, partialSort, partition, sort } from 'jsus-store/sorting';
import { defineCase, runSuite } from './_shared/runner.js';

const BIG_N = 100_000;
const MED_N = 50_000;
const TOP_K = 100;
const NTH = 50_000;
const WRAP_OFFSET = 25_000;

function createShuffled(count: number): number[] {
  const out = new Array<number>(count);
  let seed = 0x12345678;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = seed & 0x0fffffff;
  }
  return out;
}

function copyInto(src: readonly number[], dst: number[]): void {
  for (let i = 0; i < src.length; i++) {
    dst[i] = src[i];
  }
}

function resetStdArray(src: readonly number[], std: StdArray<number>): void {
  std.clear();
  for (let i = 0; i < src.length; i++) {
    std.push(src[i]);
  }
}

function resetWrappedDeque(src: readonly number[], deque: StdRingDeque<number>): void {
  deque.clear();
  for (let i = 0; i < WRAP_OFFSET; i++) {
    deque.pushBack(0);
    deque.popFront();
  }
  for (let i = 0; i < src.length; i++) {
    deque.pushBack(src[i]);
  }
}

const numCmp = (a: number, b: number): number => a - b;
const isEven = (x: number): boolean => (x & 1) === 0;
const isOdd = (x: number): boolean => (x & 1) !== 0;

export async function runSortingBenchmarks(): Promise<void> {
  await runSuite({
    name: `Sorting — partialSort Top-${TOP_K} vs Full Array.sort (N = ${BIG_N})`,
    cases: [
      defineCase({
        name: 'Array: arr.sort(numCmp).slice(0, 100)',
        baseline: true,
        allocIterations: 2,
        setup: () => ({ src: createShuffled(BIG_N), work: new Array<number>(BIG_N) }),
        beforeEach: (s) => copyInto(s.src, s.work),
        fn(s) {
          const top = s.work.sort(numCmp).slice(0, TOP_K);
          return top[0] + top[TOP_K - 1];
        },
      }),
      defineCase({
        name: 'partialSort(arr, 100, numCmp)',
        allocIterations: 20,
        setup: () => ({ src: createShuffled(BIG_N), work: new Array<number>(BIG_N) }),
        beforeEach: (s) => copyInto(s.src, s.work),
        fn(s) {
          partialSort(s.work, TOP_K, numCmp);
          return s.work[0] + s.work[TOP_K - 1];
        },
      }),
      defineCase({
        name: 'partialSort(arr, 100) [defaultComparator]',
        allocIterations: 20,
        setup: () => ({ src: createShuffled(BIG_N), work: new Array<number>(BIG_N) }),
        beforeEach: (s) => copyInto(s.src, s.work),
        fn(s) {
          partialSort(s.work, TOP_K);
          return s.work[0] + s.work[TOP_K - 1];
        },
      }),
    ],
  });

  await runSuite({
    name: `Sorting — nthElement Median vs Full Array.sort (N = ${BIG_N}, nth = ${NTH})`,
    cases: [
      defineCase({
        name: 'Array: arr.sort(numCmp)[50000]',
        baseline: true,
        allocIterations: 2,
        setup: () => ({ src: createShuffled(BIG_N), work: new Array<number>(BIG_N) }),
        beforeEach: (s) => copyInto(s.src, s.work),
        fn: (s) => s.work.sort(numCmp)[NTH],
      }),
      defineCase({
        name: 'nthElement(arr, 50000, numCmp)',
        allocIterations: 20,
        setup: () => ({ src: createShuffled(BIG_N), work: new Array<number>(BIG_N) }),
        beforeEach: (s) => copyInto(s.src, s.work),
        fn(s) {
          nthElement(s.work, NTH, numCmp);
          return s.work[NTH];
        },
      }),
      defineCase({
        name: 'nthElement(arr, 50000) [defaultComparator]',
        allocIterations: 20,
        setup: () => ({ src: createShuffled(BIG_N), work: new Array<number>(BIG_N) }),
        beforeEach: (s) => copyInto(s.src, s.work),
        fn(s) {
          nthElement(s.work, NTH);
          return s.work[NTH];
        },
      }),
    ],
  });

  await runSuite({
    name: `Sorting — Full sort() across T[], StdArray, Wrapped StdRingDeque (N = ${MED_N})`,
    cases: [
      defineCase({
        name: 'Array: arr.sort(numCmp)',
        baseline: true,
        allocIterations: 2,
        setup: () => ({ src: createShuffled(MED_N), work: new Array<number>(MED_N) }),
        beforeEach: (s) => copyInto(s.src, s.work),
        fn(s) {
          const sorted = s.work.sort(numCmp);
          return sorted[0] + sorted[MED_N - 1];
        },
      }),
      defineCase({
        name: 'sort(StdArray, numCmp)',
        allocIterations: 2,
        setup: () => ({ src: createShuffled(MED_N), std: new StdArray<number>() }),
        beforeEach: (s) => resetStdArray(s.src, s.std),
        fn(s) {
          sort(s.std, numCmp);
          return (s.std.front ?? 0) + (s.std.back ?? 0);
        },
      }),
      defineCase({
        name: 'StdRingDeque: toArray() -> sort -> refill',
        allocIterations: 2,
        setup: () => ({
          src: createShuffled(MED_N),
          deque: new StdRingDeque<number>({ initialCapacity: 65_536 }),
        }),
        beforeEach: (s) => resetWrappedDeque(s.src, s.deque),
        fn(s) {
          const arr = s.deque.toArray().sort(numCmp);
          s.deque.clear();
          for (let i = 0; i < arr.length; i++) {
            s.deque.pushBack(arr[i]);
          }
          return (s.deque.front ?? 0) + (s.deque.back ?? 0);
        },
      }),
      defineCase({
        name: 'sort(StdRingDeque, numCmp) [in-place Ring Introsort]',
        allocIterations: 20,
        setup: () => ({
          src: createShuffled(MED_N),
          deque: new StdRingDeque<number>({ initialCapacity: 65_536 }),
        }),
        beforeEach: (s) => resetWrappedDeque(s.src, s.deque),
        fn(s) {
          sort(s.deque, numCmp);
          return (s.deque.front ?? 0) + (s.deque.back ?? 0);
        },
      }),
    ],
  });

  await runSuite({
    name: `Sorting — partition() In-Place vs Array.filter (N = ${MED_N})`,
    cases: [
      defineCase({
        name: 'Array: filter(pred) + filter(!pred)',
        baseline: true,
        allocIterations: 2,
        setup: () => createShuffled(MED_N),
        fn(src) {
          const left = src.filter(isEven);
          const right = src.filter(isOdd);
          return left.length + right.length;
        },
      }),
      defineCase({
        name: 'Array: single-pass push into 2 arrays',
        allocIterations: 2,
        setup: () => createShuffled(MED_N),
        fn(src) {
          const left: number[] = [];
          const right: number[] = [];
          for (let i = 0; i < src.length; i++) {
            const v = src[i];
            if ((v & 1) === 0) left.push(v);
            else right.push(v);
          }
          return left.length + right.length;
        },
      }),
      defineCase({
        name: 'partition(arr, isEven)',
        allocIterations: 20,
        setup: () => ({ src: createShuffled(MED_N), work: new Array<number>(MED_N) }),
        beforeEach: (s) => copyInto(s.src, s.work),
        fn: (s) => partition(s.work, isEven),
      }),
      defineCase({
        name: 'partition(StdRingDeque, isEven)',
        allocIterations: 20,
        setup: () => ({
          src: createShuffled(MED_N),
          deque: new StdRingDeque<number>({ initialCapacity: 65_536 }),
        }),
        beforeEach: (s) => resetWrappedDeque(s.src, s.deque),
        fn: (s) => partition(s.deque, isEven),
      }),
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runSortingBenchmarks();
}