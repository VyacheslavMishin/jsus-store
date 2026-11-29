import { IteratorKind } from '../../../core';
import type { IForwardIterator, IteratorStep } from '../../../core';
import type { IHeap } from '../interfaces';

/**
 * Internal read-only view over a 4-ary heap's contiguous backing buffer.
 * Keeps `iterators.ts` decoupled from concrete heap implementations.
 *
 * @template T Type of elements stored in the heap.
 */
export interface IHeapBufferView<T> {
  /** Current number of active elements in the prefix `[0 .. size)`. */
  readonly size: number;

  /**
   * Unchecked O(1) read from the underlying heap buffer in internal heap order.
   * Caller must ensure `0 <= index < size`.
   */
  unsafeAt(index: number): T;
}

/**
 * Zero-allocation reusable forward iterator over a `QuadHeap`'s elements
 * in internal 4-ary heap (level) order.
 *
 * @template T Type of elements yielded by the iterator.
 */
export class QuadHeapIterator<T> implements IForwardIterator<T> {
  readonly kind = IteratorKind.Forward;

  private readonly _view: IHeapBufferView<T>;
  private _end: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  /**
   * @param view Read-only view over the heap's backing buffer.
   */
  constructor(view: IHeapBufferView<T>) {
    this._view = view;
    this._end = view.size;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  /**
   * Current zero-based cursor position in the backing heap buffer.
   */
  get index(): number {
    return this._currentIndex;
  }

  /**
   * Rewinds the iterator back to the root of the heap (`index = 0`)
   * and refreshes the end boundary from the current heap size.
   */
  reset(): void {
    this._end = this._view.size;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  /**
   * Advances to the next element in internal heap order.
   * Reuses the internal `IteratorStep` object (`0 B/op`).
   */
  next(): IteratorStep<T> {
    if (this._isDone || this._currentIndex >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const value = this._view.unsafeAt(this._currentIndex);
    this._currentIndex++;

    if (this._currentIndex >= this._end) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  /** Returns this iterator for `for..of` and `Iterable<T>` compatibility. */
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
 * Zero-allocation reusable forward iterator that destructively pops elements
 * from a `QuadHeap` in sorted priority order.
 *
 * @template T Type of elements yielded by the iterator.
 */
export class QuadHeapDrainIterator<T> implements IForwardIterator<T> {
  readonly kind = IteratorKind.Forward;

  private readonly _heap: IHeap<T>;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  /**
   * @param heap Target heap to drain in priority order.
   */
  constructor(heap: IHeap<T>) {
    this._heap = heap;
    this._currentIndex = 0;
    this._isDone = heap.isEmpty;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  /**
   * Number of elements popped since the start of the current pass.
   */
  get index(): number {
    return this._currentIndex;
  }

  /**
   * Resets the iterator state so it can drain elements currently in the heap.
   */
  reset(): void {
    this._currentIndex = 0;
    this._isDone = this._heap.isEmpty;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  /**
   * Pops and yields the next highest-priority element from the heap.
   * Reuses the internal `IteratorStep` object (`0 B/op`).
   */
  next(): IteratorStep<T> {
    const heap = this._heap;
    if (this._isDone || heap.isEmpty) {
      this._isDone = true;
      return this._returnDone();
    }

    const value = heap.unsafePop();
    this._currentIndex++;

    if (heap.isEmpty) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  /** Returns this iterator for `for..of` and `Iterable<T>` compatibility. */
  [Symbol.iterator](): Iterator<T> {
    return this;
  }

  private _returnDone(): IteratorStep<T> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }
}