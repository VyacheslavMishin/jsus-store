---
layout: home

hero:
  name: jsus-store
  text: Zero-Allocation Standard Library for TypeScript & JS
  tagline: High-throughput data structures, lazy evaluation pipelines, backpressure-aware async primitives, and single-pass ReDoS-free parsers—with zero runtime dependencies.
  actions:
    - theme: brand
      text: Start Reading Guide
      link: /guide/01-architecture-and-errors
    - theme: alt
      text: View Benchmarks
      link: /guide/08-benchmarks
    - theme: alt
      text: GitHub
      link: https://github.com/VyacheslavMishin/jsus-store

features:
  - icon: ⚡
    title: 0 B/op Steady-State Traversal
    details: Reusable iterator steps, pooled freeList nodes, and mutable zero-copy row views eliminate GC pauses on hot loops.
  - icon: 🧱
    title: Flat Typed-Array Arenas
    details: Graphs, prefix trees, Red-Black trees, bit sets, and disjoint sets pack topology into Int32Array / Uint32Array pools for CPU cache locality.
  - icon: 🧠
    title: Six Eviction Cache Policies
    details: LRU, MRU, LFU, scan-resistant SLRU and 2Q, plus a zero-timer 4-ary min-heap TTLCache with in-place node recycling.
  - icon: 🔗
    title: Capability-Preserving Pipelines
    details: StdLazyPipeline fuses map, filter, skip, take, and 20+ combinators into a single pass while preserving O(1) RandomAccess seek().
  - icon: 🌐
    title: Resilient Async & Streaming
    details: Bounded AsyncRingChannel, concurrency-limited AsyncTaskQueue, DataLoader-style RequestBatcher, and self-healing SSE & WebSocket clients.
  - icon: 🔍
    title: Single-Pass Zero-RegExp Parsers
    details: Branchless 256-byte CharTable scanners, RFC 4180 CSV, NDJSON, URL QueryParser, and a compile-time-typed linear pattern DSL.
---

## Quick Installation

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

## At a Glance

```ts
import { StdArray } from 'jsus-store/array';
import { StdRingDeque } from 'jsus-store/ring-queue';
import { TwoQCache } from 'jsus-store/two-q-cache';
import { slidingWindow } from 'jsus-store/combinators';
import { createPatternParser } from 'jsus-store/parsing';

// 1. O(1) bounded circular buffer with zero-allocation sliding windows
const metrics = StdRingDeque.of(12, 18, 24, 30, 36);
const movingAvg = slidingWindow(metrics, 3)
  .map((win) => (win.unsafeAt(0) + win.unsafeAt(1) + win.unsafeAt(2)) / 3)
  .collect(StdArray).toArray(); // [18, 24, 30]
// 2. Scan-resistant 2Q cache with in-place node recycling
const cache = new TwoQCache<string, object>(1024);
cache.set('session:1', { role: 'admin' });

// 3. Linear-time, ReDoS-free typed parser with reusable output shell
const parseEvent = createPatternParser()
  .captureOneOf('level', ['INFO', 'WARN', 'ERROR'] as const)
  .literal(' ')
  .captureInt('code')
  .compile();

const out = parseEvent.createResult();
console.log(parseEvent.parse('ERROR 503', out)); // { level: 'ERROR', code: 503 }
```

## Proven Performance

| Benchmark | Baseline | `jsus-store` | Speedup |
| :--- | :--- | :--- | :--- |
| **`TTLCache.size`** ($1\,000$ checks) | Naive `Map` $O(N)$ scan | $O(1)$ root expiry check (`0 B/op`) | **3,825×** |
| **`RadixTree.countWithPrefix`** ($4\,096$ routes) | `Map` full `startsWith()` scan | $O(\|p\|)$ subtree counter (`0 B/op`) | **3,090×** |
| **`BitSet` range mark & count** ($50\,000$ bits) | `Set` loop add + count | Word-level `setRange + countRange` (`0 B/op`) | **1,644×** |
| **`StdLazyPipeline` $O(1)$ slice** ($N=100\,000$) | ES2025 `.drop(80k).take(100)` | `slice().map().reset()` (`0 B/op`) | **777×** |
| **`StdRingDeque` front ops** ($5\,000$ items) | `Array.unshift() / shift()` | `pushFront() / popFront()` (`0 B/op`) | **39.6×** |
| **`hasCycle` undirected graph** ($65\,536$ vertices) | `Set<K>` recursive DFS | `DisjointSet` + linear edge scan (`0 B/op`) | **39.1×** |

See full tables and methodology in [Benchmarks & Performance Methodology](/guide/08-benchmarks).

## Textbook Chapters

1. **[Architecture, Zero-Allocation Rules & Errors](/guide/01-architecture-and-errors)** — Monomorphic V8 layouts, mutable `IteratorStep` / `*View` rules, cross-realm branding, and `StdError`.
2. **[Core Containers](/guide/02-core-containers)** — `StdArray`, `StdRingDeque`, string iterators, `StdMap`, `StdSet`, `BiMap`, `MultiMap`, `BitSet`, and `DisjointSet`.
3. **[Trees, Heaps & Graphs](/guide/03-trees-heaps-and-graphs)** — `BinaryHeap`, `QuadHeap`, `IndexedPriorityQueue`, `Trie`, `RadixTree`, `BTreeMap`, `RedBlackTreeMap`, `DirectedGraph`, `Graph`, and graph algorithms.
4. **[Eviction Caches](/guide/04-caches)** — Workload selection matrix and deep dives into `LRUCache`, `MRUCache`, `LFUCache`, `SLRUCache`, `TwoQCache`, and `TTLCache`.
5. **[Lazy Pipelines, Combinators, Sorting & Binary Search](/guide/05-pipelines-and-algorithms)** — Capability-preserving `StdLazyPipeline`, stream combinators, $O(\log N)$ binary search, and in-place order statistics.
6. **[Async Primitives, Resilient Network & Undo/Redo History](/guide/06-async-network-and-history)** — `Deferred`, `sleep`, `withTimeout`, `Singleflight`, `AsyncTaskQueue`, `AsyncRingChannel`, `RequestBatcher`, `StdEventSource`, `StdWebSocket`, and `UndoRedoHistory`.
7. **[Zero-RegExp Single-Pass Parsers](/guide/07-parsing)** — `CharScanner`, `ByteScanner`, `CharTable`, UTF-8 DFA, `LineSplitter`, `NdjsonParser`, `CsvScanner`, `QueryParser`, and `createPatternParser`.
8. **[Benchmarks & Performance Methodology](/guide/08-benchmarks)** — Harness design, reproducible CLI flags, full comparison tables, and engineering trade-offs.
