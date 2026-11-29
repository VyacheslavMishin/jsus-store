// benchmarks/quad-heap.bench.ts
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BinaryHeap } from 'jsus-store/binary-heap';
import { QuadHeap } from 'jsus-store/quad-heap';
import { defineCase, runSuite } from './_shared/runner.js';

const BUILD_N = 50_000;
const PUSH_N = 50_000;
const DES_N = 5_000;
const DES_OPS = 20_000;
const TOPK_STREAM = 100_000;
const TOPK_K = 100;
const DRAIN_N = 50_000;

interface Task {
  id: number;
  priority: number;
}

function createRandomNumbers(count: number, seedInit = 0x9e3779b9): number[] {
  const out = new Array<number>(count);
  let state = seedInit;
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + 0xc2b2ae35) >>> 0;
    out[i] = state & 0x3fffffff;
  }
  return out;
}

function createSmallDeltas(count: number, maxDelta = 100, seedInit = 0x27d4eb2f): number[] {
  const out = new Array<number>(count);
  let state = seedInit;
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + 0xc2b2ae35) >>> 0;
    out[i] = (state % maxDelta) + 1;
  }
  return out;
}

function createTasks(count: number, seedInit = 0x13579bdf): Task[] {
  const out = new Array<Task>(count);
  let state = seedInit;
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + 0xc2b2ae35) >>> 0;
    out[i] = { id: i, priority: state % 500 };
  }
  return out;
}

function ascNumbers(a: number, b: number): number {
  return a - b;
}

function ascTasks(a: Task, b: Task): number {
  return a.priority - b.priority;
}

function descTasks(a: Task, b: Task): number {
  return b.priority - a.priority;
}

function insertSortedDescTask(arr: Task[], task: Task): void {
  const p = task.priority;
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].priority > p) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  arr.splice(lo, 0, task);
}

export async function runQuadHeapBenchmarks(): Promise<void> {
  await runSuite({
    name: `QuadHeap vs BinaryHeap vs Array.sort — Heapify Build (N=${BUILD_N})`,
    cases: [
      defineCase({
        name: 'Array.slice().sort(asc)',
        baseline: true,
        allocIterations: 20,
        setup: () => createRandomNumbers(BUILD_N),
        fn(arr) {
          const sorted = arr.slice().sort(ascNumbers);
          return sorted[0];
        },
      }),
      defineCase({
        name: 'BinaryHeap.from(arr) (O(N) 2-ary)',
        allocIterations: 100,
        setup: () => createRandomNumbers(BUILD_N),
        fn(arr) {
          return BinaryHeap.from(arr, ascNumbers).unsafePeek();
        },
      }),
      defineCase({
        name: 'QuadHeap.from(arr) (O(N) 4-ary)',
        allocIterations: 100,
        setup: () => createRandomNumbers(BUILD_N),
        fn(arr) {
          return QuadHeap.from(arr, ascNumbers).unsafePeek();
        },
      }),
      defineCase({
        name: 'BinaryHeap: clear() + extend(arr) (reused, 0 B/op)',
        allocIterations: 200,
        setup: () => ({
          arr: createRandomNumbers(BUILD_N),
          heap: new BinaryHeap<number>(ascNumbers, BUILD_N),
        }),
        fn(s) {
          s.heap.clear().extend(s.arr);
          return s.heap.unsafePeek();
        },
      }),
      defineCase({
        name: 'QuadHeap: clear() + extend(arr) (reused, 0 B/op)',
        allocIterations: 200,
        setup: () => ({
          arr: createRandomNumbers(BUILD_N),
          heap: new QuadHeap<number>(ascNumbers, BUILD_N),
        }),
        fn(s) {
          s.heap.clear().extend(s.arr);
          return s.heap.unsafePeek();
        },
      }),
    ],
  });

  await runSuite({
    name: `QuadHeap vs BinaryHeap vs Array.sort — Push-Heavy Ingestion (${PUSH_N} pushes, preallocated)`,
    cases: [
      defineCase({
        name: 'Array: push-all + sort(asc)',
        baseline: true,
        allocIterations: 20,
        setup: () => ({
          arr: createRandomNumbers(PUSH_N),
          work: new Array<number>(PUSH_N),
        }),
        fn(s) {
          const { arr, work } = s;
          work.length = 0;
          for (let i = 0; i < arr.length; i++) {
            work.push(arr[i]);
          }
          work.sort(ascNumbers);
          return work[0];
        },
      }),
      defineCase({
        name: 'BinaryHeap: clear() + loop push() (log2 N siftUp)',
        allocIterations: 100,
        setup: () => ({
          arr: createRandomNumbers(PUSH_N),
          heap: new BinaryHeap<number>(ascNumbers, PUSH_N),
        }),
        fn(s) {
          const { arr, heap } = s;
          heap.clear();
          for (let i = 0; i < arr.length; i++) {
            heap.push(arr[i]);
          }
          return heap.unsafePeek();
        },
      }),
      defineCase({
        name: 'QuadHeap: clear() + loop push() (log4 N siftUp)',
        allocIterations: 100,
        setup: () => ({
          arr: createRandomNumbers(PUSH_N),
          heap: new QuadHeap<number>(ascNumbers, PUSH_N),
        }),
        fn(s) {
          const { arr, heap } = s;
          heap.clear();
          for (let i = 0; i < arr.length; i++) {
            heap.push(arr[i]);
          }
          return heap.unsafePeek();
        },
      }),
    ],
  });

  await runSuite({
    name: `QuadHeap vs BinaryHeap vs Sorted Array — DES Object Churn (${DES_OPS} ops, N=${DES_N} Task objects)`,
    cases: [
      defineCase({
        name: 'Sorted Task[] (desc pop + binarySearch + splice)',
        baseline: true,
        allocIterations: 20,
        setup: () => ({
          arr: createTasks(DES_N).sort(descTasks),
          deltas: createSmallDeltas(DES_OPS),
        }),
        fn(s) {
          const { arr, deltas } = s;
          let acc = 0;
          for (let i = 0; i < deltas.length; i++) {
            const task = arr.pop() as Task;
            task.priority += deltas[i];
            insertSortedDescTask(arr, task);
            acc = (acc + task.id) & 0x3fffffff;
          }
          return acc;
        },
      }),
      defineCase({
        name: 'BinaryHeap: unsafePop() + push() (Task)',
        allocIterations: 100,
        setup: () => ({
          heap: BinaryHeap.from(createTasks(DES_N), ascTasks),
          deltas: createSmallDeltas(DES_OPS),
        }),
        fn(s) {
          const { heap, deltas } = s;
          let acc = 0;
          for (let i = 0; i < deltas.length; i++) {
            const task = heap.unsafePop();
            task.priority += deltas[i];
            heap.push(task);
            acc = (acc + task.id) & 0x3fffffff;
          }
          return acc;
        },
      }),
      defineCase({
        name: 'QuadHeap: unsafePop() + push() (Task)',
        allocIterations: 100,
        setup: () => ({
          heap: QuadHeap.from(createTasks(DES_N), ascTasks),
          deltas: createSmallDeltas(DES_OPS),
        }),
        fn(s) {
          const { heap, deltas } = s;
          let acc = 0;
          for (let i = 0; i < deltas.length; i++) {
            const task = heap.unsafePop();
            task.priority += deltas[i];
            heap.push(task);
            acc = (acc + task.id) & 0x3fffffff;
          }
          return acc;
        },
      }),
      defineCase({
        name: 'BinaryHeap: unsafeReplace() (Task, single-pass)',
        allocIterations: 150,
        setup: () => ({
          heap: BinaryHeap.from(createTasks(DES_N), ascTasks),
          deltas: createSmallDeltas(DES_OPS),
          spare: { id: DES_N, priority: 0 } as Task,
        }),
        fn(s) {
          const { heap, deltas } = s;
          let spare = s.spare;
          let acc = 0;
          for (let i = 0; i < deltas.length; i++) {
            spare.priority = heap.unsafePeek().priority + deltas[i];
            spare = heap.unsafeReplace(spare);
            acc = (acc + spare.id) & 0x3fffffff;
          }
          s.spare = spare;
          return acc;
        },
      }),
      defineCase({
        name: 'QuadHeap: unsafeReplace() (Task, single-pass)',
        allocIterations: 150,
        setup: () => ({
          heap: QuadHeap.from(createTasks(DES_N), ascTasks),
          deltas: createSmallDeltas(DES_OPS),
          spare: { id: DES_N, priority: 0 } as Task,
        }),
        fn(s) {
          const { heap, deltas } = s;
          let spare = s.spare;
          let acc = 0;
          for (let i = 0; i < deltas.length; i++) {
            spare.priority = heap.unsafePeek().priority + deltas[i];
            spare = heap.unsafeReplace(spare);
            acc = (acc + spare.id) & 0x3fffffff;
          }
          s.spare = spare;
          return acc;
        },
      }),
    ],
  });

  await runSuite({
    name: `QuadHeap vs BinaryHeap vs Array.sort — Streaming Top-${TOPK_K} Smallest (N=${TOPK_STREAM})`,
    cases: [
      defineCase({
        name: `Array.slice().sort(asc).slice(0, ${TOPK_K})`,
        baseline: true,
        allocIterations: 20,
        setup: () => createRandomNumbers(TOPK_STREAM),
        fn(stream) {
          const top = stream.slice().sort(ascNumbers).slice(0, TOPK_K);
          return top[TOPK_K - 1];
        },
      }),
      defineCase({
        name: 'BinaryHeap.max: pushPop() (0-alloc)',
        allocIterations: 200,
        setup: () => ({
          stream: createRandomNumbers(TOPK_STREAM),
          heap: BinaryHeap.max<number>(ascNumbers, TOPK_K),
        }),
        fn(s) {
          const { stream, heap } = s;
          heap.clear();
          for (let i = 0; i < TOPK_K; i++) {
            heap.push(stream[i]);
          }
          for (let i = TOPK_K; i < stream.length; i++) {
            heap.pushPop(stream[i]);
          }
          return heap.unsafePeek();
        },
      }),
      defineCase({
        name: 'QuadHeap.max: pushPop() (0-alloc)',
        allocIterations: 200,
        setup: () => ({
          stream: createRandomNumbers(TOPK_STREAM),
          heap: QuadHeap.max<number>(ascNumbers, TOPK_K),
        }),
        fn(s) {
          const { stream, heap } = s;
          heap.clear();
          for (let i = 0; i < TOPK_K; i++) {
            heap.push(stream[i]);
          }
          for (let i = TOPK_K; i < stream.length; i++) {
            heap.pushPop(stream[i]);
          }
          return heap.unsafePeek();
        },
      }),
    ],
  });

  await runSuite({
    name: `QuadHeap vs BinaryHeap vs Array.sort — Full Sorted Drain (N=${DRAIN_N})`,
    cases: [
      defineCase({
        name: 'Array.slice().sort(asc)',
        baseline: true,
        allocIterations: 20,
        setup: () => createRandomNumbers(DRAIN_N),
        fn(arr) {
          const sorted = arr.slice().sort(ascNumbers);
          return sorted[0] + sorted[DRAIN_N - 1];
        },
      }),
      defineCase({
        name: 'BinaryHeap: copyFrom() + drainIterator().reset() (0 B/op)',
        allocIterations: 50,
        setup: () => {
          const template = BinaryHeap.from(createRandomNumbers(DRAIN_N), ascNumbers);
          const work = new BinaryHeap<number>(ascNumbers, DRAIN_N);
          const it = work.drainIterator();
          return { template, work, it };
        },
        fn(s) {
          s.work.copyFrom(s.template);
          s.it.reset();
          let sum = 0;
          let step = s.it.next();
          while (!step.done) {
            sum = (sum + step.value) & 0x3fffffff;
            step = s.it.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'QuadHeap: copyFrom() + drainIterator().reset() (0 B/op)',
        allocIterations: 50,
        setup: () => {
          const template = QuadHeap.from(createRandomNumbers(DRAIN_N), ascNumbers);
          const work = new QuadHeap<number>(ascNumbers, DRAIN_N);
          const it = work.drainIterator();
          return { template, work, it };
        },
        fn(s) {
          s.work.copyFrom(s.template);
          s.it.reset();
          let sum = 0;
          let step = s.it.next();
          while (!step.done) {
            sum = (sum + step.value) & 0x3fffffff;
            step = s.it.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'QuadHeap: copyFrom() + drain()',
        allocIterations: 50,
        setup: () => {
          const template = QuadHeap.from(createRandomNumbers(DRAIN_N), ascNumbers);
          const work = new QuadHeap<number>(ascNumbers, DRAIN_N);
          return { template, work };
        },
        fn(s) {
          s.work.copyFrom(s.template);
          const out = s.work.drain();
          return out[0] + out[DRAIN_N - 1];
        },
      }),
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runQuadHeapBenchmarks();
}