# jsus-store — Zero-Allocation Standard Library for TypeScript & JavaScript

[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](https://vyacheslavmishin.github.io/jsus-store/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue)](https://vyacheslavmishin.github.io/jsus-store/)
[![Tree-Shakable](https://img.shields.io/badge/tree--shakable-yes-success)](https://vyacheslavmishin.github.io/jsus-store/)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](./LICENSE)

A runtime-agnostic standard library of data structures, lazy evaluation pipelines, backpressure-aware async primitives, resilient streaming clients, and single-pass ReDoS-free parsers—engineered for **predictable latency**, **`0 B/op` steady-state traversal**, and **strict tree-shaking**.

**[Full Interactive Documentation & Textbook](https://vyacheslavmishin.github.io/jsus-store/)** · **[Benchmarks](https://vyacheslavmishin.github.io/jsus-store/guide/08-benchmarks)** · **[LLM Context (`llms-full.txt`)](https://vyacheslavmishin.github.io/jsus-store/llms-full.txt)**

---

## Why `jsus-store`?

* **Zero-Allocation Hot Paths (`0 B/op`):** Reusable `IteratorStep` objects, intrusive `freeList` node pools, and mutable zero-copy row/entry views eliminate GC pauses.
* **Cache-Local Typed-Array Arenas:** Graphs, prefix trees, Red-Black trees, bit sets, and disjoint sets pack topology into flat `Int32Array` / `Uint32Array` pools.
* **Subpath Tree-Shaking:** Every module is an isolated entrypoint (`"sideEffects": false`)—import only what you ship.
* **Cross-Realm Safe:** Prototype `Symbol.for(...)` branding (`0` bytes per instance) avoids fragile `instanceof` checks across Workers, iframes, and `vm` contexts.
* **Zero Runtime Dependencies:** Works identically in Node.js, Bun, Deno, modern browsers, and Edge Workers.

---

## Installation

```bash
npm install jsus-store
```

---

## Quick Example

```ts
import { StdArray } from 'jsus-store/array';
import { StdRingDeque } from 'jsus-store/ring-queue';
import { TwoQCache } from 'jsus-store/two-q-cache';
import { slidingWindow } from 'jsus-store/combinators';
import { createPatternParser } from 'jsus-store/parsing';

// 1. O(1) bounded ring buffer + zero-allocation sliding window
const ring = StdRingDeque.of(10, 20, 30, 40, 50);
const averages = slidingWindow(ring, 3)
  .map((w) => (w.unsafeAt(0) + w.unsafeAt(1) + w.unsafeAt(2)) / 3)
  .collect(StdArray).toArray(); // [20, 30, 40]

// 2. Scan-resistant 2Q cache with in-place node recycling
const cache = new TwoQCache<string, { role: string }>(1024);
cache.set('user:42', { role: 'admin' });

// 3. Linear-time, ReDoS-free typed parser with reusable output template
const parseLog = createPatternParser()
  .captureOneOf('level', ['INFO', 'WARN', 'ERROR'] as const)
  .literal(' ')
  .captureInt('status')
  .compile();

const out = parseLog.createResult();
console.log(parseLog.parse('ERROR 503', out)); // { level: 'ERROR', status: 503 }
```

---

## Performance Highlights

Measured on Node.js `v23.11.1` with `--expose-gc` ([full tables & methodology](https://vyacheslavmishin.github.io/jsus-store/)):

| Benchmark | Baseline | `jsus-store` | Speedup |
| :--- | :--- | :--- | :--- |
| **`TTLCache.size`** (1,000 live checks) | Naive `Map` $O(N)$ scan | $O(1)$ root expiry check (`0 B/op`) | **3,825×** |
| **`RadixTree.countWithPrefix`** (4,096 routes) | `Map` full `startsWith()` scan | $O(\|p\|)$ subtree counter (`0 B/op`) | **3,090×** |
| **`BitSet` range mark & count** (50,000 bits) | `Set` loop add + count | Word-level `setRange + countRange` (`0 B/op`) | **1,644×** |
| **`StdLazyPipeline` $O(1)$ slice** ($N=100\,000$) | ES2025 `.drop(80k).take(100)` | `slice().map().reset()` (`0 B/op`) | **777×** |
| **`StdRingDeque` front ops** (5,000 items) | `Array.unshift() / shift()` | `pushFront() / popFront()` (`0 B/op`) | **39.6×** |
| **`hasCycle` undirected graph** (65,536 vertices) | `Set<K>` recursive DFS | `DisjointSet` + linear edge scan (`0 B/op`) | **39.1×** |

---

## Module Map & Textbook Chapters

| Domain | Subpath Imports | Textbook Chapter |
| :--- | :--- | :--- |
| **Core & Errors** | `jsus-store/core`, `jsus-store/errors` | [1. Architecture, Zero-Allocation Rules & Errors](https://vyacheslavmishin.github.io/jsus-store/guide/01-architecture-and-errors) |
| **Core Containers** | `jsus-store/array`, `jsus-store/ring-queue`, `jsus-store/string`, `jsus-store/map`, `jsus-store/set`, `jsus-store/bi-map`, `jsus-store/multi-map`, `jsus-store/bit-set`, `jsus-store/disjoint-set` | [2. Core Containers](https://vyacheslavmishin.github.io/jsus-store/guide/02-core-containers) |
| **Trees, Heaps & Graphs** | `jsus-store/binary-heap`, `jsus-store/quad-heap`, `jsus-store/indexed-priority-queue`, `jsus-store/trie`, `jsus-store/radix-tree`, `jsus-store/btree-map`, `jsus-store/red-black-tree-map`, `jsus-store/directed-graph`, `jsus-store/graph`, `jsus-store/graph-algorithms` | [3. Trees, Heaps & Graphs](https://vyacheslavmishin.github.io/jsus-store/guide/03-trees-heaps-and-graphs) |
| **Eviction Caches** | `jsus-store/cache` (`LRU`, `MRU`), `jsus-store/lfu-cache`, `jsus-store/slru-cache`, `jsus-store/two-q-cache`, `jsus-store/ttl-cache` | [4. Eviction Caches](https://vyacheslavmishin.github.io/jsus-store/guide/04-caches) |
| **Pipelines & Algorithms** | `jsus-store/pipeline`, `jsus-store/combinators`, `jsus-store/binary-search`, `jsus-store/sorting` | [5. Lazy Pipelines, Combinators, Sorting & Binary Search](https://vyacheslavmishin.github.io/jsus-store/guide/05-pipelines-and-algorithms) |
| **Async, Network & History** | `jsus-store/deferred`, `jsus-store/sleep`, `jsus-store/with-timeout`, `jsus-store/singleflight`, `jsus-store/async-task-queue`, `jsus-store/async-ring-channel`, `jsus-store/request-batcher`, `jsus-store/event-source`, `jsus-store/web-socket`, `jsus-store/undo-redo-history` | [6. Async Primitives, Resilient Network & Undo/Redo History](https://vyacheslavmishin.github.io/jsus-store/guide/06-async-network-and-history) |
| **Zero-RegExp Parsers** | `jsus-store/parsing` | [7. Zero-RegExp Single-Pass Parsers](https://vyacheslavmishin.github.io/jsus-store/guide/07-parsing) |

---

## Important Usage Note

> **Zero-Allocation Traversal:** Built-in iterators reuse a single mutable `IteratorStep` object across calls, and zero-copy scanners (`CsvScanner`, `QueryParser`) yield a shared mutable view. Always consume or extract values (`row.get(0)`, `row.toArray()`, `entry.key`) during the current loop iteration rather than collecting raw step/view references.

---

## License

[MIT](./LICENSE) © Vyacheslav Mishin
