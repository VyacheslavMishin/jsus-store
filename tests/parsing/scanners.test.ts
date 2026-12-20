// tests/parsing/scanners.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../src';
import { ByteScanner } from '../../src/parsing/byte-scanner';
import { CharScanner } from '../../src/parsing/char-scanner';
import { isParseError } from '../../src/parsing/errors';
import { CharClass } from '../../src/parsing/interfaces';
import type {
  IBaseScanner,
  IByteScanner,
  ICharScanner,
  IScannerMark,
} from '../../src/parsing/interfaces';
import {
  createTokenRange,
  resetTokenRange,
  scanBetween,
  scanDelimited,
  scanSeparated,
  scanTag,
  scanUntil,
  scanUntilClass,
  scanWhile,
} from '../../src/parsing/combinators';

describe('parsing scanners: CharScanner and ByteScanner', () => {
  describe('CharScanner', () => {
    it('tracks offset, line, and column accurately across LF, CR, and CRLF', () => {
      const scanner = new CharScanner('ab\ncd\r\nef\rgh');

      expect(scanner.length).toBe(12);
      expect(scanner.offset).toBe(0);
      expect(scanner.line).toBe(1);
      expect(scanner.column).toBe(1);
      expect(scanner.isEOF).toBe(false);

      expect(scanner.peek()).toBe(97); // 'a'
      expect(scanner.peekAt(1)).toBe(98); // 'b'
      expect(scanner.peekAt(99)).toBe(-1);

      expect(scanner.next()).toBe(97); // 'a' -> col 2
      expect(scanner.next()).toBe(98); // 'b' -> col 3
      expect(scanner.next()).toBe(10); // '\n' -> line 2, col 1
      expect(scanner.line).toBe(2);
      expect(scanner.column).toBe(1);

      expect(scanner.eatString('cd')).toBe(true);
      expect(scanner.line).toBe(2);
      expect(scanner.column).toBe(3);

      // CRLF advances line only once on '\n'
      expect(scanner.next()).toBe(13); // '\r' -> col 4
      expect(scanner.line).toBe(2);
      expect(scanner.next()).toBe(10); // '\n' -> line 3, col 1
      expect(scanner.line).toBe(3);
      expect(scanner.column).toBe(1);

      // Standalone CR advances line immediately
      expect(scanner.skip(2)).toBe(2); // 'ef'
      expect(scanner.next()).toBe(13); // '\r' -> line 4, col 1
      expect(scanner.line).toBe(4);
      expect(scanner.column).toBe(1);

      expect(scanner.eatString('gh')).toBe(true);
      expect(scanner.isEOF).toBe(true);
      expect(scanner.next()).toBe(-1);
    });

    it('scans character classes, delimiters, and zero-allocation sliceEquals', () => {
      const scanner = new CharScanner('   user_42 = "hello";');

      expect(scanner.skipWhitespace()).toBe(3);
      const idStart = scanner.offset;
      expect(scanner.eatWhile(CharClass.AlphaNum)).toBe(4); // 'user'
      expect(scanner.eat(95)).toBe(true); // '_'
      expect(scanner.eatWhile(CharClass.Digit)).toBe(2); // '42'
      const idEnd = scanner.offset;

      expect(scanner.sliceEquals(idStart, idEnd, 'user_42')).toBe(true);
      expect(scanner.sliceEquals(idStart, idEnd, 'user_43')).toBe(false);
      expect(scanner.slice(idStart, idEnd)).toBe('user_42');

      scanner.skipWhitespace();
      expect(scanner.eat(61)).toBe(true); // '='
      scanner.skipWhitespace();
      expect(scanner.eat(34)).toBe(true); // '"'
      const strStart = scanner.offset;
      expect(scanner.eatUntil(34)).toBe(5); // 'hello'
      expect(scanner.sliceEquals(strStart, scanner.offset, 'hello')).toBe(true);
      expect(scanner.eat(34)).toBe(true);
      expect(scanner.eat(59)).toBe(true); // ';'
      expect(scanner.isEOF).toBe(true);
    });

    it('parses integers and floats directly without substring allocations', () => {
      const scanner = new CharScanner('-42 +108 ff 3.1415 -0.5e2 +2.5E-1 invalid');

      expect(scanner.readInt()).toBe(-42);
      scanner.skipWhitespace();
      expect(scanner.readInt()).toBe(108);
      scanner.skipWhitespace();
      expect(scanner.readInt({ radix: 16 })).toBe(255);
      scanner.skipWhitespace();

      expect(scanner.readFloat()).toBeCloseTo(3.1415, 6);
      scanner.skipWhitespace();
      expect(scanner.readFloat()).toBe(-50);
      scanner.skipWhitespace();
      expect(scanner.readFloat()).toBeCloseTo(0.25, 6);
      scanner.skipWhitespace();

      const beforeFail = scanner.offset;
      expect(Number.isNaN(scanner.readInt())).toBe(true);
      expect(Number.isNaN(scanner.readFloat())).toBe(true);
      expect(scanner.offset).toBe(beforeFail);

      expect(() => scanner.readInt({ radix: 1 })).toThrow(StdError);
      expect(() => scanner.readInt({ radix: 37 })).toThrow(StdError);
    });

    it('supports mark/restore backtracking, reusable reset(), and structured fail()', () => {
      const scanner = new CharScanner('line1\nfoo = ???');
      const mark: IScannerMark = scanner.mark();

      scanner.eatUntil(10);
      scanner.next();
      expect(scanner.line).toBe(2);

      const line2Mark = scanner.mark();
      expect(scanner.eatString('foo = ')).toBe(true);
      const badOffset = scanner.offset;

      let caught: unknown;
      try {
        scanner.fail('Expected expression', 'number or string', badOffset);
      } catch (err) {
        caught = err;
      }

      expect(isParseError(caught)).toBe(true);
      if (isParseError(caught)) {
        expect(caught.line).toBe(2);
        expect(caught.column).toBe(7);
        expect(caught.expected).toBe('number or string');
        expect(caught.actual).toBe("'?'");
        expect(caught.snippet).toContain('foo = ???');
      }

      scanner.restore(line2Mark);
      expect(scanner.line).toBe(2);
      expect(scanner.column).toBe(1);

      scanner.restore(mark);
      expect(scanner.offset).toBe(0);

      expect(() => scanner.restore({ offset: 999, line: 1, column: 1 })).toThrow(StdError);

      scanner.reset('reused');
      expect(scanner.length).toBe(6);
      expect(scanner.slice(0, 6)).toBe('reused');
    });
  });

  describe('ByteScanner', () => {
    it('scans UTF-8 buffers, zero-copy subarrays, multi-byte literals, and code points', () => {
      const encoder = new TextEncoder();
      const buf = encoder.encode('ключ: 12345 🚀\nnext');
      const scanner = new ByteScanner(buf);

      expect(scanner.startsWith('ключ')).toBe(true);
      expect(scanner.eatString('ключ')).toBe(true);
      expect(scanner.eatString(': ')).toBe(true);
      expect(scanner.readInt()).toBe(12345);
      expect(scanner.eat(32)).toBe(true);

      const emojiStart = scanner.offset;
      expect(scanner.nextUtf8CodePoint()).toBe(0x1f680); // 🚀
      const emojiEnd = scanner.offset;

      expect(scanner.subarray(emojiStart, emojiEnd).length).toBe(4);
      expect(scanner.slice(emojiStart, emojiEnd)).toBe('🚀');
      expect(scanner.sliceEquals(emojiStart, emojiEnd, '🚀')).toBe(true);

      expect(scanner.next()).toBe(10); // '\n'
      expect(scanner.line).toBe(2);
      expect(scanner.column).toBe(1);
      expect(scanner.sliceEquals(scanner.offset, scanner.length, 'next')).toBe(true);
    });

    it('throws ParseError on malformed or truncated UTF-8 sequences in nextUtf8CodePoint()', () => {
      const badUtf8 = new ByteScanner(new Uint8Array([0x41, 0xff, 0x42]));
      expect(badUtf8.nextUtf8CodePoint()).toBe(0x41);
      expect(() => badUtf8.nextUtf8CodePoint()).toThrow(StdError);

      const truncatedUtf8 = new ByteScanner(new Uint8Array([0xf0, 0x9f, 0x9a]));
      expect(() => truncatedUtf8.nextUtf8CodePoint()).toThrow(StdError);
    });

    it('enforces ICharScanner and IByteScanner type contracts', () => {
      const cs = new CharScanner();
      const bs = new ByteScanner();

      expectTypeOf(cs).toExtend<ICharScanner>();
      expectTypeOf(cs).toExtend<IBaseScanner>();
      expectTypeOf(bs).toExtend<IByteScanner>();
      expectTypeOf(bs).toExtend<IBaseScanner>();
    });
  });

  describe('zero-allocation combinators', () => {
    it('scans tags, character classes, and stop delimiters into reusable TokenRange', () => {
      const scanner = new CharScanner('GET /api/v1/users?active=1 HTTP/1.1');
      const range = createTokenRange();

      expect(scanTag(scanner, 'POST', range)).toBe(false);
      expect(scanner.offset).toBe(0);

      expect(scanTag(scanner, 'GET', range)).toBe(true);
      expect(range).toEqual({ start: 0, end: 3, line: 1, column: 1 });

      scanner.skipWhitespace();
      expect(scanUntil(scanner, 63, range)).toBe(true); // '?'
      expect(scanner.slice(range.start, range.end)).toBe('/api/v1/users');

      const queryCount = scanUntilClass(scanner, CharClass.Whitespace, range);
      expect(queryCount).toBe(8); // 'active=1'
      expect(scanner.slice(range.start, range.end)).toBe('active=1');

      scanner.skipWhitespace();
      expect(scanTag(scanner, 'HTTP/', range)).toBe(true);
      expect(scanWhile(scanner, CharClass.Digit, range, undefined, 3)).toBe(false);
      expect(scanner.slice(scanner.offset, scanner.length)).toBe('1.1');

      resetTokenRange(range);
      expect(range).toEqual({ start: 0, end: 0, line: 1, column: 1 });
    });

    it('scans single-char delimited spans with escapes and multi-char bounded spans', () => {
      const scanner = new CharScanner('"hello \\"world\\"" /* block\ncomment */ tail');
      const range = createTokenRange();

      expect(scanDelimited(scanner, 34, 34, range, 92)).toBe(true);
      expect(scanner.slice(range.start, range.end)).toBe('hello \\"world\\"');

      scanner.skipWhitespace();
      expect(scanBetween(scanner, '/*', '*/', range)).toBe(true);
      expect(scanner.slice(range.start, range.end)).toBe(' block\ncomment ');
      expect(scanner.line).toBe(2);

      scanner.skipWhitespace();
      expect(scanner.slice(scanner.offset, scanner.length)).toBe('tail');

      // Unclosed delimiter restores cursor
      const unclosed = new CharScanner('"unterminated');
      expect(scanDelimited(unclosed, 34, 34, range, 92)).toBe(false);
      expect(unclosed.offset).toBe(0);
    });

    it('iterates separated items without allocating arrays and enforces trailing rules', () => {
      const scanner = new CharScanner('10, 20, 30');
      const values: number[] = [];

      const count = scanSeparated(scanner, 44, (s) => {
        s.skipWhitespace();
        const num = s.readInt();
        if (Number.isNaN(num)) {
          return false;
        }
        values.push(num);
        s.skipWhitespace();
        return true;
      });

      expect(count).toBe(3);
      expect(values).toEqual([10, 20, 30]);

      // Trailing separator fails when allowTrailing = false, succeeds when true
      const trailingStrict = new CharScanner('1, 2,');
      expect(() =>
        scanSeparated(trailingStrict, 44, (s) => {
          s.skipWhitespace();
          return !Number.isNaN(s.readInt());
        })
      ).toThrow(StdError);

      const trailingAllowed = new CharScanner('1, 2,');
      const allowedCount = scanSeparated(
        trailingAllowed,
        44,
        (s) => {
          s.skipWhitespace();
          return !Number.isNaN(s.readInt());
        },
        true
      );
      expect(allowedCount).toBe(2);
    });
  });
});
