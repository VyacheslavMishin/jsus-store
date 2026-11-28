import type {
  IForwardIterator,
  IRandomAccessIterator,
  IExtendable
} from '../../core';
import type { ILazyPipeline } from '../../pipeline';

/**
 * Dynamic contiguous array container with O(1) random access,
 * negative index resolution, transactional bulk extension, and lazy evaluation pipelines.
 */
export interface IStdArray<T> extends Iterable<T>, IExtendable<T> {
  readonly front: T | undefined;
  readonly back: T | undefined;
  readonly length: number;
  readonly isEmpty: boolean;

  /**
   * Returns the element at `index` in O(1) time.
   * Supports negative indices resolved from the end of the array; truncates fractional numbers.
   */
  at(index: number): T | undefined;

  /**
   * Returns the element at `index` in O(1) time without bounds checking or negative index resolution.
   * @remarks Caller must guarantee `0 <= index < length` and that `index` is an integer.
   */
  unsafeAt(index: number): T;

  /**
   * Writes `value` at `index` in O(1) time without bounds checking or negative index resolution.
   * @remarks Caller must guarantee `0 <= index <= length` and that `index` is an integer.
   * Writing at `index === length` appends to the end without creating sparse holes.
   */
  unsafeSet(index: number, value: T): void;

  /**
   * Appends one or more elements to the end of the array in amortized O(1) time.
   * @returns `this` for fluent chaining.
   */
  push(...items: T[]): this;

  /**
   * Removes and returns the last element in O(1) time, or `undefined` if empty.
   */
  pop(): T | undefined;

  /**
   * Truncates the array to `newLength` elements in O(1) time if `0 <= newLength < length`.
   * Ignores negative, non-finite, or non-shrinking values so no sparse holes are introduced.
   */
  truncate(newLength: number): void;

  /**
   * Inserts `item` at `index` in O(N) time, shifting subsequent elements right.
   * Clamps out-of-bounds indices to `[0, length]`; ignores `NaN`.
   * @returns `this` for fluent chaining.
   */
  insert(index: number, item: T): this;

  /**
   * Removes and returns the element at `index` in O(N) time (O(1) when erasing the last element).
   */
  erase(index: number): T | undefined;

  /**
   * Removes all elements from the array in O(1) time.
   */
  clear(): void;

  /**
   * Creates a forward random-access iterator (`direction = 1`) over the backing buffer.
   */
  randomAccess(): IRandomAccessIterator<T>;

  /**
   * Creates a reverse random-access iterator (`direction = -1`) traversing from tail to head.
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
   * Starts a zero-copy lazy slice pipeline over `[start, end)`, preserving O(1) random access.
   */
  slice(start?: number, end?: number): ILazyPipeline<T, IRandomAccessIterator<T>>;

  /**
   * Creates an independent structural copy of this array.
   */
  clone(): IStdArray<T>;

  /**
   * Returns an isolated shallow copy of the underlying elements as a native JS array.
   */
  toArray(): T[];
  join(separator?: string): string;
  toString(): string;
  toJSON(): T[];
  valueOf(): T[];
}