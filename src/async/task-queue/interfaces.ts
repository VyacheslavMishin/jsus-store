// src/async/task-queue/interfaces.ts

/**
 * Scheduling priority for tasks enqueued into {@link IAsyncTaskQueue}.
 *
 * - `'normal'`: appended to the back of the circular buffer (FIFO).
 * - `'high'`: prepended to the front of the circular buffer to execute ahead of normal tasks.
 */
export type TaskPriority = 'normal' | 'high';

/**
 * Asynchronous or synchronous task unit executed by {@link IAsyncTaskQueue}.
 *
 * @template T Type of the resolved task value.
 */
export type TaskFn<T> = (signal: AbortSignal) => PromiseLike<T> | T;

/**
 * Construction options for {@link IAsyncTaskQueue}.
 */
export interface IAsyncTaskQueueOptions {
  /**
   * Maximum number of tasks allowed to execute concurrently (`>= 1`).
   *
   * @default 1
   */
  readonly concurrency?: number;

  /**
   * Initial backing buffer capacity for the internal `StdRingDeque`
   * (rounded up to the nearest power of two).
   *
   * @default 16
   */
  readonly initialCapacity?: number;

  /**
   * Hard upper bound on the number of queued (waiting) tasks.
   * When reached, subsequent `add()` calls reject with {@link QueueFullError}.
   *
   * @default Infinity
   */
  readonly maxQueueSize?: number;

  /**
   * Maximum number of recycled internal task slots retained in the `freeList` pool
   * to avoid allocations under burst workloads.
   *
   * @default 128
   */
  readonly maxPoolSize?: number;

  /**
   * When `true`, starts the queue in a paused state until {@link IAsyncTaskQueue.resume} is called.
   *
   * @default false
   */
  readonly autoStart?: boolean;
}

/**
 * Per-task submission options passed to {@link IAsyncTaskQueue.add} and {@link IAsyncTaskQueue.addAll}.
 */
export interface ITaskOptions {
  /**
   * Queue insertion priority (`'normal'` appends to tail, `'high'` prepends to head).
   *
   * @default 'normal'
   */
  readonly priority?: TaskPriority;

  /**
   * Optional cancellation signal for this task.
   *
   * - If aborted before submission: rejects immediately without enqueuing.
   * - If aborted while queued: marks the slot cancelled (`O(1)`), decrements `pendingCount`,
   *   and rejects immediately without executing `fn`.
   * - If aborted while executing: propagates `signal.reason` to the `AbortSignal` passed into `fn`.
   */
  readonly signal?: AbortSignal;
}

/**
 * Concurrency-limited asynchronous task scheduler backed by a circular buffer (`StdRingDeque`)
 * and a bounded `freeList` slot pool.
 */
export interface IAsyncTaskQueue {
  /**
   * Current maximum number of concurrent executions allowed (`>= 1`).
   * Increasing this value at runtime immediately dispatches queued tasks up to the new limit.
   */
  concurrency: number;

  /**
   * Number of tasks currently executing (`0 <= activeCount <= concurrency`).
   */
  readonly activeCount: number;

  /**
   * Number of non-cancelled tasks currently waiting in the queue.
   */
  readonly pendingCount: number;

  /**
   * Total number of live tasks managed by the queue (`activeCount + pendingCount`).
   */
  readonly size: number;

  /**
   * Indicates whether zero tasks are active or queued (`size === 0`).
   */
  readonly isEmpty: boolean;

  /**
   * Hard upper bound on waiting tasks configured via {@link IAsyncTaskQueueOptions.maxQueueSize}.
   */
  readonly maxQueueSize: number;

  /**
   * Indicates whether task dispatching is currently paused.
   */
  readonly isPaused: boolean;

  /**
   * Enqueues `fn` for execution within the concurrency limit and returns a promise
   * settling with `fn`'s outcome.
   *
   * @template T Type of the resolved task value.
   */
  add<T>(fn: TaskFn<T>, options?: ITaskOptions): Promise<T>;

  /**
   * Enqueues all tasks from `fns` with shared `options` and returns a `Promise`
   * resolving to an array of results in input order (fails fast on first rejection).
   *
   * @template T Type of the resolved task values.
   */
  addAll<T>(fns: Iterable<TaskFn<T>>, options?: ITaskOptions): Promise<T[]>;

  /**
   * Temporarily halts dispatching new queued tasks. Already running tasks continue to completion.
   */
  pause(): void;

  /**
   * Resumes dispatching queued tasks up to {@link concurrency}.
   */
  resume(): void;

  /**
   * Cancels and rejects all currently queued (waiting) tasks with `reason`
   * (or a default `AbortError` if omitted) without aborting already running tasks.
   */
  clear(reason?: unknown): void;

  /**
   * Returns a promise that resolves when the waiting queue becomes empty (`pendingCount === 0`),
   * even if active workers are still running. Resolves immediately if already empty.
   */
  onEmpty(): Promise<void>;

  /**
   * Returns a promise that resolves when both `pendingCount === 0` and `activeCount === 0`
   * (all queued and running tasks have settled). Resolves immediately if already idle.
   */
  drain(): Promise<void>;
}
