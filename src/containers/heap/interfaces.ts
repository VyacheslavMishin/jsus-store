import type { IExtendable, IForwardIterator } from '../../core';

/**
 * Read-only contract for a heap-backed priority structure.
 *
 * Elements are partially ordered according to the heap's comparator so that
 * the minimum element under that order is always accessible in O(1) at the root.
 *
 * @template T Type of elements stored in the heap.
 */
export interface IReadonlyHeap<T> extends Iterable<T> {
  /** Number of elements currently stored in the heap. */
  readonly size: number;

  /** Current allocated capacity of the backing buffer. */
  readonly capacity: number;

  /** `true` if the heap contains no elements. */
  readonly isEmpty: boolean;

  /**
   * Returns the top (highest-priority) element without removing it,
   * or `undefined` if the heap is empty.
   */
  peek(): T | undefined;

  /**
   * Unchecked O(1) read of the top element.
   * Caller must ensure the heap is non-empty (`!isEmpty`).
   */
  unsafePeek(): T;

  /**
   * Returns a shallow copy of active elements in internal heap (level) order.
   * Runs in O(N) without modifying the heap.
   */
  toArray(): T[];

  /**
   * Returns a non-destructive snapshot of all elements sorted in priority order.
   * Runs in O(N log N) without modifying the heap.
   */
  toSortedArray(): T[];

  /**
   * Creates a structural clone of the heap (independent backing buffer,
   * shallow copy of element references).
   */
  clone(): IReadonlyHeap<T>;

  /**
   * Returns a reusable zero-allocation forward iterator over elements
   * in internal heap (level) order.
   */
  iterator(): IForwardIterator<T>;

  /**
   * Returns a forward iterator over elements in internal heap (level) order.
   */
  [Symbol.iterator](): IForwardIterator<T>;
}

/**
 * Mutable contract for a non-addressable heap (`BinaryHeap`, `DaryHeap`).
 *
 * @template T Type of elements stored in the heap.
 */
export interface IHeap<T> extends IReadonlyHeap<T>, IExtendable<T> {
  /**
   * Inserts a value into the heap in O(log N) worst-case (O(1) average).
   */
  push(value: T): this;

  /**
   * Removes and returns the top element, or `undefined` if the heap is empty.
   */
  pop(): T | undefined;

  /**
   * Unchecked O(log N) removal and return of the top element.
   * Caller must ensure the heap is non-empty (`!isEmpty`).
   */
  unsafePop(): T;

  /**
   * Atomically pops the current top element and inserts `value` in a single
   * sift pass. If the heap is empty, inserts `value` and returns `undefined`.
   */
  replace(value: T): T | undefined;

  /**
   * Unchecked atomic replacement of the top element with `value`.
   * Caller must ensure the heap is non-empty (`!isEmpty`).
   */
  unsafeReplace(value: T): T;

  /**
   * Pushes `value` and immediately pops the top element as a single operation.
   * Runs in O(1) without mutating the heap if empty or `value` precedes the top.
   */
  pushPop(value: T): T;

  /**
   * Removes all elements and clears references for GC while retaining capacity.
   */
  clear(): this;

  /**
   * Destructively extracts all elements in sorted priority order,
   * leaving the heap empty while retaining capacity.
   */
  drain(): T[];

  /**
   * Returns a reusable zero-allocation forward iterator that destructively pops
   * elements in sorted priority order on each step.
   */
  drainIterator(): IForwardIterator<T>;

  /**
   * Ensures the backing buffer can hold at least `minCapacity` elements
   * without reallocating.
   */
  ensureCapacity(minCapacity: number): this;

  /**
   * Releases excess buffer capacity above the current `size`.
   */
  shrinkToFit(): this;

  /**
   * Creates a mutable structural clone of the heap.
   */
  clone(): IHeap<T>;

  /**
   * Overwrites this heap's state (elements and order) with an exact structural
   * copy of `other` in O(N), reusing the existing backing buffer when possible.
   */
  copyFrom(other: this): this;
}