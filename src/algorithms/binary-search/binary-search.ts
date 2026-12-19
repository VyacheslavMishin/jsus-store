import { IteratorKind } from '../../core';
import type { Comparator, IRandomAccessIterator } from '../../core';
import type {
  BinarySearchSource,
  IRandomAccessIterable,
  PartitionPredicate
} from './interfaces';
import {StdError} from "../../errors";

function defaultComparator<T>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isRandomAccessIterable<T>(
  source: BinarySearchSource<T>
): source is IRandomAccessIterable<T> {
  return typeof (source as IRandomAccessIterable<T>).randomAccess === 'function';
}

function isReadonlyArray<T>(source: BinarySearchSource<T>): source is readonly T[] {
  return Array.isArray(source);
}


function resolveIterator<T>(
  source: IRandomAccessIterable<T> | IRandomAccessIterator<T>
): IRandomAccessIterator<T> {
  const iter = isRandomAccessIterable(source) ? source.randomAccess() : source;
  if (iter.kind !== IteratorKind.RandomAccess) {
    throw new StdError<'ERR_INVALID_TYPE', { readonly actualKind: number }>(
      'Binary search requires a RandomAccess iterator.',
      {
        code: 'ERR_INVALID_TYPE',
        context: { actualKind: iter.kind },
      }
    );
  }
  return iter;
}

/**
 * Resolves the logical element count of an `IRandomAccessIterator` in O(1) time
 * via `seek(-1)`, falling back to O(log N) exponential galloping when the iterator
 * represents an unbounded pipeline window (`windowLength === Infinity`).
 */
function resolveLength<T>(iter: IRandomAccessIterator<T>): number {
  const tailStep = iter.seek(-1).next();
  if (!tailStep.done) {
    // For forward iterators (`direction === 1`), `iter.index` was incremented by `next()`,
    // so `iter.index` equals `lastPhysicalIndex + 1 === length`.
    // For reverse iterators (`direction === -1`), `seek(-1)` positioned at `length - 1`,
    // and `next()` decremented `iter.index` to `length - 2`, so `length === iter.index + 2`.
    return iter.direction === 1 ? iter.index : iter.index + 2;
  }

  // Either the sequence is empty or `seek(-1)` failed due to an unbounded pipeline (`_end === Infinity`).
  if (iter.seek(0).next().done) {
    return 0;
  }

  let bound = 1;
  while (!iter.seek(bound).next().done) {
    bound <<= 1;
  }

  let low = bound >> 1;
  let high = bound;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (iter.seek(mid).next().done) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }

  return low;
}

/**
 * Reads the element at `logicalIndex` in `[0, length - 1]`, accounting for `iter.direction`.
 */
function readAt<T>(
  iter: IRandomAccessIterator<T>,
  logicalIndex: number,
  length: number,
  isReverse: boolean
): T {
  const targetIndex = isReverse ? length - 1 - logicalIndex : logicalIndex;
  return iter.seek(targetIndex).next().value as T;
}


/**
 * Finds the first logical index `i` in `[0, length]` such that `comparator(elementAt(i), target) >= 0`.
 */
export function lowerBound<T>(
  source: BinarySearchSource<T>,
  target: T,
  comparator: Comparator<T> = defaultComparator
): number {
  if (isReadonlyArray(source)) {
    const arr = source as readonly T[];
    let low = 0;
    let high = arr.length;

    while (low < high) {
      const mid = (low + high) >>> 1;
      if (comparator(arr[mid], target) < 0) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return low;
  }

  const iter = resolveIterator(source);
  const length = resolveLength(iter);
  let low = 0;
  let high = length;
  const isReverse = iter.direction === -1;

  while (low < high) {
    const mid = (low + high) >>> 1;
    if (comparator(readAt(iter, mid, length, isReverse), target) < 0) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  iter.reset();
  return low;
}

/**
 * Finds the first logical index `i` in `[0, length]` such that `comparator(elementAt(i), target) > 0`.
 */
export function upperBound<T>(
  source: BinarySearchSource<T>,
  target: T,
  comparator: Comparator<T> = defaultComparator
): number {
  if (isReadonlyArray(source)) {
    const arr = source as readonly T[];
    let low = 0;
    let high = arr.length;

    while (low < high) {
      const mid = (low + high) >>> 1;
      if (comparator(arr[mid], target) <= 0) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return low;
  }

  const iter = resolveIterator(source);
  const length = resolveLength(iter);
  let low = 0;
  let high = length;
  const isReverse = iter.direction === -1;

  while (low < high) {
    const mid = (low + high) >>> 1;
    if (comparator(readAt(iter, mid, length, isReverse), target) <= 0) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  iter.reset();
  return low;
}


/**
 * Searches a sorted sequence for `target` in O(log N) comparisons.
 * Deterministically returns the logical index of the first occurrence, or `-1` if not found.
 */
export function binarySearch<T>(
  source: BinarySearchSource<T>,
  target: T,
  comparator: Comparator<T> = defaultComparator
): number {
  if (isReadonlyArray(source)) {
    const len = source.length;
    let low = 0;
    let high = len;

    while (low < high) {
      const mid = (low + high) >>> 1;
      if (comparator(source[mid] as T, target) < 0) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return low < len && comparator(source[low] as T, target) === 0 ? low : -1;
  }

  const iter = isRandomAccessIterable(source) ? source.randomAccess() : source;
  const length = resolveLength(iter);
  const isReverse = iter.direction === -1;

  let low = 0;
  let high = length;

  while (low < high) {
    const mid = (low + high) >>> 1;
    const value = readAt(iter, mid, length, isReverse);
    if (comparator(value, target) < 0) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  let result = -1;
  if (low < length) {
    const candidate = readAt(iter, low, length, isReverse);
    if (comparator(candidate, target) === 0) {
      result = low;
    }
  }

  iter.reset();
  return result;
}

/**
 * Computes the half-open range `[lower, upper)` of all elements equal to `target` in O(log N) comparisons.
 */
export function equalRange<T>(
  source: BinarySearchSource<T>,
  target: T,
  comparator: Comparator<T> = defaultComparator,
  out?: [number, number]
): [number, number] {
  if (isReadonlyArray(source)) {
    const len = source.length;
    let low = 0;
    let high = len;

    while (low < high) {
      const mid = (low + high) >>> 1;
      if (comparator(source[mid] as T, target) < 0) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    const lower = low;
    high = len;

    while (low < high) {
      const mid = (low + high) >>> 1;
      if (comparator(source[mid] as T, target) <= 0) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    if (out !== undefined) {
      out[0] = lower;
      out[1] = low;
      return out;
    }

    return [lower, low];
  }

  const iter = isRandomAccessIterable(source) ? source.randomAccess() : source;
  const length = resolveLength(iter);
  const isReverse = iter.direction === -1;

  let low = 0;
  let high = length;

  while (low < high) {
    const mid = (low + high) >>> 1;
    const value = readAt(iter, mid, length, isReverse);
    if (comparator(value, target) < 0) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  const lower = low;
  high = length;

  while (low < high) {
    const mid = (low + high) >>> 1;
    const value = readAt(iter, mid, length, isReverse);
    if (comparator(value, target) <= 0) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  iter.reset();

  if (out !== undefined) {
    out[0] = lower;
    out[1] = low;
    return out;
  }

  return [lower, low];
}

/**
 * Finds the partition boundary in a partitioned sequence where `predicate` transitions from `true` to `false`.
 */
export function partitionPoint<T>(
  source: BinarySearchSource<T>,
  predicate: PartitionPredicate<T>
): number {
  if (isReadonlyArray(source)) {
    let low = 0;
    let high = source.length;

    while (low < high) {
      const mid = (low + high) >>> 1;
      if (predicate(source[mid] as T, mid)) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return low;
  }

  const iter = isRandomAccessIterable(source) ? source.randomAccess() : source;
  const length = resolveLength(iter);
  const isReverse = iter.direction === -1;

  let low = 0;
  let high = length;

  while (low < high) {
    const mid = (low + high) >>> 1;
    const value = readAt(iter, mid, length, isReverse);
    if (predicate(value, mid)) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  iter.reset();
  return low;
}
