// src/async/request-batcher/request-batcher.ts

import { StdError } from '../../errors';
import {
  createAbortError,
  getAbortReason,
  isAbortSignalLike,
  scheduleTimeout
} from '../_internal';
import type { AbortSignalLike } from '../_internal';
import { Deferred } from '../deferred';
import { BatcherClosedError, QueueFullError } from '../errors';
import type {
  BatchExecutor,
  BatchLoadOptions,
  IRequestBatcher,
  KeyedBatcherOptions,
  RequestBatcherOptions
} from './interfaces';
import {StdRingDeque} from "../../containers/ring-queue";

const MAX_SMI = 1 << 30;
const DEFAULT_MAX_BATCH_SIZE = 16;
const DEFAULT_MAX_WAIT_MS = 0;
const DEFAULT_MAX_POOL_SIZE = 128;
const NEVER_ABORTED_SIGNAL: AbortSignal = new AbortController().signal;

/**
 * Monomorphic waiter slot pooled in `freeList` to eliminate hot-path allocations.
 * @internal
 */
class BatchSlot<T, R> {
  item: T = undefined as unknown as T;
  resolve: ((value: R) => void) | undefined = undefined;
  reject: ((reason?: unknown) => void) | undefined = undefined;
  signal: AbortSignalLike | undefined = undefined;
  abortListener: (() => void) | undefined = undefined;
  aborted = false;
  inFlight = false;
  onInFlightAbort: (() => void) | undefined = undefined;

  reset(): void {
    this.item = undefined as unknown as T;
    this.resolve = undefined;
    this.reject = undefined;
    this.signal = undefined;
    this.abortListener = undefined;
    this.aborted = false;
    this.inFlight = false;
    this.onInFlightAbort = undefined;
  }
}

function defaultIsItemError(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { message?: unknown }).message === 'string' &&
    typeof (value as { name?: unknown }).name === 'string'
  );
}

function validateSmiOption(value: number | undefined, defaultValue: number, name: string): number {
  if (value === undefined) {
    return defaultValue;
  }
  if (value === Infinity) {
    return MAX_SMI;
  }
  if (!Number.isInteger(value) || value < 1 || value > MAX_SMI) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly option: string; readonly value: number }>(
      `${name} must be an integer between 1 and ${MAX_SMI} (or Infinity), got ${value}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { option: name, value },
      }
    );
  }
  return value;
}

/**
 * High-performance coalescing asynchronous request batcher built on top of
 * {@link StdRingDeque} and a monomorphic slot pool.
 *
 * @template T - Input item type.
 * @template R - Resolved output value type per item.
 */
export class RequestBatcher<T, R> implements IRequestBatcher<T, R> {
  private readonly _executor: BatchExecutor<T, R>;
  private readonly _maxBatchSize: number;
  private readonly _maxWaitMs: number;
  private readonly _maxConcurrency: number;
  private readonly _maxQueueSize: number;
  private readonly _maxPoolSize: number;
  private readonly _unref: boolean;
  private readonly _isItemError: (value: unknown) => boolean;

  private readonly _queue: StdRingDeque<BatchSlot<T, R>>;
  private readonly _freeList: BatchSlot<T, R>[] = [];
  private readonly _idleWaiters: Deferred<void>[] = [];

  private _pendingCount = 0;
  private _activeBatches = 0;
  private _isClosed = false;
  private _microtaskScheduled = false;
  private _cancelTimer: (() => void) | undefined = undefined;

  constructor(executor: BatchExecutor<T, R>, options?: RequestBatcherOptions) {
    if (typeof executor !== 'function') {
      throw new StdError<'ERR_INVALID_TYPE'>('Batch executor must be a function', {
        code: 'ERR_INVALID_TYPE',
      });
    }

    this._executor = executor;
    this._maxBatchSize = validateSmiOption(
      options?.maxBatchSize,
      DEFAULT_MAX_BATCH_SIZE,
      'maxBatchSize'
    );
    this._maxConcurrency = validateSmiOption(
      options?.maxConcurrency,
      MAX_SMI,
      'maxConcurrency'
    );
    this._maxQueueSize = validateSmiOption(
      options?.maxQueueSize,
      MAX_SMI,
      'maxQueueSize'
    );

    if (options?.maxPoolSize !== undefined) {
      const rawPool = options.maxPoolSize;
      if (!Number.isInteger(rawPool) || rawPool < 0 || rawPool > MAX_SMI) {
        throw new StdError<'ERR_INVALID_ARGUMENT', { readonly maxPoolSize: number }>(
          `maxPoolSize must be an integer between 0 and ${MAX_SMI}, got ${rawPool}`,
          {
            code: 'ERR_INVALID_ARGUMENT',
            context: { maxPoolSize: rawPool },
          }
        );
      }
      this._maxPoolSize = rawPool;
    } else {
      this._maxPoolSize = DEFAULT_MAX_POOL_SIZE;
    }

    if (options?.maxWaitMs !== undefined) {
      const rawWait = options.maxWaitMs;
      if (Number.isNaN(rawWait) || rawWait < 0) {
        throw new StdError<'ERR_INVALID_ARGUMENT', { readonly maxWaitMs: number }>(
          `maxWaitMs must be a non-negative number or Infinity, got ${rawWait}`,
          {
            code: 'ERR_INVALID_ARGUMENT',
            context: { maxWaitMs: rawWait },
          }
        );
      }
      this._maxWaitMs = rawWait;
    } else {
      this._maxWaitMs = DEFAULT_MAX_WAIT_MS;
    }

    this._unref = options?.unref === true;
    this._isItemError =
      typeof options?.isItemError === 'function' ? options.isItemError : defaultIsItemError;

    const initialCap = this._maxQueueSize < 16 ? this._maxQueueSize : 16;
    this._queue = new StdRingDeque<BatchSlot<T, R>>({
      initialCapacity: initialCap,
      maxCapacity: this._maxQueueSize
    });
  }

  get size(): number {
    return this._pendingCount;
  }

  get isEmpty(): boolean {
    return this._pendingCount === 0 && this._activeBatches === 0;
  }

  get activeBatches(): number {
    return this._activeBatches;
  }

  get isClosed(): boolean {
    return this._isClosed;
  }
  load(item: T, options?: BatchLoadOptions): Promise<R> {
    if (this._isClosed) {
      return Promise.reject(new BatcherClosedError());
    }

    const signal = options?.signal;
    if (signal !== undefined) {
      if (!isAbortSignalLike(signal)) {
        return Promise.reject(
          new StdError<'ERR_INVALID_TYPE'>('signal must be an AbortSignal-like object', {
            code: 'ERR_INVALID_TYPE',
          })
        );
      }
      if (signal.aborted) {
        return Promise.reject(getAbortReason(signal));
      }
    }

    if (this._pendingCount >= this._maxQueueSize) {
      return Promise.reject(new QueueFullError(this._maxQueueSize));
    }

    // Compact dead aborted slots if physical deque reached maxCapacity
    if (this._queue.isFull) {
      this._compactDeadSlots();
    }

    const slot = this._acquireSlot();
    slot.item = item;
    this._pendingCount = (this._pendingCount + 1) | 0;

    return this._parkSlot(slot, signal);
  }

  loadMany(items: Iterable<T>, options?: BatchLoadOptions): Promise<R[]> {
    const promises: Promise<R>[] = [];
    for (const item of items) {
      promises.push(this.load(item, options));
    }
    return Promise.all(promises);
  }

  loadManySettled(
    items: Iterable<T>,
    options?: BatchLoadOptions
  ): Promise<PromiseSettledResult<R>[]> {
    const promises: Promise<R>[] = [];
    for (const item of items) {
      promises.push(this.load(item, options));
    }
    return Promise.allSettled(promises);
  }

  flush(): Promise<void> {
    this._cancelWindow();
    this._drainQueue();

    if (this._pendingCount === 0 && this._activeBatches === 0) {
      return Promise.resolve();
    }

    return this._waitForIdle();
  }

  clear(reason?: unknown): number {
    this._cancelWindow();

    const abortReason =
      reason !== undefined ? reason : createAbortError('Request batcher queue cleared');
    const queue = this._queue;
    let cancelled = 0;

    while (!queue.isEmpty) {
      const slot = queue.popFront()!;
      this._detachSignal(slot);
      if (!slot.aborted) {
        slot.aborted = true;
        const reject = slot.reject;
        this._releaseSlot(slot);
        cancelled = (cancelled + 1) | 0;
        if (reject !== undefined) {
          reject(abortReason);
        }
      } else {
        this._releaseSlot(slot);
      }
    }

    this._pendingCount = 0;
    this._notifyIdleIfReady();
    return cancelled;
  }

  close(): Promise<void> {
    if (!this._isClosed) {
      this._isClosed = true;
    }
    return this.flush();
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  private _parkSlot(slot: BatchSlot<T, R>, signal: AbortSignalLike | undefined): Promise<R> {
    return new Promise<R>((resolve, reject) => {
      slot.resolve = resolve;
      slot.reject = reject;

      if (signal !== undefined) {
        slot.signal = signal;
        const onAbort = (): void => {
          if (slot.aborted) {
            return;
          }
          slot.aborted = true;
          signal.removeEventListener('abort', onAbort);
          const abortReason = getAbortReason(signal);
          const slotReject = slot.reject;

          if (slot.inFlight) {
            const onInFlight = slot.onInFlightAbort;
            slot.resolve = undefined;
            slot.reject = undefined;
            slot.signal = undefined;
            slot.abortListener = undefined;
            slot.onInFlightAbort = undefined;
            if (onInFlight !== undefined) {
              onInFlight();
            }
          } else {
            this._pendingCount = (this._pendingCount - 1) | 0;
            slot.resolve = undefined;
            slot.reject = undefined;
            slot.signal = undefined;
            slot.abortListener = undefined;
            if (this._pendingCount === 0) {
              this._cancelWindow();
              this._notifyIdleIfReady();
            }
          }

          if (slotReject !== undefined) {
            slotReject(abortReason);
          }
        };

        slot.abortListener = onAbort;
        signal.addEventListener('abort', onAbort);
      }

      this._queue.pushBack(slot);
      this._scheduleDispatch();
    });
  }

  private _scheduleDispatch(): void {
    if (this._pendingCount === 0) {
      return;
    }

    if (this._activeBatches >= this._maxConcurrency) {
      return;
    }

    if (this._pendingCount >= this._maxBatchSize) {
      this._cancelWindow();
      this._drainQueue();
      return;
    }

    const waitMs = this._maxWaitMs;
    if (waitMs === Infinity) {
      return;
    }

    if (waitMs === 0) {
      if (!this._microtaskScheduled) {
        this._microtaskScheduled = true;
        globalThis.queueMicrotask(() => {
          this._microtaskScheduled = false;
          this._drainQueue();
        });
      }
      return;
    }

    if (this._cancelTimer === undefined) {
      this._cancelTimer = scheduleTimeout(
        () => {
          this._cancelTimer = undefined;
          this._drainQueue();
        },
        waitMs,
        this._unref
      );
    }
  }

  private _cancelWindow(): void {
    if (this._cancelTimer !== undefined) {
      const cancel = this._cancelTimer;
      this._cancelTimer = undefined;
      cancel();
    }
  }

  private _drainQueue(): void {
    while (this._pendingCount > 0 && this._activeBatches < this._maxConcurrency) {
      const batchSlots = this._collectNextBatch();
      if (batchSlots.length === 0) {
        break;
      }
      this._executeBatch(batchSlots);
    }

    if (this._pendingCount > 0 && this._activeBatches < this._maxConcurrency) {
      this._scheduleDispatch();
    } else if (this._pendingCount === 0) {
      this._cancelWindow();
      this._notifyIdleIfReady();
    }
  }

  private _collectNextBatch(): BatchSlot<T, R>[] {
    const queue = this._queue;
    const maxBatchSize = this._maxBatchSize;
    const batchSlots: BatchSlot<T, R>[] = [];

    while (!queue.isEmpty && batchSlots.length < maxBatchSize) {
      const slot = queue.popFront()!;
      if (slot.aborted) {
        this._detachSignal(slot);
        this._releaseSlot(slot);
        continue;
      }

      this._pendingCount = (this._pendingCount - 1) | 0;
      slot.inFlight = true;
      batchSlots.push(slot);
    }

    return batchSlots;
  }

  private _executeBatch(slots: BatchSlot<T, R>[]): void {
    const count = slots.length;
    const items = new Array<T>(count);
    let hasSignals = false;

    for (let i = 0; i < count; i++) {
      const slot = slots[i]!;
      items[i] = slot.item;
      if (slot.signal !== undefined) {
        hasSignals = true;
      }
    }

    let batchSignal: AbortSignal = NEVER_ABORTED_SIGNAL;
    if (hasSignals) {
      const controller = new AbortController();
      batchSignal = controller.signal;
      let aliveCount = count;

      for (let i = 0; i < count; i++) {
        const slot = slots[i]!;
        if (slot.signal !== undefined) {
          slot.onInFlightAbort = () => {
            aliveCount = (aliveCount - 1) | 0;
            if (aliveCount === 0 && !controller.signal.aborted) {
              controller.abort(createAbortError('All items in batch were aborted'));
            }
          };
        }
      }
    }

    this._activeBatches = (this._activeBatches + 1) | 0;

    let promiseLike: PromiseLike<readonly (R | Error)[]>;
    try {
      promiseLike = this._executor(items, batchSignal);
    } catch (syncError) {
      this._settleBatchFailure(slots, syncError);
      return;
    }

    promiseLike.then(
      (results) => {
        this._settleBatchSuccess(slots, results);
      },
      (asyncError) => {
        this._settleBatchFailure(slots, asyncError);
      }
    );
  }

  private _settleBatchSuccess(
    slots: BatchSlot<T, R>[],
    results: readonly (R | Error)[]
  ): void {
    const count = slots.length;

    if (!Array.isArray(results) || results.length !== count) {
      const actualLen = Array.isArray(results) ? results.length : -1;
      const contractError = new StdError<
        'ERR_INVALID_STATE',
        { readonly expected: number; readonly actual: number }
      >(`Batch executor contract violation: expected ${count} results, got ${actualLen}`, {
        code: 'ERR_INVALID_STATE',
        context: { expected: count, actual: actualLen },
      });
      this._settleBatchFailure(slots, contractError);
      return;
    }

    const isItemError = this._isItemError;

    for (let i = 0; i < count; i++) {
      const slot = slots[i]!;
      this._detachSignal(slot);

      if (!slot.aborted) {
        const value = results[i]!;
        const resolve = slot.resolve;
        const reject = slot.reject;
        this._releaseSlot(slot);

        if (isItemError(value)) {
          if (reject !== undefined) {
            reject(value);
          }
        } else if (resolve !== undefined) {
          resolve(value as R);
        }
      } else {
        this._releaseSlot(slot);
      }
    }

    this._onBatchComplete();
  }

  private _settleBatchFailure(slots: BatchSlot<T, R>[], error: unknown): void {
    const count = slots.length;

    for (let i = 0; i < count; i++) {
      const slot = slots[i]!;
      this._detachSignal(slot);

      if (!slot.aborted) {
        const reject = slot.reject;
        this._releaseSlot(slot);
        if (reject !== undefined) {
          reject(error);
        }
      } else {
        this._releaseSlot(slot);
      }
    }

    this._onBatchComplete();
  }

  private _onBatchComplete(): void {
    this._activeBatches = (this._activeBatches - 1) | 0;

    if (this._pendingCount > 0) {
      this._scheduleDispatch();
    } else {
      this._notifyIdleIfReady();
    }
  }

  private _compactDeadSlots(): void {
    const queue = this._queue;
    const len = queue.length;
    for (let i = 0; i < len; i++) {
      const slot = queue.popFront()!;
      if (slot.aborted) {
        this._detachSignal(slot);
        this._releaseSlot(slot);
      } else {
        queue.pushBack(slot);
      }
    }
  }

  private _acquireSlot(): BatchSlot<T, R> {
    const pooled = this._freeList.pop();
    if (pooled !== undefined) {
      return pooled;
    }
    return new BatchSlot<T, R>();
  }

  private _releaseSlot(slot: BatchSlot<T, R>): void {
    slot.reset();
    if (this._freeList.length < this._maxPoolSize) {
      this._freeList.push(slot);
    }
  }

  private _detachSignal(slot: BatchSlot<T, R>): void {
    if (slot.signal !== undefined && slot.abortListener !== undefined) {
      slot.signal.removeEventListener('abort', slot.abortListener);
    }
  }

  private _waitForIdle(): Promise<void> {
    const deferred = new Deferred<void>();
    this._idleWaiters.push(deferred);
    return deferred.promise;
  }

  private _notifyIdleIfReady(): void {
    if (this._pendingCount === 0 && this._activeBatches === 0 && this._idleWaiters.length > 0) {
      const waiters = this._idleWaiters.splice(0, this._idleWaiters.length);
      for (let i = 0; i < waiters.length; i++) {
        waiters[i]!.resolve();
      }
    }
  }
}

/**
 * Factory function creating a new {@link RequestBatcher} instance.
 *
 * @template T - Input item type.
 * @template R - Resolved output value type per item.
 * @param executor - Batch execution callback.
 * @param options - Optional batcher configuration.
 * @returns A configured {@link IRequestBatcher} instance.
 */
export function createRequestBatcher<T, R>(
  executor: BatchExecutor<T, R>,
  options?: RequestBatcherOptions
): IRequestBatcher<T, R> {
  return new RequestBatcher<T, R>(executor, options);
}

function defaultOnMissing(key: unknown): Error {
  return new StdError<'ERR_NOT_FOUND', { readonly key: unknown }>(
    `No item found for key: ${String(key)}`,
    {
      code: 'ERR_NOT_FOUND',
      context: { key },
    }
  );
}

/**
 * Factory function creating a keyed {@link IRequestBatcher} that fetches entities by key
 * and automatically aligns unordered or partial responses back to the requested keys.
 *
 * @template K - Lookup key type.
 * @template V - Resolved entity value type.
 * @param options - Keyed batcher configuration including `fetch` and `keySelector`.
 * @returns A configured {@link IRequestBatcher} instance.
 */
export function createKeyedBatcher<K, V>(
  options: KeyedBatcherOptions<K, V>
): IRequestBatcher<K, V> {
  if (options === null || typeof options !== 'object') {
    throw new StdError<'ERR_INVALID_TYPE'>('Keyed batcher options must be an object', {
      code: 'ERR_INVALID_TYPE',
    });
  }
  const { fetch: fetchFn, keySelector, onMissing, ...batcherOptions } = options;
  if (typeof fetchFn !== 'function') {
    throw new StdError<'ERR_INVALID_TYPE'>('Keyed batcher "fetch" option must be a function', {
      code: 'ERR_INVALID_TYPE',
    });
  }
  if (typeof keySelector !== 'function') {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'Keyed batcher "keySelector" option must be a function',
      { code: 'ERR_INVALID_TYPE' }
    );
  }

  const resolveMissing = typeof onMissing === 'function' ? onMissing : defaultOnMissing;

  return new RequestBatcher<K, V>(async (keys, signal) => {
    const items = await fetchFn(keys, signal);
    const count = keys.length;
    const byKey = new Map<K, V>();

    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      byKey.set(keySelector(item), item);
    }

    const aligned = new Array<V | Error>(count);
    for (let i = 0; i < count; i++) {
      const key = keys[i]!;
      if (byKey.has(key)) {
        aligned[i] = byKey.get(key) as V;
      } else {
        aligned[i] = resolveMissing(key);
      }
    }

    return aligned;
  }, batcherOptions);
}
