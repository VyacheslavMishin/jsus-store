// src/containers/sorted/interfaces.ts

import type {
  Comparator,
  IBidirectionalIterator,
  IExtendable,
  IForwardIterator
} from '../../core';
import type { ILazyPipeline } from '../../pipeline';

/**
 * Configuration options for bounded range iterators on sorted containers.
 *
 * @template K Type of keys defining the sort order.
 */
export interface ISortedRangeOptions<K> {
  /**
   * Lower bound key. When omitted, iteration starts from the minimum element.
   */
  readonly from?: K;

  /**
   * Upper bound key. When omitted, iteration continues through the maximum element.
   */
  readonly to?: K;

  /**
   * Whether `from` itself is included in the range.
   * @defaultValue `true`
   */
  readonly fromInclusive?: boolean;

  /**
   * Whether `to` itself is included in the range.
   * @defaultValue `true`
   */
  readonly toInclusive?: boolean;

  /**
   * When `true`, traverses the selected range in descending order (`to` -> `from`).
   * @defaultValue `false`
   */
  readonly reverse?: boolean;
}

/**
 * Read-only ordered set contract supporting O(log N) membership checks,
 * boundary/neighbor queries (`first`, `last`, `floor`, `ceiling`, `lower`, `higher`),
 * bounded bidirectional range traversal, and lazy pipeline creation.
 *
 * @template K Type of stored keys.
 */
export interface IReadonlySortedSet<K> extends Iterable<K> {
  /** Number of elements currently stored in the set. */
  readonly size: number;

  /** `true` if the set contains zero elements. */
  readonly isEmpty: boolean;

  /** Three-way comparator defining the total ordering of elements. */
  readonly comparator: Comparator<K>;

  /** Checks whether an element equivalent to `key` exists in the set. */
  has(key: K): boolean;

  /** Returns the smallest element in the set, or `undefined` if empty. */
  first(): K | undefined;

  /** Returns the largest element in the set, or `undefined` if empty. */
  last(): K | undefined;

  /**
   * Returns the greatest element less than or equal to `key`,
   * or `undefined` if no such element exists.
   */
  floor(key: K): K | undefined;

  /**
   * Returns the least element greater than or equal to `key`,
   * or `undefined` if no such element exists.
   */
  ceiling(key: K): K | undefined;

  /**
   * Returns the greatest element strictly less than `key`,
   * or `undefined` if no such element exists.
   */
  lower(key: K): K | undefined;

  /**
   * Returns the least element strictly greater than `key`,
   * or `undefined` if no such element exists.
   */
  higher(key: K): K | undefined;

  /**
   * Creates a reusable zero-allocation forward bidirectional iterator
   * yielding elements in ascending order (`0 B/op`).
   */
  iterator(): IBidirectionalIterator<K>;

  /**
   * Creates a reusable zero-allocation forward bidirectional iterator
   * yielding elements in ascending order (`0 B/op`).
   */
  bidirIter(): IBidirectionalIterator<K>;

  /**
   * Creates a reusable zero-allocation reverse bidirectional iterator
   * yielding elements in descending order (`0 B/op`).
   */
  reverseIter(): IBidirectionalIterator<K>;

  /**
   * Creates a reusable forward bidirectional iterator over elements in ascending order.
   */
  keys(): IBidirectionalIterator<K>;

  /**
   * Creates a reusable reverse bidirectional iterator over elements in descending order.
   */
  reverseKeys(): IBidirectionalIterator<K>;

  /**
   * Creates a reusable forward bidirectional iterator over elements in ascending order.
   */
  values(): IBidirectionalIterator<K>;

  /**
   * Creates a reusable reverse bidirectional iterator over elements in descending order.
   */
  reverseValues(): IBidirectionalIterator<K>;

  /**
   * Creates a reusable zero-allocation bidirectional iterator over the specified range.
   */
  range(options?: ISortedRangeOptions<K>): IBidirectionalIterator<K>;

  /** Returns a standard iterator over elements in ascending order. */
  [Symbol.iterator](): Iterator<K>;

  /**
   * Starts a lazy transformation pipeline preserving `IBidirectionalIterator` capabilities.
   */
  map<U>(
    callback: (value: K, index: number) => U
  ): ILazyPipeline<U, IBidirectionalIterator<U>>;

  /**
   * Starts a lazy filtering pipeline, downgrading iterator capabilities to `IForwardIterator`.
   */
  filter<S extends K>(
    predicate: (value: K, index: number) => value is S
  ): ILazyPipeline<S, IForwardIterator<S>>;
  filter(
    predicate: (value: K, index: number) => boolean
  ): ILazyPipeline<K, IForwardIterator<K>>;

  /**
   * Starts a lazy slice pipeline over `[start, end)`, preserving `IBidirectionalIterator` capabilities.
   */
  slice(
    start?: number,
    end?: number
  ): ILazyPipeline<K, IBidirectionalIterator<K>>;

  /**
   * Creates an independent structural copy of this set preserving comparator and elements
   * without sharing internal buffers or node pools.
   */
  clone(): IReadonlySortedSet<K>;

  /** Returns a shallow array copy of all elements in ascending order. */
  toArray(): K[];

  /** Materializes all elements into a standard native JS `Set<K>` in ascending order. */
  toSet(): Set<K>;

  toString(): string;
  toJSON(): K[];
  valueOf(): K[];
}

/**
 * Mutable ordered set contract extending {@link IReadonlySortedSet}.
 *
 * @template K Type of stored keys.
 */
export interface ISortedSet<K>
  extends IReadonlySortedSet<K>, IExtendable<K> {
  /**
   * Inserts `key` if no equivalent element is already present.
   *
   * @returns `this` for fluent chaining.
   */
  add(key: K): this;

  /**
   * Removes the element equivalent to `key` if present.
   *
   * @returns `true` if an element existed and was removed; `false` otherwise.
   */
  delete(key: K): boolean;

  /**
   * Removes and returns the smallest element in the set,
   * or `undefined` if empty.
   */
  pollFirst(): K | undefined;

  /**
   * Removes and returns the largest element in the set,
   * or `undefined` if empty.
   */
  pollLast(): K | undefined;

  /**
   * Inserts all elements from `source` sequentially via `add()`.
   *
   * @returns `this` for fluent chaining.
   */
  extend(source: Iterable<K>): this;

  /**
   * Removes all elements and clears references for GC while retaining capacity.
   *
   * @returns `this` for fluent chaining.
   */
  clear(): this;

  /**
   * Compacts and shrinks internal backing buffers to match live elements.
   *
   * @returns `this` for fluent chaining.
   */
  trim(): this;

  /**
   * Creates an independent structural copy of this set preserving comparator and elements
   * without sharing internal buffers or node pools.
   */
  clone(): ISortedSet<K>;
}

/**
 * Read-only ordered associative map contract (`K -> V`) supporting O(log N) lookup,
 * boundary/neighbor queries (`first*`, `last*`, `floor*`, `ceiling*`, `lower*`, `higher*`),
 * bounded bidirectional range traversal, and lazy pipeline creation.
 *
 * @template K Type of keys defining the sort order.
 * @template V Type of associated values.
 */
export interface IReadonlySortedMap<K, V> extends Iterable<[K, V]> {
  /** Number of key-value entries currently stored in the map. */
  readonly size: number;

  /** `true` if the map contains zero entries. */
  readonly isEmpty: boolean;

  /** Three-way comparator defining the total ordering of keys. */
  readonly comparator: Comparator<K>;

  /** Checks whether a key equivalent to `key` exists in the map. */
  has(key: K): boolean;

  /** Retrieves the value associated with `key`, or `undefined` if absent. */
  get(key: K): V | undefined;

  /** Returns the smallest key in the map, or `undefined` if empty. */
  firstKey(): K | undefined;

  /** Returns the largest key in the map, or `undefined` if empty. */
  lastKey(): K | undefined;

  /**
   * Returns a fresh `[key, value]` tuple for the smallest key,
   * or `undefined` if empty.
   */
  firstEntry(): [K, V] | undefined;

  /**
   * Returns a fresh `[key, value]` tuple for the largest key,
   * or `undefined` if empty.
   */
  lastEntry(): [K, V] | undefined;

  /**
   * Returns the greatest key less than or equal to `key`,
   * or `undefined` if no such key exists.
   */
  floorKey(key: K): K | undefined;

  /**
   * Returns a fresh `[key, value]` tuple for the greatest key less than or equal to `key`,
   * or `undefined` if no such key exists.
   */
  floorEntry(key: K): [K, V] | undefined;

  /**
   * Returns the least key greater than or equal to `key`,
   * or `undefined` if no such key exists.
   */
  ceilingKey(key: K): K | undefined;

  /**
   * Returns a fresh `[key, value]` tuple for the least key greater than or equal to `key`,
   * or `undefined` if no such key exists.
   */
  ceilingEntry(key: K): [K, V] | undefined;

  /**
   * Returns the greatest key strictly less than `key`,
   * or `undefined` if no such key exists.
   */
  lowerKey(key: K): K | undefined;

  /**
   * Returns a fresh `[key, value]` tuple for the greatest key strictly less than `key`,
   * or `undefined` if no such key exists.
   */
  lowerEntry(key: K): [K, V] | undefined;

  /**
   * Returns the least key strictly greater than `key`,
   * or `undefined` if no such key exists.
   */
  higherKey(key: K): K | undefined;

  /**
   * Returns a fresh `[key, value]` tuple for the least key strictly greater than `key`,
   * or `undefined` if no such key exists.
   */
  higherEntry(key: K): [K, V] | undefined;

  /**
   * Creates a reusable forward bidirectional iterator yielding `[key, value]` pairs
   * in ascending key order.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  iterator(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a reusable forward bidirectional iterator yielding `[key, value]` pairs
   * in ascending key order.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  bidirIter(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a reusable reverse bidirectional iterator yielding `[key, value]` pairs
   * in descending key order.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  reverseIter(): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a reusable forward bidirectional iterator over keys in ascending order (`0 B/op`).
   */
  keys(): IBidirectionalIterator<K>;

  /**
   * Creates a reusable reverse bidirectional iterator over keys in descending order (`0 B/op`).
   */
  reverseKeys(): IBidirectionalIterator<K>;

  /**
   * Creates a reusable forward bidirectional iterator over values in ascending key order (`0 B/op`).
   */
  values(): IBidirectionalIterator<V>;

  /**
   * Creates a reusable reverse bidirectional iterator over values in descending key order (`0 B/op`).
   */
  reverseValues(): IBidirectionalIterator<V>;

  /**
   * Creates a reusable bidirectional iterator yielding `[key, value]` pairs within the configured key range.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  entriesRange(
    options?: ISortedRangeOptions<K>
  ): IBidirectionalIterator<[K, V]>;

  /**
   * Creates a reusable bidirectional iterator over keys within the configured key range (`0 B/op`).
   */
  keysRange(options?: ISortedRangeOptions<K>): IBidirectionalIterator<K>;

  /**
   * Creates a reusable bidirectional iterator over values within the configured key range (`0 B/op`).
   */
  valuesRange(options?: ISortedRangeOptions<K>): IBidirectionalIterator<V>;

  /** Returns a standard iterator yielding `[key, value]` pairs in ascending key order. */
  [Symbol.iterator](): Iterator<[K, V]>;

  /**
   * Starts a lazy transformation pipeline preserving `IBidirectionalIterator` capabilities.
   */
  map<U>(
    callback: (entry: [K, V], index: number) => U
  ): ILazyPipeline<U, IBidirectionalIterator<U>>;

  /**
   * Starts a lazy filtering pipeline, downgrading iterator capabilities to `IForwardIterator`.
   */
  filter<S extends [K, V]>(
    predicate: (entry: [K, V], index: number) => entry is S
  ): ILazyPipeline<S, IForwardIterator<S>>;
  filter(
    predicate: (entry: [K, V], index: number) => boolean
  ): ILazyPipeline<[K, V], IForwardIterator<[K, V]>>;

  /**
   * Starts a lazy slice pipeline over `[start, end)`, preserving `IBidirectionalIterator` capabilities.
   */
  slice(
    start?: number,
    end?: number
  ): ILazyPipeline<[K, V], IBidirectionalIterator<[K, V]>>;

  /**
   * Creates an independent structural copy of this map preserving comparator and entries
   * without sharing internal buffers or node pools.
   */
  clone(): IReadonlySortedMap<K, V>;

  /** Returns a shallow array copy of all `[key, value]` pairs in ascending key order. */
  toArray(): [K, V][];

  /** Materializes all entries into a standard native JS `Map<K, V>` in ascending key order. */
  toMap(): Map<K, V>;

  toString(): string;
  toJSON(): [K, V][];
  valueOf(): [K, V][];
}

/**
 * Mutable ordered associative map contract extending {@link IReadonlySortedMap}.
 *
 * @template K Type of keys defining the sort order.
 * @template V Type of associated values.
 */
export interface ISortedMap<K, V>
  extends IReadonlySortedMap<K, V>, IExtendable<readonly [K, V]> {
  /**
   * Inserts `key` with `value`, or updates only the value if an equivalent key already exists.
   *
   * @returns `this` for fluent chaining.
   */
  set(key: K, value: V): this;

  /**
   * Removes the entry whose key is equivalent to `key` if present.
   *
   * @returns `true` if an entry existed and was removed; `false` otherwise.
   */
  delete(key: K): boolean;

  /**
   * Removes and returns a fresh `[key, value]` tuple for the smallest key,
   * or `undefined` if empty.
   */
  pollFirst(): [K, V] | undefined;

  /**
   * Removes and returns a fresh `[key, value]` tuple for the largest key,
   * or `undefined` if empty.
   */
  pollLast(): [K, V] | undefined;

  /**
   * Inserts all `[key, value]` pairs from `source` sequentially via `set()`.
   *
   * @returns `this` for fluent chaining.
   */
  extend(source: Iterable<readonly [K, V]>): this;

  /**
   * Removes all entries and clears references for GC while retaining capacity.
   *
   * @returns `this` for fluent chaining.
   */
  clear(): this;

  /**
   * Compacts and shrinks internal backing buffers to match live entries.
   *
   * @returns `this` for fluent chaining.
   */
  trim(): this;

  /**
   * Creates an independent structural copy of this map preserving comparator and entries
   * without sharing internal buffers or node pools.
   */
  clone(): ISortedMap<K, V>;
}