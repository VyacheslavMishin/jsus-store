// src/async/deferred/deferred.ts

import type { DeferredStatus, IDeferred, IDeferredOptions } from './interfaces';
import { getAbortReason, isAbortSignalLike } from '../_internal';

/**
 * Monomorphic external handle for settling a `Promise<T>` outside its executor.
 *
 * Initializes all fields deterministically in the constructor to maintain a single
 * V8 Hidden Class. Automatically detaches any attached `AbortSignal` listener upon
 * first settlement to prevent memory leaks on long-lived signals.
 *
 * @template T Type of the resolved value.
 */
export class Deferred<T> implements IDeferred<T> {
  public readonly promise: Promise<T>;
  public readonly resolve: (value: T | PromiseLike<T>) => void;
  public readonly reject: (reason?: unknown) => void;
  private _status: DeferredStatus;

  constructor(options?: IDeferredOptions) {
    this._status = 'pending';

    let rawResolve!: (value: T | PromiseLike<T>) => void;
    let rawReject!: (reason?: unknown) => void;

    this.promise = new Promise<T>((res, rej) => {
      rawResolve = res;
      rawReject = rej;
    });

    const signal = options?.signal;
    const hasSignal = isAbortSignalLike(signal);

    if (hasSignal && signal.aborted) {
      this._status = 'rejected';
      this.resolve = noop;
      this.reject = noop;
      rawReject(getAbortReason(signal));
      return;
    }

    let onAbort: (() => void) | undefined;

    const cleanup = (): void => {
      if (hasSignal && onAbort !== undefined) {
        signal.removeEventListener('abort', onAbort);
        onAbort = undefined;
      }
    };

    this.resolve = (value: T | PromiseLike<T>): void => {
      if (this._status !== 'pending') {
        return;
      }
      this._status = 'fulfilled';
      cleanup();
      rawResolve(value);
    };

    this.reject = (reason?: unknown): void => {
      if (this._status !== 'pending') {
        return;
      }
      this._status = 'rejected';
      cleanup();
      rawReject(reason);
    };

    if (hasSignal) {
      onAbort = (): void => {
        this.reject(getAbortReason(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  public get status(): DeferredStatus {
    return this._status;
  }

  public get isSettled(): boolean {
    return this._status !== 'pending';
  }
}

function noop(): void {}

/**
 * Factory helper that instantiates a new {@link Deferred} handle.
 *
 * @template T Type of the resolved value.
 */
export function createDeferred<T>(options?: IDeferredOptions): Deferred<T> {
  return new Deferred<T>(options);
}
