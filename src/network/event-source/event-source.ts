// src/network/event-source/event-source.ts

import type {
  IStdEventSource,
  SseBufferOverflowStrategy,
  SseErrorPhase,
  SseEvent,
  SseEventHandler,
  SseJitterStrategy,
  SseReconnectContext,
  SseStatus,
  SseTransport,
  SseTransportCallbacks,
  SseWaitForEventOptions,
  StdEventSourceOptions,
} from './interfaces';
import type { IAsyncRingChannel } from '../../async/ring-channel';
import type { IDeferred } from '../../async/deferred';
import {
  EventSourceClosedError,
  EventSourceParseError,
  MaxRetriesExceededError,
  TimeoutError,
  isNetworkHttpError,
} from '../../async/errors';
import { getAbortReason, isAbortSignalLike, scheduleTimeout } from '../../async/_internal';
import { createDeferred } from '../../async/deferred';
import { createAsyncRingChannel } from '../../async/ring-channel';
import { sleep } from '../../async/sleep';
import { withTimeout } from '../../async/with-timeout';
import {
  HEADER_ACCEPT,
  HEADER_LAST_EVENT_ID,
  MIME_EVENT_STREAM,
  resolveTransport,
} from './transports';

const DEFAULT_METHOD = 'GET';
const DEFAULT_INITIAL_DELAY_MS = 1000;
const DEFAULT_MAX_DELAY_MS = 30000;
const DEFAULT_BACKOFF_FACTOR = 2;
const DEFAULT_BUFFER_SIZE = 64;
const HTTP_STATUS_REQUEST_TIMEOUT = 408;
const HTTP_STATUS_TOO_MANY_REQUESTS = 429;
const HTTP_STATUS_INTERNAL_SERVER_ERROR = 500;

function defaultDeserialize<T>(rawData: string): T {
  return rawData as unknown as T;
}

function defaultShouldReconnect(context: SseReconnectContext): boolean {
  const { error } = context;
  if (isNetworkHttpError(error)) {
    const status = error.status;
    if (
      status === HTTP_STATUS_REQUEST_TIMEOUT ||
      status === HTTP_STATUS_TOO_MANY_REQUESTS ||
      status >= HTTP_STATUS_INTERNAL_SERVER_ERROR
    ) {
      return true;
    }
    return false;
  }
  return true;
}

function computeBackoffDelay(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  factor: number,
  jitter: SseJitterStrategy,
  retryAfterMs?: number
): number {
  const exponent = attempt > 1 ? attempt - 1 : 0;
  const rawExponential = baseDelayMs * Math.pow(factor, exponent);
  const capped = rawExponential < maxDelayMs ? rawExponential : maxDelayMs;
  const jittered = jitter === 'full' ? Math.floor(Math.random() * (capped + 1)) : capped;

  if (retryAfterMs !== undefined && retryAfterMs > jittered) {
    return retryAfterMs < maxDelayMs ? retryAfterMs : maxDelayMs;
  }

  return jittered;
}

/**
 * Runtime-agnostic Server-Sent Events (SSE) client supporting push subscriptions,
 * backpressure-aware async iteration, exponential backoff with jitter, inactivity timeouts,
 * and `Last-Event-ID` tracking.
 *
 * @template T - Deserialized event payload type (defaults to `string`).
 */
export class StdEventSource<T = string> implements IStdEventSource<T> {
  private currentUrl: string;
  private currentStatus: SseStatus = 'closed';
  private currentLastEventId: string;
  private currentReconnectCount = 0;
  private connectionTicket = 0;

  private readonly transport: SseTransport;
  private readonly method: string;
  private readonly headers: Record<string, string>;
  private readonly body: unknown;
  private readonly credentials: StdEventSourceOptions<T>['credentials'];
  private readonly reconnectEnabled: boolean;
  private readonly maxRetries: number;
  private baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly backoffFactor: number;
  private readonly jitter: SseJitterStrategy;
  private readonly heartbeatTimeoutMs: number | undefined;
  private readonly deserialize: (rawData: string, eventType: string) => T;
  private readonly shouldReconnectFn: (context: SseReconnectContext) => boolean;
  private readonly beforeReconnectFn: StdEventSourceOptions<T>['beforeReconnect'];
  private readonly bufferSize: number;
  private readonly bufferOverflow: SseBufferOverflowStrategy;
  private readonly unref: boolean;

  private readonly onOpenHook: StdEventSourceOptions<T>['onOpen'];
  private readonly onErrorHook: StdEventSourceOptions<T>['onError'];
  private readonly onReconnectHook: StdEventSourceOptions<T>['onReconnect'];
  private readonly onStatusChangeHook: StdEventSourceOptions<T>['onStatusChange'];

  private readonly typedListeners: Map<string, Set<SseEventHandler<T>>> = new Map();
  private readonly anyListeners: Set<SseEventHandler<T>> = new Set();
  private readonly openWaiters: Set<IDeferred<void>> = new Set();
  private readonly closeWaiters: Set<IDeferred<never>> = new Set();

  private activeController: AbortController | null = null;
  private clearHeartbeatTimer: (() => void) | null = null;
  private streamChannel: IAsyncRingChannel<SseEvent<T>> | null = null;
  private externalAbortCleanup: (() => void) | null = null;

  constructor(url: string, options: StdEventSourceOptions<T> = {}) {
    this.currentUrl = url;
    this.currentLastEventId = options.initialLastEventId ?? '';
    this.transport = resolveTransport(options.transport, options.fetch, this.currentLastEventId);
    this.method = options.method ?? DEFAULT_METHOD;
    this.headers = options.headers !== undefined ? { ...options.headers } : {};
    this.body = options.body;
    this.credentials = options.credentials;

    this.reconnectEnabled = options.reconnect ?? true;
    this.maxRetries = options.maxRetries ?? Infinity;
    this.baseDelayMs = options.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;
    this.maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
    this.backoffFactor = options.backoffFactor ?? DEFAULT_BACKOFF_FACTOR;
    this.jitter = options.jitter ?? 'full';
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs;
    this.deserialize = options.deserialize ?? defaultDeserialize;
    this.shouldReconnectFn = options.shouldReconnect ?? defaultShouldReconnect;
    this.beforeReconnectFn = options.beforeReconnect;
    this.bufferSize = options.bufferSize ?? DEFAULT_BUFFER_SIZE;
    this.bufferOverflow = options.bufferOverflow ?? 'block';
    this.unref = options.unref ?? false;

    this.onOpenHook = options.onOpen;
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

  public get status(): SseStatus {
    return this.currentStatus;
  }

  public get lastEventId(): string {
    return this.currentLastEventId;
  }

  public get reconnectCount(): number {
    return this.currentReconnectCount;
  }

  public get isOpen(): boolean {
    return this.currentStatus === 'open';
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

  public close(): void {
    this.connectionTicket++;
    this.stopHeartbeat();

    if (this.activeController !== null) {
      this.activeController.abort();
      this.activeController = null;
    }

    if (this.externalAbortCleanup !== null) {
      this.externalAbortCleanup();
      this.externalAbortCleanup = null;
    }

    const closedError = new EventSourceClosedError();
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

  public on(eventType: string, handler: SseEventHandler<T>): () => void {
    let set = this.typedListeners.get(eventType);
    if (set === undefined) {
      set = new Set();
      this.typedListeners.set(eventType, set);
      this.syncNativeTypes();
    }
    set.add(handler);

    return () => {
      this.off(eventType, handler);
    };
  }

  public once(eventType: string, handler: SseEventHandler<T>): () => void {
    const wrapped: SseEventHandler<T> = (event) => {
      this.off(eventType, wrapped);
      handler(event);
    };
    return this.on(eventType, wrapped);
  }

  public onAny(handler: SseEventHandler<T>): () => void {
    this.anyListeners.add(handler);
    return () => {
      this.anyListeners.delete(handler);
    };
  }

  public off(eventType: string, handler?: SseEventHandler<T>): void {
    const set = this.typedListeners.get(eventType);
    if (set === undefined) {
      return;
    }

    if (handler === undefined) {
      this.typedListeners.delete(eventType);
      this.syncNativeTypes();
      return;
    }

    set.delete(handler);
    if (set.size === 0) {
      this.typedListeners.delete(eventType);
      this.syncNativeTypes();
    }
  }

  private transitionStatus(next: SseStatus): void {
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

  private syncNativeTypes(): void {
    if (this.transport.syncEventTypes !== undefined) {
      this.transport.syncEventTypes(new Set(this.typedListeners.keys()));
    }
  }

  private resetHeartbeat(ticket: number, controller: AbortController): void {
    if (this.heartbeatTimeoutMs === undefined || this.heartbeatTimeoutMs <= 0) {
      return;
    }
    this.stopHeartbeat();
    const timeoutMs = this.heartbeatTimeoutMs;
    this.clearHeartbeatTimer = scheduleTimeout(
      () => {
        if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
          return;
        }
        const timeoutErr = new TimeoutError(
          timeoutMs,
          `SSE inactivity timeout exceeded after ${timeoutMs}ms`
        );
        controller.abort(timeoutErr);
        this.handleAttemptFailure(ticket, timeoutErr);
      },
      timeoutMs,
      this.unref
    );
  }

  private stopHeartbeat(): void {
    if (this.clearHeartbeatTimer !== null) {
      this.clearHeartbeatTimer();
      this.clearHeartbeatTimer = null;
    }
  }

  private startAttempt(ticket: number): void {
    if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
      return;
    }

    const controller = new AbortController();
    this.activeController = controller;

    const reqHeaders: Record<string, string> = {
      [HEADER_ACCEPT]: MIME_EVENT_STREAM,
      ...this.headers,
    };

    if (this.currentLastEventId.length > 0) {
      reqHeaders[HEADER_LAST_EVENT_ID] = this.currentLastEventId;
    }

    let attemptFailed = false;

    const callbacks: SseTransportCallbacks = {
      onOpen: (response) => {
        if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
          return;
        }
        this.currentReconnectCount = 0;
        this.transitionStatus('open');
        this.resetHeartbeat(ticket, controller);

        for (const waiter of this.openWaiters) {
          waiter.resolve();
        }
        this.openWaiters.clear();

        if (this.onOpenHook !== undefined) {
          try {
            this.onOpenHook(response);
          } catch (err) {
            this.reportError(err, 'listener', 0, false);
          }
        }
      },

      onActivity: () => {
        if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
          return;
        }
        this.resetHeartbeat(ticket, controller);
      },

      onRetryChange: (retryMs) => {
        if (ticket !== this.connectionTicket) {
          return;
        }
        this.baseDelayMs = retryMs;
      },

      onEvent: (type, rawData, lastEventId, origin) => {
        if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
          return;
        }
        this.currentLastEventId = lastEventId;
        return this.dispatchParsedEvent(type, rawData, lastEventId, origin, controller.signal);
      },

      onError: (error) => {
        if (attemptFailed || ticket !== this.connectionTicket || this.currentStatus === 'closed') {
          return;
        }
        attemptFailed = true;
        this.handleAttemptFailure(ticket, error);
      },
    };

    void this.transport.connect({
      url: this.currentUrl,
      method: this.method,
      headers: reqHeaders,
      body: this.body,
      credentials: this.credentials,
      signal: controller.signal,
      callbacks,
    });
  }

  private handleAttemptFailure(ticket: number, error: unknown): void {
    this.stopHeartbeat();
    this.activeController = null;

    if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
      return;
    }

    const phase: SseErrorPhase = this.currentStatus === 'open' ? 'stream' : 'connect';
    const nextAttempt = this.currentReconnectCount + 1;

    if (!this.reconnectEnabled || nextAttempt > this.maxRetries) {
      const finalError =
        this.reconnectEnabled && nextAttempt > this.maxRetries
          ? new MaxRetriesExceededError(this.currentReconnectCount, undefined, error)
          : error;
      this.reportError(finalError, phase, this.currentReconnectCount, false);
      this.failAndClose(finalError);
      return;
    }

    const retryAfterMs = isNetworkHttpError(error) ? error.retryAfterMs : undefined;
    const delayMs = computeBackoffDelay(
      nextAttempt,
      this.baseDelayMs,
      this.maxDelayMs,
      this.backoffFactor,
      this.jitter,
      retryAfterMs
    );

    const context: SseReconnectContext = {
      attempt: nextAttempt,
      delayMs,
      error,
      lastEventId: this.currentLastEventId,
    };

    let shouldRetry = false;
    try {
      shouldRetry = this.shouldReconnectFn(context);
    } catch (predicateErr) {
      this.reportError(predicateErr, 'reconnect', nextAttempt, false);
      this.failAndClose(predicateErr);
      return;
    }

    if (!shouldRetry) {
      this.reportError(error, phase, this.currentReconnectCount, false);
      this.failAndClose(error);
      return;
    }

    this.currentReconnectCount = nextAttempt;
    this.reportError(error, phase, nextAttempt, true);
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

  private async runReconnectCycle(ticket: number, context: SseReconnectContext): Promise<void> {
    if (this.beforeReconnectFn !== undefined) {
      try {
        const override = await this.beforeReconnectFn(context);
        if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
          return;
        }
        if (override !== undefined && override !== null) {
          if (override.abort === true) {
            this.failAndClose(context.error);
            return;
          }
          if (override.url !== undefined) {
            this.currentUrl = override.url;
          }
          if (override.headers !== undefined) {
            Object.assign(this.headers, override.headers);
          }
        }
      } catch (beforeErr) {
        if (ticket !== this.connectionTicket || this.currentStatus === 'closed') {
          return;
        }
        this.reportError(beforeErr, 'reconnect', context.attempt, false);
        this.failAndClose(beforeErr);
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

  private failAndClose(reason: unknown): void {
    const openList = Array.from(this.openWaiters);
    this.openWaiters.clear();
    for (const waiter of openList) {
      waiter.reject(reason);
    }

    const closeList = Array.from(this.closeWaiters);
    this.closeWaiters.clear();
    for (const waiter of closeList) {
      waiter.reject(reason);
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
    phase: SseErrorPhase,
    attempt: number,
    willReconnect: boolean
  ): void {
    if (this.onErrorHook !== undefined) {
      this.onErrorHook(error, { phase, attempt, willReconnect });
    }
  }

  private dispatchParsedEvent(
    type: string,
    rawData: string,
    lastEventId: string,
    origin: string,
    attemptSignal: AbortSignal
  ): Promise<void> | void {
    let parsedData: T;
    try {
      parsedData = this.deserialize(rawData, type);
    } catch (parseErr) {
      const wrapped = new EventSourceParseError(type, rawData, undefined, parseErr);
      this.reportError(wrapped, 'parse', this.currentReconnectCount, true);
      return;
    }

    const event: SseEvent<T> = {
      type,
      data: parsedData,
      lastEventId,
      origin,
    };

    const typedSet = this.typedListeners.get(type);
    if (typedSet !== undefined) {
      for (const handler of typedSet) {
        try {
          handler(event);
        } catch (listenerErr) {
          this.reportError(listenerErr, 'listener', this.currentReconnectCount, true);
        }
      }
    }

    if (this.anyListeners.size > 0) {
      for (const handler of this.anyListeners) {
        try {
          handler(event);
        } catch (listenerErr) {
          this.reportError(listenerErr, 'listener', this.currentReconnectCount, true);
        }
      }
    }

    const channel = this.streamChannel;
    if (channel !== null && !channel.isClosed) {
      if (channel.trySend(event)) {
        return;
      }
      if (this.bufferOverflow === 'block') {
        return channel.send(event, { signal: attemptSignal });
      }
    }
  }
// src/network/event-source/event-source.ts (Part 2B-2)

  public waitForOpen(signal?: StdEventSourceOptions<T>['signal']): Promise<void> {
    if (isAbortSignalLike(signal) && signal.aborted) {
      return Promise.reject(getAbortReason(signal));
    }

    if (this.currentStatus === 'open') {
      return Promise.resolve();
    }

    if (this.currentStatus === 'closed') {
      return Promise.reject(new EventSourceClosedError());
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

  public waitForEvent(
    eventType: string,
    options?: SseWaitForEventOptions<T>
  ): Promise<SseEvent<T>> {
    const signal = options?.signal;
    const timeoutMs = options?.timeoutMs;
    const predicate = options?.predicate;

    if (isAbortSignalLike(signal) && signal.aborted) {
      return Promise.reject(getAbortReason(signal));
    }

    if (this.currentStatus === 'closed') {
      return Promise.reject(new EventSourceClosedError());
    }

    const deferred = createDeferred<SseEvent<T>>();
    const closeWatcher = deferred as unknown as IDeferred<never>;
    this.closeWaiters.add(closeWatcher);

    const unsubscribe = this.on(eventType, (event) => {
      if (predicate !== undefined && !predicate(event)) {
        return;
      }
      this.closeWaiters.delete(closeWatcher);
      unsubscribe();
      deferred.resolve(event);
    });

    const cleanup = (): void => {
      this.closeWaiters.delete(closeWatcher);
      unsubscribe();
    };

    if (timeoutMs !== undefined) {
      return withTimeout(deferred.promise, timeoutMs, {
        signal: signal as AbortSignal | undefined,
        unref: this.unref,
      }).finally(cleanup);
    }


    if (isAbortSignalLike(signal)) {
      const onAbort = (): void => {
        cleanup();
        deferred.reject(getAbortReason(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      return deferred.promise.finally(() => {
        signal.removeEventListener('abort', onAbort);
        cleanup();
      });
    }

    return deferred.promise.finally(cleanup);
  }

  private ensureStreamChannel(): IAsyncRingChannel<SseEvent<T>> {
    if (this.streamChannel === null) {
      this.streamChannel = createAsyncRingChannel<SseEvent<T>>({
        capacity: this.bufferSize,
        overflowPolicy: this.bufferOverflow,
      });
    }
    if (this.currentStatus === 'closed' && this.connectionTicket === 0) {
      this.connect();
    }
    return this.streamChannel;
  }

  public async *events(eventType?: string): AsyncIterableIterator<SseEvent<T>> {
    const channel = this.ensureStreamChannel();
    while (true) {
      const res = await channel.receive();
      if (res.done) {
        return;
      }
      if (eventType === undefined || res.value.type === eventType) {
        yield res.value;
      }
    }
  }

  public [Symbol.asyncIterator](): AsyncIterableIterator<SseEvent<T>> {
    return this.events();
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
 * Factory function creating a configured {@link StdEventSource} instance.
 *
 * @template T - Deserialized event payload type (defaults to `string`).
 */
export function createStdEventSource<T = string>(
  url: string,
  options?: StdEventSourceOptions<T>
): StdEventSource<T> {
  return new StdEventSource<T>(url, options);
}

/**
 * Convenience factory creating a {@link StdEventSource} preconfigured with `JSON.parse` deserialization.
 *
 * @template T - Expected parsed JSON payload type.
 */
export function createJsonEventSource<T = unknown>(
  url: string,
  options?: Omit<StdEventSourceOptions<T>, 'deserialize'>
): StdEventSource<T> {
  return new StdEventSource<T>(url, {
    ...options,
    deserialize: (rawData) => JSON.parse(rawData) as T,
  });
}
