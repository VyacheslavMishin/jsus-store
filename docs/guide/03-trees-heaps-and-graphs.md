# 3. Trees, Heaps & Graphs

`jsus-store` provides flat-arena priority queues, prefix trees, ordered maps, and intrusive adjacency-list graphs—eliminating recursive call stacks and per-node object churn.

---

## Quick Selection Guide

| Structure | Subpath | Internal Layout | Best For |
| :--- | :--- | :--- | :--- |
| **`BinaryHeap<T>`** | `jsus-store/binary-heap` | Implicit 2-ary array | Standard priority queues, streaming top-K (`pushPop`, `replace`) |
| **`QuadHeap<T>`** | `jsus-store/quad-heap` | Implicit 4-ary array | High-throughput heaps with half the tree depth ($\log_4 N$) and better L1 cache locality |
| **`IndexedPriorityQueue<K, P>`** | `jsus-store/indexed-priority-queue` | 4-ary SoA + `Map<K, number>` | Addressable priority queues where priorities change dynamically (`promote`, `pushOrPromote`) |
| **`Trie<V>`** | `jsus-store/trie` | LCRS SoA typed arrays | Character-by-character prefix trees with high branching factor and short keys |
| **`RadixTree<V>`** | `jsus-store/radix-tree` | PATRICIA AoSoA + `Uint16Array` | Path-compressed prefix trees for URLs, file paths, and long shared prefixes |
| **`BTreeMap<K, V>`** | `jsus-store/btree-map` | Cache-friendly B-Tree ($t = 8$) | Read-heavy ordered maps, range scans, and low node-allocation overhead |
| **`RedBlackTreeMap<K, V>`** | `jsus-store/red-black-tree-map` | Flat 3-array AoSoA arena | Write-heavy ordered maps with strict $O(\log N)$ worst-case bounds and $O(1)$ `first`/`last` |
| **`DirectedGraph<K, V, E>`** | `jsus-store/directed-graph` | Intrusive AoSoA doubly-linked lists | Dependency DAGs, state machines, routing networks with incoming/outgoing edge traversal |
| **`Graph<K, V, E>`** | `jsus-store/graph` | Intrusive AoSoA doubly-linked lists | Symmetric undirected networks, social/mesh topologies, connected components |

---

## Priority Queues & Heaps

All heap implementations default to a **min-heap** using `defaultComparator`, offer `.min()` / `.max()` / `.from()` / `.fromMax()` factories ($O(N)$ bottom-up Floyd `heapify`), use Floyd's bounce `siftDown` to reduce comparator calls on `pop()`, and provide both non-destructive `.iterator()` and destructive `.drainIterator()`.

### `BinaryHeap<T>` (`jsus-store/binary-heap`) & `QuadHeap<T>` (`jsus-store/quad-heap`)

`BinaryHeap` and `QuadHeap` share the exact same `IHeap<T>` contract. `QuadHeap` packs 4 children per node, halving tree height ($\log_4 N$) and keeping all 4 siblings inside a single CPU cache line—making `push` and `heapify` significantly faster on large datasets.

```ts
import { QuadHeap } from 'jsus-store/quad-heap';

// O(N) bottom-up heapify for a max-heap
const topScores = QuadHeap.fromMax([15, 42, 8, 95, 23]);
console.log(topScores.peek()); // 95

// O(1) pushPop: pushes 60 and immediately pops the highest value in one pass
const evicted = topScores.pushPop(60);
console.log(evicted);          // 95
console.log(topScores.drain()); // [60, 42, 23, 15, 8]
```

| Member | Complexity | Description |
| :--- | :--- | :--- |
| `peek()` / `unsafePeek()` | $O(1)$ | Inspects the highest-priority root element without removing it. |
| `push(value)` / `pop()` / `unsafePop()` | $O(\log_d N)$ | Inserts an element or removes and returns the root ($d=2$ for `BinaryHeap`, $d=4$ for `QuadHeap`). |
| `replace(value)` / `pushPop(value)` | $O(\log_d N)$ / $O(1)$ best | Atomic root replacement (`pop` + `push` in one sift) or `push` followed immediately by `pop`. |
| `extend(source)` | $O(K \log N)$ or $O(N+K)$ | Transactional bulk insert with automatic rollback on iteration error. |
| `drain()` / `drainIterator()` | $O(N \log_d N)$ | Destructively extracts all elements in sorted priority order while retaining buffer capacity. |

---

### `IndexedPriorityQueue<K, P>` (`jsus-store/indexed-priority-queue`)

An addressable 4-ary indexed priority queue mapping unique keys (`K`, `SameValueZero`) to priority values (`P`). Combines $O(1)$ key lookup (`has`, `get`) with $O(\log_4 N)$ priority updates, promotions, and arbitrary key deletions—ideal for Dijkstra, A*, and schedulers.

::: warning Shared Mutable `[K, P]` Tuple in Entry Iterators
`iterator()`, `drainIterator()`, and `[Symbol.iterator]()` reuse a **single mutable `[K, P]` tuple** inside the shared `IteratorStep`. Use `keys()`, `popKey()`, or `drainKeys()` for zero-allocation key-only traversal.
:::

```ts
import { IndexedPriorityQueue } from 'jsus-store/indexed-priority-queue';

const pq = new IndexedPriorityQueue<string, number>();
pq.push('task-a', 10);
pq.push('task-b', 5);

// Promote 'task-a' only if the new priority is strictly better (< 5)
pq.pushOrPromote('task-a', 2);
pq.pushOrPromote('task-b', 8); // ignored (8 > 5)

console.log(pq.peekKey(), pq.peekValue()); // 'task-a', 2
console.log(pq.popKey());                  // 'task-a' (0 B/op, no tuple allocated)
```

| Member | Complexity | Description |
| :--- | :--- | :--- |
| `has(key)` / `get(key)` / `unsafeGet(key)` | $O(1)$ | Checks membership or reads the current priority value for `key`. |
| `push(key, priority)` / `update(key, priority)` / `set(key, priority)` | $O(\log_4 N)$ | Insert-only (`push`), update-existing-only (`update`), or upsert (`set`). |
| `promote(key, priority)` / `pushOrPromote(key, priority)` | $O(\log_4 N)$ | Updates `key` only when `comparator(priority, oldPriority) < 0` (single-lookup graph relaxation). |
| `delete(key)` / `popKey()` / `unsafePopKey()` | $O(\log_4 N)$ | Removes an arbitrary key or pops the root key without tuple allocation (`0 B/op`). |
| `updateTopValue(priority)` | $O(1)$ best / $O(\log_4 N)$ | Updates the root entry's priority in place with zero hash-map lookups. |

---

## Prefix Trees (`Trie` & `RadixTree`)

Both `Trie<V>` (`jsus-store/trie`) and `RadixTree<V>` (`jsus-store/radix-tree`) implement `IPrefixMap<V>`, indexing keys by raw UTF-16 code units (`charCodeAt`) in strictly ascending lexicographical order without recursion or per-node heap objects.

* **`Trie<V>`:** Left-Child Right-Sibling (LCRS) Structure-of-Arrays arena. Best when keys are short or share dense single-character branches.
* **`RadixTree<V>`:** Compressed PATRICIA tree storing multi-character edge slices inside a flat `Uint16Array` (`_charPool`), eagerly coalescing single-child non-terminal nodes on `delete()` and `deletePrefix()`. Best for URLs, file paths, and long keys.

```ts
import { RadixTree } from 'jsus-store/radix-tree';

const routes = RadixTree.from<string>([
  ['/api/v1/users', 'usersHandler'],
  ['/api/v1/users/profile', 'profileHandler'],
  ['/api/v1/posts', 'postsHandler'],
]);

// Longest prefix matching in a single traversal without substring allocations
console.log(routes.longestPrefixOf('/api/v1/users/42'));      // '/api/v1/users'
console.log(routes.longestPrefixValueOf('/api/v1/users/42')); // 'usersHandler'

// Lexicographical prefix-scoped iteration
for (const key of routes.keysWithPrefix('/api/v1/users')) {
  console.log(key); // '/api/v1/users', '/api/v1/users/profile'
}

// Bulk subtree deletion with automatic PATRICIA node coalescing
console.log(routes.deletePrefix('/api/v1/users')); // 2
```

### Shared `IPrefixMap<V>` Methods

| Member | Description |
| :--- | :--- |
| `set(key, value)` / `get(key)` / `has(key)` / `delete(key)` | Exact key insertion, lookup, membership check, and deletion with automatic pruning. |
| `hasPrefix(prefix)` / `countWithPrefix(prefix)` / `deletePrefix(prefix)` | $O(\|P\|)$ prefix existence check, subtree entry count, and bulk subtree removal. |
| `longestPrefixOf(input)` / `longestPrefixValueOf(input)` / `shortestPrefixOf(input)` | Finds the longest or shortest stored key that is a prefix of `input` (`longestPrefixValueOf` runs with `0 B/op`). |
| `keysWithPrefix(p)` / `valuesWithPrefix(p)` / `entriesWithPrefix(p)` | Stackless lexicographical `IForwardIterator` traversal scoped to `p` (`entriesWithPrefix` reuses a mutable `[string, V]` tuple). |
| `trim()` / `clear()` / `copyFrom(other)` | Compacts internal typed-array arenas (`trim`), resets entries (`clear`), or copies topology in place. |
---

## Sorted Maps (`BTreeMap` & `RedBlackTreeMap`)

Both `BTreeMap<K, V>` (`jsus-store/btree-map`) and `RedBlackTreeMap<K, V>` (`jsus-store/red-black-tree-map`) implement `ISortedMap<K, V>`, supporting $O(\log N)$ lookup, neighbor queries (`floor`, `ceiling`, `lower`, `higher`), boundary polling (`pollFirst`, `pollLast`), and bounded bidirectional range iterators.

* **`BTreeMap<K, V>`:** Cache-friendly B-Tree with fixed minimum degree $t = 8$ (`minKeys = 7`, `maxKeys = 15`, `maxChildren = 16`). Stores each key-value pair once without duplicating routing keys and omits `children` arrays on leaves. Ideal for read-heavy workloads and range scans.
* **`RedBlackTreeMap<K, V>`:** Flat 3-array AoSoA arena (`_nodes: Int32Array` + `_keys` + `_values`) with cached `_minNode`/`_maxNode` pointers for $O(1)$ `firstKey()`/`lastKey()`. Ideal for write-heavy workloads with strict $O(\log N)$ rotation bounds.

::: info Comparator Requirement for Non-Primitive Keys
For homogeneous `number`, `string`, or `bigint` keys, `comparator` is optional and defaults to `defaultComparator` (rejecting `NaN` with `TypeError`). For **objects, tuples, or mixed union keys**, TypeScript enforces passing an explicit three-way `Comparator<K>` at compile time.
:::

::: warning Shared Mutable `[K, V]` Tuple in Entry Iterators
`iterator()`, `bidirIter()`, `reverseIter()`, `entriesRange()`, and `[Symbol.iterator]()` reuse a **single mutable `[K, V]` tuple** across steps. Use `keys()`, `values()`, `keysRange()`, or `valuesRange()` for `0 B/op` scalar traversal.
:::

### Usage Example

```ts
import { BTreeMap } from 'jsus-store/btree-map';
import { RedBlackTreeMap } from 'jsus-store/red-black-tree-map';

// Primitive keys: comparator defaults to natural ascending order
const prices = new BTreeMap<number, string>();
prices.set(100, 'Basic').set(250, 'Pro').set(500, 'Enterprise');

// Neighbor queries in O(log N)
console.log(prices.floorKey(300));   // 250 (greatest key <= 300)
console.log(prices.higherKey(250));  // 500 (least key > 250)

// Bounded reverse range scan
for (const tier of prices.valuesRange({ from: 100, to: 500, toInclusive: false, reverse: true })) {
  console.log(tier); // 'Pro', 'Basic'
}

// Object/tuple keys: explicit comparator required by the type system
type Point = readonly [number, number];
const grid = new RedBlackTreeMap<Point, string>(
  (a, b) => a[0] - b[0] || a[1] - b[1],
);
grid.set([0, 0], 'Origin');
```

### Shared `ISortedMap<K, V>` Methods

| Member | Complexity | Description |
| :--- | :--- | :--- |
| `set(key, value)` / `get(key)` / `has(key)` / `delete(key)` | $O(\log N)$ | Standard ordered map lookup, insertion, update, and deletion. |
| `firstKey()` / `lastKey()` / `firstEntry()` / `lastEntry()` | $O(1)$ RB / $O(\log N)$ BTree | Minimum and maximum key or fresh `[K, V]` tuple (`undefined` if empty). |
| `pollFirst()` / `pollLast()` | $O(\log N)$ | Removes and returns the smallest or largest `[K, V]` entry. |
| `floorKey(k)` / `ceilingKey(k)` / `floorEntry(k)` / `ceilingEntry(k)` | $O(\log N)$ | Greatest key `<= k` (`floor`) or least key `>= k` (`ceiling`). |
| `lowerKey(k)` / `higherKey(k)` / `lowerEntry(k)` / `higherEntry(k)` | $O(\log N)$ | Greatest key `< k` (`lower`) or least key `> k` (`higher`). |
| `entriesRange(opts?)` / `keysRange(opts?)` / `valuesRange(opts?)` | $O(\log N)$ seek | Bounded bidirectional iterator supporting `{ from?, to?, fromInclusive?, toInclusive?, reverse? }`. |
| `trim()` / `clear()` / `copyFrom(other)` | $O(N)$ | Compacts internal node arenas (`trim`), clears entries, or copies structure in place. |
---

## Graphs (`DirectedGraph` & `Graph`)

`DirectedGraph<K, V, E>` (`jsus-store/directed-graph`) and `Graph<K, V, E>` (`jsus-store/graph`) store vertices and edges in cache-local AoSoA + SoA `Int32Array` pools with intrusive doubly-linked adjacency lists.

* **Lazy Payload Allocation:** `_values` and `_edgeData` arrays remain `null` until non-`undefined` payloads are written, giving unweighted/valueless graphs zero payload memory overhead.
* **Intrusive Doubly-Linked Adjacency:** Removing a vertex runs in $O(\text{degree})$ time, and `hasEdge(u, v)` / `getEdge(u, v)` searches the smaller adjacency list in $O(\min(\text{deg}(u), \text{deg}(v)))$ time.
* **Zero-Allocation Neighborhood Iterators:** `vertices()`, `neighbors(k)`, `outNeighbors(k)`, `inNeighbors(k)`, `sources()`, and `sinks()` allocate `0 B/op`. Tuple iterators (`vertexEntries()`, `edges()`, `incidentEdges()`, `outEdges()`, `inEdges()`) reuse a shared mutable tuple on each step.

```ts
import { DirectedGraph } from 'jsus-store/directed-graph';

const dag = new DirectedGraph<string, void, number>();
dag.addEdge('build', 'test', 2);
dag.addEdge('test', 'package', 1);
dag.addEdge('build', 'lint', 1);

console.log(dag.inDegree('build'));  // 0 (source vertex)
console.log(dag.outDegree('build')); // 2
console.log(dag.getEdge('build', 'test')); // 2

// Reverse all edges in O(V + E) without mutating the original graph
const reversed = dag.transpose();
console.log(reversed.hasEdge('test', 'build')); // true
```

### Shared Graph API

| Member | Applies To | Description |
| :--- | :--- | :--- |
| `addVertex(k, v?)` / `setVertex(k, v)` / `removeVertex(k)` | Both | Insert-only (`addVertex`), upsert (`setVertex`), or $O(\text{deg})$ vertex + incident edge removal. |
| `addEdge(u, v, e?)` / `setEdge(u, v, e)` / `removeEdge(u, v)` | Both | Auto-creates missing endpoints; `addEdge` preserves existing edge payloads, `setEdge` overwrites. |
| `hasVertex(k)` / `getVertex(k)` / `hasEdge(u, v)` / `getEdge(u, v)` | Both | $O(1)$ vertex lookup and $O(\min(\text{deg}(u), \text{deg}(v)))$ edge lookup. |
| `degree(k)` / `inDegree(k)` / `outDegree(k)` | Both / `DirectedGraph` | Incident edge counts (`inDegree` and `outDegree` are specific to `DirectedGraph`). |
| `neighbors(k)` / `outNeighbors(k)` / `inNeighbors(k)` | Both / `DirectedGraph` | Reusable `0 B/op` `IForwardIterator<K>` over adjacent vertices. |
| `sources()` / `sinks()` / `transpose()` | `DirectedGraph` | Iterates vertices with `inDegree === 0` or `outDegree === 0`, or returns a reversed graph clone. |
| `trim()` / `ensureCapacity(v, e?)` / `copyFrom(other)` | Both | Compacts free-list slots, pre-allocates pool capacity, or copies topology in place. |

---

## Graph Algorithms (`jsus-store/graph-algorithms`)

All algorithms accept any `IReadonlyGraph<K, V, E>` (both `DirectedGraph` and `Graph`), operate on dense `Int32Array` / `Float64Array` working buffers without recursion, and support edge filtering (`canTraverse`) and traversal direction (`direction: 'out' | 'in'` on directed graphs).

### Traversal & Shortest Paths

```ts
import { DirectedGraph } from 'jsus-store/directed-graph';
import {
  aStar,
  bfsIter,
  dijkstra,
  findCycle,
  shortestPath,
  topologicalSort,
} from 'jsus-store/graph-algorithms';

const network = new DirectedGraph<string, void, number>();
network.setEdge('A', 'B', 4).setEdge('A', 'C', 2).setEdge('C', 'B', 1).setEdge('B', 'D', 5);

// 1. Lazy BFS iterator with branch pruning and depth tracking
const bfs = bfsIter(network, 'A', { maxDepth: 2 });
for (const vertex of bfs) {
  if (vertex === 'C') {
    bfs.prune(); // skip expanding neighbors of 'C'
  }
}

// 2. Unweighted shortest path (minimum hops)
console.log(shortestPath(network, 'A', 'D')); // ['A', 'B', 'D']

// 3. Weighted shortest path (Dijkstra & A*)
console.log(dijkstra(network, 'A', 'D')); // { path: ['A', 'C', 'B', 'D'], distance: 8 }
console.log(
  aStar(network, 'A', 'D', {
    heuristic: (curr, target) => (curr === target ? 0 : 1),
  }),
);

// 4. Cycle detection & Kahn's topological sort
console.log(findCycle(network));       // undefined (acyclic)
console.log(topologicalSort(network)); // ['A', 'C', 'B', 'D']
```

### Algorithm Reference

| Function | Complexity | Description |
| :--- | :--- | :--- |
| `bfsIter(graph, start, opts?)` | $O(V + E)$ | Reusable `IGraphTraversalIterator<K>` with `.depth` and `.prune()` to skip subtrees. |
| `dfsIter(graph, start, opts?)` | $O(V + E)$ | Stackless iterative pre-order DFS (`Int32Array` frame stacks) with `.depth` and `.prune()`. |
| `shortestPath(graph, src, dst, opts?)` | $O(V + E)$ | Unweighted minimum-hop path (`K[] \| undefined`) with early exit upon discovering `dst`. |
| `dijkstra(graph, src, dst, opts?)` | $O((V + E) \log_4 V)$ | Weighted shortest path (`{ path, distance } \| undefined`) using a dense 4-ary heap and early exit. |
| `dijkstraAll(graph, src, opts?)` | $O((V + E) \log_4 V)$ | Single-source shortest-path tree returning `{ distances, parents, pathTo(target) }`. |
| `aStar(graph, src, dst, opts)` | $O((V + E) \log_4 V)$ | Heuristic-guided shortest path (`options.heuristic` required; supports inconsistent admissible heuristics). |
| `topologicalSort(directedGraph)` | $O(V + E)$ | Kahn's iterative topological ordering (`K[] \| undefined`; returns `undefined` if a cycle exists). |
| `hasCycle(graph)` / `findCycle(graph)` | $O(V + E\alpha(V))$ / $O(V + E)$ | Detects cycles (`boolean`) or extracts a closed cycle sequence `[v0, v1, ..., v0]`. |

