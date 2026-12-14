// src/async/sleep/sleep.ts

import type { ISleepOptions } from './interfaces';
import { getAbortReason, isAbortSignalLike, scheduleTimeout } from '../_internal';

/**
 * Suspends asynchronous execution for `ms` milliseconds and resolves with `options.value`
 * (or `undefined` when omitted).
 *
 * Edge-case guarantees:
 * - Pre-aborted `signal`: settles immediately via microtask without allocating a timer.
 * - `ms <= 0` or `Number.isNaN(ms)`: settles immediately via microtask (`0` timer handles).
 * - `ms === Infinity`: avoids 32-bit `setTimeout` overflow and waits indefinitely until `signal` aborts.
 * - `ms > 2_147_483_647`: safely chunks timers beyond the 32-bit signed integer limit without drift.
 * - Always clears the underlying timer and detaches `signal` listeners on settlement.
 *
 * @template T Type of the resolved value (`void` by default).
 */
export function sleep<T = void>(ms: number, options?: ISleepOptions<T>): Promise<T> {
  const signal = options?.signal;
  const hasSignal = isAbortSignalLike(signal);
  const value = options?.value as T;
  const rejectOnAbort = options?.rejectOnAbort !== false;

  if (hasSignal && signal.aborted) {
    return rejectOnAbort ? Promise.reject(getAbortReason(signal)) : Promise.resolve(value);
  }

  if (ms <= 0 || Number.isNaN(ms)) {
    return Promise.resolve(value);
  }

  if (ms === Infinity) {
    if (!hasSignal) {
      return new Promise<T>(noop);
    }

    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        if (rejectOnAbort) {
          reject(getAbortReason(signal));
        } else {
          resolve(value);
        }
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  return new Promise<T>((resolve, reject) => {
    let onAbort: (() => void) | undefined;

    const clearTimer = scheduleTimeout(() => {
      if (hasSignal && onAbort !== undefined) {
        signal.removeEventListener('abort', onAbort);
        onAbort = undefined;
      }
      resolve(value);
    }, ms, options?.unref);

    if (hasSignal) {
      onAbort = (): void => {
        clearTimer();
        onAbort = undefined;
        if (rejectOnAbort) {
          reject(getAbortReason(signal));
        } else {
          resolve(value);
        }
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function noop(): void {}
