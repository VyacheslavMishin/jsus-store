import type { IBidirectionalIterator } from '../../../core';
import type { IBidirectionalCache } from '../interfaces';

/**
 * O(1) Least Frequently Used (LFU) bounded cache contract backed by a native V8 `Map`
 * and a two-level intrusive doubly-linked list (frequency buckets and intra-bucket recency nodes).
 *
 * Ordering and eviction semantics:
 * - `front` holds the **most recently used (MRU)** entry in the highest-frequency (`maxFrequency`) bucket.
 * - `back` holds the **least recently used (LRU)** entry in the lowest-frequency (`minFrequency`) bucket,
 *   which is the next eviction victim when full.
 * - `get()` hits and `set()` updates on existing keys increment the entry's frequency by `1`
 *   and move it to the MRU head of the incremented frequency bucket.
 * - Inserting a new key via `set()` assigns frequency `1` (at the MRU head of the `1` bucket),
 *   evicting `back` in-place when full.
 */
export interface ILFUCache<K, V> extends IBidirectionalCache<K, V> {
  /**
   * Lowest access frequency among active entries (`back` bucket), or `0` if empty.
   */
  readonly minFrequency: number;

  /**
   * Highest access frequency among active entries (`front` bucket), or `0` if empty.
   */
  readonly maxFrequency: number;

  /**
   * Returns the current access frequency of `key` in O(1) time **without**
   * modifying frequency or recency metadata, or `0` if `key` is absent.
   */
  peekFrequency(key: K): number;

  /**
   * Creates a forward bidirectional iterator (`front` -> `back`) yielding `[K, V]` pairs.
   * Traversal does not mutate frequency or recency metadata.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  iterator(): IBidirectionalIterator<[K, V]>;

  /**
   * Removes all active entries in O(N) time, clearing key/value references for GC safety
   * while retaining empty node and bucket shells in internal `freeList` pools.
   *
   * @returns `this` for fluent chaining.
   */
  clear(): this;

  /**
   * Releases all pooled unused node and bucket shells so the garbage collector can reclaim
   * their memory. Does not affect active cached entries.
   *
   * @returns `this` for fluent chaining.
   */
  trim(): this;

  /**
   * Creates an independent structural copy of this cache preserving `capacity`,
   * frequencies, and intra-bucket recency order without sharing internal `freeList` pools.
   */
  clone(): ILFUCache<K, V>;

  /**
   * Overwrites this cache's capacity, entries, frequencies, and intra-bucket recency order
   * with an exact structural copy of `other` in O(N) time, reusing local `freeList` pools
   * without sharing shells with `other`.
   *
   * @returns `this` for fluent chaining.
   */
  copyFrom(other: this): this;
}