// src/network/web-socket/web-socket.ts

import type {
  IStdWebSocket,
  StdWebSocketOptions,
  WebSocketFactory,
  WebSocketLike,
  WebSocketPayload,
  WsAckDisconnectPolicy,
  WsBufferOverflowStrategy,
  WsCloseEventLike,
  WsErrorPhase,
  WsJitterStrategy,
  WsMessageEventLike,
  WsMessageHandler,
  WsQueueOverflowStrategy,
  WsReconnectContext,
  WsRequestOptions,
  WsStatus,
  WsWaitForMessageOptions,
} from './interfaces';
import type { IDeferred } from '../../async/deferred';
import type { IAsyncRingChannel } from '../../async/ring-channel';
import type { IStdRingDeque } from '../../containers/ring-queue';
import { StdError } from '../../errors';
import {
  MaxRetriesExceededError,
  TimeoutError,
  WebSocketClosedError,
  WebSocketParseError,
  WebSocketQueueFullError,
  isTimeoutError,
} from '../../async/errors';


import { getAbortReason, isAbortSignalLike, scheduleTimeout } from '../../async/_internal';
import { createDeferred } from '../../async/deferred';
import { createAsyncRingChannel } from '../../async/ring-channel';
import { sleep } from '../../async/sleep';
import { StdRingDeque } from '../../containers/ring-queue';

const WS_READY_STATE_OPEN = 1;
const WS_READY_STATE_CLOSING = 2;
const WS_READY_STATE_CLOSED = 3;

const DEFAULT_CLOSE_CODE = 1000;
const DEFAULT_INITIAL_DELAY_MS = 1000;
const DEFAULT_MAX_DELAY_MS = 30000;
const DEFAULT_BACKOFF_FACTOR = 2;
const DEFAULT_PONG_TIMEOUT_MS = 5000;
const DEFAULT_MAX_QUEUE_SIZE = 256;
const DEFAULT_ACK_TIMEOUT_MS = 10000;
const DEFAULT_BUFFER_SIZE = 64;
const MAX_ACK_POOL_SIZE = 128;

const DEFAULT_NON_RETRYABLE_CODES: readonly number[] = [1000, 1008];


interface AckSlot {
  id: string | number;
  deferred: IDeferred<unknown> | null;
  disconnectPolicy: WsAckDisconnectPolicy;
  clearTimer: (() => void) | null;
  abortCleanup: (() => void) | null;
}

const ackSlotPool: AckSlot[] = [];

function acquireAckSlot(
  id: string | number,
  deferred: IDeferred<unknown>,
  disconnectPolicy: WsAckDisconnectPolicy
): AckSlot {
  const slot = ackSlotPool.pop();
  if (slot !== undefined) {
    slot.id = id;
    slot.deferred = deferred;
    slot.disconnectPolicy = disconnectPolicy;
    slot.clearTimer = null;
    slot.abortCleanup = null;
    return slot;
  }
  return {
    id,
    deferred,
    disconnectPolicy,
    clearTimer: null,
    abortCleanup: null,
  };
}

function releaseAckSlot(slot: AckSlot): void {
  if (slot.clearTimer !== null) {
    slot.clearTimer();
    slot.clearTimer = null;
  }
  if (slot.abortCleanup !== null) {
    slot.abortCleanup();
    slot.abortCleanup = null;
  }
  slot.id = '';
  slot.deferred = null;
  if (ackSlotPool.length < MAX_ACK_POOL_SIZE) {
    ackSlotPool.push(slot);
  }
}

function defaultWebSocketFactory(url: string, protocols?: string | string[]): WebSocketLike {
  const GlobalWs = (globalThis as { WebSocket?: new (u: string, p?: string | string[]) => WebSocketLike }).WebSocket;
  if (typeof GlobalWs !== 'function') {
    throw new StdError<'ERR_UNSUPPORTED_RUNTIME', { readonly api: 'WebSocket' }>(
      'globalThis.WebSocket is not available in this runtime; provide options.webSocketFactory',
      {
        code: 'ERR_UNSUPPORTED_RUNTIME',
        context: { api: 'WebSocket' },
      }
    );
  }
  return protocols !== undefined ? new GlobalWs(url, protocols) : new GlobalWs(url);
}

function isBinaryPayload(value: unknown): boolean {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return true;
  }
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { size?: unknown }).size === 'number' &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

function defaultSerialize<TOutgoing>(data: TOutgoing): WebSocketPayload {
  if (typeof data === 'string' || isBinaryPayload(data)) {
    return data as WebSocketPayload;
  }
  return JSON.stringify(data);
}

function defaultDeserialize<TIncoming>(rawData: unknown): TIncoming {
  return rawData as TIncoming;
}

function computeBackoffDelay(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  factor: number,
  jitter: WsJitterStrategy
): number {
  const exponent = attempt > 1 ? attempt - 1 : 0;
  const rawExponential = baseDelayMs * Math.pow(factor, exponent);
  const capped = rawExponential < maxDelayMs ? rawExponential : maxDelayMs;
  return jitter === 'full' ? Math.floor(Math.random() * (capped + 1)) : capped;
}

/**
 * Runtime-agnostic WebSocket client supporting automatic reconnection with jitter,
 * application-level heartbeat, bounded offline ring buffering, multiplexed ACK requests,
 * push event routing (`on`/`once`/`onAny`), and backpressure-aware pull iteration (`AsyncIterable`).
 *
 * @template TIncoming - Deserialized incoming message type.
 * @template TOutgoing - Outgoing message type accepted by `send` and `request`.
 */
export class StdWebSocket<TIncoming = unknown, TOutgoing = unknown>
  implements IStdWebSocket<TIncoming, TOutgoing>
{
  private currentUrl: string;
  private currentProtocols: string | string[] | undefined;
  private currentStatus: WsStatus = 'closed';
  private currentReconnectCount = 0;
  private connectionTicket = 0;
  private ackSeq = 0;

  private readonly socketFactory: WebSocketFactory;
  private readonly binaryType: 'arraybuffer' | 'blob';
  private readonly reconnectEnabled: boolean;
  private readonly maxRetries: number;
  private readonly initialDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly backoffFactor: number;
  private readonly jitter: WsJitterStrategy;
  private readonly nonRetryableCodes: Set<number>;

  private readonly pingIntervalMs: number | undefined;
  private readonly pongTimeoutMs: number;
  private readonly createPingFn: (() => TOutgoing) | undefined;
  private readonly isPongFn: ((message: TIncoming) => boolean) | undefined;
  private readonly forwardPongMessages: boolean;
  private readonly resetHeartbeatOnAnyMessage: boolean;

  private readonly queueWhileDisconnected: boolean;
  private readonly maxQueueSize: number;
  private readonly queueOverflow: WsQueueOverflowStrategy;
  private readonly clearQueueOnDisconnect: boolean;
  private readonly offlineQueue: IStdRingDeque<WebSocketPayload> | null;

  private readonly serializeFn: (data: TOutgoing) => WebSocketPayload;
  private readonly deserializeFn: (rawData: unknown) => TIncoming;
  private readonly getEventTypeFn: ((message: TIncoming) => string | undefined) | undefined;
  private readonly attachAckIdFn:

    | ((payload: TOutgoing, id: string | number) => TOutgoing)
    | undefined;
  private readonly extractAckIdFn:

    | ((message: TIncoming) => string | number | undefined)
    | undefined;
  private readonly generateAckIdFn: () => string | number;
  private readonly ackTimeoutMs: number;
  private readonly ackDisconnectPolicy: WsAckDisconnectPolicy;
  private readonly forwardAckMessages: boolean;

  private readonly shouldReconnectFn: ((context: WsReconnectContext) => boolean) | undefined;
  private readonly beforeReconnectFn: StdWebSocketOptions<TIncoming, TOutgoing>['beforeReconnect'];
  private readonly bufferSize: number;
  private readonly bufferOverflow: WsBufferOverflowStrategy;
  private readonly unref: boolean;

  private readonly onOpenHook: StdWebSocketOptions<TIncoming, TOutgoing>['onOpen'];
  private readonly onCloseHook: StdWebSocketOptions<TIncoming, TOutgoing>['onClose'];
  private readonly onErrorHook: StdWebSocketOptions<TIncoming, TOutgoing>['onError'];
  private readonly onReconnectHook: StdWebSocketOptions<TIncoming, TOutgoing>['onReconnect'];
  private readonly onStatusChangeHook: StdWebSocketOptions<TIncoming, TOutgoing>['onStatusChange'];

  private readonly typedListeners: Map<string, Set<WsMessageHandler<TIncoming>>> = new Map();
  private readonly anyListeners: Set<WsMessageHandler<TIncoming>> = new Set();
  private readonly pendingAcks: Map<string | number, AckSlot> = new Map();
  private readonly openWaiters: Set<IDeferred<void>> = new Set();
  private readonly closeWaiters: Set<IDeferred<never>> = new Set();

  private activeSocket: WebSocketLike | null = null;
  private detachSocketListeners: (() => void) | null = null;
  private clearPingTimer: (() => void) | null = null;
  private clearPongTimer: (() => void) | null = null;
  private streamChannel: IAsyncRingChannel<TIncoming> | null = null;
  private externalAbortCleanup: (() => void) | null = null;

  constructor(url: string, options: StdWebSocketOptions<TIncoming, TOutgoing> = {}) {
    this.currentUrl = url;
    this.currentProtocols = options.protocols;
    this.socketFactory = options.webSocketFactory ?? defaultWebSocketFactory;
    this.binaryType = options.binaryType ?? 'arraybuffer';

    this.reconnectEnabled = options.reconnect ?? true;
    this.maxRetries = options.maxRetries ?? Infinity;
    this.initialDelayMs = options.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;
    this.maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
    this.backoffFactor = options.backoffFactor ?? DEFAULT_BACKOFF_FACTOR;
    this.jitter = options.jitter ?? 'full';
    this.nonRetryableCodes = new Set(options.nonRetryableCloseCodes ?? DEFAULT_NON_RETRYABLE_CODES);

    this.pingIntervalMs = options.pingIntervalMs;
    this.pongTimeoutMs = options.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS;
    this.createPingFn = options.createPing;
    this.isPongFn = options.isPong;
    this.forwardPongMessages = options.forwardPongMessages ?? false;
    this.resetHeartbeatOnAnyMessage = options.resetHeartbeatOnAnyMessage ?? true;

    this.queueWhileDisconnected = options.queueWhileDisconnected ?? true;
    this.maxQueueSize = options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE;
    this.queueOverflow = options.queueOverflow ?? 'dropOldest';
    this.clearQueueOnDisconnect = options.clearQueueOnDisconnect ?? false;
    this.offlineQueue = this.queueWhileDisconnected
      ? new StdRingDeque<WebSocketPayload>({ maxCapacity: this.maxQueueSize })
      : null;

    this.serializeFn = options.serialize ?? defaultSerialize;
    this.deserializeFn = options.deserialize ?? defaultDeserialize;
    this.getEventTypeFn = options.getEventType;
    this.attachAckIdFn = options.attachAckId;
    this.extractAckIdFn = options.extractAckId;
    this.generateAckIdFn =
      options.generateAckId ??
      (() => {
        this.ackSeq = (this.ackSeq + 1) | 0;
        if (this.ackSeq <= 0) {
          this.ackSeq = 1;
        }
        return String(this.ackSeq);
      });
    this.ackTimeoutMs = options.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;
    this.ackDisconnectPolicy = options.ackDisconnectPolicy ?? 'fail-fast';
    this.forwardAckMessages = options.forwardAckMessages ?? false;

    this.shouldReconnectFn = options.shouldReconnect;
    this.beforeReconnectFn = options.beforeReconnect;
    this.bufferSize = options.bufferSize ?? DEFAULT_BUFFER_SIZE;
    this.bufferOverflow = options.bufferOverflow ?? 'block';
    this.unref = options.unref ?? false;

    this.onOpenHook = options.onOpen;
    this.onCloseHook = options.onClose;
    this.onErrorHook = options.onError;
    this.onReconnectHook = options.onReconnect;
    this.onStatusChangeHook = options.onStatusChange;

    const externalSignal = options.signal;
    if (isAbortSignalLike(externalSignal)) {
      if (externalSignal.aborted) {
        return;
      }
      const onExternalAbort = (): void => {
        this.close();
      };
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      this.externalAbortCleanup = () => {
        externalSignal.removeEventListener('abort', onExternalAbort);
      };
    }

    if (options.autoConnect !== false) {
      this.connect();
    }
  }

  public get url(): string {
    return this.currentUrl;
  }

  public get status(): WsStatus {
    return this.currentStatus;
  }

  public get protocol(): string {
    return this.activeSocket !== null && this.activeSocket.protocol !== undefined
      ? this.activeSocket.protocol
      : '';
  }

  public get reconnectCount(): number {
    return this.currentReconnectCount;
  }

  public get queuedCount(): number {
    return this.offlineQueue !== null ? this.offlineQueue.length : 0;
  }

  public get pendingAckCount(): number {
    return this.pendingAcks.size;
  }

  public get isOpen(): boolean {
    return this.currentStatus === 'open';
  }

  public get isConnecting(): boolean {
    return this.currentStatus === 'connecting';
  }

  public get isClosed(): boolean {
    return this.currentStatus === 'closed';
  }

  public connect(): void {
    if (this.currentStatus !== 'closed') {
      return;
    }

    this.connectionTicket++;
    this.currentReconnectCount = 0;

    if (this.streamChannel !== null && this.streamChannel.isClosed) {
      this.streamChannel = null;
    }

    this.transitionStatus('connecting');
    this.startAttempt(this.connectionTicket);
  }

  public close(code: number = DEFAULT_CLOSE_CODE, reason?: string): void {
    this.connectionTicket++;
    this.stopHeartbeat();
    this.teardownActiveSocket(true, code, reason);

    if (this.externalAbortCleanup !== null) {
      this.externalAbortCleanup();
      this.externalAbortCleanup = null;
    }

    if (this.offlineQueue !== null) {
      this.offlineQueue.clear();
    }

    const closedError = new WebSocketClosedError(code, reason);

    this.rejectPendingAcks(closedError, false);

    for (const waiter of this.openWaiters) {
      waiter.reject(closedError);
    }
    this.openWaiters.clear();

    for (const waiter of this.closeWaiters) {
      waiter.reject(closedError);
    }
    this.closeWaiters.clear();

    if (this.streamChannel !== null) {
      this.streamChannel.close();
    }

    this.transitionStatus('closed');
  }

  public send(data: TOutgoing): boolean {
    if (this.currentStatus === 'closed') {
      throw new WebSocketClosedError();
    }

    const encoded = this.serializeFn(data);

    if (
      this.currentStatus === 'open' &&
      this.activeSocket !== null &&
      this.activeSocket.readyState === WS_READY_STATE_OPEN
    ) {
      this.activeSocket.send(encoded);
      return true;
    }

    if (!this.queueWhileDisconnected || this.offlineQueue === null) {
      throw new WebSocketClosedError(
        undefined,
        undefined,
        `Cannot send message while WebSocket status is "${this.currentStatus}" and offline queueing is disabled`
      );
    }

    if (this.queueOverflow === 'dropOldest') {
      this.offlineQueue.pushBackOverwrite(encoded);
      return true;
    }

    if (this.offlineQueue.tryPushBack(encoded)) {
      return true;
    }

    if (this.queueOverflow === 'dropNewest') {
      return false;
    }

    throw new WebSocketQueueFullError(this.maxQueueSize);
  }

  public trySend(data: TOutgoing): boolean {
    if (this.currentStatus === 'closed') {
      return false;
    }

    if (
      this.currentStatus === 'open' &&
      this.activeSocket !== null &&
      this.activeSocket.readyState === WS_READY_STATE_OPEN
    ) {
      this.activeSocket.send(this.serializeFn(data));
      return true;
    }

    if (!this.queueWhileDisconnected || this.offlineQueue === null) {
      return false;
    }

    if (this.queueOverflow === 'dropOldest') {
      this.offlineQueue.pushBackOverwrite(this.serializeFn(data));
      return true;
    }

    if (this.offlineQueue.isFull) {
      return false;
    }

    return this.offlineQueue.tryPushBack(this.serializeFn(data));
  }

  public request<TResponse extends TIncoming = TIncoming>(
    data: TOutgoing,
    options?: WsRequestOptions
  ): Promise<TResponse> {
    if (this.currentStatus === 'closed') {
      return Promise.reject(new WebSocketClosedError());
    }

    const signal = options?.signal;
    if (isAbortSignalLike(signal) && signal.aborted) {
      return Promise.reject(getAbortReason(signal));
    }

    if (this.attachAckIdFn === undefined || this.extractAckIdFn === undefined) {
      return Promise.reject(
        new StdError<'ERR_INVALID_STATE'>(
          'StdWebSocket.request() requires both options.attachAckId and options.extractAckId to be configured',
          { code: 'ERR_INVALID_STATE' }
        )
      );
    }

    const id = options?.id !== undefined ? options.id : this.generateAckIdFn();
    if (this.pendingAcks.has(id)) {
      return Promise.reject(
        new StdError<'ERR_INVALID_STATE', { readonly correlationId: string | number }>(
          `Duplicate pending ACK correlation id "${String(id)}"`,
          {
            code: 'ERR_INVALID_STATE',
            context: { correlationId: id },
          }
        )
      );
    }

    const timeoutMs = options?.timeoutMs ?? this.ackTimeoutMs;
    const disconnectPolicy = options?.disconnectPolicy ?? this.ackDisconnectPolicy;
    const taggedPayload = this.attachAckIdFn(data, id);

    return this._parkAck<TResponse>(id, taggedPayload, timeoutMs, disconnectPolicy, signal);
  }

  private _parkAck<TResponse extends TIncoming>(
    id: string | number,
    taggedPayload: TOutgoing,
    timeoutMs: number,
    disconnectPolicy: WsAckDisconnectPolicy,
    signal: WsRequestOptions['signal']
  ): Promise<TResponse> {
    const deferred = createDeferred<unknown>();
    const slot = acquireAckSlot(id, deferred, disconnectPolicy);
    this.pendingAcks.set(id, slot);

    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      slot.clearTimer = scheduleTimeout(
        () => {
          const active = this.pendingAcks.get(id);
          if (active !== slot) {
            return;
          }
          this.pendingAcks.delete(id);
          releaseAckSlot(slot);
          deferred.reject(
            new TimeoutError(timeoutMs, `WebSocket ACK request "${String(id)}" timed out after ${timeoutMs}ms`)
          );
        },
        timeoutMs,
        this.unref
      );
    }

    if (isAbortSignalLike(signal)) {
      const onAbort = (): void => {
        const active = this.pendingAcks.get(id);
        if (active !== slot) {
          return;
        }
        this.pendingAcks.delete(id);
        releaseAckSlot(slot);
        deferred.reject(getAbortReason(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      slot.abortCleanup = () => {
        signal.removeEventListener('abort', onAbort);
      };
    }

    try {
      this.send(taggedPayload);
    } catch (sendErr) {
      const active = this.pendingAcks.get(id);
      if (active === slot) {
        this.pendingAcks.delete(id);
        releaseAckSlot(slot);
      }
      deferred.reject(sendErr);
    }

    return deferred.promise as Promise<TResponse>;
  }

  public on(eventType: string, handler: WsMessageHandler<TIncoming>): () => void {
    let set = this.typedListeners.get(eventType);
    if (set === undefined) {
      set = new Set();
      this.typedListeners.set(eventType, set);
    }
    set.add(handler);

    return () => {
      this.off(eventType, handler);
    };
  }

  public once(eventType: string, handler: WsMessageHandler<TIncoming>): () => void {
    const wrapped: WsMessageHandler<TIncoming> = (message) => {
      this.off(eventType, wrapped);
      handler(message);
    };
    return this.on(eventType, wrapped);
  }

  public onAny(handler: WsMessageHandler<TIncoming>): () => void {
    this.anyListeners.add(handler);
    return () => {
      this.anyListeners.delete(handler);
    };
  }

  public off(eventType: string, handler?: WsMessageHandler<TIncoming>): void {
    const set = this.typedListeners.get(eventType);
    if (set === undefined) {
      return;
    }

    if (handler === undefined) {
      this.typedListeners.delete(eventType);
      return;
    }

    set.delete(handler);
    if (set.size === 0) {
      this.typedListeners.delete(eventType);
    }
  }

  private transitionStatus(next: WsStatus): void {
    const prev = this.currentStatus;
    if (prev === next) {
      return;
    }
    this.currentStatus = next;
    if (this.onStatusChangeHook !== undefined) {
      try {
        this.onStatusChangeHook(next, prev);
      } catch (err) {
        this.reportError(err, 'listener', this.currentReconnectCount, false);
      }
    }
  }

  private rejectPendingAcks(reason: unknown, onlyFailFast: boolean): void {
    if (this.pendingAcks.size === 0) {
      return;
    }
    const entries = Array.from(this.pendingAcks.entries());
    for (let i = 0; i < entries.length; i++) {
      const [id, slot] = entries[i];
      if (onlyFailFast && slot.disconnectPolicy !== 'fail-fast') {
        continue;
      }
      this.pendingAcks.delete(id);
      const deferred = slot.deferred;
      releaseAckSlot(slot);
      if (deferred !== null) {
        deferred.reject(reason);
      }
    }
  }

  private flushOfflineQueue(): void {
    if (this.offlineQueue === null || this.offlineQueue.isEmpty) {
      return;
    }
    while (
      !this.offlineQueue.isEmpty &&
      this.currentStatus === 'open' &&
      this.activeSocket !== null &&
      this.activeSocket.readyState === WS_READY_STATE_OPEN
      ) {
      const nextPayload = this.offlineQueue.popFront();
      if (nextPayload !== undefined) {
        this.activeSocket.send(nextPayload);
      }
    }
  }

  private _safeCloseSocket(socket: WebSocketLike, code?: number, reason?: string): void {
    if (
      socket.readyState === WS_READY_STATE_CLOSING ||
      socket.readyState === WS_READY_STATE_CLOSED
    ) {
      return;
    }
    try {
      if (code !== undefined) {
        socket.close(code, reason);
      } else {
        socket.close();
      }
    } catch {
      // Ignore errors when closing an already failing socket or invalid custom close code/reason
    }
  }

  private teardownActiveSocket(shouldClose: boolean, code?: number, reason?: string): void {
    if (this.detachSocketListeners !== null) {
      this.detachSocketListeners();
      this.detachSocketListeners = null;
    }
    const socket = this.activeSocket;
    this.activeSocket = null;
    if (socket !== null && shouldClose) {
      this._safeCloseSocket(socket, code, reason);
    }
  }

  private startHeartbeat(ticket: number): void {
    this.stopHeartbeat();
    const intervalMs = this.pingIntervalMs;
    if (intervalMs === undefined || intervalMs <= 0) {
      return;
    }

    const scheduleNextPing = (): void => {
      if (ticket !== this.connectionTicket || this.currentStatus !== 'open') {
        return;
      }
      this.clearPingTimer = scheduleTimeout(
        () => {
          if (ticket !== this.connectionTicket || this.currentStatus !== 'open') {
            return;
          }
          this.sendPingFrame(ticket);
          scheduleNextPing();
        },
        intervalMs,
        this.unref
      );
    };

    scheduleNextPing();
  }

  private sendPingFrame(ticket: number): void {
    if (
      this.activeSocket === null ||
      this.activeSocket.readyState !== WS_READY_STATE_OPEN ||
      this.createPingFn === undefined
    ) {
      return;
    }

    try {
      const pingPayload = this.serializeFn(this.createPingFn());
      this.activeSocket.send(pingPayload);
    } catch (err) {
      this.handleDisconnect(ticket, err, undefined, undefined);
      return;
    }

    if (this.clearPongTimer !== null) {
      return;
    }

    const timeoutMs = this.pongTimeoutMs;
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      this.clearPongTimer = scheduleTimeout(
        () => {
          this.clearPongTimer = null;
          if (ticket !== this.connectionTicket || this.currentStatus !== 'open') {
            return;
          }
          const timeoutErr = new TimeoutError(
            timeoutMs,
            `WebSocket pong timeout exceeded after ${timeoutMs}ms`
          );
          this.teardownActiveSocket(true, 4000, 'Pong timeout');
          this.handleDisconnect(ticket, timeoutErr, 4000, 'Pong timeout');
        },
        timeoutMs,
        this.unref
      );
    }
  }

  private clearPendingPongTimeout(): void {
    if (this.clearPongTimer !== null) {
      this.clearPongTimer();
      this.clearPongTimer = null;
    }
  }

  private stopHeartbeat(): void {
    if (this.clearPingTimer !== null) {
      this.clearPingTimer();
      this.clearPingTimer = null;
    }
    this.clearPendingPongTimeout();
  }

  private startAttempt(ticket: number): void {
    if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
      return;
    }

    let socket: WebSocketLike;
    try {
      socket = this.socketFactory(this.currentUrl, this.currentProtocols);
    } catch (factoryErr) {
      this.handleDisconnect(ticket, factoryErr, undefined, undefined);
      return;
    }

    try {
      socket.binaryType = this.binaryType;
    } catch {
      // Some custom WebSocketLike implementations keep binaryType read-only
    }

    this.activeSocket = socket;
    let settled = false;

    const handleOpen = (): void => {
      if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
        this._safeCloseSocket(socket);
        return;
      }

      this.currentReconnectCount = 0;
      this.transitionStatus('open');
      this.startHeartbeat(ticket);

      for (const waiter of this.openWaiters) {
        waiter.resolve();
      }
      this.openWaiters.clear();

      if (this.onOpenHook !== undefined) {
        try {
          this.onOpenHook();
        } catch (hookErr) {
          this.reportError(hookErr, 'listener', 0, false);
        }
      }

      this.flushOfflineQueue();
    };

    const handleMessage = (rawEvent: unknown): void => {
      if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
        return;
      }
      const data =
        rawEvent !== null && typeof rawEvent === 'object' && 'data' in (rawEvent as object)
          ? (rawEvent as WsMessageEventLike).data
          : rawEvent;
      this.handleIncomingFrame(ticket, data);
    };

    const handleError = (rawEvent: unknown): void => {
      if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
        return;
      }
      const err =
        rawEvent !== null && typeof rawEvent === 'object' && 'error' in (rawEvent as object)
          ? (rawEvent as { error?: unknown }).error
          : rawEvent !== null &&
              typeof rawEvent === 'object' &&
              typeof (rawEvent as { message?: unknown }).message === 'string' &&
              typeof (rawEvent as { name?: unknown }).name === 'string'
            ? rawEvent
            : new StdError<'ERR_TRANSPORT', { readonly url: string }>(
                'WebSocket transport error',
                {
                  code: 'ERR_TRANSPORT',
                  context: { url: this.currentUrl },
                }
              );
      const phase: WsErrorPhase = this.currentStatus === 'open' ? 'socket' : 'connect';
      this.reportError(err, phase, this.currentReconnectCount, this.reconnectEnabled);
    };

    const handleClose = (rawEvent: unknown): void => {
      if (settled || ticket !== this.connectionTicket || this.currentStatus === 'closed') {
        return;
      }
      settled = true;
      const closeEv: WsCloseEventLike =
        rawEvent !== null && typeof rawEvent === 'object'
          ? (rawEvent as WsCloseEventLike)
          : {};
      const closeCode = typeof closeEv.code === 'number' ? closeEv.code : undefined;
      const closeReason = typeof closeEv.reason === 'string' ? closeEv.reason : undefined;
      const reasonErr = new WebSocketClosedError(closeCode, closeReason);
      this.handleDisconnect(ticket, reasonErr, closeCode, closeReason, closeEv);
    };

    if (
      typeof socket.addEventListener === 'function' &&
      typeof socket.removeEventListener === 'function'
    ) {
      socket.addEventListener('open', handleOpen);
      socket.addEventListener('message', handleMessage);
      socket.addEventListener('error', handleError);
      socket.addEventListener('close', handleClose);
      this.detachSocketListeners = () => {
        socket.removeEventListener!('open', handleOpen);
        socket.removeEventListener!('message', handleMessage);
        socket.removeEventListener!('error', handleError);
        socket.removeEventListener!('close', handleClose);
      };
    } else {
      socket.onopen = handleOpen;
      socket.onmessage = handleMessage;
      socket.onerror = handleError;
      socket.onclose = handleClose;
      this.detachSocketListeners = () => {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
      };
    }

    if (socket.readyState === WS_READY_STATE_OPEN) {
      handleOpen();
    }
  }

  private handleIncomingFrame(ticket: number, rawData: unknown): void {
    if (this.resetHeartbeatOnAnyMessage) {
      this.clearPendingPongTimeout();
    }

    let parsed: TIncoming;
    try {
      parsed = this.deserializeFn(rawData);
    } catch (parseErr) {
      const wrapped = new WebSocketParseError(rawData, undefined, parseErr);
      this.reportError(wrapped, 'parse', this.currentReconnectCount, true);
      return;
    }

    if (this.isPongFn !== undefined && this.isPongFn(parsed)) {
      this.clearPendingPongTimeout();
      if (!this.forwardPongMessages) {
        return;
      }
    }

    if (this.extractAckIdFn !== undefined && this.pendingAcks.size > 0) {
      const ackId = this.extractAckIdFn(parsed);
      if (ackId !== undefined) {
        const slot = this.pendingAcks.get(ackId);
        if (slot !== undefined) {
          this.pendingAcks.delete(ackId);
          const deferred = slot.deferred;
          releaseAckSlot(slot);
          if (deferred !== null) {
            deferred.resolve(parsed);
          }
          if (!this.forwardAckMessages) {
            return;
          }
        }
      }
    }

    if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
      return;
    }

    if (this.getEventTypeFn !== undefined) {
      const eventType = this.getEventTypeFn(parsed);
      if (eventType !== undefined) {
        const typedSet = this.typedListeners.get(eventType);
        if (typedSet !== undefined) {
          for (const handler of typedSet) {
            try {
              handler(parsed);
            } catch (listenerErr) {
              this.reportError(listenerErr, 'listener', this.currentReconnectCount, true);
            }
          }
        }
      }
    }

    if (this.anyListeners.size > 0) {
      for (const handler of this.anyListeners) {
        try {
          handler(parsed);
        } catch (listenerErr) {
          this.reportError(listenerErr, 'listener', this.currentReconnectCount, true);
        }
      }
    }

    const channel = this.streamChannel;
    if (channel !== null && !channel.isClosed) {
      if (!channel.trySend(parsed) && this.bufferOverflow === 'block') {
        void channel.send(parsed);
      }
    }
  }

  private handleDisconnect(
    ticket: number,
    error: unknown,
    closeCode: number | undefined,
    closeReason: string | undefined,
    closeEvent?: WsCloseEventLike
  ): void {
    this.stopHeartbeat();
    this.teardownActiveSocket(false);

    if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
      return;
    }

    const nextAttempt = this.currentReconnectCount + 1;
    const delayMs = computeBackoffDelay(
      nextAttempt,
      this.initialDelayMs,
      this.maxDelayMs,
      this.backoffFactor,
      this.jitter
    );

    const context: WsReconnectContext = {
      attempt: nextAttempt,
      delayMs,
      error,
      closeCode,
      closeReason,
    };

    let willReconnect = this.reconnectEnabled && nextAttempt <= this.maxRetries;

    if (willReconnect) {
      if (this.shouldReconnectFn !== undefined) {
        try {
          willReconnect = this.shouldReconnectFn(context);
        } catch (predicateErr) {
          this.reportError(predicateErr, 'reconnect', nextAttempt, false);
          this.failAndClose(predicateErr, closeEvent);
          return;
        }
      } else if (closeCode !== undefined && this.nonRetryableCodes.has(closeCode)) {
        willReconnect = false;
      }
    }

    if (this.onCloseHook !== undefined && closeEvent !== undefined) {
      try {
        this.onCloseHook(closeEvent, willReconnect);
      } catch (hookErr) {
        this.reportError(hookErr, 'listener', this.currentReconnectCount, willReconnect);
      }
    }

    const disconnectPhase: WsErrorPhase = isTimeoutError(error)
      ? 'heartbeat'
      : this.currentStatus === 'open'
        ? 'socket'
        : 'connect';

    if (!willReconnect) {
      const finalError =
        this.reconnectEnabled && nextAttempt > this.maxRetries
          ? new MaxRetriesExceededError(this.currentReconnectCount, undefined, error)
          : error;
      this.reportError(finalError, disconnectPhase, this.currentReconnectCount, false);
      this.failAndClose(finalError, undefined);
      return;
    }

    this.currentReconnectCount = nextAttempt;
    this.reportError(error, disconnectPhase, nextAttempt, true);

    if (this.clearQueueOnDisconnect && this.offlineQueue !== null) {
      this.offlineQueue.clear();
    }

    this.rejectPendingAcks(error, true);
    this.transitionStatus('reconnecting');

    if (this.onReconnectHook !== undefined) {
      try {
        this.onReconnectHook(context);
      } catch (hookErr) {
        this.reportError(hookErr, 'listener', nextAttempt, true);
      }
    }

    void this.runReconnectCycle(ticket, context);
  }

  private async runReconnectCycle(ticket: number, context: WsReconnectContext): Promise<void> {
    if (this.beforeReconnectFn !== undefined) {
      try {
        const override = await this.beforeReconnectFn(context);
        if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
          return;
        }
        if (override !== undefined && override !== null) {
          if (override.abort === true) {
            this.failAndClose(context.error, undefined);
            return;
          }
          if (override.url !== undefined) {
            this.currentUrl = override.url;
          }
          if (override.protocols !== undefined) {
            this.currentProtocols = override.protocols;
          }
        }
      } catch (beforeErr) {
        if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
          return;
        }
        this.reportError(beforeErr, 'reconnect', context.attempt, false);
        this.failAndClose(beforeErr, undefined);
        return;
      }
    }

    if (context.delayMs > 0) {
      await sleep(context.delayMs, { unref: this.unref });
      if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
        return;
      }
    }

    this.startAttempt(ticket);
  }

  private failAndClose(reason: unknown, closeEvent: WsCloseEventLike | undefined): void {
    if (closeEvent !== undefined && this.onCloseHook !== undefined) {
      try {
        this.onCloseHook(closeEvent, false);
      } catch (hookErr) {
        this.reportError(hookErr, 'listener', this.currentReconnectCount, false);
      }
    }

    if (this.offlineQueue !== null) {
      this.offlineQueue.clear();
    }

    this.rejectPendingAcks(reason, false);

    const openList = Array.from(this.openWaiters);
    this.openWaiters.clear();
    for (let i = 0; i < openList.length; i++) {
      openList[i].reject(reason);
    }

    const closeList = Array.from(this.closeWaiters);
    this.closeWaiters.clear();
    for (let i = 0; i < closeList.length; i++) {
      closeList[i].reject(reason);
    }

    if (this.externalAbortCleanup !== null) {
      this.externalAbortCleanup();
      this.externalAbortCleanup = null;
    }

    if (this.streamChannel !== null) {
      this.streamChannel.close();
    }

    this.transitionStatus('closed');
  }

  private reportError(
    error: unknown,
    phase: WsErrorPhase,
    attempt: number,
    willReconnect: boolean
  ): void {
    if (this.onErrorHook !== undefined) {
      this.onErrorHook(error, { phase, attempt, willReconnect });
    }
  }

  public waitForOpen(signal?: StdWebSocketOptions<TIncoming, TOutgoing>['signal']): Promise<void> {
    if (isAbortSignalLike(signal) && signal.aborted) {
      return Promise.reject(getAbortReason(signal));
    }

    if (this.currentStatus === 'open') {
      return Promise.resolve();
    }

    if (this.currentStatus === 'closed') {
      return Promise.reject(new WebSocketClosedError());
    }

    const deferred = createDeferred<void>();
    this.openWaiters.add(deferred);

    if (!isAbortSignalLike(signal)) {
      return deferred.promise;
    }

    const onAbort = (): void => {
      this.openWaiters.delete(deferred);
      deferred.reject(getAbortReason(signal));
    };

    signal.addEventListener('abort', onAbort, { once: true });

    return deferred.promise.finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  }

  public waitForMessage(
    eventType: string,
    options?: WsWaitForMessageOptions<TIncoming>
  ): Promise<TIncoming> {
    const signal = options?.signal;
    const timeoutMs = options?.timeoutMs;
    const predicate = options?.predicate;

    if (isAbortSignalLike(signal) && signal.aborted) {
      return Promise.reject(getAbortReason(signal));
    }

    if (this.currentStatus === 'closed') {
      return Promise.reject(new WebSocketClosedError());
    }

    const deferred = createDeferred<TIncoming>();
    const closeWatcher = deferred as unknown as IDeferred<never>;
    this.closeWaiters.add(closeWatcher);

    let clearTimer: (() => void) | null = null;
    let abortCleanup: (() => void) | null = null;

    const unsubscribe = this.on(eventType, (message) => {
      if (predicate !== undefined && !predicate(message)) {
        return;
      }
      cleanup();
      deferred.resolve(message);
    });

    const cleanup = (): void => {
      this.closeWaiters.delete(closeWatcher);
      unsubscribe();
      if (clearTimer !== null) {
        clearTimer();
        clearTimer = null;
      }
      if (abortCleanup !== null) {
        abortCleanup();
        abortCleanup = null;
      }
    };

    if (timeoutMs !== undefined && timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      clearTimer = scheduleTimeout(
        () => {
          cleanup();
          deferred.reject(
            new TimeoutError(
              timeoutMs,
              `Timed out after ${timeoutMs}ms waiting for WebSocket event "${eventType}"`
            )
          );
        },
        timeoutMs,
        this.unref
      );
    }

    if (isAbortSignalLike(signal)) {
      const onAbort = (): void => {
        cleanup();
        deferred.reject(getAbortReason(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      abortCleanup = () => {
        signal.removeEventListener('abort', onAbort);
      };
    }

    return deferred.promise.finally(cleanup);
  }

  private ensureStreamChannel(): IAsyncRingChannel<TIncoming> {
    if (this.streamChannel === null) {
      this.streamChannel = createAsyncRingChannel<TIncoming>({
        capacity: this.bufferSize,
        overflowPolicy: this.bufferOverflow,
      });
    }
    if (this.currentStatus === 'closed' && this.connectionTicket === 0) {
      this.connect();
    }
    return this.streamChannel;
  }

  public async *messages(eventType?: string): AsyncIterableIterator<TIncoming> {
    const channel = this.ensureStreamChannel();
    while (true) {
      const res = await channel.receive();
      if (res.done) {
        return;
      }
      if (eventType === undefined) {
        yield res.value;
      } else if (this.getEventTypeFn !== undefined && this.getEventTypeFn(res.value) === eventType) {
        yield res.value;
      }
    }
  }

  public [Symbol.asyncIterator](): AsyncIterableIterator<TIncoming> {
    return this.messages();
  }

  public [Symbol.dispose](): void {
    this.close();
  }

  public [Symbol.asyncDispose](): Promise<void> {
    this.close();
    return Promise.resolve();
  }
}

/**
 * Factory function creating a configured {@link StdWebSocket} instance.
 *
 * @template TIncoming - Deserialized incoming message type.
 * @template TOutgoing - Outgoing message type.
 */
export function createStdWebSocket<TIncoming = unknown, TOutgoing = unknown>(
  url: string,
  options?: StdWebSocketOptions<TIncoming, TOutgoing>
): StdWebSocket<TIncoming, TOutgoing> {
  return new StdWebSocket<TIncoming, TOutgoing>(url, options);
}

/**
 * Convenience factory creating a {@link StdWebSocket} preconfigured with JSON serialization/deserialization
 * and standard `{ type, id }` envelope extractors when not overridden.
 *
 * @template TIncoming - Expected parsed JSON message type.
 * @template TOutgoing - Outgoing JSON-serializable payload type.
 */
export function createJsonWebSocket<
  TIncoming extends Record<string, unknown> = Record<string, unknown>,
  TOutgoing extends Record<string, unknown> = Record<string, unknown>,
>(
  url: string,
  options?: StdWebSocketOptions<TIncoming, TOutgoing>
): StdWebSocket<TIncoming, TOutgoing> {
  return new StdWebSocket<TIncoming, TOutgoing>(url, {
    serialize: (data) => JSON.stringify(data),
    deserialize: (rawData) => {
      if (typeof rawData === 'string') {
        return JSON.parse(rawData) as TIncoming;
      }
      throw new StdError<'ERR_INVALID_TYPE', { readonly actualType: string }>(
        'Expected string frame for JSON WebSocket deserialization',
        {
          code: 'ERR_INVALID_TYPE',
          context: { actualType: typeof rawData },
        }
      );
    },
    getEventType: (msg) => (typeof msg.type === 'string' ? msg.type : undefined),
    attachAckId: (payload, id) => ({ ...payload, id }) as TOutgoing,
    extractAckId: (msg) =>
      typeof msg.id === 'string' || typeof msg.id === 'number' ? msg.id : undefined,
    ...options,
  });
}

