import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StdArray } from 'jsus-store/array';
import { defineCase, runSuite } from './_shared/runner.js';

const SCAN_N = 20_000;
const SLICE_N = 100_000;

function createNumbers(count: number): number[] {
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = (i * 31) & 0xffff;
  }
  return out;
}

// Module-level callbacks ensure zero closure allocations inside measured loops.
const isEven = (x: number): boolean => (x & 1) === 0;
const triple = (x: number): number => x * 3;
const gt500 = (x: number): boolean => x > 500;
const xor1 = (x: number): number => x ^ 1;
const isDiv7 = (x: number): boolean => x % 7 === 0;
const add = (acc: number, x: number): number => (acc + x) & 0x3fffffff;

export async function runPipelineBenchmarks(): Promise<void> {
  await runSuite({
    name: `StdLazyPipeline vs Array & ES2025 Iterators — 4-Stage Full Scan (N = ${SCAN_N})`,
    cases: [
      defineCase({
        name: 'Array: eager 4-stage chain',
        baseline: true,
        allocIterations: 2,
        setup: () => createNumbers(SCAN_N),
        fn: (arr) => arr.filter(isEven).map(triple).filter(gt500).map(xor1).reduce(add, 0),
      }),
      defineCase({
        name: 'ES2025 Iterator: arr.values().filter()...',
        allocIterations: 500,
        setup: () => createNumbers(SCAN_N),
        fn: (arr) =>
          arr.values().filter(isEven).map(triple).filter(gt500).map(xor1).reduce(add, 0),
      }),
      defineCase({
        name: 'StdLazyPipeline: fresh chain per op',
        allocIterations: 500,
        setup: () => new StdArray(createNumbers(SCAN_N)),
        fn: (std) => std.filter(isEven).map(triple).filter(gt500).map(xor1).reduce(add, 0),
      }),
      defineCase({
        name: 'StdLazyPipeline: blueprint reuse (reduce)',
        allocIterations: 1_000,
        setup: () =>
          new StdArray(createNumbers(SCAN_N)).filter(isEven).map(triple).filter(gt500).map(xor1),
        fn: (pipe) => pipe.reduce(add, 0),
      }),
      defineCase({
        name: 'StdLazyPipeline: iterator().reset()',
        allocIterations: 2_000,
        setup: () =>
          new StdArray(createNumbers(SCAN_N))
            .filter(isEven)
            .map(triple)
            .filter(gt500)
            .map(xor1)
            .iterator(),
        fn(iter) {
          iter.reset();
          let acc = 0;
          let step = iter.next();
          while (!step.done) {
            acc = (acc + step.value) & 0x3fffffff;
            step = iter.next();
          }
          return acc;
        },
      }),
      defineCase({
        name: 'Array: imperative index for (ceiling)',
        allocIterations: 2_000,
        setup: () => createNumbers(SCAN_N),
        fn(arr) {
          let acc = 0;
          for (let i = 0; i < arr.length; i++) {
            const x = arr[i];
            if ((x & 1) === 0) {
              const y = x * 3;
              if (y > 500) {
                acc = (acc + (y ^ 1)) & 0x3fffffff;
              }
            }
          }
          return acc;
        },
      }),
    ],
  });

  await runSuite({
    name: `StdLazyPipeline vs Array & ES2025 Iterators — Early Exit take(10) (N = ${SCAN_N})`,
    cases: [
      defineCase({
        name: 'Array: eager .filter().map().slice(0, 10)',
        baseline: true,
        allocIterations: 10,
        setup: () => createNumbers(SCAN_N),
        fn: (arr) => arr.filter(isDiv7).map(triple).slice(0, 10).reduce(add, 0),
      }),
      defineCase({
        name: 'ES2025 Iterator: .filter().map().take(10)',
        allocIterations: 2_000,
        setup: () => createNumbers(SCAN_N),
        fn: (arr) => arr.values().filter(isDiv7).map(triple).take(10).reduce(add, 0),
      }),
      defineCase({
        name: 'StdLazyPipeline: fresh chain + take(10)',
        allocIterations: 2_000,
        setup: () => new StdArray(createNumbers(SCAN_N)),
        fn: (std) => std.filter(isDiv7).map(triple).take(10).reduce(add, 0),
      }),
      defineCase({
        name: 'StdLazyPipeline: iterator().reset() + take(10)',
        allocIterations: 5_000,
        setup: () => new StdArray(createNumbers(SCAN_N)).filter(isDiv7).map(triple).take(10).iterator(),
        fn(iter) {
          iter.reset();
          let acc = 0;
          let step = iter.next();
          while (!step.done) {
            acc = (acc + step.value) & 0x3fffffff;
            step = iter.next();
          }
          return acc;
        },
      }),
    ],
  });

  await runSuite({
    name: `StdLazyPipeline — O(1) Random-Access Slice [80k..80.1k) (N = ${SLICE_N})`,
    cases: [
      defineCase({
        name: 'ES2025 Iterator: .drop(80000).take(100).map()',
        baseline: true,
        allocIterations: 500,
        setup: () => createNumbers(SLICE_N),
        fn: (arr) => arr.values().drop(80_000).take(100).map(triple).reduce(add, 0),
      }),
      defineCase({
        name: 'Array: .slice(80000, 80100).map()',
        allocIterations: 200,
        setup: () => createNumbers(SLICE_N),
        fn: (arr) => arr.slice(80_000, 80_100).map(triple).reduce(add, 0),
      }),
      defineCase({
        name: 'StdLazyPipeline: std.slice().map().reduce()',
        allocIterations: 2_000,
        setup: () => new StdArray(createNumbers(SLICE_N)).slice(80_000, 80_100).map(triple),
        fn: (pipe) => pipe.reduce(add, 0),
      }),
      defineCase({
        name: 'StdLazyPipeline: slice().map().iterator().reset()',
        allocIterations: 5_000,
        setup: () =>
          new StdArray(createNumbers(SLICE_N)).slice(80_000, 80_100).map(triple).iterator(),
        fn(iter) {
          iter.reset();
          let acc = 0;
          let step = iter.next();
          while (!step.done) {
            acc = (acc + step.value) & 0x3fffffff;
            step = iter.next();
          }
          return acc;
        },
      }),
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runPipelineBenchmarks();
}