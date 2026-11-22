import type { Comparator } from '../../core';
import { defaultComparator } from './comparators';
import {
  INSERTION_SORT_THRESHOLD,
  assertValidNthIndex,
  contiguousInsertionSort,
  contiguousSiftDown,
  extractContiguousBuffer,
  isRingView,
  maxIntroDepth,
  ringInsertionSort,
  ringSiftDown
} from './internal';
import type { MutableSequence } from './types';

/**
 * Partially reorders elements of `target` in-place in average O(N) time (Introselect)
 * so that the element at logical index `nth` is the exact element that would occupy
 * that position if the entire sequence were sorted.
 *
 * All elements in `[0, nth)` are less than or equal to `target[nth]`, and all elements
 * in `(nth, length)` are greater than or equal to `target[nth]`.
 *
 * @param target Mutable sequence (`T[]`, `StdArray<T>`, or `StdRingDeque<T>`).
 * @param nth Zero-based target order index in `[0, length - 1]`.
 * @param comparator Optional three-way comparator; defaults to standard `<` / `>` ordering.
 * @throws {RangeError} If `nth` is not an integer within `[0, length - 1]`.
 */
export function nthElement<T>(
  target: MutableSequence<T>,
  nth: number,
  comparator: Comparator<T> = defaultComparator
): void {
  if (Array.isArray(target)) {
    assertValidNthIndex(nth, target.length);
    if (target.length > 1) {
      _nthElementContiguous(target, nth, comparator);
    }
    return;
  }

  if (isRingView(target)) {
    assertValidNthIndex(nth, target._size);
    if (target._size > 1) {
      _nthElementRing(target._buffer, target._head, target._size, target._mask, nth, comparator);
    }
    return;
  }

  const buf = extractContiguousBuffer(target);
  assertValidNthIndex(nth, buf.length);
  if (buf.length > 1) {
    _nthElementContiguous(buf, nth, comparator);
  }
}

function _nthElementContiguous<T>(
  buf: T[],
  nth: number,
  cmp: Comparator<T>
): void {
  let left = 0;
  let right = buf.length - 1;
  let depthLimit = maxIntroDepth(buf.length);

  while (right - left > INSERTION_SORT_THRESHOLD) {
    if (depthLimit === 0) {
      _contiguousHeapSortRange(buf, left, right, cmp);
      return;
    }
    depthLimit--;

    const mid = left + ((right - left) >>> 1);
    const pivot = _medianOfThreeContiguous(buf, left, mid, right, cmp);

    let i = left;
    let j = right;
    while (true) {
      while (cmp(buf[i], pivot) < 0) {
        i++;
      }
      while (cmp(buf[j], pivot) > 0) {
        j--;
      }
      if (i >= j) {
        break;
      }
      const tmp = buf[i];
      buf[i] = buf[j];
      buf[j] = tmp;
      i++;
      j--;
    }

    if (nth <= j) {
      right = j;
    } else {
      left = j + 1;
    }
  }

  contiguousInsertionSort(buf, left, right, cmp);
}

function _medianOfThreeContiguous<T>(
  buf: T[],
  a: number,
  b: number,
  c: number,
  cmp: Comparator<T>
): T {
  const va = buf[a];
  const vb = buf[b];
  const vc = buf[c];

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

function _contiguousHeapSortRange<T>(
  buf: T[],
  left: number,
  right: number,
  cmp: Comparator<T>
): void {
  const count = right - left + 1;
  for (let i = (count >>> 1) - 1; i >= 0; i--) {
    contiguousSiftDown(buf, left, i, count, cmp);
  }
  for (let end = count - 1; end > 0; end--) {
    const tmp = buf[left];
    buf[left] = buf[left + end];
    buf[left + end] = tmp;
    contiguousSiftDown(buf, left, 0, end, cmp);
  }
}

function _nthElementRing<T>(
  buf: T[],
  head: number,
  size: number,
  mask: number,
  nth: number,
  cmp: Comparator<T>
): void {
  let left = 0;
  let right = size - 1;
  let depthLimit = maxIntroDepth(size);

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

    if (nth <= j) {
      right = j;
    } else {
      left = j + 1;
    }
  }

  ringInsertionSort(buf, head, mask, left, right, cmp);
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