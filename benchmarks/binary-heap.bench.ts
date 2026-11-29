// benchmarks/binary-heap.bench.ts
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BinaryHeap } from 'jsus-store/binary-heap';
import { defineCase, runSuite } from './_shared/runner.js';

const BUILD_N = 20_000;
const CHURN_N = 2_000;
const CHURN_OPS = 10_000;
const TOPK_STREAM = 100_000;
const TOPK_K = 100;
const DRAIN_N = 20_000;
const TRAVERSE_N = 50_000;

function createRandomNumbers(count: number, seedInit = 0x9e3779b9): number[] {
  const out = new Array<number>(count);
  let state = seedInit;
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + 0xc2b2ae35) >>> 0;
    out[i] = state & 0x3fffffff;
  }
  return out;
}

function ascNumbers(a: number, b: number): number {
  return a - b;
}

function descNumbers(a: number, b: number): number {
  return b - a;
}

/**
 * Naive classic swap-based binary min-heap (no hole sift, no Floyd bounce)
 * as an algorithmic baseline.
 */
class NaiveSwapMinHeap {
  readonly data: number[] = [];

  push(val: number): void {
    const d = this.data;
    d.push(val);
    let i = d.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (d[i] >= d[p]) break;
      const tmp = d[i];
      d[i] = d[p];
      d[p] = tmp;
      i = p;
    }
  }

  pop(): number {
    const d = this.data;
    const top = d[0];
    const last = d.pop() as number;
    const n = d.length;
    if (n > 0) {
      d[0] = last;
      let i = 0;
      const half = n >> 1;
      while (i < half) {
        let child = (i << 1) + 1;
        const right = child + 1;
        if (right < n && d[right] < d[child]) {
          child = right;
        }
        if (d[i] <= d[child]) break;
        const tmp = d[i];
        d[i] = d[child];
        d[child] = tmp;
        i = child;
      }
    }
    return top;
  }
}

function insertSortedDesc(arr: number[], val: number): void {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] > val) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  arr.splice(lo, 0, val);
}

export async function runBinaryHeapBenchmarks(): Promise<void> {
  await runSuite({
    name: `BinaryHeap vs Array.sort vs push-loop — Heapify Build (N=${BUILD_N})`,
    cases: [
      defineCase({
        name: 'Array.slice().sort(asc)',
        baseline: true,
        allocIterations: 50,
        setup: () => createRandomNumbers(BUILD_N),
        fn(arr) {
          const sorted = arr.slice().sort(ascNumbers);
          return sorted[0];
        },
      }),
      defineCase({
        name: 'BinaryHeap: fresh loop push() (O(N log N))',
        allocIterations: 100,
        setup: () => createRandomNumbers(BUILD_N),
        fn(arr) {
          const heap = new BinaryHeap<number>(ascNumbers);
          for (let i = 0; i < arr.length; i++) {
            heap.push(arr[i]);
          }
          return heap.unsafePeek();
        },
      }),
      defineCase({
        name: 'BinaryHeap.from(arr) (O(N) Floyd heapify)',
        allocIterations: 200,
        setup: () => createRandomNumbers(BUILD_N),
        fn(arr) {
          const heap = BinaryHeap.from(arr, ascNumbers);
          return heap.unsafePeek();
        },
      }),
      defineCase({
        name: 'BinaryHeap: clear() + extend(arr) (reused, 0 B/op)',
        allocIterations: 300,
        setup: () => ({
          arr: createRandomNumbers(BUILD_N),
          heap: new BinaryHeap<number>(ascNumbers, BUILD_N),
        }),
        fn(s) {
          s.heap.clear().extend(s.arr);
          return s.heap.unsafePeek();
        },
      }),
    ],
  });

  await runSuite({
    name: `BinaryHeap vs Sorted Array vs NaiveSwapHeap — Steady-State Churn (${CHURN_OPS} ops, N=${CHURN_N})`,
    cases: [
      defineCase({
        name: 'Sorted number[] (desc pop + binarySearch + splice)',
        baseline: true,
        allocIterations: 50,
        setup: () => {
          const init = createRandomNumbers(CHURN_N, 0x11111111).sort(descNumbers);
          const incoming = createRandomNumbers(CHURN_OPS, 0x22222222);
          return { arr: init, incoming };
        },
        fn(s) {
          const { arr, incoming } = s;
          let acc = 0;
          for (let i = 0; i < incoming.length; i++) {
            acc = (acc + (arr.pop() as number)) & 0x3fffffff;
            insertSortedDesc(arr, incoming[i]);
          }
          return acc;
        },
      }),
      defineCase({
        name: 'NaiveSwapMinHeap: pop() + push()',
        allocIterations: 200,
        setup: () => {
          const init = createRandomNumbers(CHURN_N, 0x11111111);
          const incoming = createRandomNumbers(CHURN_OPS, 0x22222222);
          const heap = new NaiveSwapMinHeap();
          for (let i = 0; i < init.length; i++) {
            heap.push(init[i]);
          }
          return { heap, incoming };
        },
        fn(s) {
          const { heap, incoming } = s;
          let acc = 0;
          for (let i = 0; i < incoming.length; i++) {
            acc = (acc + heap.pop()) & 0x3fffffff;
            heap.push(incoming[i]);
          }
          return acc;
        },
      }),
      defineCase({
        name: 'BinaryHeap: pop() + push()',
        allocIterations: 200,
        setup: () => ({
          heap: BinaryHeap.from(createRandomNumbers(CHURN_N, 0x11111111), ascNumbers),
          incoming: createRandomNumbers(CHURN_OPS, 0x22222222),
        }),
        fn(s) {
          const { heap, incoming } = s;
          let acc = 0;
          for (let i = 0; i < incoming.length; i++) {
            acc = (acc + (heap.pop() as number)) & 0x3fffffff;
            heap.push(incoming[i]);
          }
          return acc;
        },
      }),
      defineCase({
        name: 'BinaryHeap: unsafePop() + push()',
        allocIterations: 200,
        setup: () => ({
          heap: BinaryHeap.from(createRandomNumbers(CHURN_N, 0x11111111), ascNumbers),
          incoming: createRandomNumbers(CHURN_OPS, 0x22222222),
        }),
        fn(s) {
          const { heap, incoming } = s;
          let acc = 0;
          for (let i = 0; i < incoming.length; i++) {
            acc = (acc + heap.unsafePop()) & 0x3fffffff;
            heap.push(incoming[i]);
          }
          return acc;
        },
      }),
      defineCase({
        name: 'BinaryHeap: unsafeReplace(val) (single-pass)',
        allocIterations: 300,
        setup: () => ({
          heap: BinaryHeap.from(createRandomNumbers(CHURN_N, 0x11111111), ascNumbers),
          incoming: createRandomNumbers(CHURN_OPS, 0x22222222),
        }),
        fn(s) {
          const { heap, incoming } = s;
          let acc = 0;
          for (let i = 0; i < incoming.length; i++) {
            acc = (acc + heap.unsafeReplace(incoming[i])) & 0x3fffffff;
          }
          return acc;
        },
      }),
    ],
  });

  await runSuite({
    name: `BinaryHeap vs Array.sort — Streaming Top-${TOPK_K} Smallest (N=${TOPK_STREAM})`,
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
        name: 'BinaryHeap.max: unsafePeek() + unsafeReplace()',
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
            const val = stream[i];
            if (val < heap.unsafePeek()) {
              heap.unsafeReplace(val);
            }
          }
          return heap.unsafePeek();
        },
      }),
      defineCase({
        name: 'BinaryHeap.max: pushPop() (0-alloc O(1) skip)',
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
    ],
  });

  await runSuite({
    name: `BinaryHeap vs Array.sort — Full Sorted Drain (N=${DRAIN_N})`,
    cases: [
      defineCase({
        name: 'Array.slice().sort(asc)',
        baseline: true,
        allocIterations: 50,
        setup: () => createRandomNumbers(DRAIN_N),
        fn(arr) {
          const sorted = arr.slice().sort(ascNumbers);
          return sorted[0] + sorted[DRAIN_N - 1];
        },
      }),
      defineCase({
        name: 'BinaryHeap: copyFrom() + drain()',
        allocIterations: 100,
        setup: () => {
          const template = BinaryHeap.from(createRandomNumbers(DRAIN_N), ascNumbers);
          const work = new BinaryHeap<number>(ascNumbers, DRAIN_N);
          return { template, work };
        },
        fn(s) {
          s.work.copyFrom(s.template);
          const out = s.work.drain();
          return out[0] + out[DRAIN_N - 1];
        },
      }),
      defineCase({
        name: 'BinaryHeap: copyFrom() + drainIterator().reset() (0-alloc step)',
        allocIterations: 100,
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
    ],
  });

  await runSuite({
    name: `BinaryHeap vs toArray() — Non-Destructive Traversal (N=${TRAVERSE_N})`,
    cases: [
      defineCase({
        name: 'toArray() + for..of (allocates snapshot)',
        baseline: true,
        allocIterations: 300,
        setup: () => BinaryHeap.from(createRandomNumbers(TRAVERSE_N), ascNumbers),
        fn(heap) {
          let sum = 0;
          for (const v of heap.toArray()) {
            sum = (sum + v) & 0x3fffffff;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'BinaryHeap: for..of',
        allocIterations: 500,
        setup: () => BinaryHeap.from(createRandomNumbers(TRAVERSE_N), ascNumbers),
        fn(heap) {
          let sum = 0;
          for (const v of heap) {
            sum = (sum + v) & 0x3fffffff;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'BinaryHeap: iterator() + reset() (0-alloc)',
        allocIterations: 1_000,
        setup: () => BinaryHeap.from(createRandomNumbers(TRAVERSE_N), ascNumbers).iterator(),
        fn(it) {
          it.reset();
          let sum = 0;
          let step = it.next();
          while (!step.done) {
            sum = (sum + step.value) & 0x3fffffff;
            step = it.next();
          }
          return sum;
        },
      }),
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runBinaryHeapBenchmarks();
}