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

export class QueueFullError extends Error {
  public override readonly name = 'QueueFullError' as const;
  public readonly code = 'ERR_QUEUE_FULL' as const;
  public readonly maxQueueSize: number;
  public override readonly cause?: unknown;

  constructor(maxQueueSize: number, message?: string, cause?: unknown) {
    super(message ?? `Task queue capacity exceeded (maxQueueSize=${maxQueueSize})`);
    this.maxQueueSize = maxQueueSize;
    this.cause = cause;
  }
}

export function isQueueFullError(error: unknown): error is QueueFullError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_QUEUE_FULL' &&
    (error as { name?: unknown }).name === 'QueueFullError'
  );
}

export class ChannelFullError extends Error {
  public override readonly name = 'ChannelFullError' as const;
  public readonly code = 'ERR_CHANNEL_FULL' as const;
  public readonly capacity: number;
  public override readonly cause?: unknown;

  constructor(capacity: number, message?: string, cause?: unknown) {
    super(message ?? `Async channel capacity exceeded (capacity=${capacity})`);
    this.capacity = capacity;
    this.cause = cause;
  }
}

export function isChannelFullError(error: unknown): error is ChannelFullError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_CHANNEL_FULL' &&
    (error as { name?: unknown }).name === 'ChannelFullError'
  );
}

export class ChannelClosedError extends Error {
  public override readonly name = 'ChannelClosedError' as const;
  public readonly code = 'ERR_CHANNEL_CLOSED' as const;
  public override readonly cause?: unknown;

  constructor(message?: string, cause?: unknown) {
    super(message ?? 'Cannot send to a closed async channel');
    this.cause = cause;
  }
}

export function isChannelClosedError(error: unknown): error is ChannelClosedError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_CHANNEL_CLOSED' &&
    (error as { name?: unknown }).name === 'ChannelClosedError'
  );
}

export class BatcherClosedError extends Error {
  public override readonly name = 'BatcherClosedError' as const;
  public readonly code = 'ERR_BATCHER_CLOSED' as const;
  public override readonly cause?: unknown;

  constructor(message?: string, cause?: unknown) {
    super(message ?? 'Cannot enqueue items into a closed request batcher');
    this.cause = cause;
  }
}

export function isBatcherClosedError(error: unknown): error is BatcherClosedError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_BATCHER_CLOSED' &&
    (error as { name?: unknown }).name === 'BatcherClosedError'
  );
}
