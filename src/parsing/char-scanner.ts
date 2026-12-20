// src/parsing/char-scanner.ts

import { StdError } from '../errors';
import { buildStringSnippet, formatActualChar } from './_diagnostics';
import { ParseError } from './errors';
import { CharClass } from './interfaces';
import type {
  ICharScanner,
  ICharTable,
  IReadNumberOptions,
  IScannerMark,
} from './interfaces';
import { ASCII_TABLE_BYTES } from './tables';

const TABLE_SIZE = 256;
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
 * Single-pass, zero-allocation cursor scanner over UTF-16 strings (`charCodeAt`).
 *
 * Features:
 * - Monomorphic V8 Hidden Class layout with SMI cursor counters (`offset`, `line`, `column`).
 * - Branchless character class scanning via 256-entry `Uint8Array` lookup tables.
 * - Zero-allocation integer and floating-point parsing (`readInt`, `readFloat`).
 * - Backtracking via reusable {@link IScannerMark} snapshots (`mark` / `restore`).
 */
export class CharScanner implements ICharScanner {
  /**
   * Brand marker for cross-realm structural recognition without `instanceof`.
   * @internal
   */
  readonly _isCharScanner = true as const;

  private _source: string;
  private _length: number;
  private _offset: number;
  private _line: number;
  private _column: number;

  constructor(source = '') {
    this._source = source;
    this._length = source.length;
    this._offset = 0;
    this._line = 1;
    this._column = 1;
  }

  public get source(): string {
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

  public reset(source?: string): this {
    if (source !== undefined) {
      this._source = source;
      this._length = source.length;
    }
    this._offset = 0;
    this._line = 1;
    this._column = 1;
    return this;
  }

  public peek(): number {
    return this._offset < this._length ? this._source.charCodeAt(this._offset) : -1;
  }

  public peekAt(lookahead: number): number {
    const idx = this._offset + (lookahead | 0);
    return idx >= 0 && idx < this._length ? this._source.charCodeAt(idx) : -1;
  }

  public next(): number {
    const pos = this._offset;
    if (pos >= this._length) {
      return -1;
    }

    const src = this._source;
    const code = src.charCodeAt(pos);
    this._offset = pos + 1;

    if (code === CODE_LF) {
      this._line++;
      this._column = 1;
    } else if (code === CODE_CR) {
      if (pos + 1 < this._length && src.charCodeAt(pos + 1) === CODE_LF) {
        this._column++;
      } else {
        this._line++;
        this._column = 1;
      }
    } else {
      this._column++;
    }

    return code;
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
    if (pos >= this._length || this._source.charCodeAt(pos) !== expectedCode) {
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
    const code = this._source.charCodeAt(pos);
    const bytes = table !== undefined ? table.table : ASCII_TABLE_BYTES;
    if ((code >>> 0) >= TABLE_SIZE || (bytes[code] & mask) === 0) {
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
      const code = src.charCodeAt(pos);
      if ((code >>> 0) >= TABLE_SIZE || (bytes[code] & mask) === 0) {
        break;
      }
      pos++;
      if (code === CODE_LF) {
        line++;
        col = 1;
      } else if (code === CODE_CR) {
        if (pos < len && src.charCodeAt(pos) === CODE_LF) {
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
      const code = src.charCodeAt(pos);
      if ((code >>> 0) < TABLE_SIZE && (bytes[code] & stopMask) !== 0) {
        break;
      }
      pos++;
      if (code === CODE_LF) {
        line++;
        col = 1;
      } else if (code === CODE_CR) {
        if (pos < len && src.charCodeAt(pos) === CODE_LF) {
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
    if (stopCode !== CODE_LF && stopCode !== CODE_CR && stopCode >= 0 && stopCode <= 0xffff) {
      const found = src.indexOf(String.fromCharCode(stopCode), start);
      const target = found === -1 ? len : found;
      if (target === start) {
        return 0;
      }
      this._advanceTo(target);
      return target - start;
    }

    let pos = start;
    let line = this._line;
    let col = this._column;

    while (pos < len) {
      const code = src.charCodeAt(pos);
      if (code === stopCode) {
        break;
      }
      pos++;
      if (code === CODE_LF) {
        line++;
        col = 1;
      } else if (code === CODE_CR) {
        if (pos < len && src.charCodeAt(pos) === CODE_LF) {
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
    const pos = this._offset;
    if (expLen === 0) {
      return true;
    }
    if (pos + expLen > this._length) {
      return false;
    }
    const src = this._source;
    for (let i = 0; i < expLen; i++) {
      if (src.charCodeAt(pos + i) !== expected.charCodeAt(i)) {
        return false;
      }
    }
    return true;
  }

  public eatString(expected: string): boolean {
    const expLen = expected.length;
    if (expLen === 0) {
      return true;
    }
    const pos = this._offset;
    if (expLen === 1) {
      if (pos >= this._length || this._source.charCodeAt(pos) !== expected.charCodeAt(0)) {
        return false;
      }
      this.next();
      return true;
    }
    if (!this.startsWith(expected)) {
      return false;
    }
    this._advanceTo(pos + expLen);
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
      const first = src.charCodeAt(cursor);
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
      const code = src.charCodeAt(cursor);
      let digit = -1;
      if (code >= CODE_DIGIT_0 && code <= CODE_DIGIT_9) {
        digit = code - CODE_DIGIT_0;
      } else if (code >= CODE_UPPER_A && code <= CODE_UPPER_Z) {
        digit = code - CODE_UPPER_A + HEX_ALPHA_OFFSET;
      } else if (code >= CODE_LOWER_A && code <= CODE_LOWER_Z) {
        digit = code - CODE_LOWER_A + HEX_ALPHA_OFFSET;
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
      const first = src.charCodeAt(cursor);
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
      const code = src.charCodeAt(cursor);
      if (code < CODE_DIGIT_0 || code > CODE_DIGIT_9) {
        break;
      }
      intPart = intPart * 10 + (code - CODE_DIGIT_0);
      intDigits++;
      cursor++;
    }

    let fracPart = 0;
    let fracDivisor = 1;
    let fracDigits = 0;
    if (cursor < len && src.charCodeAt(cursor) === CODE_DOT) {
      cursor++;
      while (cursor < len) {
        const code = src.charCodeAt(cursor);
        if (code < CODE_DIGIT_0 || code > CODE_DIGIT_9) {
          break;
        }
        fracPart = fracPart * 10 + (code - CODE_DIGIT_0);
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
      const expChar = src.charCodeAt(cursor);
      if (expChar === CODE_LOWER_E || expChar === CODE_UPPER_E) {
        const expStart = cursor;
        cursor++;
        let expSign = 1;
        if (cursor < len) {
          const signChar = src.charCodeAt(cursor);
          if (signChar === CODE_MINUS) {
            expSign = -1;
            cursor++;
          } else if (signChar === CODE_PLUS) {
            cursor++;
          }
        }

        let expVal = 0;
        let expDigits = 0;
        while (cursor < len) {
          const code = src.charCodeAt(cursor);
          if (code < CODE_DIGIT_0 || code > CODE_DIGIT_9) {
            break;
          }
          expVal = expVal * 10 + (code - CODE_DIGIT_0);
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
        `Cannot restore CharScanner mark at offset ${target} outside [0, ${this._length}]`,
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

  public slice(start: number, end: number): string {
    return this._source.slice(start, end);
  }

  public sliceEquals(start: number, end: number, expected: string): boolean {
    const sliceLen = end - start;
    if (sliceLen !== expected.length || start < 0 || end > this._length) {
      return false;
    }
    const src = this._source;
    for (let i = 0; i < sliceLen; i++) {
      if (src.charCodeAt(start + i) !== expected.charCodeAt(i)) {
        return false;
      }
    }
    return true;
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
        const code = src.charCodeAt(i);
        if (code === CODE_LF) {
          line++;
          column = 1;
        } else if (code === CODE_CR) {
          if (i + 1 < clampedOffset && src.charCodeAt(i + 1) === CODE_LF) {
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

    const actualCode = clampedOffset < this._length
      ? this._source.charCodeAt(clampedOffset)
      : -1;

    throw new ParseError(message, {
      offset: clampedOffset,
      line,
      column,
      expected,
      actual: formatActualChar(actualCode),
      snippet: buildStringSnippet(this._source, clampedOffset),
    });
  }

  private _advanceTo(targetOffset: number): void {
    const src = this._source;
    const limit = this._length;
    let pos = this._offset;
    let line = this._line;
    let col = this._column;

    while (pos < targetOffset) {
      const code = src.charCodeAt(pos);
      pos++;
      if (code === CODE_LF) {
        line++;
        col = 1;
      } else if (code === CODE_CR) {
        if (pos < limit && src.charCodeAt(pos) === CODE_LF) {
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
