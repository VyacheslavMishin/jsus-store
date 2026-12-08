// src/containers/prefix/trie/interfaces.ts

import type { IPrefixMap } from '../interfaces';

/**
 * Configuration options for constructing an {@link ITrie}.
 */
export interface ITrieOptions {
  /**
   * Initial capacity pre-allocated for the internal Structure-of-Arrays node arena (in trie nodes).
   * Must be an integer in `[0, 0x3fffffff]`. Defaults to `0` (lazy allocation on first insert).
   */
  readonly initialCapacity?: number;
}

/**
 * Array-backed Left-Child Right-Sibling (LCRS) prefix tree contract extending {@link IPrefixMap}.
 *
 * Key and traversal semantics:
 * - Keys are indexed by raw UTF-16 code units (`charCodeAt`), matching native JS string
 *   ordering (`<`) and `String.prototype.startsWith` semantics.
 * - Sibling edges at every node are maintained in strictly ascending UTF-16 code unit order,
 *   yielding deterministic lexicographical traversal without extra sorting.
 * - Deleting keys or prefixes eagerly prunes orphaned non-terminal nodes back into an
 *   intrusive index `freeList` with reference clearing for GC safety.
 *
 * @template V Type of stored values.
 */
export interface ITrie<V> extends IPrefixMap<V> {
  /**
   * Number of live nodes currently allocated in the internal trie arena
   * (including the root and shared internal prefix nodes, `0` when empty).
   */
  readonly nodeCount: number;

  /**
   * Creates an independent structural copy of this trie preserving all entries
   * without sharing internal SoA buffers or `freeList` slots.
   */
  clone(): ITrie<V>;

  /**
   * Overwrites this trie's entries and internal topology with a compacted structural copy
   * of `other` without mutating `other` or sharing backing buffers.
   *
   * @returns `this` for fluent chaining.
   */
  copyFrom(other: this): this;
}