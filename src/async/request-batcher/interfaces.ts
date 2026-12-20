// src/async/request-batcher/interfaces.ts

import type { AbortSignalLike } from '../_internal';

/**
 * Callback function responsible for executing a coalesced batch of items.
 *
 * @template T - Input item type.
 * @template R - Resolved output value type per item.
 * @param items - Ordered readonly slice of queued items in the current batch.
 * @param signal - Cooperative {@link AbortSignal} triggered if all items in the batch are aborted in flight.
 * @returns Promise-like resolving to an array of results or individual {@link Error} instances matching `items.length`.
 */
export type BatchExecutor<T, R> = (
  items: readonly T[],
  signal: AbortSignal
) => PromiseLike<readonly (R | Error)[]>;

/**
 * Configuration options for {@link IRequestBatcher}.
 *
 * @template R - Resolved output value type per item.
 */
export interface RequestBatcherOptions {
  /**
   * Maximum number of items coalesced into a single batch execution.
   * Once reached, the batch is dispatched immediately without waiting for `maxWaitMs`.
   *
   * @default 16
   */
  readonly maxBatchSize?: number;

  /**
   * Maximum time in milliseconds to wait for additional items after the first item enters an empty queue.
   * - `0`: Coalesces synchronous calls within the current microtask tick via `queueMicrotask`.
   * - `> 0`: Schedules a timer via `scheduleTimeout`.
   * - `Infinity`: Dispatches only when `maxBatchSize` is reached or `flush()` / `close()` is called.
   *
   * @default 0
   */
  readonly maxWaitMs?: number;

  /**
   * Maximum number of batches allowed to execute concurrently.
   * Pass `Infinity` for unbounded batch concurrency.
   *
   * @default Infinity
   */
  readonly maxConcurrency?: number;

  /**
   * Hard upper bound on the number of active items waiting in the queue.
   * When reached, subsequent `load()` calls reject immediately with {@link QueueFullError}.
   *
   * @default 1073741824 (1 << 30)
   */
  readonly maxQueueSize?: number;

  /**
   * Maximum number of reusable internal waiter slots retained in the object pool.
   *
   * @default 128
   */
  readonly maxPoolSize?: number;

  /**
   * When `true` and `maxWaitMs > 0`, calls `.unref()` on the underlying batch window timer
   * so it does not keep the Node.js / Bun event loop alive on its own.
   *
   * @default false
   */
  readonly unref?: boolean;

  /**
   * Custom predicate to distinguish per-item failure values from valid resolved results `R`
   * inside the array returned by {@link BatchExecutor}.
   * Useful when `R` itself is an object containing `name` and `message` string properties.
   */
  readonly isItemError?: (value: unknown) => boolean;
}

/**
 * Configuration options for {@link createKeyedBatcher}, which automatically maps
 * unordered entity responses back to input keys via `keySelector`.
 *
 * @template K - Lookup key type.
 * @template V - Resolved entity value type.
 */
export interface KeyedBatcherOptions<K, V> extends RequestBatcherOptions {
  /**
   * Batch fetch callback accepting a slice of keys and returning matching entities
   * in any order (missing entities are handled via {@link onMissing}).
   */
  readonly fetch: (keys: readonly K[], signal: AbortSignal) => PromiseLike<readonly V[]>;

  /**
   * Extracts the lookup key `K` from a returned entity `V`.
   */
  readonly keySelector: (item: V) => K;

  /**
   * Optional handler invoked when a requested key is absent from the array returned by {@link fetch}.
   * Return an {@link Error} (or {@link StdError}) instance to reject that individual `load(key)` call,
   * or return a fallback value `V` (e.g. `null` or `undefined` if permitted by `V`).
   *
   * @default Creates `new StdError("No item found for key ...", { code: "ERR_NOT_FOUND", context: { key } })`
   */
  readonly onMissing?: (key: K) => V | Error;
}


/**
 * Per-call options for {@link IRequestBatcher.load}, {@link IRequestBatcher.loadMany},
 * and {@link IRequestBatcher.loadManySettled}.
 */
export interface BatchLoadOptions {
  /**
   * Optional abort signal to cancel this specific item.
   * If aborted while still queued, the item is rejected immediately in O(1) time
   * and excluded from future batch executions.
   */
  readonly signal?: AbortSignalLike;
}

/**
 * Coalescing asynchronous request batcher that groups individual {@link load} calls
 * into bounded batches by size (`maxBatchSize`) or time window (`maxWaitMs`)
 * with backpressure (`maxQueueSize`), concurrency limits (`maxConcurrency`),
 * and O(1) per-item `AbortSignal` cancellation.
 *
 * @template T - Input item type.
 * @template R - Resolved output value type per item.
 */
export interface IRequestBatcher<T, R> {
  /**
   * Number of active (non-aborted) items currently waiting in the queue to be dispatched.
   */
  readonly size: number;

  /**
   * Indicates whether there are zero queued items and zero batches currently in flight.
   */
  readonly isEmpty: boolean;

  /**
   * Number of batches currently executing in flight.
   */
  readonly activeBatches: number;

  /**
   * Indicates whether the batcher has been closed via {@link close} or `[Symbol.asyncDispose]`.
   */
  readonly isClosed: boolean;

  /**
   * Enqueues a single item into the current batch window and returns a promise
   * resolving to its individual result.
   *
   * @param item - Input item to include in the next batch.
   * @param options - Optional per-item {@link BatchLoadOptions} (e.g. `signal`).
   * @returns Promise resolving to the item's result `R`.
   * @throws {BatcherClosedError} If the batcher is already closed.
   * @throws {QueueFullError} If pending items reach `maxQueueSize`.
   */
  load(item: T, options?: BatchLoadOptions): Promise<R>;

  /**
   * Enqueues multiple items into the batcher and resolves with an array of all results
   * in input order. Rejects immediately if any single item fails (fail-fast semantics).
   *
   * @param items - Iterable of input items to batch.
   * @param options - Optional shared {@link BatchLoadOptions} applied to all items in this call.
   * @returns Promise resolving to an array of results `R[]`.
   */
  loadMany(items: Iterable<T>, options?: BatchLoadOptions): Promise<R[]>;

  /**
   * Enqueues multiple items into the batcher and resolves once all items have settled,
   * returning an array of {@link PromiseSettledResult} objects in input order.
   *
   * @param items - Iterable of input items to batch.
   * @param options - Optional shared {@link BatchLoadOptions} applied to all items in this call.
   * @returns Promise resolving to an array of settled outcomes for every item.
   */
  loadManySettled(items: Iterable<T>, options?: BatchLoadOptions): Promise<PromiseSettledResult<R>[]>;

  /**
   * Immediately dispatches all currently queued items into batches (respecting `maxBatchSize`
   * and `maxConcurrency`) without waiting for `maxWaitMs`, and resolves once all currently
   * queued and in-flight batches complete.
   *
   * @returns Promise that settles when all flushed and active batches finish.
   */
  flush(): Promise<void>;

  /**
   * Cancels and rejects all items currently waiting in the queue without interrupting
   * batches already in flight.
   *
   * @param reason - Optional rejection reason passed to queued item promises.
   * @returns Number of active queued items that were cancelled.
   */
  clear(reason?: unknown): number;

  /**
   * Marks the batcher as closed (rejecting any subsequent {@link load} calls with {@link BatcherClosedError}),
   * flushes all remaining queued items, and resolves once all active batches complete.
   *
   * @returns Promise that resolves when graceful shutdown finishes.
   */
  close(): Promise<void>;

  /**
   * Async disposal hook delegating directly to {@link close} for `await using` declarations.
   *
   * @returns Promise that resolves when graceful shutdown finishes.
   */
  [Symbol.asyncDispose](): Promise<void>;
}
