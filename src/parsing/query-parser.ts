// src/parsing/query-parser.ts

import { IteratorKind } from '../core';
import type { IteratorStep } from '../core';
import { StdError } from '../errors';
import {
  buildByteSnippet,
  buildStringSnippet,
  formatActualByte,
  formatActualChar,
} from './_diagnostics';
import { ParseError } from './errors';
import { CharClass, Utf8DecodeStatus } from './interfaces';
import type {
  IQueryEntryView,
  IQueryParser,
  IQueryParserOptions,
  IUtf8DecoderState,
} from './interfaces';
import { ASCII_TABLE_BYTES } from './tables';
import {
  createUtf8DecoderState,
  decodeUtf8Slice,
  resetUtf8DecoderState,
  stepUtf8Decoder,
} from './utf8';

const DEFAULT_MAX_PARAMS = 1000;
const MAX_SMI = 0x3fffffff;
const EMPTY_BYTES = new Uint8Array(0);
const TABLE_SIZE = 256;
const ASCII_MAX = 0x7f;

const CHAR_SCRATCH_CHUNK = 256;
const BMP_MAX = 0xffff;
const SUPPLEMENTARY_OFFSET = 0x10000;
const HIGH_SURROGATE_BASE = 0xd800;
const LOW_SURROGATE_BASE = 0xdc00;
const SURROGATE_PAYLOAD_MASK = 0x3ff;
const SURROGATE_SHIFT = 10;

const CODE_SPACE = 32; // ' '
const CODE_HASH = 35; // '#'
const CODE_PERCENT = 37; // '%'
const CODE_AMP = 38; // '&'
const CODE_PLUS = 43; // '+'
const CODE_MINUS = 45; // '-'
const CODE_DOT = 46; // '.'
const CODE_DIGIT_0 = 48; // '0'
const CODE_DIGIT_1 = 49; // '1'
const CODE_DIGIT_9 = 57; // '9'
const CODE_EQUALS = 61; // '='
const CODE_QUESTION = 63; // '?'
const CODE_UPPER_A = 65; // 'A'
const CODE_UPPER_E = 69; // 'E'
const CODE_UPPER_F = 70; // 'F'
const CODE_LOWER_A = 97; // 'a'
const CODE_LOWER_E = 101; // 'e'
const CODE_LOWER_F = 102; // 'f'

const FLAG_KEY_ENCODED = 1 << 0;
const FLAG_VAL_ENCODED = 1 << 1;
const FLAG_HAS_VALUE = 1 << 2;

function buildHexDecodeTable(): Int8Array {
  const table = new Int8Array(TABLE_SIZE);
  table.fill(-1);
  for (let i = CODE_DIGIT_0; i <= CODE_DIGIT_9; i++) {
    table[i] = i - CODE_DIGIT_0;
  }
  for (let i = CODE_UPPER_A; i <= CODE_UPPER_F; i++) {
    table[i] = i - CODE_UPPER_A + 10;
  }
  for (let i = CODE_LOWER_A; i <= CODE_LOWER_F; i++) {
    table[i] = i - CODE_LOWER_A + 10;
  }
  return table;
}

const HEX_DECODE_TABLE: Int8Array = /*#__PURE__*/ buildHexDecodeTable();

let sharedCharScratch: Uint16Array | null = null;
const SCRATCH_CHUNKS: string[] = [];

function getCharScratch(minLen: number): Uint16Array {
  if (sharedCharScratch === null || sharedCharScratch.length < minLen) {
    let nextCap = sharedCharScratch === null ? CHAR_SCRATCH_CHUNK : sharedCharScratch.length * 2;
    while (nextCap < minLen) {
      nextCap *= 2;
    }
    sharedCharScratch = new Uint16Array(nextCap);
  }
  return sharedCharScratch;
}

function materializeScratch(buf: Uint16Array, count: number): string {
  if (count <= 0) {
    return '';
  }
  if (count <= 8) {
    switch (count) {
      case 1:
        return String.fromCharCode(buf[0]);
      case 2:
        return String.fromCharCode(buf[0], buf[1]);
      case 3:
        return String.fromCharCode(buf[0], buf[1], buf[2]);
      case 4:
        return String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
      case 5:
        return String.fromCharCode(buf[0], buf[1], buf[2], buf[3], buf[4]);
      case 6:
        return String.fromCharCode(buf[0], buf[1], buf[2], buf[3], buf[4], buf[5]);
      case 7:
        return String.fromCharCode(buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6]);
      default:
        return String.fromCharCode(buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6], buf[7]);
    }
  }
  if (count <= CHAR_SCRATCH_CHUNK) {
    const view = count === buf.length ? buf : buf.subarray(0, count);
    return String.fromCharCode.apply(null, view as unknown as number[]);
  }

  SCRATCH_CHUNKS.length = 0;
  let offset = 0;
  while (offset < count) {
    const end = offset + CHAR_SCRATCH_CHUNK < count ? offset + CHAR_SCRATCH_CHUNK : count;
    const view = buf.subarray(offset, end);
    SCRATCH_CHUNKS.push(String.fromCharCode.apply(null, view as unknown as number[]));
    offset = end;
  }
  const result = SCRATCH_CHUNKS.join('');
  SCRATCH_CHUNKS.length = 0;
  return result;
}

function appendCodePointToScratch(scratch: Uint16Array, outLen: number, cp: number): number {
  if (cp <= BMP_MAX) {
    scratch[outLen] = cp;
    return outLen + 1;
  }
  const adjusted = cp - SUPPLEMENTARY_OFFSET;
  scratch[outLen] = HIGH_SURROGATE_BASE + (adjusted >>> SURROGATE_SHIFT);
  scratch[outLen + 1] = LOW_SURROGATE_BASE + (adjusted & SURROGATE_PAYLOAD_MASK);
  return outLen + 2;
}

function decodePercentString(
  src: string,
  start: number,
  end: number,
  plusAsSpace: boolean,
  utf8State: IUtf8DecoderState
): string {
  const len = end - start;
  if (len <= 0) {
    return '';
  }

  const scratch = getCharScratch(len);
  let outLen = 0;
  let i = start;
  resetUtf8DecoderState(utf8State);

  while (i < end) {
    const code = src.charCodeAt(i);
    if (code === CODE_PERCENT) {
      const c1 = i + 1 < end ? src.charCodeAt(i + 1) : -1;
      const c2 = i + 2 < end ? src.charCodeAt(i + 2) : -1;
      const hi = (c1 >>> 0) < TABLE_SIZE ? HEX_DECODE_TABLE[c1] : -1;
      const lo = (c2 >>> 0) < TABLE_SIZE ? HEX_DECODE_TABLE[c2] : -1;
      if ((hi | lo) < 0) {
        resetUtf8DecoderState(utf8State);
        throw new ParseError('Invalid percent-encoding sequence in query string', {
          offset: i,
          line: 1,
          column: i + 1,
          expected: 'two hexadecimal digits after %',
          actual: c1 < 0 ? 'EOF' : formatActualChar(hi < 0 ? c1 : c2),
          snippet: buildStringSnippet(src, i),
        });
      }

      const byte = (hi << 4) | lo;
      const status = stepUtf8Decoder(utf8State, byte);
      if (status === Utf8DecodeStatus.Error) {
        resetUtf8DecoderState(utf8State);
        throw new ParseError('Malformed UTF-8 byte sequence in percent-encoded query', {
          offset: i,
          line: 1,
          column: i + 1,
          expected: 'valid UTF-8 percent-encoded sequence',
          actual: formatActualChar(code),
          snippet: buildStringSnippet(src, i),
        });
      }
      if (status === Utf8DecodeStatus.Accept) {
        outLen = appendCodePointToScratch(scratch, outLen, utf8State.codePoint);
      }
      i += 3;
      continue;
    }

    if (utf8State.state !== 0) {
      resetUtf8DecoderState(utf8State);
      throw new ParseError('Incomplete multi-byte UTF-8 percent-encoded sequence', {
        offset: i,
        line: 1,
        column: i + 1,
        expected: 'percent-encoded UTF-8 continuation byte (%80..%BF)',
        actual: formatActualChar(code),
        snippet: buildStringSnippet(src, i),
      });
    }

    scratch[outLen++] = plusAsSpace && code === CODE_PLUS ? CODE_SPACE : code;
    i++;
  }

  if (utf8State.state !== 0) {
    resetUtf8DecoderState(utf8State);
    throw new ParseError('Unexpected end of input inside percent-encoded UTF-8 sequence', {
      offset: end,
      line: 1,
      column: end + 1,
      expected: 'percent-encoded UTF-8 continuation byte (%80..%BF)',
      actual: 'EOF',
      snippet: buildStringSnippet(src, end),
    });
  }

  return materializeScratch(scratch, outLen);
}

function decodePercentBytes(
  src: Uint8Array,
  start: number,
  end: number,
  plusAsSpace: boolean,
  utf8State: IUtf8DecoderState
): string {
  const len = end - start;
  if (len <= 0) {
    return '';
  }

  const scratch = getCharScratch(len);
  let outLen = 0;
  let i = start;
  resetUtf8DecoderState(utf8State);

  while (i < end) {
    const b = src[i];
    if (b === CODE_PERCENT) {
      const b1 = i + 1 < end ? src[i + 1] : -1;
      const b2 = i + 2 < end ? src[i + 2] : -1;
      const hi = b1 >= 0 ? HEX_DECODE_TABLE[b1] : -1;
      const lo = b2 >= 0 ? HEX_DECODE_TABLE[b2] : -1;
      if ((hi | lo) < 0) {
        resetUtf8DecoderState(utf8State);
        throw new ParseError('Invalid percent-encoding sequence in query bytes', {
          offset: i,
          line: 1,
          column: i + 1,
          expected: 'two hexadecimal digits after %',
          actual: b1 < 0 ? 'EOF' : formatActualByte(hi < 0 ? b1 : b2),
          snippet: buildByteSnippet(src, i),
        });
      }

      const decodedByte = (hi << 4) | lo;
      const status = stepUtf8Decoder(utf8State, decodedByte);
      if (status === Utf8DecodeStatus.Error) {
        resetUtf8DecoderState(utf8State);
        throw new ParseError('Malformed UTF-8 byte sequence in percent-encoded query', {
          offset: i,
          line: 1,
          column: i + 1,
          expected: 'valid UTF-8 percent-encoded sequence',
          actual: formatActualByte(b),
          snippet: buildByteSnippet(src, i),
        });
      }
      if (status === Utf8DecodeStatus.Accept) {
        outLen = appendCodePointToScratch(scratch, outLen, utf8State.codePoint);
      }
      i += 3;
      continue;
    }

    const effectiveByte = plusAsSpace && b === CODE_PLUS ? CODE_SPACE : b;
    const status = stepUtf8Decoder(utf8State, effectiveByte);
    if (status === Utf8DecodeStatus.Error) {
      resetUtf8DecoderState(utf8State);
      throw new ParseError('Malformed UTF-8 byte sequence in query bytes', {
        offset: i,
        line: 1,
        column: i + 1,
        expected: 'valid UTF-8 byte',
        actual: formatActualByte(b),
        snippet: buildByteSnippet(src, i),
      });
    }
    if (status === Utf8DecodeStatus.Accept) {
      outLen = appendCodePointToScratch(scratch, outLen, utf8State.codePoint);
    }
    i++;
  }

  if (utf8State.state !== 0) {
    resetUtf8DecoderState(utf8State);
    throw new ParseError('Unexpected end of input inside UTF-8 sequence in query bytes', {
      offset: end,
      line: 1,
      column: end + 1,
      expected: 'UTF-8 continuation byte',
      actual: 'EOF',
      snippet: buildByteSnippet(src, end),
    });
  }

  return materializeScratch(scratch, outLen);
}

function parseBoolFromStringRange(src: string, start: number, end: number): boolean | undefined {
  const len = end - start;
  if (len === 1) {
    const c = src.charCodeAt(start);
    if (c === CODE_DIGIT_1) {
      return true;
    }
    if (c === CODE_DIGIT_0) {
      return false;
    }
    return undefined;
  }
  if (len === 4) {
    if (
      src.charCodeAt(start) === 116 && // 't'
      src.charCodeAt(start + 1) === 114 && // 'r'
      src.charCodeAt(start + 2) === 117 && // 'u'
      src.charCodeAt(start + 3) === 101 // 'e'
    ) {
      return true;
    }
    return undefined;
  }
  if (len === 5) {
    if (
      src.charCodeAt(start) === 102 && // 'f'
      src.charCodeAt(start + 1) === 97 && // 'a'
      src.charCodeAt(start + 2) === 108 && // 'l'
      src.charCodeAt(start + 3) === 115 && // 's'
      src.charCodeAt(start + 4) === 101 // 'e'
    ) {
      return false;
    }
  }
  return undefined;
}

function parseBoolFromByteRange(src: Uint8Array, start: number, end: number): boolean | undefined {
  const len = end - start;
  if (len === 1) {
    const b = src[start];
    if (b === CODE_DIGIT_1) {
      return true;
    }
    if (b === CODE_DIGIT_0) {
      return false;
    }
    return undefined;
  }
  if (len === 4) {
    if (
      src[start] === 116 &&
      src[start + 1] === 114 &&
      src[start + 2] === 117 &&
      src[start + 3] === 101
    ) {
      return true;
    }
    return undefined;
  }
  if (len === 5) {
    if (
      src[start] === 102 &&
      src[start + 1] === 97 &&
      src[start + 2] === 108 &&
      src[start + 3] === 115 &&
      src[start + 4] === 101
    ) {
      return false;
    }
  }
  return undefined;
}

function parseIntFromStringRange(src: string, start: number, end: number): number {
  let cursor = start;
  while (cursor < end) {
    const c = src.charCodeAt(cursor);
    if ((c >>> 0) >= TABLE_SIZE || (ASCII_TABLE_BYTES[c] & CharClass.Whitespace) === 0) {
      break;
    }
    cursor++;
  }
  while (end > cursor) {
    const c = src.charCodeAt(end - 1);
    if ((c >>> 0) >= TABLE_SIZE || (ASCII_TABLE_BYTES[c] & CharClass.Whitespace) === 0) {
      break;
    }
    end--;
  }
  if (cursor >= end) {
    return Number.NaN;
  }

  let sign = 1;
  const first = src.charCodeAt(cursor);
  if (first === CODE_MINUS) {
    sign = -1;
    cursor++;
  } else if (first === CODE_PLUS) {
    cursor++;
  }

  if (cursor >= end) {
    return Number.NaN;
  }

  let value = 0;
  while (cursor < end) {
    const code = src.charCodeAt(cursor);
    if (code < CODE_DIGIT_0 || code > CODE_DIGIT_9) {
      return Number.NaN;
    }
    value = value * 10 + (code - CODE_DIGIT_0);
    cursor++;
  }

  return sign * value;
}

function parseIntFromByteRange(src: Uint8Array, start: number, end: number): number {
  let cursor = start;
  while (cursor < end && (ASCII_TABLE_BYTES[src[cursor]] & CharClass.Whitespace) !== 0) {
    cursor++;
  }
  while (end > cursor && (ASCII_TABLE_BYTES[src[end - 1]] & CharClass.Whitespace) !== 0) {
    end--;
  }
  if (cursor >= end) {
    return Number.NaN;
  }

  let sign = 1;
  const first = src[cursor];
  if (first === CODE_MINUS) {
    sign = -1;
    cursor++;
  } else if (first === CODE_PLUS) {
    cursor++;
  }

  if (cursor >= end) {
    return Number.NaN;
  }

  let value = 0;
  while (cursor < end) {
    const b = src[cursor];
    if (b < CODE_DIGIT_0 || b > CODE_DIGIT_9) {
      return Number.NaN;
    }
    value = value * 10 + (b - CODE_DIGIT_0);
    cursor++;
  }

  return sign * value;
}

function parseFloatFromStringRange(src: string, start: number, end: number): number {
  let cursor = start;
  while (cursor < end) {
    const c = src.charCodeAt(cursor);
    if ((c >>> 0) >= TABLE_SIZE || (ASCII_TABLE_BYTES[c] & CharClass.Whitespace) === 0) {
      break;
    }
    cursor++;
  }
  while (end > cursor) {
    const c = src.charCodeAt(end - 1);
    if ((c >>> 0) >= TABLE_SIZE || (ASCII_TABLE_BYTES[c] & CharClass.Whitespace) === 0) {
      break;
    }
    end--;
  }
  if (cursor >= end) {
    return Number.NaN;
  }

  let sign = 1;
  const first = src.charCodeAt(cursor);
  if (first === CODE_MINUS) {
    sign = -1;
    cursor++;
  } else if (first === CODE_PLUS) {
    cursor++;
  }

  let intPart = 0;
  let intDigits = 0;
  while (cursor < end) {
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
  if (cursor < end && src.charCodeAt(cursor) === CODE_DOT) {
    cursor++;
    while (cursor < end) {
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

  if (cursor < end) {
    const expChar = src.charCodeAt(cursor);
    if (expChar !== CODE_LOWER_E && expChar !== CODE_UPPER_E) {
      return Number.NaN;
    }
    cursor++;
    let expSign = 1;
    if (cursor < end) {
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
    while (cursor < end) {
      const code = src.charCodeAt(cursor);
      if (code < CODE_DIGIT_0 || code > CODE_DIGIT_9) {
        return Number.NaN;
      }
      expVal = expVal * 10 + (code - CODE_DIGIT_0);
      expDigits++;
      cursor++;
    }
    if (expDigits === 0) {
      return Number.NaN;
    }
    result *= Math.pow(10, expSign * expVal);
  }

  return sign * result;
}

function parseFloatFromByteRange(src: Uint8Array, start: number, end: number): number {
  let cursor = start;
  while (cursor < end && (ASCII_TABLE_BYTES[src[cursor]] & CharClass.Whitespace) !== 0) {
    cursor++;
  }
  while (end > cursor && (ASCII_TABLE_BYTES[src[end - 1]] & CharClass.Whitespace) !== 0) {
    end--;
  }
  if (cursor >= end) {
    return Number.NaN;
  }

  let sign = 1;
  const first = src[cursor];
  if (first === CODE_MINUS) {
    sign = -1;
    cursor++;
  } else if (first === CODE_PLUS) {
    cursor++;
  }

  let intPart = 0;
  let intDigits = 0;
  while (cursor < end) {
    const b = src[cursor];
    if (b < CODE_DIGIT_0 || b > CODE_DIGIT_9) {
      break;
    }
    intPart = intPart * 10 + (b - CODE_DIGIT_0);
    intDigits++;
    cursor++;
  }

  let fracPart = 0;
  let fracDivisor = 1;
  let fracDigits = 0;
  if (cursor < end && src[cursor] === CODE_DOT) {
    cursor++;
    while (cursor < end) {
      const b = src[cursor];
      if (b < CODE_DIGIT_0 || b > CODE_DIGIT_9) {
        break;
      }
      fracPart = fracPart * 10 + (b - CODE_DIGIT_0);
      fracDivisor *= 10;
      fracDigits++;
      cursor++;
    }
  }

  if (intDigits === 0 && fracDigits === 0) {
    return Number.NaN;
  }

  let result = intPart + fracPart / fracDivisor;

  if (cursor < end) {
    const expByte = src[cursor];
    if (expByte !== CODE_LOWER_E && expByte !== CODE_UPPER_E) {
      return Number.NaN;
    }
    cursor++;
    let expSign = 1;
    if (cursor < end) {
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
    while (cursor < end) {
      const b = src[cursor];
      if (b < CODE_DIGIT_0 || b > CODE_DIGIT_9) {
        return Number.NaN;
      }
      expVal = expVal * 10 + (b - CODE_DIGIT_0);
      expDigits++;
      cursor++;
    }
    if (expDigits === 0) {
      return Number.NaN;
    }
    result *= Math.pow(10, expSign * expVal);
  }

  return sign * result;
}

/**
 * Shared mutable view over the current `key=value` entry in a query string.
 * Avoids allocating strings until `.key` / `.value` are explicitly accessed.
 */
class QueryEntryView implements IQueryEntryView {
  private readonly _plusAsSpace: boolean;
  private readonly _utf8State: IUtf8DecoderState;
  private _strSource: string;
  private _byteSource: Uint8Array;
  private _isBytes: boolean;
  private _keyStart: number;
  private _keyEnd: number;
  private _valStart: number;
  private _valEnd: number;
  private _flags: number;
  private _cachedKey: string | null;
  private _cachedValue: string | null;

  constructor(plusAsSpace: boolean) {
    this._plusAsSpace = plusAsSpace;
    this._utf8State = createUtf8DecoderState();
    this._strSource = '';
    this._byteSource = EMPTY_BYTES;
    this._isBytes = false;
    this._keyStart = 0;
    this._keyEnd = 0;
    this._valStart = 0;
    this._valEnd = 0;
    this._flags = 0;
    this._cachedKey = null;
    this._cachedValue = null;
  }

  public get hasValue(): boolean {
    return (this._flags & FLAG_HAS_VALUE) !== 0;
  }

  public get key(): string {
    if (this._cachedKey !== null) {
      return this._cachedKey;
    }
    const start = this._keyStart;
    const end = this._keyEnd;
    if (start >= end) {
      return '';
    }
    if ((this._flags & FLAG_KEY_ENCODED) === 0) {
      return this._isBytes
        ? decodeUtf8Slice(this._byteSource, start, end)
        : this._strSource.slice(start, end);
    }
    const decoded = this._isBytes
      ? decodePercentBytes(this._byteSource, start, end, this._plusAsSpace, this._utf8State)
      : decodePercentString(this._strSource, start, end, this._plusAsSpace, this._utf8State);
    this._cachedKey = decoded;
    return decoded;
  }

  public get value(): string {
    if ((this._flags & FLAG_HAS_VALUE) === 0) {
      return '';
    }
    if (this._cachedValue !== null) {
      return this._cachedValue;
    }
    const start = this._valStart;
    const end = this._valEnd;
    if (start >= end) {
      return '';
    }
    if ((this._flags & FLAG_VAL_ENCODED) === 0) {
      return this._isBytes
        ? decodeUtf8Slice(this._byteSource, start, end)
        : this._strSource.slice(start, end);
    }
    const decoded = this._isBytes
      ? decodePercentBytes(this._byteSource, start, end, this._plusAsSpace, this._utf8State)
      : decodePercentString(this._strSource, start, end, this._plusAsSpace, this._utf8State);
    this._cachedValue = decoded;
    return decoded;
  }

  /** @internal */
  public _bindSource(strSource: string, byteSource: Uint8Array, isBytes: boolean): void {
    this._strSource = strSource;
    this._byteSource = byteSource;
    this._isBytes = isBytes;
  }

  /** @internal */
  public _setEntry(
    keyStart: number,
    keyEnd: number,
    valStart: number,
    valEnd: number,
    flags: number
  ): void {
    this._keyStart = keyStart;
    this._keyEnd = keyEnd;
    this._valStart = valStart;
    this._valEnd = valEnd;
    this._flags = flags;
    this._cachedKey = null;
    this._cachedValue = null;
  }
  public keyEquals(expected: string): boolean {
    if ((this._flags & FLAG_KEY_ENCODED) !== 0) {
      return this.key === expected;
    }
    return this._rangeEqualsRaw(this._keyStart, this._keyEnd, expected);
  }

  public valueEquals(expected: string): boolean {
    if ((this._flags & FLAG_HAS_VALUE) === 0) {
      return expected.length === 0;
    }
    if ((this._flags & FLAG_VAL_ENCODED) !== 0) {
      return this.value === expected;
    }
    return this._rangeEqualsRaw(this._valStart, this._valEnd, expected);
  }

  public valueInt(): number {
    if ((this._flags & FLAG_HAS_VALUE) === 0) {
      return Number.NaN;
    }
    if ((this._flags & FLAG_VAL_ENCODED) !== 0) {
      const text = this.value;
      return parseIntFromStringRange(text, 0, text.length);
    }
    return this._isBytes
      ? parseIntFromByteRange(this._byteSource, this._valStart, this._valEnd)
      : parseIntFromStringRange(this._strSource, this._valStart, this._valEnd);
  }

  public valueFloat(): number {
    if ((this._flags & FLAG_HAS_VALUE) === 0) {
      return Number.NaN;
    }
    if ((this._flags & FLAG_VAL_ENCODED) !== 0) {
      const text = this.value;
      return parseFloatFromStringRange(text, 0, text.length);
    }
    return this._isBytes
      ? parseFloatFromByteRange(this._byteSource, this._valStart, this._valEnd)
      : parseFloatFromStringRange(this._strSource, this._valStart, this._valEnd);
  }

  public valueBool(): boolean | undefined {
    if ((this._flags & FLAG_HAS_VALUE) === 0) {
      return undefined;
    }
    if ((this._flags & FLAG_VAL_ENCODED) !== 0) {
      const text = this.value;
      return parseBoolFromStringRange(text, 0, text.length);
    }
    return this._isBytes
      ? parseBoolFromByteRange(this._byteSource, this._valStart, this._valEnd)
      : parseBoolFromStringRange(this._strSource, this._valStart, this._valEnd);
  }

  private _rangeEqualsRaw(start: number, end: number, expected: string): boolean {
    const len = end - start;
    if (this._isBytes) {
      if (len === expected.length) {
        const src = this._byteSource;
        let allAscii = true;
        for (let i = 0; i < len; i++) {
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
      return decodeUtf8Slice(this._byteSource, start, end) === expected;
    }

    if (len !== expected.length) {
      return false;
    }
    const src = this._strSource;
    for (let i = 0; i < len; i++) {
      if (src.charCodeAt(start + i) !== expected.charCodeAt(i)) {
        return false;
      }
    }
    return true;
  }
}

function resolveCharOption(
  value: string | number | undefined,
  defaultCode: number,
  name: string
): number {
  if (value === undefined) {
    return defaultCode;
  }
  if (typeof value === 'string') {
    if (value.length !== 1) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly option: string; readonly value: string }>(
        `Invalid ${name}: expected a single character or code, got string of length ${value.length}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { option: name, value },
        }
      );
    }
    return value.charCodeAt(0);
  }
  if (typeof value === 'number' && (value | 0) === value && value >= 0 && value <= 0xffff) {
    return value;
  }
  throw new StdError<'ERR_INVALID_ARGUMENT', { readonly option: string; readonly value: unknown }>(
    `Invalid ${name}: expected single character or integer code in, got ${value}`,
    {
      code: 'ERR_INVALID_ARGUMENT',
      context: { option: name, value },
    }
  );
}

function resolveMaxParams(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_MAX_PARAMS;
  }
  if (typeof value !== 'number' || (value | 0) !== value || value <= 0 || value > MAX_SMI) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly maxParams: number }>(
      `Invalid maxParams: expected positive SMI integer in [1, ${MAX_SMI}], got ${value}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { maxParams: value },
      }
    );
  }
  return value;
}

/**
 * Single-pass URL query / `application/x-www-form-urlencoded` scanner
 * implementing {@link IForwardIterator}.
 *
 * Features:
 * - Zero-allocation traversal via a shared mutable {@link IQueryEntryView}.
 * - Eager `%XX` syntax validation during scanning with exact `offset`, `column`, and snippet diagnostics.
 * - Lazy percent + UTF-8 decoding with per-step caching and zero-alloc `keyEquals` / `valueEquals` / `valueInt` / `valueFloat` / `valueBool`.
 */
export class QueryParser implements IQueryParser {
  public readonly kind = IteratorKind.Forward;

  private readonly _separatorCode: number;
  private readonly _assignmentCode: number;
  private readonly _plusAsSpace: boolean;
  private readonly _stopAtHash: boolean;
  private readonly _maxParams: number;

  private _strSource: string;
  private _byteSource: Uint8Array;
  private _isBytes: boolean;
  private _length: number;
  private _offset: number;
  private _index: number;
  private _paramCount: number;
  private _done: boolean;
  private readonly _entryView: QueryEntryView;
  private readonly _step: { value: IQueryEntryView | undefined; done: boolean };

  constructor(source?: string | Uint8Array, options?: IQueryParserOptions) {
    const separatorCode = resolveCharOption(options?.separator, CODE_AMP, 'separator');
    const assignmentCode = resolveCharOption(options?.assignment, CODE_EQUALS, 'assignment');
    if (separatorCode === assignmentCode) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly separatorCode: number }>(
        'Query separator and assignment characters must be distinct',
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { separatorCode },
        }
      );
    }

    const plusAsSpace = options?.plusAsSpace !== false;
    this._separatorCode = separatorCode;
    this._assignmentCode = assignmentCode;
    this._plusAsSpace = plusAsSpace;
    this._stopAtHash = options?.stopAtHash === true;
    this._maxParams = resolveMaxParams(options?.maxParams);

    this._strSource = '';
    this._byteSource = EMPTY_BYTES;
    this._isBytes = false;
    this._length = 0;
    this._offset = 0;
    this._index = -1;
    this._paramCount = 0;
    this._done = true;
    this._entryView = new QueryEntryView(plusAsSpace);
    this._step = { value: undefined, done: true };

    if (source !== undefined) {
      this.reset(source);
    }
  }

  public get index(): number {
    return this._index;
  }

  public get current(): IQueryEntryView {
    return this._entryView;
  }

  public [Symbol.iterator](): IterableIterator<IQueryEntryView> {
    return this as unknown as IterableIterator<IQueryEntryView>;
  }

  public reset(source?: string | Uint8Array): this {
    if (source !== undefined) {
      if (typeof source === 'string') {
        this._strSource = source;
        this._byteSource = EMPTY_BYTES;
        this._isBytes = false;
        this._length = source.length;
      } else {
        this._strSource = '';
        this._byteSource = source;
        this._isBytes = true;
        this._length = source.length;
      }
      this._entryView._bindSource(this._strSource, this._byteSource, this._isBytes);
    }

    let startOffset = 0;
    if (this._length > 0) {
      const first = this._isBytes ? this._byteSource[0] : this._strSource.charCodeAt(0);
      if (first === CODE_QUESTION) {
        startOffset = 1;
      }
    }

    this._offset = startOffset;
    this._index = -1;
    this._paramCount = 0;
    this._done = startOffset >= this._length;

    this._step.value = undefined;
    this._step.done = this._done;

    return this;
  }

  public next(): IteratorStep<IQueryEntryView> {
    if (this._done) {
      this._step.value = undefined;
      this._step.done = true;
      return this._step as IteratorStep<IQueryEntryView>;
    }

    return this._isBytes ? this._nextBytes() : this._nextString();
  }

  public toRecord(): Record<string, string | string[]> {
    const record: Record<string, string | string[]> = Object.create(null) as Record<string, string | string[]>;
    while (true) {
      const step = this.next();
      if (step.done) {
        break;
      }
      const view = step.value;
      const k = view.key;
      const v = view.value;
      const existing = record[k];
      if (existing === undefined) {
        record[k] = v;
      } else if (Array.isArray(existing)) {
        existing.push(v);
      } else {
        record[k] = [existing, v];
      }
    }
    return record;
  }

  private _nextString(): IteratorStep<IQueryEntryView> {
    const src = this._strSource;
    const len = this._length;
    const sep = this._separatorCode;
    const assign = this._assignmentCode;
    const plusAsSpace = this._plusAsSpace;
    const stopAtHash = this._stopAtHash;
    const maxParams = this._maxParams;

    let pos = this._offset;

    while (pos < len) {
      const ch = src.charCodeAt(pos);
      if (stopAtHash && ch === CODE_HASH) {
        pos = len;
        break;
      }
      if (ch === sep) {
        pos++;
        continue;
      }

      const nextCount = (this._paramCount + 1) | 0;
      if (nextCount > maxParams) {
        this._offset = pos;
        this._done = true;
        throw new ParseError(
          `Query parameter count exceeds maxParams (${maxParams})`,
          {
            offset: pos,
            line: 1,
            column: pos + 1,
            expected: `at most ${maxParams} query parameters`,
            actual: formatActualChar(ch),
            snippet: buildStringSnippet(src, pos),
          }
        );
      }
      this._paramCount = nextCount;

      const keyStart = pos;
      let keyEnd = pos;
      let valStart = 0;
      let valEnd = 0;
      let flags = 0;
      let inValue = false;

      while (pos < len) {
        const code = src.charCodeAt(pos);
        if (stopAtHash && code === CODE_HASH) {
          if (!inValue) {
            keyEnd = pos;
          } else {
            valEnd = pos;
          }
          pos = len;
          break;
        }
        if (code === sep) {
          if (!inValue) {
            keyEnd = pos;
          } else {
            valEnd = pos;
          }
          pos++;
          break;
        }
        if (!inValue && code === assign) {
          keyEnd = pos;
          inValue = true;
          flags |= FLAG_HAS_VALUE;
          pos++;
          valStart = pos;
          valEnd = pos;
          continue;
        }
        if (code === CODE_PERCENT) {
          const c1 = pos + 1 < len ? src.charCodeAt(pos + 1) : -1;
          const c2 = pos + 2 < len ? src.charCodeAt(pos + 2) : -1;
          const hi = (c1 >>> 0) < TABLE_SIZE ? HEX_DECODE_TABLE[c1] : -1;
          const lo = (c2 >>> 0) < TABLE_SIZE ? HEX_DECODE_TABLE[c2] : -1;
          if ((hi | lo) < 0) {
            this._offset = pos;
            this._done = true;
            throw new ParseError('Invalid percent-encoding sequence in query string', {
              offset: pos,
              line: 1,
              column: pos + 1,
              expected: 'two hexadecimal digits after %',
              actual: c1 < 0 ? 'EOF' : formatActualChar(hi < 0 ? c1 : c2),
              snippet: buildStringSnippet(src, pos),
            });
          }
          flags |= inValue ? FLAG_VAL_ENCODED : FLAG_KEY_ENCODED;
          pos += 3;
          continue;
        }
        if (plusAsSpace && code === CODE_PLUS) {
          flags |= inValue ? FLAG_VAL_ENCODED : FLAG_KEY_ENCODED;
        }
        pos++;
      }

      if (pos === len) {
        if (!inValue) {
          keyEnd = len;
        } else if (valEnd < valStart) {
          valEnd = len;
        }
      }

      this._offset = pos;
      if (pos >= len) {
        this._done = true;
      }

      this._entryView._setEntry(keyStart, keyEnd, valStart, valEnd, flags);
      this._index = (this._index + 1) | 0;
      this._step.value = this._entryView;
      this._step.done = false;
      return this._step as IteratorStep<IQueryEntryView>;
    }

    this._offset = len;
    this._done = true;
    this._step.value = undefined;
    this._step.done = true;
    return this._step as IteratorStep<IQueryEntryView>;
  }


  private _nextBytes(): IteratorStep<IQueryEntryView> {
    const src = this._byteSource;
    const len = this._length;
    const sep = this._separatorCode;
    const assign = this._assignmentCode;
    const plusAsSpace = this._plusAsSpace;
    const stopAtHash = this._stopAtHash;
    const maxParams = this._maxParams;

    let pos = this._offset;

    while (pos < len) {
      const b0 = src[pos];
      if (stopAtHash && b0 === CODE_HASH) {
        pos = len;
        break;
      }
      if (b0 === sep) {
        pos++;
        continue;
      }

      const nextCount = (this._paramCount + 1) | 0;
      if (nextCount > maxParams) {
        this._offset = pos;
        this._done = true;
        throw new ParseError(
          `Query parameter count exceeds maxParams (${maxParams})`,
          {
            offset: pos,
            line: 1,
            column: pos + 1,
            expected: `at most ${maxParams} query parameters`,
            actual: formatActualByte(b0),
            snippet: buildByteSnippet(src, pos),
          }
        );
      }
      this._paramCount = nextCount;

      const keyStart = pos;
      let keyEnd = pos;
      let valStart = 0;
      let valEnd = 0;
      let flags = 0;
      let inValue = false;

      while (pos < len) {
        const b = src[pos];
        if (stopAtHash && b === CODE_HASH) {
          if (!inValue) {
            keyEnd = pos;
          } else {
            valEnd = pos;
          }
          pos = len;
          break;
        }
        if (b === sep) {
          if (!inValue) {
            keyEnd = pos;
          } else {
            valEnd = pos;
          }
          pos++;
          break;
        }
        if (!inValue && b === assign) {
          keyEnd = pos;
          inValue = true;
          flags |= FLAG_HAS_VALUE;
          pos++;
          valStart = pos;
          valEnd = pos;
          continue;
        }
        if (b === CODE_PERCENT) {
          const b1 = pos + 1 < len ? src[pos + 1] : -1;
          const b2 = pos + 2 < len ? src[pos + 2] : -1;
          const hi = b1 >= 0 ? HEX_DECODE_TABLE[b1] : -1;
          const lo = b2 >= 0 ? HEX_DECODE_TABLE[b2] : -1;
          if ((hi | lo) < 0) {
            this._offset = pos;
            this._done = true;
            throw new ParseError('Invalid percent-encoding sequence in query bytes', {
              offset: pos,
              line: 1,
              column: pos + 1,
              expected: 'two hexadecimal digits after %',
              actual: b1 < 0 ? 'EOF' : formatActualByte(hi < 0 ? b1 : b2),
              snippet: buildByteSnippet(src, pos),
            });
          }
          flags |= inValue ? FLAG_VAL_ENCODED : FLAG_KEY_ENCODED;
          pos += 3;
          continue;
        }
        if (plusAsSpace && b === CODE_PLUS) {
          flags |= inValue ? FLAG_VAL_ENCODED : FLAG_KEY_ENCODED;
        }
        pos++;
      }

      if (pos === len) {
        if (!inValue) {
          keyEnd = len;
        } else if (valEnd < valStart) {
          valEnd = len;
        }
      }

      this._offset = pos;
      if (pos >= len) {
        this._done = true;
      }

      this._entryView._setEntry(keyStart, keyEnd, valStart, valEnd, flags);
      this._index = (this._index + 1) | 0;
      this._step.value = this._entryView;
      this._step.done = false;
      return this._step as IteratorStep<IQueryEntryView>;
    }

    this._offset = len;
    this._done = true;
    this._step.value = undefined;
    this._step.done = true;
    return this._step as IteratorStep<IQueryEntryView>;
  }
}

/**
 * Convenience factory creating a single-pass {@link QueryParser} over `source`.
 */
export function parseQuery(
  source: string | Uint8Array,
  options?: IQueryParserOptions
): QueryParser {
  return new QueryParser(source, options);
}


