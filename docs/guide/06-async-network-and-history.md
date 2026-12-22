# 6. Async Primitives, Resilient Network & Undo/Redo History

`jsus-store` provides runtime-agnostic concurrency primitives, backpressure-aware channels and batchers, self-healing SSE/WebSocket clients, and a delta-driven undo/redo state machine—all built with monomorphic layouts, object pooling, `AbortSignal` cleanup, and typed `StdError` subclasses.

---

## Concurrency & Coordination Primitives

| Primitive | Subpath | Core Purpose |
| :--- | :--- | :--- |
| **`Deferred<T>`** | `jsus-store/deferred` | External monomorphic promise handle with idempotent settlement and automatic `AbortSignal` cleanup |
| **`sleep(ms, opts?)`** | `jsus-store/sleep` | Cancellation-safe delay supporting `ms <= 0` microtask fast-path, `Infinity`, `> 2^31-1` ms chunking, and `unref` |
| **`withTimeout(input, ms, opts?)`** | `jsus-store/with-timeout` | Races a promise or `(signal) => Promise` factory against a deadline with optional fallback value |
| **`Singleflight<K, V>`** | `jsus-store/singleflight` | Deduplicates concurrent in-flight calls sharing the same key (`do`, `doWithStats`, `forget`) |
| **`AsyncTaskQueue`** | `jsus-store/async-task-queue` | Concurrency-limited worker queue backed by `StdRingDeque` with `'high'` / `'normal'` priorities |
| **`AsyncRingChannel<T>`** | `jsus-store/async-ring-channel` | Bounded circular producer-consumer channel (`capacity: 0` rendezvous or buffered) with `for await...of` |
| **`RequestBatcher<T, R>`** | `jsus-store/request-batcher` | Coalesces individual `load(item)` calls into batches by `maxBatchSize` or `maxWaitMs` (`createKeyedBatcher` included) |

### Core Helpers (`Deferred`, `sleep`, `withTimeout`, `Singleflight`)

```ts
import { createDeferred } from 'jsus-store/deferred';
import { sleep } from 'jsus-store/sleep';
import { withTimeout } from 'jsus-store/with-timeout';
import { createSingleflight } from 'jsus-store/singleflight';

// 1. External Deferred handle with pre-bound resolve/reject
const ready = createDeferred<string>();
setTimeout(() => ready.resolve('initialized'), 10);
console.log(await ready.promise); // 'initialized'

// 2. Timeout with cooperative AbortSignal cancellation or fallback
const data = await withTimeout(
  (signal) => fetch('https://example.com', { signal }),
  2_000,
  { fallback: () => ({ status: 'degraded' }) },
);

// 3. Singleflight stampede protection (only 1 producer runs for concurrent callers)
const flight = createSingleflight<string, { id: string }>();
const [a, b] = await Promise.all([
  flight.doWithStats('user:42', async (signal) => ({ id: '42' })),
  flight.doWithStats('user:42', async (signal) => ({ id: '42' })),
]);
console.log(a.shared, b.shared); // false, true
await sleep(5, { unref: true });
```

### Queues, Channels & Request Batching

* **`AsyncTaskQueue` (`jsus-store/async-task-queue`):** Limits concurrent execution (`concurrency`), supports `'high'` priority head insertion, `pause()` / `resume()`, `onEmpty()` (queue drained), `drain()` (all workers idle), and $O(1)$ per-task `AbortSignal` cancellation.
* **`AsyncRingChannel<T>` (`jsus-store/async-ring-channel`):** Bounded Go-style channel backed by `StdRingDeque` and pooled waiter slots. Supports `capacity: 0` (direct unbuffered handoff), configurable `overflowPolicy` (`'block' | 'dropOldest' | 'dropNewest' | 'reject'`), synchronous `trySend()` / `tryReceive()` / `drain()`, half-close `close()`, and `for await (const msg of channel)`.
* **`RequestBatcher<T, R>` (`jsus-store/request-batcher`):** DataLoader-style coalescer that groups `load(item)` calls within a microtask (`maxWaitMs: 0`) or timer window (`maxWaitMs > 0`) up to `maxBatchSize`. Use **`createKeyedBatcher({ fetch, keySelector, onMissing? })`** to automatically align unordered entity arrays back to requested keys.

```ts
import { createAsyncTaskQueue } from 'jsus-store/async-task-queue';
import { createAsyncRingChannel } from 'jsus-store/async-ring-channel';
import { createKeyedBatcher } from 'jsus-store/request-batcher';

// 1. Concurrency-limited task queue with priority scheduling
const queue = createAsyncTaskQueue({ concurrency: 2, maxQueueSize: 100 });
void queue.add(async (signal) => 'normal-job');
void queue.add(async (signal) => 'urgent-job', { priority: 'high' });
await queue.drain();

// 2. Bounded producer-consumer channel with backpressure
const ch = createAsyncRingChannel<number>({ capacity: 8, overflowPolicy: 'block' });
await ch.send(1);
await ch.send(2);
ch.close(); // half-close: consumers still drain buffered items before { done: true }
for await (const item of ch) {
  console.log(item); // 1, 2
}

// 3. Keyed batcher aligning unordered batch results to input keys
const userLoader = createKeyedBatcher<number, { id: number; name: string }>({
  maxBatchSize: 32,
  maxWaitMs: 5,
  fetch: async (ids, signal) => [{ id: 2, name: 'Bob' }, { id: 1, name: 'Alice' }],
  keySelector: (user) => user.id,
});

const [u1, u2] = await Promise.all([userLoader.load(1), userLoader.load(2)]);
console.log(u1.name, u2.name); // 'Alice', 'Bob'
```
---

## Resilient Network Clients (`StdEventSource` & `StdWebSocket`)

Both `StdEventSource` (`jsus-store/event-source`) and `StdWebSocket` (`jsus-store/web-socket`) provide runtime-agnostic streaming with automatic exponential backoff + jitter (`'full'` or `'none'`), `beforeReconnect` hooks (for refreshing expired auth tokens), heartbeat/inactivity watchdog timers, both push (`on` / `once` / `onAny`) and backpressure-aware pull (`for await...of`) APIs, and `Symbol.dispose` / `Symbol.asyncDispose` support.

### `StdEventSource<T>` (`jsus-store/event-source`)

A Server-Sent Events (SSE) client with a zero-RegExp WHATWG `SseParser`, automatic `Last-Event-ID` tracking, HTTP `Retry-After` parsing, and pluggable transports:
* **`transport: 'auto' | 'fetch'`** (default): Streams via `fetch` + `ReadableStream`, unlocking custom HTTP methods (e.g. `POST` for LLM token streams), custom `Authorization` headers, and request bodies.
* **`transport: 'native'`**: Wraps `globalThis.EventSource` (supporting browser `withCredentials` cookies) while keeping backoff, `maxRetries`, and `heartbeatTimeoutMs` under `StdEventSource` control.

<!-- docs-test: skip -->
```ts
import { createJsonEventSource } from 'jsus-store/event-source';

interface TokenChunk {
  readonly delta: string;
  readonly done?: boolean;
}

await using sse = createJsonEventSource<TokenChunk>('https://example.com', {
  method: 'POST',
  headers: { Authorization: 'Bearer initial-token' },
  body: JSON.stringify({ prompt: 'Hello' }),
  heartbeatTimeoutMs: 15_000,
  beforeReconnect: async ({ attempt, lastEventId }) => {
    const freshToken = await refreshAuthToken();
    return { headers: { Authorization: `Bearer ${freshToken}` } };
  },
});

for await (const event of sse) {
  process.stdout.write(event.data.delta);
  if (event.data.done) break;
}
```

### `StdWebSocket<TIncoming, TOutgoing>` (`jsus-store/web-socket`)

A WebSocket client with bounded offline ring buffering (`StdRingDeque`), application-level `ping`/`pong` heartbeats, event routing (`getEventType`), and multiplexed request/response ACK correlation (`ws.request(payload)`):

```ts
import { createJsonWebSocket } from 'jsus-store/web-socket';

type IncomingMsg = { type: 'pong' } | { type: 'ack'; id: string; ok: boolean } | { type: 'tick'; price: number };
type OutgoingMsg = { type: 'ping' } | { type: 'subscribe'; symbol: string; id?: string };

await using ws = createJsonWebSocket<IncomingMsg, OutgoingMsg>('wss://https://example.com', {
  pingIntervalMs: 10_000,
  pongTimeoutMs: 3_000,
  createPing: () => ({ type: 'ping' }),
  isPong: (msg) => msg.type === 'pong',
  queueWhileDisconnected: true,
  maxQueueSize: 256,
  queueOverflow: 'dropOldest',
});

// Fire-and-forget messages queue safely in StdRingDeque while connecting/reconnecting
ws.send({ type: 'subscribe', symbol: 'BTC-USD' });

// Multiplexed request/response correlated by automatic `id` with per-call timeout
const ack = await ws.request<{ type: 'ack'; id: string; ok: boolean }>(
  { type: 'subscribe', symbol: 'ETH-USD' },
  { timeoutMs: 5_000 },
);
console.log(ack.ok); // true
```

### Network Clients Comparison

| Feature | `StdEventSource<T>` | `StdWebSocket<TIn, TOut>` |
| :--- | :--- | :--- |
| **Factories** | `createStdEventSource`, `createJsonEventSource` | `createStdWebSocket`, `createJsonWebSocket` |
| **Reconnection** | Exponential backoff + jitter, `shouldReconnect`, `beforeReconnect`, `Last-Event-ID`, `Retry-After` | Exponential backoff + jitter, `nonRetryableCloseCodes` (`[1000, 1008]`), `beforeReconnect` |
| **Liveness Check** | `heartbeatTimeoutMs` (resets on any incoming bytes or `: comment` lines) | `pingIntervalMs` + `pongTimeoutMs` (`createPing`, `isPong`, `resetHeartbeatOnAnyMessage`) |
| **Offline Buffering & RPC** | N/A (server-to-client stream) | Bounded `StdRingDeque` offline queue + `request(data, opts?)` multiplexed ACK correlation |
| **Consumption Modes** | `on`, `once`, `onAny`, `waitForEvent`, `events(type?)`, `for await...of` | `on`, `once`, `onAny`, `waitForMessage`, `messages(type?)`, `for await...of` |
---

## Undo/Redo History State Machine (`jsus-store/undo-redo-history`)

`UndoRedoHistory<TTarget, TDeltaGroup, TStrategies>` is a delta-driven undo/redo timeline backed by a bounded circular buffer (`StdRingDeque`). Instead of cloning full application snapshots on every mutation, it records compact **inverse delta groups** and uses a single symmetric `applyDeltas(target, group)` function for both `undo()` and `redo()`.

### Key Features
* **Compile-Time Strategy Validation:** TypeScript verifies that every `do`-strategy returns a non-`void` delta group and enforces exact payload argument arity (`do('increment')` takes no second argument; `do('add', 5)` requires a `number` payload).
* **Symmetric Patch Inversion:** `applyDeltas(target, group)` applies a delta to `target` and returns its inverse delta, which `UndoRedoHistory` stores in-place inside the ring buffer with zero extra allocations.
* **Bounded Ring Memory & Zero-Allocation Iterators:** Configurable `maxCapacity` automatically evicts the oldest undo step when full, and `undoIterator()` / `redoIterator()` inspect the timeline without allocating arrays.

```ts
import { UndoRedoHistory } from 'jsus-store/undo-redo-history';

interface CounterState {
  count: number;
}

type CounterDelta = { readonly delta: number };

const state: CounterState = { count: 0 };

const history = new UndoRedoHistory({
  target: state,
  maxCapacity: 50,
  strategies: {
    add(target, amount: number): CounterDelta {
      target.count += amount;
      return { delta: -amount }; // inverse delta for undo
    },
    reset(target): CounterDelta {
      const prev = target.count;
      target.count = 0;
      return { delta: prev };
    },
  },
  applyDeltas(target, group): CounterDelta {
    target.count += group.delta;
    return { delta: -group.delta }; // return inverse delta for the opposite direction
  },
  isEmptyGroup: (g) => g.delta === 0, // after strategies/applyDeltas: TDeltaGroup is inferred in order
});

history.do('add', 10);
history.do('add', 5);
console.log(state.count); // 15

history.undo();
console.log(state.count); // 10

history.redo();
console.log(state.count); // 15
```

### `UndoRedoHistory` API Reference

| Member | Description |
| :--- | :--- |
| `do(actionKey, payload?)` | Executes a registered strategy, records its undo delta, and truncates pending redo steps (`false` if skipped by `isEmptyGroup`). |
| `undo()` / `redo()` | Steps backward or forward by 1 entry via `applyDeltas`, storing the returned inverse delta in-place. |
| `undoSteps(n)` / `redoSteps(n)` / `undoAll()` / `redoAll()` / `goTo(cursor)` | Multi-step timeline navigation returning the number of steps actually executed. |
| `size` / `undoCount` / `redoCount` / `cursor` / `canUndo` / `canRedo` | Constant-time timeline state inspection properties. |
| `peekUndo()` / `peekRedo()` / `clear()` / `clearRedo()` | Inspects next delta groups or clears all/redo entries. |
| `undoIterator()` / `reverseUndoIterator()` / `redoIterator()` / `reverseRedoIterator()` | Reusable zero-allocation `IBidirectionalIterator<TDeltaGroup>` views over undo and redo branches. |

---

## Domain Error Classes (`StdError` Subclasses)

All async and network modules throw monomorphic `StdError` subclasses with machine-readable `code` literals and cross-realm type guards:

| Error Class | `code` | Thrown By |
| :--- | :--- | :--- |
| `TimeoutError` (`isTimeoutError`) | `'ERR_TIMEOUT'` | `withTimeout`, `StdEventSource`, `StdWebSocket` |
| `QueueFullError` (`isQueueFullError`) | `'ERR_QUEUE_FULL'` | `AsyncTaskQueue`, `RequestBatcher` |
| `ChannelFullError` (`isChannelFullError`) | `'ERR_CHANNEL_FULL'` | `AsyncRingChannel` (`overflowPolicy: 'reject'`) |
| `ChannelClosedError` (`isChannelClosedError`) | `'ERR_CHANNEL_CLOSED'` | `AsyncRingChannel` |
| `BatcherClosedError` (`isBatcherClosedError`) | `'ERR_BATCHER_CLOSED'` | `RequestBatcher` |
| `NetworkHttpError` (`isNetworkHttpError`) | `'ERR_HTTP_STATUS'` | `StdEventSource` (`fetch` transport) |
| `MaxRetriesExceededError` (`isMaxRetriesExceededError`) | `'ERR_MAX_RETRIES'` | `StdEventSource`, `StdWebSocket` |
| `EventSourceClosedError` / `EventSourceParseError` | `'ERR_EVENT_SOURCE_CLOSED'` / `'ERR_EVENT_SOURCE_PARSE'` | `StdEventSource` |
| `WebSocketClosedError` / `WebSocketQueueFullError` / `WebSocketParseError` | `'ERR_WS_CLOSED'` / `'ERR_WS_QUEUE_FULL'` / `'ERR_WS_PARSE'` | `StdWebSocket` |

