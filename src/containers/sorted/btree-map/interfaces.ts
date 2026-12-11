// src/containers/sorted/btree-map/interfaces.ts

import type { ISortedMap } from '../interfaces';

/**
 * B-Tree associative map contract extending {@link ISortedMap}
 * with tree geometry inspection (`height`, `nodeCount`, `minDegree`)
 * and in-place structural copying.
 *
 * @template K Type of keys defining the sort order.
 * @template V Type of associated values.
 */
export interface IBTreeMap<K, V> extends ISortedMap<K, V> {
  /**
   * Current number of levels in the tree (`0` when empty, `>= 1` when non-empty).
   */
  readonly height: number;

  /**
   * Current number of allocated nodes in the tree (`0` when empty).
   */
  readonly nodeCount: number;

  /**
   * Minimum degree `t` of the B-Tree (`minKeys = t - 1`, `maxKeys = 2t - 1`, `maxChildren = 2t`).
   */
  readonly minDegree: number;

  /**
   * Creates an independent structural clone of this B-Tree map
   * preserving comparator, topology, and entries without sharing internal nodes or backing arrays.
   */
  clone(): IBTreeMap<K, V>;

  /**
   * Overwrites this tree's comparator, topology, and entries with an exact
   * structural copy of `other` in O(N) time without mutating `other`.
   *
   * @returns `this` for fluent chaining.
   */
  copyFrom(other: this): this;
}