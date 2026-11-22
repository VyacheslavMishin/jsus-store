import type { Comparator } from '../../core';
import { defaultComparator } from './comparators';
import {
  assertValidPartialCount,
  contiguousSiftDown,
  extractContiguousBuffer,
  isRingView,
  ringSiftDown
} from './internal';
import type { MutableSequence } from './types';

/**
 * Reorders elements of `target` in-place in O(N log k) time so that the smallest `k`
 * elements are placed in sorted order at logical indices `[0, k)`.
 *
 * The relative order of the remaining `[k, length)` elements is unspecified.
 *
 * @param target Mutable sequence (`T[]`, `StdArray<T>`, or `StdRingDeque<T>`).
 * @param k Number of smallest elements to sort into `[0, k)` (`0 <= k <= length`).
 * @param comparator Optional three-way comparator; defaults to standard `<` / `>` ordering.
 * @throws {RangeError} If `k` is not an integer within `[0, length]`.
 */
export function partialSort<T>(
  target: MutableSequence<T>,
  k: number,
  comparator: Comparator<T> = defaultComparator
): void {
  if (Array.isArray(target)) {
    assertValidPartialCount(k, target.length);
    if (k > 0 && target.length > 1) {
      _partialSortContiguous(target, k, comparator);
    }
    return;
  }

  if (isRingView(target)) {
    assertValidPartialCount(k, target._size);
    if (k > 0 && target._size > 1) {
      _partialSortRing(target._buffer, target._head, target._size, target._mask, k, comparator);
    }
    return;
  }

  const buf = extractContiguousBuffer(target);
  assertValidPartialCount(k, buf.length);
  if (k > 0 && buf.length > 1) {
    _partialSortContiguous(buf, k, comparator);
  }
}

function _partialSortContiguous<T>(
  buf: T[],
  k: number,
  cmp: Comparator<T>
): void {
  const len = buf.length;

  for (let i = (k >>> 1) - 1; i >= 0; i--) {
    contiguousSiftDown(buf, 0, i, k, cmp);
  }

  for (let i = k; i < len; i++) {
    if (cmp(buf[i], buf[0]) < 0) {
      const tmp = buf[0];
      buf[0] = buf[i];
      buf[i] = tmp;
      contiguousSiftDown(buf, 0, 0, k, cmp);
    }
  }

  for (let end = k - 1; end > 0; end--) {
    const tmp = buf[0];
    buf[0] = buf[end];
    buf[end] = tmp;
    contiguousSiftDown(buf, 0, 0, end, cmp);
  }
}

function _partialSortRing<T>(
  buf: T[],
  head: number,
  size: number,
  mask: number,
  k: number,
  cmp: Comparator<T>
): void {
  for (let i = (k >>> 1) - 1; i >= 0; i--) {
    ringSiftDown(buf, head, mask, 0, i, k, cmp);
  }

  for (let i = k; i < size; i++) {
    const candPhys = (head + i) & mask;
    if (cmp(buf[candPhys], buf[head]) < 0) {
      const tmp = buf[head];
      buf[head] = buf[candPhys];
      buf[candPhys] = tmp;
      ringSiftDown(buf, head, mask, 0, 0, k, cmp);
    }
  }

  for (let end = k - 1; end > 0; end--) {
    const endPhys = (head + end) & mask;
    const tmp = buf[head];
    buf[head] = buf[endPhys];
    buf[endPhys] = tmp;
    ringSiftDown(buf, head, mask, 0, 0, end, cmp);
  }
}
