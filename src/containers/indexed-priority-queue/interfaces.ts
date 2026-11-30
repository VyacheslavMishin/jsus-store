import type { IExtendable, IForwardIterator } from '../../core';

/**
 * Read-only contract for an addressable, heap-backed indexed priority queue (`K -> P`).
 *
 * Maintains unique keys under `SameValueZero` equality while keeping the key with
 * the highest priority (minimum under the queue's comparator) accessible in O(1)
 * at the root, alongside O(1) key lookup and priority inspection.
 *
 * @template K Type of unique keys identifying queue entries.
 * @template P Type of priority values ordered by the queue's comparator.
 */
export interface IReadonlyIndexedPriorityQueue<K, P = number> extends Iterable<[K, P]> {
  /** Number of unique key-value entries currently stored in the queue. */
  readonly size: number;

  /** Current allocated capacity of the backing buffers. */
  readonly capacity: number;

  /** `true` if the queue contains no entries. */
  readonly isEmpty: boolean;

  /**
   * Checks whether `key` is currently present in the queue in O(1) time.
   */
  has(key: K): boolean;

  /**
   * Returns the priority value currently associated with `key` in O(1) time,
   * or `undefined` if `key` is absent.
   */
  get(key: K): P | undefined;

  /**
   * Unchecked O(1) read of the priority value associated with `key`.
   * Caller must ensure `has(key)` is `true`.
   */
  unsafeGet(key: K): P;

  /**
   * Returns the top (highest-priority) `[key, value]` pair without removing it,
   * or `undefined` if the queue is empty.
   */
  peek(): [K, P] | undefined;

  /**
   * Returns the key of the top (highest-priority) entry without removing it
   * or allocating a tuple, or `undefined` if the queue is empty.
   */
  peekKey(): K | undefined;

  /**
   * Returns the priority value of the top (highest-priority) entry without removing it
   * or allocating a tuple, or `undefined` if the queue is empty.
   */
  peekValue(): P | undefined;

  /**
   * Unchecked O(1) read of the top entry's key (`0 B/op`).
   * Caller must ensure `!isEmpty`.
   */
  unsafePeekKey(): K;

  /**
   * Unchecked O(1) read of the top entry's priority value (`0 B/op`).
   * Caller must ensure `!isEmpty`.
   */
  unsafePeekValue(): P;

  /**
   * Returns an isolated shallow copy of active `[key, value]` entries
   * in internal 4-ary heap (level) order in O(N) time.
   */
  toArray(): [K, P][];

  /**
   * Returns a non-destructive snapshot of all `[key, value]` entries
   * sorted in priority order in O(N log N) time without modifying the queue.
   */
  toSortedArray(): [K, P][];

  /**
   * Creates an independent structural clone of the queue
   * (isolated backing buffers and index map, shallow copy of key/value references).
   */
  clone(): IReadonlyIndexedPriorityQueue<K, P>;

  /**
   * Returns a reusable zero-allocation forward iterator yielding `[key, value]` pairs
   * in internal 4-ary heap (level) order.
   * @warning Reuses a shared mutable `[K, P]` tuple across steps for zero-allocation traversal.
   */
  iterator(): IForwardIterator<[K, P]>;

  /**
   * Returns a reusable zero-allocation forward iterator over keys (`K`)
   * in internal 4-ary heap (level) order.
   */
  keys(): IForwardIterator<K>;

  /**
   * Returns a reusable zero-allocation forward iterator over priority values (`P`)
   * in internal 4-ary heap (level) order.
   */
  values(): IForwardIterator<P>;

  /**
   * Returns a standard iterator over `[key, value]` pairs in internal 4-ary heap (level) order.
   * @warning Reuses a shared mutable `[K, P]` tuple across steps for zero-allocation traversal.
   */
  [Symbol.iterator](): Iterator<[K, P]>;
}

/**
 * Mutable contract for an addressable indexed priority queue (`K -> P`).
 *
 * Combines O(1) key lookup with O(log4 N) priority updates, promotions,
 * arbitrary key deletions, and top-element operations.
 *
 * @template K Type of unique keys identifying queue entries.
 * @template P Type of priority values ordered by the queue's comparator.
 */
export interface IIndexedPriorityQueue<K, P = number>
  extends IReadonlyIndexedPriorityQueue<K, P>,
    IExtendable<readonly [K, P]> {
  /**
   * Inserts `(key, value)` only if `key` is not already present in O(log4 N) worst-case (O(1) average).
   * Does not modify an existing entry on key collision.
   * @returns `true` if the entry was inserted; `false` if `key` already exists.
   */
  push(key: K, value: P): boolean;

  /**
   * Updates the priority value of an existing `key` in O(log4 N) worst-case,
   * sifting up or down as needed.
   * Does not insert absent keys.
   * @returns `true` if `key` existed and was updated; `false` if `key` is absent.
   */
  update(key: K, value: P): boolean;

  /**
   * Inserts `(key, value)` or updates an existing `key`'s priority value in O(log4 N) worst-case.
   * @returns `true` if `key` was newly inserted or its stored value changed under `SameValueZero`;
   * `false` if `key` already held an identical value.
   */
  set(key: K, value: P): boolean;

  /**
   * Updates an existing `key` only if `value` has strictly higher priority than its current value
   * (`comparator(value, oldValue) < 0`), sifting up toward the root in O(log4 N) worst-case.
   * @returns `true` if `key` existed and was promoted; `false` if `key` is absent or not improved.
   */
  promote(key: K, value: P): boolean;

  /**
   * Inserts `(key, value)` if `key` is absent, or promotes `key` if it exists and `value`
   * has strictly higher priority (`comparator(value, oldValue) < 0`).
   * Ideal for single-lookup graph relaxation (Dijkstra, Prim, A*).
   * @returns `true` if `key` was inserted or promoted; `false` if `key` already had equal or better priority.
   */
  pushOrPromote(key: K, value: P): boolean;

  /**
   * Removes `key` and its priority value from the queue in O(log4 N) time.
   * @returns `true` if `key` existed and was removed; `false` otherwise.
   */
  delete(key: K): boolean;

  /**
   * Removes and returns the top (highest-priority) `[key, value]` pair,
   * or `undefined` if the queue is empty.
   */
  pop(): [K, P] | undefined;

  /**
   * Removes and returns the top (highest-priority) key without tuple allocation (`0 B/op`),
   * or `undefined` if the queue is empty.
   */
  popKey(): K | undefined;

  /**
   * Unchecked O(log4 N) removal and return of the top entry's key (`0 B/op`).
   * Caller must ensure `!isEmpty`.
   */
  unsafePopKey(): K;

  /**
   * Updates the priority value of the current root (top) entry in place without touching
   * the index map on entry (`0` map lookups; O(1) if root remains valid, O(log4 N) otherwise).
   * @returns `true` if the queue was non-empty and updated; `false` if empty.
   */
  updateTopValue(value: P): boolean;

  /**
   * Unchecked in-place priority update of the current root (top) entry (`0` map lookups).
   * Caller must ensure `!isEmpty`.
   */
  unsafeUpdateTopValue(value: P): void;

  /**
   * Transactionally inserts or updates all `[key, value]` pairs from `source`
   * with last-write-wins semantics on duplicate keys.
   * If `source` throws during iteration, all mutations are rolled back to pre-call state.
   * @returns `this` for fluent chaining.
   */
  extend(source: Iterable<readonly [K, P]>): this;

  /**
   * Removes all entries and clears references for GC while retaining backing capacity.
   * @returns `this` for fluent chaining.
   */
  clear(): this;

  /**
   * Destructively extracts all `[key, value]` pairs in sorted priority order,
   * leaving the queue empty while retaining capacity.
   */
  drain(): [K, P][];

  /**
   * Destructively extracts all keys (`K`) in sorted priority order,
   * leaving the queue empty while retaining capacity.
   */
  drainKeys(): K[];

  /**
   * Returns a reusable zero-allocation forward iterator that destructively pops
   * `[key, value]` pairs in sorted priority order on each step.
   * @warning Reuses a shared mutable `[K, P]` tuple across steps for zero-allocation traversal.
   */
  drainIterator(): IForwardIterator<[K, P]>;

  /**
   * Returns a reusable zero-allocation forward iterator that destructively pops
   * keys (`K`) in sorted priority order on each step.
   */
  drainKeysIterator(): IForwardIterator<K>;

  /**
   * Ensures the backing buffers can hold at least `minCapacity` entries
   * without reallocating.
   * @returns `this` for fluent chaining.
   */
  ensureCapacity(minCapacity: number): this;

  /**
   * Releases excess buffer capacity above the current `size`.
   * @returns `this` for fluent chaining.
   */
  shrinkToFit(): this;

  /**
   * Creates a mutable structural clone of the queue.
   */
  clone(): IIndexedPriorityQueue<K, P>;

  /**
   * Overwrites this queue's state (entries, order, and comparator) with an exact
   * structural copy of `other` in O(N), reusing backing buffers when sufficient.
   * @returns `this` for fluent chaining.
   */
  copyFrom(other: this): this;
}