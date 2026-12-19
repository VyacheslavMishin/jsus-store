// src/async/errors.ts

import { isStdError, StdError } from '../errors';

export class TimeoutError extends StdError<'ERR_TIMEOUT', { readonly timeoutMs: number }> {
  public override readonly name = 'TimeoutError' as const;
  public override readonly code = 'ERR_TIMEOUT' as const;
  public readonly timeoutMs: number;

  constructor(timeoutMs: number, message?: string, cause?: unknown) {
    super(message ?? `Operation timed out after ${timeoutMs}ms`, {
      code: 'ERR_TIMEOUT',
      context: { timeoutMs },
      cause,
    });
    this.timeoutMs = timeoutMs;
  }
}

export function isTimeoutError(error: unknown): error is TimeoutError {
  return isStdError(error, 'ERR_TIMEOUT') && error.name === 'TimeoutError';
}

export class QueueFullError extends StdError<'ERR_QUEUE_FULL', { readonly maxQueueSize: number }> {
  public override readonly name = 'QueueFullError' as const;
  public override readonly code = 'ERR_QUEUE_FULL' as const;
  public readonly maxQueueSize: number;

  constructor(maxQueueSize: number, message?: string, cause?: unknown) {
    super(message ?? `Task queue capacity exceeded (maxQueueSize=${maxQueueSize})`, {
      code: 'ERR_QUEUE_FULL',
      context: { maxQueueSize },
      cause,
    });
    this.maxQueueSize = maxQueueSize;
  }
}

export function isQueueFullError(error: unknown): error is QueueFullError {
  return isStdError(error, 'ERR_QUEUE_FULL') && error.name === 'QueueFullError';
}

export class ChannelFullError extends StdError<'ERR_CHANNEL_FULL', { readonly capacity: number }> {
  public override readonly name = 'ChannelFullError' as const;
  public override readonly code = 'ERR_CHANNEL_FULL' as const;
  public readonly capacity: number;

  constructor(capacity: number, message?: string, cause?: unknown) {
    super(message ?? `Async channel capacity exceeded (capacity=${capacity})`, {
      code: 'ERR_CHANNEL_FULL',
      context: { capacity },
      cause,
    });
    this.capacity = capacity;
  }
}

export function isChannelFullError(error: unknown): error is ChannelFullError {
  return isStdError(error, 'ERR_CHANNEL_FULL') && error.name === 'ChannelFullError';
}

export class ChannelClosedError extends StdError<'ERR_CHANNEL_CLOSED'> {
  public override readonly name = 'ChannelClosedError' as const;
  public override readonly code = 'ERR_CHANNEL_CLOSED' as const;

  constructor(message?: string, cause?: unknown) {
    super(message ?? 'Cannot send to a closed async channel', {
      code: 'ERR_CHANNEL_CLOSED',
      cause,
    });
  }
}

export function isChannelClosedError(error: unknown): error is ChannelClosedError {
  return isStdError(error, 'ERR_CHANNEL_CLOSED') && error.name === 'ChannelClosedError';
}

export class BatcherClosedError extends StdError<'ERR_BATCHER_CLOSED'> {
  public override readonly name = 'BatcherClosedError' as const;
  public override readonly code = 'ERR_BATCHER_CLOSED' as const;

  constructor(message?: string, cause?: unknown) {
    super(message ?? 'Cannot enqueue items into a closed request batcher', {
      code: 'ERR_BATCHER_CLOSED',
      cause,
    });
  }
}

export function isBatcherClosedError(error: unknown): error is BatcherClosedError {
  return isStdError(error, 'ERR_BATCHER_CLOSED') && error.name === 'BatcherClosedError';
}

export class NetworkHttpError extends StdError<
  'ERR_HTTP_STATUS',
  {
    readonly status: number;
    readonly statusText: string;
    readonly url: string;
    readonly retryAfterMs?: number;
  }
> {
  public override readonly name = 'NetworkHttpError' as const;
  public override readonly code = 'ERR_HTTP_STATUS' as const;
  public readonly status: number;
  public readonly statusText: string;
  public readonly url: string;
  public readonly retryAfterMs?: number;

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
      `HTTP request failed with status ${status}${statusText ? ` (${statusText})` : ''} for ${url}`,
      {
        code: 'ERR_HTTP_STATUS',
        context: { status, statusText, url, retryAfterMs },
        cause,
      }
    );
    this.status = status;
    this.statusText = statusText;
    this.url = url;
    this.retryAfterMs = retryAfterMs;
  }
}

export function isNetworkHttpError(error: unknown): error is NetworkHttpError {
  return isStdError(error, 'ERR_HTTP_STATUS') && error.name === 'NetworkHttpError';
}
export class MaxRetriesExceededError extends StdError<
  'ERR_MAX_RETRIES',
  { readonly attempts: number }
> {
  public override readonly name = 'MaxRetriesExceededError' as const;
  public override readonly code = 'ERR_MAX_RETRIES' as const;
  public readonly attempts: number;

  constructor(attempts: number, message?: string, cause?: unknown) {
    super(message ?? `Maximum reconnection attempts exceeded (attempts=${attempts})`, {
      code: 'ERR_MAX_RETRIES',
      context: { attempts },
      cause,
    });
    this.attempts = attempts;
  }
}

export function isMaxRetriesExceededError(error: unknown): error is MaxRetriesExceededError {
  return isStdError(error, 'ERR_MAX_RETRIES') && error.name === 'MaxRetriesExceededError';
}

export class EventSourceClosedError extends StdError<'ERR_EVENT_SOURCE_CLOSED'> {
  public override readonly name = 'EventSourceClosedError' as const;
  public override readonly code = 'ERR_EVENT_SOURCE_CLOSED' as const;

  constructor(message?: string, cause?: unknown) {
    super(message ?? 'EventSource connection is closed', {
      code: 'ERR_EVENT_SOURCE_CLOSED',
      cause,
    });
  }
}

export function isEventSourceClosedError(error: unknown): error is EventSourceClosedError {
  return isStdError(error, 'ERR_EVENT_SOURCE_CLOSED') && error.name === 'EventSourceClosedError';
}

export class EventSourceParseError extends StdError<
  'ERR_EVENT_SOURCE_PARSE',
  { readonly eventType: string; readonly rawData: string }
> {
  public override readonly name = 'EventSourceParseError' as const;
  public override readonly code = 'ERR_EVENT_SOURCE_PARSE' as const;
  public readonly eventType: string;
  public readonly rawData: string;

  constructor(eventType: string, rawData: string, message?: string, cause?: unknown) {
    super(message ?? `Failed to deserialize SSE payload for event "${eventType}"`, {
      code: 'ERR_EVENT_SOURCE_PARSE',
      context: { eventType, rawData },
      cause,
    });
    this.eventType = eventType;
    this.rawData = rawData;
  }
}

export function isEventSourceParseError(error: unknown): error is EventSourceParseError {
  return isStdError(error, 'ERR_EVENT_SOURCE_PARSE') && error.name === 'EventSourceParseError';
}

export class WebSocketClosedError extends StdError<
  'ERR_WS_CLOSED',
  { readonly closeCode?: number; readonly closeReason?: string }
> {
  public override readonly name = 'WebSocketClosedError' as const;
  public override readonly code = 'ERR_WS_CLOSED' as const;
  public readonly closeCode?: number;
  public readonly closeReason?: string;

  constructor(closeCode?: number, closeReason?: string, message?: string, cause?: unknown) {
    super(
      message ??
      (closeCode !== undefined
        ? `WebSocket connection is closed (code=${closeCode}${closeReason ? `, reason="${closeReason}"` : ''})`
        : 'WebSocket connection is closed'),
      {
        code: 'ERR_WS_CLOSED',
        context: { closeCode, closeReason },
        cause,
      }
    );
    this.closeCode = closeCode;
    this.closeReason = closeReason;
  }
}

export function isWebSocketClosedError(error: unknown): error is WebSocketClosedError {
  return isStdError(error, 'ERR_WS_CLOSED') && error.name === 'WebSocketClosedError';
}

export class WebSocketQueueFullError extends StdError<
  'ERR_WS_QUEUE_FULL',
  { readonly maxQueueSize: number }
> {
  public override readonly name = 'WebSocketQueueFullError' as const;
  public override readonly code = 'ERR_WS_QUEUE_FULL' as const;
  public readonly maxQueueSize: number;

  constructor(maxQueueSize: number, message?: string, cause?: unknown) {
    super(message ?? `WebSocket offline queue capacity exceeded (maxQueueSize=${maxQueueSize})`, {
      code: 'ERR_WS_QUEUE_FULL',
      context: { maxQueueSize },
      cause,
    });
    this.maxQueueSize = maxQueueSize;
  }
}

export function isWebSocketQueueFullError(error: unknown): error is WebSocketQueueFullError {
  return isStdError(error, 'ERR_WS_QUEUE_FULL') && error.name === 'WebSocketQueueFullError';
}

export class WebSocketParseError extends StdError<
  'ERR_WS_PARSE',
  { readonly rawData: unknown }
> {
  public override readonly name = 'WebSocketParseError' as const;
  public override readonly code = 'ERR_WS_PARSE' as const;
  public readonly rawData: unknown;

  constructor(rawData: unknown, message?: string, cause?: unknown) {
    super(message ?? 'Failed to deserialize WebSocket message payload', {
      code: 'ERR_WS_PARSE',
      context: { rawData },
      cause,
    });
    this.rawData = rawData;
  }
}

export function isWebSocketParseError(error: unknown): error is WebSocketParseError {
  return isStdError(error, 'ERR_WS_PARSE') && error.name === 'WebSocketParseError';
}
