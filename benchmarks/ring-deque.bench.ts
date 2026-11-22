import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StdRingDeque } from 'jsus-store/ring-queue';
import { defineCase, runSuite } from './_shared/runner.js';

const QUEUE_N = 5_000;
const WINDOW_SIZE = 4_096;
const WINDOW_EVENTS = 10_000;
const WRAP_N = 10_000;

function createWrappedDeque(count: number): StdRingDeque<number> {
  const deque = new StdRingDeque<number>({ initialCapacity: 16_384 });
  for (let i = 0; i < 12_000; i++) {
    deque.pushBack(i);
  }
  for (let i = 0; i < 12_000; i++) {
    deque.popFront();
  }
  for (let i = 0; i < count; i++) {
    deque.pushBack((i * 31) & 0xffff);
  }
  return deque;
}

export async function runRingDequeBenchmarks(): Promise<void> {
  await runSuite({
    name: `StdRingDeque vs Array — FIFO Queue Drain (${QUEUE_N} push + ${QUEUE_N} popFront/shift)`,
    cases: [
      defineCase({
        name: 'Array: push() / shift()',
        baseline: true,
        allocIterations: 20,
        setup: () => [] as number[],
        fn(arr) {
          for (let i = 0; i < QUEUE_N; i++) {
            arr.push(i);
          }
          let sum = 0;
          for (let i = 0; i < QUEUE_N; i++) {
            const v = arr.shift();
            if (v !== undefined) sum += v;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdRingDeque: pushBack() / popFront() (dynamic)',
        allocIterations: 200,
        setup: () => new StdRingDeque<number>(),
        fn(deque) {
          for (let i = 0; i < QUEUE_N; i++) {
            deque.pushBack(i);
          }
          let sum = 0;
          for (let i = 0; i < QUEUE_N; i++) {
            const v = deque.popFront();
            if (v !== undefined) sum += v;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdRingDeque: pushBack() / popFront() (pre-sized)',
        allocIterations: 200,
        setup: () => new StdRingDeque<number>({ initialCapacity: 8_192 }),
        fn(deque) {
          for (let i = 0; i < QUEUE_N; i++) {
            deque.pushBack(i);
          }
          let sum = 0;
          for (let i = 0; i < QUEUE_N; i++) {
            const v = deque.popFront();
            if (v !== undefined) sum += v;
          }
          return sum;
        },
      }),
    ],
  });

  await runSuite({
    name: `StdRingDeque vs Array — Sliding Window (window = ${WINDOW_SIZE}, ${WINDOW_EVENTS} events)`,
    cases: [
      defineCase({
        name: 'Array: push() + shift()',
        baseline: true,
        allocIterations: 15,
        setup: () => {
          const arr: number[] = [];
          for (let i = 0; i < WINDOW_SIZE; i++) {
            arr.push(i);
          }
          return arr;
        },
        fn(arr) {
          let sum = 0;
          for (let i = 0; i < WINDOW_EVENTS; i++) {
            if (arr.length === WINDOW_SIZE) {
              const evicted = arr.shift();
              if (evicted !== undefined) sum += evicted;
            }
            arr.push(i);
          }
          return sum + (arr[0] ?? 0);
        },
      }),
      defineCase({
        name: 'StdRingDeque: pushBackOverwrite()',
        allocIterations: 2_000,
        setup: () => {
          const deque = new StdRingDeque<number>({
            initialCapacity: WINDOW_SIZE,
            maxCapacity: WINDOW_SIZE,
          });
          for (let i = 0; i < WINDOW_SIZE; i++) {
            deque.pushBackOverwrite(i);
          }
          return deque;
        },
        fn(deque) {
          for (let i = 0; i < WINDOW_EVENTS; i++) {
            deque.pushBackOverwrite(i);
          }
          return (deque.front ?? 0) + (deque.back ?? 0);
        },
      }),
    ],
  });

  await runSuite({
    name: `StdRingDeque vs Array — Deque Front Ops (${QUEUE_N} unshift/pushFront + ${QUEUE_N} shift/popFront)`,
    cases: [
      defineCase({
        name: 'Array: unshift() / shift()',
        baseline: true,
        allocIterations: 20,
        setup: () => [] as number[],
        fn(arr) {
          for (let i = 0; i < QUEUE_N; i++) {
            arr.unshift(i);
          }
          let sum = 0;
          for (let i = 0; i < QUEUE_N; i++) {
            const v = arr.shift();
            if (v !== undefined) sum += v;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdRingDeque: pushFront() / popFront()',
        allocIterations: 200,
        setup: () => new StdRingDeque<number>({ initialCapacity: 8_192 }),
        fn(deque) {
          for (let i = 0; i < QUEUE_N; i++) {
            deque.pushFront(i);
          }
          let sum = 0;
          for (let i = 0; i < QUEUE_N; i++) {
            const v = deque.popFront();
            if (v !== undefined) sum += v;
          }
          return sum;
        },
      }),
    ],
  });

  await runSuite({
    name: `StdRingDeque — Wrapped Ring Traversal (N = ${WRAP_N}, _head !== 0)`,
    cases: [
      defineCase({
        name: 'StdRingDeque: toArray() + index for',
        baseline: true,
        allocIterations: 15,
        setup: () => createWrappedDeque(WRAP_N),
        fn(deque) {
          const arr = deque.toArray();
          let sum = 0;
          for (let i = 0; i < arr.length; i++) {
            sum += arr[i];
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdRingDeque: for..of',
        allocIterations: 2_000,
        setup: () => createWrappedDeque(WRAP_N),
        fn(deque) {
          let sum = 0;
          for (const v of deque) {
            sum += v;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdRingDeque: randomAccess() + reset()',
        setup: () => createWrappedDeque(WRAP_N).randomAccess(),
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
        name: 'StdRingDeque: at(i) index loop',
        setup: () => createWrappedDeque(WRAP_N),
        fn(deque) {
          let sum = 0;
          const len = deque.length;
          for (let i = 0; i < len; i++) {
            const v = deque.at(i);
            if (v !== undefined) sum += v;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'StdRingDeque: unsafeAt(i) index loop',
        setup: () => createWrappedDeque(WRAP_N),
        fn(deque) {
          let sum = 0;
          const len = deque.length;
          for (let i = 0; i < len; i++) {
            sum += deque.unsafeAt(i);
          }
          return sum;
        },
      }),
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runRingDequeBenchmarks();
}