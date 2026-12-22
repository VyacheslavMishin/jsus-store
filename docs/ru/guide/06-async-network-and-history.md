# 6. Асинхронные примитивы, устойчивая сеть и история отмен

`jsus-store` предоставляет кроссплатформенные примитивы конкурентности, каналы и батчеры с управлением противодавлением (backpressure), самовосстанавливающиеся клиенты SSE и WebSocket, а также машину состояний undo/redo на основе дельт — всё это построено на мономорфных классах, пулах объектов, очистке `AbortSignal` и типизированных подклассах `StdError`.

---

## Примитивы конкурентности и координации

| Примитив | Подмодуль | Основное назначение |
| :--- | :--- | :--- |
| **`Deferred<T>`** | `jsus-store/deferred` | Внешний мономорфный дескриптор промиса с идемпотентным завершением и автоочисткой `AbortSignal` |
| **`sleep(ms, opts?)`** | `jsus-store/sleep` | Задержка с отменой, быстрым путём микротаски при `ms <= 0`, поддержкой `Infinity`, разбитием таймеров `> 2^31-1` мс и `unref` |
| **`withTimeout(input, ms, opts?)`** | `jsus-store/with-timeout` | Гонка промиса или фабрики `(signal) => Promise` против таймаута с опциональным значением `fallback` |
| **`Singleflight<K, V>`** | `jsus-store/singleflight` | Дедупликация одновременных запросов с общим ключом (`do`, `doWithStats`, `forget`) |
| **`AsyncTaskQueue`** | `jsus-store/async-task-queue` | Очередь задач с лимитом конкурентности на базе `StdRingDeque` и приоритетами `'high'` / `'normal'` |
| **`AsyncRingChannel<T>`** | `jsus-store/async-ring-channel` | Ограниченный кольцевой канал producer-consumer (`capacity: 0` рандеву или буферизованный) с поддержкой `for await...of` |
| **`RequestBatcher<T, R>`** | `jsus-store/request-batcher` | Объединяет одиночные вызовы `load(item)` в пакеты по `maxBatchSize` или `maxWaitMs` (включая `createKeyedBatcher`) |

### Базовые хелперы (`Deferred`, `sleep`, `withTimeout`, `Singleflight`)

```ts
import { createDeferred } from 'jsus-store/deferred';
import { sleep } from 'jsus-store/sleep';
import { withTimeout } from 'jsus-store/with-timeout';
import { createSingleflight } from 'jsus-store/singleflight';

// 1. Внешний Deferred с привязанными методами resolve/reject
const ready = createDeferred<string>();
setTimeout(() => ready.resolve('initialized'), 10);
console.log(await ready.promise); // 'initialized'

// 2. Таймаут с кооперативной отменой по AbortSignal или резервным значением
const data = await withTimeout(
  (signal) => fetch('https://example.com', { signal }),
  2_000,
  { fallback: () => ({ status: 'degraded' }) },
);

// 3. Защита от лавины кэш-промахов Singleflight (выполняется только один продюсер)
const flight = createSingleflight<string, { id: string }>();
const [a, b] = await Promise.all([
  flight.doWithStats('user:42', async (signal) => ({ id: '42' })),
  flight.doWithStats('user:42', async (signal) => ({ id: '42' })),
]);
console.log(a.shared, b.shared); // false, true
await sleep(5, { unref: true });
```

### Очереди, каналы и пакетирование запросов

* **`AsyncTaskQueue` (`jsus-store/async-task-queue`):** ограничивает число одновременно выполняемых задач (`concurrency`), поддерживает вставку с высоким приоритетом (`'high'`) в голову очереди, `pause()` / `resume()`, `onEmpty()` (очередь ожидания пуста), `drain()` (все воркеры завершили работу) и отмену отдельных задач по `AbortSignal` за $O(1)$.
* **`AsyncRingChannel<T>` (`jsus-store/async-ring-channel`):** ограниченный канал в стиле Go на базе `StdRingDeque` и пула слотов ожидания. Поддерживает `capacity: 0` (прямая передача без буфера), политики переполнения `overflowPolicy` (`'block' | 'dropOldest' | 'dropNewest' | 'reject'`), синхронные `trySend()` / `tryReceive()` / `drain()`, полузакрытие `close()` и обход через `for await (const msg of channel)`.
* **`RequestBatcher<T, R>` (`jsus-store/request-batcher`):** объединяет вызовы `load(item)` в рамках микротаски (`maxWaitMs: 0`) или временного окна (`maxWaitMs > 0`) до `maxBatchSize`. Используйте **`createKeyedBatcher({ fetch, keySelector, onMissing? })`** для автоматического сопоставления неупорядоченных ответов с запрошенными ключами.

```ts
import { createAsyncTaskQueue } from 'jsus-store/async-task-queue';
import { createAsyncRingChannel } from 'jsus-store/async-ring-channel';
import { createKeyedBatcher } from 'jsus-store/request-batcher';

// 1. Очередь задач с лимитом конкурентности и приоритетами
const queue = createAsyncTaskQueue({ concurrency: 2, maxQueueSize: 100 });
void queue.add(async (signal) => 'normal-job');
void queue.add(async (signal) => 'urgent-job', { priority: 'high' });
await queue.drain();

// 2. Ограниченный канал с backpressure и полузакрытием
const ch = createAsyncRingChannel<number>({ capacity: 8, overflowPolicy: 'block' });
await ch.send(1);
await ch.send(2);
ch.close(); // полузакрытие: потребители дочитают буфер перед получением { done: true }
for await (const item of ch) {
  console.log(item); // 1, 2
}

// 3. Ключевой батчер, выравнивающий неупорядоченные ответы по входным ключам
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

## Устойчивые сетевые клиенты (`StdEventSource` и `StdWebSocket`)

Оба клиента — `StdEventSource` (`jsus-store/event-source`) и `StdWebSocket` (`jsus-store/web-socket`) — обеспечивают кроссплатформенный стриминг с автоматическим экспоненциальным откатом и джиттером (`'full'` или `'none'`), хуками `beforeReconnect` (например, для обновления протухших токенов авторизации), сторожевыми таймерами активности (heartbeat), поддержкой как push-подписок (`on` / `once` / `onAny`), так и pull-итерации с противодавлением (`for await...of`), а также поддержкой `Symbol.dispose` / `Symbol.asyncDispose`.

### `StdEventSource<T>` (`jsus-store/event-source`)

Клиент Server-Sent Events (SSE) с парсером `SseParser` по спецификации WHATWG без регулярных выражений, автоматическим отслеживанием `Last-Event-ID`, разбором заголовка HTTP `Retry-After` и подключаемыми транспортами:
* **`transport: 'auto' | 'fetch'`** (по умолчанию): читает поток через `fetch` + `ReadableStream`, позволяя использовать произвольные HTTP-методы (например, `POST` для стриминга LLM-токенов), заголовки `Authorization` и тело запроса.
* **`transport: 'native'`**: оборачивает нативный `globalThis.EventSource` (поддерживает браузерные `httpOnly`-куки через `withCredentials`), оставляя управление задержками переподключения, `maxRetries` и `heartbeatTimeoutMs` за `StdEventSource`.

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

WebSocket-клиент с ограниченной кольцевой очередью для офлайн-сообщений (`StdRingDeque`), прикладными heartbeat-проверками `ping`/`pong`, маршрутизацией событий (`getEventType`) и мультиплексированными запросами с подтверждением (`ws.request(payload)`):

```ts
import { createJsonWebSocket } from 'jsus-store/web-socket';

type IncomingMsg = { type: 'pong' } | { type: 'ack'; id: string; ok: boolean } | { type: 'tick'; price: number };
type OutgoingMsg = { type: 'ping' } | { type: 'subscribe'; symbol: string; id?: string };

await using ws = createJsonWebSocket<IncomingMsg, OutgoingMsg>('wss://example.com', {
  pingIntervalMs: 10_000,
  pongTimeoutMs: 3_000,
  createPing: () => ({ type: 'ping' }),
  isPong: (msg) => msg.type === 'pong',
  queueWhileDisconnected: true,
  maxQueueSize: 256,
  queueOverflow: 'dropOldest',
});

// Fire-and-forget сообщения безопасно буферизуются в StdRingDeque во время подключения/переподключения
ws.send({ type: 'subscribe', symbol: 'BTC-USD' });

// Мультиплексированный запрос/ответ с автоматическим `id` и индивидуальным таймаутом
const ack = await ws.request<{ type: 'ack'; id: string; ok: boolean }>(
  { type: 'subscribe', symbol: 'ETH-USD' },
  { timeoutMs: 5_000 },
);
console.log(ack.ok); // true
```

### Сравнение сетевых клиентов

| Возможность | `StdEventSource<T>` | `StdWebSocket<TIn, TOut>` |
| :--- | :--- | :--- |
| **Фабрики** | `createStdEventSource`, `createJsonEventSource` | `createStdWebSocket`, `createJsonWebSocket` |
| **Переподключение** | Экспоненциальный откат + джиттер, `shouldReconnect`, `beforeReconnect`, `Last-Event-ID`, `Retry-After` | Экспоненциальный откат + джиттер, `nonRetryableCloseCodes` (`[1000, 1008]`), `beforeReconnect` |
| **Проверка активности** | `heartbeatTimeoutMs` (сбрасывается при любых входящих байтах или `: comment` строках) | `pingIntervalMs` + `pongTimeoutMs` (`createPing`, `isPong`, `resetHeartbeatOnAnyMessage`) |
| **Офлайн-буфер и RPC** | Н/П (однонаправленный поток от сервера) | Ограниченная очередь `StdRingDeque` + `request(data, opts?)` с корреляцией ACK |
| **Режимы чтения** | `on`, `once`, `onAny`, `waitForEvent`, `events(type?)`, `for await...of` | `on`, `once`, `onAny`, `waitForMessage`, `messages(type?)`, `for await...of` |
---

## Машина состояний отмены и повтора (`jsus-store/undo-redo-history`)

`UndoRedoHistory<TTarget, TDeltaGroup, TStrategies>` — это таймлайн отмены и повтора действий на основе дельт, построенный поверх ограниченного кольцевого буфера (`StdRingDeque`). Вместо клонирования полных снимков состояния приложения при каждом изменении он записывает компактные **инверсные группы дельт** и использует единую симметричную функцию `applyDeltas(target, group)` как для `undo()`, так и для `redo()`.

### Ключевые особенности
* **Валидация стратегий на этапе компиляции:** TypeScript проверяет, что каждая `do`-стратегия возвращает не-`void` группу дельт, и строго контролирует арность полезной нагрузки (`do('increment')` не принимает второй аргумент; `do('add', 5)` требует аргумент типа `number`).
* **Симметричная инверсия патчей:** `applyDeltas(target, group)` применяет дельту к `target` и возвращает её обратную дельту, которую `UndoRedoHistory` сохраняет на месте внутри кольцевого буфера без дополнительных аллокаций.
* **Ограниченный кольцевой буфер и итераторы без аллокаций:** настраиваемый параметр `maxCapacity` автоматически вытесняет старейший шаг при переполнении, а `undoIterator()` / `redoIterator()` позволяют инспектировать историю без создания массивов.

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
      return { delta: -amount }; // обратная дельта для undo
    },
    reset(target): CounterDelta {
      const prev = target.count;
      target.count = 0;
      return { delta: prev };
    },
  },
  applyDeltas(target, group): CounterDelta {
    target.count += group.delta;
    return { delta: -group.delta }; // возвращаем обратную дельту для противоположного направления
  },
  isEmptyGroup: (g) => g.delta === 0, // после strategies/applyDeltas: TDeltaGroup выводится по порядку
});

history.do('add', 10);
history.do('add', 5);
console.log(state.count); // 15

history.undo();
console.log(state.count); // 10

history.redo();
console.log(state.count); // 15
```

### Справочник API `UndoRedoHistory`

| Элемент | Описание |
| :--- | :--- |
| `do(actionKey, payload?)` | Выполняет зарегистрированную стратегию, записывает её undo-дельту и отсекает ожидающие шаги redo (`false`, если шаг пропущен через `isEmptyGroup`). |
| `undo()` / `redo()` | Сдвигает курсор на 1 шаг назад или вперёд через `applyDeltas`, сохраняя возвращённую обратную дельту на месте. |
| `undoSteps(n)` / `redoSteps(n)` / `undoAll()` / `redoAll()` / `goTo(cursor)` | Многошаговая навигация по таймлайну, возвращающая количество фактически выполненных шагов. |
| `size` / `undoCount` / `redoCount` / `cursor` / `canUndo` / `canRedo` | Свойства инспекции состояния таймлайна за $O(1)$. |
| `peekUndo()` / `peekRedo()` / `clear()` / `clearRedo()` | Просмотр следующей группы дельт или очистка всей истории / ветки redo. |
| `undoIterator()` / `reverseUndoIterator()` / `redoIterator()` / `reverseRedoIterator()` | Переиспользуемые двунаправленные итераторы `IBidirectionalIterator<TDeltaGroup>` без аллокаций. |

---

## Доменные классы ошибок (подклассы `StdError`)

Все асинхронные и сетевые модули выбрасывают мономорфные подклассы `StdError` с машиночитаемыми литералами `code` и cross-realm тайпгардами:

| Класс ошибки | `code` | Где выбрасывается |
| :--- | :--- | :--- |
| `TimeoutError` (`isTimeoutError`) | `'ERR_TIMEOUT'` | `withTimeout`, `StdEventSource`, `StdWebSocket` |
| `QueueFullError` (`isQueueFullError`) | `'ERR_QUEUE_FULL'` | `AsyncTaskQueue`, `RequestBatcher` |
| `ChannelFullError` (`isChannelFullError`) | `'ERR_CHANNEL_FULL'` | `AsyncRingChannel` (`overflowPolicy: 'reject'`) |
| `ChannelClosedError` (`isChannelClosedError`) | `'ERR_CHANNEL_CLOSED'` | `AsyncRingChannel` |
| `BatcherClosedError` (`isBatcherClosedError`) | `'ERR_BATCHER_CLOSED'` | `RequestBatcher` |
| `NetworkHttpError` (`isNetworkHttpError`) | `'ERR_HTTP_STATUS'` | `StdEventSource` (транспорт `fetch`) |
| `MaxRetriesExceededError` (`isMaxRetriesExceededError`) | `'ERR_MAX_RETRIES'` | `StdEventSource`, `StdWebSocket` |
| `EventSourceClosedError` / `EventSourceParseError` | `'ERR_EVENT_SOURCE_CLOSED'` / `'ERR_EVENT_SOURCE_PARSE'` | `StdEventSource` |
| `WebSocketClosedError` / `WebSocketQueueFullError` / `WebSocketParseError` | `'ERR_WS_CLOSED'` / `'ERR_WS_QUEUE_FULL'` / `'ERR_WS_PARSE'` | `StdWebSocket` |

 