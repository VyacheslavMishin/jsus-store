import { IteratorKind } from '../../core';
import type {
  IBidirectionalIterator,
  IRandomAccessIterator,
  IteratorStep
} from '../../core';
import type { IReadonlyBitSet } from './interfaces';

/**
 * Zero-allocation forward bidirectional iterator over all set bit indices (ascending).
 * Uses word-level caching via `unsafeWordAt()` to extract bits within each 32-bit word without per-bit calls.
 */
export class BitSetIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _source: IReadonlyBitSet;
  private _cursor: number;
  private _wordIdx: number;
  private _pendingWord: number;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyBitSet) {
    this._source = source;
    this._cursor = -1;
    this._wordIdx = 0;
    this._pendingWord = 0;
    this._currentIndex = 0;
    this._atTailBoundary = true;
    this._stepResult = {
      value: undefined,
      done: false
    };
    this._initFromStart();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._currentIndex = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
    this._initFromStart();
  }

  next(): IteratorStep<number> {
    const bit = this._cursor;
    if (bit === -1) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let w = this._pendingWord;
    if (w !== 0) {
      const lsb = w & -w;
      this._pendingWord = w ^ lsb;
      this._cursor = (this._wordIdx << 5) + (31 - Math.clz32(lsb));
      this._atTailBoundary = false;
    } else {
      const source = this._source;
      const used = source.usedWordCount;
      let wIdx = this._wordIdx + 1;
      let found = -1;

      while (wIdx < used) {
        w = source.unsafeWordAt(wIdx);
        if (w !== 0) {
          const lsb = w & -w;
          this._wordIdx = wIdx;
          this._pendingWord = w ^ lsb;
          found = (wIdx << 5) + (31 - Math.clz32(lsb));
          break;
        }
        wIdx++;
      }

      this._cursor = found;
      this._atTailBoundary = found === -1;
    }

    this._currentIndex++;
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

    const wIdx = target >>> 5;
    const bitOff = target & 31;
    this._cursor = target;
    this._wordIdx = wIdx;
    this._pendingWord = bitOff < 31 ? (source.unsafeWordAt(wIdx) & (~0 << (bitOff + 1))) : 0;
    this._currentIndex--;
    this._atTailBoundary = false;

    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _initFromStart(): void {
    const source = this._source;
    const used = source.usedWordCount;
    for (let wIdx = 0; wIdx < used; wIdx++) {
      const word = source.unsafeWordAt(wIdx);
      if (word !== 0) {
        const lsb = word & -word;
        this._cursor = (wIdx << 5) + (31 - Math.clz32(lsb));
        this._wordIdx = wIdx;
        this._pendingWord = word ^ lsb;
        this._atTailBoundary = false;
        return;
      }
    }

    this._cursor = -1;
    this._wordIdx = 0;
    this._pendingWord = 0;
    this._atTailBoundary = true;
  }

  private _returnDone(): IteratorStep<number> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<number>;
  }
}

/**
 * Zero-allocation reverse bidirectional iterator over all set bit indices (descending).
 * Uses word-level caching via `unsafeWordAt()` to extract bits within each 32-bit word without per-bit calls.
 */
export class BitSetReverseIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _source: IReadonlyBitSet;
  private _cursor: number;
  private _wordIdx: number;
  private _pendingWord: number;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyBitSet) {
    this._source = source;
    this._cursor = -1;
    this._wordIdx = 0;
    this._pendingWord = 0;
    this._currentIndex = -1;
    this._atHeadBoundary = true;
    this._stepResult = {
      value: undefined,
      done: false
    };
    this._initFromEnd();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._stepResult.value = undefined;
    this._stepResult.done = false;
    this._initFromEnd();
  }

  next(): IteratorStep<number> {
    const bit = this._cursor;
    if (bit === -1) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let w = this._pendingWord;
    if (w !== 0) {
      const bitOff = 31 - Math.clz32(w);
      this._pendingWord = w ^ (1 << bitOff);
      this._cursor = (this._wordIdx << 5) + bitOff;
      this._atHeadBoundary = false;
    } else {
      const source = this._source;
      let wIdx = this._wordIdx - 1;
      let found = -1;

      while (wIdx >= 0) {
        w = source.unsafeWordAt(wIdx);
        if (w !== 0) {
          const bitOff = 31 - Math.clz32(w);
          this._wordIdx = wIdx;
          this._pendingWord = w ^ (1 << bitOff);
          found = (wIdx << 5) + bitOff;
          break;
        }
        wIdx--;
      }

      this._cursor = found;
      this._atHeadBoundary = found === -1;
    }

    this._currentIndex--;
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

    const wIdx = target >>> 5;
    const bitOff = target & 31;
    this._cursor = target;
    this._wordIdx = wIdx;
    this._pendingWord = bitOff > 0 ? (source.unsafeWordAt(wIdx) & (~0 >>> (32 - bitOff))) : 0;
    this._currentIndex++;
    this._atHeadBoundary = false;

    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _initFromEnd(): void {
    const source = this._source;
    const used = source.usedWordCount;
    for (let wIdx = used - 1; wIdx >= 0; wIdx--) {
      const word = source.unsafeWordAt(wIdx);
      if (word !== 0) {
        const bitOff = 31 - Math.clz32(word);
        this._cursor = (wIdx << 5) + bitOff;
        this._wordIdx = wIdx;
        this._pendingWord = word ^ (1 << bitOff);
        this._currentIndex = source.size - 1;
        this._atHeadBoundary = false;
        return;
      }
    }

    this._cursor = -1;
    this._wordIdx = 0;
    this._pendingWord = 0;
    this._currentIndex = -1;
    this._atHeadBoundary = true;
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
  private readonly _startWord: number;
  private readonly _endWord: number;
  private readonly _startMask: number;
  private readonly _endMask: number;
  private _cursor: number;
  private _wordIdx: number;
  private _pendingWord: number;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyBitSet, from: number, to: number) {
    this._source = source;
    this._from = from;
    this._to = to;
    if (from < to) {
      this._startWord = from >>> 5;
      this._endWord = (to - 1) >>> 5;
      this._startMask = ~0 << (from & 31);
      this._endMask = ~0 >>> (31 - ((to - 1) & 31));
    } else {
      this._startWord = 0;
      this._endWord = -1;
      this._startMask = 0;
      this._endMask = 0;
    }
    this._cursor = -1;
    this._wordIdx = 0;
    this._pendingWord = 0;
    this._currentIndex = 0;
    this._atTailBoundary = true;
    this._stepResult = {
      value: undefined,
      done: false
    };
    this._initFromStart();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._currentIndex = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
    this._initFromStart();
  }

  next(): IteratorStep<number> {
    const bit = this._cursor;
    if (bit === -1) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let w = this._pendingWord;
    if (w !== 0) {
      const lsb = w & -w;
      this._pendingWord = w ^ lsb;
      this._cursor = (this._wordIdx << 5) + (31 - Math.clz32(lsb));
      this._atTailBoundary = false;
    } else {
      const source = this._source;
      const used = source.usedWordCount;
      const lastWord = this._endWord < used ? this._endWord : used - 1;
      let wIdx = this._wordIdx + 1;
      let found = -1;

      while (wIdx <= lastWord) {
        w = source.unsafeWordAt(wIdx);
        if (wIdx === this._endWord) {
          w &= this._endMask;
        }
        if (w !== 0) {
          const lsb = w & -w;
          this._wordIdx = wIdx;
          this._pendingWord = w ^ lsb;
          found = (wIdx << 5) + (31 - Math.clz32(lsb));
          break;
        }
        wIdx++;
      }

      this._cursor = found;
      this._atTailBoundary = found === -1;
    }

    this._currentIndex++;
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

    const wIdx = target >>> 5;
    const bitOff = target & 31;
    let pending = bitOff < 31 ? (source.unsafeWordAt(wIdx) & (~0 << (bitOff + 1))) : 0;
    if (wIdx === this._endWord) {
      pending &= this._endMask;
    }

    this._cursor = target;
    this._wordIdx = wIdx;
    this._pendingWord = pending;
    this._currentIndex--;
    this._atTailBoundary = false;

    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _initFromStart(): void {
    const source = this._source;
    const used = source.usedWordCount;
    if (this._from < this._to && used > 0) {
      const lastWord = this._endWord < used ? this._endWord : used - 1;
      for (let wIdx = this._startWord; wIdx <= lastWord; wIdx++) {
        let word = source.unsafeWordAt(wIdx);
        if (wIdx === this._startWord) {
          word &= this._startMask;
        }
        if (wIdx === this._endWord) {
          word &= this._endMask;
        }
        if (word !== 0) {
          const lsb = word & -word;
          this._cursor = (wIdx << 5) + (31 - Math.clz32(lsb));
          this._wordIdx = wIdx;
          this._pendingWord = word ^ lsb;
          this._atTailBoundary = false;
          return;
        }
      }
    }

    this._cursor = -1;
    this._wordIdx = 0;
    this._pendingWord = 0;
    this._atTailBoundary = true;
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
  private readonly _startWord: number;
  private readonly _endWord: number;
  private readonly _startMask: number;
  private readonly _endMask: number;
  private _cursor: number;
  private _wordIdx: number;
  private _pendingWord: number;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyBitSet, from: number, to: number) {
    this._source = source;
    this._from = from;
    this._to = to;
    if (from < to) {
      this._startWord = from >>> 5;
      this._endWord = (to - 1) >>> 5;
      this._startMask = ~0 << (from & 31);
      this._endMask = ~0 >>> (31 - ((to - 1) & 31));
    } else {
      this._startWord = 0;
      this._endWord = -1;
      this._startMask = 0;
      this._endMask = 0;
    }
    this._cursor = -1;
    this._wordIdx = 0;
    this._pendingWord = 0;
    this._currentIndex = -1;
    this._atHeadBoundary = true;
    this._stepResult = {
      value: undefined,
      done: false
    };
    this._initFromEnd();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._stepResult.value = undefined;
    this._stepResult.done = false;
    this._initFromEnd();
  }

  next(): IteratorStep<number> {
    const bit = this._cursor;
    if (bit === -1) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let w = this._pendingWord;
    if (w !== 0) {
      const bitOff = 31 - Math.clz32(w);
      this._pendingWord = w ^ (1 << bitOff);
      this._cursor = (this._wordIdx << 5) + bitOff;
      this._atHeadBoundary = false;
    } else {
      const source = this._source;
      let wIdx = this._wordIdx - 1;
      let found = -1;

      while (wIdx >= this._startWord) {
        w = source.unsafeWordAt(wIdx);
        if (wIdx === this._startWord) {
          w &= this._startMask;
        }
        if (w !== 0) {
          const bitOff = 31 - Math.clz32(w);
          this._wordIdx = wIdx;
          this._pendingWord = w ^ (1 << bitOff);
          found = (wIdx << 5) + bitOff;
          break;
        }
        wIdx--;
      }

      this._cursor = found;
      this._atHeadBoundary = found === -1;
    }

    this._currentIndex--;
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

    const wIdx = target >>> 5;
    const bitOff = target & 31;
    let pending = bitOff > 0 ? (source.unsafeWordAt(wIdx) & (~0 >>> (32 - bitOff))) : 0;
    if (wIdx === this._startWord) {
      pending &= this._startMask;
    }

    this._cursor = target;
    this._wordIdx = wIdx;
    this._pendingWord = pending;
    this._currentIndex++;
    this._atHeadBoundary = false;

    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _initFromEnd(): void {
    const source = this._source;
    const used = source.usedWordCount;
    if (this._from < this._to && used > 0) {
      const lastWord = this._endWord < used ? this._endWord : used - 1;
      for (let wIdx = lastWord; wIdx >= this._startWord; wIdx--) {
        let word = source.unsafeWordAt(wIdx);
        if (wIdx === this._endWord) {
          word &= this._endMask;
        }
        if (wIdx === this._startWord) {
          word &= this._startMask;
        }
        if (word !== 0) {
          const bitOff = 31 - Math.clz32(word);
          this._cursor = (wIdx << 5) + bitOff;
          this._wordIdx = wIdx;
          this._pendingWord = word ^ (1 << bitOff);
          this._currentIndex = source.countRange(this._from, this._to) - 1;
          this._atHeadBoundary = false;
          return;
        }
      }
    }

    this._cursor = -1;
    this._wordIdx = 0;
    this._pendingWord = 0;
    this._currentIndex = -1;
    this._atHeadBoundary = true;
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
 * Caches each 32-bit word via `unsafeWordAt()` across consecutive bit reads.
 */
export class BitSetBitsIterator implements IRandomAccessIterator<boolean> {
  readonly kind = IteratorKind.RandomAccess;
  readonly direction = 1;
  private readonly _source: IReadonlyBitSet;
  private readonly _hasExplicitLength: boolean;
  private _end: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private _cachedWordIdx: number;
  private _cachedWord: number;
  private readonly _stepResult: { value: boolean | undefined; done: boolean };

  constructor(source: IReadonlyBitSet, bitLength?: number) {
    this._source = source;
    this._hasExplicitLength = bitLength !== undefined;
    this._end = bitLength !== undefined ? bitLength : source.usedWordCount * 32;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._cachedWordIdx = -1;
    this._cachedWord = 0;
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
    this._cachedWordIdx = -1;
    this._cachedWord = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<boolean> {
    if (this._isDone || this._currentIndex >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const idx = this._currentIndex;
    const value = this._readBit(idx);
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
        this._stepResult.value = this._readBit(idx);
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<boolean>;
      }

      return this._returnDone();
    }

    if (this._currentIndex > 0) {
      const idx = this._currentIndex - 1;
      this._currentIndex = idx;
      this._stepResult.value = this._readBit(idx);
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

  private _readBit(idx: number): boolean {
    const wIdx = idx >>> 5;
    if (wIdx !== this._cachedWordIdx) {
      const source = this._source;
      this._cachedWordIdx = wIdx;
      this._cachedWord = wIdx < source.usedWordCount ? source.unsafeWordAt(wIdx) : 0;
    }
    return (this._cachedWord & (1 << (idx & 31))) !== 0;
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
 * Caches each 32-bit word via `unsafeWordAt()` across consecutive bit reads.
 */
export class BitSetReverseBitsIterator implements IRandomAccessIterator<boolean> {
  readonly kind = IteratorKind.RandomAccess;
  readonly direction = -1;
  private readonly _source: IReadonlyBitSet;
  private readonly _hasExplicitLength: boolean;
  private _length: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private _cachedWordIdx: number;
  private _cachedWord: number;
  private readonly _stepResult: { value: boolean | undefined; done: boolean };

  constructor(source: IReadonlyBitSet, bitLength?: number) {
    this._source = source;
    this._hasExplicitLength = bitLength !== undefined;
    const len = bitLength !== undefined ? bitLength : source.usedWordCount * 32;
    this._length = len;
    this._currentIndex = len - 1;
    this._isDone = len === 0;
    this._cachedWordIdx = -1;
    this._cachedWord = 0;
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
    this._cachedWordIdx = -1;
    this._cachedWord = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<boolean> {
    if (this._isDone || this._currentIndex < 0) {
      this._isDone = true;
      return this._returnDone();
    }

    const idx = this._currentIndex;
    const value = this._readBit(idx);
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
        this._stepResult.value = this._readBit(0);
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<boolean>;
      }

      return this._returnDone();
    }

    if (this._currentIndex < len - 1) {
      const idx = this._currentIndex + 1;
      this._currentIndex = idx;
      this._stepResult.value = this._readBit(idx);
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

  private _readBit(idx: number): boolean {
    const wIdx = idx >>> 5;
    if (wIdx !== this._cachedWordIdx) {
      const source = this._source;
      this._cachedWordIdx = wIdx;
      this._cachedWord = wIdx < source.usedWordCount ? source.unsafeWordAt(wIdx) : 0;
    }
    return (this._cachedWord & (1 << (idx & 31))) !== 0;
  }

  private _returnDone(): IteratorStep<boolean> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<boolean>;
  }
}