// src/parsing/csv-scanner.ts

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
import { CharClass } from './interfaces';
import type { ICsvRowView, ICsvScanner, ICsvScannerOptions } from './interfaces';
import { ASCII_TABLE_BYTES } from './tables';
import { decodeUtf8Slice } from './utf8';

const DEFAULT_MAX_RECORD_LENGTH = 1_048_576;
const MAX_SMI = 0x3fffffff;
const EMPTY_BYTES = new Uint8Array(0);
const INITIAL_FIELD_CAPACITY = 32;
const FIELD_STRIDE = 3; // [start, end, flags]
const FLAG_ESCAPED = 1;

const CHAR_SCRATCH_CHUNK = 256;
const TABLE_SIZE = 256;
const ASCII_MAX = 0x7f;

const CODE_LF = 10;
const CODE_CR = 13;
const CODE_QUOTE = 34; // '"'
const CODE_PLUS = 43;
const CODE_COMMA = 44; // ','
const CODE_MINUS = 45;
const CODE_DOT = 46;
const CODE_DIGIT_0 = 48;
const CODE_DIGIT_9 = 57;
const CODE_UPPER_E = 69;
const CODE_LOWER_E = 101;
const CODE_UTF16_BOM = 0xfeff;
const UTF8_BOM_0 = 0xef;
const UTF8_BOM_1 = 0xbb;
const UTF8_BOM_2 = 0xbf;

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

function unescapeQuotedString(
  src: string,
  start: number,
  end: number,
  quoteCode: number
): string {
  const len = end - start;
  if (len <= 0) {
    return '';
  }

  const scratch = getCharScratch(len);
  let outLen = 0;
  let i = start;

  while (i < end) {
    const code = src.charCodeAt(i);
    if (code === quoteCode && i + 1 < end && src.charCodeAt(i + 1) === quoteCode) {
      scratch[outLen++] = quoteCode;
      i += 2;
    } else {
      scratch[outLen++] = code;
      i++;
    }
  }

  return materializeScratch(scratch, outLen);
}

function unescapeQuotedBytes(
  src: Uint8Array,
  start: number,
  end: number,
  quoteCode: number
): string {
  if (end - start <= 0) {
    return '';
  }
  const raw = decodeUtf8Slice(src, start, end);
  return unescapeQuotedString(raw, 0, raw.length, quoteCode);
}

function equalsUnescapedString(
  src: string,
  start: number,
  end: number,
  quoteCode: number,
  expected: string
): boolean {
  const expLen = expected.length;
  let expIdx = 0;
  let i = start;

  while (i < end) {
    if (expIdx >= expLen) {
      return false;
    }
    const code = src.charCodeAt(i);
    if (code === quoteCode && i + 1 < end && src.charCodeAt(i + 1) === quoteCode) {
      if (expected.charCodeAt(expIdx) !== quoteCode) {
        return false;
      }
      expIdx++;
      i += 2;
    } else {
      if (expected.charCodeAt(expIdx) !== code) {
        return false;
      }
      expIdx++;
      i++;
    }
  }

  return expIdx === expLen;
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
 * Shared mutable view over the current CSV record.
 * Stores column `[start, end, flags]` triples inside a reusable `Int32Array`
 * so scanning never allocates substrings or arrays until explicitly requested.
 */
class CsvRowView implements ICsvRowView {
  private readonly _quoteCode: number;
  private _strSource: string;
  private _byteSource: Uint8Array;
  private _isBytes: boolean;
  private _spans: Int32Array;
  private _rowIndex: number;
  private _lineNumber: number;
  private _columnCount: number;

  constructor(quoteCode: number) {
    this._quoteCode = quoteCode;
    this._strSource = '';
    this._byteSource = EMPTY_BYTES;
    this._isBytes = false;
    this._spans = new Int32Array(INITIAL_FIELD_CAPACITY * FIELD_STRIDE);
    this._rowIndex = 0;
    this._lineNumber = 0;
    this._columnCount = 0;
  }

  public get rowIndex(): number {
    return this._rowIndex;
  }

  public get lineNumber(): number {
    return this._lineNumber;
  }

  public get columnCount(): number {
    return this._columnCount;
  }

  /** @internal */
  public _bindSource(strSource: string, byteSource: Uint8Array, isBytes: boolean): void {
    this._strSource = strSource;
    this._byteSource = byteSource;
    this._isBytes = isBytes;
  }

  /** @internal */
  public _beginRow(rowIndex: number, lineNumber: number): void {
    this._rowIndex = rowIndex;
    this._lineNumber = lineNumber;
    this._columnCount = 0;
  }

  /** @internal */
  public _pushField(start: number, end: number, flags: number): void {
    const col = this._columnCount;
    const base = col * FIELD_STRIDE;
    if (base + FIELD_STRIDE > this._spans.length) {
      const next = new Int32Array(this._spans.length * 2);
      next.set(this._spans, 0);
      this._spans = next;
    }
    const spans = this._spans;
    spans[base] = start;
    spans[base + 1] = end;
    spans[base + 2] = flags;
    this._columnCount = (col + 1) | 0;
  }

  public get(columnIndex: number): string {
    const col = columnIndex | 0;
    if (col < 0 || col >= this._columnCount) {
      return '';
    }
    const base = col * FIELD_STRIDE;
    const spans = this._spans;
    const start = spans[base];
    const end = spans[base + 1];
    const escaped = (spans[base + 2] & FLAG_ESCAPED) !== 0;

    if (this._isBytes) {
      return escaped
        ? unescapeQuotedBytes(this._byteSource, start, end, this._quoteCode)
        : decodeUtf8Slice(this._byteSource, start, end);
    }

    return escaped
      ? unescapeQuotedString(this._strSource, start, end, this._quoteCode)
      : this._strSource.slice(start, end);
  }

  public getInt(columnIndex: number): number {
    const col = columnIndex | 0;
    if (col < 0 || col >= this._columnCount) {
      return Number.NaN;
    }
    const base = col * FIELD_STRIDE;
    const spans = this._spans;
    const start = spans[base];
    const end = spans[base + 1];
    const escaped = (spans[base + 2] & FLAG_ESCAPED) !== 0;

    if (escaped) {
      const text = this.get(col);
      return parseIntFromStringRange(text, 0, text.length);
    }

    return this._isBytes
      ? parseIntFromByteRange(this._byteSource, start, end)
      : parseIntFromStringRange(this._strSource, start, end);
  }

  public getFloat(columnIndex: number): number {
    const col = columnIndex | 0;
    if (col < 0 || col >= this._columnCount) {
      return Number.NaN;
    }
    const base = col * FIELD_STRIDE;
    const spans = this._spans;
    const start = spans[base];
    const end = spans[base + 1];
    const escaped = (spans[base + 2] & FLAG_ESCAPED) !== 0;

    if (escaped) {
      const text = this.get(col);
      return parseFloatFromStringRange(text, 0, text.length);
    }

    return this._isBytes
      ? parseFloatFromByteRange(this._byteSource, start, end)
      : parseFloatFromStringRange(this._strSource, start, end);
  }

  public equals(columnIndex: number, expected: string): boolean {
    const col = columnIndex | 0;
    if (col < 0 || col >= this._columnCount) {
      return false;
    }
    const base = col * FIELD_STRIDE;
    const spans = this._spans;
    const start = spans[base];
    const end = spans[base + 1];
    const escaped = (spans[base + 2] & FLAG_ESCAPED) !== 0;

    if (this._isBytes) {
      if (escaped) {
        return this.get(col) === expected;
      }
      const byteLen = end - start;
      if (byteLen === expected.length) {
        const src = this._byteSource;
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
      return decodeUtf8Slice(this._byteSource, start, end) === expected;
    }

    if (escaped) {
      return equalsUnescapedString(this._strSource, start, end, this._quoteCode, expected);
    }

    const sliceLen = end - start;
    if (sliceLen !== expected.length) {
      return false;
    }
    const src = this._strSource;
    for (let i = 0; i < sliceLen; i++) {
      if (src.charCodeAt(start + i) !== expected.charCodeAt(i)) {
        return false;
      }
    }
    return true;
  }

  public toArray(): string[] {
    const count = this._columnCount;
    const result = new Array<string>(count);
    for (let i = 0; i < count; i++) {
      result[i] = this.get(i);
    }
    return result;
  }
}

function resolveDelimiterCode(
  value: string | number | undefined,
  defaultCode: number,
  name: string
): number {
  if (value === undefined) {
    return defaultCode;
  }
  let code: number;
  if (typeof value === 'string') {
    if (value.length !== 1) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly option: string; readonly value: string }>(
        `Invalid ${name}: expected a single character or byte code, got string of length ${value.length}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { option: name, value },
        }
      );
    }
    code = value.charCodeAt(0);
  } else if (typeof value === 'number' && (value | 0) === value && value >= 0 && value <= 0xffff) {
    code = value;
  } else {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly option: string; readonly value: unknown }>(
      `Invalid ${name}: expected single character or code in, got ${value}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { option: name, value },
      }
    );
  }

  if (code === CODE_LF || code === CODE_CR) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly option: string; readonly code: number }>(
      `Invalid ${name}: line break characters (\\n, \\r) cannot be used as CSV ${name}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { option: name, code },
      }
    );
  }

  return code;
}

function resolveMaxRecordLength(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_MAX_RECORD_LENGTH;
  }
  if (typeof value !== 'number' || (value | 0) !== value || value <= 0 || value > MAX_SMI) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly maxRecordLength: number }>(
      `Invalid maxRecordLength: expected positive SMI integer in [1, ${MAX_SMI}], got ${value}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { maxRecordLength: value },
      }
    );
  }
  return value;
}

/**
 * Single-pass RFC 4180 CSV/TSV scanner implementing {@link IForwardIterator}.
 *
 * Features:
 * - Zero-allocation record traversal via a shared mutable {@link ICsvRowView} (`Int32Array` field spans).
 * - Lazy field materialization (`get`, `getInt`, `getFloat`, `equals`) with `""` quote unescaping.
 * - Full RFC 4180 support for multiline quoted fields, `\r\n` / `\n` / `\r`, BOM, and `maxRecordLength`.
 */
export class CsvScanner implements ICsvScanner {
  public readonly kind = IteratorKind.Forward;

  private readonly _delimiterCode: number;
  private readonly _quoteCode: number;
  private readonly _hasHeader: boolean;
  private readonly _skipEmptyLines: boolean;
  private readonly _trim: boolean;
  private readonly _maxRecordLength: number;

  private _strSource: string;
  private _byteSource: Uint8Array;
  private _isBytes: boolean;
  private _length: number;
  private _offset: number;
  private _lineNumber: number;
  private _rowIndex: number;
  private _index: number;
  private _done: boolean;
  private _headers: readonly string[] | null;
  private readonly _rowView: CsvRowView;
  private readonly _step: { value: ICsvRowView | undefined; done: boolean };

  constructor(source?: string | Uint8Array, options?: ICsvScannerOptions) {
    const delimiterCode = resolveDelimiterCode(options?.delimiter, CODE_COMMA, 'delimiter');
    const quoteCode = resolveDelimiterCode(options?.quote, CODE_QUOTE, 'quote');
    if (delimiterCode === quoteCode) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly delimiterCode: number }>(
        'CSV delimiter and quote characters must be distinct',
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { delimiterCode },
        }
      );
    }

    this._delimiterCode = delimiterCode;
    this._quoteCode = quoteCode;
    this._hasHeader = options?.hasHeader === true;
    this._skipEmptyLines = options?.skipEmptyLines !== false;
    this._trim = options?.trim === true;
    this._maxRecordLength = resolveMaxRecordLength(options?.maxRecordLength);

    this._strSource = '';
    this._byteSource = EMPTY_BYTES;
    this._isBytes = false;
    this._length = 0;
    this._offset = 0;
    this._lineNumber = 1;
    this._rowIndex = 0;
    this._index = -1;
    this._done = true;
    this._headers = null;
    this._rowView = new CsvRowView(quoteCode);
    this._step = { value: undefined, done: true };

    if (source !== undefined) {
      this.reset(source);
    }
  }

  public get index(): number {
    return this._index;
  }

  public get headers(): readonly string[] | null {
    return this._headers;
  }

  public get current(): ICsvRowView {
    return this._rowView;
  }

  public [Symbol.iterator](): IterableIterator<ICsvRowView> {
    return this as unknown as IterableIterator<ICsvRowView>;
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
      this._rowView._bindSource(this._strSource, this._byteSource, this._isBytes);
    }

    let startOffset = 0;
    if (this._isBytes) {
      const bytes = this._byteSource;
      if (
        this._length >= 3 &&
        bytes[0] === UTF8_BOM_0 &&
        bytes[1] === UTF8_BOM_1 &&
        bytes[2] === UTF8_BOM_2
      ) {
        startOffset = 3;
      }
    } else if (this._length >= 1 && this._strSource.charCodeAt(0) === CODE_UTF16_BOM) {
      startOffset = 1;
    }

    this._offset = startOffset;
    this._lineNumber = 1;
    this._rowIndex = 0;
    this._index = -1;
    this._headers = null;
    this._done = startOffset >= this._length;

    if (!this._done && this._hasHeader) {
      const foundHeader = this._isBytes ? this._scanByteRow(0) : this._scanStringRow(0);
      if (foundHeader) {
        this._headers = this._rowView.toArray();
        this._rowIndex = 0;
      }
    }

    this._step.value = undefined;
    this._step.done = this._done;

    return this;
  }

  public next(): IteratorStep<ICsvRowView> {
    if (this._done) {
      this._step.value = undefined;
      this._step.done = true;
      return this._step as IteratorStep<ICsvRowView>;
    }

    const nextRow = (this._rowIndex + 1) | 0;
    const found = this._isBytes ? this._scanByteRow(nextRow) : this._scanStringRow(nextRow);
    if (!found) {
      this._step.value = undefined;
      this._step.done = true;
      return this._step as IteratorStep<ICsvRowView>;
    }

    this._rowIndex = nextRow;
    this._index = (this._index + 1) | 0;
    this._step.value = this._rowView;
    this._step.done = false;
    return this._step as IteratorStep<ICsvRowView>;
  }

  private _scanStringRow(targetRowIndex: number): boolean {
    const src = this._strSource;
    const len = this._length;
    const delim = this._delimiterCode;
    const quote = this._quoteCode;
    const skipEmpty = this._skipEmptyLines;
    const trim = this._trim;
    const maxLen = this._maxRecordLength;
    const rowView = this._rowView;

    let pos = this._offset;
    let line = this._lineNumber;

    while (pos < len) {
      const recordStart = pos;
      const recordLine = line;
      rowView._beginRow(targetRowIndex, recordLine);

      let hasContent = false;
      let sawTrailingDelimiter = false;

      while (pos <= len) {
        if (pos === len) {
          if (sawTrailingDelimiter) {
            rowView._pushField(pos, pos, 0);
          }
          break;
        }

        const firstCode = src.charCodeAt(pos);

        // End of line right at start of field
        if (firstCode === CODE_LF || firstCode === CODE_CR) {
          if (sawTrailingDelimiter) {
            rowView._pushField(pos, pos, 0);
          }
          if (firstCode === CODE_CR && pos + 1 < len && src.charCodeAt(pos + 1) === CODE_LF) {
            pos += 2;
          } else {
            pos++;
          }
          line++;
          break;
        }

        // Skip leading whitespace before checking for quote when `trim: true`
        let fieldCursor = pos;
        if (trim) {
          while (fieldCursor < len) {
            const c = src.charCodeAt(fieldCursor);
            if (c === delim || c === CODE_LF || c === CODE_CR) {
              break;
            }
            if ((c >>> 0) >= TABLE_SIZE || (ASCII_TABLE_BYTES[c] & CharClass.Whitespace) === 0) {
              break;
            }
            fieldCursor++;
          }
        }

        if (fieldCursor < len && src.charCodeAt(fieldCursor) === quote) {
          // Quoted RFC 4180 field
          hasContent = true;
          sawTrailingDelimiter = false;
          const quoteOpenPos = fieldCursor;
          const quoteOpenLine = line;
          fieldCursor++;
          const contentStart = fieldCursor;
          let flags = 0;
          let closed = false;

          while (fieldCursor < len) {
            if (fieldCursor - recordStart > maxLen) {
              this._done = true;
              const failOffset = recordStart + maxLen;
              throw new ParseError(
                `CSV record at line ${recordLine} exceeds maxRecordLength (${maxLen} characters)`,
                {
                  offset: failOffset,
                  line: recordLine,
                  column: maxLen + 1,
                  expected: `record end within ${maxLen} characters`,
                  actual: formatActualChar(src.charCodeAt(failOffset)),
                  snippet: buildStringSnippet(src, failOffset),
                }
              );
            }

            const code = src.charCodeAt(fieldCursor);
            if (code === quote) {
              if (fieldCursor + 1 < len && src.charCodeAt(fieldCursor + 1) === quote) {
                flags |= FLAG_ESCAPED;
                fieldCursor += 2;
                continue;
              }
              const contentEnd = fieldCursor;
              fieldCursor++;
              closed = true;
              rowView._pushField(contentStart, contentEnd, flags);
              break;
            }

            if (code === CODE_LF) {
              line++;
            } else if (code === CODE_CR) {
              if (fieldCursor + 1 < len && src.charCodeAt(fieldCursor + 1) === CODE_LF) {
                fieldCursor++;
              }
              line++;
            }
            fieldCursor++;
          }

          if (!closed) {
            this._done = true;
            throw new ParseError(
              `Unterminated quoted field in CSV record starting at line ${quoteOpenLine}`,
              {
                offset: quoteOpenPos,
                line: quoteOpenLine,
                column: 1,
                expected: `closing quote (${String.fromCharCode(quote)})`,
                actual: 'EOF',
                snippet: buildStringSnippet(src, quoteOpenPos),
              }
            );
          }

          // Optional trailing whitespace after closing quote before delimiter or EOL
          while (fieldCursor < len) {
            const c = src.charCodeAt(fieldCursor);
            if (c === delim || c === CODE_LF || c === CODE_CR) {
              break;
            }
            if ((c >>> 0) < TABLE_SIZE && (ASCII_TABLE_BYTES[c] & CharClass.Whitespace) !== 0) {
              fieldCursor++;
              continue;
            }
            this._done = true;
            throw new ParseError(
              `Unexpected character after closing quote in CSV at line ${line}`,
              {
                offset: fieldCursor,
                line,
                column: 1,
                expected: `delimiter (${String.fromCharCode(delim)}) or line break`,
                actual: formatActualChar(c),
                snippet: buildStringSnippet(src, fieldCursor),
              }
            );
          }

          pos = fieldCursor;
        } else {
          // Unquoted field
          const rawStart = pos;
          let scan = fieldCursor;
          while (scan < len) {
            if (scan - recordStart > maxLen) {
              this._done = true;
              const failOffset = recordStart + maxLen;
              throw new ParseError(
                `CSV record at line ${recordLine} exceeds maxRecordLength (${maxLen} characters)`,
                {
                  offset: failOffset,
                  line: recordLine,
                  column: maxLen + 1,
                  expected: `record end within ${maxLen} characters`,
                  actual: formatActualChar(src.charCodeAt(failOffset)),
                  snippet: buildStringSnippet(src, failOffset),
                }
              );
            }

            const code = src.charCodeAt(scan);
            if (code === delim || code === CODE_LF || code === CODE_CR) {
              break;
            }
            if (code === quote) {
              this._done = true;
              throw new ParseError(
                `Unexpected quote character inside unquoted CSV field at line ${line}`,
                {
                  offset: scan,
                  line,
                  column: 1,
                  expected: `delimiter (${String.fromCharCode(delim)}) or line break`,
                  actual: formatActualChar(code),
                  snippet: buildStringSnippet(src, scan),
                }
              );
            }
            scan++;
          }

          let fieldStart = trim ? fieldCursor : rawStart;
          let fieldEnd = scan;
          if (trim) {
            while (fieldEnd > fieldStart) {
              const c = src.charCodeAt(fieldEnd - 1);
              if ((c >>> 0) >= TABLE_SIZE || (ASCII_TABLE_BYTES[c] & CharClass.Whitespace) === 0) {
                break;
              }
              fieldEnd--;
            }
          }

          if (fieldEnd > fieldStart || sawTrailingDelimiter) {
            hasContent = true;
          }
          sawTrailingDelimiter = false;
          rowView._pushField(fieldStart, fieldEnd, 0);
          pos = scan;
        }

        if (pos >= len) {
          break;
        }

        const sep = src.charCodeAt(pos);
        if (sep === delim) {
          hasContent = true;
          sawTrailingDelimiter = true;
          pos++;
          continue;
        }

        if (sep === CODE_CR) {
          pos = pos + 1 < len && src.charCodeAt(pos + 1) === CODE_LF ? pos + 2 : pos + 1;
          line++;
          break;
        }

        if (sep === CODE_LF) {
          pos++;
          line++;
          break;
        }
      }

      if (!hasContent && rowView.columnCount === 0 && skipEmpty) {
        continue;
      }

      this._offset = pos;
      this._lineNumber = line;
      if (pos >= len) {
        this._done = true;
      }
      return true;
    }

    this._offset = len;
    this._lineNumber = line;
    this._done = true;
    return false;
  }
  private _scanByteRow(targetRowIndex: number): boolean {
    const src = this._byteSource;
    const len = this._length;
    const delim = this._delimiterCode;
    const quote = this._quoteCode;
    const skipEmpty = this._skipEmptyLines;
    const trim = this._trim;
    const maxLen = this._maxRecordLength;
    const rowView = this._rowView;

    let pos = this._offset;
    let line = this._lineNumber;

    while (pos < len) {
      const recordStart = pos;
      const recordLine = line;
      rowView._beginRow(targetRowIndex, recordLine);

      let hasContent = false;
      let sawTrailingDelimiter = false;

      while (pos <= len) {
        if (pos === len) {
          if (sawTrailingDelimiter) {
            rowView._pushField(pos, pos, 0);
          }
          break;
        }

        const firstByte = src[pos];

        if (firstByte === CODE_LF || firstByte === CODE_CR) {
          if (sawTrailingDelimiter) {
            rowView._pushField(pos, pos, 0);
          }
          if (firstByte === CODE_CR && pos + 1 < len && src[pos + 1] === CODE_LF) {
            pos += 2;
          } else {
            pos++;
          }
          line++;
          break;
        }

        let fieldCursor = pos;
        if (trim) {
          while (fieldCursor < len) {
            const b = src[fieldCursor];
            if (b === delim || b === CODE_LF || b === CODE_CR) {
              break;
            }
            if ((ASCII_TABLE_BYTES[b] & CharClass.Whitespace) === 0) {
              break;
            }
            fieldCursor++;
          }
        }

        if (fieldCursor < len && src[fieldCursor] === quote) {
          hasContent = true;
          sawTrailingDelimiter = false;
          const quoteOpenPos = fieldCursor;
          const quoteOpenLine = line;
          fieldCursor++;
          const contentStart = fieldCursor;
          let flags = 0;
          let closed = false;

          while (fieldCursor < len) {
            if (fieldCursor - recordStart > maxLen) {
              this._done = true;
              const failOffset = recordStart + maxLen;
              throw new ParseError(
                `CSV record at line ${recordLine} exceeds maxRecordLength (${maxLen} bytes)`,
                {
                  offset: failOffset,
                  line: recordLine,
                  column: maxLen + 1,
                  expected: `record end within ${maxLen} bytes`,
                  actual: formatActualByte(src[failOffset]),
                  snippet: buildByteSnippet(src, failOffset),
                }
              );
            }

            const b = src[fieldCursor];
            if (b === quote) {
              if (fieldCursor + 1 < len && src[fieldCursor + 1] === quote) {
                flags |= FLAG_ESCAPED;
                fieldCursor += 2;
                continue;
              }
              const contentEnd = fieldCursor;
              fieldCursor++;
              closed = true;
              rowView._pushField(contentStart, contentEnd, flags);
              break;
            }

            if (b === CODE_LF) {
              line++;
            } else if (b === CODE_CR) {
              if (fieldCursor + 1 < len && src[fieldCursor + 1] === CODE_LF) {
                fieldCursor++;
              }
              line++;
            }
            fieldCursor++;
          }

          if (!closed) {
            this._done = true;
            throw new ParseError(
              `Unterminated quoted field in CSV record starting at line ${quoteOpenLine}`,
              {
                offset: quoteOpenPos,
                line: quoteOpenLine,
                column: 1,
                expected: `closing quote (${String.fromCharCode(quote)})`,
                actual: 'EOF',
                snippet: buildByteSnippet(src, quoteOpenPos),
              }
            );
          }

          while (fieldCursor < len) {
            const b = src[fieldCursor];
            if (b === delim || b === CODE_LF || b === CODE_CR) {
              break;
            }
            if ((ASCII_TABLE_BYTES[b] & CharClass.Whitespace) !== 0) {
              fieldCursor++;
              continue;
            }
            this._done = true;
            throw new ParseError(
              `Unexpected byte after closing quote in CSV at line ${line}`,
              {
                offset: fieldCursor,
                line,
                column: 1,
                expected: `delimiter (${String.fromCharCode(delim)}) or line break`,
                actual: formatActualByte(b),
                snippet: buildByteSnippet(src, fieldCursor),
              }
            );
          }

          pos = fieldCursor;
        } else {
          const rawStart = pos;
          let scan = fieldCursor;
          while (scan < len) {
            if (scan - recordStart > maxLen) {
              this._done = true;
              const failOffset = recordStart + maxLen;
              throw new ParseError(
                `CSV record at line ${recordLine} exceeds maxRecordLength (${maxLen} bytes)`,
                {
                  offset: failOffset,
                  line: recordLine,
                  column: maxLen + 1,
                  expected: `record end within ${maxLen} bytes`,
                  actual: formatActualByte(src[failOffset]),
                  snippet: buildByteSnippet(src, failOffset),
                }
              );
            }

            const b = src[scan];
            if (b === delim || b === CODE_LF || b === CODE_CR) {
              break;
            }
            if (b === quote) {
              this._done = true;
              throw new ParseError(
                `Unexpected quote byte inside unquoted CSV field at line ${line}`,
                {
                  offset: scan,
                  line,
                  column: 1,
                  expected: `delimiter (${String.fromCharCode(delim)}) or line break`,
                  actual: formatActualByte(b),
                  snippet: buildByteSnippet(src, scan),
                }
              );
            }
            scan++;
          }

          let fieldStart = trim ? fieldCursor : rawStart;
          let fieldEnd = scan;
          if (trim) {
            while (fieldEnd > fieldStart && (ASCII_TABLE_BYTES[src[fieldEnd - 1]] & CharClass.Whitespace) !== 0) {
              fieldEnd--;
            }
          }

          if (fieldEnd > fieldStart || sawTrailingDelimiter) {
            hasContent = true;
          }
          sawTrailingDelimiter = false;
          rowView._pushField(fieldStart, fieldEnd, 0);
          pos = scan;
        }

        if (pos >= len) {
          break;
        }

        const sep = src[pos];
        if (sep === delim) {
          hasContent = true;
          sawTrailingDelimiter = true;
          pos++;
          continue;
        }

        if (sep === CODE_CR) {
          pos = pos + 1 < len && src[pos + 1] === CODE_LF ? pos + 2 : pos + 1;
          line++;
          break;
        }

        if (sep === CODE_LF) {
          pos++;
          line++;
          break;
        }
      }

      if (!hasContent && rowView.columnCount === 0 && skipEmpty) {
        continue;
      }

      this._offset = pos;
      this._lineNumber = line;
      if (pos >= len) {
        this._done = true;
      }
      return true;
    }

    this._offset = len;
    this._lineNumber = line;
    this._done = true;
    return false;
  }
}

/**
 * Convenience factory creating a single-pass {@link CsvScanner} over `source`.
 */
export function scanCsv(
  source: string | Uint8Array,
  options?: ICsvScannerOptions
): CsvScanner {
  return new CsvScanner(source, options);
}
