import { extractContiguousBuffer, isRingView } from './internal';
import type { MutableSequence, PartitionPredicate } from './types';

/**
 * Reorders elements of `target` in-place in O(N) time so that all elements satisfying
 * `predicate` precede all elements that do not.
 *
 * @param target Mutable sequence (`T[]`, `StdArray<T>`, or `StdRingDeque<T>`).
 * @param predicate Predicate evaluated on `(value, index)` for each element.
 * @returns Logical boundary index `i` in `[0, length]` where the right (`false`) partition begins.
 */
export function partition<T>(
  target: MutableSequence<T>,
  predicate: PartitionPredicate<T>
): number {
  if (Array.isArray(target)) {
    return _partitionContiguous(target, predicate);
  }
  if (isRingView(target)) {
    return _partitionRing(target._buffer, target._head, target._size, target._mask, predicate);
  }
  return _partitionContiguous(extractContiguousBuffer(target), predicate);
}

function _partitionContiguous<T>(
  buf: T[],
  predicate: PartitionPredicate<T>
): number {
  let left = 0;
  let right = buf.length - 1;

  while (left <= right) {
    while (left <= right && predicate(buf[left], left)) {
      left++;
    }
    while (left <= right && !predicate(buf[right], right)) {
      right--;
    }
    if (left < right) {
      const tmp = buf[left];
      buf[left] = buf[right];
      buf[right] = tmp;
      left++;
      right--;
    }
  }

  return left;
}

function _partitionRing<T>(
  buf: T[],
  head: number,
  size: number,
  mask: number,
  predicate: PartitionPredicate<T>
): number {
  let left = 0;
  let right = size - 1;

  while (left <= right) {
    while (left <= right && predicate(buf[(head + left) & mask], left)) {
      left++;
    }
    while (left <= right && !predicate(buf[(head + right) & mask], right)) {
      right--;
    }
    if (left < right) {
      const leftPhys = (head + left) & mask;
      const rightPhys = (head + right) & mask;
      const tmp = buf[leftPhys];
      buf[leftPhys] = buf[rightPhys];
      buf[rightPhys] = tmp;
      left++;
      right--;
    }
  }

  return left;
}
