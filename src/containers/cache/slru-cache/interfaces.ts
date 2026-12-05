// src/containers/cache/slru-cache/interfaces.ts

import type { IBidirectionalIterator } from '../../../core';
import type { IBidirectionalCache } from '../interfaces';

/**
 * Optional configuration controlling segment quota ratio in an {@link ISLRUCache}.
 */
export interface ISLRUCacheOptions {
  /**
   * Maximum fraction of `capacity` allocated to the protected LRU segment.
   * Must be a finite number in `[0, 1]`. Defaults to `0.8`.
   */
  readonly protectedRatio?: number;
}

/**
 * O(1) Segmented LRU (SLRU) scan-resistant bounded cache contract backed by a native V8 `Map`
 * and two intrusive doubly-linked LRU lists (`protected` and `probationary`).
 *
 * Ordering and eviction semantics:
 * - `front` holds the **most recently used (MRU)** entry in `protected`
 *   (or `probationary` MRU if `protected` is empty).
 * - `back` holds the **least recently used (LRU)** entry in `probationary`
 *   (or `protected` LRU if `probationary` is empty), which is the next eviction victim when full.
 * - Newly inserted keys enter at the MRU head of `probationary`.
 * - Any `get()` hit or `set()` update on a `probationary` entry promotes it to the MRU head of `protected`.
 *   If `protected` is at `protectedCapacity`, its LRU tail is demoted to the MRU head of `probationary`.
 */
export interface ISLRUCache<K, V> extends IBidirectionalCache<K, V> {
  /**
   * Number of entries currently held in the `protected` LRU segment.
   */
  readonly protectedSize: number;

  /**
   * Number of entries currently held in the `probationary` LRU segment.
   */
  readonly probationarySize: number;

  /**
   * Maximum number of entries allowed in the `protected` segment.
   */
  readonly protectedCapacity: number;

  /**
   * Configured fraction of `capacity` allocated to `protected`.
   */
  readonly protectedRatio: number;

  /**
   * Checks in O(1) time whether `key` currently resides in the `protected` segment
   * **without** modifying LRU ordering or segment membership.
   */
  isProtected(key: K): boolean;

  /**
   * Creates a forward bidirectional iterator (`front` -> `back`, traversing `protected` then `probationary`)
   * yielding `[K, V]` pairs. Traversal does not mutate LRU ordering or segment membership.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  iterator(): IBidirectionalIterator<[K, V]>;

  /**
   * Removes all active entries from both segments in O(N) time, clearing key/value references
   * for GC safety while retaining pooled node shells in `freeList`.
   *
   * @returns `this` for fluent chaining.
   */
  clear(): this;

  /**
   * Releases all pooled unused node shells so the garbage collector can reclaim
   * their memory. Does not affect active cached entries.
   *
   * @returns `this` for fluent chaining.
   */
  trim(): this;

  /**
   * Creates an independent structural copy of this cache preserving `capacity`, `protectedRatio`,
   * and exact segment/recency order (`protected`, `probationary`) without sharing internal `freeList` pools.
   */
  clone(): ISLRUCache<K, V>;

  /**
   * Overwrites this cache's `capacity`, `protectedRatio`, entries, and exact segment/recency order
   * with an exact structural copy of `other` in O(N) time, reusing local `freeList` pools
   * without sharing node shells with `other`.
   *
   * @returns `this` for fluent chaining.
   */
  copyFrom(other: this): this;
}