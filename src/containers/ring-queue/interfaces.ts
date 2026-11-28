import type {
  IExtendable,
  IForwardIterator,
  IRandomAccessIterator
} from '../../core';
import type { ILazyPipeline } from '../../pipeline';

/**
 * Configuration options for initializing a ring buffer container.
 */
export interface RingBufferOptions {
  /**
   * Initial backing buffer capacity (rounded up to the nearest power of two).
   */
  readonly initialCapacity?: number;
  /**
   * Hard upper bound on the number of elements the buffer can hold.
   * Defaults to `Infinity` (unbounded dynamic growth).
   */
  readonly maxCapacity?: number;
}

/**
 * FIFO queue contract backed by a circular buffer.
 * Supports O(1) amortized tail insertion, O(1) head removal, O(1) random access,
 * bounded capacity policies, and lazy evaluation pipelines.
 */
export interface IStdRingQueue<T> extends Iterable<T>, IExtendable<T> {
  /**
   * First (oldest) element in the queue, or `undefined` if empty.
   */
  readonly front: T | undefined;

  /**
   * Last (newest) element in the queue, or `undefined` if empty.
   */
  readonly back: T | undefined;

  /**
   * Current number of elements stored in the queue.
   */
  readonly length: number;

  /**
   * Current allocated slot count of the internal circular buffer (always a power of two).
   */
  readonly capacity: number;

  /**
   * Maximum allowed number of elements.
   */
  readonly maxCapacity: number;

  /**
   * Indicates whether the queue contains zero elements.
   */
  readonly isEmpty: boolean;

  /**
   * Indicates whether the queue has reached its `maxCapacity` limit.
   */
  readonly isFull: boolean;

  /**
   * Returns the element at logical `index` from the front in O(1) time.
   * Supports negative indices resolved from the back; truncates fractional numbers.
   */
  at(index: number): T | undefined;

  /**
   * Returns the element at logical `index` in O(1) time without bounds checking or negative index resolution.
   * @remarks Caller must guarantee `0 <= index < length` and that `index` is an integer.
   */
  unsafeAt(index: number): T;

  /**
   * Overwrites the element at logical `index` in O(1) time without bounds checking or negative index resolution.
   * @remarks Caller must guarantee `0 <= index < length` and that `index` is an integer.
   */
  unsafeSet(index: number, value: T): void;


  /**
   * Appends one or more elements to the back of the queue in amortized O(1) time.
   * @throws {RangeError} If appending exceeds `maxCapacity`.
   * @returns `this` for fluent chaining.
   */
  pushBack(...items: T[]): this;

  /**
   * Attempts to append a single element to the back without exceeding `maxCapacity`.
   * @returns `true` if the element was added; `false` if the queue is full.
   */
  tryPushBack(item: T): boolean;

  /**
   * Appends a single element to the back in O(1) time.
   * If `length === maxCapacity`, overwrites and evicts the oldest (`front`) element.
   * @returns `this` for fluent chaining.
   */
  pushBackOverwrite(item: T): this;

  /**
   * Removes and returns the oldest (`front`) element in O(1) time, or `undefined` if empty.
   */
  popFront(): T | undefined;

  /**
   * Removes all elements from the queue and clears internal references in O(N) time.
   */
  clear(): void;

  /**
   * Ensures the backing buffer can hold at least `length + additional` elements
   * without reallocating (clamped by `maxCapacity`).
   * @throws {RangeError} If `additional` is negative or exceeds `maxCapacity`.
   * @returns `this` for fluent chaining.
   */
  reserve(additional: number): this;

  /**
   * Shrinks the backing buffer capacity to the smallest power of two fitting current `length`.
   * @returns `this` for fluent chaining.
   */
  shrinkToFit(): this;

  /**
   * Realigns the circular buffer in-place so that `front` sits at physical index `0`.
   * @returns `this` for fluent chaining.
   */
  makeContiguous(): this;

  /**
   * Creates a forward random-access iterator (`direction = 1`) traversing from front to back.
   */
  randomAccess(): IRandomAccessIterator<T>;

  /**
   * Creates a reverse random-access iterator (`direction = -1`) traversing from back to front.
   */
  reverseIter(): IRandomAccessIterator<T>;

  /**
   * Starts a lazy transformation pipeline preserving `IRandomAccessIterator` capabilities.
   */
  map<U>(callback: (value: T, index: number) => U): ILazyPipeline<U, IRandomAccessIterator<U>>;

  /**
   * Starts a lazy filtering pipeline, downgrading iterator capabilities to `IForwardIterator`.
   */
  filter<S extends T>(predicate: (value: T, index: number) => value is S): ILazyPipeline<S, IForwardIterator<S>>;
  filter(predicate: (value: T, index: number) => boolean): ILazyPipeline<T, IForwardIterator<T>>;

  /**
   * Starts a zero-copy lazy slice pipeline over logical `[start, end)`, preserving O(1) random access.
   */
  slice(start?: number, end?: number): ILazyPipeline<T, IRandomAccessIterator<T>>;

  /**
   * Creates an independent structural copy of this queue preserving logical element order,
   * `capacity`, and `maxCapacity`.
   */
  clone(): IStdRingQueue<T>;

  /**
   * Returns an isolated shallow copy of the elements in logical order as a native JS array.
   */
  toArray(): T[];
  join(separator?: string): string;
  toString(): string;
  toJSON(): T[];
  valueOf(): T[];
}

/**
 * Double-ended queue (deque) contract backed by a circular buffer.
 * Extends `IStdRingQueue<T>` with O(1) front insertion, back removal, and cyclic rotations.
 */
export interface IStdRingDeque<T> extends IStdRingQueue<T> {
  /**
   * Prepends one or more elements to the front of the deque in amortized O(1) time.
   * When multiple items are passed, they are prepended such that the first argument becomes the new `front`.
   * @throws {RangeError} If prepending exceeds `maxCapacity`.
   * @returns `this` for fluent chaining.
   */
  pushFront(...items: T[]): this;

  /**
   * Attempts to prepend a single element to the front without exceeding `maxCapacity`.
   * @returns `true` if the element was added; `false` if the deque is full.
   */
  tryPushFront(item: T): boolean;

  /**
   * Prepends a single element to the front in O(1) time.
   * If `length === maxCapacity`, overwrites and evicts the newest (`back`) element.
   * @returns `this` for fluent chaining.
   */
  pushFrontOverwrite(item: T): this;

  /**
   * Removes and returns the last (`back`) element in O(1) time, or `undefined` if empty.
   */
  popBack(): T | undefined;

  /**
   * Rotates elements left by `k` positions in-place (`front` moves toward `back`).
   * Runs in O(1) time when the buffer is completely full, and O(min(k, length - k)) otherwise.
   * @returns `this` for fluent chaining.
   */
  rotateLeft(k: number): this;

  /**
   * Rotates elements right by `k` positions in-place (`back` moves toward `front`).
   * Runs in O(1) time when the buffer is completely full, and O(min(k, length - k)) otherwise.
   * @returns `this` for fluent chaining.
   */
  rotateRight(k: number): this;

  clone(): IStdRingDeque<T>;
}
