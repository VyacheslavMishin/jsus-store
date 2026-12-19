// src/async/task-queue/async-task-queue.ts

import type {
  IAsyncTaskQueue,
  IAsyncTaskQueueOptions,
  ITaskOptions,
  TaskFn,
} from './interfaces';
import { StdError } from '../../errors';
import { QueueFullError } from '../errors';
import {
  type AbortSignalLike,
  createAbortError,
  getAbortReason,
  isAbortSignalLike,
} from '../_internal';
import {StdRingDeque} from "../../containers/ring-queue";

const DEFAULT_CONCURRENCY = 1;
const DEFAULT_INITIAL_CAPACITY = 16;
const DEFAULT_MAX_POOL_SIZE = 128;

/**
 * Monomorphic pooled record representing a queued task waiting for an execution slot.
 * All fields are initialized deterministically in the constructor for a single V8 Hidden Class
 * and cleared upon return to `freeList` to prevent GC retention.
 */
class TaskSlot {
  public fn: TaskFn<unknown> | undefined;
  public resolve: ((value: unknown) => void) | undefined;
  public reject: ((reason?: unknown) => void) | undefined;
  public signal: AbortSignalLike | undefined;
  public onAbort: (() => void) | undefined;
  public cancelled: boolean;

  constructor() {
    this.fn = undefined;
    this.resolve = undefined;
    this.reject = undefined;
    this.signal = undefined;
    this.onAbort = undefined;
    this.cancelled = false;
  }

  public reset(): void {
    this.fn = undefined;
    this.resolve = undefined;
    this.reject = undefined;
    this.signal = undefined;
    this.onAbort = undefined;
    this.cancelled = false;
  }
}

/**
 * Concurrency-limited asynchronous task scheduler backed by {@link StdRingDeque}
 * and a bounded `freeList` slot pool.
 *
 * @see {@link IAsyncTaskQueue}
 */
export class AsyncTaskQueue implements IAsyncTaskQueue {
  private readonly _queue: StdRingDeque<TaskSlot>;
  private readonly _freeList: TaskSlot[];
  private readonly _maxPoolSize: number;
  private readonly _maxQueueSize: number;

  private _concurrency: number;
  private _activeCount: number;
  private _pendingCount: number;
  private _paused: boolean;
  private _draining: boolean;

  private _emptyWaiters: Array<() => void> | undefined;
  private _drainWaiters: Array<() => void> | undefined;

  constructor(options?: IAsyncTaskQueueOptions) {
    const rawConcurrency = options?.concurrency ?? DEFAULT_CONCURRENCY;
    this._concurrency = validateConcurrency(rawConcurrency);

    const initialCapacity = options?.initialCapacity ?? DEFAULT_INITIAL_CAPACITY;
    const rawMaxQueue = options?.maxQueueSize ?? Number.POSITIVE_INFINITY;
    this._maxQueueSize = rawMaxQueue >= 0 ? rawMaxQueue : 0;

    this._queue = new StdRingDeque<TaskSlot>({ initialCapacity });
    this._freeList = [];

    const rawPoolSize = options?.maxPoolSize ?? DEFAULT_MAX_POOL_SIZE;
    this._maxPoolSize = rawPoolSize > 0 ? rawPoolSize | 0 : 0;

    this._activeCount = 0;
    this._pendingCount = 0;
    this._paused = options?.autoStart === false;
    this._draining = false;

    this._emptyWaiters = undefined;
    this._drainWaiters = undefined;
  }

  public get concurrency(): number {
    return this._concurrency;
  }

  public set concurrency(value: number) {
    const next = validateConcurrency(value);
    const prev = this._concurrency;
    this._concurrency = next;
    if (next > prev && !this._paused && this._pendingCount > 0) {
      this._drainNext();
    }
  }

  public get activeCount(): number {
    return this._activeCount;
  }

  public get pendingCount(): number {
    return this._pendingCount;
  }

  public get size(): number {
    return (this._activeCount + this._pendingCount) | 0;
  }

  public get isEmpty(): boolean {
    return this._activeCount === 0 && this._pendingCount === 0;
  }

  public get maxQueueSize(): number {
    return this._maxQueueSize;
  }

  public get isPaused(): boolean {
    return this._paused;
  }

  public add<T>(fn: TaskFn<T>, options?: ITaskOptions): Promise<T> {
    const signal = options?.signal;
    const hasSignal = isAbortSignalLike(signal);

    if (hasSignal && signal.aborted) {
      return Promise.reject(getAbortReason(signal));
    }

    if (!this._paused && this._pendingCount === 0 && this._activeCount < this._concurrency) {
      return this._runDirect(fn, hasSignal ? signal : undefined);
    }

    if (this._pendingCount >= this._maxQueueSize) {
      return Promise.reject(new QueueFullError(this._maxQueueSize));
    }

    return new Promise<T>((resolve, reject) => {
      const slot = this._acquireSlot();
      slot.fn = fn as TaskFn<unknown>;
      slot.resolve = resolve as (value: unknown) => void;
      slot.reject = reject;
      slot.cancelled = false;

      if (hasSignal) {
        slot.signal = signal;
        const onAbort = (): void => {
          if (slot.cancelled) {
            return;
          }
          slot.cancelled = true;
          slot.fn = undefined;
          slot.resolve = undefined;
          slot.reject = undefined;
          slot.signal = undefined;
          slot.onAbort = undefined;

          this._pendingCount = (this._pendingCount - 1) | 0;
          this._notifyIfEmptyOrIdle();
          reject(getAbortReason(signal));
        };
        slot.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }

      if (options?.priority === 'high') {
        this._queue.pushFront(slot);
      } else {
        this._queue.pushBack(slot);
      }

      this._pendingCount = (this._pendingCount + 1) | 0;

      if (!this._paused && this._activeCount < this._concurrency) {
        this._drainNext();
      }
    });
  }

  public addAll<T>(fns: Iterable<TaskFn<T>>, options?: ITaskOptions): Promise<T[]> {
    const promises: Promise<T>[] = [];
    for (const fn of fns) {
      promises.push(this.add(fn, options));
    }
    return Promise.all(promises);
  }

  public pause(): void {
    this._paused = true;
  }

  public resume(): void {
    if (!this._paused) {
      return;
    }
    this._paused = false;
    if (this._pendingCount > 0 && this._activeCount < this._concurrency) {
      this._drainNext();
    }
  }

  public clear(reason?: unknown): void {
    if (this._queue.isEmpty) {
      return;
    }

    const clearReason = reason !== undefined ? reason : createDefaultClearError();

    while (!this._queue.isEmpty) {
      const slot = this._queue.popFront()!;
      if (!slot.cancelled) {
        slot.cancelled = true;
        if (slot.signal !== undefined && slot.onAbort !== undefined) {
          slot.signal.removeEventListener('abort', slot.onAbort);
        }
        const rejectFn = slot.reject;
        this._releaseSlot(slot);
        rejectFn?.(clearReason);
      } else {
        this._releaseSlot(slot);
      }
    }

    this._pendingCount = 0;
    this._notifyIfEmptyOrIdle();
  }

  public onEmpty(): Promise<void> {
    if (this._pendingCount === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      if (this._emptyWaiters === undefined) {
        this._emptyWaiters = [];
      }
      this._emptyWaiters.push(resolve);
    });
  }

  public drain(): Promise<void> {
    if (this._activeCount === 0 && this._pendingCount === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      if (this._drainWaiters === undefined) {
        this._drainWaiters = [];
      }
      this._drainWaiters.push(resolve);
    });
  }
  private _acquireSlot(): TaskSlot {
    const recycled = this._freeList.pop();
    return recycled !== undefined ? recycled : new TaskSlot();
  }

  private _releaseSlot(slot: TaskSlot): void {
    slot.reset();
    if (this._freeList.length < this._maxPoolSize) {
      this._freeList.push(slot);
    }
  }

  private _runDirect<T>(fn: TaskFn<T>, signal: AbortSignalLike | undefined): Promise<T> {
    this._activeCount = (this._activeCount + 1) | 0;

    const controller = new AbortController();
    let onAbort: (() => void) | undefined;

    if (signal !== undefined) {
      onAbort = (): void => {
        controller.abort(getAbortReason(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }

    let rawPromise: Promise<T>;
    try {
      rawPromise = Promise.resolve(fn(controller.signal));
    } catch (syncError) {
      if (signal !== undefined && onAbort !== undefined) {
        signal.removeEventListener('abort', onAbort);
      }
      this._activeCount = (this._activeCount - 1) | 0;
      this._onTaskSettled();
      return Promise.reject(syncError);
    }

    return rawPromise.then(
      (value) => {
        if (signal !== undefined && onAbort !== undefined) {
          signal.removeEventListener('abort', onAbort);
        }
        this._activeCount = (this._activeCount - 1) | 0;
        this._onTaskSettled();
        return value;
      },
      (reason: unknown) => {
        if (signal !== undefined && onAbort !== undefined) {
          signal.removeEventListener('abort', onAbort);
        }
        this._activeCount = (this._activeCount - 1) | 0;
        this._onTaskSettled();
        throw reason;
      },
    );
  }

  private _drainNext(): void {
    if (this._draining) {
      return;
    }

    this._draining = true;

    try {
      while (!this._paused && this._activeCount < this._concurrency && !this._queue.isEmpty) {
        const slot = this._queue.popFront()!;

        if (slot.cancelled) {
          this._releaseSlot(slot);
          continue;
        }

        this._pendingCount = (this._pendingCount - 1) | 0;
        this._activeCount = (this._activeCount + 1) | 0;

        const fn = slot.fn!;
        const resolve = slot.resolve!;
        const reject = slot.reject!;
        const signal = slot.signal;
        const queueAbortHandler = slot.onAbort;

        if (signal !== undefined && queueAbortHandler !== undefined) {
          signal.removeEventListener('abort', queueAbortHandler);
        }

        // Recycle slot immediately once extracted so it can be reused while task runs
        this._releaseSlot(slot);

        if (this._pendingCount === 0) {
          this._flushEmptyWaiters();
        }

        const controller = new AbortController();
        let execAbortHandler: (() => void) | undefined;

        if (signal !== undefined) {
          if (signal.aborted) {
            controller.abort(getAbortReason(signal));
          } else {
            execAbortHandler = (): void => {
              controller.abort(getAbortReason(signal));
            };
            signal.addEventListener('abort', execAbortHandler, { once: true });
          }
        }

        let rawPromise: Promise<unknown>;
        try {
          rawPromise = Promise.resolve(fn(controller.signal));
        } catch (syncError) {
          if (signal !== undefined && execAbortHandler !== undefined) {
            signal.removeEventListener('abort', execAbortHandler);
          }
          this._activeCount = (this._activeCount - 1) | 0;
          reject(syncError);
          continue;
        }

        rawPromise.then(
          (value: unknown) => {
            if (signal !== undefined && execAbortHandler !== undefined) {
              signal.removeEventListener('abort', execAbortHandler);
            }
            this._activeCount = (this._activeCount - 1) | 0;
            resolve(value);
            this._onTaskSettled();
          },
          (reason: unknown) => {
            if (signal !== undefined && execAbortHandler !== undefined) {
              signal.removeEventListener('abort', execAbortHandler);
            }
            this._activeCount = (this._activeCount - 1) | 0;
            reject(reason);
            this._onTaskSettled();
          },
        );
      }
    } finally {
      this._draining = false;
      this._notifyIfEmptyOrIdle();
    }
  }

  private _onTaskSettled(): void {
    if (!this._paused && this._pendingCount > 0 && this._activeCount < this._concurrency) {
      this._drainNext();
    }
    this._notifyIfEmptyOrIdle();
  }

  private _notifyIfEmptyOrIdle(): void {
    if (this._pendingCount === 0) {
      this._flushEmptyWaiters();
      if (this._activeCount === 0) {
        this._flushDrainWaiters();
      }
    }
  }

  private _flushEmptyWaiters(): void {
    const waiters = this._emptyWaiters;
    if (waiters === undefined || waiters.length === 0) {
      return;
    }
    this._emptyWaiters = undefined;
    for (let i = 0; i < waiters.length; i++) {
      waiters[i]!();
    }
  }

  private _flushDrainWaiters(): void {
    const waiters = this._drainWaiters;
    if (waiters === undefined || waiters.length === 0) {
      return;
    }
    this._drainWaiters = undefined;
    for (let i = 0; i < waiters.length; i++) {
      waiters[i]!();
    }
  }
}

function validateConcurrency(value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly concurrency: number }>(
      `Expected concurrency to be a positive integer (>= 1), got ${value}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { concurrency: value },
      }
    );
  }
  return value;
}

function createDefaultClearError(): Error {
  return createAbortError('Task queue was cleared');
}

/**
 * Factory helper that instantiates a new {@link AsyncTaskQueue}.
 */
export function createAsyncTaskQueue(options?: IAsyncTaskQueueOptions): AsyncTaskQueue {
  return new AsyncTaskQueue(options);
}
