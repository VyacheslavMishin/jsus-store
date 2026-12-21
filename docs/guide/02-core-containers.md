# 2. Core Containers

`jsus-store` provides drop-in, zero-allocation replacements for standard linear and associative collections alongside dense typed-array structures for flags and equivalence classes. Every container supports `IExtendable<T>` bulk loading, lazy pipelines (`.map()`, `.filter()`, `.slice()`), and zero-allocation iterators.

---

## Quick Selection Guide

| Container | Subpath | Backing Storage | Key Strengths & Complexity |
| :--- | :--- | :--- | :--- |
| **`StdArray<T>`** | `jsus-store/array` | Contiguous JS array | $O(1)$ random access, negative indexing (`at(-1)`), unchecked `unsafeAt`/`unsafeSet`, $O(1)$ lazy slices |
| **`StdRingDeque<T>`** | `jsus-store/ring-queue` | Power-of-two circular buffer | $O(1)$ `pushFront` / `pushBack` / `popFront` / `popBack`, bounded `maxCapacity`, overwrite ring mode, $O(1)$ rotations |
| **String Iterators** | `jsus-store/string` | Native `string` | $O(1)$ UTF-16 `RandomAccess` and bidirectional Unicode code-point / full-grapheme-pair traversal without allocating char arrays |
| **`StdMap<K, V>`** | `jsus-store/map` | `Map` + doubly-linked list | $O(1)$ lookup, $O(1)$ `popFront`/`popBack`, $O(1)$ `moveToFront`/`moveToBack` reordering, bidirectional iteration |
| **`StdSet<T>`** | `jsus-store/set` | `Map` + doubly-linked list | $O(1)$ membership, $O(1)$ boundary eviction/reordering, full set algebra (`union`, `intersection`, `difference`, `symmetricDifference`) |
| **`BiMap<K, V>`** | `jsus-store/bi-map` | Dual `Map`s + node pool | Strict 1:1 bijection, $O(1)$ `get(k)` & `getKey(v)`, live cached `.inverse` view, transactional `extend()` |
| **`MultiMap<K, V>`** | `jsus-store/multi-map` | `Map` + intrusive buckets | Ordered 1-to-many (`K -> Set<V>`), lazy per-bucket hashing, empty-bucket invariant, transactional `replace()` |
| **`BitSet`** | `jsus-store/bit-set` | `Uint32Array` | 32 flags per word, SWAR `popCount`, word-level set algebra, `nextSetBit` / `prevSetBit` bit scanning |
| **`DisjointSet`** | `jsus-store/disjoint-set` | Single `Int32Array` | Union-by-size + iterative path halving in $O(m \cdot \alpha(n))$, zero per-element heap objects |

---

## `StdArray<T>` (`jsus-store/array`)

A dynamic contiguous array container with negative index support, bounds-unchecked hot-path accessors (`unsafeAt`, `unsafeSet`), and random-access lazy pipelines.

### Usage Example

```ts
import { StdArray } from 'jsus-store/array';

const items = StdArray.of(10, 20, 30, 40, 50);

// Negative index support and O(1) boundary access
console.log(items.front);  // 10
console.log(items.at(-2)); // 40

// O(1) truncation without introducing sparse holes
items.truncate(4); // [10, 20, 30, 40]

// Zero-copy lazy slice + map preserves O(1) random access
const doubled = items.slice(1, 3).map((x) => x * 2).toArray();
console.log(doubled); // [40, 60]
```

### Key Methods

| Member | Complexity | Description |
| :--- | :--- | :--- |
| `StdArray.from(iterable, mapFn?)` / `StdArray.of(...items)` | $O(N)$ | Static factories; also supports `StdArray.isStdArray(v)` and `StdArray.isNullOrEmpty(v)`. |
| `at(index)` / `front` / `back` | $O(1)$ | Safe lookup supporting negative indices (`at(-1)` returns the last element). |
| `unsafeAt(index)` / `unsafeSet(index, val)` | $O(1)$ | Unchecked hot-path read/write (`0 <= index < length`; `unsafeSet(length, val)` appends). |
| `push(...items)` / `pop()` / `truncate(len)` | $O(1)$ amort. | Tail insertion/removal and $O(1)$ shrinking without sparse array holes. |
| `insert(index, item)` / `erase(index)` | $O(N)$ | Positional insertion/removal (`erase(length - 1)` runs in $O(1)$). |
| `randomAccess()` / `reverseIter()` | $O(1)$ | Returns `IRandomAccessIterator<T>` supporting `seek(index)` and `reset()`. |

---

## `StdRingDeque<T>` (`jsus-store/ring-queue`)

A circular buffer implementing both FIFO queue (`IStdRingQueue<T>`) and double-ended queue (`IStdRingDeque<T>`) contracts. Capacity is always rounded up to a power of two for bitmask indexing (`index & _mask`), and bounded mode (`maxCapacity`) supports both backpressure (`tryPushBack`) and ring-buffer overwrite (`pushBackOverwrite`).

### Usage Example

```ts
import { StdRingDeque } from 'jsus-store/ring-queue';

// Fixed-capacity sliding telemetry buffer (overwrites oldest on overflow)
const ring = new StdRingDeque<number>({ initialCapacity: 4, maxCapacity: 3 });

ring.pushBackOverwrite(1).pushBackOverwrite(2).pushBackOverwrite(3);
console.log(ring.isFull); // true

ring.pushBackOverwrite(4); // evicts 1
console.log(ring.toArray()); // [2, 3, 4]

// O(1) double-ended operations & in-place cyclic rotation
ring.rotateLeft(1);
console.log(ring.front, ring.back); // 3, 2
```

### Key Methods

| Member | Complexity | Description |
| :--- | :--- | :--- |
| `new StdRingDeque(options?)` | $O(1)$ | Accepts `{ initialCapacity?, maxCapacity? }` (`maxCapacity` defaults to `Infinity`). |
| `pushBack(...items)` / `pushFront(...items)` | $O(1)$ amort. | Appends or prepends elements; throws `RangeError` if `maxCapacity` would be exceeded. |
| `tryPushBack(item)` / `tryPushFront(item)` | $O(1)$ | Non-throwing bounded insertion; returns `false` when `isFull` is `true`. |
| `pushBackOverwrite(item)` / `pushFrontOverwrite(item)` | $O(1)$ | Bounded ring-buffer write that evicts `front` (or `back`) when `length === maxCapacity`. |
| `popFront()` / `popBack()` | $O(1)$ | Removes and returns the oldest or newest element (`undefined` if empty). |
| `rotateLeft(k)` / `rotateRight(k)` | $O(1)$ full / $O(\min(k, N-k))$ | Rotates logical order in-place without allocating temporary arrays. |
| `reserve(n)` / `shrinkToFit()` / `makeContiguous()` | $O(N)$ | Explicit buffer capacity management and physical alignment of `front` to index `0`. |

---

## String Iterators (`jsus-store/string`)

Standard `for (const ch of str)` allocates a new iterator object and single-character strings on every loop. `jsus-store/string` provides four reusable, zero-allocation iterators with `reset(newSource?)` so a single iterator instance can scan thousands of strings with `0 B/op`:

| Iterator Class | Capability (`IteratorKind`) | Yields | Surrogate Pair Handling |
| :--- | :--- | :--- | :--- |
| `StringUtf16RandomAccessIterator` | `RandomAccess` (`direction = 1`) | UTF-16 code unit (`string`) | Raw code units; supports $O(1)$ `seek(index)` |
| `StringUtf16ReverseIterator` | `RandomAccess` (`direction = -1`) | UTF-16 code unit (`string`) | Raw reverse code units; supports $O(1)$ `seek(index)` |
| `StringUnicodeCharIterator` | `Bidirectional` | Full character (`string`, 1–2 code units) | Keeps astral emoji/surrogate pairs intact in both `next()` and `prev()` |
| `StringUnicodeCodePointIterator` | `Bidirectional` | Numeric code point (`number`, `0..0x10FFFF`) | Decodes surrogate pairs into scalar code points without string allocation |

```ts
import { StringUnicodeCodePointIterator } from 'jsus-store/string';

const scanner = new StringUnicodeCodePointIterator('🚀JS');
for (const cp of scanner) {
  console.log(cp.toString(16)); // '1f680', '4a', '53'
}

// Reuse the same iterator instance on a new string with zero allocations
scanner.reset('🔥TS');
console.log(scanner.next().value?.toString(16)); // '1f525'
```
---

## `StdMap<K, V>` (`jsus-store/map`) & `StdSet<T>` (`jsus-store/set`)

`StdMap` and `StdSet` pair a native V8 `Map` with a monomorphic doubly-linked list (`ICollectionNode`). Unlike native `Map` and `Set`, they provide $O(1)$ access to both ends (`front` / `back`), $O(1)$ boundary eviction (`popFront` / `popBack`), $O(1)$ node reordering (`moveToFront` / `moveToBack`), and bidirectional lazy pipelines.

::: warning Shared Mutable `[K, V]` Tuple in `StdMap` Entry Iterators
`StdMap.prototype.bidirIter()`, `reverseIter()`, and `[Symbol.iterator]()` reuse a **single mutable `[K, V]` pair** inside the shared `IteratorStep` object on every step. If you need to store entries across iterations, destructure `[k, v]` immediately or call `.toArray()`.
:::

### Usage Example

```ts
import { StdMap } from 'jsus-store/map';
import { StdSet } from 'jsus-store/set';

// StdMap: O(1) reordering and boundary inspection without tuple allocation
const sessions = new StdMap<string, number>([
  ['alice', 100],
  ['bob', 200],
  ['carol', 300],
]);

sessions.moveToFront('carol');
console.log(sessions.frontKey, sessions.frontValue); // 'carol', 300
console.log(sessions.popBack()); // ['bob', 200]

// StdSet: O(1) ordering + full set algebra
const active = StdSet.of('read', 'write', 'admin');
const allowed = StdSet.of('read', 'admin', 'audit');

console.log(active.intersection(allowed).toArray()); // ['read', 'admin']
console.log(active.difference(allowed).toArray());   // ['write']
```

### Key Methods

| Member | Applies To | Complexity | Description |
| :--- | :--- | :--- | :--- |
| `front` / `back` / `popFront()` / `popBack()` | Both | $O(1)$ | Inspect or evict the oldest (`front`) or newest (`back`) element/entry. |
| `frontKey` / `frontValue` / `backKey` / `backValue` | `StdMap` | $O(1)$ | Zero-allocation access to boundary keys and values without creating `[K, V]` tuples. |
| `moveToFront(key)` / `moveToBack(key)` | Both | $O(1)$ | Relinks an existing node to the head or tail without mutating the underlying hash table. |
| `bidirIter()` / `reverseIter()` / `keys()` / `values()` | Both | $O(1)$ init | Zero-allocation `IBidirectionalIterator` views (`StdMap` also exposes `reverseKeys()` and `reverseValues()`). |
| `union` / `intersection` / `difference` / `symmetricDifference` | `StdSet` | $O(N + M)$ | Returns a new `StdSet` preserving insertion order; also supports `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`. |

---

## `BiMap<K, V>` (`jsus-store/bi-map`)

An insertion-ordered bidirectional associative map enforcing a **strict 1:1 bijection** between unique keys (`K`) and unique values (`V`) under `SameValueZero` equality. Backed by dual native `Map` indices and a pooled doubly-linked list for $O(1)$ lookup in both directions.

### Key Guarantees
* **Strict 1:1 Invariant on `set(k, v)`:** If `v` is already bound to a different key `k2`, `set(k, v)` automatically evicts `(k2, v)` so no two keys ever share a value. Use `trySet(k, v)` when you want collision rejection without eviction.
* **Live Cached `.inverse` View:** Accessing `biMap.inverse` returns a live `IBiMap<V, K>` sharing the same indices and linked list (`biMap.inverse.inverse === biMap`). Mutations on either side immediately reflect on the other.
* **Transactional `extend(source)`:** If `source` throws mid-iteration, all inserted pairs and any evicted conflicting pairs (along with their list positions) are rolled back atomically.

```ts
import { BiMap } from 'jsus-store/bi-map';

const statusCodes = BiMap.of<number, string>(
  [200, 'OK'],
  [404, 'Not Found'],
);

console.log(statusCodes.get(200));          // 'OK'
console.log(statusCodes.getKey('Not Found')); // 404

// Live inverse view shares underlying storage
statusCodes.inverse.set('Created', 201);
console.log(statusCodes.get(201)); // 'Created'

// Non-evicting insertion on collision
console.log(statusCodes.trySet(500, 'OK')); // false ('OK' is already bound to 200)
```

---

## `MultiMap<K, V>` (`jsus-store/multi-map`)

An insertion-ordered, hierarchically grouped one-to-many container (`K -> Set<V>`) under `SameValueZero` equality for both keys and values. Keys are ordered by first insertion, and unique values within each key are ordered by insertion.

### Key Guarantees
* **Empty-Bucket Invariant:** A key exists in `MultiMap` if and only if it holds at least one value (`keyCount` always reflects active non-empty keys). Deleting the last value of a key automatically removes the key and returns its bucket to an internal free-list pool.
* **Lazy Per-Bucket Hashing:** Single-value buckets avoid allocating an inner `Map`; per-bucket hash lookup is allocated lazily only when a key holds `>= 2` values.
* **Atomic `replace(key, values)` & Transactional `extend(source)`:** Both operations preserve pre-call state if iteration throws, and `replace(key, this.values(key))` is safe against self-referential lazy reads.

```ts
import { MultiMap } from 'jsus-store/multi-map';

const tags = new MultiMap<string, string>();
tags.set('post-1', 'ts').set('post-1', 'perf').set('post-2', 'ts');

console.log(tags.size);            // 3 (total pairs)
console.log(tags.keyCount);        // 2 (distinct keys)
console.log(tags.count('post-1')); // 2
console.log(tags.first('post-1'), tags.last('post-1')); // 'ts', 'perf'

// Iterate values for a single key or flat across all keys without tuple allocations
for (const val of tags.values('post-1')) {
  console.log(val); // 'ts', 'perf'
}

// Removing the last value automatically deletes the key
tags.delete('post-2', 'ts');
console.log(tags.hasKey('post-2')); // false
```
---

## `BitSet` (`jsus-store/bit-set`)

A dense dynamic bit set over 30-bit SMI indices (`0 .. 0x3fffffff`) backed by a `Uint32Array` (32 flags per word). Designed for high-throughput flag tracking, Bloom-like filters, graph visited masks, and word-level set algebra.

### Key Highlights
* **Word-Level Parallelism & SWAR Popcount:** Set operations (`union`, `intersection`, `difference`, `symmetricDifference` and their `*InPlace` variants) operate 32 bits at a time. Single-bit updates maintain `size` in $O(1)$, while bulk range/word mutations compute `size` lazily via SIMD-within-a-register (SWAR) bit counting.
* **Clean-Tail Invariant:** Tracks `usedWordCount` up to the highest non-zero 32-bit word so trailing zero words are never scanned during iteration or equality checks.
* **Hybrid Reactivity:** Single-bit mutators (`add`, `delete`, `set`, `toggle`, `clear`) return a `boolean` indicating state change; fluent `*Chain` wrappers (`addChain`, `deleteChain`, `setChain`, `toggleChain`, `clearChain`) return `this`.

```ts
import { BitSet } from 'jsus-store/bit-set';

const permissions = BitSet.of(1, 4, 16, 64);
const required = new BitSet().setRange(0, 5); // bits 0..4

console.log(permissions.size);                     // 4
console.log(permissions.nextSetBit(2));            // 4
console.log(permissions.intersectCount(required)); // 2 (bits 1 and 4, zero allocations)

// In-place word-level mutation
permissions.unionInPlace(required);
console.log(permissions.countRange(0, 10));        // 5
```

### Key Methods

| Member | Complexity | Description |
| :--- | :--- | :--- |
| `add(i)` / `delete(i)` / `set(i, v)` / `toggle(i)` | $O(1)$ | Mutate bit `i` and return `boolean` (`toggle` returns the new bit state; `*Chain` variants return `this`). |
| `unsafeHas(i)` / `unsafeAdd(i)` / `unsafeDelete(i)` | $O(1)$ | Unchecked hot-path bit operations without bounds validation or buffer growth. |
| `firstSetBit()` / `lastSetBit()` | $O(W)$ | Lowest or highest set bit index (`-1` if empty), where $W = \text{usedWordCount}$. |
| `nextSetBit(from, end?)` / `prevSetBit(from, start?)` | $O(W)$ | Word-accelerated bit scanning (`nextClearBit` / `prevClearBit` also supported). |
| `setRange(from, to)` / `clearRange(from, to)` / `flipRange(from, to)` | $O(W)$ | Bulk half-open interval `[from, to)` bit updates (`countRange(from, to)` counts set bits without allocating). |
| `unionInPlace` / `intersectInPlace` / `differenceInPlace` / `symmetricDifferenceInPlace` | $O(W)$ | Zero-allocation in-place word-level set algebra (non-mutating `union`, `intersection`, etc. return a new `BitSet`). |
| `iterator()` / `rangeIterator(from, to)` / `bitsIterator(len?)` | $O(1)$ init | Zero-allocation bidirectional iterators over set indices, plus `RandomAccess` boolean iterators over `[0, len)`. |

---

## `DisjointSet` (`jsus-store/disjoint-set`)

A dense Disjoint-Set (Union-Find) forest over non-negative 30-bit SMI indices `[0, size)`. Encodes both parent pointers (`>= 0`) and negated component cardinalities (`< 0`) inside a single flat `Int32Array`—eliminating per-element heap objects and recursion.

### Key Highlights
* **Near-Constant Amortized Complexity:** Combines **union-by-size** with **iterative single-pass path halving** for $O(m \cdot \alpha(n))$ time across $m$ operations.
* **Transactional Bulk Updates:** `unionAll(elements)` and `extend(edges)` roll back partial merges automatically if iteration throws or encounters an out-of-range index.
* **Zero-Allocation Component & Root Iterators:** `roots()` and `members(element)` yield canonical roots or component members without allocating intermediate arrays, stopping early as soon as `components` or `setSize` elements are visited.

```ts
import { DisjointSet } from 'jsus-store/disjoint-set';

// Build a 6-node forest and apply edges atomically
const dsu = DisjointSet.fromEdges(6, [,
 ,
 ,
]);

console.log(dsu.components);      // 3 ({0,1,2}, {3,4}, {5})
console.log(dsu.connected(0, 2)); // true
console.log(dsu.setSize(0));      // 3

// Zero-allocation traversal over component members
for (const member of dsu.members(2)) {
  console.log(member); // 0, 1, 2
}

// Reset all elements back to isolated singletons while retaining the Int32Array buffer
dsu.reset();
console.log(dsu.components); // 6
```

### Key Methods

| Member | Complexity | Description |
| :--- | :--- | :--- |
| `new DisjointSet(initialSize?)` / `DisjointSet.fromEdges(size, edges)` | $O(N)$ / $O(N + E\alpha(N))$ | Creates isolated singletons `[0, size)` or builds directly from an edge list. |
| `find(x)` / `connected(a, b)` / `setSize(x)` / `isRoot(x)` | $O(\alpha(N))$ amort. | Root lookup with iterative path halving, connectivity query, component size, and root check (`unsafe*` variants skip bounds checks). |
| `union(a, b)` / `unionAll(elements)` / `extend(edges)` | $O(\alpha(N))$ amort. | Merges components by size (`*Chain` variants return `this`; `unionAll` and `extend` are atomic with rollback). |
| `makeSet()` / `grow(count)` | $O(1)$ amort. / $O(K)$ | Dynamically appends new singleton elements to the universe up to `0x3fffffff`. |
| `reset()` / `clear()` | $O(N)$ / $O(1)$ | `reset()` splits all elements back into singletons keeping `size`; `clear()` resets `size = 0` keeping the allocated `Int32Array`. |
| `roots()` / `members(x)` / `toGroups()` / `toComponent(x)` | $O(N)$ | Zero-allocation bidirectional iterators (`reverseRoots` / `reverseMembers` included) or array materializers. |

