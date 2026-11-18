import { IteratorKind } from '../../core';
import type { IRandomAccessIterator, IteratorStep } from '../../core';

/**
 * Zero-allocation forward random-access iterator (`direction = 1`) over a flat array buffer.
 * Supports O(1) `seek()` and pendulum `prev()` stepping from an exhausted tail.
 */
export class StdArrayRandomAccessIterator<T> implements IRandomAccessIterator<T> {
  readonly kind = IteratorKind.RandomAccess;
  private readonly _buffer: readonly T[];
  private _end: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };
  readonly direction = 1;

  constructor(buffer: readonly T[]) {
    this._buffer = buffer;
    this._end = buffer.length;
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
    this._end = this._buffer.length;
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

    const value = this._buffer[this._currentIndex];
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

    if (this._isDone) {
      if (this._currentIndex === this._end) {
        this._currentIndex = this._end - 1;
        this._isDone = false;
        this._stepResult.value = this._buffer[this._currentIndex];
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<T>;
      }

      return this._returnDone();
    }

    if (this._currentIndex > 0) {
      this._currentIndex--;
      this._stepResult.value = this._buffer[this._currentIndex];
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<T>;
    }

    return this._returnDone();
  }

  seek(index: number): this {
    if (Number.isNaN(index)) {
      this._currentIndex = 0;
      this._isDone = true;
      return this;
    }

    const intIndex = Math.trunc(index) + 0;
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
 * Zero-allocation reverse random-access iterator (`direction = -1`) traversing from tail to head.
 * Exposes physical array indices and supports pendulum `prev()` recovery at the left boundary (`index = -1`).
 */
export class StdArrayReverseIterator<T> implements IRandomAccessIterator<T> {
  readonly kind = IteratorKind.RandomAccess;
  private readonly _buffer: readonly T[];
  private _currentIndex: number;
  private _isDone: boolean;
  readonly direction = -1;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(buffer: readonly T[]) {
    this._buffer = buffer;
    this._currentIndex = buffer.length - 1;
    this._isDone = buffer.length === 0;

    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const len = this._buffer.length;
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

    const value = this._buffer[this._currentIndex];
    this._currentIndex--;

    if (this._currentIndex < 0) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  prev(): IteratorStep<T> {
    const len = this._buffer.length;
    if (len === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    if (this._isDone) {
      if (this._currentIndex === -1) {
        this._currentIndex = 0;
        this._isDone = false;
        this._stepResult.value = this._buffer[0];
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<T>;
      }

      return this._returnDone();
    }

    if (this._currentIndex < len - 1) {
      this._currentIndex++;
      this._stepResult.value = this._buffer[this._currentIndex];
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<T>;
    }

    return this._returnDone();
  }

  seek(index: number): this {
    if (Number.isNaN(index)) {
      this._currentIndex = -1;
      this._isDone = true;
      return this;
    }

    const intIndex = Math.trunc(index) + 0;
    const bufferLen = this._buffer.length;
    const targetIndex = intIndex >= 0 ? intIndex : bufferLen + intIndex;

    if (targetIndex < 0 || targetIndex >= bufferLen) {
      this._currentIndex = targetIndex < 0 ? -1 : bufferLen;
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