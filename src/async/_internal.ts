// src/async/_internal.ts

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

export function getAbortReason(signal: AbortSignalLike): unknown {
  if (signal.reason !== undefined) {
    return signal.reason;
  }
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

export function tryUnrefTimer(timer: unknown): void {
  if (timer !== null && typeof timer === 'object' && typeof (timer as UnrefableTimer).unref === 'function') {
    (timer as UnrefableTimer).unref!();
  }
}
