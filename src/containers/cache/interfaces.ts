import type {
  IBidirectionalIterator,
  IExtendable,
  IForwardIterator
} from '../../core';
import type { ILazyPipeline } from '../../pipeline';

/**
 * Internal mutable node layout mirroring `ICollectionNode<K, V>`.
 * Preserves the exact property initialization order (`key`, `value`, `next`, `prev`)
 * for V8 Hidden Class monomorphism while allowing zero-allocation key/value overwrites
 * during eviction and `freeList` pooling.
 *
 * @internal
 */
export interface IMutableCacheNode<K, V> {
  key: K;
  value: V;
  next: IMutableCacheNode<K, V> | null;
  prev: IMutableCacheNode<K, V> | null;
}

/**
 * Fixed-capacity associative cache contract backed by a native V8 `Map` for O(1) lookup
 * and a monomorphic doubly-linked list for O(1) recency tracking and zero-allocation node reuse.
 *
 * List orientation follows standard cache semantics:
 * - `front` (`head`) holds the **most recently used (MRU)** entry.
 * - `back` (`tail`) holds the **least recently used (LRU)** entry.
 */
export interface ICache<K, V> extends Iterable<[K, V]>, IExtendable<readonly [K, V]> {
  /**
   * Number of key-value entries currently stored in the cache.
   */
  readonly size: number;

  /**
   * Maximum number of entries the cache can hold before evicting according to its policy.
   */
  readonly capacity: number;

  /**
   * Indicates whether the cache contains zero entries.
   */
  readonly isEmpty: boolean;

  /**
   * Indicates whether `size === capacity`.
   */
  readonly isFull: boolean;

  /**
   * Most recently used (`front`) `[key, value]` entry, or `undefined` if empty.
   * Does not alter recency order.
   */
  readonly front: [K, V] | undefined;

  /**
   * Least recently used (`back`) `[key, value]` entry, or `undefined` if empty.
   * Does not alter recency order.
   */
  readonly back: [K, V] | undefined;

  /**
   * Key of the most recently used (`front`) entry without tuple allocation, or `undefined` if empty.
   */
  readonly frontKey: K | undefined;

  /**
   * Value of the most recently used (`front`) entry without tuple allocation, or `undefined` if empty.
   */
  readonly frontValue: V | undefined;

  /**
   * Key of the least recently used (`back`) entry without tuple allocation, or `undefined` if empty.
   */
  readonly backKey: K | undefined;

  /**
   * Value of the least recently used (`back`) entry without tuple allocation, or `undefined` if empty.
   */
  readonly backValue: V | undefined;

  /**
   * Retrieves the value associated with `key` in O(1) time and promotes the entry
   * to the `front` (MRU) position if found.
   *
   * @returns The cached value, or `undefined` on a cache miss.
   */
  get(key: K): V | undefined;

  /**
   * Retrieves the value associated with `key` in O(1) time **without** modifying its recency position.
   *
   * @returns The cached value, or `undefined` on a cache miss.
   */
  peek(key: K): V | undefined;

  /**
   * Checks whether `key` exists in the cache in O(1) time **without** modifying its recency position.
   */
  has(key: K): boolean;

  /**
   * Inserts or updates a `key`-`value` entry in O(1) time and promotes it to the `front` (MRU) position.
   * When inserting a new key into a full cache, reuses the evicted victim node in-place (zero allocation).
   *
   * @returns `this` for fluent chaining.
   */
  set(key: K, value: V): this;

  /**
   * Removes the entry for `key` in O(1) time, clears its references for GC safety,
   * and returns the unlinked node shell to the internal `freeList` pool for future reuse.
   *
   * @returns `true` if the entry existed and was removed; `false` otherwise.
   */
  delete(key: K): boolean;

  /**
   * Adjusts the maximum `capacity` of the cache.
   * If `newCapacity < size`, excess entries are evicted according to the cache policy
   * and moved into the internal `freeList` pool.
   *
   * @throws {RangeError} If `newCapacity` is not a positive safe Smi integer within `[1, MAX_CAPACITY]`.
   * @returns `this` for fluent chaining.
   */
  resize(newCapacity: number): this;

  /**
   * Removes all active entries in O(N) time, clearing key/value references for GC safety
   * while retaining empty node shells in the internal `freeList` pool to prevent future allocations.
   */
  clear(): void;

  /**
   * Releases all pooled empty node shells in the internal `freeList` so the garbage collector
   * can reclaim their memory. Does not affect active cached entries.
   */
  trim(): void;

  /**
   * Creates a forward bidirectional iterator (`front` MRU -> `back` LRU) yielding `[K, V]` pairs.
   * Traversal does not mutate recency order.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  bidirIter(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a reverse bidirectional iterator (`back` LRU -> `front` MRU) yielding `[K, V]` pairs.
   * Traversal does not mutate recency order.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  reverseIter(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a forward bidirectional iterator (`front` MRU -> `back` LRU) over keys.
   * Traversal does not mutate recency order.
   */
  keys(): IBidirectionalIterator<K>;

  /**
   * Creates a reverse bidirectional iterator (`back` LRU -> `front` MRU) over keys.
   * Traversal does not mutate recency order.
   */
  reverseKeys(): IBidirectionalIterator<K>;

  /**
   * Creates a forward bidirectional iterator (`front` MRU -> `back` LRU) over values.
   * Traversal does not mutate recency order.
   */
  values(): IBidirectionalIterator<V>;

  /**
   * Creates a reverse bidirectional iterator (`back` LRU -> `front` MRU) over values.
   * Traversal does not mutate recency order.
   */
  reverseValues(): IBidirectionalIterator<V>;

  /**
   * Starts a lazy transformation pipeline preserving `IBidirectionalIterator` capabilities.
   */
  map<U>(callback: (entry: [K, V], index: number) => U): ILazyPipeline<U, IBidirectionalIterator<U>>;

  /**
   * Starts a lazy filtering pipeline, downgrading iterator capabilities to `IForwardIterator`.
   */
  filter<S extends [K, V]>(predicate: (entry: [K, V], index: number) => entry is S): ILazyPipeline<S, IForwardIterator<S>>;
  filter(predicate: (entry: [K, V], index: number) => boolean): ILazyPipeline<[K, V], IForwardIterator<[K, V]>>;

  /**
   * Starts a lazy slice pipeline over `[start, end)`, preserving `IBidirectionalIterator` capabilities.
   */
  slice(start?: number, end?: number): ILazyPipeline<[K, V], IBidirectionalIterator<[K, V]>>;

  /**
   * Creates an independent structural copy of this cache preserving `capacity`
   * and recency order (`MRU -> LRU`), without sharing pooled `_freeHead` node shells.
   */
  clone(): ICache<K, V>;

  /**
   * Returns an isolated shallow copy of entries in recency order (`MRU -> LRU`) as an array of `[K, V]` tuples.
   */
  toArray(): [K, V][];

  /**
   * Materializes cached entries into a standard native JS `Map<K, V>` in recency order (`MRU -> LRU`).
   */
  toMap(): Map<K, V>;

  toString(): string;
  toJSON(): [K, V][];
  valueOf(): [K, V][];
}

/**
 * Least Recently Used (LRU) cache contract.
 * When full, inserting a new key evicts the **least recently used** (`back`) entry.
 */
export interface ILRUCache<K, V> extends ICache<K, V> {
  clone(): ILRUCache<K, V>;
}

/**
 * Most Recently Used (MRU) cache contract.
 * When full, inserting a new key evicts the **most recently used** (`front`) entry.
 */
export interface IMRUCache<K, V> extends ICache<K, V> {
  clone(): IMRUCache<K, V>;
}
