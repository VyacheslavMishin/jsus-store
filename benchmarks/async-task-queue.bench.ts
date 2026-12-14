// benchmarks/async-task-queue.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AsyncTaskQueue } from 'jsus-store/async-task-queue';
import { defineCase, runSuite } from './_shared/runner.js';

const CLEAR_REASON = new Error('bench-clear');

function noop(): void {}

interface NaiveQueueItem {
  readonly fn: () => unknown;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason?: unknown) => void;
}

/**
 * Classic DIY JS concurrency queue backed by native `Array.push` / `Array.unshift` / `Array.shift`.
 * Suffers from O(N) array element shifting on dequeue and high-priority prepend,
 * plus per-task closure/object allocations.
 */
class NaiveArrayShiftQueue {
  private readonly _concurrency: number;
  private readonly _items: NaiveQueueItem[] = [];
  private _active = 0;
  private _paused = false;

  constructor(concurrency: number) {
    this._concurrency = concurrency;
  }

  pause(): void {
    this._paused = true;
  }

  add<T>(fn: () => T, priority: 'normal' | 'high' = 'normal'): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const item: NaiveQueueItem = {
        fn,
        resolve: resolve as (value: unknown) => void,
        reject,
      };
      if (priority === 'high') {
        this._items.unshift(item);
      } else {
        this._items.push(item);
      }
      this._drain();
    });
  }

  clear(reason: unknown): void {
    while (this._items.length > 0) {
      const item = this._items.shift()!;
      item.reject(reason);
    }
  }

  private _drain(): void {
    while (!this._paused && this._active < this._concurrency && this._items.length > 0) {
      const item = this._items.shift()!;
      this._active++;
      Promise.resolve()
        .then(() => item.fn())
        .then(
          (val) => {
            this._active--;
            item.resolve(val);
            this._drain();
          },
          (err: unknown) => {
            this._active--;
            item.reject(err);
            this._drain();
          },
        );
    }
  }
}

interface LinkedNode {
  readonly fn: () => unknown;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason?: unknown) => void;
  next: LinkedNode | undefined;
}

/**
 * Classic npm `p-limit` / `yocto-queue` style singly-linked list queue.
 * Allocates a brand new node object on every enqueue without node pooling.
 */
class NaiveLinkedListQueue {
  private readonly _concurrency: number;
  private _head: LinkedNode | undefined = undefined;
  private _tail: LinkedNode | undefined = undefined;
  private _active = 0;
  private _paused = false;

  constructor(concurrency: number) {
    this._concurrency = concurrency;
  }

  pause(): void {
    this._paused = true;
  }

  add<T>(fn: () => T, priority: 'normal' | 'high' = 'normal'): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const node: LinkedNode = {
        fn,
        resolve: resolve as (value: unknown) => void,
        reject,
        next: undefined,
      };
      if (this._head === undefined) {
        this._head = node;
        this._tail = node;
      } else if (priority === 'high') {
        node.next = this._head;
        this._head = node;
      } else {
        this._tail!.next = node;
        this._tail = node;
      }
      this._drain();
    });
  }

  clear(reason: unknown): void {
    let curr = this._head;
    this._head = undefined;
    this._tail = undefined;
    while (curr !== undefined) {
      const next = curr.next;
      curr.next = undefined;
      curr.reject(reason);
      curr = next;
    }
  }

  private _drain(): void {
    while (!this._paused && this._active < this._concurrency && this._head !== undefined) {
      const node = this._head;
      this._head = node.next;
      if (this._head === undefined) {
        this._tail = undefined;
      }
      node.next = undefined;
      this._active++;
      Promise.resolve()
        .then(() => node.fn())
        .then(
          (val) => {
            this._active--;
            node.resolve(val);
            this._drain();
          },
          (err: unknown) => {
            this._active--;
            node.reject(err);
            this._drain();
          },
        );
    }
  }
}
const syncWork = (): number => 42;
const HIGH_OPTS = { priority: 'high' } as const;
const SINGLE_OP_COUNT = 512;
const BATCH_BURST_SIZE = 512;

export async function runAsyncTaskQueueBenchmarks(): Promise<void> {
  await runSuite({
    name: `AsyncTaskQueue — Single-Task Enqueue + Cancel Cycle (${SINGLE_OP_COUNT} ops)`,
    cases: [
      defineCase({
        name: 'NaiveArrayShiftQueue: add() + clear() [per-task item]',
        baseline: true,
        allocIterations: 100,
        setup: () => {
          const q = new NaiveArrayShiftQueue(1);
          q.pause();
          return q;
        },
        fn(q) {
          for (let i = 0; i < SINGLE_OP_COUNT; i++) {
            q.add(syncWork).catch(noop);
            q.clear(CLEAR_REASON);
          }
          return SINGLE_OP_COUNT;
        },
      }),
      defineCase({
        name: 'NaiveLinkedListQueue (p-limit style): add() + clear() [new node/op]',
        allocIterations: 100,
        setup: () => {
          const q = new NaiveLinkedListQueue(1);
          q.pause();
          return q;
        },
        fn(q) {
          for (let i = 0; i < SINGLE_OP_COUNT; i++) {
            q.add(syncWork).catch(noop);
            q.clear(CLEAR_REASON);
          }
          return SINGLE_OP_COUNT;
        },
      }),
      defineCase({
        name: 'AsyncTaskQueue (jsus-store): add() + clear() [StdRingDeque + freeList]',
        allocIterations: 100,
        setup: () => {
          const q = new AsyncTaskQueue({
            concurrency: 1,
            initialCapacity: 16,
            maxPoolSize: 16,
            autoStart: false,
          });
          return q;
        },
        fn(q) {
          for (let i = 0; i < SINGLE_OP_COUNT; i++) {
            q.add(syncWork).catch(noop);
            q.clear(CLEAR_REASON);
          }
          return SINGLE_OP_COUNT;
        },
      }),
    ],
  });

  await runSuite({
    name: `AsyncTaskQueue — Burst Enqueue + Clear Churn (${BATCH_BURST_SIZE} queued tasks)`,
    cases: [
      defineCase({
        name: 'NaiveArrayShiftQueue: push() + shift() clear [O(N^2)]',
        baseline: true,
        allocIterations: 40,
        setup: () => {
          const q = new NaiveArrayShiftQueue(4);
          q.pause();
          return q;
        },
        fn(q) {
          for (let i = 0; i < BATCH_BURST_SIZE; i++) {
            q.add(syncWork).catch(noop);
          }
          q.clear(CLEAR_REASON);
          return BATCH_BURST_SIZE;
        },
      }),
      defineCase({
        name: 'NaiveLinkedListQueue: list enqueue + clear [new node per task]',
        allocIterations: 40,
        setup: () => {
          const q = new NaiveLinkedListQueue(4);
          q.pause();
          return q;
        },
        fn(q) {
          for (let i = 0; i < BATCH_BURST_SIZE; i++) {
            q.add(syncWork).catch(noop);
          }
          q.clear(CLEAR_REASON);
          return BATCH_BURST_SIZE;
        },
      }),
      defineCase({
        name: 'AsyncTaskQueue (jsus-store): StdRingDeque + freeList slot pool',
        allocIterations: 40,
        setup: () => {
          const q = new AsyncTaskQueue({
            concurrency: 4,
            initialCapacity: BATCH_BURST_SIZE,
            maxPoolSize: BATCH_BURST_SIZE,
            autoStart: false,
          });
          return q;
        },
        fn(q) {
          for (let i = 0; i < BATCH_BURST_SIZE; i++) {
            q.add(syncWork).catch(noop);
          }
          q.clear(CLEAR_REASON);
          return BATCH_BURST_SIZE;
        },
      }),
    ],
  });

  await runSuite({
    name: `AsyncTaskQueue — High-Priority Prepend + Clear Churn (${BATCH_BURST_SIZE} priority tasks)`,
    cases: [
      defineCase({
        name: 'NaiveArrayShiftQueue: unshift() + shift() [O(N^2)]',
        baseline: true,
        allocIterations: 40,
        setup: () => {
          const q = new NaiveArrayShiftQueue(4);
          q.pause();
          return q;
        },
        fn(q) {
          for (let i = 0; i < BATCH_BURST_SIZE; i++) {
            q.add(syncWork, 'high').catch(noop);
          }
          q.clear(CLEAR_REASON);
          return BATCH_BURST_SIZE;
        },
      }),
      defineCase({
        name: 'NaiveLinkedListQueue: head prepend + clear',
        allocIterations: 40,
        setup: () => {
          const q = new NaiveLinkedListQueue(4);
          q.pause();
          return q;
        },
        fn(q) {
          for (let i = 0; i < BATCH_BURST_SIZE; i++) {
            q.add(syncWork, 'high').catch(noop);
          }
          q.clear(CLEAR_REASON);
          return BATCH_BURST_SIZE;
        },
      }),
      defineCase({
        name: 'AsyncTaskQueue (jsus-store): StdRingDeque pushFront() + freeList',
        allocIterations: 40,
        setup: () => {
          const q = new AsyncTaskQueue({
            concurrency: 4,
            initialCapacity: BATCH_BURST_SIZE,
            maxPoolSize: BATCH_BURST_SIZE,
            autoStart: false,
          });
          return q;
        },
        fn(q) {
          for (let i = 0; i < BATCH_BURST_SIZE; i++) {
            q.add(syncWork, HIGH_OPTS).catch(noop);
          }
          q.clear(CLEAR_REASON);
          return BATCH_BURST_SIZE;
        },
      }),
    ],
  });
}

const entryHref =
  process.argv[1] !== undefined
    ? pathToFileURL(resolve(process.argv[1])).href
    : '';
if (import.meta.url === entryHref) {
  await runAsyncTaskQueueBenchmarks();
}
