// src/network/event-source/interfaces.ts (Part 1/3)

import type { AbortSignalLike } from '../../async/_internal';

/**
 * Lifecycle connection states of {@link IStdEventSource}.
 *
 * - `'connecting'`: Initial connection attempt is in progress.
 * - `'open'`: Stream is connected and actively receiving events.
 * - `'reconnecting'`: Connection dropped or timed out; waiting or attempting to re-establish stream.
 * - `'closed'`: Permanently closed via {@link IStdEventSource.close}, external {@link AbortSignalLike}, or fatal error.
 */
export type SseStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

/**
 * Built-in underlying transport mode for {@link IStdEventSource}.
 *
 * - `'auto'`: Uses `'fetch'` when `globalThis.fetch` is available, falling back to `'native'`.
 * - `'fetch'`: Uses `fetch` + `ReadableStream` with full HTTP header/method/body support and custom SSE parser.
 * - `'native'`: Uses `globalThis.EventSource` (supports browser `withCredentials` cookies; ignores custom headers/method/body).
 */
export type SseTransportMode = 'auto' | 'fetch' | 'native';

/**
 * Backoff jitter strategy applied when scheduling reconnection delays.
 *
 * - `'full'`: Uniform random delay in `[0, currentBackoffMs]` (prevents thundering herd).
 * - `'none'`: Deterministic exponential backoff delay `currentBackoffMs`.
 */
export type SseJitterStrategy = 'full' | 'none';

/**
 * Overflow policy for the internal async channel backing {@link IStdEventSource} async iteration.
 */
export type SseBufferOverflowStrategy = 'block' | 'dropOldest' | 'dropNewest' | 'reject';

/**
 * Phase of the connection lifecycle where an error occurred.
 */
export type SseErrorPhase = 'connect' | 'stream' | 'parse' | 'listener' | 'reconnect';

/**
 * Cross-runtime HTTP credentials policy matching the Fetch API specification.
 */
export type SseRequestCredentials = 'include' | 'omit' | 'same-origin';

/**
 * Minimal structural HTTP headers contract agnostic of DOM or Node.js lib types.
 */
export interface SseHeadersLike {
  get(name: string): string | null;
}

/**
 * Minimal structural `ReadableStreamDefaultReader` contract for byte chunks.
 */
export interface SseReadableStreamReaderLike {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(reason?: unknown): Promise<unknown>;
  releaseLock(): void;
}

/**
 * Minimal structural `ReadableStream` contract for response bodies.
 */
export interface SseReadableStreamLike {
  getReader(): SseReadableStreamReaderLike;
}

/**
 * Minimal structural Fetch `Response` contract agnostic of DOM or `@types/node`.
 */
export interface SseResponseLike {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly headers: SseHeadersLike;
  readonly body: SseReadableStreamLike | null;
}

/**
 * Request initialization object passed to {@link SseFetchFn}.
 */
export interface SseFetchInit {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
  readonly credentials?: SseRequestCredentials;
  readonly signal?: AbortSignal;
}

/**
 * Runtime-agnostic `fetch` function signature compatible with native `globalThis.fetch` and custom mocks.
 */
export type SseFetchFn = (url: string, init?: SseFetchInit) => PromiseLike<SseResponseLike>;

/**
 * Parsed Server-Sent Event dispatched to listeners and async iterators.
 *
 * @template T - Deserialized payload type (defaults to `string`).
 */
export interface SseEvent<T = string> {
  /**
   * Event type name from the SSE `event:` field.
   *
   * @default 'message'
   */
  readonly type: string;

  /**
   * Deserialized event payload from the SSE `data:` field(s).
   */
  readonly data: T;

  /**
   * Last seen event identifier (`id:` field) at the moment this event was dispatched.
   * Empty string `""` if no `id:` has been received yet or if it was reset.
   */
  readonly lastEventId: string;

  /**
   * Origin or request URL associated with the event source.
   */
  readonly origin: string;
}

/**
 * Callback signature for handling incoming {@link SseEvent} instances.
 *
 * @template T - Deserialized payload type.
 */
export type SseEventHandler<T = string> = (event: SseEvent<T>) => void;

// src/network/event-source/interfaces.ts (Part 2/3)

/**
 * Diagnostic context passed to {@link StdEventSourceOptions.onError}.
 */
export interface SseErrorContext {
  /**
   * Lifecycle phase in which the failure occurred.
   */
  readonly phase: SseErrorPhase;

  /**
   * Number of consecutive reconnection attempts made so far (`0` during initial connection).
   */
  readonly attempt: number;

  /**
   * Whether the client will attempt to recover and reconnect after this error.
   */
  readonly willReconnect: boolean;
}

/**
 * Context passed to {@link StdEventSourceOptions.shouldReconnect},
 * {@link StdEventSourceOptions.beforeReconnect}, and {@link StdEventSourceOptions.onReconnect}.
 */
export interface SseReconnectContext {
  /**
   * 1-based index of the upcoming reconnection attempt (`1` for the first retry after a drop).
   */
  readonly attempt: number;

  /**
   * Computed delay in milliseconds before the reconnection request is issued.
   */
  readonly delayMs: number;

  /**
   * Error or disconnect reason that triggered this reconnection cycle.
   */
  readonly error: unknown;

  /**
   * Most recent `Last-Event-ID` value that will be sent on the next request.
   */
  readonly lastEventId: string;
}

/**
 * Optional overrides returned by {@link StdEventSourceOptions.beforeReconnect}
 * to update request parameters (such as a refreshed `Authorization` header) or abort reconnection.
 */
export interface SseReconnectOverride {
  /**
   * When `true`, cancels reconnection immediately and transitions the client to `'closed'`.
   */
  readonly abort?: boolean;

  /**
   * Replacement URL for the upcoming and subsequent connection attempts.
   */
  readonly url?: string;

  /**
   * Replacement or merged HTTP headers for the upcoming and subsequent `fetch` attempts.
   */
  readonly headers?: Record<string, string>;
}

/**
 * Transport-level event sink invoked by an {@link SseTransport} implementation.
 */
export interface SseTransportCallbacks {
  /**
   * Called once the underlying HTTP stream or native `EventSource` transitions to open.
   */
  onOpen(response?: SseResponseLike): void;

  /**
   * Called whenever a complete SSE event frame is parsed or received.
   */
  onEvent(type: string, data: string, lastEventId: string, origin: string): Promise<void> | void;

  /**
   * Called whenever any bytes or comment lines arrive from the stream (resets inactivity timer).
   */
  onActivity(): void;

  /**
   * Called when the server sends a valid `retry: <ms>` directive.
   */
  onRetryChange(retryMs: number): void;

  /**
   * Called when the stream closes cleanly (EOF) or encounters a transport/HTTP error.
   */
  onError(error: unknown): void;
}

/**
 * Parameters passed by {@link IStdEventSource} when initiating a transport connection.
 */
export interface SseTransportConnectParams {
  /**
   * Target endpoint URL.
   */
  readonly url: string;

  /**
   * HTTP method used by `fetch`-based transports.
   *
   * @default 'GET'
   */
  readonly method: string;

  /**
   * Request headers including `Accept: text/event-stream` and `Last-Event-ID` (if present).
   */
  readonly headers: Record<string, string>;

  /**
   * Optional HTTP request body for `fetch`-based transports (e.g., JSON payload for `POST` SSE).
   */
  readonly body?: unknown;

  /**
   * Credentials mode for `fetch` (`'include'`, `'same-origin'`, `'omit'`) or `withCredentials` for native `EventSource`.
   */
  readonly credentials?: SseRequestCredentials;

  /**
   * Abort signal controlled by {@link IStdEventSource} to tear down the active attempt.
   */
  readonly signal: AbortSignal;

  /**
   * Sink callbacks delivering parsed events and lifecycle transitions back to the client.
   */
  readonly callbacks: SseTransportCallbacks;
}

/**
 * Pluggable low-level transport abstraction for {@link IStdEventSource}.
 * Allows switching between `fetch` streaming, native `EventSource`, or custom test/runtime adapters.
 */
export interface SseTransport {
  /**
   * Opens a single streaming connection attempt and pumps events into `params.callbacks`.
   * Must clean up underlying readers/listeners when `params.signal` aborts.
   */
  connect(params: SseTransportConnectParams): Promise<void> | void;

  /**
   * Optional hook invoked by {@link IStdEventSource} when listeners are added/removed
   * (used by `NativeEventSourceTransport` to lazily bind `addEventListener`).
   */
  syncEventTypes?(eventTypes: ReadonlySet<string>): void;
}


// src/network/event-source/interfaces.ts (Part 3/3)

/**
 * Configuration options for {@link StdEventSource} and {@link createStdEventSource}.
 *
 * @template T - Deserialized event payload type (defaults to `string`).
 */
export interface StdEventSourceOptions<T = string> {
  /**
   * Underlying transport selection or custom {@link SseTransport} implementation.
   *
   * @default 'auto'
   */
  readonly transport?: SseTransportMode | SseTransport;

  /**
   * Custom `fetch` implementation used when `transport` resolves to `'fetch'`.
   *
   * @default globalThis.fetch
   */
  readonly fetch?: SseFetchFn;

  /**
   * HTTP method for `fetch` transport.
   *
   * @default 'GET'
   */
  readonly method?: string;

  /**
   * Custom HTTP headers sent with each `fetch` request (e.g., `Authorization`).
   */
  readonly headers?: Record<string, string>;

  /**
   * Optional HTTP request body for `fetch` transport (commonly used with `method: 'POST'`).
   */
  readonly body?: unknown;

  /**
   * Credentials policy (`'include'` enables `withCredentials: true` on native `EventSource`).
   */
  readonly credentials?: SseRequestCredentials;

  /**
   * Initial `Last-Event-ID` header value sent on the very first connection attempt.
   *
   * @default ''
   */
  readonly initialLastEventId?: string;

  /**
   * Automatically start connecting immediately upon instantiation.
   * When `false`, call {@link IStdEventSource.connect} or begin iterating via `for await`.
   *
   * @default true
   */
  readonly autoConnect?: boolean;

  /**
   * Enables automatic reconnection after unexpected stream termination or transient errors.
   *
   * @default true
   */
  readonly reconnect?: boolean;

  /**
   * Maximum number of consecutive reconnection attempts before giving up with {@link MaxRetriesExceededError}.
   *
   * @default Infinity
   */
  readonly maxRetries?: number;

  /**
   * Initial backoff delay in milliseconds before the first reconnection attempt.
   * May be overridden dynamically if the server sends a valid `retry: <ms>` directive.
   *
   * @default 1000
   */
  readonly initialDelayMs?: number;

  /**
   * Upper bound in milliseconds for exponential backoff delays.
   *
   * @default 30000
   */
  readonly maxDelayMs?: number;

  /**
   * Multiplicative factor applied to backoff delay on each consecutive failed attempt.
   *
   * @default 2
   */
  readonly backoffFactor?: number;

  /**
   * Jitter strategy applied to reconnection backoff delays.
   *
   * @default 'full'
   */
  readonly jitter?: SseJitterStrategy;

  /**
   * Optional inactivity timeout in milliseconds.
   * If no bytes (including `: heartbeat` comments) arrive within this window while `'open'`,
   * the connection is aborted with {@link TimeoutError} and enters reconnection.
   *
   * @default undefined (disabled)
   */
  readonly heartbeatTimeoutMs?: number;

  /**
   * Custom payload deserializer applied to each incoming `data` string.
   * Errors thrown here are wrapped in {@link EventSourceParseError} and reported to {@link onError}
   * without tearing down the active connection.
   *
   * @default (raw) => raw as unknown as T
   */
  readonly deserialize?: (rawData: string, eventType: string) => T;

  /**
   * Custom predicate determining whether a failed attempt should trigger reconnection.
   * By default, retries network failures, timeouts, and HTTP `408`/`429`/`5xx`, while stopping on other `4xx`.
   */
  readonly shouldReconnect?: (context: SseReconnectContext) => boolean;

  /**
   * Optional async/sync hook executed right before each reconnection attempt
   * (e.g., to refresh an expired auth token or abort reconnection).
   */
  readonly beforeReconnect?: (
    context: SseReconnectContext
  ) => PromiseLike<SseReconnectOverride | void> | SseReconnectOverride | void;

  /**
   * Capacity of the lazy async channel created when consuming events
   * via `[Symbol.asyncIterator]` or {@link IStdEventSource.events}.
   *
   * @default 64
   */
  readonly bufferSize?: number;

  /**
   * Overflow policy applied when async iterator consumers read slower than incoming events arrive.
   *
   * @default 'block'
   */
  readonly bufferOverflow?: SseBufferOverflowStrategy;

  /**
   * External abort signal that permanently closes this event source when triggered.
   */
  readonly signal?: AbortSignalLike;

  /**
   * Unrefs internal reconnection and heartbeat timers so they do not keep the Node.js / Bun event loop alive.
   *
   * @default false
   */
  readonly unref?: boolean;

  /**
   * Optional lifecycle callback invoked whenever the connection becomes `'open'`.
   */
  readonly onOpen?: (response?: SseResponseLike) => void;

  /**
   * Optional lifecycle callback invoked on connection, stream, parse, or listener errors.
   */
  readonly onError?: (error: unknown, context: SseErrorContext) => void;

  /**
   * Optional lifecycle callback invoked right before waiting to reconnect.
   */
  readonly onReconnect?: (context: SseReconnectContext) => void;

  /**
   * Optional lifecycle callback invoked whenever {@link IStdEventSource.status} transitions.
   */
  readonly onStatusChange?: (status: SseStatus, previousStatus: SseStatus) => void;
}

/**
 * Options for {@link IStdEventSource.waitForEvent}.
 *
 * @template T - Deserialized event payload type.
 */
export interface SseWaitForEventOptions<T = string> {
  /**
   * Maximum time in milliseconds to wait for a matching event before rejecting with {@link TimeoutError}.
   */
  readonly timeoutMs?: number;

  /**
   * Optional abort signal to cancel waiting early.
   */
  readonly signal?: AbortSignalLike;

  /**
   * Optional predicate to filter candidate events of the requested type.
   */
  readonly predicate?: (event: SseEvent<T>) => boolean;
}

/**
 * Standard, runtime-agnostic Server-Sent Events (SSE) client supporting both push listeners
 * (`on`, `once`, `onAny`) and backpressure-aware pull consumption (`AsyncIterable`).
 *
 * @template T - Deserialized event payload type (defaults to `string`).
 */
export interface IStdEventSource<T = string> extends AsyncIterable<SseEvent<T>> {
  /**
   * Current endpoint URL (may reflect updates returned by {@link StdEventSourceOptions.beforeReconnect}).
   */
  readonly url: string;

  /**
   * Current connection lifecycle status.
   */
  readonly status: SseStatus;

  /**
   * Most recently received SSE `id:` value (`""` if none).
   */
  readonly lastEventId: string;

  /**
   * Total number of reconnection cycles initiated since creation.
   */
  readonly reconnectCount: number;

  /**
   * Convenience flag indicating `status === 'open'`.
   */
  readonly isOpen: boolean;

  /**
   * Convenience flag indicating `status === 'closed'`.
   */
  readonly isClosed: boolean;

  /**
   * Initiates the SSE connection if currently idle (`'closed'` before first connect or after explicit close).
   * Idempotent if already `'connecting'`, `'open'`, or `'reconnecting'`.
   */
  connect(): void;

  /**
   * Permanently closes the connection, cancels active timers and in-flight requests,
   * clears listeners, and closes any active async iterators.
   */
  close(): void;

  /**
   * Subscribes to events matching a specific SSE `event:` type (use `'message'` for unnamed events).
   *
   * @param eventType - Event type name to listen for.
   * @param handler - Callback invoked for each matching {@link SseEvent}.
   * @returns Idempotent unsubscribe function.
   */
  on(eventType: string, handler: SseEventHandler<T>): () => void;

  /**
   * Subscribes to the next single event matching `eventType` and automatically unsubscribes afterward.
   *
   * @param eventType - Event type name to listen for.
   * @param handler - Callback invoked once on the next matching {@link SseEvent}.
   * @returns Idempotent unsubscribe function.
   */
  once(eventType: string, handler: SseEventHandler<T>): () => void;

  /**
   * Subscribes to all incoming SSE events regardless of their `event:` type.
   *
   * @param handler - Callback invoked for every {@link SseEvent}.
   * @returns Idempotent unsubscribe function.
   */
  onAny(handler: SseEventHandler<T>): () => void;

  /**
   * Removes a specific handler for `eventType`, or all handlers for `eventType` if `handler` is omitted.
   *
   * @param eventType - Event type name.
   * @param handler - Optional specific handler to remove.
   */
  off(eventType: string, handler?: SseEventHandler<T>): void;

  /**
   * Returns a promise that resolves when the connection reaches `'open'` (resolves immediately if already open),
   * or rejects if the connection permanently closes or the optional `signal` aborts.
   *
   * @param signal - Optional abort signal to cancel waiting.
   */
  waitForOpen(signal?: AbortSignalLike): Promise<void>;

  /**
   * Returns a promise that resolves with the next {@link SseEvent} matching `eventType`
   * (and optional `predicate`), or rejects on timeout, abort, or permanent close.
   *
   * @param eventType - Event type name to wait for.
   * @param options - Optional timeout, abort signal, and filter predicate.
   */
  waitForEvent(eventType: string, options?: SseWaitForEventOptions<T>): Promise<SseEvent<T>>;

  /**
   * Returns an {@link AsyncIterableIterator} yielding incoming events, optionally filtered by `eventType`.
   * Automatically starts connecting if `autoConnect` was `false` and the client has not connected yet.
   *
   * @param eventType - Optional event type filter.
   */
  events(eventType?: string): AsyncIterableIterator<SseEvent<T>>;

  /**
   * Default async iterator yielding all incoming {@link SseEvent} messages with backpressure support.
   */
  [Symbol.asyncIterator](): AsyncIterableIterator<SseEvent<T>>;

  /**
   * Synchronous disposal hook delegating to {@link close} for `using` declarations.
   */
  [Symbol.dispose](): void;

  /**
     Asynchronous disposal hook delegating to {@link close} for await using declarations.
  */
  [Symbol.asyncDispose](): Promise<void>;
}