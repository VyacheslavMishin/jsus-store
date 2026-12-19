import type { Comparator } from '../../core';
import type { MutableSequence } from './types';
import {StdError} from "../../errors";

/**
 * Subarray length threshold below which Introsort and Introselect
 * switch to cache-friendly in-place Insertion Sort.
 */
export const INSERTION_SORT_THRESHOLD = 16;

/**
 * Structural internal layout of `StdArray<T>` without importing the container class.
 * Preserves 100% tree-shaking when only native arrays are sorted.
 */
export interface IContiguousView<T> {
  readonly _buffer: T[];
}

/**
 * Structural internal layout of `StdRingDeque<T>` without importing the container class.
 */
export interface IRingView<T> {
  readonly _buffer: T[];
  readonly _head: number;
  readonly _size: number;
  readonly _mask: number;
}

/**
 * Computes the Introsort / Introselect recursion depth budget `2 * floor(log2(length))`
 * using 32-bit integer bit-twiddling with zero floating-point overhead.
 */
export function maxIntroDepth(length: number): number {
  return length <= 1 ? 0 : (31 - Math.clz32(length)) << 1;
}

/**
 * Checks whether `target` exposes the circular buffer layout of `StdRingDeque<T>`
 * via direct property load (`!== undefined`) to leverage V8 Inline Caches without prototype walks.
 */
export function isRingView<T>(target: MutableSequence<T>): target is MutableSequence<T> & IRingView<T> {
  const candidate = target as unknown as Partial<IRingView<T>>;
  return candidate._mask !== undefined && candidate._buffer !== undefined;
}

/**
 * Extracts the backing contiguous `T[]` from `StdArray<T>` or throws a `TypeError`
 * if an unsupported runtime object was passed from untyped JavaScript.
 */
export function extractContiguousBuffer<T>(target: MutableSequence<T>): T[] {
  const candidate = target as unknown as Partial<IContiguousView<T>>;
  if (candidate._buffer !== undefined && Array.isArray(candidate._buffer)) {
    return candidate._buffer;
  }
  throw new StdError<'ERR_INVALID_TYPE'>(
    'Expected a mutable Array, StdArray, or StdRingDeque as target sequence',
    { code: 'ERR_INVALID_TYPE' }
  );
}

/**
 * Validates that `nth` is a safe integer within `[0, length - 1]`.
 * @throws {StdError} When `length === 0` or `nth` is out of bounds / non-integer.
 */
export function assertValidNthIndex(nth: number, length: number): void {
  if (!Number.isInteger(nth) || nth < 0 || nth >= length) {
    throw new StdError<
      'ERR_EMPTY_CONTAINER' | 'ERR_OUT_OF_BOUNDS',
      { readonly nth: number; readonly length: number }
    >(
      length === 0
        ? `nthElement cannot select index ${nth} from an empty sequence`
        : `nth index ${nth} is out of bounds for sequence of length ${length}`,
      {
        code: length === 0 ? 'ERR_EMPTY_CONTAINER' : 'ERR_OUT_OF_BOUNDS',
        context: { nth, length },
      }
    );
  }
}

/**
 * Validates that `k` is a safe integer within `[0, length]`.
 * @throws {StdError} When `k` is out of bounds or non-integer.
 */
export function assertValidPartialCount(k: number, length: number): void {
  if (!Number.isInteger(k) || k < 0 || k > length) {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly k: number; readonly length: number }>(
      `partialSort count k=${k} is out of bounds for sequence of length ${length}`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { k, length },
      }
    );
  }
}

/**
 * In-place insertion sort over contiguous range `[left, right]` (inclusive).
 */
export function contiguousInsertionSort<T>(
  buf: T[],
  left: number,
  right: number,
  cmp: Comparator<T>
): void {
  for (let i = left + 1; i <= right; i++) {
    const current = buf[i];
    let j = i - 1;
    while (j >= left && cmp(buf[j], current) > 0) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = current;
  }
}

/**
 * Restores the max-heap property for a subtree rooted at relative offset `root`
 * within contiguous subrange `[base, base + count)`.
 */
export function contiguousSiftDown<T>(
  buf: T[],
  base: number,
  root: number,
  count: number,
  cmp: Comparator<T>
): void {
  const value = buf[base + root];
  let idx = root;
  const half = count >>> 1;

  while (idx < half) {
    let child = (idx << 1) + 1;
    const right = child + 1;
    if (right < count && cmp(buf[base + child], buf[base + right]) < 0) {
      child = right;
    }
    if (cmp(value, buf[base + child]) >= 0) {
      break;
    }
    buf[base + idx] = buf[base + child];
    idx = child;
  }

  buf[base + idx] = value;
}

/**
 * In-place insertion sort over logical circular range `[left, right]` (inclusive).
 */
export function ringInsertionSort<T>(
  buf: T[],
  head: number,
  mask: number,
  left: number,
  right: number,
  cmp: Comparator<T>
): void {
  for (let i = left + 1; i <= right; i++) {
    const current = buf[(head + i) & mask];
    let j = i - 1;
    while (j >= left) {
      const prevVal = buf[(head + j) & mask];
      if (cmp(prevVal, current) <= 0) {
        break;
      }
      buf[(head + j + 1) & mask] = prevVal;
      j--;
    }
    buf[(head + j + 1) & mask] = current;
  }
}

/**
 * Restores the max-heap property for a subtree rooted at relative offset `root`
 * within logical circular subrange `[base, base + count)`.
 */
export function ringSiftDown<T>(
  buf: T[],
  head: number,
  mask: number,
  base: number,
  root: number,
  count: number,
  cmp: Comparator<T>
): void {
  const value = buf[(head + base + root) & mask];
  let idx = root;
  const half = count >>> 1;

  while (idx < half) {
    let child = (idx << 1) + 1;
    const right = child + 1;
    if (
      right < count &&
      cmp(buf[(head + base + child) & mask], buf[(head + base + right) & mask]) < 0
    ) {
      child = right;
    }
    const childVal = buf[(head + base + child) & mask];
    if (cmp(value, childVal) >= 0) {
      break;
    }
    buf[(head + base + idx) & mask] = childVal;
    idx = child;
  }

  buf[(head + base + idx) & mask] = value;
}
