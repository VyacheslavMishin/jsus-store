import { IteratorKind } from '../../core';
import type { IBidirectionalIterator, IRandomAccessIterator, IteratorStep } from '../../core';

/**
 * Zero-allocation forward random-access iterator (`direction = 1`) over UTF-16 code units of a string.
 * Supports O(1) `seek()`, pendulum `prev()` stepping, and reusable `reset(source?)`.
 */
export class StringUtf16RandomAccessIterator implements IRandomAccessIterator<string> {
  readonly kind = IteratorKind.RandomAccess;
  readonly direction = 1;
  private _source: string;
  private _end: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: string | undefined; done: boolean };

  constructor(source: string) {
    this._source = source;
    this._end = source.length;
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

  reset(source?: string): void {
    if (source !== undefined) {
      this._source = source;
    }
    this._end = this._source.length;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<string> {
    if (this._isDone || this._currentIndex >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const value = this._source[this._currentIndex];
    this._currentIndex++;

    if (this._currentIndex >= this._end) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<string>;
  }

  prev(): IteratorStep<string> {
    if (this._end === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    if (this._isDone) {
      if (this._currentIndex === this._end) {
        this._currentIndex = this._end - 1;
        this._isDone = false;
        this._stepResult.value = this._source[this._currentIndex];
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<string>;
      }

      return this._returnDone();
    }

    if (this._currentIndex > 0) {
      this._currentIndex--;
      this._stepResult.value = this._source[this._currentIndex];
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<string>;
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

  [Symbol.iterator](): Iterator<string> {
    return this;
  }

  private _returnDone(): IteratorStep<string> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<string>;
  }
}


const HIGH_SURROGATE_START = 0xd800;
const HIGH_SURROGATE_END = 0xdbff;
const LOW_SURROGATE_START = 0xdc00;
const LOW_SURROGATE_END = 0xdfff;
/**
 * Zero-allocation bidirectional iterator over numeric Unicode code points (`0x0000..0x10FFFF`).
 * Properly decodes UTF-16 surrogate pairs when stepping both forward (`next`) and backward (`prev`).
 */
export class StringUnicodeCodePointIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private _source: string;
  private _end: number;
  private _offset: number;
  private _codePointIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: string) {
    this._source = source;
    this._end = source.length;
    this._offset = 0;
    this._codePointIndex = 0;
    this._isDone = this._end === 0;

    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._codePointIndex;
  }

  reset(source?: string): void {
    if (source !== undefined) {
      this._source = source;
    }
    this._end = this._source.length;
    this._offset = 0;
    this._codePointIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<number> {
    if (this._isDone || this._offset >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const src = this._source;
    const first = src.charCodeAt(this._offset);
    let codePoint = first;
    let step = 1;

    if (
      first >= HIGH_SURROGATE_START &&
      first <= HIGH_SURROGATE_END &&
      this._offset + 1 < this._end
    ) {
      const second = src.charCodeAt(this._offset + 1);
      if (second >= LOW_SURROGATE_START && second <= LOW_SURROGATE_END) {
        codePoint = ((first - HIGH_SURROGATE_START) << 10) + (second - LOW_SURROGATE_START) + 0x10000;
        step = 2;
      }
    }

    this._offset += step;
    this._codePointIndex++;

    if (this._offset >= this._end) {
      this._isDone = true;
    }

    this._stepResult.value = codePoint;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  prev(): IteratorStep<number> {
    if (this._end === 0 || this._offset <= 0) {
      if (this._end === 0) {
        this._isDone = true;
      }
      return this._returnDone();
    }

    const src = this._source;
    const lastIdx = this._offset - 1;
    const last = src.charCodeAt(lastIdx);
    let codePoint = last;
    let step = 1;

    if (
      last >= LOW_SURROGATE_START &&
      last <= LOW_SURROGATE_END &&
      lastIdx - 1 >= 0
    ) {
      const prevUnit = src.charCodeAt(lastIdx - 1);
      if (prevUnit >= HIGH_SURROGATE_START && prevUnit <= HIGH_SURROGATE_END) {
        codePoint = ((prevUnit - HIGH_SURROGATE_START) << 10) + (last - LOW_SURROGATE_START) + 0x10000;
        step = 2;
      }
    }

    this._offset -= step;
    this._codePointIndex--;
    this._isDone = false;

    this._stepResult.value = codePoint;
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
 * Zero-allocation reverse random-access iterator (`direction = -1`) traversing UTF-16 code units from end to start.
 * Exposes string code-unit indices and supports pendulum `prev()` recovery at the left boundary (`index = -1`).
 */
export class StringUtf16ReverseIterator implements IRandomAccessIterator<string> {
  readonly kind = IteratorKind.RandomAccess;
  readonly direction = -1;
  private _source: string;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: string | undefined; done: boolean };

  constructor(source: string) {
    this._source = source;
    this._currentIndex = source.length - 1;
    this._isDone = source.length === 0;

    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(source?: string): void {
    if (source !== undefined) {
      this._source = source;
    }
    const len = this._source.length;
    this._currentIndex = len - 1;
    this._isDone = len === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<string> {
    if (this._isDone || this._currentIndex < 0) {
      this._isDone = true;
      return this._returnDone();
    }

    const value = this._source[this._currentIndex];
    this._currentIndex--;

    if (this._currentIndex < 0) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<string>;
  }

  prev(): IteratorStep<string> {
    const len = this._source.length;
    if (len === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    if (this._isDone) {
      if (this._currentIndex === -1) {
        this._currentIndex = 0;
        this._isDone = false;
        this._stepResult.value = this._source[0];
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<string>;
      }

      return this._returnDone();
    }

    if (this._currentIndex < len - 1) {
      this._currentIndex++;
      this._stepResult.value = this._source[this._currentIndex];
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<string>;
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
    const len = this._source.length;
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

  [Symbol.iterator](): Iterator<string> {
    return this;
  }

  private _returnDone(): IteratorStep<string> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<string>;
  }
}


/**
 * Zero-allocation bidirectional iterator over full Unicode characters (`string` of 1 or 2 UTF-16 code units).
 * Preserves surrogate pairs intact when stepping both forward (`next`) and backward (`prev`).
 */
export class StringUnicodeCharIterator implements IBidirectionalIterator<string> {
  readonly kind = IteratorKind.Bidirectional;
  private _source: string;
  private _end: number;
  private _offset: number;
  private _charIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: string | undefined; done: boolean };

  constructor(source: string) {
    this._source = source;
    this._end = source.length;
    this._offset = 0;
    this._charIndex = 0;
    this._isDone = this._end === 0;

    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._charIndex;
  }

  reset(source?: string): void {
    if (source !== undefined) {
      this._source = source;
    }
    this._end = this._source.length;
    this._offset = 0;
    this._charIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<string> {
    if (this._isDone || this._offset >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const src = this._source;
    const offset = this._offset;
    const first = src.charCodeAt(offset);
    let value: string;
    let step = 1;

    if (
      first >= HIGH_SURROGATE_START &&
      first <= HIGH_SURROGATE_END &&
      offset + 1 < this._end
    ) {
      const second = src.charCodeAt(offset + 1);
      if (second >= LOW_SURROGATE_START && second <= LOW_SURROGATE_END) {
        value = src.slice(offset, offset + 2);
        step = 2;
      } else {
        value = src[offset];
      }
    } else {
      value = src[offset];
    }

    this._offset += step;
    this._charIndex++;

    if (this._offset >= this._end) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<string>;
  }

  prev(): IteratorStep<string> {
    if (this._end === 0 || this._offset <= 0) {
      if (this._end === 0) {
        this._isDone = true;
      }
      return this._returnDone();
    }

    const src = this._source;
    const lastIdx = this._offset - 1;
    const last = src.charCodeAt(lastIdx);
    let value: string;
    let step = 1;

    if (
      last >= LOW_SURROGATE_START &&
      last <= LOW_SURROGATE_END &&
      lastIdx - 1 >= 0
    ) {
      const prevUnit = src.charCodeAt(lastIdx - 1);
      if (prevUnit >= HIGH_SURROGATE_START && prevUnit <= HIGH_SURROGATE_END) {
        value = src.slice(lastIdx - 1, lastIdx + 1);
        step = 2;
      } else {
        value = src[lastIdx];
      }
    } else {
      value = src[lastIdx];
    }

    this._offset -= step;
    this._charIndex--;
    this._isDone = false;

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<string>;
  }

  [Symbol.iterator](): Iterator<string> {
    return this;
  }

  private _returnDone(): IteratorStep<string> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<string>;
  }
}
