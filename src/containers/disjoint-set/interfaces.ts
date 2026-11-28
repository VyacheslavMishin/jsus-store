// src/containers/disjoint-set/interfaces.ts
import type { IBidirectionalIterator, IExtendable } from '../../core';

/**
 * Read-only view of a dense disjoint-set (Union-Find) forest over non-negative 30-bit SMI indices `[0, size)`.
 * Uses a single `Int32Array` buffer where non-negative entries store parent indices and negative entries
 * identify component roots storing `-componentSize`.
 */
export interface IReadonlyDisjointSet extends Iterable<number> {
  /**
   * Total number of elements in the universe (`0 .. size - 1`).
   */
  readonly size: number;

  /**
   * Current number of disjoint sets (connected components).
   */
  readonly components: number;

  /**
   * Currently allocated buffer capacity in elements.
   */
  readonly capacity: number;

  /**
   * Returns `true` if the universe contains no elements (`size === 0`) in O(1) time.
   */
  readonly isEmpty: boolean;

  // --- Checked queries ---

  /**
   * Returns the canonical root representative of `element`'s component.
   * Performs iterative path halving (logically const, preserves equivalence classes).
   * Throws `RangeError` if `element` is not an integer in `[0, size)`.
   */
  find(element: number): number;

  /**
   * Returns `true` if `a` and `b` belong to the same component.
   * Throws `RangeError` if either `a` or `b` is not an integer in `[0, size)`.
   */
  connected(a: number, b: number): boolean;

  /**
   * Returns `true` if `element` is currently the canonical root of its component in O(1) time.
   * Throws `RangeError` if `element` is not an integer in `[0, size)`.
   */
  isRoot(element: number): boolean;

  /**
   * Returns the number of elements in `element`'s component.
   * Throws `RangeError` if `element` is not an integer in `[0, size)`.
   */
  setSize(element: number): number;

  // --- Unchecked hot-path queries ---

  /**
   * Unchecked root lookup with iterative path halving and no bounds validation.
   * Caller must ensure `element` is an integer in `[0, size)`.
   */
  unsafeFind(element: number): number;

  /**
   * Unchecked connectivity check without bounds validation.
   * Caller must ensure `a` and `b` are integers in `[0, size)`.
   */
  unsafeConnected(a: number, b: number): boolean;

  /**
   * Unchecked root predicate without bounds validation in O(1) time.
   * Caller must ensure `element` is an integer in `[0, size)`.
   */
  unsafeIsRoot(element: number): boolean;

  /**
   * Unchecked component cardinality lookup without bounds validation.
   * Caller must ensure `element` is an integer in `[0, size)`.
   */
  unsafeSetSize(element: number): number;

  // --- Equivalence and cloning ---

  /**
   * Returns `true` if `this` and `other` have the same `size`, the same `components` count,
   * and induce identical equivalence classes (independent of root representative choice).
   */
  equals(other: IReadonlyDisjointSet): boolean;

  /**
   * Creates an independent deep copy of this disjoint-set structure.
   */
  clone(): IDisjointSet;

  // --- Materialization ---

  /**
   * Returns a sorted array containing the canonical root indices of all disjoint components.
   */
  toArray(): number[];

  /**
   * Materializes all disjoint components into an array of sorted element-index arrays.
   */
  toGroups(): number[][];

  /**
   * Materializes all element indices belonging to `element`'s component into a sorted array.
   * Throws `RangeError` if `element` is not an integer in `[0, size)`.
   */
  toComponent(element: number): number[];

  /**
   * Returns a sliced `Int32Array` copy of the active parent/size encoding over `[0, size)`.
   */
  toInt32Array(): Int32Array;

  // --- Zero-allocation reusable iterators ---

  /**
   * Returns a zero-allocation forward bidirectional iterator over canonical component root indices (ascending).
   */
  roots(): IBidirectionalIterator<number>;

  /**
   * Returns a zero-allocation reverse bidirectional iterator over canonical component root indices (descending).
   */
  reverseRoots(): IBidirectionalIterator<number>;

  /**
   * Returns a zero-allocation forward bidirectional iterator over all element indices in `element`'s component (ascending).
   * Throws `RangeError` if `element` is not an integer in `[0, size)`.
   */
  members(element: number): IBidirectionalIterator<number>;

  /**
   * Returns a zero-allocation reverse bidirectional iterator over all element indices in `element`'s component (descending).
   * Throws `RangeError` if `element` is not an integer in `[0, size)`.
   */
  reverseMembers(element: number): IBidirectionalIterator<number>;
}

/**
 * Mutable dense disjoint-set (Union-Find) contract with union-by-size and iterative path halving.
 */
export interface IDisjointSet
  extends IReadonlyDisjointSet, IExtendable<readonly [number, number]> {
  // --- Reactive mutations (return boolean) ---

  /**
   * Merges the components containing `a` and `b` using union-by-size.
   * Returns `true` if `a` and `b` belonged to different components and were merged, or `false` if already connected.
   * Throws `RangeError` if either `a` or `b` is not an integer in `[0, size)`.
   */
  union(a: number, b: number): boolean;

  /**
   * Atomically merges all elements yielded by `elements` into a single component.
   * Returns `true` if at least one merge occurred.
   * If any yielded element is invalid, rolls back partial changes before throwing `RangeError`.
   */
  unionAll(elements: Iterable<number>): boolean;

  /**
   * Resets all existing elements `[0, size)` back into isolated singleton components
   * while retaining `size` and the backing buffer (`components = size`).
   * Returns `true` if any merged components existed before the reset (`components < size`).
   */
  reset(): boolean;

  /**
   * Removes all elements from the universe (`size = 0`, `components = 0`)
   * while retaining the allocated backing buffer for zero-allocation reuse.
   * Returns `true` if `size > 0` before clearing.
   */
  clear(): boolean;

  // --- Chainable wrappers over reactive mutations ---

  /**
   * Chainable wrapper for `union(a, b)`.
   */
  unionChain(a: number, b: number): this;

  /**
   * Chainable wrapper for `unionAll(elements)`.
   */
  unionAllChain(elements: Iterable<number>): this;

  /**
   * Chainable wrapper for `reset()`.
   */
  resetChain(): this;

  /**
   * Chainable wrapper for `clear()`.
   */
  clearChain(): this;

  // --- Unchecked hot-path mutations ---

  /**
   * Unchecked merge of `a` and `b` without bounds validation.
   * Returns `true` if `a` and `b` were in different components and were merged.
   * Caller must ensure `a` and `b` are integers in `[0, size)`.
   */
  unsafeUnion(a: number, b: number): boolean;

  // --- Element growth and bulk mutations ---

  /**
   * Appends a single isolated singleton element at index `size` and returns its index.
   * Grows the backing buffer geometrically when `size === capacity`.
   * Throws `RangeError` if `size` would exceed `MAX_SIZE` (`0x3fffffff`).
   */
  makeSet(): number;

  /**
   * Appends `count` isolated singleton elements `[size, size + count)`.
   * Throws `RangeError` if `count` is negative, non-integer, or `size + count` exceeds `MAX_SIZE`.
   */
  grow(count: number): this;

  /**
   * Overwrites `this` with an exact copy of `other`, reusing existing capacity whenever sufficient.
   */
  copyFrom(other: IReadonlyDisjointSet): this;

  /**
   * Atomically merges all `[a, b]` pairs yielded by `source`.
   * If any yielded index is invalid or iteration fails, rolls back partial changes before rethrowing.
   */
  extend(source: Iterable<readonly [number, number]>): this;

  // --- Chainable memory management ---

  /**
   * Ensures the backing buffer can store at least `capacity` elements without reallocation.
   * Throws `RangeError` if `capacity` is negative, non-integer, or exceeds `MAX_SIZE`.
   */
  ensureCapacity(capacity: number): this;

  /**
   * Shrinks the backing `Int32Array` to match `size` elements.
   */
  shrinkToFit(): this;
}