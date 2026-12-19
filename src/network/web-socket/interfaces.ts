// src/network/web-socket/interfaces.ts

import type { AbortSignalLike } from '../../async/_internal';

/**
 * Lifecycle connection states of {@link IStdWebSocket}.
 *
 * - `'connecting'`: Initial connection attempt is in progress.
 * - `'open'`: Socket is connected and ready to send and receive frames.
 * - `'reconnecting'`: Connection dropped or timed out; waiting or attempting to re-establish socket.
 * - `'closed'`: Permanently closed via {@link IStdWebSocket.close}, external {@link AbortSignalLike}, or non-retryable failure.
 */
export type WsStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

/**
 * Backoff jitter strategy applied when scheduling reconnection delays.
 *
 * - `'full'`: Uniform random delay in `[0, currentBackoffMs]` (prevents thundering herd).
 * - `'none'`: Deterministic exponential backoff delay `currentBackoffMs`.
 */
export type WsJitterStrategy = 'full' | 'none';

/**
 * Overflow policy applied when enqueueing outgoing messages into the offline ring buffer
 * while disconnected (`'connecting'` or `'reconnecting'`).
 *
 * - `'dropOldest'`: Evicts the oldest queued message in O(1) time to make room for the new one.
 * - `'dropNewest'`: Silently discards the new message when the buffer reaches `maxQueueSize`.
 * - `'reject'`: Throws {@link WebSocketQueueFullError} when the buffer reaches `maxQueueSize`.
 */
export type WsQueueOverflowStrategy = 'dropOldest' | 'dropNewest' | 'reject';

/**
 * Policy governing in-flight ACK requests ({@link IStdWebSocket.request}) when the connection drops
 * and enters `'reconnecting'`.
 *
 * - `'fail-fast'`: Immediately rejects all pending ACK requests with {@link WebSocketClosedError}.
 * - `'wait-timeout'`: Keeps pending ACK requests alive until either a response arrives after reconnect,
 *   their individual timeout expires, or the client permanently closes.
 */
export type WsAckDisconnectPolicy = 'fail-fast' | 'wait-timeout';

/**
 * Overflow policy for the lazy async channel backing {@link IStdWebSocket} pull iteration.
 */
export type WsBufferOverflowStrategy = 'block' | 'dropOldest' | 'dropNewest' | 'reject';

/**
 * Lifecycle phase in which a WebSocket error occurred.
 */
export type WsErrorPhase = 'connect' | 'socket' | 'heartbeat' | 'parse' | 'listener' | 'reconnect';

/**
 * Minimal structural `Blob` contract agnostic of DOM lib types.
 */
export interface BlobLike {
  readonly size: number;
  readonly type: string;
}

/**
 * Low-level binary or text payload accepted by {@link WebSocketLike.send}.
 * Note that Node.js `Buffer` is a subclass of `Uint8Array` (`ArrayBufferView`) and is supported natively.
 */
export type WebSocketPayload = string | ArrayBuffer | ArrayBufferView | BlobLike;
/**
 * Structural close event data received from a {@link WebSocketLike} instance.
 */
export interface WsCloseEventLike {
  readonly code?: number;
  readonly reason?: string;
  readonly wasClean?: boolean;
}

/**
 * Structural message event data received from a {@link WebSocketLike} instance.
 */
export interface WsMessageEventLike {
  readonly data: unknown;
}

/**
 * Minimal cross-runtime structural contract for an underlying WebSocket instance
 * (compatible with Browser `WebSocket`, Node.js `WebSocket` / `ws`, Bun, Deno, and test mocks).
 */
export interface WebSocketLike {
  /**
   * Standard RFC 6455 state (`0 = CONNECTING`, `1 = OPEN`, `2 = CLOSING`, `3 = CLOSED`).
   */
  readonly readyState: number;

  /**
   * Number of bytes queued for transmission by the underlying transport.
   */
  readonly bufferedAmount?: number;

  /**
   * Sub-protocol selected by the server during handshake.
   */
  readonly protocol?: string;

  /**
   * Extensions selected by the server during handshake.
   */
  readonly extensions?: string;

  /**
   * Binary frame representation mode (`'blob'` or `'arraybuffer'`).
   */
  binaryType?: string;

  /**
   * Transmits a text or binary frame over the socket.
   */
  send(data: WebSocketPayload): void;

  /**
   * Initiates the WebSocket closing handshake.
   */
  close(code?: number, reason?: string): void;

  /**
   * Registers an event listener (WHATWG / Node 22 / `ws` style).
   */
  addEventListener?(type: string, listener: (event: unknown) => void): void;

  /**
   * Removes a previously registered event listener.
   */
  removeEventListener?(type: string, listener: (event: unknown) => void): void;

  /**
   * Legacy `onopen` property callback fallback.
   */
  onopen?: ((event: unknown) => void) | null;

  /**
   * Legacy `onmessage` property callback fallback.
   */
  onmessage?: ((event: unknown) => void) | null;

  /**
   * Legacy `onerror` property callback fallback.
   */
  onerror?: ((event: unknown) => void) | null;

  /**
   * Legacy `onclose` property callback fallback.
   */
  onclose?: ((event: unknown) => void) | null;
}

/**
 * Factory function creating a fresh {@link WebSocketLike} instance in `CONNECTING` (`readyState === 0`) state.
 *
 * @warning Implementations MUST return a newly initiated socket instance rather than reusing an already
 * open or closed socket, otherwise lifecycle state transitions and `connectionTicket` isolation may break.
 */
export type WebSocketFactory = (url: string, protocols?: string | string[]) => WebSocketLike;

/**
 * Callback signature for handling incoming deserialized WebSocket messages.
 *
 * @template TIncoming - Deserialized incoming message type.
 */
export type WsMessageHandler<TIncoming = unknown> = (message: TIncoming) => void;
/**
 * Diagnostic context passed to {@link StdWebSocketOptions.onError}.
 */
export interface WsErrorContext {
  /**
   * Lifecycle phase in which the failure occurred.
   */
  readonly phase: WsErrorPhase;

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
 * Context passed to {@link StdWebSocketOptions.shouldReconnect},
 * {@link StdWebSocketOptions.beforeReconnect}, and {@link StdWebSocketOptions.onReconnect}.
 */
export interface WsReconnectContext {
  /**
   * 1-based index of the upcoming reconnection attempt (`1` for the first retry after a drop).
   */
  readonly attempt: number;

  /**
   * Computed delay in milliseconds before the reconnection socket is created.
   */
  readonly delayMs: number;

  /**
   * Error or close reason that triggered this reconnection cycle.
   */
  readonly error: unknown;

  /**
   * WebSocket close code if the disconnect originated from a `close` event.
   */
  readonly closeCode?: number;

  /**
   * WebSocket close reason string if provided by the server or transport.
   */
  readonly closeReason?: string;
}

/**
 * Optional overrides returned by {@link StdWebSocketOptions.beforeReconnect}
 * to update connection parameters (e.g., refreshed auth token in URL) or abort reconnection.
 */
export interface WsReconnectOverride {
  /**
   * When `true`, cancels reconnection immediately and transitions the client to `'closed'`.
   */
  readonly abort?: boolean;

  /**
   * Replacement URL for the upcoming and subsequent connection attempts.
   */
  readonly url?: string;

  /**
   * Replacement WebSocket sub-protocol(s) for the upcoming and subsequent attempts.
   */
  readonly protocols?: string | string[];
}

/**
 * Per-request options for {@link IStdWebSocket.request}.
 */
export interface WsRequestOptions {
  /**
   * Maximum time in milliseconds to wait for a matching ACK response before rejecting with {@link TimeoutError}.
   *
   * @default StdWebSocketOptions.ackTimeoutMs (10000)
   */
  readonly timeoutMs?: number;

  /**
   * Optional abort signal to cancel waiting for this specific request.
   */
  readonly signal?: AbortSignalLike;

  /**
   * Explicit correlation identifier for this request.
   * When omitted, an identifier is generated via {@link StdWebSocketOptions.generateAckId}.
   */
  readonly id?: string | number;

  /**
   * Overrides {@link StdWebSocketOptions.ackDisconnectPolicy} for this specific request.
   */
  readonly disconnectPolicy?: WsAckDisconnectPolicy;
}

/**
 * Options for {@link IStdWebSocket.waitForMessage}.
 *
 * @template TIncoming - Deserialized incoming message type.
 */
export interface WsWaitForMessageOptions<TIncoming = unknown> {
  /**
   * Maximum time in milliseconds to wait for a matching message before rejecting with {@link TimeoutError}.
   */
  readonly timeoutMs?: number;

  /**
   * Optional abort signal to cancel waiting early.
   */
  readonly signal?: AbortSignalLike;

  /**
   * Optional predicate to filter candidate messages.
   */
  readonly predicate?: (message: TIncoming) => boolean;
}
/**
 * Configuration options for {@link StdWebSocket} and {@link createStdWebSocket}.
 *
 * @template TIncoming - Deserialized incoming message type.
 * @template TOutgoing - Outgoing message type accepted by `send` and `request`.
 */
export interface StdWebSocketOptions<TIncoming = unknown, TOutgoing = unknown> {
  /**
   * Optional WebSocket sub-protocol or array of sub-protocols passed during handshake.
   */
  readonly protocols?: string | string[];

  /**
   * Custom WebSocket factory function (useful for Node.js `< 22` with `ws`, custom headers, or testing).
   *
   * @default (url, protocols) => new globalThis.WebSocket(url, protocols)
   */
  readonly webSocketFactory?: WebSocketFactory;

  /**
   * Binary frame type configured on created sockets when supported.
   *
   * @default 'arraybuffer'
   */
  readonly binaryType?: 'arraybuffer' | 'blob';

  /**
   * Automatically start connecting immediately upon instantiation.
   * When `false`, call {@link IStdWebSocket.connect} or begin iterating via `for await`.
   *
   * @default true
   */
  readonly autoConnect?: boolean;

  /**
   * Enables automatic reconnection after unexpected disconnects or handshake failures.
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
  readonly jitter?: WsJitterStrategy;

  /**
   * WebSocket close codes considered fatal / intentional that will NOT trigger automatic reconnection
   * (unless overridden by {@link shouldReconnect}).
   *
   * @default [1000, 1008]
   */
  readonly nonRetryableCloseCodes?: readonly number[];

  /**
   * Interval in milliseconds for sending application-level ping frames while `'open'`.
   * Disabled when `undefined` or `<= 0`.
   *
   * @default undefined (disabled)
   */
  readonly pingIntervalMs?: number;

  /**
   * Maximum time in milliseconds to wait for a pong (or incoming message) after sending a ping
   * before treating the connection as dead and triggering reconnection.
   *
   * @default 5000
   */
  readonly pongTimeoutMs?: number;

  /**
   * Factory producing the application-level ping payload sent every {@link pingIntervalMs}.
   * Required when {@link pingIntervalMs} is enabled unless using {@link createJsonWebSocket}.
   */
  readonly createPing?: () => TOutgoing;

  /**
   * Predicate identifying whether an incoming message is an application-level pong frame.
   * When `true` (and {@link forwardPongMessages} is `false`), the message is consumed internally
   * without being dispatched to listeners or async iterators.
   */
  readonly isPong?: (message: TIncoming) => boolean;

  /**
   * When `true`, messages matched by {@link isPong} are also forwarded to normal listeners and iterators.
   *
   * @default false
   */
  readonly forwardPongMessages?: boolean;

  /**
   * When `true`, receiving ANY incoming frame resets the pending pong timeout timer.
   *
   * @default true
   */
  readonly resetHeartbeatOnAnyMessage?: boolean;

  /**
   * Enables buffering outgoing {@link IStdWebSocket.send} calls in a circular queue (`StdRingDeque`)
   * while `status` is `'connecting'` or `'reconnecting'`, flushing them in FIFO order upon `'open'`.
   *
   * @default true
   */
  readonly queueWhileDisconnected?: boolean;

  /**
   * Maximum number of serialized messages held in the offline ring buffer while disconnected.
   *
   * @default 256
   */
  readonly maxQueueSize?: number;

  /**
   * Policy applied when the offline queue reaches {@link maxQueueSize}.
   *
   * @default 'dropOldest'
   */
  readonly queueOverflow?: WsQueueOverflowStrategy;

  /**
   * Clears any unsent messages in the offline buffer whenever the connection drops into `'reconnecting'`.
   * Useful when buffering should apply only during the initial handshake, not after stale disconnects.
   *
   * @default false
   */
  readonly clearQueueOnDisconnect?: boolean;

  /**
   * Serializes outgoing `TOutgoing` payloads into {@link WebSocketPayload} frames.
   *
   * @default Passes strings and binary buffers through; serializes other values via `JSON.stringify`.
   */
  readonly serialize?: (data: TOutgoing) => WebSocketPayload;

  /**
   * Deserializes raw incoming frame `data` (`string | ArrayBuffer | BlobLike`) into `TIncoming`.
   * Errors thrown here are wrapped in {@link WebSocketParseError} and reported to {@link onError}.
   *
   * @default Returns raw payload cast as `TIncoming`.
   */
  readonly deserialize?: (rawData: unknown) => TIncoming;

  /**
   * Extracts a routing event type string from an incoming message for `on(type, ...)` listeners.
   */
  readonly getEventType?: (message: TIncoming) => string | undefined;

  /**
   * Attaches a correlation identifier to an outgoing request payload for {@link IStdWebSocket.request}.
   */
  readonly attachAckId?: (payload: TOutgoing, id: string | number) => TOutgoing;

  /**
   * Extracts a correlation identifier from an incoming message to resolve pending {@link IStdWebSocket.request} calls.
   */
  readonly extractAckId?: (message: TIncoming) => string | number | undefined;

  /**
   * Custom generator for correlation IDs used by {@link IStdWebSocket.request}.
   *
   * @default Monotonic counter string (`"1"`, `"2"`, ...).
   */
  readonly generateAckId?: () => string | number;

  /**
   * Default timeout in milliseconds for {@link IStdWebSocket.request} calls when not specified per-request.
   *
   * @default 10000
   */
  readonly ackTimeoutMs?: number;

  /**
   * Default policy for pending {@link IStdWebSocket.request} calls when the socket disconnects into `'reconnecting'`.
   *
   * @default 'fail-fast'
   */
  readonly ackDisconnectPolicy?: WsAckDisconnectPolicy;

  /**
   * When `true`, incoming messages matched by {@link extractAckId} are also dispatched to normal
   * event listeners (`on`, `onAny`) and async iterators.
   *
   * @default false
   */
  readonly forwardAckMessages?: boolean;

  /**
   * Custom predicate determining whether a disconnect or handshake error should trigger reconnection.
   */
  readonly shouldReconnect?: (context: WsReconnectContext) => boolean;

  /**
   * Optional async/sync hook executed right before each reconnection attempt
   * (e.g., to refresh an expired auth token in the URL or abort reconnection).
   */
  readonly beforeReconnect?: (
    context: WsReconnectContext
  ) => PromiseLike<WsReconnectOverride | void> | WsReconnectOverride | void;

  /**
   * Capacity of the lazy async channel created when consuming messages via `[Symbol.asyncIterator]`
   * or {@link IStdWebSocket.messages}.
   *
   * @default 64
   */
  readonly bufferSize?: number;

  /**
   * Overflow policy applied when async iterator consumers read slower than incoming messages arrive.
   *
   * @default 'block'
   */
  readonly bufferOverflow?: WsBufferOverflowStrategy;

  /**
   * External abort signal that permanently closes this WebSocket client when triggered.
   */
  readonly signal?: AbortSignalLike;

  /**
   * Unrefs internal reconnection, heartbeat, and ACK timers so they do not keep the Node.js / Bun event loop alive.
   *
   * @default false
   */
  readonly unref?: boolean;

  /**
   * Optional lifecycle callback invoked whenever the socket transitions to `'open'`.
   */
  readonly onOpen?: () => void;

  /**
   * Optional lifecycle callback invoked whenever the underlying socket closes.
   */
  readonly onClose?: (event: WsCloseEventLike, willReconnect: boolean) => void;

  /**
   * Optional lifecycle callback invoked on connection, socket, heartbeat, parse, or listener errors.
   */
  readonly onError?: (error: unknown, context: WsErrorContext) => void;

  /**
   * Optional lifecycle callback invoked right before waiting to reconnect.
   */
  readonly onReconnect?: (context: WsReconnectContext) => void;

  /**
   * Optional lifecycle callback invoked whenever {@link IStdWebSocket.status} transitions.
   */
  readonly onStatusChange?: (status: WsStatus, previousStatus: WsStatus) => void;
}
/**
 * Standard, runtime-agnostic WebSocket client supporting automatic reconnection with jitter,
 * application-level heartbeat, bounded offline ring buffering, multiplexed ACK requests,
 * push event routing (`on`/`once`/`onAny`), and backpressure-aware pull iteration (`AsyncIterable`).
 *
 * @template TIncoming - Deserialized incoming message type.
 * @template TOutgoing - Outgoing message type accepted by `send` and `request`.
 */
export interface IStdWebSocket<TIncoming = unknown, TOutgoing = unknown>
  extends AsyncIterable<TIncoming> {
  /**
   * Current endpoint URL (may reflect updates returned by {@link StdWebSocketOptions.beforeReconnect}).
   */
  readonly url: string;

  /**
   * Current connection lifecycle status.
   */
  readonly status: WsStatus;

  /**
   * Negotiated WebSocket sub-protocol of the active socket (`""` if none or not open).
   */
  readonly protocol: string;

  /**
   * Total number of reconnection cycles initiated since creation.
   */
  readonly reconnectCount: number;

  /**
   * Number of outgoing messages currently waiting in the offline ring buffer.
   */
  readonly queuedCount: number;

  /**
   * Number of in-flight {@link request} calls currently awaiting an ACK response.
   */
  readonly pendingAckCount: number;

  /**
   * Convenience flag indicating `status === 'open'`.
   */
  readonly isOpen: boolean;

  /**
   * Convenience flag indicating `status === 'connecting'`.
   */
  readonly isConnecting: boolean;

  /**
   * Convenience flag indicating `status === 'closed'`.
   */
  readonly isClosed: boolean;

  /**
   * Initiates the WebSocket connection if currently `'closed'`.
   * Idempotent if already `'connecting'`, `'open'`, or `'reconnecting'`.
   */
  connect(): void;

  /**
   * Permanently closes the connection, cancels active timers and reconnect loops,
   * rejects pending waiters and ACK requests, clears offline queues, and closes async iterators.
   *
   * @param code - Optional RFC 6455 close status code (defaults to `1000`).
   * @param reason - Optional human-readable close reason.
   */
  close(code?: number, reason?: string): void;

  /**
   * Serializes and transmits a message over the socket, or enqueues it in the offline ring buffer
   * if disconnected and {@link StdWebSocketOptions.queueWhileDisconnected} is enabled.
   *
   * @param data - Outgoing payload to send.
   * @returns `true` if sent immediately or accepted into the offline queue; `false` if dropped by `'dropNewest'`.
   * @throws {WebSocketClosedError} If the client is `'closed'` or disconnected with queueing disabled.
   * @throws {WebSocketQueueFullError} If disconnected and the offline buffer is full under `'reject'` policy.
   */
  send(data: TOutgoing): boolean;

  /**
   * Non-throwing fire-and-forget variant of {@link send}.
   * Attempts to transmit or enqueue `data`, returning `false` instead of throwing
   * if the client is `'closed'`, offline queueing is disabled, or the offline buffer is full.
   *
   * @param data - Outgoing payload to send.
   * @returns `true` if sent immediately or accepted into the offline queue; `false` otherwise.
   */
  trySend(data: TOutgoing): boolean;

  /**
   * Sends a message with an attached correlation ID and returns a promise that resolves
   * when the server replies with a matching ACK message.
   *
   * @template TResponse - Expected incoming response type (defaults to `TIncoming`).
   * @param data - Outgoing request payload.
   * @param options - Optional per-request timeout, abort signal, custom ID, or disconnect policy.
   * @throws {WebSocketClosedError} If the client is `'closed'` or disconnects under `'fail-fast'` policy.
   * @throws {TimeoutError} If no matching response arrives within `timeoutMs`.
   */
  request<TResponse extends TIncoming = TIncoming>(
    data: TOutgoing,
    options?: WsRequestOptions
  ): Promise<TResponse>;

  /**
   * Subscribes to incoming messages matching `eventType` (resolved via {@link StdWebSocketOptions.getEventType}).
   *
   * @param eventType - Event type name to listen for.
   * @param handler - Callback invoked for each matching message.
   * @returns Idempotent unsubscribe function.
   */
  on(eventType: string, handler: WsMessageHandler<TIncoming>): () => void;

  /**
   * Subscribes to the next single message matching `eventType` and automatically unsubscribes afterward.
   *
   * @param eventType - Event type name to listen for.
   * @param handler - Callback invoked once on the next matching message.
   * @returns Idempotent unsubscribe function.
   */
  once(eventType: string, handler: WsMessageHandler<TIncoming>): () => void;

  /**
   * Subscribes to all incoming deserialized messages (excluding internal pong/ACK frames unless forwarded).
   *
   * @param handler - Callback invoked for every incoming message.
   * @returns Idempotent unsubscribe function.
   */
  onAny(handler: WsMessageHandler<TIncoming>): () => void;

  /**
   * Removes a specific handler for `eventType`, or all handlers for `eventType` if `handler` is omitted.
   *
   * @param eventType - Event type name.
   * @param handler - Optional specific handler to remove.
   */
  off(eventType: string, handler?: WsMessageHandler<TIncoming>): void;

  /**
   * Returns a promise that resolves when the connection reaches `'open'` (resolves immediately if already open),
   * or rejects if the connection permanently closes or the optional `signal` aborts.
   *
   * @param signal - Optional abort signal to cancel waiting.
   */
  waitForOpen(signal?: AbortSignalLike): Promise<void>;

  /**
   * Returns a promise that resolves with the next incoming message matching `eventType`
   * (and optional `predicate`), or rejects on timeout, abort, or permanent close.
   *
   * @param eventType - Event type name to wait for.
   * @param options - Optional timeout, abort signal, and filter predicate.
   */
  waitForMessage(
    eventType: string,
    options?: WsWaitForMessageOptions<TIncoming>
  ): Promise<TIncoming>;

  /**
   * Returns an {@link AsyncIterableIterator} yielding incoming messages, optionally filtered by `eventType`.
   * Automatically starts connecting if `autoConnect` was `false` and the client has not connected yet.
   *
   * @param eventType - Optional event type filter.
   */
  messages(eventType?: string): AsyncIterableIterator<TIncoming>;

  /**
   * Default async iterator yielding all incoming messages with backpressure support.
   */
  [Symbol.asyncIterator](): AsyncIterableIterator<TIncoming>;

  /**
   * Synchronous disposal hook delegating to {@link close} for `using` declarations.
   */
  [Symbol.dispose](): void;

  /**
   * Asynchronous disposal hook delegating to {@link close} for `await using` declarations.
   */
  [Symbol.asyncDispose](): Promise<void>;
}
