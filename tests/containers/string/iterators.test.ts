import { describe, expect, it } from 'vitest';
import {
  IteratorKind,
  StringUtf16RandomAccessIterator,
  StringUtf16ReverseIterator,
  StringUnicodeCharIterator,
  StringUnicodeCodePointIterator
} from '../../../src';

describe('String Iterators', () => {
  describe('StringUtf16RandomAccessIterator - forward traversal, seek, and reset', () => {
    it('exposes RandomAccess kind and direction 1', () => {
      const it = new StringUtf16RandomAccessIterator('ab');

      expect(it.kind).toBe(IteratorKind.RandomAccess);
      expect(it.direction).toBe(1);
      expect(it.index).toBe(0);
    });

    it('handles empty string immediately as done', () => {
      const it = new StringUtf16RandomAccessIterator('');

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('iterates forward sequentially and supports reusable reset(newSource?)', () => {
      const it = new StringUtf16RandomAccessIterator('xyz');

      expect(it.next()).toEqual({ value: 'x', done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 'y', done: false });
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 'z', done: false });
      expect(it.index).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });

      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 'x', done: false });

      it.reset('hi');
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 'h', done: false });
      expect(it.next()).toEqual({ value: 'i', done: false });
      expect(it.next().done).toBe(true);
    });

    it('steps backward via prev() and recovers from exhausted tail', () => {
      const it = new StringUtf16RandomAccessIterator('ab');

      expect(it.next()).toEqual({ value: 'a', done: false });
      expect(it.next()).toEqual({ value: 'b', done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(2);

      // Pendulum recovery from right boundary
      expect(it.prev()).toEqual({ value: 'b', done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 'a', done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('supports seek() with positive, negative, fractional, and invalid indices', () => {
      const it = new StringUtf16RandomAccessIterator('abcd');

      expect(it.seek(2)).toBe(it);
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 'c', done: false });

      expect(it.seek(-1)).toBe(it);
      expect(it.next()).toEqual({ value: 'd', done: false });

      expect(it.seek(1.9)).toBe(it);
      expect(it.next()).toEqual({ value: 'b', done: false });

      expect(it.seek(-0)).toBe(it);
      expect(it.next()).toEqual({ value: 'a', done: false });

      it.seek(10);
      expect(it.index).toBe(4);
      expect(it.next().done).toBe(true);
      expect(it.prev()).toEqual({ value: 'd', done: false });

      it.seek(-10);
      expect(it.index).toBe(0);
      expect(it.next().done).toBe(true);

      it.seek(Number.NaN);
      expect(it.next().done).toBe(true);

      it.seek(Number.POSITIVE_INFINITY);
      expect(it.next().done).toBe(true);
    });
  });

  describe('StringUtf16ReverseIterator - reverse traversal, prev(), and seek()', () => {
    it('exposes RandomAccess kind and direction -1', () => {
      const it = new StringUtf16ReverseIterator('abc');

      expect(it.kind).toBe(IteratorKind.RandomAccess);
      expect(it.direction).toBe(-1);
      expect(it.index).toBe(2);
    });

    it('traverses backward and recovers from left boundary via prev()', () => {
      const it = new StringUtf16ReverseIterator('ab');

      expect(it.next()).toEqual({ value: 'b', done: false });
      expect(it.next()).toEqual({ value: 'a', done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(-1);

      expect(it.prev()).toEqual({ value: 'a', done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: 'b', done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('supports seek() and reusable reset(newSource?)', () => {
      const it = new StringUtf16ReverseIterator('1234');

      it.seek(1);
      expect(it.next()).toEqual({ value: '2', done: false });
      expect(it.next()).toEqual({ value: '1', done: false });
      expect(it.next().done).toBe(true);

      it.seek(-2);
      expect(it.next()).toEqual({ value: '3', done: false });

      it.seek(Number.NaN);
      expect(it.index).toBe(-1);
      expect(it.next().done).toBe(true);

      it.reset('ok');
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 'k', done: false });
      expect(it.next()).toEqual({ value: 'o', done: false });
      expect(it.next().done).toBe(true);
    });
  });
  describe('StringUnicodeCodePointIterator - bidirectional code point traversal', () => {
    it('exposes Bidirectional kind and handles empty string', () => {
      const it = new StringUnicodeCodePointIterator('');

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('decodes ASCII, Cyrillic, and surrogate pairs in both directions without splitting', () => {
      // 'A' (65), '🚀' (0x1F680 = 128640, 2 UTF-16 units), 'Б' (1041)
      const it = new StringUnicodeCodePointIterator('A🚀Б');

      expect(it.next()).toEqual({ value: 65, done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: 128640, done: false });
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: 1041, done: false });
      expect(it.index).toBe(3);
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Walk backward from exhausted tail
      expect(it.prev()).toEqual({ value: 1041, done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: 128640, done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 65, done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('handles lone (unpaired) high and low surrogates safely', () => {
      const loneHighAtEnd = 'a\uD83D';
      const itHigh = new StringUnicodeCodePointIterator(loneHighAtEnd);
      expect(itHigh.next()).toEqual({ value: 97, done: false });
      expect(itHigh.next()).toEqual({ value: 0xd83d, done: false });
      expect(itHigh.next().done).toBe(true);
      expect(itHigh.prev()).toEqual({ value: 0xd83d, done: false });

      const loneLowAtStart = '\uDE80b';
      const itLow = new StringUnicodeCodePointIterator(loneLowAtStart);
      expect(itLow.next()).toEqual({ value: 0xde80, done: false });
      expect(itLow.next()).toEqual({ value: 98, done: false });
      expect(itLow.next().done).toBe(true);
      expect(itLow.prev()).toEqual({ value: 98, done: false });
      expect(itLow.prev()).toEqual({ value: 0xde80, done: false });
    });

    it('supports reusable reset(newSource?)', () => {
      const it = new StringUnicodeCodePointIterator('🚀');
      expect(it.next()).toEqual({ value: 128640, done: false });
      expect(it.next().done).toBe(true);

      it.reset('Z');
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 90, done: false });
      expect(it.next().done).toBe(true);
    });
  });

  describe('StringUnicodeCharIterator & Zero-Allocation protocol', () => {
    it('iterates full Unicode characters forward and backward intact', () => {
      const it = new StringUnicodeCharIterator('Hi👋!');

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.next()).toEqual({ value: 'H', done: false });
      expect(it.next()).toEqual({ value: 'i', done: false });
      expect(it.next()).toEqual({ value: '👋', done: false });
      expect(it.next()).toEqual({ value: '!', done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });

      expect(it.prev()).toEqual({ value: '!', done: false });
      expect(it.prev()).toEqual({ value: '👋', done: false });
      expect(it.prev()).toEqual({ value: 'i', done: false });
      expect(it.prev()).toEqual({ value: 'H', done: false });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('handles lone surrogates and reset(newSource?) in char iterator', () => {
      const it = new StringUnicodeCharIterator('\uD83Dx\uDE80');

      expect(it.next()).toEqual({ value: '\uD83D', done: false });
      expect(it.next()).toEqual({ value: 'x', done: false });
      expect(it.next()).toEqual({ value: '\uDE80', done: false });
      expect(it.next().done).toBe(true);

      expect(it.prev()).toEqual({ value: '\uDE80', done: false });
      expect(it.prev()).toEqual({ value: 'x', done: false });
      expect(it.prev()).toEqual({ value: '\uD83D', done: false });

      it.reset('🔥');
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: '🔥', done: false });
      expect(it.next().done).toBe(true);
    });

    it('reuses a single IteratorStep object reference and works with native spread', () => {
      const utf16 = new StringUtf16RandomAccessIterator('ab');
      const s1 = utf16.next();
      const s2 = utf16.next();
      expect(s1).toBe(s2);

      const cp = new StringUnicodeCodePointIterator('A🚀');
      const c1 = cp.next();
      const c2 = cp.next();
      expect(c1).toBe(c2);

      const ch = new StringUnicodeCharIterator('A🚀');
      const ch1 = ch.next();
      const ch2 = ch.next();
      expect(ch1).toBe(ch2);

      ch.reset();
      expect(Array.from(ch)).toEqual(Array.of('A', '🚀'));
    });
  });
});
