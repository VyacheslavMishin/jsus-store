import type { Comparator, IRandomAccessIterator } from '../../core';

/**
 * Structural contract for containers capable of producing an O(1) random-access iterator
 * (such as `StdArray` and `StdRingDeque`).
 */
export interface IRandomAccessIterable<T> {
  randomAccessIter(): IRandomAccessIterator<T>;
}

/**
 * Unified zero-allocation input accepted by binary search algorithms:
 * - A native JS array (`readonly T[]`), evaluated via direct index access with zero wrapper overhead.
 * - Any random-access container (`IRandomAccessIterable<T>`, e.g. `StdArray`, `StdRingDeque`).
 * - A standalone `IRandomAccessIterator<T>` (e.g. `StringUtf16RandomAccessIterator`, `reverseIter()`, or a filter-free `StdLazyPipeline` iterator).
 */
export type BinarySearchSource<T> =
  | readonly T[]
  | IRandomAccessIterable<T>
  | IRandomAccessIterator<T>;

/**
 * Monotonic predicate used by `partitionPoint`.
 * Must return `true` for all elements in the left prefix and `false` for all elements in the right suffix.
 */
export type PartitionPredicate<T> = (value: T, index: number) => boolean;

/**
 * Public contract of the binary search algorithm suite.
 * All operations execute in O(log N) comparisons with zero heap allocations.
 */
export interface IBinarySearchAlgorithms {
  /**
   * Finds the first logical index `i` in `[0, length]` such that `comparator(elementAt(i), target) >= 0`
   * (the first element greater than or equal to `target`, or `length` if all elements are strictly less).
   *
   * @param source Sorted random-access sequence (`readonly T[]`, `IRandomAccessIterable<T>`, or `IRandomAccessIterator<T>`).
   * @param target Value to locate the lower insertion bound for.
   * @param comparator Optional three-way comparator; defaults to standard `<` / `>` ordering.
   * @returns Logical index in `[0, length]`. Resets iterator state upon completion when an iterator is passed.
   */
  lowerBound<T>(
    source: BinarySearchSource<T>,
    target: T,
    comparator?: Comparator<T>
  ): number;

  /**
   * Finds the first logical index `i` in `[0, length]` such that `comparator(elementAt(i), target) > 0`
   * (the first element strictly greater than `target`, or `length` if all elements are less than or equal).
   *
   * @param source Sorted random-access sequence (`readonly T[]`, `IRandomAccessIterable<T>`, or `IRandomAccessIterator<T>`).
   * @param target Value to locate the upper insertion bound for.
   * @param comparator Optional three-way comparator; defaults to standard `<` / `>` ordering.
   * @returns Logical index in `[0, length]`. Resets iterator state upon completion when an iterator is passed.
   */
  upperBound<T>(
    source: BinarySearchSource<T>,
    target: T,
    comparator?: Comparator<T>
  ): number;

  /**
   * Searches a sorted sequence for `target` in O(log N) comparisons.
   * When duplicates exist, deterministically returns the logical index of the **first** occurrence (`lowerBound`).
   *
   * @param source Sorted random-access sequence (`readonly T[]`, `IRandomAccessIterable<T>`, or `IRandomAccessIterator<T>`).
   * @param target Value to search for.
   * @param comparator Optional three-way comparator; defaults to standard `<` / `>` ordering.
   * @returns Logical index in `[0, length - 1]` if found, or `-1` if absent.
   */
  binarySearch<T>(
    source: BinarySearchSource<T>,
    target: T,
    comparator?: Comparator<T>
  ): number;

  /**
   * Computes the half-open range `[lower, upper)` of all elements equal to `target` in O(log N) comparisons.
   *
   * @param source Sorted random-access sequence (`readonly T[]`, `IRandomAccessIterable<T>`, or `IRandomAccessIterator<T>`).
   * @param target Value whose matching range should be located.
   * @param comparator Optional three-way comparator; defaults to standard `<` / `>` ordering.
   * @param out Optional reusable `[number, number]` tuple written in-place for zero-allocation calls.
   * @returns `[lower, upper]` tuple where `lower = lowerBound` and `upper = upperBound`.
   */
  equalRange<T>(
    source: BinarySearchSource<T>,
    target: T,
    comparator?: Comparator<T>,
    out?: [number, number]
  ): [number, number];

  /**
   * Finds the partition boundary in a partitioned sequence where `predicate` transitions from `true` to `false`.
   * Returns the first logical index `i` in `[0, length]` where `predicate(elementAt(i), i)` is `false`
   * (or `length` if `predicate` holds for all elements).
   *
   * @param source Partitioned random-access sequence (`readonly T[]`, `IRandomAccessIterable<T>`, or `IRandomAccessIterator<T>`).
   * @param predicate Monotonic predicate returning `true` for the prefix and `false` for the suffix.
   * @returns Logical partition index in `[0, length]`.
   */
  partitionPoint<T>(
    source: BinarySearchSource<T>,
    predicate: PartitionPredicate<T>
  ): number;
}
