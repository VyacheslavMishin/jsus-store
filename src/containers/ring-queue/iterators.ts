import { IteratorKind } from '../../core';
import type { IRandomAccessIterator, IteratorStep } from '../../core';

/**
 * Internal read-only view of the circular buffer state shared with its iterators.
 * Prevents circular imports between `std-ring-deque.ts` and `iterators.ts`.
 */
export interface IRingBufferView<T> {
  readonly _buffer: readonly T[];
  readonly _head: number;
  readonly _size: number;
  readonly _mask: number;
}

/**
 * Zero-allocation forward random-access iterator (`direction = 1`) over a circular buffer.
 * Supports O(1) `seek()` and pendulum `prev()` stepping from an exhausted tail.
 */
export class StdRingRandomAccessIterator<T> implements IRandomAccessIterator<T> {
  readonly kind = IteratorKind.RandomAccess;
  readonly direction = 1;
  private readonly _ring: IRingBufferView<T>;
  private _end: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(ring: IRingBufferView<T>) {
    this._ring = ring;
    this._end = ring._size;
    this._currentIndex = 0;
    this._isDone = this._end === 0;

    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._end = this._ring._size;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    if (this._isDone || this._currentIndex >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._ring;
    const value = ring._buffer[(ring._head + this._currentIndex) & ring._mask];
    this._currentIndex++;

    if (this._currentIndex >= this._end) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  prev(): IteratorStep<T> {
    if (this._end === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._ring;

    if (this._isDone) {
      if (this._currentIndex === this._end) {
        this._currentIndex = this._end - 1;
        this._isDone = false;
        this._stepResult.value = ring._buffer[(ring._head + this._currentIndex) & ring._mask];
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<T>;
      }

      return this._returnDone();
    }

    if (this._currentIndex > 0) {
      this._currentIndex--;
      this._stepResult.value = ring._buffer[(ring._head + this._currentIndex) & ring._mask];
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<T>;
    }

    return this._returnDone();
  }

  seek(index: number): this {
    if (!Number.isFinite(index)) {
      this._currentIndex = 0;
      this._isDone = true;
      return this;
    }

    const intIndex = index | 0;
    const targetIndex = intIndex >= 0 ? intIndex : this._end + intIndex;

    if (targetIndex < 0 || targetIndex >= this._end) {
      this._currentIndex = targetIndex < 0 ? 0 : this._end;
      this._isDone = true;
      return this;
    }

    this._currentIndex = targetIndex;
    this._isDone = false;

    return this;
  }


  [Symbol.iterator](): Iterator<T> {
    return this;
  }

  private _returnDone(): IteratorStep<T> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }
}


/**
 * Zero-allocation reverse random-access iterator (`direction = -1`) traversing a circular buffer from back to front.
 * Exposes logical indices and supports pendulum `prev()` recovery at the left boundary (`index = -1`).
 */
export class StdRingReverseIterator<T> implements IRandomAccessIterator<T> {
  readonly kind = IteratorKind.RandomAccess;
  readonly direction = -1;
  private readonly _ring: IRingBufferView<T>;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(ring: IRingBufferView<T>) {
    this._ring = ring;
    this._currentIndex = ring._size - 1;
    this._isDone = ring._size === 0;

    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const len = this._ring._size;
    this._currentIndex = len - 1;
    this._isDone = len === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    if (this._isDone || this._currentIndex < 0) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._ring;
    const value = ring._buffer[(ring._head + this._currentIndex) & ring._mask];
    this._currentIndex--;

    if (this._currentIndex < 0) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  prev(): IteratorStep<T> {
    const ring = this._ring;
    const len = ring._size;
    if (len === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    if (this._isDone) {
      if (this._currentIndex === -1) {
        this._currentIndex = 0;
        this._isDone = false;
        this._stepResult.value = ring._buffer[ring._head];
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<T>;
      }

      return this._returnDone();
    }

    if (this._currentIndex < len - 1) {
      this._currentIndex++;
      this._stepResult.value = ring._buffer[(ring._head + this._currentIndex) & ring._mask];
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<T>;
    }

    return this._returnDone();
  }

  seek(index: number): this {
    if (!Number.isFinite(index)) {
      this._currentIndex = -1;
      this._isDone = true;
      return this;
    }

    const intIndex = index | 0;
    const len = this._ring._size;
    const targetIndex = intIndex >= 0 ? intIndex : len + intIndex;

    if (targetIndex < 0 || targetIndex >= len) {
      this._currentIndex = targetIndex < 0 ? -1 : len;
      this._isDone = true;
      return this;
    }

    this._currentIndex = targetIndex;
    this._isDone = false;

    return this;
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }

  private _returnDone(): IteratorStep<T> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }
}
