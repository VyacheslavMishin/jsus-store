// src/async/_internal.ts

import { StdError } from '../errors';

export const MAX_TIMER_MS = 2_147_483_647;

export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

export interface UnrefableTimer {
  unref?: () => void;
}

export function isAbortSignalLike(value: unknown): value is AbortSignalLike {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { aborted?: unknown }).aborted === 'boolean' &&
    typeof (value as { addEventListener?: unknown }).addEventListener === 'function' &&
    typeof (value as { removeEventListener?: unknown }).removeEventListener === 'function'
  );
}

export function createAbortError(message = 'The operation was aborted'): StdError<'ERR_ABORTED'> {
  const error = new StdError<'ERR_ABORTED'>(message, { code: 'ERR_ABORTED' });
  (error as { name: string }).name = 'AbortError';
  return error;
}

export function getAbortReason(signal: AbortSignalLike): unknown {
  if (signal.reason !== undefined) {
    return signal.reason;
  }
  return createAbortError();
}

export function tryUnrefTimer(timer: unknown): void {
  if (timer !== null && typeof timer === 'object' && typeof (timer as UnrefableTimer).unref === 'function') {
    (timer as UnrefableTimer).unref!();
  }
}

export function scheduleTimeout(callback: () => void, ms: number, unref?: boolean): () => void {
  if (ms <= MAX_TIMER_MS) {
    const timer = globalThis.setTimeout(callback, ms);
    if (unref === true) {
      tryUnrefTimer(timer);
    }
    return () => {
      globalThis.clearTimeout(timer);
    };
  }

  const deadline = Date.now() + ms;
  let cancelled = false;
  let currentTimer: unknown;

  const step = (): void => {
    if (cancelled) {
      return;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      callback();
      return;
    }
    const delay = remaining > MAX_TIMER_MS ? MAX_TIMER_MS : remaining;
    currentTimer = globalThis.setTimeout(step, delay);
    if (unref === true) {
      tryUnrefTimer(currentTimer);
    }
  };

  currentTimer = globalThis.setTimeout(step, MAX_TIMER_MS);
  if (unref === true) {
    tryUnrefTimer(currentTimer);
  }

  return () => {
    cancelled = true;
    globalThis.clearTimeout(currentTimer as ReturnType<typeof globalThis.setTimeout>);
  };
}
