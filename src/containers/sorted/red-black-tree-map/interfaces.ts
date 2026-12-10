// src/containers/sorted/red-black-tree-map/interfaces.ts

import type { ISortedMap } from '../interfaces';

/**
 * Red-Black Tree associative map contract extending {@link ISortedMap}
 * with flat arena capacity inspection, pre-allocation, and in-place structural copying.
 *
 * @template K Type of keys defining the sort order.
 * @template V Type of associated values.
 */
export interface IRedBlackTreeMap<K, V> extends ISortedMap<K, V> {
  /**
   * Current allocated node slot capacity of the internal backing arena.
   */
  readonly capacity: number;

  /**
   * Ensures the backing arena can hold at least `minCapacity` nodes
   * without reallocating during subsequent insertions.
   *
   * @throws {RangeError} If `minCapacity` is not an integer in `[0, MAX_CAPACITY]`.
   * @returns `this` for fluent chaining.
   */
  ensureCapacity(minCapacity: number): this;

  /**
   * Creates an independent structural clone of this Red-Black Tree map
   * preserving comparator, topology, and entries without sharing backing buffers.
   */
  clone(): IRedBlackTreeMap<K, V>;

  /**
   * Overwrites this tree's comparator, topology, and entries with an exact
   * structural copy of `other` in O(N) time without mutating `other`.
   *
   * @returns `this` for fluent chaining.
   */
  copyFrom(other: this): this;
}