// benchmarks/async-request-batcher.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RequestBatcher } from 'jsus-store/request-batcher';
import { defineCase, runSuite } from './_shared/runner.js';

const CLEAR_REASON = new Error('bench-clear');
const ABORT_REASON = new Error('bench-abort');

function noop(): void {}

interface NaiveBatchSlot<T, R> {
  readonly item: T;
  readonly resolve: (value: R) => void;
  readonly reject: (reason?: unknown) => void;
}

/**
 * Classic DIY JS request batcher backed by native `Array.push` / `Array.splice` / `Array.shift`.
 * Allocates a fresh slot object per `load()` call and shifts array memory on batch collection.
 */
class NaiveArraySpliceBatcher<T, R> {
  private readonly _executor: (items: readonly T[]) => PromiseLike<readonly R[]>;
  private readonly _maxBatchSize: number;
  private readonly _queue: NaiveBatchSlot<T, R>[] = [];

  constructor(executor: (items: readonly T[]) => PromiseLike<readonly R[]>, maxBatchSize: number) {
    this._executor = executor;
    this._maxBatchSize = maxBatchSize;
  }

  load(item: T): Promise<R> {
    return new Promise<R>((resolve, reject) => {
      this._queue.push({ item, resolve, reject });
      if (this._queue.length >= this._maxBatchSize) {
        this._dispatch();
      }
    });
  }

  clear(reason: unknown): void {
    while (this._queue.length > 0) {
      const slot = this._queue.shift()!;
      slot.reject(reason);
    }
  }

  private _dispatch(): void {
    const batch = this._queue.splice(0, this._maxBatchSize);
    const items = new Array<T>(batch.length);
    for (let i = 0; i < batch.length; i++) {
      items[i] = batch[i]!.item;
    }
    this._executor(items).then(
      (results) => {
        for (let i = 0; i < batch.length; i++) {
          batch[i]!.resolve(results[i]!);
        }
      },
      (err: unknown) => {
        for (let i = 0; i < batch.length; i++) {
          batch[i]!.reject(err);
        }
      }
    );
  }
}

/**
 * C#-inspired batcher baseline that removes aborted items eagerly via `indexOf` + `splice` (O(N) per abort).
 */
class CSharpStyleIndexOfBatcher<T, R> {
  private readonly _executor: (items: readonly T[]) => PromiseLike<readonly R[]>;
  private readonly _maxBatchSize: number;
  private readonly _queue: NaiveBatchSlot<T, R>[] = [];

  constructor(executor: (items: readonly T[]) => PromiseLike<readonly R[]>, maxBatchSize: number) {
    this._executor = executor;
    this._maxBatchSize = maxBatchSize;
  }

  load(item: T, signal?: AbortSignal): Promise<R> {
    return new Promise<R>((resolve, reject) => {
      const slot: NaiveBatchSlot<T, R> = { item, resolve, reject };
      this._queue.push(slot);

      if (signal !== undefined) {
        const onAbort = (): void => {
          const idx = this._queue.indexOf(slot);
          if (idx !== -1) {
            this._queue.splice(idx, 1);
            reject(signal.reason ?? ABORT_REASON);
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }

      if (this._queue.length >= this._maxBatchSize) {
        this._dispatch();
      }
    });
  }

  clear(reason: unknown): void {
    while (this._queue.length > 0) {
      const slot = this._queue.shift()!;
      slot.reject(reason);
    }
  }

  private _dispatch(): void {
    const batch = this._queue.splice(0, this._maxBatchSize);
    const items = batch.map((s) => s.item);
    this._executor(items).then(
      (results) => {
        for (let i = 0; i < batch.length; i++) {
          batch[i]!.resolve(results[i]!);
        }
      },
      (err: unknown) => {
        for (let i = 0; i < batch.length; i++) {
          batch[i]!.reject(err);
        }
      }
    );
  }
}
const resolvedBatchExecutor = <T>(items: readonly T[]): PromiseLike<readonly T[]> =>
  Promise.resolve(items);

const BURST_SIZE = 512;
const BATCH_SIZE = 32;
const ABORT_CHURN_SIZE = 256;

export async function runRequestBatcherBenchmarks(): Promise<void> {
  await runSuite({
    name: `RequestBatcher — Burst Enqueue + Clear Churn (${BURST_SIZE} queued items)`,
    cases: [
      defineCase({
        name: 'NaiveArraySpliceBatcher: push() + shift() clear [O(N^2) + new slot/op]',
        baseline: true,
        allocIterations: 40,
        setup: () => new NaiveArraySpliceBatcher<number, number>(resolvedBatchExecutor, 1024),
        fn(batcher) {
          for (let i = 0; i < BURST_SIZE; i++) {
            batcher.load(i).catch(noop);
          }
          batcher.clear(CLEAR_REASON);
          return BURST_SIZE;
        }
      }),
      defineCase({
        name: 'RequestBatcher (jsus-store): StdRingDeque + freeList slot pool',
        allocIterations: 40,
        setup: () =>
          new RequestBatcher<number, number>(resolvedBatchExecutor, {
            maxBatchSize: 1024,
            maxWaitMs: Infinity,
            maxPoolSize: BURST_SIZE
          }),
        fn(batcher) {
          for (let i = 0; i < BURST_SIZE; i++) {
            batcher.load(i).catch(noop);
          }
          batcher.clear(CLEAR_REASON);
          return BURST_SIZE;
        }
      })
    ]
  });

  await runSuite({
    name: `RequestBatcher — Immediate Batch Collection (${BURST_SIZE} items, batchSize=${BATCH_SIZE})`,
    cases: [
      defineCase({
        name: 'NaiveArraySpliceBatcher: Array.splice(0, 32) + new slot/op',
        baseline: true,
        allocIterations: 40,
        setup: () =>
          new NaiveArraySpliceBatcher<number, number>(resolvedBatchExecutor, BATCH_SIZE),
        fn(batcher) {
          for (let i = 0; i < BURST_SIZE; i++) {
            batcher.load(i).catch(noop);
          }
          return BURST_SIZE;
        }
      }),
      defineCase({
        name: 'RequestBatcher (jsus-store): StdRingDeque O(1) popFront + freeList',
        allocIterations: 40,
        setup: () =>
          new RequestBatcher<number, number>(resolvedBatchExecutor, {
            maxBatchSize: BATCH_SIZE,
            maxWaitMs: Infinity,
            maxPoolSize: BATCH_SIZE
          }),
        fn(batcher) {
          for (let i = 0; i < BURST_SIZE; i++) {
            batcher.load(i).catch(noop);
          }
          return BURST_SIZE;
        }
      })
    ]
  });

  await runSuite({
    name: `RequestBatcher — Per-Item AbortSignal Cancellation Churn (${ABORT_CHURN_SIZE} items, 50% aborted)`,
    cases: [
      defineCase({
        name: 'CSharpStyleIndexOfBatcher: indexOf() + splice() [O(N^2) eager removal]',
        baseline: true,
        allocIterations: 40,
        setup: () =>
          new CSharpStyleIndexOfBatcher<number, number>(resolvedBatchExecutor, 1024),
        fn(batcher) {
          const controllers = new Array<AbortController>(ABORT_CHURN_SIZE >> 1);
          let cIdx = 0;
          for (let i = 0; i < ABORT_CHURN_SIZE; i++) {
            if ((i & 1) === 0) {
              const ctrl = new AbortController();
              controllers[cIdx++] = ctrl;
              batcher.load(i, ctrl.signal).catch(noop);
            } else {
              batcher.load(i).catch(noop);
            }
          }
          for (let i = 0; i < controllers.length; i++) {
            controllers[i]!.abort(ABORT_REASON);
          }
          batcher.clear(CLEAR_REASON);
          return ABORT_CHURN_SIZE;
        }
      }),
      defineCase({
        name: 'RequestBatcher (jsus-store): Lazy O(1) AbortSignal cancellation',
        allocIterations: 40,
        setup: () =>
          new RequestBatcher<number, number>(resolvedBatchExecutor, {
            maxBatchSize: 1024,
            maxWaitMs: Infinity,
            maxPoolSize: ABORT_CHURN_SIZE
          }),
        fn(batcher) {
          const controllers = new Array<AbortController>(ABORT_CHURN_SIZE >> 1);
          let cIdx = 0;
          for (let i = 0; i < ABORT_CHURN_SIZE; i++) {
            if ((i & 1) === 0) {
              const ctrl = new AbortController();
              controllers[cIdx++] = ctrl;
              batcher.load(i, { signal: ctrl.signal }).catch(noop);
            } else {
              batcher.load(i).catch(noop);
            }
          }
          for (let i = 0; i < controllers.length; i++) {
            controllers[i]!.abort(ABORT_REASON);
          }
          batcher.clear(CLEAR_REASON);
          return ABORT_CHURN_SIZE;
        }
      })
    ]
  });
}

const entryHref =
  process.argv[1] !== undefined
    ? pathToFileURL(resolve(process.argv[1])).href
    : '';
if (import.meta.url === entryHref) {
  await runRequestBatcherBenchmarks();
}
