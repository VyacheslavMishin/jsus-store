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
 * Read-only associative cache view supporting O(1) non-mutating inspection
 * and forward iteration without altering eviction metadata.
 */
export interface IReadonlyCache<K, V> extends Iterable<[K, V]> {
  /**
   * Number of key-value entries currently stored in the cache.
   */
  readonly size: number;

  /**
   * Indicates whether the cache contains zero entries.
   */
  readonly isEmpty: boolean;

  /**
   * Retrieves the value associated with `key` **without** modifying eviction metadata.
   *
   * @returns The cached value, or `undefined` on a cache miss.
   */
  peek(key: K): V | undefined;

  /**
   * Checks whether `key` exists in the cache **without** modifying eviction metadata.
   */
  has(key: K): boolean;

  /**
   * Creates a forward iterator over cached keys without mutating eviction metadata.
   */
  keys(): IForwardIterator<K>;

  /**
   * Creates a forward iterator over cached values without mutating eviction metadata.
   */
  values(): IForwardIterator<V>;

  /**
   * Creates an independent structural copy of this cache preserving its configuration
   * and entries without sharing internal pooled shells.
   */
  clone(): IReadonlyCache<K, V>;

  /**
   * Returns an isolated shallow copy of entries as an array of `[K, V]` tuples.
   */
  toArray(): [K, V][];

  /**
   * Materializes cached entries into a standard native JS `Map<K, V>`.
   */
  toMap(): Map<K, V>;

  toString(): string;
  toJSON(): [K, V][];
  valueOf(): [K, V][];
}

/**
 * Policy-agnostic mutable associative cache contract backed by O(1) key lookup
 * and zero-allocation internal node/slot pooling.
 */
export interface ICache<K, V>
  extends IReadonlyCache<K, V>, IExtendable<readonly [K, V]> {
  /**
   * Retrieves the value associated with `key` and updates eviction metadata
   * according to the cache policy if found.
   *
   * @returns The cached value, or `undefined` on a cache miss.
   */
  get(key: K): V | undefined;

  /**
   * Inserts or updates a `key`-`value` entry according to the cache policy,
   * evicting an entry if required by capacity constraints.
   *
   * @returns `this` for fluent chaining.
   */
  set(key: K, value: V): this;

  /**
   * Removes the entry for `key`, clearing its references for GC safety
   * and returning any released internal node shell to the pool.
   *
   * @returns `true` if the entry existed and was removed; `false` otherwise.
   */
  delete(key: K): boolean;

  /**
   * Removes all active entries, clearing key/value references for GC safety
   * while retaining pooled internal shells to prevent future allocations.
   */
  clear(): void;

  /**
   * Releases all pooled unused node shells so the garbage collector can reclaim
   * their memory. Does not affect active cached entries.
   */
  trim(): void;

  /**
   * Creates an independent structural copy of this cache preserving its configuration
   * and entries without sharing internal pooled shells.
   */
  clone(): ICache<K, V>;
}

/**
 * Fixed-capacity cache contract supporting capacity inspection and runtime resizing.
 */
export interface IBoundedCache<K, V> extends ICache<K, V> {
  /**
   * Maximum number of entries the cache can hold before evicting according to its policy.
   */
  readonly capacity: number;

  /**
   * Indicates whether `size === capacity`.
   */
  readonly isFull: boolean;

  /**
   * Adjusts the maximum `capacity` of the cache.
   * If `newCapacity < size`, excess entries are evicted according to the cache policy
   * and returned to the internal pool.
   *
   * @throws {RangeError} If `newCapacity` is not a positive safe Smi integer within `[1, MAX_CAPACITY]`.
   * @returns `this` for fluent chaining.
   */
  resize(newCapacity: number): this;

  /**
   * Returns the key of the entry that would be evicted next on a standard miss
   * **without** mutating the cache (`0 B/op`), or `undefined` if empty.
   *
   * Note for `TwoQCache`: unlike `backKey`, this reflects the actual eviction victim
   * (`A1in` tail when `inSize >= inCapacity` or `mainSize === 0`, otherwise `Am` LRU tail).
   */
  peekVictimKey(): K | undefined;

  /**
   * Removes and returns the key of the next eviction victim according to the cache policy
   * (`0 B/op`, recycling released node/bucket shells into the internal pool),
   * or `undefined` if empty.
   *
   * Note for `TwoQCache`: when evicting from `A1in` with `outCapacity > 0`,
   * the evicted key is moved into the non-resident ghost queue `A1out`.
   */
  popVictimKey(): K | undefined;

  /**
   * Inserts or updates `key` with `value` using the exact same eviction policy and
   * in-place node reuse as `set()`, returning the evicted resident key if an eviction
   * occurred, or `undefined` otherwise.
   *
   * Note for `TwoQCache`: accounts for ghost hits in `A1out` and always returns the
   * evicted resident key (never a discarded ghost key from `A1out`).
   */
  setEvict(key: K, value: V): K | undefined;

  /**
   * Creates an independent structural copy of this cache preserving `capacity`
   * and entries without sharing internal pooled shells.
   */
  clone(): IBoundedCache<K, V>;
}

/**
 * Ordered bounded cache contract supporting O(1) head/tail inspection,
 * bidirectional traversal (`front <-> back`), and lazy pipeline creation.
 */
export interface IBidirectionalCache<K, V> extends IBoundedCache<K, V> {
  /**
   * `front` `[key, value]` entry, or `undefined` if empty.
   * Does not alter eviction metadata.
   */
  readonly front: [K, V] | undefined;

  /**
   * `back` `[key, value]` entry, or `undefined` if empty.
   * Does not alter eviction metadata.
   */
  readonly back: [K, V] | undefined;

  /**
   * Key of the `front` entry without tuple allocation, or `undefined` if empty.
   */
  readonly frontKey: K | undefined;

  /**
   * Value of the `front` entry without tuple allocation, or `undefined` if empty.
   */
  readonly frontValue: V | undefined;

  /**
   * Key of the `back` entry without tuple allocation, or `undefined` if empty.
   */
  readonly backKey: K | undefined;

  /**
   * Value of the `back` entry without tuple allocation, or `undefined` if empty.
   */
  readonly backValue: V | undefined;

  /**
   * Creates a forward bidirectional iterator (`front` -> `back`) yielding `[K, V]` pairs.
   * Traversal does not mutate eviction metadata.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  bidirIter(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a reverse bidirectional iterator (`back` -> `front`) yielding `[K, V]` pairs.
   * Traversal does not mutate eviction metadata.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  reverseIter(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a forward bidirectional iterator (`front` -> `back`) over keys.
   * Traversal does not mutate eviction metadata.
   */
  keys(): IBidirectionalIterator<K>;

  /**
   * Creates a reverse bidirectional iterator (`back` -> `front`) over keys.
   * Traversal does not mutate eviction metadata.
   */
  reverseKeys(): IBidirectionalIterator<K>;

  /**
   * Creates a forward bidirectional iterator (`front` -> `back`) over values.
   * Traversal does not mutate eviction metadata.
   */
  values(): IBidirectionalIterator<V>;

  /**
   * Creates a reverse bidirectional iterator (`back` -> `front`) over values.
   * Traversal does not mutate eviction metadata.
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
   * and traversal order (`front` -> `back`), without sharing internal pooled shells.
   */
  clone(): IBidirectionalCache<K, V>;
}

/**
 * Recency-ordered bounded cache contract backed by a native V8 `Map` for O(1) lookup
 * and a monomorphic doubly-linked list for O(1) recency tracking and zero-allocation node reuse.
 *
 * List orientation follows standard recency cache semantics:
 * - `front` (`head`) holds the **most recently used (MRU)** entry.
 * - `back` (`tail`) holds the **least recently used (LRU)** entry.
 * - `get()` and `set()` promote accessed/inserted entries to the `front` (MRU) position.
 */
export interface IRecencyCache<K, V> extends IBidirectionalCache<K, V> {
  /**
   * Creates an independent structural copy of this cache preserving `capacity`
   * and recency order (`MRU -> LRU`), without sharing pooled node shells.
   */
  clone(): IRecencyCache<K, V>;
}

/**
 * Least Recently Used (LRU) cache contract.
 * When full, inserting a new key evicts the **least recently used** (`back`) entry.
 */
export interface ILRUCache<K, V> extends IRecencyCache<K, V> {
  clone(): ILRUCache<K, V>;
}

/**
 * Most Recently Used (MRU) cache contract.
 * When full, inserting a new key evicts the **most recently used** (`front`) entry.
 */
export interface IMRUCache<K, V> extends IRecencyCache<K, V> {
  clone(): IMRUCache<K, V>;
}