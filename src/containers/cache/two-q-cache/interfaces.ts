// src/containers/cache/two-q-cache/interfaces.ts

import type { IBidirectionalIterator } from '../../../core';
import type { IBidirectionalCache } from '../interfaces';

/**
 * Optional configuration controlling queue size ratios in a {@link ITwoQCache}.
 */
export interface ITwoQCacheOptions {
  /**
   * Fraction of `capacity` allocated to the FIFO intake quarantine queue (`A1in`).
   * Must be a finite number in `(0, 1]`. Defaults to `0.25`.
   */
  readonly inRatio?: number;

  /**
   * Fraction of `capacity` allocated to the non-resident FIFO ghost queue (`A1out`).
   * Must be a finite number `>= 0`. Defaults to `0.5`.
   */
  readonly outRatio?: number;
}

/**
 * O(1) Two-Queue (2Q) scan-resistant bounded cache contract backed by a native V8 `Map`
 * and three intrusive doubly-linked lists (`A1in` FIFO, `A1out` FIFO ghost, `Am` LRU).
 *
 * Ordering and eviction semantics:
 * - `front` holds the **most recently used (MRU)** entry in `Am` (or the newest entry in `A1in` if `Am` is empty).
 * - `back` holds the **oldest** entry in `A1in` (or the **LRU** entry in `Am` if `A1in` is empty).
 * - Newly inserted keys enter `A1in` (FIFO); hits inside `A1in` do **not** reorder or promote entries
 *   (filtering out correlated reference bursts and sequential scans).
 * - When `A1in` overflows, evicted keys (without values) move to the ghost queue `A1out`.
 *   Re-inserting a key present in `A1out` via `set()` promotes it directly to the MRU head of `Am`.
 * - Non-resident ghost entries in `A1out` are excluded from `size`, `has()`, `peek()`, `get()`, and iterators.
 */
export interface ITwoQCache<K, V> extends IBidirectionalCache<K, V> {
  /**
   * Number of resident entries currently held in the FIFO intake queue (`A1in`).
   */
  readonly inSize: number;

  /**
   * Number of resident entries currently held in the hot LRU queue (`Am`).
   */
  readonly mainSize: number;

  /**
   * Number of non-resident ghost keys currently tracked in `A1out`.
   */
  readonly ghostSize: number;

  /**
   * Target entry quota (`Kin`) for the FIFO intake queue (`A1in`).
   */
  readonly inCapacity: number;

  /**
   * Maximum number of ghost keys (`Kout`) tracked in `A1out`.
   */
  readonly outCapacity: number;

  /**
   * Configured ratio of `capacity` allocated to `A1in`.
   */
  readonly inRatio: number;

  /**
   * Configured ratio of `capacity` allocated to `A1out`.
   */
  readonly outRatio: number;

  /**
   * Checks in O(1) time whether `key` is currently tracked as a non-resident ghost
   * in `A1out` **without** modifying queue state.
   */
  hasGhost(key: K): boolean;

  /**
   * Creates a forward bidirectional iterator (`front` -> `back`, traversing `Am` then `A1in`)
   * yielding `[K, V]` pairs. Traversal does not mutate queue positions or eviction metadata.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  iterator(): IBidirectionalIterator<[K, V]>;

  /**
   * Removes all resident entries (`A1in`, `Am`) and ghost keys (`A1out`) in O(N) time,
   * clearing key/value references for GC safety while retaining pooled node shells in `freeList`.
   *
   * @returns `this` for fluent chaining.
   */
  clear(): this;

  /**
   * Releases all pooled unused node shells so the garbage collector can reclaim
   * their memory. Does not affect active resident entries or ghost keys.
   *
   * @returns `this` for fluent chaining.
   */
  trim(): this;

  /**
   * Creates an independent structural copy of this cache preserving `capacity`, queue ratios,
   * resident order (`Am`, `A1in`), and ghost queue (`A1out`) without sharing internal `freeList` pools.
   */
  clone(): ITwoQCache<K, V>;

  /**
   * Overwrites this cache's `capacity`, queue ratios, resident entries, and ghost queue
   * with an exact structural copy of `other` in O(N) time, reusing local `freeList` pools
   * without sharing node shells with `other`.
   *
   * @returns `this` for fluent chaining.
   */
  copyFrom(other: this): this;
}