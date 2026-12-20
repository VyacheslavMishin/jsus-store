// src/parsing/utf8.ts

import { Utf8DecodeStatus } from './interfaces';
import type { IUtf8DecoderState } from './interfaces';

const UTF8_ACCEPT = 0;
const UTF8_REJECT = 16;

const ASCII_MAX = 0x7f;
const BYTE_MASK = 0xff;
const CONTINUATION_PAYLOAD_MASK = 0x3f;
const CONTINUATION_SHIFT = 6;

const LEAD2_MIN = 0xc2;
const LEAD2_MAX = 0xdf;
const LEAD3_MIN = 0xe0;
const LEAD3_MAX = 0xef;
const LEAD4_MIN = 0xf0;
const LEAD4_MAX = 0xf4;

const BMP_MAX = 0xffff;
const SUPPLEMENTARY_OFFSET = 0x10000;
const HIGH_SURROGATE_BASE = 0xd800;
const LOW_SURROGATE_BASE = 0xdc00;
const SURROGATE_PAYLOAD_MASK = 0x3ff;
const SURROGATE_SHIFT = 10;
const REPLACEMENT_CHAR_CODE = 0xfffd;

const ASCII_FAST_PATH_MAX_LEN = 16;
const FALLBACK_CHUNK_SIZE = 256;

/**
 * Character class table mapping each byte `0..255` to one of 12 RFC 3629 equivalence classes.
 * Based on Bjoern Hoehrmann's branchless UTF-8 DFA.
 */
const UTF8_BYTE_CLASS: Uint8Array = /*#__PURE__*/ new Uint8Array([
  // 0x00..0x7F: ASCII (class 0)
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  // 0x80..0x8F: continuation (class 1)
  1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
  // 0x90..0x9F: continuation (class 9)
  9,9,9,9,9,9,9,9,9,9,9,9,9,9,9,9,
  // 0xA0..0xBF: continuation (class 7)
  7,7,7,7,7,7,7,7,7,7,7,7,7,7,7,7, 7,7,7,7,7,7,7,7,7,7,7,7,7,7,7,7,
  // 0xC0..0xC1: invalid overlong (class 8); 0xC2..0xDF: 2-byte lead (class 2)
  8,8,2,2,2,2,2,2,2,2,2,2,2,2,2,2, 2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,
  // 0xE0..0xEF: 3-byte lead (classes 10, 3, 4, 3)
  10,3,3,3,3,3,3,3,3,3,3,3,3,4,3,3,
  // 0xF0..0xF4: 4-byte lead (classes 11, 6, 5); 0xF5..0xFF: invalid (class 8)
  11,6,6,6,5,8,8,8,8,8,8,8,8,8,8,8,
]);

/**
 * State transition table for RFC 3629 UTF-8 DFA (9 states x 16-byte row stride).
 * State 0 = Accept, State 16 = Reject, States 32..128 = Multi-byte in progress.
 */
const UTF8_TRANSITION: Uint8Array = /*#__PURE__*/ new Uint8Array([
  // State 0 (Accept)
  0,16,32,48,80,128,112,16,16,16,64,96, 16,16,16,16,
  // State 16 (Reject)
  16,16,16,16,16,16,16,16,16,16,16,16, 16,16,16,16,
  // State 32 (2-byte: expecting 1 continuation)
  16, 0,16,16,16,16,16, 0,16, 0,16,16, 16,16,16,16,
  // State 48 (3-byte: expecting 2 continuations)
  16,32,16,16,16,16,16,32,16,32,16,16, 16,16,16,16,
  // State 64 (3-byte after 0xE0: continuation must be 0xA0..0xBF, class 7)
  16,16,16,16,16,16,16,32,16,16,16,16, 16,16,16,16,
  // State 80 (3-byte after 0xED: continuation must be 0x80..0x9F, classes 1 or 9, rejecting surrogates)
  16,32,16,16,16,16,16,16,16,32,16,16, 16,16,16,16,
  // State 96 (4-byte after 0xF0: continuation must be 0x90..0xBF, classes 7 or 9)
  16,16,16,16,16,16,16,48,16,48,16,16, 16,16,16,16,
  // State 112 (4-byte after 0xF1..0xF3: expecting 3 continuations)
  16,48,16,16,16,16,16,48,16,48,16,16, 16,16,16,16,
  // State 128 (4-byte after 0xF4: continuation must be 0x80..0x8F, class 1, capping at U+10FFFF)
  16,48,16,16,16,16,16,16,16,16,16,16, 16,16,16,16,
]);


const SHARED_TEXT_DECODER =
  typeof TextDecoder !== 'undefined' ? /*#__PURE__*/ new TextDecoder('utf-8') : null;

let scratchBuffer: Uint16Array | null = null;

function getScratchBuffer(): Uint16Array {
  if (scratchBuffer === null) {
    scratchBuffer = new Uint16Array(FALLBACK_CHUNK_SIZE);
  }
  return scratchBuffer;
}

function flushScratchChunk(buffer: Uint16Array, count: number): string {
  if (count === 1) {
    return String.fromCharCode(buffer[0]);
  }
  if (count === 2) {
    return String.fromCharCode(buffer[0], buffer[1]);
  }
  if (count === 3) {
    return String.fromCharCode(buffer[0], buffer[1], buffer[2]);
  }
  if (count === 4) {
    return String.fromCharCode(buffer[0], buffer[1], buffer[2], buffer[3]);
  }
  const view = count === FALLBACK_CHUNK_SIZE ? buffer : buffer.subarray(0, count);
  return String.fromCharCode.apply(null, view as unknown as number[]);
}

/**
 * Allocates a fresh mutable {@link IUtf8DecoderState} initialized to the ground state.
 */
export function createUtf8DecoderState(): IUtf8DecoderState {
  return {
    state: UTF8_ACCEPT,
    codePoint: 0,
  };
}

/**
 * Resets an existing {@link IUtf8DecoderState} back to the ground state with zero allocations.
 */
export function resetUtf8DecoderState(target: IUtf8DecoderState): void {
  target.state = UTF8_ACCEPT;
  target.codePoint = 0;
}

/**
 * Feeds a single byte (`0..255`) into an incremental RFC 3629 UTF-8 DFA state.
 * Safe across chunk boundaries: when a multi-byte sequence splits across chunks,
 * returns {@link Utf8DecodeStatus.Continue} until the final continuation byte arrives.
 */
export function stepUtf8Decoder(
  decoder: IUtf8DecoderState,
  byte: number
): Utf8DecodeStatus {
  const maskedByte = byte & BYTE_MASK;
  const byteClass = UTF8_BYTE_CLASS[maskedByte];
  const prevState = decoder.state;

  const codePoint = prevState !== UTF8_ACCEPT
    ? (maskedByte & CONTINUATION_PAYLOAD_MASK) | (decoder.codePoint << CONTINUATION_SHIFT)
    : (BYTE_MASK >> byteClass) & maskedByte;

  const nextState = UTF8_TRANSITION[prevState + byteClass];
  decoder.state = nextState;
  decoder.codePoint = codePoint;

  if (nextState === UTF8_ACCEPT) {
    return Utf8DecodeStatus.Accept;
  }
  if (nextState === UTF8_REJECT) {
    return Utf8DecodeStatus.Error;
  }
  return Utf8DecodeStatus.Continue;
}

/**
 * Returns the expected UTF-8 byte sequence length (`1..4`) from a leading byte,
 * or `0` if the byte cannot start a valid UTF-8 sequence.
 */
export function utf8SequenceLength(leadByte: number): 0 | 1 | 2 | 3 | 4 {
  const b = leadByte & BYTE_MASK;
  if (b <= ASCII_MAX) {
    return 1;
  }
  if (b >= LEAD2_MIN && b <= LEAD2_MAX) {
    return 2;
  }
  if (b >= LEAD3_MIN && b <= LEAD3_MAX) {
    return 3;
  }
  if (b >= LEAD4_MIN && b <= LEAD4_MAX) {
    return 4;
  }
  return 0;
}

/**
 * Validates whether `bytes[start..end)` contains strictly well-formed UTF-8 without allocations.
 */
export function isValidUtf8(
  bytes: Uint8Array,
  start = 0,
  end = bytes.length
): boolean {
  let state = UTF8_ACCEPT;
  for (let i = start; i < end; i++) {
    const byte = bytes[i];
    if (state === UTF8_ACCEPT && byte <= ASCII_MAX) {
      continue;
    }
    const byteClass = UTF8_BYTE_CLASS[byte];
    state = UTF8_TRANSITION[state + byteClass];
    if (state === UTF8_REJECT) {
      return false;
    }
  }
  return state === UTF8_ACCEPT;
}

/**
 * Decodes `bytes[start..end)` as a UTF-8 string.
 * Uses a zero-`subarray` ASCII fast-path for short tokens and native `TextDecoder` for larger/non-ASCII slices.
 */
function decodeShortAsciiUnrolled(bytes: Uint8Array, start: number, len: number): string | null {
  let acc = 0;
  for (let i = 0; i < len; i++) {
    acc |= bytes[start + i];
  }
  if (acc > ASCII_MAX) {
    return null;
  }

  switch (len) {
    case 1:
      return String.fromCharCode(bytes[start]);
    case 2:
      return String.fromCharCode(bytes[start], bytes[start + 1]);
    case 3:
      return String.fromCharCode(bytes[start], bytes[start + 1], bytes[start + 2]);
    case 4:
      return String.fromCharCode(bytes[start], bytes[start + 1], bytes[start + 2], bytes[start + 3]);
    case 5:
      return String.fromCharCode(
        bytes[start],
        bytes[start + 1],
        bytes[start + 2],
        bytes[start + 3],
        bytes[start + 4]
      );
    case 6:
      return String.fromCharCode(
        bytes[start],
        bytes[start + 1],
        bytes[start + 2],
        bytes[start + 3],
        bytes[start + 4],
        bytes[start + 5]
      );
    case 7:
      return String.fromCharCode(
        bytes[start],
        bytes[start + 1],
        bytes[start + 2],
        bytes[start + 3],
        bytes[start + 4],
        bytes[start + 5],
        bytes[start + 6]
      );
    case 8:
      return String.fromCharCode(
        bytes[start],
        bytes[start + 1],
        bytes[start + 2],
        bytes[start + 3],
        bytes[start + 4],
        bytes[start + 5],
        bytes[start + 6],
        bytes[start + 7]
      );
    default: {
      const buf = getScratchBuffer();
      for (let i = 0; i < len; i++) {
        buf[i] = bytes[start + i];
      }
      return flushScratchChunk(buf, len);
    }
  }
}

export function decodeUtf8Slice(
  bytes: Uint8Array,
  start = 0,
  end = bytes.length
): string {
  const len = end - start;
  if (len <= 0) {
    return '';
  }

  // Zero-subarray unrolled ASCII fast-path for short tokens/keys/numbers (<= 16 bytes)
  if (len <= ASCII_FAST_PATH_MAX_LEN) {
    const fast = decodeShortAsciiUnrolled(bytes, start, len);
    if (fast !== null) {
      return fast;
    }
  }

  if (SHARED_TEXT_DECODER !== null) {
    const view = start === 0 && end === bytes.length ? bytes : bytes.subarray(start, end);
    return SHARED_TEXT_DECODER.decode(view);
  }

  const buf = getScratchBuffer();
  let out = '';
  let count = 0;
  let state = UTF8_ACCEPT;
  let codePoint = 0;

  for (let i = start; i < end; i++) {
    const byte = bytes[i];
    const byteClass = UTF8_BYTE_CLASS[byte];
    codePoint = state !== UTF8_ACCEPT
      ? (byte & CONTINUATION_PAYLOAD_MASK) | (codePoint << CONTINUATION_SHIFT)
      : (BYTE_MASK >> byteClass) & byte;
    state = UTF8_TRANSITION[state + byteClass];

    if (state === UTF8_ACCEPT) {
      if (codePoint <= BMP_MAX) {
        buf[count++] = codePoint;
        if (count === FALLBACK_CHUNK_SIZE) {
          out += flushScratchChunk(buf, count);
          count = 0;
        }
      } else {
        if (count + 2 > FALLBACK_CHUNK_SIZE) {
          out += flushScratchChunk(buf, count);
          count = 0;
        }
        const adjusted = codePoint - SUPPLEMENTARY_OFFSET;
        buf[count++] = HIGH_SURROGATE_BASE + (adjusted >>> SURROGATE_SHIFT);
        buf[count++] = LOW_SURROGATE_BASE + (adjusted & SURROGATE_PAYLOAD_MASK);
      }
      codePoint = 0;
    } else if (state === UTF8_REJECT) {
      buf[count++] = REPLACEMENT_CHAR_CODE;
      if (count === FALLBACK_CHUNK_SIZE) {
        out += flushScratchChunk(buf, count);
        count = 0;
      }
      state = UTF8_ACCEPT;
      codePoint = 0;
    }
  }

  if (state !== UTF8_ACCEPT) {
    buf[count++] = REPLACEMENT_CHAR_CODE;
  }

  if (count > 0) {
    out += flushScratchChunk(buf, count);
  }

  return out;
}
