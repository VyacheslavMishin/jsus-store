// src/parsing/byte-scanner.ts

import { StdError } from '../errors';
import { buildByteSnippet, formatActualByte } from './_diagnostics';
import { ParseError } from './errors';
import { CharClass, Utf8DecodeStatus } from './interfaces';
import type {
  IByteScanner,
  ICharTable,
  IReadNumberOptions,
  IScannerMark,
  IUtf8DecoderState,
} from './interfaces';
import { ASCII_TABLE_BYTES } from './tables';
import {
  createUtf8DecoderState,
  decodeUtf8Slice,
  resetUtf8DecoderState,
  stepUtf8Decoder,
} from './utf8';

const EMPTY_BYTES = new Uint8Array(0);
const ASCII_MAX = 0x7f;
const CODE_LF = 10;
const CODE_CR = 13;
const CODE_PLUS = 43;
const CODE_MINUS = 45;
const CODE_DOT = 46;
const CODE_DIGIT_0 = 48;
const CODE_DIGIT_9 = 57;
const CODE_UPPER_A = 65;
const CODE_UPPER_E = 69;
const CODE_UPPER_Z = 90;
const CODE_LOWER_A = 97;
const CODE_LOWER_E = 101;
const CODE_LOWER_Z = 122;

const MIN_RADIX = 2;
const MAX_RADIX = 36;
const DEFAULT_RADIX = 10;
const HEX_ALPHA_OFFSET = 10;

/**
 * Single-pass, zero-allocation cursor scanner over `Uint8Array` buffers (UTF-8 and binary).
 *
 * Features:
 * - Monomorphic V8 Hidden Class layout with SMI cursor counters (`offset`, `line`, `column`).
 * - Branchless byte classification via 256-entry `Uint8Array` lookup tables.
 * - Zero-allocation integer and floating-point parsing (`readInt`, `readFloat`).
 * - RFC 3629 UTF-8 code point decoding (`nextUtf8CodePoint`) and zero-copy views (`subarray`).
 */
export class ByteScanner implements IByteScanner {
  /**
   * Brand marker for cross-realm structural recognition without `instanceof`.
   * @internal
   */
  readonly _isByteScanner = true as const;

  private _source: Uint8Array;
  private _length: number;
  private _offset: number;
  private _line: number;
  private _column: number;
  private readonly _utf8State: IUtf8DecoderState;

  constructor(source: Uint8Array = EMPTY_BYTES) {
    this._source = source;
    this._length = source.length;
    this._offset = 0;
    this._line = 1;
    this._column = 1;
    this._utf8State = createUtf8DecoderState();
  }

  public get source(): Uint8Array {
    return this._source;
  }

  public get length(): number {
    return this._length;
  }

  public get offset(): number {
    return this._offset;
  }

  public get remaining(): number {
    return this._length - this._offset;
  }

  public get line(): number {
    return this._line;
  }

  public get column(): number {
    return this._column;
  }

  public get isEOF(): boolean {
    return this._offset >= this._length;
  }

  public reset(source?: Uint8Array): this {
    if (source !== undefined) {
      this._source = source;
      this._length = source.length;
    }
    this._offset = 0;
    this._line = 1;
    this._column = 1;
    resetUtf8DecoderState(this._utf8State);
    return this;
  }

  public peek(): number {
    return this._offset < this._length ? this._source[this._offset] : -1;
  }

  public peekAt(lookahead: number): number {
    const idx = this._offset + (lookahead | 0);
    return idx >= 0 && idx < this._length ? this._source[idx] : -1;
  }

  public next(): number {
    const pos = this._offset;
    if (pos >= this._length) {
      return -1;
    }

    const src = this._source;
    const byte = src[pos];
    this._offset = pos + 1;

    if (byte === CODE_LF) {
      this._line++;
      this._column = 1;
    } else if (byte === CODE_CR) {
      if (pos + 1 < this._length && src[pos + 1] === CODE_LF) {
        this._column++;
      } else {
        this._line++;
        this._column = 1;
      }
    } else {
      this._column++;
    }

    return byte;
  }

  public skip(count = 1): number {
    const n = count | 0;
    if (n <= 0 || this._offset >= this._length) {
      return 0;
    }

    const start = this._offset;
    const target = start + n < this._length ? start + n : this._length;
    this._advanceTo(target);
    return target - start;
  }

  public eat(expectedCode: number): boolean {
    const pos = this._offset;
    if (pos >= this._length || this._source[pos] !== expectedCode) {
      return false;
    }
    this.next();
    return true;
  }

  public eatClass(mask: number, table?: ICharTable): boolean {
    const pos = this._offset;
    if (pos >= this._length) {
      return false;
    }
    const byte = this._source[pos];
    const bytes = table !== undefined ? table.table : ASCII_TABLE_BYTES;
    if ((bytes[byte] & mask) === 0) {
      return false;
    }
    this.next();
    return true;
  }

  public eatWhile(mask: number, table?: ICharTable): number {
    const start = this._offset;
    const len = this._length;
    if (start >= len) {
      return 0;
    }

    const src = this._source;
    const bytes = table !== undefined ? table.table : ASCII_TABLE_BYTES;
    let pos = start;
    let line = this._line;
    let col = this._column;

    while (pos < len) {
      const byte = src[pos];
      if ((bytes[byte] & mask) === 0) {
        break;
      }
      pos++;
      if (byte === CODE_LF) {
        line++;
        col = 1;
      } else if (byte === CODE_CR) {
        if (pos < len && src[pos] === CODE_LF) {
          col++;
        } else {
          line++;
          col = 1;
        }
      } else {
        col++;
      }
    }

    this._offset = pos;
    this._line = line;
    this._column = col;
    return pos - start;
  }

  public eatUntilClass(stopMask: number, table?: ICharTable): number {
    const start = this._offset;
    const len = this._length;
    if (start >= len) {
      return 0;
    }

    const src = this._source;
    const bytes = table !== undefined ? table.table : ASCII_TABLE_BYTES;
    let pos = start;
    let line = this._line;
    let col = this._column;

    while (pos < len) {
      const byte = src[pos];
      if ((bytes[byte] & stopMask) !== 0) {
        break;
      }
      pos++;
      if (byte === CODE_LF) {
        line++;
        col = 1;
      } else if (byte === CODE_CR) {
        if (pos < len && src[pos] === CODE_LF) {
          col++;
        } else {
          line++;
          col = 1;
        }
      } else {
        col++;
      }
    }

    this._offset = pos;
    this._line = line;
    this._column = col;
    return pos - start;
  }

  public eatUntil(stopCode: number): number {
    const start = this._offset;
    const len = this._length;
    if (start >= len) {
      return 0;
    }

    const src = this._source;
    let pos = start;
    let line = this._line;
    let col = this._column;

    while (pos < len) {
      const byte = src[pos];
      if (byte === stopCode) {
        break;
      }
      pos++;
      if (byte === CODE_LF) {
        line++;
        col = 1;
      } else if (byte === CODE_CR) {
        if (pos < len && src[pos] === CODE_LF) {
          col++;
        } else {
          line++;
          col = 1;
        }
      } else {
        col++;
      }
    }

    this._offset = pos;
    this._line = line;
    this._column = col;
    return pos - start;
  }

  public skipWhitespace(includeNewlines = false): number {
    const mask = includeNewlines
      ? CharClass.Whitespace | CharClass.Newline
      : CharClass.Whitespace;
    return this.eatWhile(mask);
  }
  public startsWith(expected: string): boolean {
    const expLen = expected.length;
    if (expLen === 0) {
      return true;
    }

    const pos = this._offset;
    const src = this._source;
    const len = this._length;

    // Fast path when `expected` is pure ASCII (1 byte === 1 UTF-16 code unit)
    let isAscii = true;
    for (let i = 0; i < expLen; i++) {
      if (expected.charCodeAt(i) > ASCII_MAX) {
        isAscii = false;
        break;
      }
    }

    if (isAscii) {
      if (pos + expLen > len) {
        return false;
      }
      for (let i = 0; i < expLen; i++) {
        if (src[pos + i] !== expected.charCodeAt(i)) {
          return false;
        }
      }
      return true;
    }

    // Multi-byte UTF-8 match (upper bound: 3 UTF-8 bytes per UTF-16 code unit)
    const maxBytes = expLen * 3;
    const end = pos + maxBytes < len ? pos + maxBytes : len;
    return decodeUtf8Slice(src, pos, end).startsWith(expected);
  }

  public eatString(expected: string): boolean {
    const expLen = expected.length;
    if (expLen === 0) {
      return true;
    }

    const pos = this._offset;
    const src = this._source;
    const len = this._length;

    let isAscii = true;
    for (let i = 0; i < expLen; i++) {
      if (expected.charCodeAt(i) > ASCII_MAX) {
        isAscii = false;
        break;
      }
    }

    if (isAscii) {
      if (pos + expLen > len) {
        return false;
      }
      for (let i = 0; i < expLen; i++) {
        if (src[pos + i] !== expected.charCodeAt(i)) {
          return false;
        }
      }
      this._advanceTo(pos + expLen);
      return true;
    }

    // Encode/walk exact UTF-8 byte span matching `expected`
    let cursor = pos;
    let utf16Index = 0;
    const state = this._utf8State;
    resetUtf8DecoderState(state);

    while (utf16Index < expLen && cursor < len) {
      const status = stepUtf8Decoder(state, src[cursor]);
      cursor++;
      if (status === Utf8DecodeStatus.Error) {
        resetUtf8DecoderState(state);
        return false;
      }
      if (status === Utf8DecodeStatus.Accept) {
        const cp = state.codePoint;
        if (cp <= 0xffff) {
          if (expected.charCodeAt(utf16Index) !== cp) {
            return false;
          }
          utf16Index++;
        } else {
          if (utf16Index + 1 >= expLen) {
            return false;
          }
          const adjusted = cp - 0x10000;
          const hi = 0xd800 + (adjusted >>> 10);
          const lo = 0xdc00 + (adjusted & 0x3ff);
          if (
            expected.charCodeAt(utf16Index) !== hi ||
            expected.charCodeAt(utf16Index + 1) !== lo
          ) {
            return false;
          }
          utf16Index += 2;
        }
      }
    }

    if (utf16Index !== expLen) {
      resetUtf8DecoderState(state);
      return false;
    }

    this._advanceTo(cursor);
    return true;
  }

  public readInt(options?: IReadNumberOptions): number {
    const pos = this._offset;
    const len = this._length;
    if (pos >= len) {
      return Number.NaN;
    }

    const radix = options?.radix ?? DEFAULT_RADIX;
    if ((radix | 0) !== radix || radix < MIN_RADIX || radix > MAX_RADIX) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly radix: number }>(
        `Invalid radix: expected integer in [${MIN_RADIX}, ${MAX_RADIX}], got ${radix}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { radix },
        }
      );
    }

    const allowSign = options?.allowSign !== false;
    const src = this._source;
    let cursor = pos;
    let sign = 1;

    if (allowSign) {
      const first = src[cursor];
      if (first === CODE_MINUS) {
        sign = -1;
        cursor++;
      } else if (first === CODE_PLUS) {
        cursor++;
      }
    }

    let value = 0;
    let digits = 0;

    while (cursor < len) {
      const byte = src[cursor];
      let digit = -1;
      if (byte >= CODE_DIGIT_0 && byte <= CODE_DIGIT_9) {
        digit = byte - CODE_DIGIT_0;
      } else if (byte >= CODE_UPPER_A && byte <= CODE_UPPER_Z) {
        digit = byte - CODE_UPPER_A + HEX_ALPHA_OFFSET;
      } else if (byte >= CODE_LOWER_A && byte <= CODE_LOWER_Z) {
        digit = byte - CODE_LOWER_A + HEX_ALPHA_OFFSET;
      }

      if (digit < 0 || digit >= radix) {
        break;
      }

      value = value * radix + digit;
      digits++;
      cursor++;
    }

    if (digits === 0) {
      return Number.NaN;
    }

    this._column += cursor - pos;
    this._offset = cursor;
    return sign * value;
  }

  public readFloat(options?: IReadNumberOptions): number {
    const pos = this._offset;
    const len = this._length;
    if (pos >= len) {
      return Number.NaN;
    }

    const allowSign = options?.allowSign !== false;
    const allowExponent = options?.allowExponent !== false;
    const src = this._source;
    let cursor = pos;
    let sign = 1;

    if (allowSign) {
      const first = src[cursor];
      if (first === CODE_MINUS) {
        sign = -1;
        cursor++;
      } else if (first === CODE_PLUS) {
        cursor++;
      }
    }

    let intPart = 0;
    let intDigits = 0;
    while (cursor < len) {
      const byte = src[cursor];
      if (byte < CODE_DIGIT_0 || byte > CODE_DIGIT_9) {
        break;
      }
      intPart = intPart * 10 + (byte - CODE_DIGIT_0);
      intDigits++;
      cursor++;
    }

    let fracPart = 0;
    let fracDivisor = 1;
    let fracDigits = 0;
    if (cursor < len && src[cursor] === CODE_DOT) {
      cursor++;
      while (cursor < len) {
        const byte = src[cursor];
        if (byte < CODE_DIGIT_0 || byte > CODE_DIGIT_9) {
          break;
        }
        fracPart = fracPart * 10 + (byte - CODE_DIGIT_0);
        fracDivisor *= 10;
        fracDigits++;
        cursor++;
      }
    }

    if (intDigits === 0 && fracDigits === 0) {
      return Number.NaN;
    }

    let result = intPart + fracPart / fracDivisor;

    if (allowExponent && cursor < len) {
      const expByte = src[cursor];
      if (expByte === CODE_LOWER_E || expByte === CODE_UPPER_E) {
        const expStart = cursor;
        cursor++;
        let expSign = 1;
        if (cursor < len) {
          const signByte = src[cursor];
          if (signByte === CODE_MINUS) {
            expSign = -1;
            cursor++;
          } else if (signByte === CODE_PLUS) {
            cursor++;
          }
        }

        let expVal = 0;
        let expDigits = 0;
        while (cursor < len) {
          const byte = src[cursor];
          if (byte < CODE_DIGIT_0 || byte > CODE_DIGIT_9) {
            break;
          }
          expVal = expVal * 10 + (byte - CODE_DIGIT_0);
          expDigits++;
          cursor++;
        }

        if (expDigits > 0) {
          result *= Math.pow(10, expSign * expVal);
        } else {
          cursor = expStart;
        }
      }
    }

    this._column += cursor - pos;
    this._offset = cursor;
    return sign * result;
  }
  public nextUtf8CodePoint(): number {
    const start = this._offset;
    const len = this._length;
    if (start >= len) {
      return -1;
    }

    const src = this._source;
    const first = src[start];
    if (first <= ASCII_MAX) {
      this._offset = start + 1;
      if (first === CODE_LF) {
        this._line++;
        this._column = 1;
      } else if (first === CODE_CR) {
        if (start + 1 < len && src[start + 1] === CODE_LF) {
          this._column++;
        } else {
          this._line++;
          this._column = 1;
        }
      } else {
        this._column++;
      }
      return first;
    }

    const state = this._utf8State;
    resetUtf8DecoderState(state);
    let cursor = start;

    while (cursor < len) {
      const status = stepUtf8Decoder(state, src[cursor]);
      cursor++;
      if (status === Utf8DecodeStatus.Accept) {
        this._offset = cursor;
        this._column++;
        return state.codePoint;
      }
      if (status === Utf8DecodeStatus.Error) {
        resetUtf8DecoderState(state);
        this.fail('Malformed UTF-8 byte sequence', 'valid UTF-8 sequence', cursor - 1);
      }
    }

    resetUtf8DecoderState(state);
    this.fail('Unexpected EOF inside multi-byte UTF-8 sequence', 'UTF-8 continuation byte', start);
  }

  public mark(out?: IScannerMark): IScannerMark {
    if (out !== undefined) {
      out.offset = this._offset;
      out.line = this._line;
      out.column = this._column;
      return out;
    }
    return {
      offset: this._offset,
      line: this._line,
      column: this._column,
    };
  }

  public restore(mark: IScannerMark): void {
    const target = mark.offset | 0;
    if (target < 0 || target > this._length) {
      throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly offset: number; readonly length: number }>(
        `Cannot restore ByteScanner mark at offset ${target} outside [0, ${this._length}]`,
        {
          code: 'ERR_OUT_OF_BOUNDS',
          context: { offset: target, length: this._length },
        }
      );
    }
    this._offset = target;
    this._line = mark.line;
    this._column = mark.column;
  }

  public subarray(start: number, end: number): Uint8Array {
    return this._source.subarray(start, end);
  }

  public slice(start: number, end: number): string {
    return decodeUtf8Slice(this._source, start, end);
  }

  public sliceEquals(start: number, end: number, expected: string): boolean {
    if (start < 0 || end > this._length || start > end) {
      return false;
    }
    const byteLen = end - start;
    const expLen = expected.length;
    if (byteLen === expLen) {
      const src = this._source;
      let allAscii = true;
      for (let i = 0; i < byteLen; i++) {
        const b = src[start + i];
        if (b > ASCII_MAX) {
          allAscii = false;
          break;
        }
        if (b !== expected.charCodeAt(i)) {
          return false;
        }
      }
      if (allAscii) {
        return true;
      }
    }
    return decodeUtf8Slice(this._source, start, end) === expected;
  }

  public fail(message: string, expected?: string, atOffset?: number): never {
    const targetOffset = atOffset !== undefined ? (atOffset | 0) : this._offset;
    const clampedOffset = targetOffset < 0
      ? 0
      : targetOffset > this._length
        ? this._length
        : targetOffset;

    let line = this._line;
    let column = this._column;

    if (clampedOffset !== this._offset) {
      line = 1;
      column = 1;
      const src = this._source;
      for (let i = 0; i < clampedOffset; i++) {
        const byte = src[i];
        if (byte === CODE_LF) {
          line++;
          column = 1;
        } else if (byte === CODE_CR) {
          if (i + 1 < clampedOffset && src[i + 1] === CODE_LF) {
            column++;
          } else {
            line++;
            column = 1;
          }
        } else {
          column++;
        }
      }
    }

    const actualByte = clampedOffset < this._length
      ? this._source[clampedOffset]
      : -1;

    throw new ParseError(message, {
      offset: clampedOffset,
      line,
      column,
      expected,
      actual: formatActualByte(actualByte),
      snippet: buildByteSnippet(this._source, clampedOffset),
    });
  }

  private _advanceTo(targetOffset: number): void {
    const src = this._source;
    const limit = this._length;
    let pos = this._offset;
    let line = this._line;
    let col = this._column;

    while (pos < targetOffset) {
      const byte = src[pos];
      pos++;
      if (byte === CODE_LF) {
        line++;
        col = 1;
      } else if (byte === CODE_CR) {
        if (pos < limit && src[pos] === CODE_LF) {
          col++;
        } else {
          line++;
          col = 1;
        }
      } else {
        col++;
      }
    }

    this._offset = pos;
    this._line = line;
    this._column = col;
  }
}
