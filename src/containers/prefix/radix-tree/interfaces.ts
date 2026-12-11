// src/containers/prefix/radix-tree/interfaces.ts

import type { IPrefixMap } from '../interfaces';

/**
 * Configuration options for constructing an {@link IRadixTree}.
 */
export interface IRadixTreeOptions {
  /**
   * Initial capacity pre-allocated for the internal node arena (in radix tree nodes).
   * Must be an integer in `[0, 0x0fffffff]`. Defaults to `0` (lazy allocation on first insert).
   */
  readonly initialCapacity?: number;
}

/**
 * Array-backed compressed prefix tree (Radix Tree / PATRICIA) contract
 * extending {@link IPrefixMap}.
 *
 * Key, compression, and traversal semantics:
 * - Keys are indexed by raw UTF-16 code units (`charCodeAt`), matching native JS string
 *   ordering (`<`) and `String.prototype.startsWith` semantics.
 * - Non-branching character chains are path-compressed into multi-unit edge slices stored
 *   inside a flat UTF-16 character arena (`Uint16Array`), avoiding per-edge string objects
 *   and V8 `SlicedString` retention.
 * - Sibling edges at every node are maintained in strictly ascending first-code-unit order,
 *   yielding deterministic lexicographical traversal without extra sorting.
 * - Maintains PATRICIA minimality across mutations: `delete()` and `deletePrefix()` eagerly
 *   prune orphaned leaves and coalesce non-terminal non-root nodes that drop to a single child,
 *   returning freed slots to an intrusive `freeList` with reference clearing for GC safety.
 *
 * @template V Type of stored values.
 */
export interface IRadixTree<V> extends IPrefixMap<V> {
  /**
   * Number of live nodes currently allocated in the internal radix tree arena
   * (including the root anchor when non-empty; `0` when empty).
   */
  readonly nodeCount: number;

  /**
   * Creates an independent structural copy of this radix tree preserving all entries
   * without sharing internal node buffers, character pool memory, or `freeList` slots.
   */
  clone(): IRadixTree<V>;

  /**
   * Overwrites this radix tree's entries and internal topology with a compacted structural copy
   * of `other` without mutating `other` or sharing backing buffers.
   *
   * @returns `this` for fluent chaining.
   */
  copyFrom(other: this): this;
}