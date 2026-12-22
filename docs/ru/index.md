---
layout: home

hero:
  name: jsus-store
  text: Стандартная библиотека без лишних аллокаций для TS и JS
  tagline: Высокопроизводительные структуры данных, ленивые пайплайны, асинхронные примитивы с backpressure и однопроходные ReDoS-безопасные парсеры без внешних зависимостей.
  actions:
    - theme: brand
      text: Начать чтение учебника
      link: /ru/guide/01-architecture-and-errors
    - theme: alt
      text: Смотреть бенчмарки
      link: /ru/guide/08-benchmarks
    - theme: alt
      text: GitHub
      link: https://github.com/VyacheslavMishin/jsus-store

features:
  - icon: ⚡
    title: 0 B/op при обходе в установившемся режиме
    details: Переиспользуемые шаги итераторов, пулы узлов freeList и мутабельные zero-copy представления убирают паузы GC в горячих циклах.
  - icon: 🧱
    title: Плоские арены на типизированных массивах
    details: Графы, префиксные деревья, красно-чёрные деревья, битовые наборы и СНМ упакованы в Int32Array / Uint32Array для локальности кэша CPU.
  - icon: 🧠
    title: Шесть политик вытеснения кэшей
    details: LRU, MRU, LFU, устойчивые к сканированию SLRU и 2Q, а также безтаймерный TTLCache на 4-арной min-куче с рециклингом узлов.
  - icon: 🔗
    title: Пайплайны с сохранением прав итераторов
    details: StdLazyPipeline объединяет map, filter, skip, take и 20+ комбинаторов в один проход, сохраняя O(1) RandomAccess seek().
  - icon: 🌐
    title: Устойчивый Async и стриминг
    details: Ограниченный AsyncRingChannel, очередь задач AsyncTaskQueue, RequestBatcher и самовосстанавливающиеся клиенты SSE и WebSocket.
  - icon: 🔍
    title: Однопроходные парсеры без RegExp
    details: Таблицы символов CharTable на 256 байт, RFC 4180 CSV, NDJSON, URL QueryParser и типизированный линейный DSL createPatternParser.
---

## Быстрая установка

::: code-group

```bash [npm]
npm install jsus-store
```

```bash [pnpm]
pnpm add jsus-store
```

```bash [yarn]
yarn add jsus-store
```

:::

## Краткий пример

```ts
import { StdArray } from 'jsus-store/array';
import { StdRingDeque } from 'jsus-store/ring-queue';
import { TwoQCache } from 'jsus-store/two-q-cache';
import { slidingWindow } from 'jsus-store/combinators';
import { createPatternParser } from 'jsus-store/parsing';

// 1. Кольцевой буфер O(1) + скользящее окно без аллокаций
const metrics = StdRingDeque.of(12, 18, 24, 30, 36);
const movingAvg = slidingWindow(metrics, 3)
  .map((win) => (win.unsafeAt(0) + win.unsafeAt(1) + win.unsafeAt(2)) / 3)
  .collect(StdArray).toArray(); // [18, 24, 30]

// 2. Устойчивый к сканированию кэш 2Q с рециклингом узлов на месте
const cache = new TwoQCache<string, object>(1024);
cache.set('session:1', { role: 'admin' });

// 3. Линейный ReDoS-безопасный парсер с переиспользуемым шаблоном результата
const parseEvent = createPatternParser()
  .captureOneOf('level', ['INFO', 'WARN', 'ERROR'] as const)
  .literal(' ')
  .captureInt('code')
  .compile();

const out = parseEvent.createResult();
console.log(parseEvent.parse('ERROR 503', out)); // { level: 'ERROR', code: 503 }
```

## Подтверждённая производительность

| Бенчмарк | Базовый вариант | `jsus-store` | Ускорение |
| :--- | :--- | :--- | :--- |
| **`TTLCache.size`** ($1\,000$ проверок) | Наивный `Map` $O(N)$ проход | $O(1)$ проверка корня кучи (`0 B/op`) | **3,825×** |
| **`RadixTree.countWithPrefix`** ($4\,096$ маршрутов) | Полный `Map.startsWith()` | $O(\|p\|)$ счётчик поддерева (`0 B/op`) | **3,090×** |
| **`BitSet` разметка и подсчёт диапазона** ($50\,000$ бит) | Цикл `Set.add` + подсчёт | Пословные `setRange + countRange` (`0 B/op`) | **1,644×** |
| **`StdLazyPipeline` $O(1)$ срез** ($N=100\,000$) | ES2025 `.drop(80k).take(100)` | `slice().map().reset()` (`0 B/op`) | **777×** |
| **`StdRingDeque` операции с головой** ($5\,000$ элементов) | `Array.unshift() / shift()` | `pushFront() / popFront()` (`0 B/op`) | **39.6×** |
| **`hasCycle` неориентированный граф** ($65\,536$ вершин) | Рекурсивный DFS на `Set<K>` | `DisjointSet` + линейный проход (`0 B/op`) | **39.1×** |

Подробные таблицы и методика замеров — в главе [Бенчмарки и методика замеров](/ru/guide/08-benchmarks).

## Главы учебника

1. **[Архитектура, правила Zero-Allocation и ошибки](/ru/guide/01-architecture-and-errors)** — Мономорфные классы V8, правила работы с мутабельными `IteratorStep` и `*View`, cross-realm брендирование и `StdError`.
2. **[Базовые контейнеры](/ru/guide/02-core-containers)** — `StdArray`, `StdRingDeque`, итераторы строк, `StdMap`, `StdSet`, `BiMap`, `MultiMap`, `BitSet` и `DisjointSet`.
3. **[Деревья, кучи и графы](/ru/guide/03-trees-heaps-and-graphs)** — `BinaryHeap`, `QuadHeap`, `IndexedPriorityQueue`, `Trie`, `RadixTree`, `BTreeMap`, `RedBlackTreeMap`, `DirectedGraph`, `Graph` и алгоритмы на графах.
4. **[Кэши с политиками вытеснения](/ru/guide/04-caches)** — Матрица выбора под нагрузку и разбор `LRUCache`, `MRUCache`, `LFUCache`, `SLRUCache`, `TwoQCache` и `TTLCache`.
5. **[Ленивые пайплайны, комбинаторы, сортировки и бинарный поиск](/ru/guide/05-pipelines-and-algorithms)** — `StdLazyPipeline` с сохранением прав итераторов, потоковые комбинаторы, бинарный поиск $O(\log N)$ и порядковые статистики.
6. **[Асинхронные примитивы, устойчивая сеть и история отмен](/ru/guide/06-async-network-and-history)** — `Deferred`, `sleep`, `withTimeout`, `Singleflight`, `AsyncTaskQueue`, `AsyncRingChannel`, `RequestBatcher`, `StdEventSource`, `StdWebSocket` и `UndoRedoHistory`.
7. **[Однопроходные парсеры без RegExp](/ru/guide/07-parsing)** — `CharScanner`, `ByteScanner`, `CharTable`, UTF-8 DFA, `LineSplitter`, `NdjsonParser`, `CsvScanner`, `QueryParser` и `createPatternParser`.
8. **[Бенчмарки и методика замеров](/ru/guide/08-benchmarks)** — Устройство стенда, флаги CLI, сводные таблицы сравнения и инженерные компромиссы.
