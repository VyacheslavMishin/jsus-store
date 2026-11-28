import type {
  IBidirectionalIterator,
  IExtendable,
  IForwardIterator
} from '../../core';
import type { ILazyPipeline } from '../../pipeline';

/**
 * Insertion-ordered bidirectional associative map maintaining a strict 1:1 bijection
 * between unique keys (`K`) and unique values (`V`) under `SameValueZero` equality.
 * Backed by dual native V8 `Map` indices and a shared monomorphic doubly-linked list
 * for O(1) lookup in both directions, O(1) bidirectional traversal, and O(1) node reordering.
 */
export interface IBiMap<K, V> extends Iterable<[K, V]>, IExtendable<readonly [K, V]> {
  /**
   * Number of key-value pairs stored in the bijection.
   */
  readonly size: number;

  /**
   * Indicates whether the bi-map contains zero pairs.
   */
  readonly isEmpty: boolean;

  /**
   * First (oldest) `[key, value]` pair in insertion order, or `undefined` if empty.
   */
  readonly front: [K, V] | undefined;

  /**
   * Last (newest) `[key, value]` pair in insertion order, or `undefined` if empty.
   */
  readonly back: [K, V] | undefined;

  /**
   * Key of the first (`front`) pair without tuple allocation, or `undefined` if empty.
   */
  readonly frontKey: K | undefined;

  /**
   * Value of the first (`front`) pair without tuple allocation, or `undefined` if empty.
   */
  readonly frontValue: V | undefined;

  /**
   * Key of the last (`back`) pair without tuple allocation, or `undefined` if empty.
   */
  readonly backKey: K | undefined;

  /**
   * Value of the last (`back`) pair without tuple allocation, or `undefined` if empty.
   */
  readonly backValue: V | undefined;

  /**
   * Live, lazily-cached inverse view (`IBiMap<V, K>`) backed by the same underlying indices
   * and linked list with keys and values swapped. Mutations through either view immediately
   * reflect on the other, and `biMap.inverse.inverse === biMap`.
   */
  readonly inverse: IBiMap<V, K>;

  /**
   * Returns the value associated with `key` in O(1) time, or `undefined` if absent.
   */
  get(key: K): V | undefined;

  /**
   * Checks whether `key` exists in the bi-map in O(1) time (distinguishes keys mapped to `undefined`).
   */
  has(key: K): boolean;

  /**
   * Returns the key associated with `value` in O(1) time, or `undefined` if absent.
   */
  getKey(value: V): K | undefined;

  /**
   * Checks whether `value` exists in the bi-map in O(1) time (distinguishes keys mapped to `undefined`).
   */
  hasValue(value: V): boolean;

  /**
   * Inserts or updates a `key`-`value` pair in O(1) time while preserving the 1:1 bijection invariant.
   * - If `(key, value)` are already paired together, performs a no-op.
   * - If `key` already exists, keeps its current position in the linked list and updates its value.
   * - If `value` is already bound to a different key, that conflicting pair is evicted.
   * - If `key` is new, appends the pair to the tail (`back`) of the list.
   * @returns `this` for fluent chaining.
   */
  set(key: K, value: V): this;

  /**
   * Inserts a new `key`-`value` pair at the tail (`back`) of the list in O(1) time
   * only if neither `key` nor `value` currently exists in the bi-map.
   * Does not mutate existing entries on collision.
   * @returns `true` if the pair was inserted; `false` if `key` or `value` already exists.
   */
  trySet(key: K, value: V): boolean;

  /**
   * Removes the pair associated with `key` from both indices and unlinks its node in O(1) time.
   * @returns `true` if `key` existed and was removed; `false` otherwise.
   */
  delete(key: K): boolean;

  /**
   * Removes the pair associated with `value` from both indices and unlinks its node in O(1) time.
   * @returns `true` if `value` existed and was removed; `false` otherwise.
   */
  deleteByValue(value: V): boolean;

  /**
   * Removes and returns the first (`front`) `[key, value]` pair in O(1) time, or `undefined` if empty.
   */
  popFront(): [K, V] | undefined;

  /**
   * Removes and returns the last (`back`) `[key, value]` pair in O(1) time, or `undefined` if empty.
   */
  popBack(): [K, V] | undefined;

  /**
   * Moves an existing pair identified by `key` to the `front` (head) of the list in O(1) time
   * without mutating the hash indices.
   * @returns `true` if `key` exists; `false` otherwise.
   */
  moveToFront(key: K): boolean;

  /**
   * Moves an existing pair identified by `key` to the `back` (tail) of the list in O(1) time
   * without mutating the hash indices.
   * @returns `true` if `key` exists; `false` otherwise.
   */
  moveToBack(key: K): boolean;

  /**
   * Removes all pairs from both indices and breaks all node links for GC safety in O(N) time.
   */
  clear(): void;

  /**
   * Transactionally inserts or updates all pairs from `source` via `set`.
   * If `source` throws during iteration, all mutations (including evicted conflicting pairs
   * and their list positions) are rolled back to preserve pre-call state.
   * @returns `this` for fluent chaining.
   */
  extend(source: Iterable<readonly [K, V]>): this;

  /**
   * Creates a forward bidirectional iterator (`front` -> `back`) yielding `[K, V]` pairs.
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  bidirIter(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a reverse bidirectional iterator (`back` -> `front`) yielding `[K, V]` pairs.
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  reverseIter(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a forward bidirectional iterator (`front` -> `back`) over keys.
   */
  keys(): IBidirectionalIterator<K>;

  /**
   * Creates a reverse bidirectional iterator (`back` -> `front`) over keys.
   */
  reverseKeys(): IBidirectionalIterator<K>;

  /**
   * Creates a forward bidirectional iterator (`front` -> `back`) over values.
   */
  values(): IBidirectionalIterator<V>;

  /**
   * Creates a reverse bidirectional iterator (`back` -> `front`) over values.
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
   * Creates an independent structural copy of this bi-map preserving entry order,
   * without sharing internal node pools or the cached `inverse` view.
   */
  clone(): IBiMap<K, V>;

  /**
   * Returns an isolated shallow copy of entries in list order as an array of `[K, V]` tuples.
   */
  toArray(): [K, V][];

  /**
   * Materializes entries into a standard native JS `Map<K, V>`.
   */
  toMap(): Map<K, V>;

  toString(): string;
  toJSON(): [K, V][];
  valueOf(): [K, V][];
}