// src/parsing/line-splitter.ts

import { IteratorKind } from '../core';
import type { IteratorStep } from '../core';
import { StdError } from '../errors';
import { buildByteSnippet, buildStringSnippet, formatActualByte, formatActualChar } from './_diagnostics';
import { ParseError } from './errors';
import type { ILineSplitter, ILineSplitterOptions } from './interfaces';
import { decodeUtf8Slice, utf8SequenceLength } from './utf8';

const DEFAULT_MAX_RECORD_LENGTH = 1_048_576;
const EMPTY_BYTES = new Uint8Array(0);
const EMPTY_CHARS = new Uint16Array(0);
const INITIAL_CARRY_CAPACITY = 256;
const SHORT_SLICE_COPY_LIMIT = 64;
const CHAR_DECODE_CHUNK_SIZE = 256;

const CODE_LF = 10;
const CODE_CR = 13;
const UTF8_CONTINUATION_MASK = 0xc0;
const UTF8_CONTINUATION_TAG = 0x80;
const UTF8_MAX_BYTES = 4;

/**
 * Materializes a string from `Uint16Array[0..count)` without string concatenation loops.
 */
function materializeCharBuffer(buf: Uint16Array, count: number): string {
  if (count <= 0) {
    return '';
  }
  if (count === 1) {
    return String.fromCharCode(buf[0]);
  }
  if (count === 2) {
    return String.fromCharCode(buf[0], buf[1]);
  }
  if (count <= CHAR_DECODE_CHUNK_SIZE) {
    const view = count === buf.length ? buf : buf.subarray(0, count);
    return String.fromCharCode.apply(null, view as unknown as number[]);
  }

  let result = '';
  let offset = 0;
  while (offset < count) {
    const end = offset + CHAR_DECODE_CHUNK_SIZE < count ? offset + CHAR_DECODE_CHUNK_SIZE : count;
    const view = buf.subarray(offset, end);
    result += String.fromCharCode.apply(null, view as unknown as number[]);
    offset = end;
  }
  return result;
}


/**
 * Computes how many trailing bytes (`0..3`) at `bytes[start..end)` belong to an incomplete
 * multi-byte UTF-8 sequence split across chunk boundaries.
 * Returns `-1` if an invalid UTF-8 tail is detected.
 */
function getIncompleteUtf8TailLength(bytes: Uint8Array, start: number, end: number): number {
  const available = end - start;
  if (available <= 0) {
    return 0;
  }

  const maxLookback = available < UTF8_MAX_BYTES ? available : UTF8_MAX_BYTES;
  for (let back = 1; back <= maxLookback; back++) {
    const idx = end - back;
    const b = bytes[idx];
    if ((b & UTF8_CONTINUATION_MASK) !== UTF8_CONTINUATION_TAG) {
      const expectedLen = utf8SequenceLength(b);
      if (expectedLen === 0) {
        return -1;
      }
      if (back < expectedLen) {
        return back;
      }
      return 0;
    }
  }

  // 4 consecutive continuation bytes (0x80..0xBF) without a lead byte is malformed UTF-8
  return -1;
}

function isOptionsObject(
  value: string | Uint8Array | ILineSplitterOptions | undefined
): value is ILineSplitterOptions {
  return value !== undefined && typeof value !== 'string' && !(value instanceof Uint8Array);
}

function resolveMaxRecordLength(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_MAX_RECORD_LENGTH;
  }
  if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly maxRecordLength: number }>(
      `Invalid maxRecordLength: expected positive number, got ${value}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { maxRecordLength: value },
      }
    );
  }
  return value;
}

/**
 * Single-pass, zero-allocation line splitter supporting `\n`, `\r\n`, and `\r`.
 *
 * Works in two modes:
 * - **Iterator mode (`IForwardIterator<string>`)**: pass a `string` or `Uint8Array` to the constructor
 *   (or `reset()`) and iterate via `next()`, `for..of`, or `StdLazyPipeline`.
 * - **Streaming chunk mode (`feed` / `flush`)**: feed incremental `string` or `Uint8Array` chunks
 *   with safe boundary handling for split `\r\n`, UTF-16 surrogate pairs, and multi-byte UTF-8 sequences.
 */
export class LineSplitter implements ILineSplitter {
  /**
   * Brand marker for cross-realm structural recognition without `instanceof`.
   * @internal
   */
  readonly _isLineSplitter = true as const;

  public readonly kind = IteratorKind.Forward;

  private readonly _skipEmpty: boolean;
  private readonly _keepNewline: boolean;
  private readonly _maxRecordLength: number;

  // Iterator state
  private _strSource: string;
  private _byteSource: Uint8Array;
  private _isBytes: boolean;
  private _length: number;
  private _offset: number;
  private _nextCrHint: number;
  private _index: number;
  private _lineNumber: number;
  private _done: boolean;
  private readonly _step: { value: string | undefined; done: boolean };

  // Streaming chunk state (feed / flush)
  private _streamLineNumber: number;
  private _streamOffset: number;
  private _pendingCr: boolean;
  private _charCarry: Uint16Array;
  private _charCarryLen: number;
  private _byteCarry: Uint8Array;
  private _byteCarryLen: number;

  constructor(source?: string | Uint8Array, options?: ILineSplitterOptions);
  constructor(options?: ILineSplitterOptions);
  constructor(
    sourceOrOptions?: string | Uint8Array | ILineSplitterOptions,
    maybeOptions?: ILineSplitterOptions
  ) {
    const hasSource = !isOptionsObject(sourceOrOptions);
    const options = hasSource ? maybeOptions : sourceOrOptions;
    const source = hasSource ? sourceOrOptions : undefined;

    this._skipEmpty = options?.skipEmpty === true;
    this._keepNewline = options?.keepNewline === true;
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

    this._streamLineNumber = 0;
    this._streamOffset = 0;
    this._pendingCr = false;
    this._charCarry = EMPTY_CHARS;
    this._charCarryLen = 0;
    this._byteCarry = EMPTY_BYTES;
    this._byteCarryLen = 0;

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

  public [Symbol.iterator](): IterableIterator<string> {
    return this as unknown as IterableIterator<string>;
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

    this._offset = 0;
    this._nextCrHint = -2;
    this._index = -1;
    this._lineNumber = 0;
    this._done = this._length === 0;

    this._step.value = undefined;
    this._step.done = this._done;

    this._streamLineNumber = 0;
    this._streamOffset = 0;
    this._pendingCr = false;
    this._charCarryLen = 0;
    this._byteCarryLen = 0;

    return this;
  }
  public next(): IteratorStep<string> {
    if (this._done) {
      this._step.value = undefined;
      this._step.done = true;
      return this._step as IteratorStep<string>;
    }

    return this._isBytes ? this._nextBytes() : this._nextString();
  }

  public feed(
    chunk: string | Uint8Array,
    onLine: (line: string, lineNumber: number) => void
  ): void {
    if (typeof chunk === 'string') {
      this._feedString(chunk, onLine);
    } else {
      this._feedBytes(chunk, onLine);
    }
  }

  public flush(onLine: (line: string, lineNumber: number) => void): void {
    if (this._pendingCr) {
      this._pendingCr = false;
      const lineNum = this._streamLineNumber + 1;
      this._streamLineNumber = lineNum;
      this._lineNumber = lineNum;

      if (this._keepNewline) {
        if (this._charCarryLen > 0) {
          this._pushCharCode(CODE_CR);
          const line = materializeCharBuffer(this._charCarry, this._charCarryLen);
          this._charCarryLen = 0;
          onLine(line, lineNum);
        } else if (this._byteCarryLen > 0) {
          this._pushByte(CODE_CR);
          const line = decodeUtf8Slice(this._byteCarry, 0, this._byteCarryLen);
          this._byteCarryLen = 0;
          onLine(line, lineNum);
        } else {
          onLine('\r', lineNum);
        }
      } else if (!this._skipEmpty) {
        onLine('', lineNum);
      }
      return;
    }

    if (this._charCarryLen > 0) {
      const line = materializeCharBuffer(this._charCarry, this._charCarryLen);
      this._charCarryLen = 0;
      const lineNum = this._streamLineNumber + 1;
      this._streamLineNumber = lineNum;
      this._lineNumber = lineNum;
      onLine(line, lineNum);
      return;
    }

    if (this._byteCarryLen > 0) {
      const carryLen = this._byteCarryLen;
      const tailLen = getIncompleteUtf8TailLength(this._byteCarry, 0, carryLen);
      if (tailLen !== 0) {
        const errOffset = this._streamOffset - (tailLen > 0 ? tailLen : 1);
        const failIdx = tailLen > 0 ? carryLen - tailLen : carryLen - 1;
        const actualByte = tailLen > 0 ? -1 : this._byteCarry[carryLen - 1];
        const snippet = buildByteSnippet(this._byteCarry, failIdx);
        this._byteCarryLen = 0;
        throw new ParseError(
          tailLen > 0
            ? 'Unexpected EOF inside multi-byte UTF-8 sequence'
            : 'Malformed UTF-8 byte sequence at end of stream',
          {
            offset: errOffset < 0 ? 0 : errOffset,
            line: this._streamLineNumber + 1,
            column: carryLen + 1,
            expected: 'valid UTF-8 sequence',
            actual: formatActualByte(actualByte),
            snippet,
          }
        );
      }

      const line = decodeUtf8Slice(this._byteCarry, 0, carryLen);
      this._byteCarryLen = 0;
      const lineNum = this._streamLineNumber + 1;
      this._streamLineNumber = lineNum;
      this._lineNumber = lineNum;
      onLine(line, lineNum);
    }
  }

  private _nextString(): IteratorStep<string> {
    const src = this._strSource;
    const len = this._length;
    const maxLen = this._maxRecordLength;
    const skipEmpty = this._skipEmpty;
    const keepNewline = this._keepNewline;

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
        throw new ParseError(
          `Line ${lineNum} exceeds maxRecordLength (${maxLen} characters)`,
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

      if (contentLen === 0 && skipEmpty) {
        pos = nextPos;
        continue;
      }

      const line = keepNewline ? src.slice(pos, nextPos) : src.slice(pos, contentEnd);
      this._offset = nextPos;
      this._nextCrHint = crHint;
      if (nextPos >= len) {
        this._done = true;
      }

      const nextIndex = this._index + 1;
      this._index = nextIndex;
      this._step.value = line;
      this._step.done = false;
      return this._step as IteratorStep<string>;
    }

    this._offset = len;
    this._nextCrHint = crHint;
    this._done = true;
    this._step.value = undefined;
    this._step.done = true;
    return this._step as IteratorStep<string>;
  }

  private _nextBytes(): IteratorStep<string> {
    const src = this._byteSource;
    const len = this._length;
    const maxLen = this._maxRecordLength;
    const skipEmpty = this._skipEmpty;
    const keepNewline = this._keepNewline;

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
        throw new ParseError(
          `Line ${lineNum} exceeds maxRecordLength (${maxLen} bytes)`,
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

      if (contentLen === 0 && skipEmpty) {
        pos = nextPos;
        continue;
      }

      const line = keepNewline
        ? decodeUtf8Slice(src, pos, nextPos)
        : decodeUtf8Slice(src, pos, contentEnd);

      this._offset = nextPos;
      this._nextCrHint = crHint;
      if (nextPos >= len) {
        this._done = true;
      }

      const nextIndex = this._index + 1;
      this._index = nextIndex;
      this._step.value = line;
      this._step.done = false;
      return this._step as IteratorStep<string>;
    }

    this._offset = len;
    this._nextCrHint = crHint;
    this._done = true;
    this._step.value = undefined;
    this._step.done = true;
    return this._step as IteratorStep<string>;
  }
  private _feedString(
    chunk: string,
    onLine: (line: string, lineNumber: number) => void
  ): void {
    const len = chunk.length;
    if (len === 0) {
      return;
    }

    const maxLen = this._maxRecordLength;
    const skipEmpty = this._skipEmpty;
    const keepNewline = this._keepNewline;

    let pos = 0;

    if (this._pendingCr) {
      this._pendingCr = false;
      const lineNum = this._streamLineNumber + 1;
      this._streamLineNumber = lineNum;
      this._lineNumber = lineNum;

      const startsWithLf = chunk.charCodeAt(0) === CODE_LF;
      if (startsWithLf) {
        pos = 1;
      }

      if (keepNewline) {
        if (this._charCarryLen === 0) {
          onLine(startsWithLf ? '\r\n' : '\r', lineNum);
        } else {
          this._pushCharCode(CODE_CR);
          if (startsWithLf) {
            this._pushCharCode(CODE_LF);
          }
          const line = materializeCharBuffer(this._charCarry, this._charCarryLen);
          this._charCarryLen = 0;
          onLine(line, lineNum);
        }
      } else if (!skipEmpty) {
        onLine('', lineNum);
      }
    }

    let crHint = -2;

    while (pos < len) {
      const nlPos = chunk.indexOf('\n', pos);
      if (crHint < pos && crHint !== -1) {
        crHint = chunk.indexOf('\r', pos);
      }

      if (nlPos === -1 && crHint === -1) {
        break;
      }

      let contentEnd: number;
      let nextPos: number;

      if (crHint !== -1 && (nlPos === -1 || crHint < nlPos)) {
        if (crHint + 1 === len) {
          const totalLen = this._charCarryLen + (crHint - pos);
          if (totalLen > maxLen) {
            this._throwStreamStringOverflow(chunk, pos, maxLen);
          }

          if (keepNewline) {
            this._appendCharCarry(chunk, pos, crHint);
            this._pendingCr = true;
          } else {
            const lineContent = this._materializeWithCharCarry(chunk, pos, crHint);
            this._charCarryLen = 0;

            if (lineContent.length === 0 && skipEmpty) {
              this._pendingCr = true;
            } else {
              const lineNum = this._streamLineNumber + 1;
              this._streamLineNumber = lineNum;
              this._lineNumber = lineNum;
              onLine(lineContent, lineNum);
              this._pendingCr = true;
              this._streamLineNumber--;
            }
          }
          this._streamOffset += len;
          return;
        }

        contentEnd = crHint;
        nextPos = chunk.charCodeAt(crHint + 1) === CODE_LF ? crHint + 2 : crHint + 1;
      } else {
        contentEnd = nlPos;
        nextPos = nlPos + 1;
      }

      const segmentLen = contentEnd - pos;
      const totalLen = this._charCarryLen + segmentLen;
      if (totalLen > maxLen) {
        this._throwStreamStringOverflow(chunk, pos, maxLen);
      }

      const lineNum = this._streamLineNumber + 1;
      this._streamLineNumber = lineNum;
      this._lineNumber = lineNum;

      if (totalLen === 0 && skipEmpty) {
        this._charCarryLen = 0;
        pos = nextPos;
        continue;
      }

      const endIdx = keepNewline ? nextPos : contentEnd;
      const line = this._materializeWithCharCarry(chunk, pos, endIdx);
      this._charCarryLen = 0;
      pos = nextPos;
      onLine(line, lineNum);
    }

    if (pos < len) {
      const remainingLen = len - pos;
      if (this._charCarryLen + remainingLen > maxLen) {
        this._throwStreamStringOverflow(chunk, pos, maxLen);
      }
      this._appendCharCarry(chunk, pos, len);
    }

    this._streamOffset += len;
  }

  private _feedBytes(
    chunk: Uint8Array,
    onLine: (line: string, lineNumber: number) => void
  ): void {
    const len = chunk.length;
    if (len === 0) {
      return;
    }

    const maxLen = this._maxRecordLength;
    const skipEmpty = this._skipEmpty;
    const keepNewline = this._keepNewline;

    let pos = 0;

    if (this._pendingCr) {
      this._pendingCr = false;
      const lineNum = this._streamLineNumber + 1;
      this._streamLineNumber = lineNum;
      this._lineNumber = lineNum;

      const startsWithLf = chunk[0] === CODE_LF;
      if (startsWithLf) {
        pos = 1;
      }

      if (keepNewline) {
        if (this._byteCarryLen === 0) {
          onLine(startsWithLf ? '\r\n' : '\r', lineNum);
        } else {
          this._pushByte(CODE_CR);
          if (startsWithLf) {
            this._pushByte(CODE_LF);
          }
          const line = decodeUtf8Slice(this._byteCarry, 0, this._byteCarryLen);
          this._byteCarryLen = 0;
          onLine(line, lineNum);
        }
      } else if (!skipEmpty) {
        onLine('', lineNum);
      }
    }

    let crHint = -2;

    while (pos < len) {
      const nlPos = chunk.indexOf(CODE_LF, pos);
      if (crHint < pos && crHint !== -1) {
        crHint = chunk.indexOf(CODE_CR, pos);
      }

      if (nlPos === -1 && crHint === -1) {
        break;
      }

      let contentEnd: number;
      let nextPos: number;

      if (crHint !== -1 && (nlPos === -1 || crHint < nlPos)) {
        if (crHint + 1 === len) {
          const totalLen = this._byteCarryLen + (crHint - pos);
          if (totalLen > maxLen) {
            this._throwStreamByteOverflow(chunk, pos, maxLen);
          }

          if (keepNewline) {
            this._appendByteCarry(chunk, pos, crHint);
            this._pendingCr = true;
          } else {
            const lineContent = this._decodeWithByteCarry(chunk, pos, crHint);
            this._byteCarryLen = 0;

            if (lineContent.length === 0 && skipEmpty) {
              this._pendingCr = true;
            } else {
              const lineNum = this._streamLineNumber + 1;
              this._streamLineNumber = lineNum;
              this._lineNumber = lineNum;
              onLine(lineContent, lineNum);
              this._pendingCr = true;
              this._streamLineNumber--;
            }
          }
          this._streamOffset += len;
          return;
        }

        contentEnd = crHint;
        nextPos = chunk[crHint + 1] === CODE_LF ? crHint + 2 : crHint + 1;
      } else {
        contentEnd = nlPos;
        nextPos = nlPos + 1;
      }

      const segmentLen = contentEnd - pos;
      const totalLen = this._byteCarryLen + segmentLen;
      if (totalLen > maxLen) {
        this._throwStreamByteOverflow(chunk, pos, maxLen);
      }

      const lineNum = this._streamLineNumber + 1;
      this._streamLineNumber = lineNum;
      this._lineNumber = lineNum;

      if (totalLen === 0 && skipEmpty) {
        this._byteCarryLen = 0;
        pos = nextPos;
        continue;
      }

      const endIdx = keepNewline ? nextPos : contentEnd;
      const line = this._decodeWithByteCarry(chunk, pos, endIdx);
      this._byteCarryLen = 0;
      pos = nextPos;
      onLine(line, lineNum);
    }

    if (pos < len) {
      const remainingLen = len - pos;
      if (this._byteCarryLen + remainingLen > maxLen) {
        this._throwStreamByteOverflow(chunk, pos, maxLen);
      }
      this._appendByteCarry(chunk, pos, len);
    }

    this._streamOffset += len;
  }

  private _ensureCharCapacity(needed: number): void {
    if (this._charCarry.length >= needed) {
      return;
    }
    let nextCap = this._charCarry.length === 0 ? INITIAL_CARRY_CAPACITY : this._charCarry.length * 2;
    while (nextCap < needed) {
      nextCap *= 2;
    }
    const nextBuf = new Uint16Array(nextCap);
    if (this._charCarryLen > 0) {
      nextBuf.set(this._charCarry, 0);
    }
    this._charCarry = nextBuf;
  }

  private _pushCharCode(code: number): void {
    const pos = this._charCarryLen;
    this._ensureCharCapacity(pos + 1);
    this._charCarry[pos] = code;
    this._charCarryLen = pos + 1;
  }

  private _appendCharCarry(chunk: string, start: number, end: number): void {
    const addLen = end - start;
    if (addLen <= 0) {
      return;
    }
    const base = this._charCarryLen;
    this._ensureCharCapacity(base + addLen);
    const dst = this._charCarry;
    for (let i = 0; i < addLen; i++) {
      dst[base + i] = chunk.charCodeAt(start + i);
    }
    this._charCarryLen = base + addLen;
  }

  private _materializeWithCharCarry(chunk: string, start: number, end: number): string {
    if (this._charCarryLen === 0) {
      return chunk.slice(start, end);
    }
    this._appendCharCarry(chunk, start, end);
    return materializeCharBuffer(this._charCarry, this._charCarryLen);
  }

  private _ensureByteCapacity(needed: number): void {
    if (this._byteCarry.length >= needed) {
      return;
    }
    let nextCap = this._byteCarry.length === 0 ? INITIAL_CARRY_CAPACITY : this._byteCarry.length * 2;
    while (nextCap < needed) {
      nextCap *= 2;
    }
    const nextBuf = new Uint8Array(nextCap);
    if (this._byteCarryLen > 0) {
      nextBuf.set(this._byteCarry, 0);
    }
    this._byteCarry = nextBuf;
  }

  private _pushByte(byte: number): void {
    const pos = this._byteCarryLen;
    this._ensureByteCapacity(pos + 1);
    this._byteCarry[pos] = byte;
    this._byteCarryLen = pos + 1;
  }

  private _appendByteCarry(chunk: Uint8Array, start: number, end: number): void {
    const addLen = end - start;
    if (addLen <= 0) {
      return;
    }

    const base = this._byteCarryLen;
    this._ensureByteCapacity(base + addLen);
    const dst = this._byteCarry;

    if (start === 0 && end === chunk.length) {
      dst.set(chunk, base);
    } else if (addLen <= SHORT_SLICE_COPY_LIMIT) {
      for (let i = 0; i < addLen; i++) {
        dst[base + i] = chunk[start + i];
      }
    } else {
      dst.set(chunk.subarray(start, end), base);
    }

    this._byteCarryLen = base + addLen;
  }


  private _decodeWithByteCarry(chunk: Uint8Array, start: number, end: number): string {
    if (this._byteCarryLen === 0) {
      return decodeUtf8Slice(chunk, start, end);
    }
    this._appendByteCarry(chunk, start, end);
    return decodeUtf8Slice(this._byteCarry, 0, this._byteCarryLen);
  }

  private _throwStreamStringOverflow(chunk: string, segmentStart: number, maxLen: number): never {
    const lineNum = this._streamLineNumber + 1;
    const allowedInChunk = maxLen - this._charCarryLen;
    const failIdx = segmentStart + (allowedInChunk > 0 ? allowedInChunk : 0);
    const actualCode = failIdx < chunk.length ? chunk.charCodeAt(failIdx) : -1;

    throw new ParseError(
      `Line ${lineNum} exceeds maxRecordLength (${maxLen} characters)`,
      {
        offset: this._streamOffset + failIdx,
        line: lineNum,
        column: maxLen + 1,
        expected: `line terminator within ${maxLen} characters`,
        actual: formatActualChar(actualCode),
        snippet: buildStringSnippet(chunk, failIdx),
      }
    );
  }

  private _throwStreamByteOverflow(chunk: Uint8Array, segmentStart: number, maxLen: number): never {
    const lineNum = this._streamLineNumber + 1;
    const allowedInChunk = maxLen - this._byteCarryLen;
    const failIdx = segmentStart + (allowedInChunk > 0 ? allowedInChunk : 0);
    const actualByte = failIdx < chunk.length ? chunk[failIdx] : -1;

    throw new ParseError(
      `Line ${lineNum} exceeds maxRecordLength (${maxLen} bytes)`,
      {
        offset: this._streamOffset + failIdx,
        line: lineNum,
        column: maxLen + 1,
        expected: `line terminator within ${maxLen} bytes`,
        actual: formatActualByte(actualByte),
        snippet: buildByteSnippet(chunk, failIdx),
      }
    );
  }
}

/**
 * Convenience factory creating a single-pass {@link LineSplitter} over `source`.
 */
export function splitLines(
  source: string | Uint8Array,
  options?: ILineSplitterOptions
): LineSplitter {
  return new LineSplitter(source, options);
}