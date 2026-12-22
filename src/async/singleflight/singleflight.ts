// src/async/singleflight/singleflight.ts

import type {
  ISingleflight,
  ISingleflightCallOptions,
  ISingleflightOptions,
  ISingleflightResult,
  SingleflightFn,
} from './interfaces';
import { getAbortReason, isAbortSignalLike } from '../_internal';

const DEFAULT_MAX_POOL_SIZE = 64;

/**
 * Monomorphic pooled record representing a single active deduplicated flight.
 * All fields are initialized deterministically in the constructor for a single V8 Hidden Class
 * and cleared upon return to `freeList` to prevent GC retention.
 *
 * Ownership token: a flight's own `promise` identifies it. Async callbacks (late producer
 * settlement, caller abort) compare `entry.promise` with the promise they were issued for and
 * become no-ops once the entry has been released and recycled for another flight.
 */
class FlightEntry<K, V> {
  public key: K | undefined;
  public promise: Promise<V> | undefined;
  public controller: AbortController | undefined;
  public waiters: number;
  public forgotten: boolean;

  constructor() {
    this.key = undefined;
    this.promise = undefined;
    this.controller = undefined;
    this.waiters = 0;
    this.forgotten = false;
  }

  public reset(): void {
    this.key = undefined;
    this.promise = undefined;
    this.controller = undefined;
    this.waiters = 0;
    this.forgotten = false;
  }
}

/**
 * Deduplicates concurrent asynchronous operations sharing the same key (`SameValueZero` equality).
 *
 * Uses a native `Map<K, FlightEntry<K, V>>` paired with a bounded `freeList` slot pool
 * to minimize heap allocations under burst traffic. Supports per-caller `AbortSignal`
 * cancellation (aborting the shared producer only when all waiters have cancelled)
 * and safe `forget(key)` / `clear()` detachment without race conditions.
 *
 * @template K Type of flight deduplication keys.
 * @template V Type of the resolved operation value.
 */
export class Singleflight<K, V> implements ISingleflight<K, V> {
  private readonly _flights: Map<K, FlightEntry<K, V>>;
  private readonly _freeList: FlightEntry<K, V>[];
  private readonly _maxPoolSize: number;

  constructor(options?: ISingleflightOptions) {
    this._flights = new Map<K, FlightEntry<K, V>>();
    this._freeList = [];
    const rawPoolSize = options?.maxPoolSize ?? DEFAULT_MAX_POOL_SIZE;
    this._maxPoolSize = rawPoolSize > 0 ? rawPoolSize | 0 : 0;
  }

  public get size(): number {
    return this._flights.size;
  }

  public get isEmpty(): boolean {
    return this._flights.size === 0;
  }

  public has(key: K): boolean {
    return this._flights.has(key);
  }

  public do(key: K, fn: SingleflightFn<V>, options?: ISingleflightCallOptions): Promise<V> {
    return this._execute(key, fn, options, false);
  }

  public doWithStats(
    key: K,
    fn: SingleflightFn<V>,
    options?: ISingleflightCallOptions,
  ): Promise<ISingleflightResult<V>> {
    return this._execute(key, fn, options, true);
  }

  public forget(key: K): boolean {
    const entry = this._flights.get(key);
    if (entry === undefined) {
      return false;
    }
    entry.forgotten = true;
    this._flights.delete(key);
    return true;
  }

  public clear(): void {
    if (this._flights.size === 0) {
      return;
    }
    for (const entry of this._flights.values()) {
      entry.forgotten = true;
    }
    this._flights.clear();
  }

  private _acquireEntry(): FlightEntry<K, V> {
    const recycled = this._freeList.pop();
    return recycled !== undefined ? recycled : new FlightEntry<K, V>();
  }

  private _releaseEntry(entry: FlightEntry<K, V>): void {
    entry.reset();
    if (this._freeList.length < this._maxPoolSize) {
      this._freeList.push(entry);
    }
  }

  /**
   * Ends a flight exactly once: unregisters its key (unless already detached via `forget`/`clear`)
   * and returns the entry to the pool. `reset()` clears `promise`, which invalidates every
   * callback still holding the old flight promise as its ownership token.
   */
  private _finishFlight(entry: FlightEntry<K, V>, key: K): void {
    if (!entry.forgotten) {
      this._flights.delete(key);
    }
    this._releaseEntry(entry);
  }

  private _execute(
    key: K,
    fn: SingleflightFn<V>,
    options: ISingleflightCallOptions | undefined,
    withStats: false,
  ): Promise<V>;
  private _execute(
    key: K,
    fn: SingleflightFn<V>,
    options: ISingleflightCallOptions | undefined,
    withStats: true,
  ): Promise<ISingleflightResult<V>>;
  private _execute(
    key: K,
    fn: SingleflightFn<V>,
    options: ISingleflightCallOptions | undefined,
    withStats: boolean,
  ): Promise<V | ISingleflightResult<V>> {
    const signal = options?.signal;
    const hasSignal = isAbortSignalLike(signal);

    if (hasSignal && signal.aborted) {
      return Promise.reject(getAbortReason(signal));
    }

    let entry = this._flights.get(key);
    const shared = entry !== undefined;

    if (!shared) {
      entry = this._acquireEntry();
      const controller = new AbortController();
      entry.key = key;
      entry.controller = controller;
      entry.waiters = 1;
      entry.forgotten = false;

      this._flights.set(key, entry);

      const currentEntry = entry;

      let rawPromise: Promise<V>;
      try {
        rawPromise = Promise.resolve(fn(controller.signal));
      } catch (syncError) {
        // No caller or callback has observed this entry yet: release it directly.
        this._finishFlight(currentEntry, key);
        return Promise.reject(syncError);
      }

      const flightPromise: Promise<V> = rawPromise.then(
        (value) => {
          if (currentEntry.promise === flightPromise) {
            this._finishFlight(currentEntry, key);
          }
          return value;
        },
        (reason: unknown) => {
          if (currentEntry.promise === flightPromise) {
            this._finishFlight(currentEntry, key);
          }
          throw reason;
        },
      );

      currentEntry.promise = flightPromise;
    } else {
      entry!.waiters = (entry!.waiters + 1) | 0;
    }

    const activeEntry = entry!;
    const basePromise = activeEntry.promise!;

    if (!hasSignal) {
      if (!withStats) {
        return basePromise;
      }
      return basePromise.then((value) => ({ value, shared }));
    }

    return new Promise<V | ISingleflightResult<V>>((resolve, reject) => {
      let callerDone = false;

      const onAbort = (): void => {
        if (callerDone) {
          return;
        }
        callerDone = true;

        if (activeEntry.promise === basePromise) {
          activeEntry.waiters = (activeEntry.waiters - 1) | 0;
          if (activeEntry.waiters <= 0) {
            const ctrl = activeEntry.controller;
            this._finishFlight(activeEntry, key);
            ctrl?.abort(getAbortReason(signal));
          }
        }

        reject(getAbortReason(signal));
      };

      signal.addEventListener('abort', onAbort, { once: true });

      basePromise.then(
        (value) => {
          if (callerDone) {
            return;
          }
          callerDone = true;
          signal.removeEventListener('abort', onAbort);
          resolve(withStats ? { value, shared } : value);
        },
        (reason: unknown) => {
          if (callerDone) {
            return;
          }
          callerDone = true;
          signal.removeEventListener('abort', onAbort);
          reject(reason);
        },
      );
    });
  }
}

/**
 * Factory helper that instantiates a new {@link Singleflight} coordinator.
 *
 * @template K Type of flight deduplication keys.
 * @template V Type of the resolved operation value.
 */
export function createSingleflight<K, V>(options?: ISingleflightOptions): Singleflight<K, V> {
  return new Singleflight<K, V>(options);
}
