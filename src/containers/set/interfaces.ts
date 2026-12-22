import type { IBidirectionalIterator, IExtendable, IForwardIterator } from '../../core';
import type { ILazyPipeline } from '../../pipeline';


/**
 * Insertion-ordered unique value collection backed by a native V8 `Map` for O(1) membership lookup
 * and a monomorphic doubly-linked list (`ICollectionNode`) for O(1) bidirectional traversal,
 * boundary eviction, and node reordering.
 */
export interface IStdSet<T> extends Iterable<T>, IExtendable<T> {
  /**
   * Number of unique values stored in the set.
   */
  readonly size: number;

  /**
   * Indicates whether the set contains zero elements.
   */
  readonly isEmpty: boolean;

  /**
   * First (oldest) element in the set, or `undefined` if empty.
   */
  readonly front: T | undefined;

  /**
   * Last (newest) element in the set, or `undefined` if empty.
   */
  readonly back: T | undefined;

  /**
   * Checks whether `value` exists in the set in O(1) time.
   */
  has(value: T): boolean;

  /**
   * Inserts `value` into the tail of the set if not already present in O(1) time.
   * Existing values retain their current position in the linked list.
   * @returns `this` for fluent chaining.
   */
  add(value: T): this;

  /**
   * Removes `value` and unlinks its node in O(1) time.
   * @returns `true` if `value` existed and was removed; `false` otherwise.
   */
  delete(value: T): boolean;

  /**
   * Removes and returns the first (`front`) element in O(1) time, or `undefined` if empty.
   */
  popFront(): T | undefined;

  /**
   * Removes and returns the last (`back`) element in O(1) time, or `undefined` if empty.
   */
  popBack(): T | undefined;

  /**
   * Moves an existing element to the `front` (head) of the list in O(1) time without mutating the hash table.
   * @returns `true` if `value` exists; `false` otherwise.
   */
  moveToFront(value: T): boolean;

  /**
   * Moves an existing element to the `back` (tail) of the list in O(1) time without mutating the hash table.
   * @returns `true` if `value` exists; `false` otherwise.
   */
  moveToBack(value: T): boolean;

  /**
   * Removes all elements and breaks all node links for GC safety in O(N) time.
   */
  clear(): void;

  /**
   * Creates a forward bidirectional iterator (`front` -> `back`) yielding set elements.
   */
  bidirIter(): IBidirectionalIterator<T>;

  /**
   * Creates a reverse bidirectional iterator (`back` -> `front`) yielding set elements.
   */
  reverseIter(): IBidirectionalIterator<T>;

  /**
   * Starts a lazy transformation pipeline preserving `IBidirectionalIterator` capabilities.
   */
  map<U>(callback: (value: T, index: number) => U): ILazyPipeline<U, IBidirectionalIterator<U>>;

  /**
   * Starts a lazy filtering pipeline, downgrading iterator capabilities to `IForwardIterator`.
   */
  filter<S extends T>(predicate: (value: T, index: number) => value is S): ILazyPipeline<S, IForwardIterator<S>>;
  filter(predicate: (value: T, index: number) => boolean): ILazyPipeline<T, IForwardIterator<T>>;

  /**
   * Starts a lazy slice pipeline over `[start, end)`, preserving `IBidirectionalIterator` capabilities.
   */
  slice(start?: number, end?: number): ILazyPipeline<T, IBidirectionalIterator<T>>;

  /**
   * Returns a new `StdSet` containing all elements present in either `this` or `other`.
   */
  union(other: Iterable<T>): IStdSet<T>;

  /**
   * Returns a new `StdSet` containing only elements present in both `this` and `other`.
   */
  intersection(other: Iterable<T>): IStdSet<T>;

  /**
   * Returns a new `StdSet` containing elements present in `this` that are not in `other`.
   */
  difference(other: Iterable<T>): IStdSet<T>;

  /**
   * Returns a new `StdSet` containing elements present in either `this` or `other`, but not both.
   */
  symmetricDifference(other: Iterable<T>): IStdSet<T>;

  /**
   * Returns `true` if every element of `this` is also contained in `other`.
   */
  isSubsetOf(other: Iterable<T>): boolean;

  /**
   * Returns `true` if every element of `other` is also contained in `this`.
   */
  isSupersetOf(other: Iterable<T>): boolean;

  /**
   * Returns `true` if `this` and `other` have no elements in common.
   */
  isDisjointFrom(other: Iterable<T>): boolean;

  /**
   * Creates an independent structural copy of this set preserving element order.
   */
  clone(): IStdSet<T>;

  /**
   * Returns an isolated shallow copy of elements in list order as a native array.
   */
  toArray(): T[];

  /**
   * Materializes elements into a standard native JS `Set<T>`.
   */
  toSet(): Set<T>;

  toString(): string;
  toJSON(): T[];
  valueOf(): T[];
}
