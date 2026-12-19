// tests/network/web-socket/web-socket.test.ts

import { describe, expect, it, vi } from 'vitest';
import type {
  WebSocketLike,
  WebSocketPayload,
  WsStatus,
} from '../../../src/network/web-socket';
import {
  StdWebSocket,
  createJsonWebSocket,
  createStdWebSocket,
} from '../../../src/network/web-socket';
import {
  isMaxRetriesExceededError,
  isTimeoutError,
  isWebSocketClosedError,
  isWebSocketParseError,
  isWebSocketQueueFullError,
} from '../../../src/async/errors';

class MockWebSocket implements WebSocketLike {
  public readyState = 0;
  public bufferedAmount = 0;
  public protocol = '';
  public extensions = '';
  public binaryType = 'arraybuffer';

  public readonly url: string;
  public readonly requestedProtocols?: string | string[];
  public readonly sentFrames: WebSocketPayload[] = [];
  public closeCalls: Array<{ code?: number; reason?: string }> = [];

  public onopen: ((event: unknown) => void) | null = null;
  public onmessage: ((event: unknown) => void) | null = null;
  public onerror: ((event: unknown) => void) | null = null;
  public onclose: ((event: unknown) => void) | null = null;

  private readonly listeners: Map<string, Set<(event: unknown) => void>> = new Map();
  private readonly useLegacyCallbacks: boolean;

  constructor(url: string, protocols?: string | string[], useLegacyCallbacks = false) {
    this.url = url;
    this.requestedProtocols = protocols;
    this.useLegacyCallbacks = useLegacyCallbacks;

    if (useLegacyCallbacks) {
      this.addEventListener = undefined;
      this.removeEventListener = undefined;
    }
  }

  public addEventListener?: (type: string, listener: (event: unknown) => void) => void = (
    type,
    listener
  ) => {
    let set = this.listeners.get(type);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  };

  public removeEventListener?: (type: string, listener: (event: unknown) => void) => void = (
    type,
    listener
  ) => {
    this.listeners.get(type)?.delete(listener);
  };

  public send(data: WebSocketPayload): void {
    if (this.readyState !== 1) {
      throw new Error('MockWebSocket is not open');
    }
    this.sentFrames.push(data);
  }

  public close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.dispatch('close', { code: code ?? 1000, reason: reason ?? '', wasClean: true });
  }

  public emitOpen(protocol = ''): void {
    this.protocol = protocol;
    this.readyState = 1;
    this.dispatch('open', {});
  }

  public emitMessage(data: unknown): void {
    this.dispatch('message', { data });
  }

  public emitError(error?: unknown): void {
    this.dispatch('error', error !== undefined ? { error } : {});
  }

  public emitClose(code = 1006, reason = '', wasClean = false): void {
    this.readyState = 3;
    this.dispatch('close', { code, reason, wasClean });
  }

  private dispatch(type: string, event: unknown): void {
    if (!this.useLegacyCallbacks) {
      const set = this.listeners.get(type);
      if (set !== undefined) {
        for (const fn of Array.from(set)) {
          fn(event);
        }
      }
      return;
    }

    if (type === 'open' && this.onopen !== null) {
      this.onopen(event);
    } else if (type === 'message' && this.onmessage !== null) {
      this.onmessage(event);
    } else if (type === 'error' && this.onerror !== null) {
      this.onerror(event);
    } else if (type === 'close' && this.onclose !== null) {
      this.onclose(event);
    }
  }
}

describe('StdWebSocket — Lifecycle FSM, reconnection, backoff, and race isolation', () => {
  it('transitions cleanly across connecting -> open -> reconnecting -> closed and supports legacy on* handlers', async () => {
    vi.useFakeTimers();
    try {
      const sockets: MockWebSocket[] = [];
      const statuses: Array<[WsStatus, WsStatus]> = [];
      let reconnectHookCalls = 0;

      const ws = createStdWebSocket<string, string>('wss://example.com', {
        webSocketFactory: (url, protocols) => {
          const sock = new MockWebSocket(url, protocols, true);
          sockets.push(sock);
          return sock;
        },
        protocols: ['v1.json'],
        initialDelayMs: 400,
        jitter: 'none',
        onStatusChange: (next, prev) => statuses.push([next, prev]),
        onReconnect: () => {
          reconnectHookCalls++;
        },
      });

      expect(ws.status).toBe('connecting');
      expect(ws.isConnecting).toBe(true);
      expect(sockets).toHaveLength(1);
      expect(sockets[0]?.requestedProtocols).toEqual(['v1.json']);

      sockets[0]!.emitOpen('v1.json');
      await ws.waitForOpen();

      expect(ws.status).toBe('open');
      expect(ws.isOpen).toBe(true);
      expect(ws.protocol).toBe('v1.json');

      // Unexpected abnormal disconnect (1006) triggers reconnection
      sockets[0]!.emitClose(1006, 'Abnormal closure', false);
      expect(ws.status).toBe('reconnecting');
      expect(ws.reconnectCount).toBe(1);
      expect(reconnectHookCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(400);
      expect(sockets).toHaveLength(2);

      sockets[1]!.emitOpen('v1.json');
      await ws.waitForOpen();
      expect(ws.isOpen).toBe(true);
      expect(ws.reconnectCount).toBe(0);

      // Intentional close(1000) does not reconnect
      ws.close(1000, 'Client shutdown');
      expect(ws.isClosed).toBe(true);
      expect(sockets[1]?.closeCalls).toEqual([{ code: 1000, reason: 'Client shutdown' }]);
      expect(statuses).toEqual([
        ['connecting', 'closed'],
        ['open', 'connecting'],
        ['reconnecting', 'open'],
        ['open', 'reconnecting'],
        ['closed', 'open'],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops immediately on nonRetryableCloseCodes (1000, 1008) and enforces maxRetries', async () => {
    vi.useFakeTimers();
    try {
      const sockets1008: MockWebSocket[] = [];
      const ws1008 = createStdWebSocket('wss://example.com', {
        webSocketFactory: (url) => {
          const s = new MockWebSocket(url);
          sockets1008.push(s);
          return s;
        },
      });

      sockets1008[0]!.emitOpen();
      sockets1008[0]!.emitClose(1008, 'Policy violation');
      expect(ws1008.isClosed).toBe(true);
      expect(ws1008.reconnectCount).toBe(0);

      // Enforce maxRetries: 2 on repeated 1006 drops
      const socketsRetry: MockWebSocket[] = [];
      const closeEvents: Array<{ code?: number; willReconnect: boolean }> = [];

      const wsRetry = createStdWebSocket('wss://example.com', {
        webSocketFactory: (url) => {
          const s = new MockWebSocket(url);
          socketsRetry.push(s);
          return s;
        },
        maxRetries: 2,
        initialDelayMs: 100,
        jitter: 'none',
        onClose: (ev, willReconnect) => {
          closeEvents.push({ code: ev.code, willReconnect });
        },
      });

      let openRejection: unknown;
      const openWaitPromise = wsRetry.waitForOpen().catch((err) => {
        openRejection = err;
      });

      socketsRetry[0]!.emitClose(1006);
      expect(wsRetry.status).toBe('reconnecting');

      await vi.advanceTimersByTimeAsync(100);
      socketsRetry[1]!.emitClose(1006);
      expect(wsRetry.reconnectCount).toBe(2);

      await vi.advanceTimersByTimeAsync(200);
      socketsRetry[2]!.emitClose(1006);
      await openWaitPromise;

      expect(socketsRetry).toHaveLength(3);
      expect(wsRetry.isClosed).toBe(true);
      expect(isMaxRetriesExceededError(openRejection)).toBe(true);
      if (isMaxRetriesExceededError(openRejection)) {
        expect(openRejection.attempts).toBe(2);
      }
      expect(closeEvents).toEqual([
        { code: 1006, willReconnect: true },
        { code: 1006, willReconnect: true },
        { code: 1006, willReconnect: false },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports beforeReconnect URL/protocol refresh and aborts reconnection on { abort: true }', async () => {
    vi.useFakeTimers();
    try {
      const sockets: MockWebSocket[] = [];
      let shouldAbort = false;

      const ws = createStdWebSocket('wss://example.com', {
        webSocketFactory: (url, protocols) => {
          const s = new MockWebSocket(url, protocols);
          sockets.push(s);
          return s;
        },
        initialDelayMs: 150,
        jitter: 'none',
        beforeReconnect: async () => {
          if (shouldAbort) {
            return { abort: true };
          }
          return {
            url: 'wss://example.com',
            protocols: 'v2.json',
          };
        },
      });

      sockets[0]!.emitOpen();
      sockets[0]!.emitClose(1006);

      await vi.advanceTimersByTimeAsync(150);
      expect(sockets).toHaveLength(2);
      expect(sockets[1]?.url).toBe('wss://example.com');
      expect(sockets[1]?.requestedProtocols).toBe('v2.json');
      expect(ws.url).toBe('wss://example.com');

      sockets[1]!.emitOpen('v2.json');
      shouldAbort = true;
      sockets[1]!.emitClose(1006);

      await Promise.resolve();
      await Promise.resolve();
      expect(ws.isClosed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('isolates stale socket events via connectionTicket when reconnecting or closing rapidly', async () => {
    vi.useFakeTimers();
    try {
      const sockets: MockWebSocket[] = [];
      const received: unknown[] = [];

      const ws = createStdWebSocket('wss://example.com', {
        webSocketFactory: (url) => {
          const s = new MockWebSocket(url);
          sockets.push(s);
          return s;
        },
      });

      ws.onAny((msg) => received.push(msg));

      const staleSocket = sockets[0]!;
      ws.close();
      expect(ws.isClosed).toBe(true);

      // Re-open creates ticket #2
      ws.connect();
      const freshSocket = sockets[1]!;

      // Stale socket emits open & message after ticket incremented -> ignored and closed
      staleSocket.emitOpen();
      staleSocket.emitMessage('stale-payload');
      expect(received).toEqual([]);
      expect(staleSocket.closeCalls.length).toBeGreaterThanOrEqual(1);

      freshSocket.emitOpen();
      freshSocket.emitMessage('fresh-payload');
      expect(received).toEqual(['fresh-payload']);

      ws.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('StdWebSocket — Application-level Heartbeat (ping/pong)', () => {
  it('sends periodic pings, resets pong timeout on pong or activity, and reconnects on pong timeout', async () => {
    vi.useFakeTimers();
    try {
      const sockets: MockWebSocket[] = [];
      const errors: Array<{ error: unknown; phase: string }> = [];

      const ws = createJsonWebSocket<{ type: string; data?: string }, { type: string }>(
        'wss://example.com',
        {
          webSocketFactory: (url) => {
            const s = new MockWebSocket(url);
            sockets.push(s);
            return s;
          },
          pingIntervalMs: 1000,
          pongTimeoutMs: 400,
          createPing: () => ({ type: 'ping' }),
          isPong: (msg) => msg.type === 'pong',
          initialDelayMs: 200,
          jitter: 'none',
          onError: (error, ctx) => errors.push({ error, phase: ctx.phase }),
        }
      );

      const forwarded: unknown[] = [];
      ws.onAny((msg) => forwarded.push(msg));

      sockets[0]!.emitOpen();

      // At 1000ms first ping is sent
      await vi.advanceTimersByTimeAsync(1000);
      expect(sockets[0]?.sentFrames).toEqual(['{"type":"ping"}']);

      // Any regular message (with default resetHeartbeatOnAnyMessage: true) also clears pending pong timeout
      sockets[0]!.emitMessage('{"type":"data","data":"alive"}');
      expect(forwarded).toEqual([{ type: 'data', data: 'alive' }]);

      // Advance past original pong deadline (1400ms) -> still open (current time: 1300ms)
      await vi.advanceTimersByTimeAsync(300);
      expect(ws.isOpen).toBe(true);

      // Second ping at 2000ms (+700ms), no pong arrives -> pongTimeoutMs (400ms) triggers disconnect at 2400ms
      await vi.advanceTimersByTimeAsync(700);
      expect(sockets[0]?.sentFrames).toHaveLength(2);

      await vi.advanceTimersByTimeAsync(400);
      expect(ws.status).toBe('reconnecting');
      expect(errors).toHaveLength(1);
      expect(isTimeoutError(errors[0]?.error)).toBe(true);

      // Reconnects after backoff
      await vi.advanceTimersByTimeAsync(200);
      expect(sockets).toHaveLength(2);
      sockets[1]!.emitOpen();
      expect(ws.isOpen).toBe(true);

      ws.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('StdWebSocket — Offline ring buffer policies, flush, and trySend()', () => {
  it('buffers messages while connecting and flushes them in strict FIFO order on open', () => {
    const sockets: MockWebSocket[] = [];
    const ws = createStdWebSocket<string, string>('wss://example.com', {
      webSocketFactory: (url) => {
        const s = new MockWebSocket(url);
        sockets.push(s);
        return s;
      },
      maxQueueSize: 4,
      queueOverflow: 'dropOldest',
    });

    expect(ws.send('msg-1')).toBe(true);
    expect(ws.send('msg-2')).toBe(true);
    expect(ws.send('msg-3')).toBe(true);
    expect(ws.queuedCount).toBe(3);

    sockets[0]!.emitOpen();
    expect(ws.queuedCount).toBe(0);
    expect(sockets[0]?.sentFrames).toEqual(['msg-1', 'msg-2', 'msg-3']);

    ws.close();
  });

  it('enforces dropOldest, dropNewest, reject (WebSocketQueueFullError), and non-throwing trySend()', () => {
    // 1. dropOldest evicts oldest item ('a') and flushes ['b', 'c']
    const socketsOldest: MockWebSocket[] = [];
    const wsOldest = createStdWebSocket<string, string>('wss://example.com', {
      webSocketFactory: (url) => {
        const s = new MockWebSocket(url);
        socketsOldest.push(s);
        return s;
      },
      maxQueueSize: 2,
      queueOverflow: 'dropOldest',
    });
    wsOldest.send('a');
    wsOldest.send('b');
    expect(wsOldest.send('c')).toBe(true);
    expect(wsOldest.queuedCount).toBe(2);

    socketsOldest[0]!.emitOpen();
    expect(socketsOldest[0]?.sentFrames).toEqual(['b', 'c']);
    wsOldest.close();

    // 1b. queueWhileDisconnected: false rejects send() while connecting, but trySend() returns false
    const wsNoQueue = createStdWebSocket<string, string>('wss://example.com', {
      webSocketFactory: (url) => new MockWebSocket(url),
      queueWhileDisconnected: false,
    });
    expect(wsNoQueue.trySend('dropped')).toBe(false);
    expect(() => wsNoQueue.send('throws')).toThrowError();
    wsNoQueue.close();

    // 2. dropNewest
    const socketsNewest: MockWebSocket[] = [];
    const wsNewest = createStdWebSocket<string, string>('wss://example.com', {
      webSocketFactory: (url) => {
        const s = new MockWebSocket(url);
        socketsNewest.push(s);
        return s;
      },
      maxQueueSize: 2,
      queueOverflow: 'dropNewest',
    });
    expect(wsNewest.send('first')).toBe(true);
    expect(wsNewest.send('second')).toBe(true);
    expect(wsNewest.send('third-dropped')).toBe(false);
    expect(wsNewest.trySend('fourth-dropped')).toBe(false);

    socketsNewest[0]!.emitOpen();
    expect(socketsNewest[0]?.sentFrames).toEqual(['first', 'second']);
    wsNewest.close();

    // 3. reject & trySend
    const wsReject = createStdWebSocket<string, string>('wss://example.com', {
      webSocketFactory: (url) => new MockWebSocket(url),
      maxQueueSize: 2,
      queueOverflow: 'reject',
    });
    expect(wsReject.send('1')).toBe(true);
    expect(wsReject.send('2')).toBe(true);
    expect(() => wsReject.send('3')).toThrowError();
    try {
      wsReject.send('3');
    } catch (err) {
      expect(isWebSocketQueueFullError(err)).toBe(true);
      if (isWebSocketQueueFullError(err)) {
        expect(err.maxQueueSize).toBe(2);
      }
    }

    // trySend never throws even under 'reject' or when closed
    expect(wsReject.trySend('3')).toBe(false);
    wsReject.close();
    expect(wsReject.trySend('after-close')).toBe(false);
    expect(() => wsReject.send('after-close')).toThrowError();
  });

  it('clears queued messages on disconnect when clearQueueOnDisconnect is enabled', async () => {
    vi.useFakeTimers();
    try {
      const sockets: MockWebSocket[] = [];
      const ws = createStdWebSocket<string, string>('wss://example.com', {
        webSocketFactory: (url) => {
          const s = new MockWebSocket(url);
          sockets.push(s);
          return s;
        },
        clearQueueOnDisconnect: true,
        initialDelayMs: 100,
        jitter: 'none',
      });

      sockets[0]!.emitOpen();
      sockets[0]!.emitClose(1006);

      expect(ws.status).toBe('reconnecting');
      ws.send('stale-during-reconnect');
      expect(ws.queuedCount).toBe(1);

      // Next drop or disconnect clears queue when clearQueueOnDisconnect is true
      await vi.advanceTimersByTimeAsync(100);
      sockets[1]!.emitClose(1006);
      expect(ws.queuedCount).toBe(0);

      ws.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('StdWebSocket — Multiplexed ACK request/response', () => {
  it('correlates ACK responses by id, consumes them internally, and handles timeout/abort', async () => {
    vi.useFakeTimers();
    try {
      const sockets: MockWebSocket[] = [];
      const ws = createJsonWebSocket<
        { type: string; id?: string | number; result?: number },
        { type: string; id?: string | number; value?: number }
      >('wss://example.com', {
        webSocketFactory: (url) => {
          const s = new MockWebSocket(url);
          sockets.push(s);
          return s;
        },
        ackTimeoutMs: 500,
      });

      const leakedAcks: unknown[] = [];
      ws.onAny((msg) => leakedAcks.push(msg));

      sockets[0]!.emitOpen();

      const p1 = ws.request({ type: 'double', value: 21 });
      const p2 = ws.request({ type: 'double', value: 50 });
      expect(ws.pendingAckCount).toBe(2);

      // Out-of-order responses resolved accurately by correlation id
      sockets[0]!.emitMessage(JSON.stringify({ type: 'ack', id: '2', result: 100 }));
      sockets[0]!.emitMessage(JSON.stringify({ type: 'ack', id: '1', result: 42 }));

      expect(await p1).toEqual({ type: 'ack', id: '1', result: 42 });
      expect(await p2).toEqual({ type: 'ack', id: '2', result: 100 });
      expect(ws.pendingAckCount).toBe(0);
      expect(leakedAcks).toEqual([]);

      // Timeout rejection
      const pTimeout = ws.request({ type: 'slow' }, { timeoutMs: 300 });
      const advance = vi.advanceTimersByTimeAsync(300);
      let caughtTimeout: unknown;
      try {
        await pTimeout;
      } catch (err) {
        caughtTimeout = err;
      }
      await advance;
      expect(isTimeoutError(caughtTimeout)).toBe(true);
      expect(ws.pendingAckCount).toBe(0);

      // Per-request AbortSignal cancellation
      const ac = new AbortController();
      const pAborted = ws.request({ type: 'cancellable' }, { signal: ac.signal });
      ac.abort(new Error('Request aborted by user'));
      await expect(pAborted).rejects.toThrow('Request aborted by user');
      expect(ws.pendingAckCount).toBe(0);

      ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports fail-fast vs wait-timeout ackDisconnectPolicy across transient disconnects', async () => {
    vi.useFakeTimers();
    try {
      const sockets: MockWebSocket[] = [];
      const ws = createJsonWebSocket<
        { type: string; id?: string | number; ok?: boolean },
        { type: string; id?: string | number }
      >('wss://example.com', {
        webSocketFactory: (url) => {
          const s = new MockWebSocket(url);
          sockets.push(s);
          return s;
        },
        ackDisconnectPolicy: 'fail-fast',
        ackTimeoutMs: 2000,
        initialDelayMs: 100,
        jitter: 'none',
      });

      sockets[0]!.emitOpen();

      const failFastReq = ws.request({ type: 'mutate' });
      const waitTimeoutReq = ws.request(
        { type: 'read-snapshot' },
        { disconnectPolicy: 'wait-timeout' }
      );

      expect(ws.pendingAckCount).toBe(2);

      // Connection drops into 'reconnecting'
      sockets[0]!.emitClose(1006, 'Network blip');

      // 'fail-fast' rejects immediately, while 'wait-timeout' stays alive
      let failFastErr: unknown;
      try {
        await failFastReq;
      } catch (err) {
        failFastErr = err;
      }
      expect(isWebSocketClosedError(failFastErr)).toBe(true);
      expect(ws.pendingAckCount).toBe(1);

      // Reconnect succeeds and response for 'wait-timeout' arrives
      await vi.advanceTimersByTimeAsync(100);
      sockets[1]!.emitOpen();
      sockets[1]!.emitMessage(JSON.stringify({ type: 'ack', id: '2', ok: true }));

      expect(await waitTimeoutReq).toEqual({ type: 'ack', id: '2', ok: true });
      expect(ws.pendingAckCount).toBe(0);

      ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('forwards ACK responses to listeners when forwardAckMessages is true', async () => {
    const sockets: MockWebSocket[] = [];
    const forwarded: unknown[] = [];

    const ws = createJsonWebSocket<
      { type: string; id?: string | number; value?: string },
      { type: string; id?: string | number }
    >('wss://example.com', {
      webSocketFactory: (url) => {
        const s = new MockWebSocket(url);
        sockets.push(s);
        return s;
      },
      forwardAckMessages: true,
    });

    ws.onAny((msg) => forwarded.push(msg));
    sockets[0]!.emitOpen();

    const reqPromise = ws.request({ type: 'ping-ack' });
    sockets[0]!.emitMessage(JSON.stringify({ type: 'pong-ack', id: '1', value: 'ok' }));

    const res = await reqPromise;
    expect(res).toEqual({ type: 'pong-ack', id: '1', value: 'ok' });
    expect(forwarded).toEqual([{ type: 'pong-ack', id: '1', value: 'ok' }]);

    ws.close();
  });
});

describe('StdWebSocket — Push routing, waitForMessage, and error isolation', () => {
  it('routes events via on/once/onAny/off and isolates malformed JSON or listener exceptions', () => {
    const sockets: MockWebSocket[] = [];
    const reported: Array<{ error: unknown; phase: string }> = [];

    const ws = createJsonWebSocket<{ type: string; val?: number }>('wss://example.com', {
      webSocketFactory: (url) => {
        const s = new MockWebSocket(url);
        sockets.push(s);
        return s;
      },
      reconnect: false,
      onError: (error, ctx) => reported.push({ error, phase: ctx.phase }),
    });

    const tickValues: number[] = [];
    let onceCalls = 0;
    let anyCalls = 0;

    ws.on('tick', () => {
      throw new Error('Listener failure');
    });
    const offTick = ws.on('tick', (msg) => {
      if (msg.val !== undefined) {
        tickValues.push(msg.val);
      }
    });
    ws.once('tick', () => {
      onceCalls++;
    });
    ws.onAny(() => {
      anyCalls++;
    });

    sockets[0]!.emitOpen();

    sockets[0]!.emitMessage('{"type":"tick","val":10}');
    sockets[0]!.emitMessage('{not-valid-json');
    sockets[0]!.emitMessage('{"type":"tick","val":20}');

    offTick();
    sockets[0]!.emitMessage('{"type":"tick","val":30}');

    expect(tickValues).toEqual([10, 20]);
    expect(onceCalls).toBe(1);
    expect(anyCalls).toBe(3);
    expect(reported).toHaveLength(4);
    expect(reported[0]?.phase).toBe('listener');
    expect(isWebSocketParseError(reported[1]?.error)).toBe(true);
    expect(reported[1]?.phase).toBe('parse');
    expect(reported[2]?.phase).toBe('listener');
    expect(reported[3]?.phase).toBe('listener');

    ws.close();
  });

  it('supports waitForMessage() with predicate, timeout, and permanent close rejection', async () => {
    vi.useFakeTimers();
    try {
      const sockets: MockWebSocket[] = [];
      const ws = createJsonWebSocket<{ type: string; step: number }>('wss://example.com', {
        webSocketFactory: (url) => {
          const s = new MockWebSocket(url);
          sockets.push(s);
          return s;
        },
        reconnect: false,
      });

      sockets[0]!.emitOpen();

      const waitDone = ws.waitForMessage('progress', {
        timeoutMs: 1000,
        predicate: (m) => m.step === 3,
      });

      sockets[0]!.emitMessage('{"type":"progress","step":1}');
      sockets[0]!.emitMessage('{"type":"progress","step":2}');
      sockets[0]!.emitMessage('{"type":"progress","step":3}');

      expect(await waitDone).toEqual({ type: 'progress', step: 3 });

      // Closing while waiting rejects with WebSocketClosedError
      const waitClosed = ws.waitForMessage('never');
      ws.close();
      await expect(waitClosed).rejects.toSatisfy((err: unknown) => isWebSocketClosedError(err));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('StdWebSocket — Pull AsyncIterable, autoConnect: false, and Symbol.dispose', () => {
  it('supports AsyncIterable and filtered messages(eventType) with lazy channel initialization', async () => {
    const sockets: MockWebSocket[] = [];
    const ws = createJsonWebSocket<{ type: string; seq: number }>('wss://example.com', {
      webSocketFactory: (url) => {
        const s = new MockWebSocket(url);
        sockets.push(s);
        return s;
      },
      autoConnect: false,
      reconnect: false,
      bufferSize: 8,
    });

    expect(ws.isClosed).toBe(true);
    expect(sockets).toHaveLength(0);

    const collected: number[] = [];
    const consumer = (async () => {
      for await (const msg of ws.messages('trade')) {
        collected.push(msg.seq);
        if (collected.length === 3) {
          break;
        }
      }
    })();

    // Iterating automatically initiated connection
    expect(sockets).toHaveLength(1);
    sockets[0]!.emitOpen();

    sockets[0]!.emitMessage('{"type":"heartbeat","seq":0}');
    sockets[0]!.emitMessage('{"type":"trade","seq":1}');
    sockets[0]!.emitMessage('{"type":"trade","seq":2}');
    sockets[0]!.emitMessage('{"type":"trade","seq":3}');

    await consumer;
    expect(collected).toEqual([1, 2, 3]);

    ws.close();
  });

  it('supports [Symbol.dispose], [Symbol.asyncDispose], and external AbortSignal', async () => {
    const ac = new AbortController();
    const ws1 = new StdWebSocket('wss://example.com', {
      webSocketFactory: (url) => new MockWebSocket(url),
      signal: ac.signal,
      reconnect: false,
    });

    ac.abort();
    expect(ws1.isClosed).toBe(true);

    const ws2 = new StdWebSocket('wss://example.com', {
      webSocketFactory: (url) => new MockWebSocket(url),
      reconnect: false,
    });
    ws2[Symbol.dispose]();
    expect(ws2.isClosed).toBe(true);

    const ws3 = new StdWebSocket('wss://example.com', {
      webSocketFactory: (url) => new MockWebSocket(url),
      reconnect: false,
    });
    await ws3[Symbol.asyncDispose]();
    expect(ws3.isClosed).toBe(true);
  });
});

