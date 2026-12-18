// src/network/event-source/index.ts

export type {
  IStdEventSource,
  SseBufferOverflowStrategy,
  SseErrorContext,
  SseErrorPhase,
  SseEvent,
  SseEventHandler,
  SseFetchFn,
  SseFetchInit,
  SseHeadersLike,
  SseJitterStrategy,
  SseReadableStreamLike,
  SseReadableStreamReaderLike,
  SseReconnectContext,
  SseReconnectOverride,
  SseRequestCredentials,
  SseResponseLike,
  SseStatus,
  SseTransport,
  SseTransportCallbacks,
  SseTransportConnectParams,
  SseTransportMode,
  SseWaitForEventOptions,
  StdEventSourceOptions,
} from './interfaces';

export {
  EventSourceClosedError,
  EventSourceParseError,
  MaxRetriesExceededError,
  NetworkHttpError,
  TimeoutError,
  isEventSourceClosedError,
  isEventSourceParseError,
  isMaxRetriesExceededError,
  isNetworkHttpError,
  isTimeoutError,
} from '../../async/errors';

export { SseParser } from './parser';
export type { SseParserSink } from './parser';

export {
  FetchSseTransport,
  NativeEventSourceTransport,
  parseRetryAfterMs,
  resolveTransport,
} from './transports';

export {
  StdEventSource,
  createJsonEventSource,
  createStdEventSource,
} from './event-source';
