import type { Comparator, IForwardIterator } from '../../../core';
import { StdError } from '../../../errors';
import { defaultComparator, reverseComparator } from '../../../algorithms/sorting';
import type { IHeap } from '../interfaces';
import { QuadHeapDrainIterator, QuadHeapIterator } from './iterators';
import type { IHeapBufferView } from './iterators';

const MAX_CAPACITY = 0x3fffffff;
const INITIAL_GROW_CAPACITY = 16;
const EMPTY_BUFFER: readonly unknown[] = [];
const QUAD_HEAP_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.QuadHeap');

/**
 * Array-backed implicit 4-ary heap (`IHeap<T>`).
 *
 * Defaults to a min-heap ordered by `defaultComparator`. Compared to a binary heap,
 * halves tree depth (`log4 N`), improves CPU L1 cache-line locality across the 4
 * contiguous children of each node, halves `push`/`siftUp` work, and visits only
 * ~25% of nodes during O(N) `heapify`.
 *
 * @template T Type of elements stored in the heap.
 */
export class QuadHeap<T> implements IHeap<T>, IHeapBufferView<T> {
  private _data: (T | undefined)[];
  private _size: number;
  private _capacity: number;
  private _comparator: Comparator<T>;

  /**
   * Creates an empty `QuadHeap`.
   *
   * @param comparator Three-way comparator defining priority order (defaults to min-heap).
   * @param initialCapacity Initial backing buffer capacity (`0` avoids allocation until first push).
   */
  constructor(
    comparator: Comparator<T> = defaultComparator as Comparator<T>,
    initialCapacity = 0
  ) {
    this._comparator = comparator;
    this._size = 0;

    if (initialCapacity === 0) {
      this._data = EMPTY_BUFFER as (T | undefined)[];
      this._capacity = 0;
    } else {
      QuadHeap._assertValidCapacity(initialCapacity);
      this._data = new Array<T | undefined>(initialCapacity);
      this._capacity = initialCapacity;
    }
  }

  /**
   * Cross-realm type guard verifying whether a value is a `QuadHeap` instance
   * without `instanceof` for clean tree-shaking.
   */
  static isQuadHeap(value: unknown): value is QuadHeap<unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [QUAD_HEAP_BRAND]?: unknown })[QUAD_HEAP_BRAND] === true
    );
  }

  /**
   * Creates an empty min-heap using the provided comparator (or `defaultComparator`).
   */
  static min<T>(
    comparator: Comparator<T> = defaultComparator as Comparator<T>,
    initialCapacity = 0
  ): QuadHeap<T> {
    return new QuadHeap<T>(comparator, initialCapacity);
  }

  /**
   * Creates an empty max-heap.
   * When a custom ascending `comparator` is provided, it is automatically reversed.
   */
  static max<T>(comparator?: Comparator<T>, initialCapacity = 0): QuadHeap<T> {
    if (comparator === undefined) {
      return new QuadHeap<T>(reverseComparator as Comparator<T>, initialCapacity);
    }
    return new QuadHeap<T>((a: T, b: T) => comparator(b, a), initialCapacity);
  }

  /**
   * Materializes a 4-ary min-heap (or custom-ordered heap) from any `Iterable<T>`
   * using bottom-up `heapify` in O(N) time.
   */
  static from<T>(
    source: Iterable<T>,
    comparator: Comparator<T> = defaultComparator as Comparator<T>
  ): QuadHeap<T> {
    if (QuadHeap.isQuadHeap(source) && source._comparator === comparator) {
      return (source as QuadHeap<T>).clone();
    }

    const heap = new QuadHeap<T>(comparator);
    heap.extend(source);
    return heap;
  }

  /**
   * Materializes a 4-ary max-heap from any `Iterable<T>` in O(N) time.
   * When a custom ascending `comparator` is provided, it is automatically reversed.
   */
  static fromMax<T>(source: Iterable<T>, comparator?: Comparator<T>): QuadHeap<T> {
    const cmp: Comparator<T> =
      comparator === undefined
        ? (reverseComparator as Comparator<T>)
        : (a: T, b: T) => comparator(b, a);
    return QuadHeap.from(source, cmp);
  }

  /** Number of elements currently stored in the heap. */
  get size(): number {
    return this._size;
  }

  /** Current allocated capacity of the backing buffer. */
  get capacity(): number {
    return this._capacity;
  }

  /** `true` if the heap contains no elements. */
  get isEmpty(): boolean {
    return this._size === 0;
  }

  /**
   * Returns the top (highest-priority) element without removing it,
   * or `undefined` if the heap is empty.
   */
  peek(): T | undefined {
    return this._size === 0 ? undefined : this._data[0];
  }

  /**
   * Unchecked O(1) read of the top element.
   * Caller must ensure `!isEmpty`.
   */
  unsafePeek(): T {
    return this._data[0] as T;
  }

  /**
   * Unchecked O(1) read from the backing buffer in internal 4-ary heap (level) order.
   * Caller must ensure `0 <= index < size`.
   */
  unsafeAt(index: number): T {
    return this._data[index] as T;
  }

  /**
   * Inserts `value` into the heap in O(log4 N) worst-case (O(1) average).
   */
  push(value: T): this {
    const size = this._size;
    if (size === this._capacity) {
      this._grow(size + 1, size);
    }
    this._data[size] = value;
    this._size = size + 1;
    if (size > 0) {
      this._siftUp(size);
    }
    return this;
  }

  /**
   * Removes and returns the top element, or `undefined` if the heap is empty.
   */
  pop(): T | undefined {
    if (this._size === 0) {
      return undefined;
    }
    return this.unsafePop();
  }

  /**
   * Unchecked O(log4 N) removal and return of the top element.
   * Uses 4-ary Floyd bounce `siftDown` to save ~25% comparator calls.
   * Caller must ensure `!isEmpty`.
   */
  unsafePop(): T {
    const data = this._data;
    const top = data[0] as T;
    const lastIdx = this._size - 1;
    this._size = lastIdx;

    if (lastIdx > 0) {
      const last = data[lastIdx] as T;
      data[lastIdx] = undefined;
      this._siftDownBounce(0, last, lastIdx);
    } else {
      data[0] = undefined;
    }

    return top;
  }

  /**
   * Atomically pops the current top element and inserts `value` in a single
   * sift pass. If empty, inserts `value` and returns `undefined`.
   */
  replace(value: T): T | undefined {
    if (this._size === 0) {
      this.push(value);
      return undefined;
    }
    return this.unsafeReplace(value);
  }

  /**
   * Unchecked atomic replacement of the top element with `value`.
   * Uses 4-ary Floyd bounce `siftDown` to reduce comparator calls on deep sinks.
   * Caller must ensure `!isEmpty`.
   */
  unsafeReplace(value: T): T {
    const top = this._data[0] as T;
    this._siftDownBounce(0, value, this._size);
    return top;
  }

  /**
   * Pushes `value` and immediately pops the top element as a single operation.
   * Runs in O(1) without mutating the heap if empty or `value` precedes the root.
   */
  pushPop(value: T): T {
    const size = this._size;
    if (size === 0) {
      return value;
    }

    const top = this._data[0] as T;
    if (this._comparator(value, top) <= 0) {
      return value;
    }

    this._siftDown(0, value, size);
    return top;
  }

  /**
   * Bulk-inserts elements from `source` transactionally.
   *
   * Stages new items at the tail without disturbing existing elements; if iteration
   * throws, the tail is cleared and the heap remains in its exact prior state.
   * Automatically chooses between incremental `siftUp` and O(N) `heapify`.
   */
  extend(source: Iterable<T>): this {
    const prevSize = this._size;

    if (Array.isArray(source)) {
      const added = source.length;
      if (added === 0) {
        return this;
      }
      const newSize = prevSize + added;
      if (newSize > this._capacity) {
        this._grow(newSize, prevSize);
      }
      const data = this._data;
      for (let i = 0; i < added; i++) {
        data[prevSize + i] = source[i] as T;
      }
      this._commitStaged(prevSize, newSize);
      return this;
    }

    let cursor = prevSize;
    try {
      for (const item of source) {
        if (cursor === this._capacity) {
          this._grow(cursor + 1, cursor);
        }
        this._data[cursor++] = item;
      }
    } catch (err) {
      if (cursor > prevSize) {
        this._data.fill(undefined, prevSize, cursor);
      }
      throw err;
    }

    if (cursor === prevSize) {
      return this;
    }

    this._commitStaged(prevSize, cursor);
    return this;
  }

  /**
   * Removes all elements and clears references for GC while retaining capacity.
   */
  clear(): this {
    const size = this._size;
    if (size > 0) {
      this._data.fill(undefined, 0, size);
      this._size = 0;
    }
    return this;
  }

  /**
   * Destructively extracts all elements in sorted priority order,
   * leaving the heap empty while retaining capacity.
   */
  drain(): T[] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<T>(size);
    for (let i = 0; i < size; i++) {
      result[i] = this.unsafePop();
    }
    return result;
  }

  /**
   * Returns a shallow copy of active elements in internal 4-ary heap (level) order.
   */
  toArray(): T[] {
    return this._size === 0 ? [] : (this._data.slice(0, this._size) as T[]);
  }

  /**
   * Returns a non-destructive snapshot of all elements sorted in priority order.
   */
  toSortedArray(): T[] {
    const size = this._size;
    if (size === 0) {
      return [];
    }
    if (size === 1) {
      return [this._data[0] as T];
    }

    const copy = new QuadHeap<T>(this._comparator, 0);
    copy._data = this._data.slice(0, size);
    copy._size = size;
    copy._capacity = size;
    return copy.drain();
  }

  /**
   * Ensures the backing buffer can hold at least `minCapacity` elements
   * without reallocating.
   */
  ensureCapacity(minCapacity: number): this {
    QuadHeap._assertValidCapacity(minCapacity);
    if (minCapacity <= this._capacity) {
      return this;
    }

    const nextData = new Array<T | undefined>(minCapacity);
    const size = this._size;
    const oldData = this._data;
    for (let i = 0; i < size; i++) {
      nextData[i] = oldData[i];
    }
    this._data = nextData;
    this._capacity = minCapacity;
    return this;
  }

  /**
   * Releases excess buffer capacity above the current `size`.
   */
  shrinkToFit(): this {
    const size = this._size;
    if (size === this._capacity) {
      return this;
    }
    if (size === 0) {
      this._data = EMPTY_BUFFER as (T | undefined)[];
      this._capacity = 0;
      return this;
    }
    this._data = this._data.slice(0, size);
    this._capacity = size;
    return this;
  }

  /**
   * Creates an independent structural clone of this heap.
   */
  clone(): QuadHeap<T> {
    const copy = new QuadHeap<T>(this._comparator, 0);
    if (this._capacity > 0) {
      copy._data = this._data.slice();
      copy._size = this._size;
      copy._capacity = this._capacity;
    }
    return copy;
  }

  /**
   * Overwrites this heap's elements, size, and comparator with an exact
   * structural copy of `other` in O(N), reusing the existing buffer if sufficient.
   */
  copyFrom(other: QuadHeap<T>): this {
    if (other === this) {
      return this;
    }
    if (!QuadHeap.isQuadHeap(other)) {
      QuadHeap._throwInvalidCopySource();
    }

    const otherSize = other._size;
    this._comparator = other._comparator;

    if (otherSize === 0) {
      return this.clear();
    }

    if (this._capacity < otherSize) {
      this._data = other._data.slice(0, otherSize);
      this._capacity = otherSize;
    } else {
      const data = this._data;
      const otherData = other._data;
      for (let i = 0; i < otherSize; i++) {
        data[i] = otherData[i];
      }
      if (this._size > otherSize) {
        data.fill(undefined, otherSize, this._size);
      }
    }

    this._size = otherSize;
    return this;
  }

  /**
   * Returns a reusable zero-allocation forward iterator over elements
   * in internal 4-ary heap (level) order.
   */
  iterator(): IForwardIterator<T> {
    return new QuadHeapIterator<T>(this);
  }

  /**
   * Returns a standard iterator over elements in internal 4-ary heap (level) order.
   */
  [Symbol.iterator](): Iterator<T> {
    return this.iterator();
  }

  /**
   * Returns a reusable zero-allocation forward iterator that destructively pops
   * elements in sorted priority order on each step.
   */
  drainIterator(): IForwardIterator<T> {
    return new QuadHeapDrainIterator<T>(this);
  }

  private _commitStaged(prevSize: number, newSize: number): void {
    this._size = newSize;
    if (prevSize === 0) {
      if (newSize > 1) {
        this._heapify();
      }
      return;
    }

    const added = newSize - prevSize;
    const depth = Math.max(1, (31 - Math.clz32(newSize)) >> 1);
    if (added * depth < newSize) {
      for (let i = prevSize; i < newSize; i++) {
        this._siftUp(i);
      }
    } else {
      this._heapify();
    }
  }

  private _siftUp(index: number): void {
    const data = this._data;
    const cmp = this._comparator;
    const value = data[index] as T;
    let pos = index;

    while (pos > 0) {
      const parent = (pos - 1) >> 2;
      const parentVal = data[parent] as T;
      if (cmp(value, parentVal) >= 0) {
        break;
      }
      data[pos] = parentVal;
      pos = parent;
    }

    data[pos] = value;
  }

  private _siftDown(index: number, value: T, size: number): void {
    const data = this._data;
    const cmp = this._comparator;
    let pos = index;
    const fullLimit = (size - 5) >> 2;

    while (pos <= fullLimit) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minVal = data[firstChild] as T;

      const c1 = firstChild + 1;
      const v1 = data[c1] as T;
      if (cmp(v1, minVal) < 0) {
        minChild = c1;
        minVal = v1;
      }

      const c2 = firstChild + 2;
      const v2 = data[c2] as T;
      if (cmp(v2, minVal) < 0) {
        minChild = c2;
        minVal = v2;
      }

      const c3 = firstChild + 3;
      const v3 = data[c3] as T;
      if (cmp(v3, minVal) < 0) {
        minChild = c3;
        minVal = v3;
      }

      if (cmp(value, minVal) <= 0) {
        data[pos] = value;
        return;
      }

      data[pos] = minVal;
      pos = minChild;
    }

    const lastParent = (size - 2) >> 2;
    if (pos <= lastParent) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minVal = data[firstChild] as T;

      const c1 = firstChild + 1;
      if (c1 < size) {
        const v1 = data[c1] as T;
        if (cmp(v1, minVal) < 0) {
          minChild = c1;
          minVal = v1;
        }

        const c2 = firstChild + 2;
        if (c2 < size) {
          const v2 = data[c2] as T;
          if (cmp(v2, minVal) < 0) {
            minChild = c2;
            minVal = v2;
          }
        }
      }

      if (cmp(value, minVal) > 0) {
        data[pos] = minVal;
        pos = minChild;
      }
    }

    data[pos] = value;
  }

  private _siftDownBounce(index: number, value: T, size: number): void {
    const data = this._data;
    const cmp = this._comparator;
    let pos = index;
    const fullLimit = (size - 5) >> 2;

    while (pos <= fullLimit) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minVal = data[firstChild] as T;

      const c1 = firstChild + 1;
      const v1 = data[c1] as T;
      if (cmp(v1, minVal) < 0) {
        minChild = c1;
        minVal = v1;
      }

      const c2 = firstChild + 2;
      const v2 = data[c2] as T;
      if (cmp(v2, minVal) < 0) {
        minChild = c2;
        minVal = v2;
      }

      const c3 = firstChild + 3;
      const v3 = data[c3] as T;
      if (cmp(v3, minVal) < 0) {
        minChild = c3;
        minVal = v3;
      }

      data[pos] = minVal;
      pos = minChild;
    }

    const lastParent = (size - 2) >> 2;
    if (pos <= lastParent) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minVal = data[firstChild] as T;

      const c1 = firstChild + 1;
      if (c1 < size) {
        const v1 = data[c1] as T;
        if (cmp(v1, minVal) < 0) {
          minChild = c1;
          minVal = v1;
        }

        const c2 = firstChild + 2;
        if (c2 < size) {
          const v2 = data[c2] as T;
          if (cmp(v2, minVal) < 0) {
            minChild = c2;
            minVal = v2;
          }
        }
      }

      data[pos] = minVal;
      pos = minChild;
    }

    while (pos > index) {
      const parent = (pos - 1) >> 2;
      const parentVal = data[parent] as T;
      if (cmp(value, parentVal) >= 0) {
        break;
      }
      data[pos] = parentVal;
      pos = parent;
    }

    data[pos] = value;
  }

  private _heapify(): void {
    const data = this._data;
    const size = this._size;
    for (let i = (size - 2) >> 2; i >= 0; i--) {
      this._siftDown(i, data[i] as T, size);
    }
  }

  private _grow(minRequired: number, activeLength: number): void {
    if (minRequired > MAX_CAPACITY) {
      QuadHeap._throwCapacityExceeded();
    }

    const currentCap = this._capacity;
    let nextCap = currentCap === 0 ? INITIAL_GROW_CAPACITY : currentCap << 1;
    if (nextCap > MAX_CAPACITY) {
      nextCap = MAX_CAPACITY;
    }
    if (nextCap < minRequired) {
      nextCap = minRequired;
    }

    const nextData = new Array<T | undefined>(nextCap);
    const oldData = this._data;
    for (let i = 0; i < activeLength; i++) {
      nextData[i] = oldData[i];
    }

    this._data = nextData;
    this._capacity = nextCap;
  }

  private static _assertValidCapacity(capacity: number): void {
    if (!Number.isInteger(capacity) || capacity < 0 || capacity > MAX_CAPACITY) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly capacity: number; readonly maxCapacity: number }>(
        `Invalid QuadHeap capacity: ${capacity}. Expected an integer in [0, ${MAX_CAPACITY}].`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { capacity, maxCapacity: MAX_CAPACITY },
        }
      );
    }
  }

  private static _throwCapacityExceeded(): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly maxCapacity: number }>(
      `QuadHeap capacity limit exceeded (max: ${MAX_CAPACITY}).`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { maxCapacity: MAX_CAPACITY },
      }
    );
  }

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'QuadHeap.copyFrom expects another QuadHeap instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}
/*#__PURE__*/ Object.defineProperty(QuadHeap.prototype, QUAD_HEAP_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});
