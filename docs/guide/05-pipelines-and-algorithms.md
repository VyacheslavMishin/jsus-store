# 5. Lazy Pipelines, Combinators, Sorting & Binary Search

`jsus-store` replaces eager array chaining (`.map().filter().slice()`, which allocates a new array at every step) with **immutable, reusable lazy pipeline blueprints** (`StdLazyPipeline`) that fuse operations vertically into a single pass—plus zero-allocation stream combinators, binary search, and in-place order-statistic algorithms.

---

## Lazy Evaluation Pipelines (`jsus-store/pipeline`)

An `ILazyPipeline<T, ItType>` is an immutable recipe of operators (`map`, `filter`, `take`, `skip`). Calling `.map()` or `.filter()` only appends a monomorphic `OperatorNode` descriptor without touching the underlying data. Execution begins only when a terminal method (`.forEach()`, `.reduce()`, `.find()`, `.collect()`, `[Symbol.iterator]()`) or `.iterator()` is invoked.

### Automatic Capability Preservation (`IteratorKind`)

At construction time, `StdLazyPipeline` inspects both the source's `IteratorKind` and its operator chain to select the fastest monomorphic iterator strategy:

| Operator Chain | Source Capability | Selected Iterator | Execution Behavior |
| :--- | :--- | :--- | :--- |
| Filter-free (`map`, `take`, `skip`, `slice`, `paginate`, `tap`) | `RandomAccess` (`StdArray`, `StdRingDeque`, `T[]`) | `PipelineRandomAccessIterator` | Folds `skip`/`take` into a virtual `[start, end)` window; supports $O(1)$ `seek(index)` and backward stepping |
| Filter-free (`map`, `take`, `skip`, `slice`, `paginate`, `tap`) | `Bidirectional` (`StdMap`, `StdSet`, `BTreeMap`, `RedBlackTreeMap`, caches) | `PipelineBidirectionalIterator` | Folds `skip`/`take` into `[start, end)`; supports lazy `next()` and `prev()` stepping |
| Contains `filter` (or forward-only source) | Any | `PipelineForwardIterator` | Single-pass forward execution with short-circuiting `take` counters |

### Usage Example

```ts
import { StdArray } from 'jsus-store/array';
import { toLazyPipeline } from 'jsus-store/combinators';

// 1. Start directly from any jsus-store container or wrap a native array
const numbers = StdArray.of(10, 20, 30, 40, 50, 60);

// Filter-free pipeline preserves RandomAccess: O(1) seek() directly to logical index!
const windowPipeline = toLazyPipeline(numbers)
  .skip(1)          // virtual window starts at 20
  .take(4)          // virtual window [20, 30, 40, 50]
  .map((x) => x * 10);

const it = windowPipeline.iterator();
it.seek(2);
console.log(it.next().value); // 400 (jumped straight to 40 * 10 in O(1)!)

// 2. Wrap native JS arrays or Iterables via toLazyPipeline([1, 2, 3, 4, 5])
const firstEvenSquare = toLazyPipeline([1, 2, 3, 4, 5])
  .filter((n) => n % 2 === 0)
  .map((n) => n * n)
  .find((sq) => sq > 10);

console.log(firstEvenSquare); // 16 (short-circuited; never processed 5)
```

### Pipeline Operators & Terminal Methods

| Category | Members | Description |
| :--- | :--- | :--- |
| **Transform & Filter** | `map(fn)`, `filter(pred)` | `map` preserves `ItType`; `filter` supports TypeScript type predicates and downgrades capability to `IForwardIterator`. |
| **Windowing** | `take(n)`, `skip(n)` | Consecutive `skip`/`take` calls are folded into a single virtual `[start, end)` range on filter-free chains. |
| **Short-Circuit Terminals** | `find(pred)`, `some(pred)`, `every(pred)` | Stop consuming the source immediately upon finding a match or mismatch. |
| **Reduction Terminals** | `forEach(fn)`, `reduce(fn, init?)`, `count(pred?)` | Single-pass consumption (`reduce` without `init` throws `TypeError` on an empty pipeline). |
| **Materialization** | `collect(ContainerCtor)`, `iterator()`, `[Symbol.iterator]()` | Materializes into any `IExtendable<T>` container (`collect(StdArray)`, `collect(StdSet)`) or creates a reusable iterator. |

---

## Stream Combinators (`jsus-store/combinators`)

All combinators accept any `CombinatorSource<T>`—a `StdLazyPipeline`, any `jsus-store` container or iterator, a native `T[]`, or any JS `Iterable<T>`—without eager materialization. Most return a lazy `ILazyPipeline`, while terminal aggregators (`groupBy`, `indexBy`, `countBy`, `partition`) materialize in a single pass.

::: warning Shared Mutable Buffers & Tuples in Zero-Allocation Combinators
To keep steady-state traversal at `0 B/op`, several combinators reuse a single mutable view or tuple across steps:
* `slidingWindow(src, size)` yields the same mutable `IStdRingDeque<T>` instance on each step.
* `chunk(src, size)` yields the same mutable `StdArray<T>` batch instance on each step.
* `pairwise(src)`, `zip(...sources)`, and `zipLongest(sources, fill?)` reuse a single mutable tuple across steps.

Always extract or copy values (`.toArray()`, `[a, b] => [a, b]`) during the current iteration if you need to retain them.
:::

### Usage Example

```ts
import { StdArray } from 'jsus-store/array';
import {
  chunk,
  countBy,
  distinctBy,
  innerJoin,
  paginate,
  slidingWindow,
  zip,
} from 'jsus-store/combinators';

// 1. Sliding window moving average (0 B/op window updates)
const movingAvgs = slidingWindow([10, 20, 30, 40], 3)
  .map((win) => (win.unsafeAt(0) + win.unsafeAt(1) + win.unsafeAt(2)) / 3)
  .collect(StdArray).toArray(); // [20, 30]

// 2. O(1) random-access pagination (1-based page index)
const page2 = paginate([10, 20, 30, 40, 50], 2, 2);
console.log([...page2]); // [30, 40]
// 3. Deduplication by key with optional bounded memory (FIFO eviction)
const uniqueUsers = distinctBy(
  [{ id: 1, name: 'A' }, { id: 1, name: 'A2' }, { id: 2, name: 'B' }],
  (u) => u.id,
  1000, // optional maxSize cap
);

// 4. Lazy relational 1-to-many hash join
const orders = [{ id: 10, userId: 1 }, { id: 11, userId: 2 }];
const users = [{ id: 1, name: 'Alice' }];
const joined = innerJoin(
  orders,
  users,
  (o) => o.userId,
  (u) => u.id,
  (o, u) => `${u.name}:#${o.id}`,
);
console.log([...joined]); // ['Alice:#10']

// 5. Single-pass terminal frequency counter
const counts = countBy(['ts', 'js', 'ts', 'rust'], (lang) => lang);
console.log(counts.get('ts')); // 2
```

### Combinator Catalog

| Category | Functions | Behavior & Iterator Rights |
| :--- | :--- | :--- |
| **Adapters & Slicing** | `toLazyPipeline(src)`, `paginate(src, page, pageSize)` | Wraps any source into an `ILazyPipeline` (`paginate` is 1-based and preserves `RandomAccess` / `Bidirectional` rights). |
| **Sanitization** | `defined(src)`, `compact(src)` | Narrows types by stripping `null \| undefined` (`defined`) or all falsy values (`compact`). |
| **Windows & Batches** | `slidingWindow(src, size)`, `pairwise(src)`, `chunk(src, size)` | Emits overlapping `IStdRingDeque` windows, `[prev, curr]` tuples, or fixed-size `StdArray` batches. |
| **Deduplication** | `distinct(src, maxSize?)`, `distinctBy(src, keyFn, maxSize?)` | Preserves first-seen order using `StdSet`; optional `maxSize` bounds memory via FIFO eviction. |
| **Accumulation & Flattening** | `scan(src, reducer, seed?)`, `flatMap(src, mapper)` | Emits running prefix accumulations (`scan`) or flattens nested `CombinatorSource` streams (`flatMap`). |
| **Multi-Stream & Joins** | `zip(...srcs)`, `zipLongest(srcs, fill?)`, `chain(...srcs)`, `innerJoin(...)`, `leftJoin(...)` | Lockstep tuple zipping (shortest or padded longest), sequential concatenation, and 1-to-many hash joins. |
| **Flow Control** | `takeWhile(src, pred)`, `dropWhile(src, pred)`, `tap(src, fn)` / `inspect(src, fn)` | Prefix-conditional slicing and side-effect observation (`tap` preserves source iterator capabilities). |
| **Terminal Aggregators** | `groupBy(src, keyFn)`, `indexBy(src, keyFn)`, `countBy(src, keyFn)`, `partition(src, pred)` | Single-pass materialization into `StdMap` buckets/indices/counts or `[matched, unmatched]` `StdArray` pairs. |

---

## Binary Search (`jsus-store/binary-search`)

All binary search functions execute in $O(\log N)$ comparisons with `0 B/op` heap allocations across any `BinarySearchSource<T>`:
* Native JS arrays (`readonly T[]`) via direct index access.
* Random-access containers (`StdArray<T>`, `StdRingDeque<T>`) via `.randomAccess()`.
* Any standalone `IRandomAccessIterator<T>` (such as `StringUtf16RandomAccessIterator`, `.reverseIter()`, or a filter-free `StdLazyPipeline` iterator—automatically calling `.reset()` upon completion).

```ts
import { StdRingDeque } from 'jsus-store/ring-queue';
import {
  binarySearch,
  equalRange,
  lowerBound,
  partitionPoint,
  upperBound,
} from 'jsus-store/binary-search';

const deque = StdRingDeque.of(10, 20, 20, 20, 35, 50);

console.log(binarySearch(deque, 20)); // 1 (deterministically returns first occurrence)
console.log(lowerBound(deque, 20));   // 1 (first index >= 20)
console.log(upperBound(deque, 20));   // 4 (first index > 20)

// Reusable output tuple avoids allocating [lower, upper] on hot paths
const range: [number, number] = [0, 0];
equalRange(deque, 20, undefined, range);
console.log(range); // [1, 4]

// Find first index where monotonic predicate transitions from true -> false
console.log(partitionPoint(deque, (x) => x < 30)); // 4
```

### Binary Search Reference

| Function | Complexity | Description |
| :--- | :--- | :--- |
| `lowerBound(src, target, cmp?)` | $O(\log N)$ | First logical index `i` in `[0, length]` where `cmp(src[i], target) >= 0`. |
| `upperBound(src, target, cmp?)` | $O(\log N)$ | First logical index `i` in `[0, length]` where `cmp(src[i], target) > 0`. |
| `binarySearch(src, target, cmp?)` | $O(\log N)$ | Logical index of the **first** occurrence of `target`, or `-1` if absent. |
| `equalRange(src, target, cmp?, out?)` | $O(\log N)$ | Half-open `[lower, upper)` bounds of elements equal to `target` (writes into optional `out` tuple for `0 B/op`). |
| `partitionPoint(src, predicate)` | $O(\log N)$ | First logical index where a monotonic prefix predicate transitions from `true` to `false`. |

---

## Sorting & Order Statistics (`jsus-store/sorting`)

In-place sorting, partitioning, and selection algorithms that mutate any `MutableSequence<T>` (`T[]`, `StdArray<T>`, or `StdRingDeque<T>`) directly—including direct circular-buffer indexing on `StdRingDeque<T>` without calling `.makeContiguous()` first.

::: info Stability Notice
All sorting and partitioning routines in `jsus-store/sorting` (`sort`, `partialSort`, `nthElement`, `partition`) are currently **unstable** (relative order of equal elements is not guaranteed). Dedicated stable sort variants are planned for a future release.
:::

```ts
import { StdArray } from 'jsus-store/array';
import { StdRingDeque } from 'jsus-store/ring-queue';
import {
  defaultComparator,
  nthElement,
  partialSort,
  partition,
  reverseComparator,
  sort,
} from 'jsus-store/sorting';

const ring = StdRingDeque.of(42, 7, 19, 3, 88, 15);

// 1. O(N) Introselect: place the median element at index 2
nthElement(ring, 2);
console.log(ring.at(2)); // 15 (all elements before index 2 are <= 15; after are >= 15)

// 2. O(N log k) Top-K partial sort: smallest 3 elements sorted into [0, 3)
partialSort(ring, 3);
console.log(ring.slice(0, 3).collect(StdArray).toArray()); // [3, 7, 15]

// 3. Full in-place descending sort (zero-allocation Introsort on StdRingDeque)
sort(ring, reverseComparator);
console.log(ring.toArray()); // [88, 42, 19, 15, 7, 3]
```

### Sorting & Order Statistics Reference

| Export | Complexity | Description |
| :--- | :--- | :--- |
| `sort(target, cmp?)` | $O(N \log N)$ | Delegates `T[]` / `StdArray` to V8 Timsort; runs zero-allocation Introsort directly over `StdRingDeque`. |
| `partialSort(target, k, cmp?)` | $O(N \log k)$ | Places the smallest `k` elements in sorted order at `[0, k)` (`[k, length)` order unspecified). |
| `nthElement(target, nth, cmp?)` | $O(N)$ avg | Introselect: places the `nth` sorted element at `target[nth]` with smaller elements left and larger right. |
| `partition(target, predicate)` | $O(N)$ | Reorders elements so all items matching `predicate` precede non-matching items; returns split index. |
| `defaultComparator` / `reverseComparator` | $O(1)$ | Shared monomorphic `<` / `>` comparators preventing JS's lexicographical number sorting pitfall. |
