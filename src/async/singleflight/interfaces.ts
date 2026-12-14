// src/async/singleflight/interfaces.ts

/**
 * Construction options for {@link ISingleflight}.
 */
export interface ISingleflightOptions {
  /**
   * Maximum number of recycled internal flight slots retained in the `freeList` pool
   * to avoid allocations under high concurrency bursts.
   *
   * @default 64
   */
  readonly maxPoolSize?: number;
}

/**
 * Per-call options passed to {@link ISingleflight.do} and {@link ISingleflight.doWithStats}.
 */
export interface ISingleflightCallOptions {
  /**
   * Optional cancellation signal for this specific caller.
   *
   * - If this caller aborts while other callers are still waiting on the same key,
   *   only this caller's promise rejects with `signal.reason`; the shared flight continues.
   * - If all active callers for a key abort (`waiters === 0`), the internal `AbortSignal`
   *   passed to the producer function is aborted and the key is evicted from the registry.
   */
  readonly signal?: AbortSignal;
}

/**
 * Producer function executed once per active flight key.
 *
 * @template V Type of the resolved value.
 */
export type SingleflightFn<V> = (signal: AbortSignal) => PromiseLike<V> | V;

/**
 * Detailed outcome returned by {@link ISingleflight.doWithStats}.
 *
 * @template V Type of the resolved value.
 */
export interface ISingleflightResult<V> {
  /**
   * Value resolved by the shared flight execution.
   */
  readonly value: V;

  /**
   * `true` if this caller joined an already in-flight execution started by an earlier caller;
   * `false` if this caller initiated the execution.
   */
  readonly shared: boolean;
}

/**
 * Deduplicates concurrent asynchronous operations sharing the same key (`SameValueZero` equality)
 * to prevent cache stampedes and redundant I/O.
 *
 * @template K Type of flight deduplication keys.
 * @template V Type of the resolved operation value.
 */
export interface ISingleflight<K, V> {
  /**
   * Number of currently active (non-forgotten) flights in progress.
   */
  readonly size: number;

  /**
   * Indicates whether zero flights are currently active (`size === 0`).
   */
  readonly isEmpty: boolean;

  /**
   * Checks whether an active flight exists for `key` in `O(1)` time.
   */
  has(key: K): boolean;

  /**
   * Executes `fn` for `key`, or joins an existing in-flight execution if one is already active.
   * Rejections are propagated to all joined callers and immediately evict `key` without caching errors.
   */
  do(key: K, fn: SingleflightFn<V>, options?: ISingleflightCallOptions): Promise<V>;

  /**
   * Executes `fn` for `key` or joins an active flight, returning both the resolved `value`
   * and a `shared` flag indicating whether the execution was deduplicated.
   */
  doWithStats(
    key: K,
    fn: SingleflightFn<V>,
    options?: ISingleflightCallOptions,
  ): Promise<ISingleflightResult<V>>;

  /**
   * Detaches the active flight for `key` from the registry so subsequent calls initiate a fresh
   * execution while existing waiters still settle with the original flight's outcome.
   *
   * @returns `true` if an active flight existed for `key` and was detached; `false` otherwise.
   */
  forget(key: K): boolean;

  /**
   * Detaches all currently active flights from the registry (`size` becomes `0`) without aborting
   * in-progress executions, ensuring late completions do not evict newly started flights.
   */
  clear(): void;
}
``