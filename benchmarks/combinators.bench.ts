import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chunk, distinct, innerJoin, slidingWindow, zip } from 'jsus-store/combinators';
import { defineCase, runSuite } from './_shared/runner.js';

const WIN_N = 2_000;
const WIN_SIZE = 32;

const CHUNK_N = 10_000;
const CHUNK_SIZE = 64;

const ZIP_N = 10_000;
const DISTINCT_N = 20_000;
const JOIN_N = 2_000;
const TAKE_LIMIT = 10;

interface JoinRow {
  readonly id: number;
  readonly val: number;
}

function createNumbers(count: number, mod = 0x10000): number[] {
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = ((i * 31) & 0xffff) % mod;
  }
  return out;
}

function createJoinRows(count: number, keySpace: number): JoinRow[] {
  const out = new Array<JoinRow>(count);
  for (let i = 0; i < count; i++) {
    out[i] = { id: (i * 17) % keySpace, val: i + 1 };
  }
  return out;
}

const getRowId = (row: JoinRow): number => row.id;
const sumJoinRows = (left: JoinRow, right: JoinRow): number => left.val + right.val;
const sumZipPair = (acc: number, pair: readonly [number, number]): number =>
  (acc + pair[0] + pair[1]) & 0x3fffffff;

export async function runCombinatorsBenchmarks(): Promise<void> {
  await runSuite({
    name: `Combinators — slidingWindow(size=${WIN_SIZE}) vs Array.slice (N = ${WIN_N})`,
    cases: [
      defineCase({
        name: 'Array: loop arr.slice(i, i + 32)',
        baseline: true,
        allocIterations: 1,
        setup: () => createNumbers(WIN_N),
        fn(arr) {
          let sum = 0;
          const end = arr.length - WIN_SIZE;
          for (let i = 0; i <= end; i++) {
            const win = arr.slice(i, i + WIN_SIZE);
            sum = (sum + win[0] + win[WIN_SIZE - 1]) & 0x3fffffff;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'slidingWindow: fresh pipeline',
        allocIterations: 200,
        setup: () => createNumbers(WIN_N),
        fn(arr) {
          const iter = slidingWindow(arr, WIN_SIZE).iterator();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const win = step.value;
            sum = (sum + (win.front ?? 0) + (win.back ?? 0)) & 0x3fffffff;
            step = iter.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'slidingWindow: iterator().reset()',
        allocIterations: 500,
        setup: () => slidingWindow(createNumbers(WIN_N), WIN_SIZE).iterator(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const win = step.value;
            sum = (sum + (win.front ?? 0) + (win.back ?? 0)) & 0x3fffffff;
            step = iter.next();
          }
          return sum;
        },
      }),
    ],
  });

  await runSuite({
    name: `Combinators — chunk(size=${CHUNK_SIZE}) vs Array.slice (N = ${CHUNK_N})`,
    cases: [
      defineCase({
        name: 'Array: loop arr.slice(i, i + 64)',
        baseline: true,
        allocIterations: 5,
        setup: () => createNumbers(CHUNK_N),
        fn(arr) {
          let sum = 0;
          for (let i = 0; i < arr.length; i += CHUNK_SIZE) {
            const batch = arr.slice(i, i + CHUNK_SIZE);
            sum = (sum + batch[0] + batch[batch.length - 1]) & 0x3fffffff;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'chunk: fresh pipeline',
        allocIterations: 200,
        setup: () => createNumbers(CHUNK_N),
        fn(arr) {
          const iter = chunk(arr, CHUNK_SIZE).iterator();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const batch = step.value;
            sum = (sum + (batch.front ?? 0) + (batch.back ?? 0)) & 0x3fffffff;
            step = iter.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'chunk: iterator().reset()',
        allocIterations: 500,
        setup: () => chunk(createNumbers(CHUNK_N), CHUNK_SIZE).iterator(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const batch = step.value;
            sum = (sum + (batch.front ?? 0) + (batch.back ?? 0)) & 0x3fffffff;
            step = iter.next();
          }
          return sum;
        },
      }),
    ],
  });

  await runSuite({
    name: `Combinators — zip(a, b) vs Array.map tuples (N = ${ZIP_N})`,
    cases: [
      defineCase({
        name: 'Array: a.map((v, i) => [v, b[i]]).reduce()',
        baseline: true,
        allocIterations: 1,
        setup: () => ({ a: createNumbers(ZIP_N), b: createNumbers(ZIP_N) }),
        fn(s) {
          const { a, b } = s;
          return a.map((v, i): readonly [number, number] => [v, b[i]]).reduce(sumZipPair, 0);
        },
      }),
      defineCase({
        name: 'zip: fresh pipeline',
        allocIterations: 500,
        setup: () => ({ a: createNumbers(ZIP_N), b: createNumbers(ZIP_N) }),
        fn(s) {
          const iter = zip(s.a, s.b).iterator();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const pair = step.value;
            sum = (sum + pair[0] + pair[1]) & 0x3fffffff;
            step = iter.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'zip: iterator().reset()',
        allocIterations: 2_000,
        setup: () => zip(createNumbers(ZIP_N), createNumbers(ZIP_N)).iterator(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const pair = step.value;
            sum = (sum + pair[0] + pair[1]) & 0x3fffffff;
            step = iter.next();
          }
          return sum;
        },
      }),
    ],
  });

  await runSuite({
    name: `Combinators — distinct().take(${TAKE_LIMIT}) vs Set (N = ${DISTINCT_N}, 100 unique)`,
    cases: [
      defineCase({
        name: 'Array: [...new Set(arr)].slice(0, 10)',
        baseline: true,
        allocIterations: 15,
        setup: () => createNumbers(DISTINCT_N, 100),
        fn(arr) {
          const top = [...new Set(arr)].slice(0, TAKE_LIMIT);
          let sum = 0;
          for (let i = 0; i < top.length; i++) {
            sum += top[i];
          }
          return sum;
        },
      }),
      defineCase({
        name: 'distinct().take(10): fresh pipeline',
        allocIterations: 500,
        setup: () => createNumbers(DISTINCT_N, 100),
        fn(arr) {
          const iter = distinct(arr).take(TAKE_LIMIT).iterator();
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
        name: 'distinct().take(10): iterator().reset()',
        allocIterations: 2_000,
        setup: () => distinct(createNumbers(DISTINCT_N, 100)).take(TAKE_LIMIT).iterator(),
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
    ],
  });

  await runSuite({
    name: `Combinators — innerJoin().take(${TAKE_LIMIT}) (${JOIN_N} x ${JOIN_N})`,
    cases: [
      defineCase({
        name: 'Array: flatMap + filter + slice(0, 10) [O(L*R)]',
        baseline: true,
        allocIterations: 1,
        setup: () => ({ left: createJoinRows(JOIN_N, 200), right: createJoinRows(JOIN_N, 200) }),
        fn(s) {
          const { left, right } = s;
          const res = left
            .flatMap((l) => right.filter((r) => r.id === l.id).map((r) => l.val + r.val))
            .slice(0, TAKE_LIMIT);
          let sum = 0;
          for (let i = 0; i < res.length; i++) {
            sum += res[i];
          }
          return sum;
        },
      }),
      defineCase({
        name: 'Array: manual Map<id, Row[]> + break at 10',
        allocIterations: 2,
        setup: () => ({ left: createJoinRows(JOIN_N, 200), right: createJoinRows(JOIN_N, 200) }),
        fn(s) {
          const index = new Map<number, JoinRow[]>();
          for (let i = 0; i < s.right.length; i++) {
            const r = s.right[i];
            let bucket = index.get(r.id);
            if (bucket === undefined) {
              bucket = [];
              index.set(r.id, bucket);
            }
            bucket.push(r);
          }
          let sum = 0;
          let count = 0;
          for (let i = 0; i < s.left.length && count < TAKE_LIMIT; i++) {
            const l = s.left[i];
            const bucket = index.get(l.id);
            if (bucket !== undefined) {
              for (let j = 0; j < bucket.length && count < TAKE_LIMIT; j++) {
                sum += l.val + bucket[j].val;
                count++;
              }
            }
          }
          return sum;
        },
      }),
      defineCase({
        name: 'innerJoin().take(10): fresh pipeline',
        allocIterations: 2,
        setup: () => ({ left: createJoinRows(JOIN_N, 200), right: createJoinRows(JOIN_N, 200) }),
        fn(s) {
          const iter = innerJoin(s.left, s.right, getRowId, getRowId, sumJoinRows)
            .take(TAKE_LIMIT)
            .iterator();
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
        name: 'innerJoin().take(10): iterator().reset()',
        allocIterations: 2_000,
        setup: () =>
          innerJoin(
            createJoinRows(JOIN_N, 200),
            createJoinRows(JOIN_N, 200),
            getRowId,
            getRowId,
            sumJoinRows
          )
            .take(TAKE_LIMIT)
            .iterator(),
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
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runCombinatorsBenchmarks();
}