# 8. Benchmarks & Performance Methodology

All benchmarks in `jsus-store` are executed with a custom zero-dependency harness (`benchmarks/_shared/runner.ts`) that enforces V8 TurboFan/Maglev warmup, reports median throughput across 9 calibrated rounds with 95% confidence margins (`±%`), and measures isolated heap allocations via `--expose-gc` and `PerformanceObserver` GC tracking.

---

## Reproducing Benchmarks Locally

```bash
# Run all benchmark suites and save snapshot to benchmarks/results.json
npm run bench

# List all available suite IDs
npm run bench -- --list

# Filter specific suites (comma-separated substrings)
npm run bench -- --filter=cache,ttl-cache
npm run bench -- --filter=graph,radix-tree --save
```

### Reference Environment & Methodology
* **Runtime & Hardware:** Node.js `v23.11.1` (`win32/x64`), Intel Core 5 210H (12 threads), `--expose-gc` enabled.
* **Throughput:** Each case runs a calibrated warmup phase (`120 ms`) followed by 9 timed measurement rounds (`100 ms` each); reported `ops/sec` and `time/op` reflect the **median** round, with `±%` showing the 95% relative margin of error.
* **Memory (`alloc/op`):** Garbage collection (`globalThis.gc()`) is forced strictly before the allocation loop, subtracting calibrated `process.memoryUsage().heapUsed` overhead (`< 0.25 B/op` is reported as `0 B/op`).

---

## Core Containers

### `StdArray` & `StdRingDeque`

| Benchmark Scenario | Baseline | `jsus-store` Winner | Throughput | `alloc/op` | Speedup |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Sequential scan** ($N=10\,000$) | `Array` index `for` (`4.93 µs`) | `StdArray.unsafeAt` loop | `4.18 µs` (`239,025 ops/s`) | `0 B/op` | **1.18×** |
| **Reverse traversal** ($N=10\,000$) | `Array.slice().reverse()` (`14.91 µs`, `15.8 KB/op`) | `StdArray.reverseIter().reset()` | `23.75 µs` (`42,114 ops/s`) | **`0 B/op`** | Zero alloc |
| **FIFO queue drain** ($5\,000$ items) | `Array.push/shift` (`263.91 µs`, `142.4 KB/op`) | `StdRingDeque.pushBack/popFront` | `28.22 µs` (`35,430 ops/s`) | **`0 B/op`** | **9.35×** |
| **Sliding ring window** ($W=4\,096$, $10\,000$ events) | `Array.push + shift` (`531.10 µs`, `254.3 KB/op`) | `StdRingDeque.pushBackOverwrite` | `27.30 µs` (`36,625 ops/s`) | **`0 B/op`** | **19.45×** |
| **Deque front ops** ($5\,000$ items) | `Array.unshift/shift` (`1.16 ms`, `142.4 KB/op`) | `StdRingDeque.pushFront/popFront` | `29.19 µs` (`34,256 ops/s`) | **`0 B/op`** | **39.61×** |

### `BiMap`, `MultiMap`, `BitSet` & `DisjointSet`

| Benchmark Scenario | Baseline | `jsus-store` Winner | Throughput | `alloc/op` | Speedup |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`BiMap` reorder to front** ($N=1\,024$, $5\,000$ moves) | Dual `Map` delete + re-insert (`720.88 µs`) | `BiMap.moveToFront()` | `132.97 µs` (`7,521 ops/s`) | **`0 B/op`** | **5.42×** |
| **`BiMap` entry traversal** ($N=1\,024$) | `Map.entries()` (`6.33 µs`, `15.2 KB/op`) | `BiMap.bidirIter().reset()` | `4.55 µs` (`220,012 ops/s`) | **`0 B/op`** | **1.39×** |
| **`MultiMap` churn** ($W=1\,024$, $5\,000$ del+set) | `Map<K, Set<V>>` (`667.34 µs`, `1.11 MB/op`) | `MultiMap.delete() + set()` | `452.27 µs` (`2,211 ops/s`) | `278.2 KB/op` | **1.48×** |
| **`BitSet` dense lookup** ($10\,000$ checks, $U=65\,536$) | `Set.has()` (`188.65 µs`) | `BitSet.unsafeHas()` | `15.66 µs` (`63,839 ops/s`) | **`0 B/op`** | **12.04×** |
| **`BitSet` intersection count** ($U=100\,000$) | `Set` intersection (`594.50 µs`) | `BitSet.intersectCount()` | `4.68 µs` (`213,670 ops/s`) | `7.8 B/op` | **127.03×** |
| **`BitSet` range mark & count** ($[1\,000, 51\,000)$) | `Set` loop add + count (`2.42 ms`) | `BitSet.setRange + countRange` | `1.47 µs` (`679,714 ops/s`) | **`0 B/op`** | **1,643.90×** |
| **`DisjointSet` union churn** ($N=5\,000$, $10\,000$ unions) | `Map + Set` merge (`600.93 µs`, `328.9 KB/op`) | `DisjointSet.unsafeUnion()` | `87.14 µs` (`11,475 ops/s`) | **`0 B/op`** | **6.90×** |
| **`DisjointSet` root traversal** ($N=50\,000$) | `Set` collect roots (`1.06 ms`, `212.2 KB/op`) | `DisjointSet.roots().reset()` | `210.64 µs` (`4,747 ops/s`) | **`0 B/op`** | **5.04×** |

---

## Eviction Caches

| Benchmark Scenario | Baseline | `jsus-store` Winner | Throughput | `alloc/op` | Speedup |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`LRUCache` 80% hit / 20% miss** ($\text{cap}=1\,024$) | Manual `Map` LRU (`412.95 µs`, `286.3 KB/op`) | `LRUCache.get() / set()` | `217.74 µs` (`4,593 ops/s`) | `42.4 KB/op` | **1.90×** |
| **`LRUCache` 100% hit** ($\text{cap}=1\,024$, $5\,000$ reads) | Manual `Map` LRU (`339.30 µs`, `280.0 KB/op`) | `LRUCache.get()` | `133.45 µs` (`7,493 ops/s`) | **`0 B/op`** | **2.54×** |
| **`MRUCache` cyclic scan** ($1\,200$ keys / $\text{cap}=1\,024$) | Manual `Map` LRU (`1.41 ms`, 0% hit) | `MRUCache.get() / set()` (~85% hit) | `134.22 µs` (`7,450 ops/s`) | `40.1 KB/op` | **10.49×** |
| **`LFUCache` 80% hit / 20% miss** ($\text{cap}=1\,024$) | Textbook `Map+Set` LFU (`705.86 µs`) | `LFUCache.get() / set()` | `217.68 µs` (`4,594 ops/s`) | `24.6 KB/op` | **3.24×** |
| **`SLRUCache` 80% hit / 20% miss** ($\text{cap}=1\,024$) | Dual-`Map` SLRU (`413.24 µs`, `242.4 KB/op`) | `SLRUCache.get() / set()` | `197.02 µs` (`5,076 ops/s`) | `26.9 KB/op` | **2.10×** |
| **`TwoQCache` 80% hit / 20% miss** ($\text{cap}=1\,024$) | Naive `Map+Set` 2Q (`463.69 µs`, `218.8 KB/op`) | `TwoQCache.get() / set()` | `181.69 µs` (`5,504 ops/s`) | `17.2 KB/op` | **2.55×** |
| **`TTLCache` 80% hit / 20% expiry** ($\text{max}=1\,024$) | Naive `Map` $O(N)$ eviction (`6.71 ms`) | `TTLCache.get() / set()` | `413.01 µs` (`2,421 ops/s`) | `52.2 KB/op` | **16.24×** |
| **`TTLCache` 100% miss + head prune** ($\text{max}=1\,024$) | Naive `Map.set()` (`33.37 ms`, `2.96 MB/op`) | `TTLCache.set()` (4-ary heap) | `1.18 ms` (`847 ops/s`) | `280.9 KB/op` | **28.25×** |
| **`TTLCache` live `size` check** ($1\,000$ checks) | Naive `Map` $O(N)$ scan (`6.16 ms`) | `TTLCache.size` ($O(1)$ root check) | `1.61 µs` (`621,336 ops/s`) | **`0 B/op`** | **3,825.83×** |
---

## Trees, Heaps & Priority Queues

### Heaps & `IndexedPriorityQueue`

| Benchmark Scenario | Baseline | `jsus-store` Winner | Throughput | `alloc/op` | Speedup |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Heapify build** ($N=50\,000$) | `Array.slice().sort()` (`8.27 ms`, `249.1 KB/op`) | `QuadHeap.clear() + extend()` | `362.03 µs` (`2,762 ops/s`) | **`0 B/op`** | **22.85×** |
| **Push-heavy ingestion** ($50\,000$ pushes) | `Array` push + `sort()` (`8.66 ms`, `919.1 KB/op`) | `QuadHeap.push()` ($\log_4 N$) | `559.45 µs` (`1,787 ops/s`) | **`0 B/op`** | **15.48×** |
| **DES object churn** ($20\,000$ ops, $N=5\,000$) | Sorted `Task[]` splice (`39.51 ms`, `642.2 KB/op`) | `QuadHeap.unsafeReplace()` | `2.36 ms` (`424 ops/s`) | **`0 B/op`** | **16.74×** |
| **Streaming Top-100 smallest** ($N=100\,000$) | `Array.slice().sort().slice(0, 100)` (`17.68 ms`) | `BinaryHeap.max` `unsafeReplace` | `203.83 µs` (`4,906 ops/s`) | **`0 B/op`** | **86.75×** |
| **`IPQ` Dijkstra relaxations** ($V=2\,000, E=12\,000$) | `Map` linear min scan (`9.25 ms`, `219.0 KB/op`) | `IPQ.pushOrPromote + unsafePopKey` | `611.69 µs` (`1,635 ops/s`) | `172.7 KB/op` | **15.12×** |
| **`IPQ` timer reschedule churn** ($N=4\,096$, $10\,000$ ops) | `Map` linear scan (`75.25 ms`, `1.78 MB/op`) | `IndexedPriorityQueue` | `1.41 ms` (`708 ops/s`) | `284.4 KB/op` | **53.31×** |
| **`IPQ` top reschedule** ($N=1\,024$, $20\,000$ ops) | `Map` linear scan (`131.56 ms`, `835.1 KB/op`) | `IPQ.unsafeUpdateTopValue()` | `5.03 ms` (`199 ops/s`) | **`0 B/op`** | **26.13×** |

### Prefix Trees (`Trie` & `RadixTree`) & Sorted Maps (`BTreeMap` & `RedBlackTreeMap`)

| Benchmark Scenario | Baseline | `jsus-store` Winner | Throughput | `alloc/op` | Speedup |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`Trie` longest prefix match** ($4\,096$ routes, $2\,000$ queries) | `Map` `slice()` + `get()` loop (`2.81 ms`, `1.07 MB/op`) | `Trie.longestPrefixValueOf()` | `378.59 µs` (`2,641 ops/s`) | **`0 B/op`** | **7.43×** |
| **`Trie` prefix count** ($4\,096$ keys, $200$ queries) | `Map` full `startsWith()` scan (`11.24 ms`) | `Trie.countWithPrefix()` ($O(\|p\|)$) | `8.01 µs` (`124,910 ops/s`) | **`0 B/op`** | **1,404.48×** |
| **`RadixTree` longest prefix match** ($4\,096$ routes) | `Map` `slice()` + `get()` loop (`5.43 ms`, `228.5 KB/op`) | `RadixTree.longestPrefixValueOf()` | `567.61 µs` (`1,762 ops/s`) | **`0 B/op`** | **9.56×** |
| **`RadixTree` prefix count** ($4\,096$ routes, $200$ queries) | `Map` full `startsWith()` scan (`92.28 ms`) | `RadixTree.countWithPrefix()` | `29.86 µs` (`33,490 ops/s`) | `26.8 B/op` | **3,090.38×** |
| **`RadixTree` out-of-L2 lookup** ($65\,536$ routes, $10\,000$ hits) | Object `RadixTree` (`6.32 ms`) | `RadixTree` (5-buf AoSoA) | `4.15 ms` (`241 ops/s`) | `3.1 KB/op` | **1.52×** |
| **`BTreeMap` sorted bulk load** ($4\,096$ ascending pairs) | Object RB-Tree `set()` (`171.63 µs`, `366.3 KB/op`) | `BTreeMap.from(sorted)` | `74.11 µs` (`13,493 ops/s`) | `304.1 KB/op` | **2.32×** |
| **`RedBlackTreeMap` neighbor queries** ($4\,096$ keys, $2\,000$ probes) | `Map` linear scan (`47.62 ms`, `126.3 KB/op`) | `RedBlackTreeMap.floorKey + ceilingKey` | `315.58 µs` (`3,169 ops/s`) | **`0 B/op`** | **150.91×** |
| **`BTreeMap` bounded range scan** ($4\,096$ keys, $200$ ranges) | `Map` filter + `sort()` (`13.07 ms`, `190.8 KB/op`) | `BTreeMap.valuesRange()` | `108.10 µs` (`9,250 ops/s`) | `4.4 KB/op` | **120.93×** |
| **`BTreeMap` out-of-L2 lookup** ($65\,536$ keys, $10\,000$ hits) | Object RB-Tree `get()` (`2.27 ms`) | `BTreeMap` ($t=8$) `get()` | `1.26 ms` (`791 ops/s`) | **`0 B/op`** | **1.79×** |

---

## Graphs & Graph Algorithms

| Benchmark Scenario | Baseline | `jsus-store` Winner | Throughput | `alloc/op` | Speedup |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`DirectedGraph` out-of-L2 build** ($65\,536$ V, $262\,144$ E) | Object `DirectedGraph` (`32.05 ms`, `28.03 MB/op`) | `DirectedGraph` (prealloc AoSoA) | `14.23 ms` (`70 ops/s`) | `6.33 MB/op` | **2.25×** |
| **`DirectedGraph` vertex churn** ($1\,000$ ops over $2\,048$ active) | Object `DirectedGraph` (`543.63 µs`, `873.1 KB/op`) | `DirectedGraph.removeVertex + addEdge` | `253.36 µs` (`3,947 ops/s`) | `57.0 KB/op` | **2.15×** |
| **`Graph` undirected edge scan** ($65\,536$ V, $262\,144$ E) | Object `Graph` dedup scan (`4.39 ms`) | `Graph.edges().reset()` | `2.20 ms` (`455 ops/s`) | **`0 B/op`** | **2.00×** |
| **`bfsIter` traversal** ($65\,536$ V, $262\,144$ E) | `Map/Set` BFS (`18.37 ms`, `4.63 MB/op`) | `bfsIter()` (`BitSet` + `StdRingDeque`) | `3.92 ms` (`255 ops/s`) | `34.2 KB/op` | **4.69×** |
| **`dfsIter` traversal** ($4\,096$ V, $16\,384$ E) | `Map/Set` DFS (`533.99 µs`, `257.6 KB/op`) | `dfsIter().reset()` (`Int32Array` stack) | `110.10 µs` (`9,082 ops/s`) | **`0 B/op`** | **4.85×** |
| **`topologicalSort` (Kahn)** ($65\,536$ V DAG) | `Map + Array` queue (`19.91 ms`, `3.03 MB/op`) | `topologicalSort()` | `1.60 ms` (`624 ops/s`) | `572.3 KB/op` | **12.42×** |
| **`hasCycle` undirected** ($65\,536$ V tree) | `Set<K>` DFS (`10.45 ms`, `2.63 MB/op`) | `hasCycle()` (`DisjointSet`) | `267.04 µs` (`3,745 ops/s`) | **`0 B/op`** | **39.12×** |
| **`hasCycle` directed** ($65\,536$ V DAG) | `Map` 3-color DFS (`24.04 ms`, `3.18 MB/op`) | `hasCycle()` (`Uint8Array` + `Int32Array`) | `1.62 ms` (`617 ops/s`) | **`0 B/op`** | **14.82×** |
| **`dijkstra` weighted path** ($256 \times 256$ grid, $65\,536$ V) | `Map` + Binary Heap (`23.65 ms`, `13.07 MB/op`) | `dijkstra()` (4-ary `DenseMinHeap`) | `7.32 ms` (`137 ops/s`) | `1.22 MB/op` | **3.23×** |
| **`aStar` informed search** ($256 \times 256$ grid, $65\,536$ V) | `Map` + Binary Heap (`17.66 ms`, `11.75 MB/op`) | `aStar()` (Manhattan heuristic) | `4.82 ms` (`208 ops/s`) | `1.75 MB/op` | **3.67×** |


---

## Lazy Pipelines, Combinators & Sorting

| Benchmark Scenario | Baseline | `jsus-store` Winner | Throughput | `alloc/op` | Speedup |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`StdLazyPipeline` 4-stage full scan** ($N=20\,000$) | ES2025 Iterator (`627.22 µs`, `16.7 KB/op`) | `StdLazyPipeline.iterator().reset()` | `335.80 µs` (`2,978 ops/s`) | **`0 B/op`** | **1.87× vs ES2025** |
| **`StdLazyPipeline` early exit `take(10)`** ($N=20\,000$) | Eager `Array` chain (`141.30 µs`, `93.6 KB/op`) | `StdLazyPipeline.iterator().reset()` | `0.64 µs` (`1,564,126 ops/s`) | **`0 B/op`** | **221.02×** |
| **`StdLazyPipeline` $O(1)$ slice `[80k..80.1k)`** ($N=100\,000$) | ES2025 `.drop(80000).take(100)` (`485.02 µs`) | `StdLazyPipeline.slice().map().reset()` | `0.62 µs` (`1,602,471 ops/s`) | **`0 B/op`** | **777.23×** |
| **`slidingWindow(32)`** ($N=2\,000$) | `Array.slice(i, i + 32)` (`52.89 µs`, `595.6 KB/op`) | `slidingWindow().iterator().reset()` | `34.52 µs` (`28,968 ops/s`) | **`0 B/op`** | **1.53×** |
| **`distinct().take(10)`** ($N=20\,000$, $100$ unique) | `[...new Set(arr)].slice(0, 10)` (`83.48 µs`) | `distinct().take(10)` (fresh pipeline) | `0.74 µs` (`1,356,713 ops/s`) | `3.2 KB/op` | **113.26×** |
| **`innerJoin().take(10)`** ($2\,000 \times 2\,000$) | Eager `flatMap + filter` (`7.10 ms`, `1.55 MB/op`) | `innerJoin().take(10)` | `33.26 µs` (`30,066 ops/s`) | `71.6 KB/op` | **213.42×** |
| **`partialSort` Top-100** ($N=100\,000$) | `Array.sort().slice(0, 100)` (`17.44 ms`, `1.60 MB/op`) | `partialSort(arr, 100, numCmp)` | `233.50 µs` (`4,283 ops/s`) | **`0 B/op`** | **74.70×** |
| **`nthElement` median** ($N=100\,000$) | `Array.sort()[50000]` (`17.84 ms`, `798.6 KB/op`) | `nthElement(arr, 50000, numCmp)` | `882.19 µs` (`1,134 ops/s`) | **`0 B/op`** | **20.23×** |
| **`sort(StdRingDeque)` in-place Introsort** ($N=50\,000$) | `Array.sort()` (`8.30 ms`, `803.9 KB/op`) | `sort(StdRingDeque, numCmp)` | `4.29 ms` (`233 ops/s`) | **`0 B/op`** | **1.93×** |
| **`partition` in-place** ($N=50\,000$) | `filter(p) + filter(!p)` (`1.30 ms`, `1.68 MB/op`) | `partition(arr, isEven)` | `220.97 µs` (`4,525 ops/s`) | **`0 B/op`** | **5.88×** |

---

## Async Primitives & Zero-RegExp Parsers

| Benchmark Scenario | Baseline | `jsus-store` Winner | Throughput | `alloc/op` | Speedup |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`AsyncRingChannel` sync burst** ($512$ items) | `Array.shift()` channel (`24.55 µs`, `13.8 KB/op`) | `AsyncRingChannel.trySend/tryReceive` | `3.62 µs` (`276,091 ops/s`) | **`0 B/op`** | **6.78×** |
| **`AsyncRingChannel` sliding overwrite** ($2\,048$ msgs, $\text{cap}=256$) | `Array.shift() + push()` (`108.64 µs`, `45.7 KB/op`) | `AsyncRingChannel` (`dropOldest`) | `8.61 µs` (`116,196 ops/s`) | **`0 B/op`** | **12.62×** |
| **`AsyncRingChannel` vs Web `TransformStream`** ($256$ items) | `TransformStream` (`182.98 µs`, `262.6 KB/op`) | `AsyncRingChannel.send() / receive()` | `94.96 µs` (`10,531 ops/s`) | `89.1 KB/op` | **1.93×** |
| **`RequestBatcher` 50% `AbortSignal` churn** ($256$ items) | `indexOf() + splice()` (`206.99 µs`, `333.0 KB/op`) | `RequestBatcher` ($O(1)$ lazy cancel) | `171.76 µs` (`5,822 ops/s`) | `322.3 KB/op` | **1.21×** |
| **`CsvScanner` selective column filter & sum** ($5\,000 \times 8$) | `split('\n') + split(',')` (`1.85 ms`, `87.4 KB/op`) | `CsvScanner` (`equals` + `getInt`/`getFloat`) | `1.18 ms` (`847 ops/s`) | `24.8 KB/op` | **1.57×** |
| **`QueryParser` typed lookup** ($2\,000$ query strings) | `new URLSearchParams` (`1.49 ms`, `609.1 KB/op`) | `QueryParser` (`keyEquals` + `valueInt`) | `706.18 µs` (`1,416 ops/s`) | **`0 B/op`** | **2.11×** |
| **`LineSplitter` CRLF line filtering** ($5\,000$ lines) | `String.split(/\r?\n/)` (`217.40 µs`, `350.9 KB/op`) | `LineSplitter.iterator().reset()` | `160.11 µs` (`6,246 ops/s`) | `160.0 KB/op` | **1.36×** |

---

## Engineering Trade-Offs (When to Use Native Primitives Instead)

`jsus-store` optimizes for **predictable tail latency, bounded memory, zero-allocation steady-state loops, and sub-linear algorithmic queries** ($O(\log N)$, $O(\|p\|)$, $O(1)$). Understanding where V8's C++ built-ins still lead helps you pick the right tool:

1. **Exact Point Lookups vs. Prefix / Range Queries:** Native V8 `Map<string, V>.get()` is an $O(1)$ C++ hash table lookup (`~145 µs` for 5,000 hits), whereas `Trie` and `RadixTree` traverse $O(L)$ characters (`~943 µs`–`1.45 ms`). Use `Trie`/`RadixTree` when you need `longestPrefixOf`, `countWithPrefix` (**3,090× faster** than `Map`), or lexicographical range scans; use `Map` if you only ever do exact key lookups.
2. **Small In-L2 Trees vs. Out-of-L2 Scale:** For small trees ($N \le 4\,096$) that fit entirely inside CPU L1/L2 cache, pointer-chasing JS objects (`NaiveObjectRbtMap`) are slightly faster on single-key `set`/`get` due to zero index math. Once datasets grow out of L2 cache ($N = 65\,536+$) or require range scans, `BTreeMap` and `RedBlackTreeMap` outperform object trees by **1.79×–2.15×** while eliminating GC pauses.
3. **Compiled V8 Irregexp vs. `createPatternParser`:** V8's `RegExp` engine compiles patterns into native machine code (`~384 µs` for 2,000 lines), making it ~3× faster than JS-level `createPatternParser` (`~1.20 ms`) on simple single-line ASCII logs. Choose `createPatternParser` when untrusted user patterns or adversarial inputs pose a **ReDoS** risk (guaranteed $O(N)$ linear time), when parsing `Uint8Array` buffers directly without `TextDecoder` allocations, or when you want compile-time TypeScript field inference.
