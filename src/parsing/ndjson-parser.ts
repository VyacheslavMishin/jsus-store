// src/parsing/ndjson-parser.ts

import type {IteratorStep} from '../core';
import {IteratorKind} from '../core';
import {StdError} from '../errors';
import {buildByteSnippet, buildStringSnippet, formatActualByte, formatActualChar,} from './_diagnostics';
import {ParseError} from './errors';
import type {INdjsonParser, INdjsonParserOptions} from './interfaces';
import {CharClass} from './interfaces';
import {ASCII_TABLE_BYTES} from './tables';
import {decodeUtf8Slice} from './utf8';

const DEFAULT_MAX_RECORD_LENGTH = 1_048_576;
const MAX_SMI = 0x3fffffff;
const EMPTY_BYTES = new Uint8Array(0);
const TABLE_SIZE = 256;

const CODE_LF = 10;
const CODE_CR = 13;
const CODE_DIGIT_0 = 48;
const CODE_DIGIT_9 = 57;
const CODE_UTF16_BOM = 0xfeff;
const UTF8_BOM_0 = 0xef;
const UTF8_BOM_1 = 0xbb;
const UTF8_BOM_2 = 0xbf;

function defaultJsonParse<T>(rawLine: string): T {
  return JSON.parse(rawLine) as T;
}

function getErrorDetail(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const msg = (err as { readonly message: unknown }).message;
    if (typeof msg === 'string') {
      return msg;
    }
  }
  return String(err);
}

function isBlankStringRange(str: string, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const code = str.charCodeAt(i);
    if ((code >>> 0) >= TABLE_SIZE || (ASCII_TABLE_BYTES[code] & CharClass.Whitespace) === 0) {
      return false;
    }
  }
  return true;
}

function isBlankByteRange(bytes: Uint8Array, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    if ((ASCII_TABLE_BYTES[b] & CharClass.Whitespace) === 0) {
      return false;
    }
  }
  return true;
}

/**
 * Extracts a zero-based column offset from engine `SyntaxError` messages
 * (e.g. V8 `"Unexpected token ... in JSON at position 12"` or `"line 1 column 13"`).
 * Returns `0` if no numeric position is found. No `RegExp` used.
 */
function extractJsonErrorColumn(cause: unknown, maxColumn: number): number {
  if (typeof cause !== 'object' || cause === null || !('message' in cause)) {
    return 0;
  }
  const msg = (cause as { readonly message: unknown }).message;
  if (typeof msg !== 'string') {
    return 0;
  }

  let markerIdx = msg.indexOf('column ');
  let offsetAfterMarker = 7;
  let oneBased = true;

  if (markerIdx === -1) {
    markerIdx = msg.indexOf('position ');
    offsetAfterMarker = 9;
    oneBased = false;
  }

  if (markerIdx === -1) {
    return 0;
  }

  let cursor = markerIdx + offsetAfterMarker;
  const len = msg.length;
  let value = 0;
  let digits = 0;

  while (cursor < len) {
    const code = msg.charCodeAt(cursor);
    if (code < CODE_DIGIT_0 || code > CODE_DIGIT_9) {
      break;
    }
    value = value * 10 + (code - CODE_DIGIT_0);
    digits++;
    cursor++;
  }

  if (digits === 0) {
    return 0;
  }

  const zeroBased = oneBased ? (value > 0 ? value - 1 : 0) : value;
  if (zeroBased < 0) {
    return 0;
  }
  return zeroBased > maxColumn ? maxColumn : zeroBased;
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
 * Single-pass NDJSON / JSONL parser implementing {@link IForwardIterator}.
 *
 * Features:
 * - Zero intermediate line arrays; slices/decodes one record per `next()` step.
 * - Supports both `string` (UTF-16) and `Uint8Array` (UTF-8) inputs, including leading BOM handling.
 * - Wraps JSON syntax/reviver errors into {@link ParseError} with exact line, column, offset, and snippet.
 */
export class NdjsonParser<T = unknown> implements INdjsonParser<T> {
  public readonly kind = IteratorKind.Forward;

  private readonly _parseFn: (rawLine: string, lineNumber: number) => T;
  private readonly _skipEmpty: boolean;
  private readonly _maxRecordLength: number;

  private _strSource: string;
  private _byteSource: Uint8Array;
  private _isBytes: boolean;
  private _length: number;
  private _offset: number;
  private _nextCrHint: number;
  private _index: number;
  private _lineNumber: number;
  private _done: boolean;
  private readonly _step: { value: T | undefined; done: boolean };

  constructor(source?: string | Uint8Array, options?: INdjsonParserOptions<T>) {
    this._parseFn = options?.parse ?? defaultJsonParse;
    this._skipEmpty = options?.skipEmpty !== false;
    this._maxRecordLength = resolveMaxRecordLength(options?.maxRecordLength);


    this._strSource = '';
    this._byteSource = EMPTY_BYTES;
    this._isBytes = false;
    this._length = 0;
    this._offset = 0;
    this._nextCrHint = -2;
    this._index = -1;
    this._lineNumber = 0;
    this._done = true;
    this._step = { value: undefined, done: true };

    if (source !== undefined) {
      this.reset(source);
    }
  }

  public get index(): number {
    return this._index;
  }

  public get lineNumber(): number {
    return this._lineNumber;
  }

  public [Symbol.iterator](): IterableIterator<T> {
    return this as unknown as IterableIterator<T>;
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
    this._nextCrHint = -2;
    this._index = -1;
    this._lineNumber = 0;
    this._done = startOffset >= this._length;

    this._step.value = undefined;
    this._step.done = this._done;

    return this;
  }

  public next(): IteratorStep<T> {
    if (this._done) {
      this._step.value = undefined;
      this._step.done = true;
      return this._step as IteratorStep<T>;
    }

    return this._isBytes ? this._nextBytes() : this._nextString();
  }

  private _nextString(): IteratorStep<T> {
    const src = this._strSource;
    const len = this._length;
    const maxLen = this._maxRecordLength;
    const skipEmpty = this._skipEmpty;

    let pos = this._offset;
    let crHint = this._nextCrHint;

    while (pos < len) {
      const lineNum = this._lineNumber + 1;
      this._lineNumber = lineNum;

      const nlPos = src.indexOf('\n', pos);
      if (crHint < pos && crHint !== -1) {
        crHint = src.indexOf('\r', pos);
      }

      let contentEnd: number;
      let nextPos: number;

      if (nlPos === -1 && crHint === -1) {
        contentEnd = len;
        nextPos = len;
      } else if (crHint !== -1 && (nlPos === -1 || crHint < nlPos)) {
        contentEnd = crHint;
        nextPos = crHint + 1 < len && src.charCodeAt(crHint + 1) === CODE_LF
          ? crHint + 2
          : crHint + 1;
      } else {
        contentEnd = nlPos;
        nextPos = nlPos + 1;
      }

      const contentLen = contentEnd - pos;
      if (contentLen > maxLen) {
        const failOffset = pos + maxLen;
        this._offset = failOffset;
        this._nextCrHint = crHint;
        this._done = true;
        throw new ParseError(
          `NDJSON record at line ${lineNum} exceeds maxRecordLength (${maxLen} characters)`,
          {
            offset: failOffset,
            line: lineNum,
            column: maxLen + 1,
            expected: `line terminator within ${maxLen} characters`,
            actual: formatActualChar(src.charCodeAt(failOffset)),
            snippet: buildStringSnippet(src, failOffset),
          }
        );
      }

      if (skipEmpty && (contentLen === 0 || isBlankStringRange(src, pos, contentEnd))) {
        pos = nextPos;
        continue;
      }

      const rawLine = src.slice(pos, contentEnd);
      this._offset = nextPos;
      this._nextCrHint = crHint;
      if (nextPos >= len) {
        this._done = true;
      }

      let parsed: T;
      try {
        parsed = this._parseFn(rawLine, lineNum);
      } catch (err) {
        this._done = true;
        const relCol = extractJsonErrorColumn(err, contentLen);
        const failOffset = pos + relCol;
        const actualCode = failOffset < contentEnd ? src.charCodeAt(failOffset) : -1;
        const detail = getErrorDetail(err);
        throw new ParseError(`Invalid JSON on line ${lineNum}: ${detail}`, {
          offset: failOffset,
          line: lineNum,
          column: relCol + 1,
          expected: 'valid JSON value',
          actual: formatActualChar(actualCode),
          snippet: buildStringSnippet(src, failOffset),
          cause: err,
        });
      }

      this._index = (this._index + 1) | 0;

      this._step.value = parsed;
      this._step.done = false;
      return this._step as IteratorStep<T>;
    }

    this._offset = len;
    this._nextCrHint = crHint;
    this._done = true;
    this._step.value = undefined;
    this._step.done = true;
    return this._step as IteratorStep<T>;
  }

  private _nextBytes(): IteratorStep<T> {
    const src = this._byteSource;
    const len = this._length;
    const maxLen = this._maxRecordLength;
    const skipEmpty = this._skipEmpty;

    let pos = this._offset;
    let crHint = this._nextCrHint;

    while (pos < len) {
      const lineNum = this._lineNumber + 1;
      this._lineNumber = lineNum;

      const nlPos = src.indexOf(CODE_LF, pos);
      if (crHint < pos && crHint !== -1) {
        crHint = src.indexOf(CODE_CR, pos);
      }

      let contentEnd: number;
      let nextPos: number;

      if (nlPos === -1 && crHint === -1) {
        contentEnd = len;
        nextPos = len;
      } else if (crHint !== -1 && (nlPos === -1 || crHint < nlPos)) {
        contentEnd = crHint;
        nextPos = crHint + 1 < len && src[crHint + 1] === CODE_LF
          ? crHint + 2
          : crHint + 1;
      } else {
        contentEnd = nlPos;
        nextPos = nlPos + 1;
      }

      const contentLen = contentEnd - pos;
      if (contentLen > maxLen) {
        const failOffset = pos + maxLen;
        this._offset = failOffset;
        this._nextCrHint = crHint;
        this._done = true;
        throw new ParseError(
          `NDJSON record at line ${lineNum} exceeds maxRecordLength (${maxLen} bytes)`,
          {
            offset: failOffset,
            line: lineNum,
            column: maxLen + 1,
            expected: `line terminator within ${maxLen} bytes`,
            actual: formatActualByte(src[failOffset]),
            snippet: buildByteSnippet(src, failOffset),
          }
        );
      }

      if (skipEmpty && (contentLen === 0 || isBlankByteRange(src, pos, contentEnd))) {
        pos = nextPos;
        continue;
      }

      const rawLine = decodeUtf8Slice(src, pos, contentEnd);
      this._offset = nextPos;
      this._nextCrHint = crHint;
      if (nextPos >= len) {
        this._done = true;
      }

      let parsed: T;
      try {
        parsed = this._parseFn(rawLine, lineNum);
      } catch (err) {
        this._done = true;
        const relCol = extractJsonErrorColumn(err, contentLen);
        const failOffset = pos + relCol;
        const actualByte = failOffset < contentEnd ? src[failOffset] : -1;
        const detail = getErrorDetail(err);
        throw new ParseError(`Invalid JSON on line ${lineNum}: ${detail}`, {
          offset: failOffset,
          line: lineNum,
          column: relCol + 1,
          expected: 'valid JSON value',
          actual: formatActualByte(actualByte),
          snippet: buildByteSnippet(src, failOffset),
          cause: err,
        });
      }

      this._index = (this._index + 1) | 0;

      this._step.value = parsed;
      this._step.done = false;
      return this._step as IteratorStep<T>;
    }

    this._offset = len;
    this._nextCrHint = crHint;
    this._done = true;
    this._step.value = undefined;
    this._step.done = true;
    return this._step as IteratorStep<T>;
  }
}

/**
 * Convenience factory creating a single-pass {@link NdjsonParser} over `source`.
 */
export function parseNdjson<T = unknown>(
  source: string | Uint8Array,
  options?: INdjsonParserOptions<T>
): NdjsonParser<T> {
  return new NdjsonParser<T>(source, options);
}
