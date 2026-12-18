// tests/network/event-source/event-source.test.ts (Part 1/3)

import { describe, expect, it, vi } from 'vitest';
import type {SseEvent, SseFetchFn, SseFetchInit, SseResponseLike} from "../../../src/network/event-source/interfaces";
import {SseParser} from "../../../src/network/event-source/parser";
import {NativeEventSourceTransport, parseRetryAfterMs} from "../../../src/network/event-source/transports";
import {
  createJsonEventSource,
  createStdEventSource,
  StdEventSource
} from "../../../src/network/event-source/event-source";
import {
  isEventSourceClosedError,
  isEventSourceParseError,
  isMaxRetriesExceededError,
  isNetworkHttpError,
  isTimeoutError
} from "../../../src/async/errors";

interface ControlledStream {
  readonly response: SseResponseLike;
  pushText(chunk: string): void;
  pushBytes(bytes: Uint8Array): void;
  close(): void;
  error(err: unknown): void;
}

function createControlledSseStream(
  status = 200,
  headersRecord: Record<string, string> = { 'content-type': 'text/event-stream; charset=utf-8' }
): ControlledStream {
  const encoder = new TextEncoder();
  const queue: Uint8Array[] = [];
  let closed = false;
  let failure: unknown = null;
  let wakeReader: (() => void) | null = null;

  const notify = (): void => {
    if (wakeReader !== null) {
      const fn = wakeReader;
      wakeReader = null;
      fn();
    }
  };

  const normalizedHeaders = new Map<string, string>();
  for (const [k, v] of Object.entries(headersRecord)) {
    normalizedHeaders.set(k.toLowerCase(), v);
  }

  const response: SseResponseLike = {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : `Status ${status}`,
    headers: {
      get: (name: string) => normalizedHeaders.get(name.toLowerCase()) ?? null,
    },
    body: {
      getReader: () => ({
        read: async () => {
          while (queue.length === 0 && !closed && failure === null) {
            await new Promise<void>((resolve) => {
              wakeReader = resolve;
            });
          }
          if (queue.length > 0) {
            return { done: false, value: queue.shift()! };
          }
          if (failure !== null) {
            throw failure;
          }
          return { done: true, value: undefined };
        },
        cancel: async () => {
          closed = true;
          notify();
        },
        releaseLock: () => {
          void 0;
        },
      }),
    },
  };

  return {
    response,
    pushText(chunk: string) {
      queue.push(encoder.encode(chunk));
      notify();
    },
    pushBytes(bytes: Uint8Array) {
      queue.push(bytes);
      notify();
    },
    close() {
      closed = true;
      notify();
    },
    error(err: unknown) {
      failure = err;
      notify();
    },
  };
}

describe('SseParser & parseRetryAfterMs', () => {
  it('parses standard WHATWG SSE frames across split chunks, CRLF/CR/LF, BOM, multi-line data, comments, id, and retry', () => {
    const events: Array<{ type: string; data: string; id: string }> = [];
    const retries: number[] = [];
    let activityCount = 0;

    const parser = new SseParser({
      onEvent: (type, data, lastEventId) => {
        events.push({ type, data, id: lastEventId });
      },
      onActivity: () => {
        activityCount++;
      },
      onRetryChange: (ms) => {
        retries.push(ms);
      },
    });

    // Leading UTF-8 BOM + comment line + split CRLF across chunks
    parser.feed('\uFEFF: keep-alive ping\r');
    parser.feed('\nretry: 2500\r\nretry: invalid\r\nid: evt-1\r\nevent: update\r\n');
    parser.feed('data: first line\r\ndata:second line\r\n\r\n');

    // Unnamed event defaults to 'message', retains lastEventId, ignores id containing NUL
    parser.feed('id: bad\0id\ndata: payload-two\n\n');

    // Empty data event dispatches empty string; frame without data does not dispatch
    parser.feed('event: ignored-without-data\n\nid:\ndata:\n\n');

    expect(activityCount).toBe(5);
    expect(retries).toEqual([2500]);
    expect(events).toEqual([
      { type: 'update', data: 'first line\nsecond line', id: 'evt-1' },
      { type: 'message', data: 'payload-two', id: 'evt-1' },
      { type: 'message', data: '', id: '' },
    ]);
  });

  it('parses Retry-After header in delay-seconds and HTTP-date formats', () => {
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs('')).toBeUndefined();
    expect(parseRetryAfterMs('invalid-value')).toBeUndefined();
    expect(parseRetryAfterMs('15')).toBe(15_000);

    const futureDate = new Date(Date.now() + 10_000).toUTCString();
    const parsedFuture = parseRetryAfterMs(futureDate);
    expect(parsedFuture).toBeDefined();
    expect(parsedFuture!).toBeGreaterThan(8_000);
    expect(parsedFuture!).toBeLessThanOrEqual(10_000);
  });
});

// tests/network/event-source/event-source.test.ts (Part 2/3)

describe('StdEventSource — Fetch transport, reconnection, backoff, and heartbeat', () => {
  it('supports POST requests, custom headers, body, and tracks Last-Event-ID across reconnects', async () => {
    vi.useFakeTimers();
    try {
      const capturedInits: SseFetchInit[] = [];
      const streams = [createControlledSseStream(), createControlledSseStream()];
      let callCount = 0;

      const mockFetch: SseFetchFn = async (_url, init) => {
        capturedInits.push(init ?? {});
        return streams[callCount++]!.response;
      };

      const received: SseEvent<string>[] = [];
      const sse = createStdEventSource('https://example.com', {
        fetch: mockFetch,
        method: 'POST',
        headers: { Authorization: 'Bearer token-1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'hello' }),
        initialDelayMs: 500,
        jitter: 'none',
      });

      sse.onAny((ev) => received.push(ev));

      await sse.waitForOpen();
      expect(sse.isOpen).toBe(true);
      expect(capturedInits[0]?.method).toBe('POST');
      expect(capturedInits[0]?.headers?.['Authorization']).toBe('Bearer token-1');
      expect(capturedInits[0]?.body).toBe('{"prompt":"hello"}');

      streams[0]!.pushText('id: 42\ndata: chunk-1\n\n');
      await Promise.resolve();
      await Promise.resolve();

      expect(sse.lastEventId).toBe('42');
      expect(received).toHaveLength(1);
      expect(received[0]?.data).toBe('chunk-1');

      // Simulate unexpected stream drop (EOF)
      streams[0]!.close();
      await Promise.resolve();
      await Promise.resolve();

      expect(sse.status).toBe('reconnecting');
      expect(sse.reconnectCount).toBe(1);

      await vi.advanceTimersByTimeAsync(500);
      await sse.waitForOpen();

      expect(capturedInits[1]?.headers?.['Last-Event-ID']).toBe('42');
      streams[1]!.pushText('id: 43\ndata: chunk-2\n\n');
      await Promise.resolve();
      await Promise.resolve();

      expect(received.map((e) => e.data)).toEqual(['chunk-1', 'chunk-2']);
      sse.close();
      expect(sse.isClosed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops immediately on fatal HTTP 401/403 by default, but retries transient 503 and enforces maxRetries', async () => {
    vi.useFakeTimers();
    try {
      const errors401: unknown[] = [];
      const fetch401: SseFetchFn = async () => createControlledSseStream(401).response;

      const sse401 = createStdEventSource('https://example.com', {
        fetch: fetch401,
        onError: (err) => errors401.push(err),
      });

      await Promise.resolve();
      await Promise.resolve();

      expect(sse401.isClosed).toBe(true);
      expect(sse401.reconnectCount).toBe(0);
      expect(errors401).toHaveLength(1);
      expect(isNetworkHttpError(errors401[0])).toBe(true);
      if (isNetworkHttpError(errors401[0])) {
        expect(errors401[0].status).toBe(401);
      }

      // Transient 503 with maxRetries: 2
      const errors503: unknown[] = [];
      let attempts503 = 0;
      const fetch503: SseFetchFn = async () => {
        attempts503++;
        return createControlledSseStream(503).response;
      };

      const sse503 = createStdEventSource('https://example.com', {
        fetch: fetch503,
        maxRetries: 2,
        initialDelayMs: 100,
        jitter: 'none',
        onError: (err) => errors503.push(err),
      });

      await Promise.resolve();
      await Promise.resolve();
      expect(sse503.status).toBe('reconnecting');

      await vi.advanceTimersByTimeAsync(100);
      await Promise.resolve();
      await Promise.resolve();
      expect(sse503.reconnectCount).toBe(2);

      await vi.advanceTimersByTimeAsync(200);
      await Promise.resolve();
      await Promise.resolve();

      expect(attempts503).toBe(3);
      expect(sse503.isClosed).toBe(true);
      const lastErr = errors503[errors503.length - 1];
      expect(isMaxRetriesExceededError(lastErr)).toBe(true);
      if (isMaxRetriesExceededError(lastErr)) {
        expect(lastErr.attempts).toBe(2);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports beforeReconnect token/URL refresh and aborts reconnection when returning { abort: true }', async () => {
    vi.useFakeTimers();
    try {
      const seenUrls: string[] = [];
      const seenAuths: Array<string | undefined> = [];
      const streams = [createControlledSseStream(), createControlledSseStream()];
      let idx = 0;

      const mockFetch: SseFetchFn = async (url, init) => {
        seenUrls.push(url);
        seenAuths.push(init?.headers?.['Authorization']);
        return streams[idx++]!.response;
      };

      let abortNext = false;
      const sse = createStdEventSource('https://example.com', {
        fetch: mockFetch,
        headers: { Authorization: 'Bearer expired' },
        initialDelayMs: 200,
        jitter: 'none',
        beforeReconnect: async () => {
          if (abortNext) {
            return { abort: true };
          }
          return {
            url: 'https://example.com',
            headers: { Authorization: 'Bearer refreshed' },
          };
        },
      });

      await sse.waitForOpen();
      streams[0]!.close();
      await Promise.resolve();
      await Promise.resolve();

      await vi.advanceTimersByTimeAsync(200);
      await sse.waitForOpen();

      expect(seenUrls).toEqual([
        'https://example.com',
        'https://example.com',
      ]);
      expect(seenAuths).toEqual(['Bearer expired', 'Bearer refreshed']);

      // Second drop triggers beforeReconnect -> { abort: true }
      abortNext = true;
      streams[1]!.close();
      await vi.advanceTimersByTimeAsync(0);

      expect(sse.isClosed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('triggers reconnection when heartbeatTimeoutMs elapses without stream activity', async () => {
    vi.useFakeTimers();
    try {
      const streams = [createControlledSseStream(), createControlledSseStream()];
      let idx = 0;
      const errors: unknown[] = [];

      const sse = createStdEventSource('https://example.com', {
        fetch: async () => streams[idx++]!.response,
        heartbeatTimeoutMs: 1000,
        initialDelayMs: 250,
        jitter: 'none',
        onError: (err) => errors.push(err),
      });

      await sse.waitForOpen();

      // Activity at 700ms resets the 1000ms inactivity timer
      await vi.advanceTimersByTimeAsync(700);
      streams[0]!.pushText(': keep-alive\n\n');
      await Promise.resolve();
      expect(sse.isOpen).toBe(true);

      // Advance another 1000ms with silence -> triggers TimeoutError and enters reconnection
      await vi.advanceTimersByTimeAsync(1000);
      expect(sse.status).toBe('reconnecting');
      expect(isTimeoutError(errors[0])).toBe(true);

      await vi.advanceTimersByTimeAsync(250);
      await sse.waitForOpen();
      expect(sse.isOpen).toBe(true);
      sse.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('integrates cleanly with NativeEventSourceTransport and lazy event type listeners', async () => {
    const registeredTypes = new Set<string>();
    const listeners = new Map<string, Set<(ev: { data?: string; lastEventId?: string }) => void>>();
    let closedCalled = false;

    class FakeNativeEventSource {
      public readonly readyState = 1;
      public readonly url: string;
      public readonly withCredentials?: boolean;

      constructor(url: string, init?: { withCredentials?: boolean }) {
        this.url = url;
        this.withCredentials = init?.withCredentials;
      }

      public addEventListener(
        type: string,
        fn: (ev: { data?: string; lastEventId?: string }) => void
      ): void {
        registeredTypes.add(type);
        let set = listeners.get(type);
        if (set === undefined) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(fn);
      }

      public removeEventListener(
        type: string,
        fn: (ev: { data?: string; lastEventId?: string }) => void
      ): void {
        listeners.get(type)?.delete(fn);
        if ((listeners.get(type)?.size ?? 0) === 0) {
          registeredTypes.delete(type);
        }
      }

      public close(): void {
        closedCalled = true;
      }
    }

    const transport = new NativeEventSourceTransport(FakeNativeEventSource);
    const sse = createStdEventSource('https://example.com', {
      transport,
      credentials: 'include',
      reconnect: false,
    });

    const customEvents: SseEvent<string>[] = [];
    const offCustom = sse.on('custom-alert', (ev) => customEvents.push(ev));

    expect(registeredTypes.has('custom-alert')).toBe(true);

    // Emit open & custom event
    listeners.get('open')?.forEach((fn) => fn({}));
    expect(sse.isOpen).toBe(true);

    listeners
      .get('custom-alert')
      ?.forEach((fn) => fn({ data: 'ping-native', lastEventId: 'n-1' }));
    expect(customEvents).toHaveLength(1);
    expect(customEvents[0]?.data).toBe('ping-native');

    offCustom();
    expect(registeredTypes.has('custom-alert')).toBe(false);

    sse.close();
    expect(closedCalled).toBe(true);
    expect(sse.isClosed).toBe(true);
  });
});

// tests/network/event-source/event-source.test.ts (Part 3/3)

describe('StdEventSource — JSON deserialization, push/pull APIs, backpressure, and disposal', () => {
  it('deserializes JSON payloads via createJsonEventSource and isolates malformed JSON or listener errors', async () => {
    const stream = createControlledSseStream();
    const reportedErrors: Array<{ error: unknown; phase: string }> = [];

    const sse = createJsonEventSource<{ id: number; ok: boolean }>('https://example.com', {
      fetch: async () => stream.response,
      reconnect: false,
      onError: (error, ctx) => reportedErrors.push({ error, phase: ctx.phase }),
    });

    const received: Array<{ id: number; ok: boolean }> = [];
    sse.on('message', () => {
      throw new Error('Listener boom');
    });
    sse.on('message', (ev) => {
      received.push(ev.data);
    });

    await sse.waitForOpen();

    stream.pushText('data: {"id":1,"ok":true}\n\n');
    stream.pushText('data: {broken-json\n\n');
    stream.pushText('data: {"id":2,"ok":false}\n\n');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(received).toEqual([
      { id: 1, ok: true },
      { id: 2, ok: false },
    ]);
    expect(reportedErrors).toHaveLength(3);
    expect(reportedErrors[0]?.phase).toBe('listener');
    expect(isEventSourceParseError(reportedErrors[1]?.error)).toBe(true);
    expect(reportedErrors[1]?.phase).toBe('parse');
    expect(reportedErrors[2]?.phase).toBe('listener');

    sse.close();
  });

  it('supports once(), off(), waitForEvent() with predicate/timeout, and external AbortSignal', async () => {
    vi.useFakeTimers();
    try {
      const stream = createControlledSseStream();
      const abortController = new AbortController();

      const sse = createStdEventSource('https://example.com', {
        fetch: async () => stream.response,
        signal: abortController.signal,
        reconnect: false,
      });

      await sse.waitForOpen();

      let onceCount = 0;
      sse.once('step', () => {
        onceCount++;
      });

      const targetPromise = sse.waitForEvent('step', {
        timeoutMs: 2000,
        predicate: (ev) => ev.data === 'done',
      });

      stream.pushText('event: step\ndata: progress\n\n');
      stream.pushText('event: step\ndata: done\n\n');

      const matched = await targetPromise;
      expect(matched.data).toBe('done');
      expect(onceCount).toBe(1);

      // Timeout when waiting for an event that never arrives
      const timeoutPromise = sse.waitForEvent('never-arrives', { timeoutMs: 300 });
      const advancePromise = vi.advanceTimersByTimeAsync(300);

      let timeoutErr: unknown;
      try {
        await timeoutPromise;
      } catch (err) {
        timeoutErr = err;
      }
      await advancePromise;
      expect(isTimeoutError(timeoutErr)).toBe(true);

      // External AbortSignal closes the client cleanly
      abortController.abort(new Error('Client cancelled'));
      expect(sse.isClosed).toBe(true);
      await expect(sse.waitForOpen()).rejects.toSatisfy((err: unknown) =>
        isEventSourceClosedError(err)
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports AsyncIterable and events(filter) with backpressure, autoConnect: false, and Symbol.dispose', async () => {
    const stream = createControlledSseStream();

    const sse = createStdEventSource('https://example.com', {
      fetch: async () => stream.response,
      autoConnect: false,
      reconnect: false,
      bufferSize: 2,
      bufferOverflow: 'block',
    });

    expect(sse.isClosed).toBe(true);

    // Iterating with events('data') auto-starts connection
    const collected: string[] = [];
    const consumer = (async () => {
      for await (const ev of sse.events('data')) {
        collected.push(ev.data);
        if (collected.length === 3) {
          break;
        }
      }
    })();

    await sse.waitForOpen();

    stream.pushText('event: meta\ndata: ignored\n\n');
    stream.pushText('event: data\ndata: item-1\n\n');
    stream.pushText('event: data\ndata: item-2\n\n');
    stream.pushText('event: data\ndata: item-3\n\n');

    await consumer;
    expect(collected).toEqual(['item-1', 'item-2', 'item-3']);

    // Verify [Symbol.dispose] closes the connection
    const disposable = new StdEventSource('https://example.com', {
      fetch: async () => createControlledSseStream().response,
      reconnect: false,
    });
    disposable[Symbol.dispose]();
    expect(disposable.isClosed).toBe(true);

    sse.close();
  });
});
