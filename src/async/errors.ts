// src/async/errors.ts

export class TimeoutError extends Error {
  public override readonly name = 'TimeoutError' as const;
  public readonly code = 'ERR_TIMEOUT' as const;
  public readonly timeoutMs: number;
  public override readonly cause?: unknown;

  constructor(timeoutMs: number, message?: string, cause?: unknown) {
    super(message ?? `Operation timed out after ${timeoutMs}ms`);
    this.timeoutMs = timeoutMs;
    this.cause = cause;
  }
}

export function isTimeoutError(error: unknown): error is TimeoutError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_TIMEOUT' &&
    (error as { name?: unknown }).name === 'TimeoutError'
  );
}
