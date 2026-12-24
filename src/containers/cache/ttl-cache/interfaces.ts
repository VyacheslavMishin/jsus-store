// src/containers/cache/ttl-cache/interfaces.ts

import type { IForwardIterator } from '../../../core';
import type { ICache } from '../interfaces';

/**
 * Configuration options for constructing an {@link ITTLCache}.
 */
export interface ITTLCacheOptions {
  /**
   * Default time-to-live in milliseconds for entries inserted without an explicit per-entry TTL.
   * Must be a non-negative number (`0 <= ttl <= Infinity`). Defaults to `Infinity`.
   */
  readonly ttl?: number;

  /**
   * Maximum number of live entries allowed in the cache before evicting the earliest-to-expire entry.
   * Must be a positive Smi integer in `[1, 0x3fffffff]`. Defaults to `0x3fffffff`.
   */
  readonly maxSize?: number;

  /**
   * Whether `get()` hits extend the accessed entry's expiration timestamp by its stored TTL
   * (sliding expiration). Defaults to `false`.
   */
  readonly updateAgeOnGet?: boolean;

  /**
   * Custom clock function returning the current timestamp in milliseconds.
   * Defaults to `Date.now`.
   */
  readonly now?: () => number;

  /**
   * Initial capacity pre-allocated for the internal Structure-of-Arrays heap buffers.
   * Must be an integer in `[0, maxSize]`. Defaults to `0` (lazy allocation on first insert).
   */
  readonly initialCapacity?: number;
}

/**
 * Zero-timer, array-backed 4-ary min-heap TTL cache contract extending {@link ICache}.
 *
 * Expiration semantics:
 * - Entries expire over the half-open interval `[createdAt, expiresAt)`, i.e. an entry is
 *   considered expired when `now() >= expiresAt`.
 * - No background timers are created; expired entries are cleaned deterministically via lazy
 *   checks on `get()`/`touch()`, bounded incremental pruning on `set()`, and exact head pruning
 *   on `prune()`, `size`, `isEmpty`, `peekEarliest()`, `earliestKey()`, `trim()`, `toArray()`,
 *   `toMap()`, and `toString()`.
 * - Read-only key lookups (`peek()`, `has()`, `expiresAt()`, `remainingTtl()`) never mutate
 *   internal heap state.
 * - When `maxSize` is reached with all entries still alive, inserting a new key evicts the
 *   earliest-to-expire entry (`min(expiresAt)`).
 */
export interface ITTLCache<K, V> extends ICache<K, V> {
  /**
   * Maximum number of live entries the cache can hold.
   */
  readonly maxSize: number;

  /**
   * Default TTL in milliseconds applied when `set()` is called without an explicit `ttl`.
   */
  readonly defaultTtl: number;

  /**
   * Whether `get()` refreshes expiration timestamps using each entry's stored TTL.
   */
  readonly updateAgeOnGet: boolean;

  /**
   * Indicates whether the live entry count has reached `maxSize`.
   */
  readonly isFull: boolean;

  /**
   * Inserts or updates `key` with `value` and an optional per-entry `ttl` (defaults to `defaultTtl`).
   *
   * - Passing `Infinity` creates a non-expiring entry (subject only to `maxSize` eviction).
   * - Passing a finite `ttl <= 0` treats the entry as already expired: any existing entry for `key`
   *   is removed and no new entry is stored.
   *
   * @throws {RangeError} If an explicit `ttl` is `NaN`, `-Infinity`, or not a number.
   * @returns `this` for fluent chaining.
   */
  set(key: K, value: V, ttl?: number): this;

  /**
   * Refreshes the expiration timestamp of a live `key` without modifying its stored value.
   *
   * - If `ttl` is omitted, reuses the entry's previously stored TTL.
   * - If `key` is already expired, lazily removes it and returns `false`.
   * - If `key` is alive and a finite `ttl <= 0` is passed, expires (removes) it immediately and returns `true`.
   *
   * @throws {RangeError} If an explicit `ttl` is `NaN`, `-Infinity`, or not a number.
   * @returns `true` if `key` was found alive and processed; `false` otherwise.
   */
  touch(key: K, ttl?: number): boolean;

  /**
   * Returns the absolute expiration timestamp (in clock units) for a live `key`
   * **without** mutating heap state or refreshing TTL, or `undefined` if absent or expired.
   */
  expiresAt(key: K): number | undefined;

  /**
   * Returns the remaining lifetime in milliseconds (`expiresAt - now()`) for a live `key`
   * **without** mutating heap state or refreshing TTL, or `undefined` if absent or expired.
   */
  remainingTtl(key: K): number | undefined;

  /**
   * Prunes expired entries from the heap root and returns the live entry with the earliest
   * expiration timestamp (`min(expiresAt)`), or `undefined` if the cache has no live entries.
   * Does not refresh TTL.
   */
  peekEarliest(): [K, V] | undefined;

  /**
   * Prunes expired entries from the heap root and returns the key of the live entry with the
   * earliest expiration timestamp without allocating a tuple, or `undefined` if empty.
   */
  earliestKey(): K | undefined;

  /**
   * Returns the raw expiration timestamp of the heap root in O(1) time
   * **without** pruning expired entries or mutating heap state, or `undefined` if empty.
   */
  peekEarliestExpiresAt(): number | undefined;

  /**
   * Removes and returns the key of the heap root if it is already expired
   * (`now() >= expiresAt`), or `undefined` if empty or still alive (`O(log4 N)`, `0 B/op`).
   */
  popExpiredKey(): K | undefined;

  /**
   * Unconditionally removes and returns the key of the heap root regardless of
   * expiration (`O(log4 N)`, `0 B/op`), or `undefined` if empty.
   */
  popEarliestKey(): K | undefined;

  /**
   * Removes all expired entries from the cache and returns the number of entries removed.
   */
  prune(): number;

  /**
   * Creates a reusable zero-allocation forward iterator yielding `[K, V]` pairs in internal
   * 4-ary heap order, skipping entries already expired at iterator initialization/`reset()`.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  iterator(): IForwardIterator<[K, V]>;

  /**
   * Inserts all `[K, V]` pairs from `source` sequentially via `set()`.
   *
   * @returns `this` for fluent chaining.
   */
  extend(source: Iterable<readonly [K, V]>): this;

  /**
   * Removes all entries in O(N) time, clearing key/value references for GC
   * while retaining allocated backing buffers for future reuse.
   *
   * @returns `this` for fluent chaining.
   */
  clear(): this;

  /**
   * Prunes expired entries and shrinks internal SoA backing buffers to match the live entry count,
   * allowing GC to reclaim excess buffer memory without affecting active live entries.
   *
   * @returns `this` for fluent chaining.
   */
  trim(): this;

  /**
   * Creates an independent structural copy of this cache preserving configuration,
   * live entries, expiration timestamps, and stored per-entry TTLs without sharing backing buffers.
   */
  clone(): ITTLCache<K, V>;

  /**
   * Overwrites this cache's configuration and live entries with an exact structural copy
   * of `other` without mutating `other` or sharing backing buffers.
   *
   * @returns `this` for fluent chaining.
   */
  copyFrom(other: this): this;
}