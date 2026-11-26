import { IteratorKind } from '../../core';
import type { IBidirectionalIterator, IteratorStep } from '../../core';

/**
 * Internal read-only view of `UndoRedoHistory` shared with its iterators.
 * Prevents circular imports between `undo-redo-history.ts` and `iterators.ts`.
 */
export interface IUndoRedoHistoryView<TDeltaGroup> {
  readonly _ring: {
    readonly _buffer: readonly TDeltaGroup[];
    readonly _head: number;
    readonly _size: number;
    readonly _mask: number;
  };
  readonly _cursor: number;
}

/**
 * Zero-allocation bidirectional iterator traversing undo delta groups
 * in undo execution order (from newest `cursor - 1` down to oldest `0`).
 */
export class UndoIterator<TDeltaGroup> implements IBidirectionalIterator<TDeltaGroup> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _history: IUndoRedoHistoryView<TDeltaGroup>;
  private _start: number;
  private _count: number;
  private _pos: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: TDeltaGroup | undefined; done: boolean };

  constructor(history: IUndoRedoHistoryView<TDeltaGroup>) {
    this._history = history;
    const cursor = history._cursor;
    this._start = cursor - 1;
    this._count = cursor;
    this._pos = 0;
    this._isDone = cursor === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._pos;
  }

  reset(): void {
    const cursor = this._history._cursor;
    this._start = cursor - 1;
    this._count = cursor;
    this._pos = 0;
    this._isDone = cursor === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<TDeltaGroup> {
    if (this._isDone || this._pos >= this._count) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._history._ring;
    const value = ring._buffer[(ring._head + this._start - this._pos) & ring._mask];
    this._pos++;

    if (this._pos >= this._count) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<TDeltaGroup>;
  }

  prev(): IteratorStep<TDeltaGroup> {
    if (this._count === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._history._ring;

    if (this._isDone) {
      if (this._pos === this._count) {
        this._pos = this._count - 1;
        this._isDone = false;
        this._stepResult.value = ring._buffer[(ring._head + this._start - this._pos) & ring._mask];
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<TDeltaGroup>;
      }

      return this._returnDone();
    }

    if (this._pos > 0) {
      this._pos--;
      this._stepResult.value = ring._buffer[(ring._head + this._start - this._pos) & ring._mask];
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<TDeltaGroup>;
    }

    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<TDeltaGroup> {
    return this;
  }

  private _returnDone(): IteratorStep<TDeltaGroup> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<TDeltaGroup>;
  }
}

/**
 * Zero-allocation bidirectional iterator traversing undo delta groups
 * in chronological order (from oldest `0` up to newest `cursor - 1`).
 */
export class ReverseUndoIterator<TDeltaGroup> implements IBidirectionalIterator<TDeltaGroup> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _history: IUndoRedoHistoryView<TDeltaGroup>;
  private _count: number;
  private _pos: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: TDeltaGroup | undefined; done: boolean };

  constructor(history: IUndoRedoHistoryView<TDeltaGroup>) {
    this._history = history;
    const cursor = history._cursor;
    this._count = cursor;
    this._pos = 0;
    this._isDone = cursor === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._pos;
  }

  reset(): void {
    const cursor = this._history._cursor;
    this._count = cursor;
    this._pos = 0;
    this._isDone = cursor === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<TDeltaGroup> {
    if (this._isDone || this._pos >= this._count) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._history._ring;
    const value = ring._buffer[(ring._head + this._pos) & ring._mask];
    this._pos++;

    if (this._pos >= this._count) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<TDeltaGroup>;
  }

  prev(): IteratorStep<TDeltaGroup> {
    if (this._count === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._history._ring;

    if (this._isDone) {
      if (this._pos === this._count) {
        this._pos = this._count - 1;
        this._isDone = false;
        this._stepResult.value = ring._buffer[(ring._head + this._pos) & ring._mask];
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<TDeltaGroup>;
      }

      return this._returnDone();
    }

    if (this._pos > 0) {
      this._pos--;
      this._stepResult.value = ring._buffer[(ring._head + this._pos) & ring._mask];
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<TDeltaGroup>;
    }

    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<TDeltaGroup> {
    return this;
  }

  private _returnDone(): IteratorStep<TDeltaGroup> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<TDeltaGroup>;
  }
}

/**
 * Zero-allocation bidirectional iterator traversing redo delta groups
 * in redo execution order (from next-to-redo `cursor` up to `size - 1`).
 */
export class RedoIterator<TDeltaGroup> implements IBidirectionalIterator<TDeltaGroup> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _history: IUndoRedoHistoryView<TDeltaGroup>;
  private _start: number;
  private _count: number;
  private _pos: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: TDeltaGroup | undefined; done: boolean };

  constructor(history: IUndoRedoHistoryView<TDeltaGroup>) {
    this._history = history;
    const cursor = history._cursor;
    const count = history._ring._size - cursor;
    this._start = cursor;
    this._count = count;
    this._pos = 0;
    this._isDone = count === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._pos;
  }

  reset(): void {
    const cursor = this._history._cursor;
    const count = this._history._ring._size - cursor;
    this._start = cursor;
    this._count = count;
    this._pos = 0;
    this._isDone = count === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<TDeltaGroup> {
    if (this._isDone || this._pos >= this._count) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._history._ring;
    const value = ring._buffer[(ring._head + this._start + this._pos) & ring._mask];
    this._pos++;

    if (this._pos >= this._count) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<TDeltaGroup>;
  }

  prev(): IteratorStep<TDeltaGroup> {
    if (this._count === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._history._ring;

    if (this._isDone) {
      if (this._pos === this._count) {
        this._pos = this._count - 1;
        this._isDone = false;
        this._stepResult.value = ring._buffer[(ring._head + this._start + this._pos) & ring._mask];
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<TDeltaGroup>;
      }

      return this._returnDone();
    }

    if (this._pos > 0) {
      this._pos--;
      this._stepResult.value = ring._buffer[(ring._head + this._start + this._pos) & ring._mask];
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<TDeltaGroup>;
    }

    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<TDeltaGroup> {
    return this;
  }

  private _returnDone(): IteratorStep<TDeltaGroup> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<TDeltaGroup>;
  }
}

/**
 * Zero-allocation bidirectional iterator traversing redo delta groups
 * in reverse order (from `size - 1` down to `cursor`).
 */
export class ReverseRedoIterator<TDeltaGroup> implements IBidirectionalIterator<TDeltaGroup> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _history: IUndoRedoHistoryView<TDeltaGroup>;
  private _start: number;
  private _count: number;
  private _pos: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: TDeltaGroup | undefined; done: boolean };

  constructor(history: IUndoRedoHistoryView<TDeltaGroup>) {
    this._history = history;
    const size = history._ring._size;
    const cursor = history._cursor;
    const count = size - cursor;
    this._start = size - 1;
    this._count = count;
    this._pos = 0;
    this._isDone = count === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._pos;
  }

  reset(): void {
    const size = this._history._ring._size;
    const cursor = this._history._cursor;
    const count = size - cursor;
    this._start = size - 1;
    this._count = count;
    this._pos = 0;
    this._isDone = count === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<TDeltaGroup> {
    if (this._isDone || this._pos >= this._count) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._history._ring;
    const value = ring._buffer[(ring._head + this._start - this._pos) & ring._mask];
    this._pos++;

    if (this._pos >= this._count) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<TDeltaGroup>;
  }

  prev(): IteratorStep<TDeltaGroup> {
    if (this._count === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    const ring = this._history._ring;

    if (this._isDone) {
      if (this._pos === this._count) {
        this._pos = this._count - 1;
        this._isDone = false;
        this._stepResult.value = ring._buffer[(ring._head + this._start - this._pos) & ring._mask];
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<TDeltaGroup>;
      }

      return this._returnDone();
    }

    if (this._pos > 0) {
      this._pos--;
      this._stepResult.value = ring._buffer[(ring._head + this._start - this._pos) & ring._mask];
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<TDeltaGroup>;
    }

    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<TDeltaGroup> {
    return this;
  }

  private _returnDone(): IteratorStep<TDeltaGroup> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<TDeltaGroup>;
  }
}