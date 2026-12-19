import type {
  SseFetchFn,
  SseTransport,
  SseTransportConnectParams,
  SseTransportMode,
} from './interfaces';
import { StdError } from '../../errors';
import { NetworkHttpError } from '../../async/errors';
import { SseParser } from './parser';

const EVENT_OPEN = 'open';
const EVENT_ERROR = 'error';
const EVENT_MESSAGE = 'message';
export const HEADER_ACCEPT = 'Accept';
export const HEADER_LAST_EVENT_ID = 'Last-Event-ID';
export const MIME_EVENT_STREAM = 'text/event-stream';

const HEADER_LAST_EVENT_ID_LOWER = 'last-event-id';
const HEADER_RETRY_AFTER = 'retry-after';
const HEADER_CONTENT_TYPE = 'content-type';

const CHAR_ZERO = '0'.charCodeAt(0);
const CHAR_NINE = '9'.charCodeAt(0);
const MS_PER_SECOND = 1000;

/**
 * Parses an HTTP `Retry-After` header value (delay-seconds or HTTP-date) into milliseconds.
 * Returns `undefined` when absent or invalid.
 */
export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (headerValue === null) {
    return undefined;
  }

  const trimmed = headerValue.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  let isDigits = true;
  let seconds = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < CHAR_ZERO || code > CHAR_NINE) {
      isDigits = false;
      break;
    }
    seconds = seconds * 10 + (code - CHAR_ZERO);
  }

  if (isDigits) {
    return seconds * MS_PER_SECOND;
  }

  const targetTime = Date.parse(trimmed);
  if (!Number.isNaN(targetTime)) {
    const delta = targetTime - Date.now();
    return delta > 0 ? delta : 0;
  }

  return undefined;
}

/**
 * SSE transport built on top of runtime-agnostic `fetch` + `ReadableStream`.
 * Supports custom HTTP methods, request bodies, custom headers (including `Last-Event-ID`),
 * HTTP status inspection, `Retry-After` extraction, and backpressure-aware chunk streaming.
 */
export class FetchSseTransport implements SseTransport {
  private readonly fetchImpl: SseFetchFn;
  private readonly parser: SseParser;
  private activeCallbacks: SseTransportConnectParams['callbacks'] | null = null;
  private activeOrigin = '';

  constructor(fetchImpl: SseFetchFn, initialLastEventId = '') {
    this.fetchImpl = fetchImpl;
    this.parser = new SseParser(
      {
        onEvent: (type, data, lastEventId) =>
          this.activeCallbacks?.onEvent(type, data, lastEventId, this.activeOrigin),
        onActivity: () => this.activeCallbacks?.onActivity(),
        onRetryChange: (retryMs) => this.activeCallbacks?.onRetryChange(retryMs),
      },
      initialLastEventId
    );
  }

  public async connect(params: SseTransportConnectParams): Promise<void> {
    const { url, method, headers, body, credentials, signal, callbacks } = params;

    this.activeCallbacks = callbacks;
    this.activeOrigin = resolveOrigin(url);
    this.parser.resetFrameState();

    const lastId = headers[HEADER_LAST_EVENT_ID] ?? headers[HEADER_LAST_EVENT_ID_LOWER];
    if (lastId !== undefined) {
      this.parser.setLastEventId(lastId);
    }

    let reader: ReturnType<NonNullable<Awaited<ReturnType<SseFetchFn>>['body']>['getReader']> | null =
      null;

    try {
      const response = await this.fetchImpl(url, {
        method,
        headers,
        body,
        credentials,
        signal,
      });

      if (signal.aborted) {
        return;
      }

      if (!response.ok) {
        const retryAfterMs = parseRetryAfterMs(response.headers.get(HEADER_RETRY_AFTER));
        callbacks.onError(
          new NetworkHttpError(response.status, response.statusText, url, retryAfterMs)
        );
        return;
      }

      const contentType = response.headers.get(HEADER_CONTENT_TYPE);
      if (
        contentType !== null &&
        contentType.toLowerCase().indexOf(MIME_EVENT_STREAM) === -1
      ) {
        callbacks.onError(
          new NetworkHttpError(
            response.status,
            response.statusText,
            url,
            undefined,
            `Expected Content-Type "${MIME_EVENT_STREAM}", received "${contentType}"`
          )
        );
        return;
      }

      if (response.body === null) {
        callbacks.onError(
          new StdError<'ERR_TRANSPORT', { readonly url: string }>(
            `SSE response from ${url} has an empty body stream`,
            {
              code: 'ERR_TRANSPORT',
              context: { url },
            }
          )
        );
        return;
      }

      callbacks.onOpen(response);

      reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: false });

      while (!signal.aborted) {
        const { done, value } = await reader.read();

        if (signal.aborted) {
          return;
        }

        if (done) {
          const finalFlush = decoder.decode();
          if (finalFlush.length > 0) {
            const pending = this.parser.feed(finalFlush);
            if (pending !== undefined) {
              await pending;
            }
          }
          callbacks.onError(
            new StdError<'ERR_TRANSPORT', { readonly url: string }>(
              'SSE stream closed by server (EOF)',
              {
                code: 'ERR_TRANSPORT',
                context: { url },
              }
            )
          );
          return;
        }

        if (value !== undefined && value.byteLength > 0) {
          const text = decoder.decode(value, { stream: true });
          if (text.length > 0) {
            const pending = this.parser.feed(text);
            if (pending !== undefined) {
              await pending;
            }
          }
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        callbacks.onError(error);
      }
    } finally {
      if (reader !== null) {
        try {
          await reader.cancel();
        } catch {
          void 0;
        }
        try {
          reader.releaseLock();
        } catch {
          void 0;
        }
      }
      this.activeCallbacks = null;
    }
  }
}

interface UrlConstructorLike {
  new (url: string, base?: string): { readonly origin: string };
  canParse?(url: string, base?: string): boolean;
}

function resolveOrigin(url: string): string {
  const UrlCtor =
    typeof globalThis === 'object' && globalThis !== null
      ? (globalThis as { URL?: UrlConstructorLike }).URL
      : undefined;

  if (typeof UrlCtor === 'function') {
    const base =
      typeof globalThis === 'object' &&
      globalThis !== null &&
      typeof (globalThis as { location?: { href?: unknown } }).location?.href === 'string'
        ? (globalThis as unknown as { location: { href: string } }).location.href
        : undefined;

    if (typeof UrlCtor.canParse === 'function') {
      return UrlCtor.canParse(url, base) ? new UrlCtor(url, base).origin : url;
    }

    if (base !== undefined || url.indexOf('://') !== -1) {
      return new UrlCtor(url, base).origin;
    }
  }

  return url;
}

interface NativeMessageEventLike {
  readonly data?: unknown;
  readonly lastEventId?: string;
  readonly origin?: string;
}

interface NativeEventSourceLike {
  readonly readyState: number;
  addEventListener(type: string, listener: (event: NativeMessageEventLike) => void): void;
  removeEventListener(type: string, listener: (event: NativeMessageEventLike) => void): void;
  close(): void;
}

type NativeEventSourceConstructor = new (
  url: string,
  init?: { readonly withCredentials?: boolean }
) => NativeEventSourceLike;

function getGlobalEventSource(): NativeEventSourceConstructor | undefined {
  if (typeof globalThis === 'object' && globalThis !== null) {
    const candidate = (globalThis as { EventSource?: unknown }).EventSource;
    if (typeof candidate === 'function') {
      return candidate as NativeEventSourceConstructor;
    }
  }
  return undefined;
}

function getGlobalFetch(): SseFetchFn | undefined {
  if (typeof globalThis === 'object' && globalThis !== null) {
    const candidate = (globalThis as { fetch?: unknown }).fetch;
    if (typeof candidate === 'function') {
      return (candidate as SseFetchFn).bind(globalThis);
    }
  }
  return undefined;
}

/**
 * SSE transport wrapping `globalThis.EventSource`.
 *
 * Delegates low-level framing to the runtime's native implementation (supporting browser `withCredentials`
 * cookies), while disabling native auto-retry on errors so {@link StdEventSource} retains full control
 * over backoff jitter, `beforeReconnect` hooks, `maxRetries`, and inactivity timeouts.
 */
export class NativeEventSourceTransport implements SseTransport {
  private readonly EventSourceCtor: NativeEventSourceConstructor;
  private activeSource: NativeEventSourceLike | null = null;
  private activeCallbacks: SseTransportConnectParams['callbacks'] | null = null;
  private activeUrl = '';
  private openHandler: ((event: NativeMessageEventLike) => void) | null = null;
  private errorHandler: ((event: NativeMessageEventLike) => void) | null = null;
  private trackedTypes: Set<string> = new Set([EVENT_MESSAGE]);
  private readonly boundHandlers: Map<string, (event: NativeMessageEventLike) => void> = new Map();

  constructor(eventSourceCtor?: NativeEventSourceConstructor) {
    const ctor = eventSourceCtor ?? getGlobalEventSource();
    if (ctor === undefined) {
      throw new StdError<'ERR_UNSUPPORTED_RUNTIME', { readonly api: 'EventSource' }>(
        'Native EventSource is not available in the current runtime',
        {
          code: 'ERR_UNSUPPORTED_RUNTIME',
          context: { api: 'EventSource' },
        }
      );
    }
    this.EventSourceCtor = ctor;
  }

  public syncEventTypes(eventTypes: ReadonlySet<string>): void {
    const nextTypes = new Set<string>(eventTypes);
    nextTypes.add(EVENT_MESSAGE);

    if (this.activeSource !== null) {
      for (const existingType of this.trackedTypes) {
        if (!nextTypes.has(existingType)) {
          const handler = this.boundHandlers.get(existingType);
          if (handler !== undefined) {
            this.activeSource.removeEventListener(existingType, handler);
            this.boundHandlers.delete(existingType);
          }
        }
      }

      for (const nextType of nextTypes) {
        if (!this.boundHandlers.has(nextType)) {
          this.attachListener(this.activeSource, nextType);
        }
      }
    }

    this.trackedTypes = nextTypes;
  }

  public connect(params: SseTransportConnectParams): void {
    const { url, credentials, signal, callbacks } = params;

    this.cleanup();

    if (signal.aborted) {
      return;
    }

    this.activeCallbacks = callbacks;
    this.activeUrl = url;

    let es: NativeEventSourceLike;
    try {
      es = new this.EventSourceCtor(url, {
        withCredentials: credentials === 'include',
      });
    } catch (error) {
      callbacks.onError(error);
      return;
    }

    this.activeSource = es;

    const onAbort = (): void => {
      this.cleanup();
    };

    signal.addEventListener('abort', onAbort, { once: true });

    const handleOpen = (): void => {
      if (signal.aborted || this.activeSource !== es) {
        return;
      }
      callbacks.onActivity();
      callbacks.onOpen(undefined);
    };

    const handleError = (): void => {
      if (signal.aborted || this.activeSource !== es) {
        return;
      }
      signal.removeEventListener('abort', onAbort);
      this.cleanup();
      callbacks.onError(
        new StdError<'ERR_TRANSPORT', { readonly url: string }>(
          `Native EventSource connection error for ${url}`,
          {
            code: 'ERR_TRANSPORT',
            context: { url },
          }
        )
      );
    };

    this.openHandler = handleOpen;
    this.errorHandler = handleError;
    es.addEventListener(EVENT_OPEN, handleOpen);
    es.addEventListener(EVENT_ERROR, handleError);

    for (const eventType of this.trackedTypes) {
      this.attachListener(es, eventType);
    }
  }

  private attachListener(es: NativeEventSourceLike, eventType: string): void {
    const handler = (event: NativeMessageEventLike): void => {
      const callbacks = this.activeCallbacks;
      if (callbacks === null || this.activeSource !== es) {
        return;
      }
      callbacks.onActivity();
      const data = typeof event.data === 'string' ? event.data : String(event.data ?? '');
      const lastEventId = typeof event.lastEventId === 'string' ? event.lastEventId : '';
      const origin =
        typeof event.origin === 'string' && event.origin.length > 0
          ? event.origin
          : this.activeUrl;
      void callbacks.onEvent(eventType, data, lastEventId, origin);
    };

    this.boundHandlers.set(eventType, handler);
    es.addEventListener(eventType, handler);
  }

  private cleanup(): void {
    const es = this.activeSource;
    const onOpen = this.openHandler;
    const onError = this.errorHandler;
    this.activeSource = null;
    this.activeCallbacks = null;
    this.openHandler = null;
    this.errorHandler = null;

    if (es !== null) {
      if (onOpen !== null) {
        es.removeEventListener(EVENT_OPEN, onOpen);
      }
      if (onError !== null) {
        es.removeEventListener(EVENT_ERROR, onError);
      }
      for (const [eventType, handler] of this.boundHandlers) {
        try {
          es.removeEventListener(eventType, handler);
        } catch {
          void 0;
        }
      }
      try {
        es.close();
      } catch {
        void 0;
      }
    }

    this.boundHandlers.clear();
  }
}

/**
 * Resolves the concrete {@link SseTransport} instance from user options.
 */
export function resolveTransport(
  mode: SseTransportMode | SseTransport | undefined,
  customFetch: SseFetchFn | undefined,
  initialLastEventId: string
): SseTransport {
  if (mode !== undefined && typeof mode === 'object') {
    return mode;
  }

  const resolvedMode: SseTransportMode = mode ?? 'auto';

  if (resolvedMode === 'fetch') {
    const fetchFn = customFetch ?? getGlobalFetch();
    if (fetchFn === undefined) {
      throw new StdError<'ERR_UNSUPPORTED_RUNTIME', { readonly api: 'fetch' }>(
        'Fetch API is not available in the current runtime',
        {
          code: 'ERR_UNSUPPORTED_RUNTIME',
          context: { api: 'fetch' },
        }
      );
    }
    return new FetchSseTransport(fetchFn, initialLastEventId);
  }

  if (resolvedMode === 'native') {
    return new NativeEventSourceTransport();
  }

  const fetchFn = customFetch ?? getGlobalFetch();
  if (fetchFn !== undefined) {
    return new FetchSseTransport(fetchFn, initialLastEventId);
  }

  const nativeCtor = getGlobalEventSource();
  if (nativeCtor !== undefined) {
    return new NativeEventSourceTransport(nativeCtor);
  }

  throw new StdError<'ERR_UNSUPPORTED_RUNTIME', { readonly api: 'fetch | EventSource' }>(
    'Neither Fetch API nor EventSource is available in the current runtime',
    {
      code: 'ERR_UNSUPPORTED_RUNTIME',
      context: { api: 'fetch | EventSource' },
    }
  );


}
