import type {
  IBidirectionalIterator,
  IExtendable,
  IForwardIterator
} from '../../core';
import type { ILazyPipeline } from '../../pipeline';

/**
 * Insertion-ordered associative map backed by a native V8 `Map` for O(1) key lookup
 * and a monomorphic doubly-linked list (`ICollectionNode`) for O(1) bidirectional traversal,
 * boundary eviction, and node reordering.
 */
export interface IStdMap<K, V> extends Iterable<[K, V]>, IExtendable<readonly [K, V]> {
  /**
   * Number of key-value entries stored in the map.
   */
  readonly size: number;

  /**
   * Indicates whether the map contains zero entries.
   */
  readonly isEmpty: boolean;

  /**
   * First (oldest) `[key, value]` entry in the map, or `undefined` if empty.
   */
  readonly front: [K, V] | undefined;

  /**
   * Last (newest) `[key, value]` entry in the map, or `undefined` if empty.
   */
  readonly back: [K, V] | undefined;

  /**
   * Key of the first (`front`) entry without tuple allocation, or `undefined` if empty.
   */
  readonly frontKey: K | undefined;

  /**
   * Value of the first (`front`) entry without tuple allocation, or `undefined` if empty.
   */
  readonly frontValue: V | undefined;

  /**
   * Key of the last (`back`) entry without tuple allocation, or `undefined` if empty.
   */
  readonly backKey: K | undefined;

  /**
   * Value of the last (`back`) entry without tuple allocation, or `undefined` if empty.
   */
  readonly backValue: V | undefined;

  /**
   * Returns the value associated with `key` in O(1) time, or `undefined` if absent.
   */
  get(key: K): V | undefined;

  /**
   * Checks whether `key` exists in the map in O(1) time (distinguishes keys mapped to `undefined`).
   */
  has(key: K): boolean;

  /**
   * Inserts or updates a `key`-`value` entry in O(1) time.
   * Existing keys keep their current position in the linked list.
   * @returns `this` for fluent chaining.
   */
  set(key: K, value: V): this;

  /**
   * Removes the entry for `key` and unlinks its node in O(1) time.
   * @returns `true` if the entry existed and was removed; `false` otherwise.
   */
  delete(key: K): boolean;

  /**
   * Removes and returns the first (`front`) `[key, value]` entry in O(1) time, or `undefined` if empty.
   */
  popFront(): [K, V] | undefined;

  /**
   * Removes and returns the last (`back`) `[key, value]` entry in O(1) time, or `undefined` if empty.
   */
  popBack(): [K, V] | undefined;

  /**
   * Moves an existing entry to the `front` (head) of the list in O(1) time without mutating the hash table.
   * @returns `true` if `key` exists; `false` otherwise.
   */
  moveToFront(key: K): boolean;

  /**
   * Moves an existing entry to the `back` (tail) of the list in O(1) time without mutating the hash table.
   * @returns `true` if `key` exists; `false` otherwise.
   */
  moveToBack(key: K): boolean;

  /**
   * Removes all entries and breaks all node links for GC safety in O(N) time.
   */
  clear(): void;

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
   * Creates an independent structural copy of this map preserving entry order.
   */
  clone(): IStdMap<K, V>;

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
