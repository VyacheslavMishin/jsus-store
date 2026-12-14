// src/async/with-timeout/with-timeout.ts

import type { ITimeoutOptions, TimeoutInput } from './interfaces';
import { TimeoutError } from '../errors';
import { getAbortReason, isAbortSignalLike, scheduleTimeout } from '../_internal';

const hasOwn = Object.prototype.hasOwnProperty;

/**
 * Races an asynchronous operation (`PromiseLike<T>` or factory `(signal: AbortSignal) => PromiseLike<T>`)
 * against a timeout of `ms` milliseconds.
 *
 * Edge-case guarantees:
 * - Pre-aborted external `signal`: rejects immediately without invoking the factory or scheduling timers.
 * - `ms <= 0` or `Number.isNaN(ms)`: times out immediately without invoking the factory or scheduling timers.
 * - `ms === Infinity`: skips timer allocation and awaits the operation (and optional external `signal`).
 * - `ms > 2_147_483_647`: safely chunks timers beyond the 32-bit signed integer limit.
 * - Always clears timers and detaches `signal` listeners upon settlement.
 *
 * @template T Type of the resolved operation value.
 */
export function withTimeout<T>(
  input: TimeoutInput<T>,
  ms: number,
  options?: Omit<ITimeoutOptions<never>, 'fallback'>,
): Promise<T>;

/**
 * Races an asynchronous operation against a timeout of `ms` milliseconds,
 * resolving with `options.fallback` if the timeout expires before completion.
 *
 * @template T Type of the resolved operation value.
 * @template F Type of the fallback value.
 */
export function withTimeout<T, F = T>(
  input: TimeoutInput<T>,
  ms: number,
  options: ITimeoutOptions<F> & { readonly fallback: F | (() => F | PromiseLike<F>) },
): Promise<T | F>;

export function withTimeout<T, F = never>(
  input: TimeoutInput<T>,
  ms: number,
  options?: ITimeoutOptions<F>,
): Promise<T | F> {
  const signal = options?.signal;
  const hasSignal = isAbortSignalLike(signal);
  const isFactory = typeof input === 'function';
  const hasFallback = options !== undefined && hasOwn.call(options, 'fallback');

  if (hasSignal && signal.aborted) {
    return Promise.reject(getAbortReason(signal));
  }

  if (ms <= 0 || Number.isNaN(ms)) {
    if (!isFactory && input !== null && (typeof input === 'object' || typeof input === 'function') && typeof input.then === 'function') {
      input.then(noop, noop);
    }
    if (hasFallback) {
      return resolveFallback(options.fallback as F | (() => F | PromiseLike<F>));
    }
    return Promise.reject(new TimeoutError(ms, options?.message));
  }

  const controller = isFactory ? new AbortController() : undefined;

  let targetPromise: PromiseLike<T>;
  try {
    targetPromise = isFactory ? input(controller!.signal) : input;
  } catch (err) {
    return Promise.reject(err);
  }

  if (ms === Infinity && !hasSignal) {
    return Promise.resolve(targetPromise);
  }

  return new Promise<T | F>((resolve, reject) => {
    let settled = false;
    let clearTimer: (() => void) | undefined;
    let onAbort: (() => void) | undefined;

    const cleanup = (): void => {
      if (clearTimer !== undefined) {
        clearTimer();
        clearTimer = undefined;
      }
      if (hasSignal && onAbort !== undefined) {
        signal.removeEventListener('abort', onAbort);
        onAbort = undefined;
      }
    };

    if (ms !== Infinity) {
      clearTimer = scheduleTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();

        const timeoutErr = new TimeoutError(ms, options?.message);
        if (controller !== undefined) {
          controller.abort(timeoutErr);
        }

        if (hasFallback) {
          resolve(resolveFallback(options.fallback as F | (() => F | PromiseLike<F>)));
        } else {
          reject(timeoutErr);
        }
      }, ms, options?.unref);
    }

    if (hasSignal) {
      onAbort = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();

        const reason = getAbortReason(signal);
        if (controller !== undefined) {
          controller.abort(reason);
        }
        reject(reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }

    targetPromise.then(
      (value) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(value);
      },
      (reason: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(reason);
      },
    );
  });
}

function resolveFallback<F>(fallback: F | (() => F | PromiseLike<F>)): Promise<F> {
  if (typeof fallback === 'function') {
    try {
      return Promise.resolve((fallback as () => F | PromiseLike<F>)());
    } catch (err) {
      return Promise.reject(err);
    }
  }
  return Promise.resolve(fallback);
}

function noop(): void {}
