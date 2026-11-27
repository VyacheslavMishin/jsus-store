import { IteratorKind } from '../../core';
import type {
  IBidirectionalIterator,
  IRandomAccessIterator,
  IteratorStep
} from '../../core';
import type { IReadonlyBitSet } from './interfaces';

/**
 * Zero-allocation forward bidirectional iterator over all set bit indices (ascending).
 */
export class BitSetIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _source: IReadonlyBitSet;
  private _cursor: number;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyBitSet) {
    this._source = source;
    const first = source.firstSetBit();
    this._cursor = first;
    this._currentIndex = 0;
    this._atTailBoundary = first === -1;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const first = this._source.firstSetBit();
    this._cursor = first;
    this._currentIndex = 0;
    this._atTailBoundary = first === -1;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<number> {
    const bit = this._cursor;
    if (bit === -1) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    const source = this._source;
    const nextLimit = source.usedWordCount * 32;
    const nextBit = bit + 1 < nextLimit ? source.nextSetBit(bit + 1) : -1;
    this._cursor = nextBit;
    this._currentIndex++;
    this._atTailBoundary = nextBit === -1;

    this._stepResult.value = bit;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  prev(): IteratorStep<number> {
    const source = this._source;
    if (source.isEmpty) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let target: number;
    if (this._cursor === -1) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      target = source.lastSetBit();
    } else {
      target = this._cursor > 0 ? source.prevSetBit(this._cursor - 1) : -1;
    }

    if (target === -1) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex--;
    this._atTailBoundary = false;

    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _returnDone(): IteratorStep<number> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<number>;
  }
}

/**
 * Zero-allocation reverse bidirectional iterator over all set bit indices (descending).
 */
export class BitSetReverseIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _source: IReadonlyBitSet;
  private _cursor: number;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyBitSet) {
    this._source = source;
    const last = source.lastSetBit();
    this._cursor = last;
    this._currentIndex = last === -1 ? -1 : source.size - 1;
    this._atHeadBoundary = last === -1;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const source = this._source;
    const last = source.lastSetBit();
    this._cursor = last;
    this._currentIndex = last === -1 ? -1 : source.size - 1;
    this._atHeadBoundary = last === -1;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<number> {
    const bit = this._cursor;
    if (bit === -1) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    const prevBit = bit > 0 ? this._source.prevSetBit(bit - 1) : -1;
    this._cursor = prevBit;
    this._currentIndex--;
    this._atHeadBoundary = prevBit === -1;

    this._stepResult.value = bit;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  prev(): IteratorStep<number> {
    const source = this._source;
    if (source.isEmpty) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let target: number;
    if (this._cursor === -1) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      target = source.firstSetBit();
    } else {
      const nextLimit = source.usedWordCount * 32;
      target = this._cursor + 1 < nextLimit ? source.nextSetBit(this._cursor + 1) : -1;
    }

    if (target === -1) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex++;
    this._atHeadBoundary = false;

    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _returnDone(): IteratorStep<number> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<number>;
  }
}

/**
 * Zero-allocation forward bidirectional iterator over set bit indices in `[from, to)` (ascending).
 */
export class BitSetRangeIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _source: IReadonlyBitSet;
  private readonly _from: number;
  private readonly _to: number;
  private _cursor: number;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyBitSet, from: number, to: number) {
    this._source = source;
    this._from = from;
    this._to = to;
    const first = from < to ? source.nextSetBit(from, to) : -1;
    this._cursor = first;
    this._currentIndex = 0;
    this._atTailBoundary = first === -1;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const first = this._from < this._to
      ? this._source.nextSetBit(this._from, this._to)
      : -1;
    this._cursor = first;
    this._currentIndex = 0;
    this._atTailBoundary = first === -1;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<number> {
    const bit = this._cursor;
    if (bit === -1) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    const nextBit = bit + 1 < this._to
      ? this._source.nextSetBit(bit + 1, this._to)
      : -1;
    this._cursor = nextBit;
    this._currentIndex++;
    this._atTailBoundary = nextBit === -1;

    this._stepResult.value = bit;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  prev(): IteratorStep<number> {
    const source = this._source;
    if (source.isEmpty || this._from >= this._to) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let target: number;
    if (this._cursor === -1) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      target = source.prevSetBit(this._to - 1, this._from);
    } else {
      target = this._cursor > this._from
        ? source.prevSetBit(this._cursor - 1, this._from)
        : -1;
    }

    if (target === -1) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex--;
    this._atTailBoundary = false;

    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _returnDone(): IteratorStep<number> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<number>;
  }
}

/**
 * Zero-allocation reverse bidirectional iterator over set bit indices in `[from, to)` (descending).
 */
export class BitSetReverseRangeIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _source: IReadonlyBitSet;
  private readonly _from: number;
  private readonly _to: number;
  private _cursor: number;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyBitSet, from: number, to: number) {
    this._source = source;
    this._from = from;
    this._to = to;
    const last = from < to && !source.isEmpty
      ? source.prevSetBit(to - 1, from)
      : -1;
    this._cursor = last;
    this._currentIndex = last === -1 ? -1 : source.countRange(from, to) - 1;
    this._atHeadBoundary = last === -1;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const source = this._source;
    const last = this._from < this._to && !source.isEmpty
      ? source.prevSetBit(this._to - 1, this._from)
      : -1;
    this._cursor = last;
    this._currentIndex = last === -1 ? -1 : source.countRange(this._from, this._to) - 1;
    this._atHeadBoundary = last === -1;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<number> {
    const bit = this._cursor;
    if (bit === -1) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    const prevBit = bit > this._from
      ? this._source.prevSetBit(bit - 1, this._from)
      : -1;
    this._cursor = prevBit;
    this._currentIndex--;
    this._atHeadBoundary = prevBit === -1;

    this._stepResult.value = bit;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  prev(): IteratorStep<number> {
    const source = this._source;
    if (source.isEmpty || this._from >= this._to) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let target: number;
    if (this._cursor === -1) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      target = source.nextSetBit(this._from, this._to);
    } else {
      target = this._cursor + 1 < this._to
        ? source.nextSetBit(this._cursor + 1, this._to)
        : -1;
    }

    if (target === -1) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex++;
    this._atHeadBoundary = false;

    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _returnDone(): IteratorStep<number> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<number>;
  }
}

/**
 * Zero-allocation forward random-access iterator (`direction = 1`) yielding boolean flags
 * over bit positions `[0, bitLength)`.
 * Supports O(1) `seek()` and pendulum `prev()` stepping from an exhausted tail.
 */
export class BitSetBitsIterator implements IRandomAccessIterator<boolean> {
  readonly kind = IteratorKind.RandomAccess;
  readonly direction = 1;
  private readonly _source: IReadonlyBitSet;
  private readonly _hasExplicitLength: boolean;
  private _end: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: boolean | undefined; done: boolean };

  constructor(source: IReadonlyBitSet, bitLength?: number) {
    this._source = source;
    this._hasExplicitLength = bitLength !== undefined;
    this._end = bitLength !== undefined ? bitLength : source.usedWordCount * 32;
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
    if (!this._hasExplicitLength) {
      this._end = this._source.usedWordCount * 32;
    }
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<boolean> {
    if (this._isDone || this._currentIndex >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const idx = this._currentIndex;
    const value = this._source.unsafeHas(idx);
    this._currentIndex = idx + 1;

    if (this._currentIndex >= this._end) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<boolean>;
  }

  prev(): IteratorStep<boolean> {
    if (this._end === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    if (this._isDone) {
      if (this._currentIndex === this._end) {
        const idx = this._end - 1;
        this._currentIndex = idx;
        this._isDone = false;
        this._stepResult.value = this._source.unsafeHas(idx);
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<boolean>;
      }

      return this._returnDone();
    }

    if (this._currentIndex > 0) {
      const idx = this._currentIndex - 1;
      this._currentIndex = idx;
      this._stepResult.value = this._source.unsafeHas(idx);
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<boolean>;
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

  [Symbol.iterator](): Iterator<boolean> {
    return this;
  }

  private _returnDone(): IteratorStep<boolean> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<boolean>;
  }
}

/**
 * Zero-allocation reverse random-access iterator (`direction = -1`) yielding boolean flags
 * from `bitLength - 1` down to `0`.
 * Exposes physical bit indices and supports pendulum `prev()` recovery at the left boundary (`index = -1`).
 */
export class BitSetReverseBitsIterator implements IRandomAccessIterator<boolean> {
  readonly kind = IteratorKind.RandomAccess;
  readonly direction = -1;
  private readonly _source: IReadonlyBitSet;
  private readonly _hasExplicitLength: boolean;
  private _length: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: boolean | undefined; done: boolean };

  constructor(source: IReadonlyBitSet, bitLength?: number) {
    this._source = source;
    this._hasExplicitLength = bitLength !== undefined;
    const len = bitLength !== undefined ? bitLength : source.usedWordCount * 32;
    this._length = len;
    this._currentIndex = len - 1;
    this._isDone = len === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const len = this._hasExplicitLength
      ? this._length
      : this._source.usedWordCount * 32;
    this._length = len;
    this._currentIndex = len - 1;
    this._isDone = len === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<boolean> {
    if (this._isDone || this._currentIndex < 0) {
      this._isDone = true;
      return this._returnDone();
    }

    const idx = this._currentIndex;
    const value = this._source.unsafeHas(idx);
    this._currentIndex = idx - 1;

    if (this._currentIndex < 0) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<boolean>;
  }

  prev(): IteratorStep<boolean> {
    const len = this._length;
    if (len === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    if (this._isDone) {
      if (this._currentIndex === -1) {
        this._currentIndex = 0;
        this._isDone = false;
        this._stepResult.value = this._source.unsafeHas(0);
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<boolean>;
      }

      return this._returnDone();
    }

    if (this._currentIndex < len - 1) {
      const idx = this._currentIndex + 1;
      this._currentIndex = idx;
      this._stepResult.value = this._source.unsafeHas(idx);
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<boolean>;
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
    const len = this._length;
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

  [Symbol.iterator](): Iterator<boolean> {
    return this;
  }

  private _returnDone(): IteratorStep<boolean> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<boolean>;
  }
}