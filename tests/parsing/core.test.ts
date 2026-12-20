// tests/parsing/core.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { isStdError, StdError } from '../../src';
import { buildByteSnippet, buildStringSnippet } from '../../src/parsing/_diagnostics';
import { isParseError, ParseError } from '../../src/parsing/errors';
import { CharClass, Utf8DecodeStatus } from '../../src/parsing/interfaces';
import type { IParseError } from '../../src/parsing/interfaces';
import {
  ASCII_TABLE,
  CharTable,
  createCharTable,
} from '../../src/parsing/tables';
import {
  createUtf8DecoderState,
  decodeUtf8Slice,
  isValidUtf8,
  resetUtf8DecoderState,
  stepUtf8Decoder,
  utf8SequenceLength,
} from '../../src/parsing/utf8';

describe('parsing core: CharTable, Utf8Codec, and ParseError', () => {
  describe('CharTable and ASCII_TABLE', () => {
    it('classifies standard ASCII characters via branchless bitmasks', () => {
      expect(ASCII_TABLE.has(0x20, CharClass.Whitespace)).toBe(true);
      expect(ASCII_TABLE.has(0x09, CharClass.Whitespace)).toBe(true);
      expect(ASCII_TABLE.has(0x0a, CharClass.Whitespace)).toBe(false);
      expect(ASCII_TABLE.has(0x0a, CharClass.Newline)).toBe(true);
      expect(ASCII_TABLE.has(0x0d, CharClass.Newline)).toBe(true);

      expect(ASCII_TABLE.has(48, CharClass.Digit)).toBe(true); // '0'
      expect(ASCII_TABLE.has(57, CharClass.Digit)).toBe(true); // '9'
      expect(ASCII_TABLE.has(65, CharClass.HexDigit)).toBe(true); // 'A'
      expect(ASCII_TABLE.has(102, CharClass.HexDigit)).toBe(true); // 'f'
      expect(ASCII_TABLE.has(103, CharClass.HexDigit)).toBe(false); // 'g'
      expect(ASCII_TABLE.has(103, CharClass.Alpha)).toBe(true);
      expect(ASCII_TABLE.has(103, CharClass.AlphaNum)).toBe(true);

      expect(ASCII_TABLE.has(0x00, CharClass.Control)).toBe(true);
      expect(ASCII_TABLE.has(0x7f, CharClass.Control)).toBe(true);
      expect(ASCII_TABLE.has(0x20, CharClass.Printable)).toBe(true);
      expect(ASCII_TABLE.has(0x7e, CharClass.Printable)).toBe(true);
    });

    it('safely handles negative and non-ASCII (> 255) code points without out-of-bounds reads', () => {
      expect(ASCII_TABLE.has(-1, CharClass.Printable)).toBe(false);
      expect(ASCII_TABLE.has(256, CharClass.Alpha)).toBe(false);
      expect(ASCII_TABLE.has(0x0410, CharClass.Alpha)).toBe(false); // Cyrillic 'А'
      expect(ASCII_TABLE.flags(-1)).toBe(0);
      expect(ASCII_TABLE.flags(1024)).toBe(0);
    });

    it('builds and extends custom CharTables and validates buffer length', () => {
      expect(() => new CharTable(new Uint8Array(128))).toThrow(StdError);

      const identTable = createCharTable(
        [
          { mask: CharClass.Custom, chars: '_$' },
          { mask: CharClass.Custom, ranges: [[48, 57]] },
        ],
        ASCII_TABLE
      );

      expect(identTable.has(95, CharClass.Custom)).toBe(true); // '_'
      expect(identTable.has(36, CharClass.Custom)).toBe(true); // '$'
      expect(identTable.has(53, CharClass.Custom | CharClass.Digit)).toBe(true);
      expect(identTable.has(65, CharClass.Alpha)).toBe(true); // inherited from ASCII_TABLE
      expect(ASCII_TABLE.has(95, CharClass.Custom)).toBe(false); // base unmodified
    });
  });

  describe('UTF-8 RFC 3629 DFA codec', () => {
    it('reports sequence lengths and validates well-formed vs malformed UTF-8 buffers', () => {
      expect(utf8SequenceLength(0x41)).toBe(1);
      expect(utf8SequenceLength(0xd0)).toBe(2);
      expect(utf8SequenceLength(0xe2)).toBe(3);
      expect(utf8SequenceLength(0xf0)).toBe(4);
      expect(utf8SequenceLength(0x80)).toBe(0);
      expect(utf8SequenceLength(0xc0)).toBe(0);
      expect(utf8SequenceLength(0xf5)).toBe(0);

      const encoder = new TextEncoder();
      const valid = encoder.encode('Hello, Мир! 🚀 €');
      expect(isValidUtf8(valid)).toBe(true);
      expect(decodeUtf8Slice(valid)).toBe('Hello, Мир! 🚀 €');

      // Sub-slice decoding (both short ASCII fast-path and multi-byte)
      expect(decodeUtf8Slice(valid, 0, 5)).toBe('Hello');
      expect(decodeUtf8Slice(valid, 7, valid.length)).toBe('Мир! 🚀 €');

      // Overlong encoding 0xC0 0xAF ('/')
      expect(isValidUtf8(new Uint8Array([0xc0, 0xaf]))).toBe(false);
      // UTF-16 surrogate U+D800 encoded in UTF-8 (0xED 0xA0 0x80)
      expect(isValidUtf8(new Uint8Array([0xed, 0xa0, 0x80]))).toBe(false);
      // Out of range > U+10FFFF (0xF4 0x90 0x80 0x80)
      expect(isValidUtf8(new Uint8Array([0xf4, 0x90, 0x80, 0x80]))).toBe(false);
      // Truncated 3-byte sequence
      expect(isValidUtf8(new Uint8Array([0xe2, 0x82]))).toBe(false);
    });

    it('decodes multi-byte sequences incrementally across arbitrary chunk boundaries', () => {
      const encoder = new TextEncoder();
      const bytes = encoder.encode('AЯ€🚀');
      const decoder = createUtf8DecoderState();
      const codePoints: number[] = [];

      for (let i = 0; i < bytes.length; i++) {
        const status = stepUtf8Decoder(decoder, bytes[i]);
        if (status === Utf8DecodeStatus.Accept) {
          codePoints.push(decoder.codePoint);
        } else {
          expect(status).toBe(Utf8DecodeStatus.Continue);
        }
      }

      expect(codePoints).toEqual([0x41, 0x042f, 0x20ac, 0x1f680]);

      resetUtf8DecoderState(decoder);
      expect(stepUtf8Decoder(decoder, 0xff)).toBe(Utf8DecodeStatus.Error);
    });
  });

  describe('ParseError and diagnostic snippets', () => {
    it('constructs ParseError extending StdError with structured coordinates and JSON serialization', () => {
      const snippet = buildStringSnippet('first line\nsecond=bad!\nthird line', 18);
      const err = new ParseError('Unexpected character', {
        offset: 18,
        line: 2,
        column: 8,
        expected: 'digit',
        actual: "'b'",
        snippet,
      });

      expect(isStdError(err, 'ERR_PARSE')).toBe(true);
      expect(isParseError(err)).toBe(true);
      expect(isParseError(new StdError('other', { code: 'ERR_PARSE' }))).toBe(false);

      expect(err.code).toBe('ERR_PARSE');
      expect(err.line).toBe(2);
      expect(err.column).toBe(8);
      expect(err.snippet).toContain('second=bad!');
      expect(err.snippet).toContain('       ^');

      const json = err.toJSON();
      expect(json.code).toBe('ERR_PARSE');
      expect(json.context).toEqual({
        offset: 18,
        line: 2,
        column: 8,
        expected: 'digit',
        actual: "'b'",
        snippet,
      });

      expectTypeOf(err).toExtend<IParseError>();
    });

    it('builds empty-input and byte snippets cleanly', () => {
      expect(buildStringSnippet('', 0)).toBe('<empty input>\n^');
      expect(buildByteSnippet(new Uint8Array(0), 0)).toBe('<empty input>\n^');

      const byteSnippet = buildByteSnippet(new Uint8Array([0x61, 0xff, 0x62]), 1);
      expect(byteSnippet).toContain('a\\xffb');
      expect(byteSnippet).toContain(' ^');
    });
  });
});
