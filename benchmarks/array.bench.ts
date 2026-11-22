import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StdArray } from 'jsus-store/array';
import { defineCase, runSuite } from './_shared/runner.js';

const N = 10_000;

function createNumbers(count: number): number[] {
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = (i * 31) & 0xffff;
  }
  return out;
}

function createMixedIndices(count: number): number[] {
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = (i & 1) === 0 ? i : -(i + 1);
  }
  return out;
}

function createValidIndices(count: number) {
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = (Math.random() * count) | 0;
  }
  return out;
}

export async function runArrayBenchmarks(): Promise<void> {
  await runSuite({
    name: `StdArray vs Array — Sequential Iteration (N = ${N})`,
    cases: [
      defineCase({
        name: 'Array: index for',
        baseline: true,
        setup: () => createNumbers(N),
        fn(arr) {
          let sum = 0;
          for (let i = 0; i < arr.length; i++) {
            sum += arr[i];
          }
          return sum;
        },
      }),
      defineCase({
        name: 'Array: for..of',
        setup: () => createNumbers(N),
        fn(arr) {
          let sum = 0;
          for (const v of arr) {
            sum += v;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdArray: randomAccess() + reset()',
        setup: () => new StdArray(createNumbers(N)).randomAccess(),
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
        name: 'StdArray: for..of',
        setup: () => new StdArray(createNumbers(N)),
        fn(std) {
          let sum = 0;
          for (const v of std) {
            sum += v;
          }
          return sum;
        },
        allocIterations: 2_000,
      }),
      defineCase({
        name: 'StdArray: unsafeAt index for',
        setup: () => new StdArray(createNumbers(N)),
        fn(std) {
          let sum = 0;
          for (let index = 0; index < std.length; index++) {
            sum += std.unsafeAt(index);
          }
          return sum;
        },
        allocIterations: 2_000,
      }),
    ],
  });

  await runSuite({
    name: `StdArray vs Array — Reverse Traversal (N = ${N})`,
    cases: [
      defineCase({
        name: 'Array: reverse index for',
        baseline: true,
        setup: () => createNumbers(N),
        fn(arr) {
          let sum = 0;
          for (let i = arr.length - 1; i >= 0; i--) {
            sum += arr[i];
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdArray: reverseIter() + reset()',
        setup: () => new StdArray(createNumbers(N)).reverseIter(),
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
        name: 'Array: slice().reverse()',
        allocIterations: 15,
        setup: () => createNumbers(N),
        fn(arr) {
          const rev = arr.slice().reverse();
          let sum = 0;
          for (let i = 0; i < rev.length; i++) {
            sum += rev[i];
          }
          return sum;
        },
      }),
    ],
  });

  await runSuite({
    name: `StdArray vs Array — Random Access at() (${N} reads, +/- indices)`,
    cases: [
      defineCase({
        name: 'Array: arr.at(idx)',
        baseline: true,
        setup: () => ({ arr: createNumbers(N), idx: createMixedIndices(N) }),
        fn(s) {
          let sum = 0;
          const { arr, idx } = s;
          for (let i = 0; i < idx.length; i++) {
            const v = arr.at(idx[i]);
            if (v !== undefined) sum += v;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdArray: std.at(idx)',
        setup: () => ({ std: new StdArray(createNumbers(N)), idx: createMixedIndices(N) }),
        fn(s) {
          let sum = 0;
          const { std, idx } = s;
          for (let i = 0; i < idx.length; i++) {
            const v = std.at(idx[i]);
            if (v !== undefined) sum += v;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'Array: manual arr[idx < 0 ? len + idx : idx]',
        setup: () => ({ arr: createNumbers(N), idx: createMixedIndices(N) }),
        fn(s) {
          let sum = 0;
          const { arr, idx } = s;
          const len = arr.length;
          for (let i = 0; i < idx.length; i++) {
            const k = idx[i];
            sum += arr[k < 0 ? len + k : k];
          }
          return sum;
        },
      }),
      defineCase({
        name: 'Array: arr[idx] (unsafe baseline)',
        baseline: true,
        setup: () => ({ arr: createNumbers(N), idx: createValidIndices(N) }),
        fn(s) {
          let sum = 0;
          const { arr, idx } = s;
          for (let i = 0; i < idx.length; i++) {
            sum += arr[idx[i]];
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdArray: std.unsafeAt(idx)',
        setup: () => ({ std: new StdArray(createNumbers(N)), idx: createValidIndices(N) }),
        fn(s) {
          let sum = 0;
          const { std, idx } = s;
          for (let i = 0; i < idx.length; i++) {
            sum += std.unsafeAt(idx[i]);
          }
          return sum;
        },
      }),

    ],
  });

  await runSuite({
    name: `StdArray vs Array — Push/Pop Churn (${N} push + ${N} pop)`,
    cases: [
      defineCase({
        name: 'Array: push(x) / pop()',
        baseline: true,
        allocIterations: 200,
        setup: () => [] as number[],
        fn(arr) {
          for (let i = 0; i < N; i++) {
            arr.push(i);
          }
          let sum = 0;
          for (let i = 0; i < N; i++) {
            const v = arr.pop();
            if (v !== undefined) sum += v;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdArray: push(x) / pop()',
        allocIterations: 200,
        setup: () => new StdArray<number>(),
        fn(std) {
          for (let i = 0; i < N; i++) {
            std.push(i);
          }
          let sum = 0;
          for (let i = 0; i < N; i++) {
            const v = std.pop();
            if (v !== undefined) sum += v;
          }
          return sum;
        },
      }),
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runArrayBenchmarks();
}