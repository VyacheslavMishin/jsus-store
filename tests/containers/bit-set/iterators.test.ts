import { describe, it, expect } from 'vitest';
import { StdError } from '../../../src';
import {
  IteratorKind,
  BitSet,
  BitSetBitsIterator,
  BitSetIterator,
  BitSetRangeIterator,
  BitSetReverseBitsIterator,
  BitSetReverseIterator,
  BitSetReverseRangeIterator
} from '../../../src';

describe('BitSet Iterators', () => {
  describe('BitSetIterator - forward traversal, pendulum prev, and reset', () => {
    it('exposes Bidirectional kind and handles empty BitSet immediately as done', () => {
      const bs = new BitSet();
      const it = bs.iterator();

      expect(it).toBeInstanceOf(BitSetIterator);
      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
    });

    it('iterates set bits across word boundaries and reuses a single IteratorStep object', () => {
      const bs = BitSet.of(0, 31, 32, 95, 130);
      const it = bs.iterator();

      const s0 = it.next();
      expect(s0).toEqual({ value: 0, done: false });
      expect(it.index).toBe(1);

      const s1 = it.next();
      expect(s1).toBe(s0); // zero-allocation step reuse
      expect(s1).toEqual({ value: 31, done: false });
      expect(it.index).toBe(2);

      expect(it.next()).toEqual({ value: 32, done: false });
      expect(it.next()).toEqual({ value: 95, done: false });
      expect(it.next()).toEqual({ value: 130, done: false });
      expect(it.index).toBe(5);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(5);
    });

    it('handles single bit at word boundary (bit 31) without overflowing nextSetBit', () => {
      const bs = BitSet.of(31);
      const it = bs.iterator();

      expect(it.next()).toEqual({ value: 31, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: 31, done: false });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('supports pendulum prev() recovery from tail and left boundary clamping', () => {
      const bs = BitSet.of(5, 31, 64);
      const it = bs.iterator();

      // At head: prev() cannot move before first element
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      expect(it.next()).toEqual({ value: 5, done: false });
      expect(it.next()).toEqual({ value: 31, done: false });
      expect(it.next()).toEqual({ value: 64, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum recovery from exhausted tail
      expect(it.prev()).toEqual({ value: 64, done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: 31, done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 5, done: false });
      expect(it.index).toBe(0);

      // Left boundary again, then forward recovery via next()
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 5, done: false });
      expect(it.index).toBe(1);
    });

    it('resets cursor dynamically after mutations and works with for..of', () => {
      const bs = BitSet.of(10, 20);
      const it = bs.iterator();

      expect(Array.from(it)).toEqual([10, 20]);
      expect(it.next().done).toBe(true);

      bs.add(70);
      it.reset();
      expect(it.index).toBe(0);
      expect(Array.from(it)).toEqual([10, 20, 70]);
      expect(Array.from(bs)).toEqual([10, 20, 70]);
    });
  });

  describe('BitSetReverseIterator - reverse traversal, index tracking, and pendulum prev', () => {
    it('exposes Bidirectional kind and handles empty BitSet', () => {
      const bs = new BitSet();
      const it = bs.reverseIterator();

      expect(it).toBeInstanceOf(BitSetReverseIterator);
      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('traverses descending even after bulk ops invalidated lazy size', () => {
      const bs = new BitSet().setRange(30, 34); // _size === -1 lazily
      const it = bs.reverseIterator();

      expect(it.index).toBe(3);
      const s0 = it.next();
      expect(s0).toEqual({ value: 33, done: false });
      expect(it.index).toBe(2);

      const s1 = it.next();
      expect(s1).toBe(s0);
      expect(s1).toEqual({ value: 32, done: false });
      expect(it.next()).toEqual({ value: 31, done: false });
      expect(it.next()).toEqual({ value: 30, done: false });
      expect(it.index).toBe(-1);

      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('supports pendulum prev() recovery from exhausted left boundary and reset()', () => {
      const bs = BitSet.of(2, 31, 100);
      const it = bs.reverseIterator();

      // At tail (first element of reverse): prev() cannot go past 100
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(2);

      expect(it.next()).toEqual({ value: 100, done: false });
      expect(it.next()).toEqual({ value: 31, done: false });
      expect(it.next()).toEqual({ value: 2, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum back from left boundary
      expect(it.prev()).toEqual({ value: 2, done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: 31, done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 100, done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      bs.add(200);
      it.reset();
      expect(it.index).toBe(3);
      expect(Array.from(it)).toEqual([200, 100, 31, 2]);
    });
  });

  describe('BitSetRangeIterator & BitSetReverseRangeIterator - windowed traversal', () => {
    it('validates range bounds on creation', () => {
      const bs = BitSet.of(1, 2);

      expect(() => bs.rangeIterator(10, 5)).toThrow(StdError);
      expect(() => bs.rangeIterator(-1, 5)).toThrow(StdError);
      expect(() => bs.rangeIterator(0, BitSet.MAX_BIT + 2)).toThrow(StdError);
      expect(() => bs.reverseRangeIterator(10, 5)).toThrow(StdError);
    });

    it('handles empty range or empty window inside non-empty BitSet without leaking neighbors', () => {
      const bs = BitSet.of(5, 100);

      const emptyForward = bs.rangeIterator(10, 50);
      expect(emptyForward).toBeInstanceOf(BitSetRangeIterator);
      expect(emptyForward.next()).toEqual({ value: undefined, done: true });
      expect(emptyForward.prev()).toEqual({ value: undefined, done: true });

      const emptyReverse = bs.reverseRangeIterator(10, 50);
      expect(emptyReverse).toBeInstanceOf(BitSetReverseRangeIterator);
      expect(emptyReverse.index).toBe(-1);
      expect(emptyReverse.next()).toEqual({ value: undefined, done: true });
      expect(emptyReverse.prev()).toEqual({ value: undefined, done: true });

      expect(Array.from(bs.rangeIterator(10, 10))).toEqual([]);
      expect(Array.from(bs.reverseRangeIterator(10, 10))).toEqual([]);
    });

    it('traverses forward inside [from, to) with strict window clamping on prev() and pendulum', () => {
      const bs = BitSet.of(0, 10, 31, 32, 63, 64, 90);
      const it = bs.rangeIterator(10, 64);

      expect(it.prev()).toEqual({ value: undefined, done: true }); // must not leak to 0
      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.next()).toEqual({ value: 31, done: false });
      expect(it.next()).toEqual({ value: 32, done: false });
      expect(it.next()).toEqual({ value: 63, done: false });
      expect(it.index).toBe(4);
      expect(it.next()).toEqual({ value: undefined, done: true }); // must not leak to 64

      // Pendulum back from right window boundary
      expect(it.prev()).toEqual({ value: 63, done: false });
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: 32, done: false });
      expect(it.prev()).toEqual({ value: 31, done: false });
      expect(it.prev()).toEqual({ value: 10, done: false });
      expect(it.prev()).toEqual({ value: undefined, done: true });

      bs.add(40);
      it.reset();
      expect(Array.from(it)).toEqual([10, 31, 32, 40, 63]);
    });

    it('traverses reverse inside [from, to) with exact index and strict window clamping', () => {
      const bs = BitSet.of(0, 10, 31, 32, 63, 64, 90);
      const it = bs.reverseRangeIterator(10, 64);

      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: undefined, done: true }); // must not leak to 64
      expect(it.next()).toEqual({ value: 63, done: false });
      expect(it.next()).toEqual({ value: 32, done: false });
      expect(it.next()).toEqual({ value: 31, done: false });
      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true }); // must not leak to 0

      // Pendulum back from left window boundary
      expect(it.prev()).toEqual({ value: 10, done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: 31, done: false });
      expect(it.prev()).toEqual({ value: 32, done: false });
      expect(it.prev()).toEqual({ value: 63, done: false });
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      bs.delete(31);
      it.reset();
      expect(it.index).toBe(2);
      expect(Array.from(it)).toEqual([63, 32, 10]);
    });
  });

  describe('BitSetBitsIterator - forward random-access boolean traversal and seek', () => {
    it('exposes RandomAccess kind, direction 1, and handles empty BitSet', () => {
      const bs = new BitSet();
      const it = bs.bitsIterator();

      expect(it).toBeInstanceOf(BitSetBitsIterator);
      expect(it.kind).toBe(IteratorKind.RandomAccess);
      expect(it.direction).toBe(1);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });

      // Explicit bitLength on empty BitSet yields false flags
      expect(Array.from(bs.bitsIterator(3))).toEqual([false, false, false]);
    });

    it('validates explicit bitLength', () => {
      const bs = new BitSet();
      expect(() => bs.bitsIterator(-1)).toThrow(StdError);
      expect(() => bs.bitsIterator(1.5)).toThrow(StdError);
      expect(() => bs.bitsIterator(BitSet.MAX_BIT + 2)).toThrow(StdError);
    });

    it('defaults bitLength to usedWordCount * 32 and updates dynamically on reset()', () => {
      const bs = BitSet.of(0, 31);
      const it = bs.bitsIterator();

      const firstPass = Array.from(it);
      expect(firstPass.length).toBe(32);
      expect(firstPass[0]).toBe(true);
      expect(firstPass[1]).toBe(false);
      expect(firstPass[31]).toBe(true);

      bs.add(32);
      it.reset();
      expect(it.index).toBe(0);
      const secondPass = Array.from(it);
      expect(secondPass.length).toBe(64);
      expect(secondPass[32]).toBe(true);
      expect(secondPass[63]).toBe(false);
    });

    it('supports backward prev(), pendulum recovery, and O(1) seek()', () => {
      const bs = BitSet.of(0, 2);
      const it = bs.bitsIterator(4); // [true, false, true, false]

      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      const s0 = it.next();
      expect(s0).toEqual({ value: true, done: false });
      const s1 = it.next();
      expect(s1).toBe(s0);
      expect(s1).toEqual({ value: false, done: false });
      expect(it.next()).toEqual({ value: true, done: false });
      expect(it.next()).toEqual({ value: false, done: false });
      expect(it.index).toBe(4);
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum from exhausted tail
      expect(it.prev()).toEqual({ value: false, done: false });
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: true, done: false });
      expect(it.index).toBe(2);

      // Seek positive, negative, fractional, and -0
      expect(it.seek(2)).toBe(it);
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: true, done: false });

      it.seek(-4);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: true, done: false });

      it.seek(1.99);
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: false, done: false });

      it.seek(-0);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: true, done: false });

      // Out-of-bounds and NaN seek
      it.seek(10);
      expect(it.index).toBe(4);
      expect(it.next().done).toBe(true);

      it.seek(-10);
      expect(it.index).toBe(0);
      expect(it.next().done).toBe(true);
      expect(it.prev().done).toBe(true);

      it.seek(Number.NaN);
      expect(it.index).toBe(0);
      expect(it.next().done).toBe(true);
    });
  });

  describe('BitSetReverseBitsIterator - reverse random-access boolean traversal and seek', () => {
    it('exposes RandomAccess kind, direction -1, and handles empty BitSet', () => {
      const bs = new BitSet();
      const it = bs.reverseBitsIterator();

      expect(it).toBeInstanceOf(BitSetReverseBitsIterator);
      expect(it.kind).toBe(IteratorKind.RandomAccess);
      expect(it.direction).toBe(-1);
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });

      expect(() => bs.reverseBitsIterator(-1)).toThrow(StdError);
    });

    it('traverses backward with physical indices, pendulum prev(), and seek()', () => {
      const bs = BitSet.of(0, 3);
      const it = bs.reverseBitsIterator(4); // [true, false, false, true] from 3..0

      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      expect(it.next()).toEqual({ value: true, done: false });
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: false, done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: false, done: false });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: true, done: false });
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum back from exhausted left boundary (-1 -> 0)
      expect(it.prev()).toEqual({ value: true, done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: false, done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: false, done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: true, done: false });
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      // Seek using physical indices
      expect(it.seek(2)).toBe(it);
      expect(it.index).toBe(2);
      expect(it.next()).toEqual({ value: false, done: false });

      it.seek(-1);
      expect(it.index).toBe(3);
      expect(it.next()).toEqual({ value: true, done: false });

      it.seek(10);
      expect(it.index).toBe(4);
      expect(it.next().done).toBe(true);
      expect(it.prev().done).toBe(true);

      it.seek(-10);
      expect(it.index).toBe(-1);
      expect(it.next().done).toBe(true);

      it.seek(Number.NaN);
      expect(it.index).toBe(-1);
      expect(it.next().done).toBe(true);
    });

    it('updates default bitLength dynamically on reset()', () => {
      const bs = BitSet.of(1);
      const it = bs.reverseBitsIterator();

      expect(it.index).toBe(31);
      expect(Array.from(it).length).toBe(32);

      bs.add(35);
      it.reset();
      expect(it.index).toBe(63);
      const items = Array.from(it);
      expect(items.length).toBe(64);
      expect(items[63 - 35]).toBe(true);
      expect(items[63 - 1]).toBe(true);
    });
  });
});