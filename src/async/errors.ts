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

export class NetworkHttpError extends Error {
  public override readonly name = 'NetworkHttpError' as const;
  public readonly code = 'ERR_HTTP_STATUS' as const;
  public readonly status: number;
  public readonly statusText: string;
  public readonly url: string;
  public readonly retryAfterMs?: number;
  public override readonly cause?: unknown;

  constructor(
    status: number,
    statusText: string,
    url: string,
    retryAfterMs?: number,
    message?: string,
    cause?: unknown
  ) {
    super(
      message ??
      `HTTP request failed with status ${status}${statusText ? ` (${statusText})` : ''} for ${url}`
    );
    this.status = status;
    this.statusText = statusText;
    this.url = url;
    this.retryAfterMs = retryAfterMs;
    this.cause = cause;
  }
}

export function isNetworkHttpError(error: unknown): error is NetworkHttpError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_HTTP_STATUS' &&
    (error as { name?: unknown }).name === 'NetworkHttpError'
  );
}
export class MaxRetriesExceededError extends Error {
  public override readonly name = 'MaxRetriesExceededError' as const;
  public readonly code = 'ERR_MAX_RETRIES' as const;
  public readonly attempts: number;
  public override readonly cause?: unknown;

  constructor(attempts: number, message?: string, cause?: unknown) {
    super(message ?? `Maximum reconnection attempts exceeded (attempts=${attempts})`);
    this.attempts = attempts;
    this.cause = cause;
  }
}

export function isMaxRetriesExceededError(error: unknown): error is MaxRetriesExceededError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_MAX_RETRIES' &&
    (error as { name?: unknown }).name === 'MaxRetriesExceededError'
  );
}

export class EventSourceClosedError extends Error {
  public override readonly name = 'EventSourceClosedError' as const;
  public readonly code = 'ERR_EVENT_SOURCE_CLOSED' as const;
  public override readonly cause?: unknown;

  constructor(message?: string, cause?: unknown) {
    super(message ?? 'EventSource connection is closed');
    this.cause = cause;
  }
}

export function isEventSourceClosedError(error: unknown): error is EventSourceClosedError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_EVENT_SOURCE_CLOSED' &&
    (error as { name?: unknown }).name === 'EventSourceClosedError'
  );
}

export class EventSourceParseError extends Error {
  public override readonly name = 'EventSourceParseError' as const;
  public readonly code = 'ERR_EVENT_SOURCE_PARSE' as const;
  public readonly eventType: string;
  public readonly rawData: string;
  public override readonly cause?: unknown;

  constructor(eventType: string, rawData: string, message?: string, cause?: unknown) {
    super(message ?? `Failed to deserialize SSE payload for event "${eventType}"`);
    this.eventType = eventType;
    this.rawData = rawData;
    this.cause = cause;
  }
}

export function isEventSourceParseError(error: unknown): error is EventSourceParseError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_EVENT_SOURCE_PARSE' &&
    (error as { name?: unknown }).name === 'EventSourceParseError'
  );
}

export class WebSocketClosedError extends Error {
  public override readonly name = 'WebSocketClosedError' as const;
  public readonly code = 'ERR_WS_CLOSED' as const;
  public readonly closeCode?: number;
  public readonly closeReason?: string;
  public override readonly cause?: unknown;

  constructor(closeCode?: number, closeReason?: string, message?: string, cause?: unknown) {
    super(
      message ??
      (closeCode !== undefined
        ? `WebSocket connection is closed (code=${closeCode}${closeReason ? `, reason="${closeReason}"` : ''})`
        : 'WebSocket connection is closed')
    );
    this.closeCode = closeCode;
    this.closeReason = closeReason;
    this.cause = cause;
  }
}

export function isWebSocketClosedError(error: unknown): error is WebSocketClosedError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_WS_CLOSED' &&
    (error as { name?: unknown }).name === 'WebSocketClosedError'
  );
}

export class WebSocketQueueFullError extends Error {
  public override readonly name = 'WebSocketQueueFullError' as const;
  public readonly code = 'ERR_WS_QUEUE_FULL' as const;
  public readonly maxQueueSize: number;
  public override readonly cause?: unknown;

  constructor(maxQueueSize: number, message?: string, cause?: unknown) {
    super(message ?? `WebSocket offline queue capacity exceeded (maxQueueSize=${maxQueueSize})`);
    this.maxQueueSize = maxQueueSize;
    this.cause = cause;
  }
}

export function isWebSocketQueueFullError(error: unknown): error is WebSocketQueueFullError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_WS_QUEUE_FULL' &&
    (error as { name?: unknown }).name === 'WebSocketQueueFullError'
  );
}

export class WebSocketParseError extends Error {
  public override readonly name = 'WebSocketParseError' as const;
  public readonly code = 'ERR_WS_PARSE' as const;
  public readonly rawData: unknown;
  public override readonly cause?: unknown;

  constructor(rawData: unknown, message?: string, cause?: unknown) {
    super(message ?? 'Failed to deserialize WebSocket message payload');
    this.rawData = rawData;
    this.cause = cause;
  }
}

export function isWebSocketParseError(error: unknown): error is WebSocketParseError {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'ERR_WS_PARSE' &&
    (error as { name?: unknown }).name === 'WebSocketParseError'
  );
}
