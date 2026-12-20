import type { Comparator, IForwardIterator } from '../../core';
import { StdError } from '../../errors';
import { defaultComparator, reverseComparator } from '../../algorithms/sorting';
import type { IIndexedPriorityQueue } from './interfaces';
import {
  IndexedHeapDrainIterator,
  IndexedHeapDrainKeyIterator,
  IndexedHeapEntryIterator,
  IndexedHeapKeyIterator,
  IndexedHeapValueIterator
} from './iterators';
import type { IIndexedHeapView } from './iterators';

const MAX_CAPACITY = 0x3fffffff;
const INITIAL_GROW_CAPACITY = 16;
const EMPTY_BUFFER: readonly unknown[] = [];
const INDEXED_PRIORITY_QUEUE_BRAND: unique symbol = /*#__PURE__*/ Symbol.for(
  'jsus-store.IndexedPriorityQueue'
);

/**
 * Array-backed addressable 4-ary indexed priority queue (`K -> P`).
 *
 * Defaults to a min-heap ordered by `defaultComparator` over priority values `P`,
 * while identifying entries by unique keys `K` under `SameValueZero` equality.
 * Uses Structure-of-Arrays (`_keys`, `_values`) plus a native `Map<K, number>` index
 * for O(1) key lookup, zero-allocation priority updates, and halved `Map` mutations
 * compared to a binary indexed heap (`log4 N` depth).
 *
 * @template K Type of unique keys identifying queue entries.
 * @template P Type of priority values ordered by the queue's comparator.
 */
export class IndexedPriorityQueue<K, P = number>
  implements IIndexedPriorityQueue<K, P>, IIndexedHeapView<K, P>
{
  private _keys: (K | undefined)[];
  private _values: (P | undefined)[];
  private readonly _indexMap: Map<K, number>;
  private _size: number;
  private _capacity: number;
  private _comparator: Comparator<P>;

  /**
   * Creates an empty `IndexedPriorityQueue`.
   *
   * @param comparator Three-way comparator over priority values `P` (defaults to min-heap).
   * @param initialCapacity Initial backing buffer capacity (`0` avoids array allocation until first insert).
   */
  constructor(
    comparator: Comparator<P> = defaultComparator as Comparator<P>,
    initialCapacity = 0
  ) {
    this._comparator = comparator;
    this._indexMap = new Map<K, number>();
    this._size = 0;

    if (initialCapacity === 0) {
      this._keys = EMPTY_BUFFER as (K | undefined)[];
      this._values = EMPTY_BUFFER as (P | undefined)[];
      this._capacity = 0;
    } else {
      IndexedPriorityQueue._assertValidCapacity(initialCapacity);
      this._keys = new Array<K | undefined>(initialCapacity);
      this._values = new Array<P | undefined>(initialCapacity);
      this._capacity = initialCapacity;
    }
  }

  /**
   * Type guard verifying whether a value is an `IndexedPriorityQueue` instance
   * without `instanceof` for clean tree-shaking.
   */
  static isIndexedPriorityQueue(
    value: unknown
  ): value is IndexedPriorityQueue<unknown, unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [INDEXED_PRIORITY_QUEUE_BRAND]?: unknown })[
        INDEXED_PRIORITY_QUEUE_BRAND
      ] === true
    );
  }

  /**
   * Creates an empty min-priority queue using the provided comparator (or `defaultComparator`).
   */
  static min<K, P = number>(
    comparator: Comparator<P> = defaultComparator as Comparator<P>,
    initialCapacity = 0
  ): IndexedPriorityQueue<K, P> {
    return new IndexedPriorityQueue<K, P>(comparator, initialCapacity);
  }

  /**
   * Creates an empty max-priority queue.
   * When a custom ascending `comparator` is provided, it is automatically reversed.
   */
  static max<K, P = number>(
    comparator?: Comparator<P>,
    initialCapacity = 0
  ): IndexedPriorityQueue<K, P> {
    if (comparator === undefined) {
      return new IndexedPriorityQueue<K, P>(
        reverseComparator as Comparator<P>,
        initialCapacity
      );
    }
    return new IndexedPriorityQueue<K, P>(
      (a: P, b: P) => comparator(b, a),
      initialCapacity
    );
  }

  /**
   * Materializes a min-priority queue (or custom-ordered queue) from any `Iterable<readonly [K, P]>`
   * using bottom-up `heapify` in O(N) time with last-write-wins semantics on duplicate keys.
   */
  static from<K, P = number>(
    source: Iterable<readonly [K, P]>,
    comparator: Comparator<P> = defaultComparator as Comparator<P>
  ): IndexedPriorityQueue<K, P> {
    if (
      IndexedPriorityQueue.isIndexedPriorityQueue(source) &&
      source._comparator === comparator
    ) {
      return (source as IndexedPriorityQueue<K, P>).clone();
    }

    const queue = new IndexedPriorityQueue<K, P>(comparator);
    queue.extend(source);
    return queue;
  }

  /**
   * Materializes a max-priority queue from any `Iterable<readonly [K, P]>` in O(N) time.
   * When a custom ascending `comparator` is provided, it is automatically reversed.
   */
  static fromMax<K, P = number>(
    source: Iterable<readonly [K, P]>,
    comparator?: Comparator<P>
  ): IndexedPriorityQueue<K, P> {
    const cmp: Comparator<P> =
      comparator === undefined
        ? (reverseComparator as Comparator<P>)
        : (a: P, b: P) => comparator(b, a);
    return IndexedPriorityQueue.from(source, cmp);
  }

  /** Number of unique key-value entries currently stored in the queue. */
  get size(): number {
    return this._size;
  }

  /** Current allocated capacity of the backing buffers. */
  get capacity(): number {
    return this._capacity;
  }

  /** `true` if the queue contains no entries. */
  get isEmpty(): boolean {
    return this._size === 0;
  }

  get [Symbol.toStringTag](): string {
    return 'IndexedPriorityQueue';
  }

  /**
   * Checks whether `key` is currently present in the queue in O(1) time.
   */
  has(key: K): boolean {
    return this._indexMap.has(key);
  }

  /**
   * Returns the priority value currently associated with `key` in O(1) time,
   * or `undefined` if `key` is absent.
   */
  get(key: K): P | undefined {
    const idx = this._indexMap.get(key);
    return idx === undefined ? undefined : this._values[idx];
  }

  /**
   * Unchecked O(1) read of the priority value associated with `key`.
   * Caller must ensure `has(key)` is `true`.
   */
  unsafeGet(key: K): P {
    return this._values[this._indexMap.get(key) as number] as P;
  }

  /**
   * Returns the top (highest-priority) `[key, value]` pair without removing it,
   * or `undefined` if the queue is empty.
   */
  peek(): [K, P] | undefined {
    return this._size === 0
      ? undefined
      : [this._keys[0] as K, this._values[0] as P];
  }

  /**
   * Returns the key of the top (highest-priority) entry without removing it
   * or allocating a tuple, or `undefined` if the queue is empty.
   */
  peekKey(): K | undefined {
    return this._size === 0 ? undefined : this._keys[0];
  }

  /**
   * Returns the priority value of the top (highest-priority) entry without removing it
   * or allocating a tuple, or `undefined` if the queue is empty.
   */
  peekValue(): P | undefined {
    return this._size === 0 ? undefined : this._values[0];
  }

  /**
   * Unchecked O(1) read of the top entry's key (`0 B/op`).
   * Caller must ensure `!isEmpty`.
   */
  unsafePeekKey(): K {
    return this._keys[0] as K;
  }

  /**
   * Unchecked O(1) read of the top entry's priority value (`0 B/op`).
   * Caller must ensure `!isEmpty`.
   */
  unsafePeekValue(): P {
    return this._values[0] as P;
  }

  /**
   * Unchecked O(1) read of the key at `index` in internal 4-ary heap (level) order.
   * Caller must ensure `0 <= index < size`.
   */
  unsafeKeyAt(index: number): K {
    return this._keys[index] as K;
  }

  /**
   * Unchecked O(1) read of the priority value at `index` in internal 4-ary heap (level) order.
   * Caller must ensure `0 <= index < size`.
   */
  unsafeValueAt(index: number): P {
    return this._values[index] as P;
  }

  /**
   * Inserts `(key, value)` only if `key` is not already present in O(log4 N) worst-case (O(1) average).
   * @returns `true` if the entry was inserted; `false` if `key` already exists.
   */
  push(key: K, value: P): boolean {
    if (this._indexMap.has(key)) {
      return false;
    }

    this._insertNew(key, value);
    return true;
  }

  /**
   * Updates the priority value of an existing `key` in O(log4 N) worst-case,
   * sifting up or down as needed.
   * @returns `true` if `key` existed and was updated; `false` if `key` is absent.
   */
  update(key: K, value: P): boolean {
    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      return false;
    }

    const oldValue = this._values[idx] as P;
    if (IndexedPriorityQueue._sameValueZero(oldValue, value)) {
      return true;
    }

    const cmp = this._comparator(value, oldValue);
    if (cmp === 0) {
      this._values[idx] = value;
    } else if (cmp < 0) {
      if (idx === 0) {
        this._values[0] = value;
      } else {
        this._siftUp(idx, key, value);
      }
    } else {
      this._siftDown(idx, key, value, this._size);
    }

    return true;
  }

  /**
   * Inserts `(key, value)` or updates an existing `key`'s priority value in O(log4 N) worst-case.
   * @returns `true` if `key` was newly inserted or its stored value changed under `SameValueZero`;
   * `false` if `key` already held an identical value.
   */
  set(key: K, value: P): boolean {
    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      this._insertNew(key, value);
      return true;
    }

    const oldValue = this._values[idx] as P;
    if (IndexedPriorityQueue._sameValueZero(oldValue, value)) {
      return false;
    }

    const cmp = this._comparator(value, oldValue);
    if (cmp === 0) {
      this._values[idx] = value;
    } else if (cmp < 0) {
      if (idx === 0) {
        this._values[0] = value;
      } else {
        this._siftUp(idx, key, value);
      }
    } else {
      this._siftDown(idx, key, value, this._size);
    }

    return true;
  }

  /**
   * Updates an existing `key` only if `value` has strictly higher priority than its current value
   * (`comparator(value, oldValue) < 0`), sifting up toward the root in O(log4 N) worst-case.
   * @returns `true` if `key` existed and was promoted; `false` if `key` is absent or not improved.
   */
  promote(key: K, value: P): boolean {
    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      return false;
    }

    const oldValue = this._values[idx] as P;
    if (this._comparator(value, oldValue) >= 0) {
      return false;
    }

    if (idx === 0) {
      this._values[0] = value;
    } else {
      this._siftUp(idx, key, value);
    }
    return true;
  }

  /**
   * Inserts `(key, value)` if `key` is absent, or promotes `key` if it exists and `value`
   * has strictly higher priority (`comparator(value, oldValue) < 0`).
   * @returns `true` if `key` was inserted or promoted; `false` if `key` already had equal or better priority.
   */
  pushOrPromote(key: K, value: P): boolean {
    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      this._insertNew(key, value);
      return true;
    }

    const oldValue = this._values[idx] as P;
    if (this._comparator(value, oldValue) >= 0) {
      return false;
    }

    if (idx === 0) {
      this._values[0] = value;
    } else {
      this._siftUp(idx, key, value);
    }
    return true;
  }

  /**
   * Removes `key` and its priority value from the queue in O(log4 N) time.
   * @returns `true` if `key` existed and was removed; `false` otherwise.
   */
  delete(key: K): boolean {
    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      return false;
    }

    this._indexMap.delete(key);
    const lastIdx = this._size - 1;
    this._size = lastIdx;

    if (idx === lastIdx) {
      this._keys[lastIdx] = undefined;
      this._values[lastIdx] = undefined;
      return true;
    }

    const lastKey = this._keys[lastIdx] as K;
    const lastVal = this._values[lastIdx] as P;
    this._keys[lastIdx] = undefined;
    this._values[lastIdx] = undefined;

    if (
      idx > 0 &&
      this._comparator(lastVal, this._values[(idx - 1) >> 2] as P) < 0
    ) {
      this._siftUp(idx, lastKey, lastVal);
    } else {
      this._siftDown(idx, lastKey, lastVal, lastIdx);
    }

    return true;
  }

  /**
   * Removes and returns the top (highest-priority) `[key, value]` pair,
   * or `undefined` if the queue is empty.
   */
  pop(): [K, P] | undefined {
    if (this._size === 0) {
      return undefined;
    }

    const key = this._keys[0] as K;
    const value = this._values[0] as P;
    this._popRoot(key);
    return [key, value];
  }

  /**
   * Removes and returns the top (highest-priority) key without tuple allocation (`0 B/op`),
   * or `undefined` if the queue is empty.
   */
  popKey(): K | undefined {
    if (this._size === 0) {
      return undefined;
    }
    return this.unsafePopKey();
  }

  /**
   * Unchecked O(log4 N) removal and return of the top entry's key (`0 B/op`).
   * Uses 4-ary Floyd bounce `siftDown` to save comparator calls on deep sinks.
   * Caller must ensure `!isEmpty`.
   */
  unsafePopKey(): K {
    const topKey = this._keys[0] as K;
    this._popRoot(topKey);
    return topKey;
  }

  /**
   * Updates the priority value of the current root (top) entry in place without
   * touching `_indexMap` on entry (`0` map lookups; O(1) if root remains valid, O(log4 N) otherwise).
   * @returns `true` if the queue was non-empty and updated; `false` if empty.
   */
  updateTopValue(value: P): boolean {
    if (this._size === 0) {
      return false;
    }
    this.unsafeUpdateTopValue(value);
    return true;
  }

  /**
   * Unchecked in-place priority update of the current root (top) entry (`0` map lookups).
   * Caller must ensure `!isEmpty`.
   */
  unsafeUpdateTopValue(value: P): void {
    const oldValue = this._values[0] as P;
    if (IndexedPriorityQueue._sameValueZero(oldValue, value)) {
      return;
    }

    if (this._comparator(value, oldValue) <= 0) {
      this._values[0] = value;
      return;
    }

    this._siftDown(0, this._keys[0] as K, value, this._size);
  }

  /**
   * Transactionally inserts or updates all `[key, value]` pairs from `source`
   * with last-write-wins semantics on duplicate keys.
   *
   * If `source` throws during iteration, all staged additions are cleared and
   * the queue remains in its exact pre-call state.
   */
  extend(source: Iterable<readonly [K, P]>): this {
    const prevSize = this._size;
    const indexMap = this._indexMap;
    let cursor = prevSize;
    let pendingUpdates: Map<K, P> | null = null;

    try {
      for (const entry of source) {
        const key = entry[0];
        const value = entry[1];
        const existingIdx = indexMap.get(key);

        if (existingIdx !== undefined) {
          if (existingIdx < prevSize) {
            if (pendingUpdates === null) {
              pendingUpdates = new Map<K, P>();
            }
            pendingUpdates.set(key, value);
          } else {
            this._values[existingIdx] = value;
          }
        } else {
          if (cursor === this._capacity) {
            this._grow(cursor + 1, cursor);
          }
          this._keys[cursor] = key;
          this._values[cursor] = value;
          indexMap.set(key, cursor);
          cursor++;
        }
      }
    } catch (err) {
      if (cursor > prevSize) {
        const keys = this._keys;
        for (let i = prevSize; i < cursor; i++) {
          indexMap.delete(keys[i] as K);
          keys[i] = undefined;
        }
        this._values.fill(undefined, prevSize, cursor);
      }
      throw err;
    }

    const added = cursor - prevSize;
    if (added === 0 && pendingUpdates === null) {
      return this;
    }

    if (prevSize === 0) {
      this._size = cursor;
      if (cursor > 1) {
        this._heapify();
      }
      return this;
    }

    const depth = Math.max(1, (31 - Math.clz32(cursor)) >> 1);
    const updateCount = pendingUpdates === null ? 0 : pendingUpdates.size;

    if ((updateCount * 2 + added) * depth >= cursor) {
      this._size = cursor;
      if (pendingUpdates !== null) {
        const values = this._values;
        for (const [k, v] of pendingUpdates) {
          values[indexMap.get(k) as number] = v;
        }
      }
      this._heapify();
      return this;
    }

    if (pendingUpdates !== null) {
      for (const [k, v] of pendingUpdates) {
        this.update(k, v);
      }
    }

    this._size = cursor;

    if (added > 0) {
      const keys = this._keys;
      const values = this._values;
      for (let i = prevSize; i < cursor; i++) {
        this._siftUp(i, keys[i] as K, values[i] as P);
      }
    }

    return this;
  }

  /**
   * Removes all entries and clears references for GC while retaining capacity.
   */
  clear(): this {
    const size = this._size;
    if (size > 0) {
      this._keys.fill(undefined, 0, size);
      this._values.fill(undefined, 0, size);
      this._indexMap.clear();
      this._size = 0;
    }
    return this;
  }

  /**
   * Destructively extracts all `[key, value]` pairs in sorted priority order,
   * leaving the queue empty while retaining capacity.
   */
  drain(): [K, P][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<[K, P]>(size);
    for (let i = 0; i < size; i++) {
      const k = this._keys[0] as K;
      const v = this._values[0] as P;
      this._popRoot(k);
      result[i] = [k, v];
    }
    return result;
  }

  /**
   * Destructively extracts all keys (`K`) in sorted priority order,
   * leaving the queue empty while retaining capacity.
   */
  drainKeys(): K[] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<K>(size);
    for (let i = 0; i < size; i++) {
      result[i] = this.unsafePopKey();
    }
    return result;
  }

  /**
   * Returns an isolated shallow copy of active `[key, value]` entries
   * in internal 4-ary heap (level) order in O(N) time.
   */
  toArray(): [K, P][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const keys = this._keys;
    const values = this._values;
    const result = new Array<[K, P]>(size);
    for (let i = 0; i < size; i++) {
      result[i] = [keys[i] as K, values[i] as P];
    }
    return result;
  }

  /**
   * Returns a non-destructive snapshot of all `[key, value]` entries
   * sorted in priority order in O(N log N) time without allocating or mutating any `Map`.
   */
  toSortedArray(): [K, P][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }
    if (size === 1) {
      return [[this._keys[0] as K, this._values[0] as P]];
    }

    const keys = this._keys.slice(0, size) as K[];
    const values = this._values.slice(0, size) as P[];
    const cmp = this._comparator;
    const result = new Array<[K, P]>(size);

    let rem = size;
    for (let i = 0; i < size; i++) {
      result[i] = [keys[0], values[0]];
      rem--;
      if (rem > 0) {
        IndexedPriorityQueue._siftDownRawBounce(
          keys,
          values,
          cmp,
          0,
          keys[rem],
          values[rem],
          rem
        );
      }
    }

    return result;
  }

  /**
   * Ensures the backing buffers can hold at least `minCapacity` entries
   * without reallocating.
   */
  ensureCapacity(minCapacity: number): this {
    IndexedPriorityQueue._assertValidCapacity(minCapacity);
    if (minCapacity <= this._capacity) {
      return this;
    }

    const nextKeys = new Array<K | undefined>(minCapacity);
    const nextValues = new Array<P | undefined>(minCapacity);
    const size = this._size;
    const oldKeys = this._keys;
    const oldValues = this._values;

    for (let i = 0; i < size; i++) {
      nextKeys[i] = oldKeys[i];
      nextValues[i] = oldValues[i];
    }

    this._keys = nextKeys;
    this._values = nextValues;
    this._capacity = minCapacity;
    return this;
  }

  /**
   * Releases excess buffer capacity above the current `size`.
   */
  shrinkToFit(): this {
    const size = this._size;
    if (size === this._capacity) {
      return this;
    }
    if (size === 0) {
      this._keys = EMPTY_BUFFER as (K | undefined)[];
      this._values = EMPTY_BUFFER as (P | undefined)[];
      this._capacity = 0;
      return this;
    }

    this._keys = this._keys.slice(0, size);
    this._values = this._values.slice(0, size);
    this._capacity = size;
    return this;
  }

  /**
   * Creates an independent structural clone of this queue.
   */
  clone(): IndexedPriorityQueue<K, P> {
    const copy = new IndexedPriorityQueue<K, P>(this._comparator, 0);
    const capacity = this._capacity;
    if (capacity > 0) {
      const size = this._size;
      const keysCopy = this._keys.slice();
      copy._keys = keysCopy;
      copy._values = this._values.slice();
      copy._size = size;
      copy._capacity = capacity;

      const copyMap = copy._indexMap;
      for (let i = 0; i < size; i++) {
        copyMap.set(keysCopy[i] as K, i);
      }
    }
    return copy;
  }

  /**
   * Overwrites this queue's entries, size, and comparator with an exact
   * structural copy of `other` in O(N), reusing backing buffers when sufficient.
   */
  copyFrom(other: IndexedPriorityQueue<K, P>): this {
    if (other === this) {
      return this;
    }
    if (!IndexedPriorityQueue.isIndexedPriorityQueue(other)) {
      IndexedPriorityQueue._throwInvalidCopySource();
    }

    const otherSize = other._size;
    this._comparator = other._comparator;

    if (otherSize === 0) {
      return this.clear();
    }

    const otherKeys = other._keys;
    const otherValues = other._values;

    if (this._capacity < otherSize) {
      this._keys = otherKeys.slice(0, otherSize);
      this._values = otherValues.slice(0, otherSize);
      this._capacity = otherSize;
    } else {
      const keys = this._keys;
      const values = this._values;
      for (let i = 0; i < otherSize; i++) {
        keys[i] = otherKeys[i];
        values[i] = otherValues[i];
      }
      if (this._size > otherSize) {
        keys.fill(undefined, otherSize, this._size);
        values.fill(undefined, otherSize, this._size);
      }
    }

    const indexMap = this._indexMap;
    indexMap.clear();
    for (let i = 0; i < otherSize; i++) {
      indexMap.set(otherKeys[i] as K, i);
    }

    this._size = otherSize;
    return this;
  }

  /**
   * Returns a reusable zero-allocation forward iterator yielding `[key, value]` pairs
   * in internal 4-ary heap (level) order.
   * @warning Reuses a shared mutable `[K, P]` tuple across steps for zero-allocation traversal.
   */
  iterator(): IForwardIterator<[K, P]> {
    return new IndexedHeapEntryIterator<K, P>(this);
  }

  /**
   * Returns a reusable zero-allocation forward iterator over keys (`K`)
   * in internal 4-ary heap (level) order.
   */
  keys(): IForwardIterator<K> {
    return new IndexedHeapKeyIterator<K, P>(this);
  }

  /**
   * Returns a reusable zero-allocation forward iterator over priority values (`P`)
   * in internal 4-ary heap (level) order.
   */
  values(): IForwardIterator<P> {
    return new IndexedHeapValueIterator<K, P>(this);
  }

  /**
   * Returns a standard iterator over `[key, value]` pairs in internal 4-ary heap (level) order.
   * @warning Reuses a shared mutable `[K, P]` tuple across steps for zero-allocation traversal.
   */
  [Symbol.iterator](): Iterator<[K, P]> {
    return this.iterator();
  }

  /**
   * Returns a reusable zero-allocation forward iterator that destructively pops
   * `[key, value]` pairs in sorted priority order on each step.
   * @warning Reuses a shared mutable `[K, P]` tuple across steps for zero-allocation traversal.
   */
  drainIterator(): IForwardIterator<[K, P]> {
    return new IndexedHeapDrainIterator<K, P>(this);
  }

  /**
   * Returns a reusable zero-allocation forward iterator that destructively pops
   * keys (`K`) in sorted priority order on each step.
   */
  drainKeysIterator(): IForwardIterator<K> {
    return new IndexedHeapDrainKeyIterator<K, P>(this);
  }

  private _insertNew(key: K, value: P): void {
    const size = this._size;
    if (size === this._capacity) {
      this._grow(size + 1, size);
    }
    this._size = size + 1;

    if (size === 0) {
      this._keys[0] = key;
      this._values[0] = value;
      this._indexMap.set(key, 0);
      return;
    }

    this._siftUp(size, key, value);
  }

  private _popRoot(topKey: K): void {
    this._indexMap.delete(topKey);
    const lastIdx = this._size - 1;
    this._size = lastIdx;

    if (lastIdx > 0) {
      const lastKey = this._keys[lastIdx] as K;
      const lastVal = this._values[lastIdx] as P;
      this._keys[lastIdx] = undefined;
      this._values[lastIdx] = undefined;
      this._siftDownBounce(0, lastKey, lastVal, lastIdx);
    } else {
      this._keys[0] = undefined;
      this._values[0] = undefined;
    }
  }

  private _siftUp(index: number, key: K, value: P): void {
    const keys = this._keys;
    const values = this._values;
    const indexMap = this._indexMap;
    const cmp = this._comparator;
    let pos = index;

    while (pos > 0) {
      const parent = (pos - 1) >> 2;
      const parentVal = values[parent] as P;
      if (cmp(value, parentVal) >= 0) {
        break;
      }

      const parentKey = keys[parent] as K;
      keys[pos] = parentKey;
      values[pos] = parentVal;
      indexMap.set(parentKey, pos);
      pos = parent;
    }

    keys[pos] = key;
    values[pos] = value;
    indexMap.set(key, pos);
  }

  private _siftDown(index: number, key: K, value: P, size: number): void {
    const keys = this._keys;
    const values = this._values;
    const indexMap = this._indexMap;
    const cmp = this._comparator;
    let pos = index;
    const fullLimit = (size - 5) >> 2;

    while (pos <= fullLimit) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minVal = values[firstChild] as P;

      const c1 = firstChild + 1;
      const v1 = values[c1] as P;
      if (cmp(v1, minVal) < 0) {
        minChild = c1;
        minVal = v1;
      }

      const c2 = firstChild + 2;
      const v2 = values[c2] as P;
      if (cmp(v2, minVal) < 0) {
        minChild = c2;
        minVal = v2;
      }

      const c3 = firstChild + 3;
      const v3 = values[c3] as P;
      if (cmp(v3, minVal) < 0) {
        minChild = c3;
        minVal = v3;
      }

      if (cmp(value, minVal) <= 0) {
        keys[pos] = key;
        values[pos] = value;
        indexMap.set(key, pos);
        return;
      }

      const minKey = keys[minChild] as K;
      keys[pos] = minKey;
      values[pos] = minVal;
      indexMap.set(minKey, pos);
      pos = minChild;
    }

    const lastParent = (size - 2) >> 2;
    if (pos <= lastParent) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minVal = values[firstChild] as P;

      const c1 = firstChild + 1;
      if (c1 < size) {
        const v1 = values[c1] as P;
        if (cmp(v1, minVal) < 0) {
          minChild = c1;
          minVal = v1;
        }

        const c2 = firstChild + 2;
        if (c2 < size) {
          const v2 = values[c2] as P;
          if (cmp(v2, minVal) < 0) {
            minChild = c2;
            minVal = v2;
          }
        }
      }

      if (cmp(value, minVal) > 0) {
        const minKey = keys[minChild] as K;
        keys[pos] = minKey;
        values[pos] = minVal;
        indexMap.set(minKey, pos);
        pos = minChild;
      }
    }

    keys[pos] = key;
    values[pos] = value;
    indexMap.set(key, pos);
  }

  private _siftDownBounce(index: number, key: K, value: P, size: number): void {
    const keys = this._keys;
    const values = this._values;
    const indexMap = this._indexMap;
    const cmp = this._comparator;
    let pos = index;
    const fullLimit = (size - 5) >> 2;

    while (pos <= fullLimit) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minVal = values[firstChild] as P;

      const c1 = firstChild + 1;
      const v1 = values[c1] as P;
      if (cmp(v1, minVal) < 0) {
        minChild = c1;
        minVal = v1;
      }

      const c2 = firstChild + 2;
      const v2 = values[c2] as P;
      if (cmp(v2, minVal) < 0) {
        minChild = c2;
        minVal = v2;
      }

      const c3 = firstChild + 3;
      const v3 = values[c3] as P;
      if (cmp(v3, minVal) < 0) {
        minChild = c3;
        minVal = v3;
      }

      const minKey = keys[minChild] as K;
      keys[pos] = minKey;
      values[pos] = minVal;
      indexMap.set(minKey, pos);
      pos = minChild;
    }

    const lastParent = (size - 2) >> 2;
    if (pos <= lastParent) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minVal = values[firstChild] as P;

      const c1 = firstChild + 1;
      if (c1 < size) {
        const v1 = values[c1] as P;
        if (cmp(v1, minVal) < 0) {
          minChild = c1;
          minVal = v1;
        }

        const c2 = firstChild + 2;
        if (c2 < size) {
          const v2 = values[c2] as P;
          if (cmp(v2, minVal) < 0) {
            minChild = c2;
            minVal = v2;
          }
        }
      }

      const minKey = keys[minChild] as K;
      keys[pos] = minKey;
      values[pos] = minVal;
      indexMap.set(minKey, pos);
      pos = minChild;
    }

    while (pos > index) {
      const parent = (pos - 1) >> 2;
      const parentVal = values[parent] as P;
      if (cmp(value, parentVal) >= 0) {
        break;
      }

      const parentKey = keys[parent] as K;
      keys[pos] = parentKey;
      values[pos] = parentVal;
      indexMap.set(parentKey, pos);
      pos = parent;
    }

    keys[pos] = key;
    values[pos] = value;
    indexMap.set(key, pos);
  }

  private _heapify(): void {
    const keys = this._keys;
    const values = this._values;
    const size = this._size;
    for (let i = (size - 2) >> 2; i >= 0; i--) {
      this._siftDown(i, keys[i] as K, values[i] as P, size);
    }
  }

  private _grow(minRequired: number, activeLength: number): void {
    if (minRequired > MAX_CAPACITY) {
      IndexedPriorityQueue._throwCapacityExceeded();
    }

    const currentCap = this._capacity;
    let nextCap = currentCap === 0 ? INITIAL_GROW_CAPACITY : currentCap << 1;
    if (nextCap > MAX_CAPACITY) {
      nextCap = MAX_CAPACITY;
    }
    if (nextCap < minRequired) {
      nextCap = minRequired;
    }

    const nextKeys = new Array<K | undefined>(nextCap);
    const nextValues = new Array<P | undefined>(nextCap);
    const oldKeys = this._keys;
    const oldValues = this._values;

    for (let i = 0; i < activeLength; i++) {
      nextKeys[i] = oldKeys[i];
      nextValues[i] = oldValues[i];
    }

    this._keys = nextKeys;
    this._values = nextValues;
    this._capacity = nextCap;
  }

  private static _siftDownRawBounce<K, P>(
    keys: K[],
    values: P[],
    cmp: Comparator<P>,
    index: number,
    key: K,
    value: P,
    size: number
  ): void {
    let pos = index;
    const fullLimit = (size - 5) >> 2;

    while (pos <= fullLimit) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minVal = values[firstChild];

      const c1 = firstChild + 1;
      const v1 = values[c1];
      if (cmp(v1, minVal) < 0) {
        minChild = c1;
        minVal = v1;
      }

      const c2 = firstChild + 2;
      const v2 = values[c2];
      if (cmp(v2, minVal) < 0) {
        minChild = c2;
        minVal = v2;
      }

      const c3 = firstChild + 3;
      const v3 = values[c3];
      if (cmp(v3, minVal) < 0) {
        minChild = c3;
        minVal = v3;
      }

      keys[pos] = keys[minChild];
      values[pos] = minVal;
      pos = minChild;
    }

    const lastParent = (size - 2) >> 2;
    if (pos <= lastParent) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minVal = values[firstChild];

      const c1 = firstChild + 1;
      if (c1 < size) {
        const v1 = values[c1];
        if (cmp(v1, minVal) < 0) {
          minChild = c1;
          minVal = v1;
        }

        const c2 = firstChild + 2;
        if (c2 < size) {
          const v2 = values[c2];
          if (cmp(v2, minVal) < 0) {
            minChild = c2;
            minVal = v2;
          }
        }
      }

      keys[pos] = keys[minChild];
      values[pos] = minVal;
      pos = minChild;
    }

    while (pos > index) {
      const parent = (pos - 1) >> 2;
      const parentVal = values[parent];
      if (cmp(value, parentVal) >= 0) {
        break;
      }
      keys[pos] = keys[parent];
      values[pos] = parentVal;
      pos = parent;
    }

    keys[pos] = key;
    values[pos] = value;
  }

  private static _sameValueZero<T>(a: T, b: T): boolean {
    return a === b || (a !== a && b !== b);
  }

  private static _assertValidCapacity(capacity: number): void {
    if (!Number.isInteger(capacity) || capacity < 0 || capacity > MAX_CAPACITY) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly capacity: number; readonly maxCapacity: number }>(
        `Invalid IndexedPriorityQueue capacity: ${capacity}. Expected an integer in [0, ${MAX_CAPACITY}].`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { capacity, maxCapacity: MAX_CAPACITY },
        }
      );
    }
  }

  private static _throwCapacityExceeded(): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly maxCapacity: number }>(
      `IndexedPriorityQueue capacity limit exceeded (max: ${MAX_CAPACITY}).`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { maxCapacity: MAX_CAPACITY },
      }
    );
  }

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'IndexedPriorityQueue.copyFrom expects another IndexedPriorityQueue instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}
/*#__PURE__*/ Object.defineProperty(
    IndexedPriorityQueue.prototype,
    INDEXED_PRIORITY_QUEUE_BRAND,
    {
      value: true,
      enumerable: false,
      configurable: false,
      writable: false,
    }
);
