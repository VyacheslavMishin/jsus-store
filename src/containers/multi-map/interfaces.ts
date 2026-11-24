// src/containers/multi-map/interfaces.ts
import type {
  IBidirectionalIterator,
  IExtendable,
  IForwardIterator
} from '../../core';
import type { ILazyPipeline } from '../../pipeline';

/**
 * Insertion-ordered, hierarchically grouped one-to-many associative container (`K -> Set<V>`)
 * under `SameValueZero` equality for both keys and values.
 *
 * Keys are ordered by first insertion; values within each key are ordered by insertion.
 * Maintains the empty-bucket invariant: a key exists if and only if it holds at least one value.
 * Backed by native `Map` indices with lazy per-bucket hashing, intrusive doubly-linked lists,
 * and internal node/bucket pools for O(1) operations and zero-allocation traversal.
 */
export interface IMultiMap<K, V> extends Iterable<[K, V]>, IExtendable<readonly [K, V]> {
  /**
   * Total number of `(key, value)` pairs stored across all keys in O(1) time.
   */
  readonly size: number;

  /**
   * Number of distinct keys currently present in the multi-map in O(1) time.
   */
  readonly keyCount: number;

  /**
   * Indicates whether the multi-map contains zero pairs.
   */
  readonly isEmpty: boolean;

  /**
   * Checks whether `key` exists in the multi-map (has at least one associated value) in O(1) time.
   */
  hasKey(key: K): boolean;

  /**
   * Checks whether the specific `(key, value)` pair exists in the multi-map in O(1) time.
   */
  hasEntry(key: K, value: V): boolean;

  /**
   * Returns the number of values associated with `key` in O(1) time, or `0` if `key` is absent.
   */
  count(key: K): number;

  /**
   * Returns the first inserted value associated with `key` in O(1) time, or `undefined` if absent.
   */
  first(key: K): V | undefined;

  /**
   * Returns the last inserted value associated with `key` in O(1) time, or `undefined` if absent.
   */
  last(key: K): V | undefined;

  /**
   * Associates `value` with `key` in O(1) time.
   * Idempotent: if `(key, value)` already exists, performs a no-op and preserves ordering.
   * @returns `this` for fluent chaining.
   */
  set(key: K, value: V): this;

  /**
   * Associates `value` with `key` in O(1) time only if `(key, value)` is not already present.
   * @returns `true` if the pair was newly added; `false` if it already existed.
   */
  trySet(key: K, value: V): boolean;

  /**
   * Associates all unique values from `values` with `key` in insertion order.
   * Duplicate values or values already bound to `key` are ignored.
   * @returns `this` for fluent chaining.
   */
  setAll(key: K, values: Iterable<V>): this;

  /**
   * Atomically replaces all values associated with `key` with the unique elements of `values`.
   * - If `key` already exists and `values` is non-empty, preserves `key`'s position in key order.
   * - If `values` yields zero elements, removes `key` from the multi-map.
   * - Safe when `values` lazily reads from `this` (including `this.values(key)`).
   * - If `values` throws during iteration, leaves pre-call state completely intact.
   * @returns `this` for fluent chaining.
   */
  replace(key: K, values: Iterable<V>): this;

  /**
   * Removes the single `(key, value)` pair in O(1) time.
   * If `value` was the last element for `key`, removes `key` from the multi-map as well.
   * @returns `true` if the pair existed and was removed; `false` otherwise.
   */
  delete(key: K, value: V): boolean;

  /**
   * Removes `key` and all values associated with it.
   * @returns `true` if `key` existed and was removed; `false` otherwise.
   */
  deleteKey(key: K): boolean;

  /**
   * Removes `key` and all values associated with it.
   * @returns Number of removed `(key, value)` pairs (`0` if `key` was absent).
   */
  deleteAll(key: K): number;

  /**
   * Removes all keys and values and resets internal structures in O(N) time.
   */
  clear(): void;

  /**
   * Transactionally inserts all `[key, value]` pairs from `source` via `set`.
   * If `source` throws during iteration, all pairs newly added by this call are rolled back
   * to preserve pre-call state.
   * @returns `this` for fluent chaining.
   */
  extend(source: Iterable<readonly [K, V]>): this;

  /**
   * Creates a forward bidirectional iterator yielding `[K, V]` pairs grouped by key insertion order,
   * with values within each key in insertion order.
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  bidirIter(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a reverse bidirectional iterator yielding `[K, V]` pairs in reverse grouped order.
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  reverseIter(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a forward bidirectional iterator over distinct keys (`K`) in insertion order.
   */
  keys(): IBidirectionalIterator<K>;

  /**
   * Creates a reverse bidirectional iterator over distinct keys (`K`) in reverse insertion order.
   */
  reverseKeys(): IBidirectionalIterator<K>;

  /**
   * Creates a forward bidirectional iterator over values associated with `key` in insertion order.
   * Returns an empty bidirectional iterator if `key` is absent; `reset()` re-binds to the live bucket.
   */
  values(key: K): IBidirectionalIterator<V>;

  /**
   * Creates a reverse bidirectional iterator over values associated with `key` in reverse insertion order.
   * Returns an empty bidirectional iterator if `key` is absent; `reset()` re-binds to the live bucket.
   */
  reverseValues(key: K): IBidirectionalIterator<V>;

  /**
   * Creates a flat forward bidirectional iterator over all values across all keys
   * in grouped insertion order without allocating `[K, V]` entry tuples.
   */
  allValues(): IBidirectionalIterator<V>;

  /**
   * Creates a flat reverse bidirectional iterator over all values across all keys
   * in reverse grouped order without allocating `[K, V]` entry tuples.
   */
  reverseAllValues(): IBidirectionalIterator<V>;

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
   * Creates an isolated shallow copy of the multi-map preserving key and value ordering.
   */
  clone(): IMultiMap<K, V>;

  /**
   * Returns an isolated shallow copy of all `[K, V]` pairs in grouped insertion order.
   */
  toArray(): [K, V][];

  /**
   * Materializes entries into a standard native JS `Map<K, V[]>` grouping values per key.
   */
  toMap(): Map<K, V[]>;

  toString(): string;
  toJSON(): [K, V][];
  valueOf(): [K, V][];
}