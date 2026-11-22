import type { Comparator } from '../../core';
import { defaultComparator } from './comparators';
import {
  INSERTION_SORT_THRESHOLD,
  extractContiguousBuffer,
  isRingView,
  maxIntroDepth,
  ringInsertionSort,
  ringSiftDown
} from './internal';
import type { MutableSequence } from './types';

/**
 * Sorts all elements of `target` in-place in O(N log N) worst-case time:
 * - Delegates contiguous sequences (`T[]` and `StdArray<T>`) to V8's native Timsort.
 * - Executes a zero-allocation in-place Introsort (Quicksort + Heapsort + Insertion Sort)
 *   directly over the circular buffer of `StdRingDeque<T>`.
 *
 * @param target Mutable sequence (`T[]`, `StdArray<T>`, or `StdRingDeque<T>`).
 * @param comparator Optional three-way comparator; defaults to standard `<` / `>` ordering.
 */
export function sort<T>(
  target: MutableSequence<T>,
  comparator: Comparator<T> = defaultComparator
): void {
  if (Array.isArray(target)) {
    if (target.length > 1) {
      target.sort(comparator);
    }
    return;
  }

  if (isRingView(target)) {
    const size = target._size;
    if (size > 1) {
      _ringIntroSort(
        target._buffer,
        target._head,
        target._mask,
        0,
        size - 1,
        maxIntroDepth(size),
        comparator
      );
    }
    return;
  }

  const buf = extractContiguousBuffer(target);
  if (buf.length > 1) {
    buf.sort(comparator);
  }
}

function _ringIntroSort<T>(
  buf: T[],
  head: number,
  mask: number,
  left: number,
  right: number,
  depthLimit: number,
  cmp: Comparator<T>
): void {
  while (right - left > INSERTION_SORT_THRESHOLD) {
    if (depthLimit === 0) {
      _ringHeapSortRange(buf, head, mask, left, right, cmp);
      return;
    }
    depthLimit--;

    const mid = left + ((right - left) >>> 1);
    const pivot = _medianOfThreeRing(buf, head, mask, left, mid, right, cmp);

    let i = left;
    let j = right;
    while (true) {
      while (cmp(buf[(head + i) & mask], pivot) < 0) {
        i++;
      }
      while (cmp(buf[(head + j) & mask], pivot) > 0) {
        j--;
      }
      if (i >= j) {
        break;
      }
      const leftPhys = (head + i) & mask;
      const rightPhys = (head + j) & mask;
      const tmp = buf[leftPhys];
      buf[leftPhys] = buf[rightPhys];
      buf[rightPhys] = tmp;
      i++;
      j--;
    }

    if (j - left < right - j) {
      if (left < j) {
        _ringIntroSort(buf, head, mask, left, j, depthLimit, cmp);
      }
      left = j + 1;
    } else {
      if (j + 1 < right) {
        _ringIntroSort(buf, head, mask, j + 1, right, depthLimit, cmp);
      }
      right = j;
    }
  }

  if (left < right) {
    ringInsertionSort(buf, head, mask, left, right, cmp);
  }
}

function _medianOfThreeRing<T>(
  buf: T[],
  head: number,
  mask: number,
  a: number,
  b: number,
  c: number,
  cmp: Comparator<T>
): T {
  const va = buf[(head + a) & mask];
  const vb = buf[(head + b) & mask];
  const vc = buf[(head + c) & mask];

  if (cmp(va, vb) < 0) {
    if (cmp(vb, vc) < 0) {
      return vb;
    }
    return cmp(va, vc) < 0 ? vc : va;
  }
  if (cmp(va, vc) < 0) {
    return va;
  }
  return cmp(vb, vc) < 0 ? vc : vb;
}

function _ringHeapSortRange<T>(
  buf: T[],
  head: number,
  mask: number,
  left: number,
  right: number,
  cmp: Comparator<T>
): void {
  const count = right - left + 1;
  for (let i = (count >>> 1) - 1; i >= 0; i--) {
    ringSiftDown(buf, head, mask, left, i, count, cmp);
  }
  for (let end = count - 1; end > 0; end--) {
    const rootPhys = (head + left) & mask;
    const endPhys = (head + left + end) & mask;
    const tmp = buf[rootPhys];
    buf[rootPhys] = buf[endPhys];
    buf[endPhys] = tmp;
    ringSiftDown(buf, head, mask, left, 0, end, cmp);
  }
}
