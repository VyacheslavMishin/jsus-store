import type { Comparator } from '../../core';
import type {StdRingDeque} from "../../containers/ring-queue";
import type {StdArray} from "../../containers/array";

/**
 * Mutable random-access sequence supported by in-place partitioning and sorting algorithms:
 * - A mutable native JS array (`T[]`), excluding `readonly T[]` at compile time.
 * - A contiguous dynamic `StdArray<T>`.
 * - A circular `StdRingDeque<T>`.
 */
export type MutableSequence<T> = T[] | StdArray<T> | StdRingDeque<T>;

/**
 * Predicate used by in-place `partition`.
 * Returns `true` for elements that belong in the left prefix and `false` for the right suffix.
 */
export type PartitionPredicate<T> = (value: T, index: number) => boolean;

/**
 * Public contract of the sorting and order-statistics algorithm suite.
 * All operations mutate the target sequence in-place with zero heap allocations.
 */
export interface ISortingAlgorithms {
  /**
   * Reorders elements in-place in O(N) time so that all elements satisfying `predicate`
   * precede all elements that do not.
   *
   * @param target Mutable sequence (`T[]`, `StdArray<T>`, or `StdRingDeque<T>`).
   * @param predicate Predicate evaluated on each element.
   * @returns Logical boundary index `i` in `[0, length]` where the right (`false`) partition begins.
   */
  partition<T>(
    target: MutableSequence<T>,
    predicate: PartitionPredicate<T>
  ): number;

  /**
   * Partially reorders elements in-place in average O(N) time (Introselect) such that:
   * - `target[nth]` contains the exact element that would occupy index `nth` if fully sorted.
   * - Every element in `[0, nth)` is less than or equal to `target[nth]`.
   * - Every element in `(nth, length)` is greater than or equal to `target[nth]`.
   *
   * @param target Mutable non-empty sequence (`T[]`, `StdArray<T>`, or `StdRingDeque<T>`).
   * @param nth Zero-based target order index in `[0, length - 1]`.
   * @param comparator Optional three-way comparator; defaults to standard `<` / `>` ordering.
   * @throws {RangeError} If `nth` is not an integer within `[0, length - 1]`.
   */
  nthElement<T>(
    target: MutableSequence<T>,
    nth: number,
    comparator?: Comparator<T>
  ): void;

  /**
   * Reorders elements in-place in O(N log k) time so that the smallest `k` elements
   * are placed in sorted order at indices `[0, k)`. The order of the remaining `[k, length)`
   * elements is unspecified.
   *
   * @param target Mutable sequence (`T[]`, `StdArray<T>`, or `StdRingDeque<T>`).
   * @param k Number of smallest elements to sort into `[0, k)` (`0 <= k <= length`).
   * @param comparator Optional three-way comparator; defaults to standard `<` / `>` ordering.
   * @throws {RangeError} If `k` is not an integer within `[0, length]`.
   */
  partialSort<T>(
    target: MutableSequence<T>,
    k: number,
    comparator?: Comparator<T>
  ): void;

  /**
   * Sorts all elements of `target` in-place in O(N log N) worst-case time:
   * - Uses V8 native Timsort for contiguous arrays (`T[]` and `StdArray<T>`).
   * - Uses zero-allocation Introsort (Quicksort + Heapsort + Insertion Sort) for `StdRingDeque<T>`.
   *
   * @param target Mutable sequence (`T[]`, `StdArray<T>`, or `StdRingDeque<T>`).
   * @param comparator Optional three-way comparator; defaults to standard `<` / `>` ordering.
   */
  sort<T>(
    target: MutableSequence<T>,
    comparator?: Comparator<T>
  ): void;
}
