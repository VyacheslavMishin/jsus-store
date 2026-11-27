import { describe, it, expect, expectTypeOf } from 'vitest';
import { BitSet } from '../../../src';
import type { IBitSet, IReadonlyBitSet } from '../../../src';

function createExternalReadonlyView(source: BitSet): IReadonlyBitSet {
  return {
    get size() { return source.size; },
    get isEmpty() { return source.isEmpty; },
    get capacity() { return source.capacity; },
    get usedWordCount() { return source.usedWordCount; },
    has: (index) => source.has(index),
    unsafeHas: (index) => source.unsafeHas(index),
    wordAt: (wordIndex) => source.wordAt(wordIndex),
    unsafeWordAt: (wordIndex) => source.unsafeWordAt(wordIndex),
    firstSetBit: () => source.firstSetBit(),
    lastSetBit: () => source.lastSetBit(),
    nextSetBit: (from, end) => source.nextSetBit(from, end),
    prevSetBit: (from, start) => source.prevSetBit(from, start),
    nextClearBit: (from) => source.nextClearBit(from),
    prevClearBit: (from) => source.prevClearBit(from),
    countRange: (from, to) => source.countRange(from, to),
    equals: (other) => source.equals(other),
    intersects: (other) => source.intersects(other),
    isDisjointFrom: (other) => source.isDisjointFrom(other),
    isSubsetOf: (other) => source.isSubsetOf(other),
    isSupersetOf: (other) => source.isSupersetOf(other),
    intersectCount: (other) => source.intersectCount(other),
    unionCount: (other) => source.unionCount(other),
    differenceCount: (other) => source.differenceCount(other),
    symmetricDifferenceCount: (other) => source.symmetricDifferenceCount(other),
    clone: () => source.clone(),
    union: (other) => source.union(other),
    intersection: (other) => source.intersection(other),
    difference: (other) => source.difference(other),
    symmetricDifference: (other) => source.symmetricDifference(other),
    toArray: () => source.toArray(),
    toUint32Array: () => source.toUint32Array(),
    iterator: () => source.iterator(),
    reverseIterator: () => source.reverseIterator(),
    rangeIterator: (from, to) => source.rangeIterator(from, to),
    reverseRangeIterator: (from, to) => source.reverseRangeIterator(from, to),
    bitsIterator: (bitLength) => source.bitsIterator(bitLength),
    reverseBitsIterator: (bitLength) => source.reverseBitsIterator(bitLength),
    [Symbol.iterator]: () => source[Symbol.iterator]()
  };
}

describe('BitSet', () => {
  describe('construction, capacity, and static factories', () => {
    it('starts empty with zero-allocation buffer by default', () => {
      const bs = new BitSet();

      expect(bs.size).toBe(0);
      expect(bs.isEmpty).toBe(true);
      expect(bs.capacity).toBe(0);
      expect(bs.usedWordCount).toBe(0);
      expect(bs.firstSetBit()).toBe(-1);
      expect(bs.lastSetBit()).toBe(-1);
      expect(bs.toArray()).toEqual([]);
      expect(bs.toUint32Array().length).toBe(0);
    });

    it('pre-allocates exact 32-bit words when initialCapacityBits is given', () => {
      expect(new BitSet(0).capacity).toBe(0);
      expect(new BitSet(1).capacity).toBe(32);
      expect(new BitSet(32).capacity).toBe(32);
      expect(new BitSet(33).capacity).toBe(64);
      expect(new BitSet(100).capacity).toBe(128);
    });

    it('creates instances via BitSet.of(), BitSet.from(), and BitSet.fromWords()', () => {
      const empty = BitSet.of();
      expect(empty.isEmpty).toBe(true);
      expect(empty.capacity).toBe(0);

      const fromOf = BitSet.of(64, 31, 0, 31, 32, 63);
      expect(fromOf.size).toBe(5);
      expect(fromOf.toArray()).toEqual([0, 31, 32, 63, 64]);

      const fromSet = BitSet.from(new Set([5, 100, 31]));
      expect(fromSet.toArray()).toEqual([5, 31, 100]);

      const fromBitSet = BitSet.from(fromOf);
      expect(fromBitSet).not.toBe(fromOf);
      expect(fromBitSet.equals(fromOf)).toBe(true);

      const fromWords = BitSet.fromWords([0x80000001, 0x00000002, 0, 0]);
      expect(fromWords.usedWordCount).toBe(2);
      expect(fromWords.toArray()).toEqual([0, 31, 33]);

      const emptyWords = BitSet.fromWords([0, 0, 0]);
      expect(emptyWords.isEmpty).toBe(true);
      expect(emptyWords.capacity).toBe(0);
    });

    it('identifies BitSet instances via BitSet.isBitSet without instanceof', () => {
      const bs = BitSet.of(1, 2);

      expect(BitSet.isBitSet(bs)).toBe(true);
      expect(BitSet.isBitSet(null)).toBe(false);
      expect(BitSet.isBitSet(undefined)).toBe(false);
      expect(BitSet.isBitSet(42)).toBe(false);
      expect(BitSet.isBitSet(new Set([1]))).toBe(false);
      expect(BitSet.isBitSet({ _isBitSet: true })).toBe(false);
      expect(BitSet.isBitSet(createExternalReadonlyView(bs))).toBe(false);
    });
  });

  describe('bounds validation and MAX_BIT safety', () => {
    it('accepts MAX_BIT queries and clear-bit checks with zero allocation', () => {
      const bs = new BitSet();

      expect(bs.has(BitSet.MAX_BIT)).toBe(false);
      expect(bs.wordAt(0x01ffffff)).toBe(0);
      expect(bs.nextSetBit(BitSet.MAX_BIT)).toBe(-1);
      expect(bs.prevSetBit(BitSet.MAX_BIT)).toBe(-1);
      expect(bs.nextClearBit(BitSet.MAX_BIT)).toBe(BitSet.MAX_BIT);
      expect(bs.prevClearBit(BitSet.MAX_BIT)).toBe(BitSet.MAX_BIT);
      expect(bs.capacity).toBe(0);
    });

    it('throws RangeError for negative, fractional, NaN, Infinity, and out-of-range indices', () => {
      const bs = new BitSet();
      const badIndices = [-1, 1.5, Number.NaN, Infinity, -Infinity, BitSet.MAX_BIT + 1];

      for (const bad of badIndices) {
        expect(() => bs.has(bad)).toThrow(RangeError);
        expect(() => bs.add(bad)).toThrow(RangeError);
        expect(() => bs.delete(bad)).toThrow(RangeError);
        expect(() => bs.set(bad, true)).toThrow(RangeError);
        expect(() => bs.toggle(bad)).toThrow(RangeError);
        expect(() => bs.nextSetBit(bad)).toThrow(RangeError);
        expect(() => bs.prevSetBit(bad)).toThrow(RangeError);
        expect(() => bs.nextClearBit(bad)).toThrow(RangeError);
        expect(() => bs.prevClearBit(bad)).toThrow(RangeError);
      }

      expect(() => new BitSet(-1)).toThrow(RangeError);
      expect(() => new BitSet(BitSet.MAX_BIT + 2)).toThrow(RangeError);
      expect(() => bs.ensureCapacity(-1)).toThrow(RangeError);
      expect(() => bs.ensureCapacity(BitSet.MAX_BIT + 2)).toThrow(RangeError);
      expect(() => bs.wordAt(-1)).toThrow(RangeError);
      expect(() => bs.wordAt(0x02000000)).toThrow(RangeError);
      expect(() => BitSet.fromWords({ length: 0x02000001 } as ArrayLike<number>)).toThrow(RangeError);
    });

    it('throws RangeError on invalid range bounds and treats from === to as no-op', () => {
      const bs = BitSet.of(1, 2);

      expect(() => bs.setRange(10, 5)).toThrow(RangeError);
      expect(() => bs.clearRange(-1, 5)).toThrow(RangeError);
      expect(() => bs.flipRange(0, BitSet.MAX_BIT + 2)).toThrow(RangeError);
      expect(() => bs.countRange(5, 4)).toThrow(RangeError);
      expect(() => bs.nextSetBit(0, BitSet.MAX_BIT + 2)).toThrow(RangeError);
      expect(() => bs.prevSetBit(10, -1)).toThrow(RangeError);

      expect(bs.countRange(2, 2)).toBe(0);
      bs.setRange(2, 2).clearRange(1, 1).flipRange(1, 1);
      expect(bs.toArray()).toEqual([1, 2]);
    });
  });

  describe('reactive single-bit ops, *Chain wrappers, unsafe ops, and memory management', () => {
    it('tracks dirty boolean reactivity on add, delete, set, toggle, and clear', () => {
      const bs = new BitSet();

      expect(bs.clear()).toBe(false);
      expect(bs.add(31)).toBe(true); // bit 31 signedness check
      expect(bs.add(31)).toBe(false);
      expect(bs.has(31)).toBe(true);
      expect(bs.capacity).toBeGreaterThanOrEqual(128);
      expect(bs.usedWordCount).toBe(1);
      expect(bs.size).toBe(1);

      expect(bs.set(32, true)).toBe(true);
      expect(bs.set(32, true)).toBe(false);
      expect(bs.usedWordCount).toBe(2);
      expect(bs.size).toBe(2);

      expect(bs.delete(500)).toBe(false);
      expect(bs.delete(32)).toBe(true);
      expect(bs.delete(32)).toBe(false);
      expect(bs.usedWordCount).toBe(1); // clean-tail trim
      expect(bs.size).toBe(1);

      // toggle returns NEW state of the bit
      expect(bs.toggle(31)).toBe(false);
      expect(bs.isEmpty).toBe(true);
      expect(bs.usedWordCount).toBe(0);
      expect(bs.toggle(130)).toBe(true);
      expect(bs.has(130)).toBe(true);
      expect(bs.size).toBe(1);

      const capBeforeClear = bs.capacity;
      expect(bs.clear()).toBe(true);
      expect(bs.clear()).toBe(false);
      expect(bs.isEmpty).toBe(true);
      expect(bs.size).toBe(0);
      expect(bs.capacity).toBe(capBeforeClear);
    });

    it('supports fluent *Chain wrappers returning this', () => {
      const bs = new BitSet();
      const returned = bs
        .addChain(0)
        .addChain(31)
        .setChain(63, true)
        .toggleChain(31)
        .deleteChain(0);

      expect(returned).toBe(bs);
      expect(bs.toArray()).toEqual([63]);

      expect(bs.clearChain()).toBe(bs);
      expect(bs.isEmpty).toBe(true);
    });

    it('supports unchecked unsafeAdd, unsafeDelete, unsafeSet, unsafeHas, unsafeWordAt', () => {
      const bs = new BitSet(128);

      bs.unsafeAdd(0);
      bs.unsafeAdd(31);
      bs.unsafeAdd(95);
      bs.unsafeSet(96, true);
      bs.unsafeSet(31, false);
      bs.unsafeDelete(95);

      expect(bs.unsafeHas(0)).toBe(true);
      expect(bs.unsafeHas(31)).toBe(false);
      expect(bs.unsafeHas(95)).toBe(false);
      expect(bs.unsafeHas(96)).toBe(true);
      expect(bs.unsafeHas(500)).toBe(false);
      expect(bs.unsafeWordAt(0)).toBe(1);
      expect(bs.size).toBe(2);
    });

    it('grows capacity via ensureCapacity and trims buffer via shrinkToFit', () => {
      const bs = new BitSet();
      bs.ensureCapacity(200);
      expect(bs.capacity).toBeGreaterThanOrEqual(200);

      bs.addChain(5).addChain(199);
      expect(bs.usedWordCount).toBe(7);

      bs.delete(199);
      expect(bs.usedWordCount).toBe(1);
      bs.shrinkToFit();
      expect(bs.capacity).toBe(32);
      expect(bs.toArray()).toEqual([5]);

      bs.clear();
      bs.shrinkToFit();
      expect(bs.capacity).toBe(0);
    });
  });

  describe('bit search and countRange', () => {
    it('finds first, last, next, and previous set bits across word boundaries', () => {
      const bs = BitSet.of(2, 31, 32, 63, 130);

      expect(bs.firstSetBit()).toBe(2);
      expect(bs.lastSetBit()).toBe(130);

      expect(bs.nextSetBit(0)).toBe(2);
      expect(bs.nextSetBit(2)).toBe(2);
      expect(bs.nextSetBit(3)).toBe(31);
      expect(bs.nextSetBit(32)).toBe(32);
      expect(bs.nextSetBit(64)).toBe(130);
      expect(bs.nextSetBit(131)).toBe(-1);

      // Bounded nextSetBit
      expect(bs.nextSetBit(3, 31)).toBe(-1);
      expect(bs.nextSetBit(3, 32)).toBe(31);
      expect(bs.nextSetBit(31, 33)).toBe(31);
      expect(bs.nextSetBit(60, 40)).toBe(-1);

      expect(bs.prevSetBit(200)).toBe(130);
      expect(bs.prevSetBit(130)).toBe(130);
      expect(bs.prevSetBit(129)).toBe(63);
      expect(bs.prevSetBit(31)).toBe(31);
      expect(bs.prevSetBit(1)).toBe(-1);

      // Bounded prevSetBit
      expect(bs.prevSetBit(62, 33)).toBe(-1);
      expect(bs.prevSetBit(62, 32)).toBe(32);
      expect(bs.prevSetBit(10, 20)).toBe(-1);
    });

    it('finds nextClearBit and prevClearBit across full all-ones words', () => {
      const bs = new BitSet().setRange(0, 64); // two full 0xffffffff words
      bs.delete(31);
      bs.add(64);

      expect(bs.nextClearBit(0)).toBe(31);
      expect(bs.nextClearBit(32)).toBe(65);
      expect(bs.nextClearBit(200)).toBe(200);

      expect(bs.prevClearBit(64)).toBe(31);
      expect(bs.prevClearBit(31)).toBe(31);
      expect(bs.prevClearBit(30)).toBe(-1);

      const fullFirstWord = new BitSet().setRange(0, 32);
      expect(fullFirstWord.nextClearBit(0)).toBe(32);
      expect(fullFirstWord.prevClearBit(31)).toBe(-1);
    });

    it('counts set bits inside half-open intervals via countRange()', () => {
      const bs = BitSet.of(0, 5, 31, 32, 33, 63, 64, 100);

      expect(bs.countRange(0, 32)).toBe(3);
      expect(bs.countRange(31, 34)).toBe(3);
      expect(bs.countRange(32, 64)).toBe(3);
      expect(bs.countRange(0, 200)).toBe(8);
      expect(bs.countRange(101, 500)).toBe(0);
    });
  });

  describe('range mutations', () => {
    it('applies setRange, clearRange, and flipRange inside single and multiple words', () => {
      const bs = new BitSet();

      bs.setRange(3, 10);
      expect(bs.size).toBe(7);
      expect(bs.toArray()).toEqual([3, 4, 5, 6, 7, 8, 9]);

      bs.setRange(30, 97);
      expect(bs.countRange(30, 97)).toBe(67);
      expect(bs.has(29)).toBe(false);
      expect(bs.has(30)).toBe(true);
      expect(bs.has(96)).toBe(true);
      expect(bs.has(97)).toBe(false);

      bs.clearRange(32, 97);
      expect(bs.usedWordCount).toBe(1); // trimmed trailing words
      expect(bs.toArray()).toEqual([3, 4, 5, 6, 7, 8, 9, 30, 31]);

      bs.flipRange(0, 32);
      expect(bs.has(0)).toBe(true);
      expect(bs.has(3)).toBe(false);
      expect(bs.has(31)).toBe(false);
      expect(bs.size).toBe(23);

      // Second flip restores original bits
      bs.flipRange(0, 32);
      expect(bs.toArray()).toEqual([3, 4, 5, 6, 7, 8, 9, 30, 31]);

      // Flipping an all-ones multi-word range to zeros trims usedWordCount cleanly
      bs.setRange(0, 96).flipRange(0, 96);
      expect(bs.isEmpty).toBe(true);
      expect(bs.usedWordCount).toBe(0);
    });
  });

  describe('bulk set-algebra, predicates, cardinality metrics, and fallback interop', () => {
    it('computes union, intersection, difference, and symmetricDifference (immutable & in-place)', () => {
      const a = BitSet.of(1, 31, 32, 70, 130);
      const b = BitSet.of(31, 33, 70, 200);

      expect(a.union(b).toArray()).toEqual([1, 31, 32, 33, 70, 130, 200]);
      expect(a.intersection(b).toArray()).toEqual([31, 70]);
      expect(a.difference(b).toArray()).toEqual([1, 32, 130]);
      expect(a.symmetricDifference(b).toArray()).toEqual([1, 32, 33, 130, 200]);

      const scratch = new BitSet();
      scratch.copyFrom(a).unionInPlace(b);
      expect(scratch.toArray()).toEqual([1, 31, 32, 33, 70, 130, 200]);

      scratch.copyFrom(a).intersectInPlace(b);
      expect(scratch.toArray()).toEqual([31, 70]);
      expect(scratch.usedWordCount).toBe(3);

      scratch.copyFrom(a).differenceInPlace(b);
      expect(scratch.toArray()).toEqual([1, 32, 130]);

      scratch.copyFrom(a).symmetricDifferenceInPlace(b);
      expect(scratch.toArray()).toEqual([1, 32, 33, 130, 200]);
    });

    it('evaluates terminal predicates and zero-alloc cardinality metrics', () => {
      const a = BitSet.of(1, 31, 64);
      const b = BitSet.of(1, 31, 64, 128);
      const c = BitSet.of(2, 65);

      expect(a.equals(BitSet.of(1, 31, 64))).toBe(true);
      expect(a.equals(b)).toBe(false);

      expect(a.isSubsetOf(b)).toBe(true);
      expect(b.isSupersetOf(a)).toBe(true);
      expect(b.isSubsetOf(a)).toBe(false);

      expect(a.intersects(b)).toBe(true);
      expect(a.isDisjointFrom(b)).toBe(false);
      expect(a.intersects(c)).toBe(false);
      expect(a.isDisjointFrom(c)).toBe(true);

      expect(a.intersectCount(b)).toBe(3);
      expect(a.unionCount(b)).toBe(4);
      expect(b.differenceCount(a)).toBe(1);
      expect(a.differenceCount(b)).toBe(0);
      expect(a.symmetricDifferenceCount(c)).toBe(5);
    });

    it('handles self-aliasing safely across all binary methods', () => {
      const a = BitSet.of(5, 40, 100);

      expect(a.equals(a)).toBe(true);
      expect(a.isSubsetOf(a)).toBe(true);
      expect(a.isSupersetOf(a)).toBe(true);
      expect(a.intersects(a)).toBe(true);
      expect(a.isDisjointFrom(a)).toBe(false);
      expect(a.intersectCount(a)).toBe(3);
      expect(a.unionCount(a)).toBe(3);
      expect(a.differenceCount(a)).toBe(0);
      expect(a.symmetricDifferenceCount(a)).toBe(0);

      a.copyFrom(a).unionInPlace(a).intersectInPlace(a);
      expect(a.toArray()).toEqual([5, 40, 100]);

      a.differenceInPlace(a);
      expect(a.isEmpty).toBe(true);

      a.addChain(7).addChain(70).symmetricDifferenceInPlace(a);
      expect(a.isEmpty).toBe(true);
    });

    it('interoperates via IReadonlyBitSet fallback path for non-BitSet implementations', () => {
      const a = BitSet.of(1, 31, 64, 150);
      const bReal = BitSet.of(31, 90, 150);
      const bView = createExternalReadonlyView(bReal);

      expect(a.equals(bView)).toBe(false);
      expect(a.equals(createExternalReadonlyView(a.clone()))).toBe(true);
      expect(a.intersects(bView)).toBe(true);
      expect(a.isSubsetOf(bView)).toBe(false);
      expect(BitSet.of(31, 150).isSubsetOf(bView)).toBe(true);
      expect(a.intersectCount(bView)).toBe(2);
      expect(a.unionCount(bView)).toBe(5);
      expect(a.differenceCount(bView)).toBe(2);
      expect(a.symmetricDifferenceCount(bView)).toBe(3);

      expect(a.intersection(bView).toArray()).toEqual([31, 150]);
      expect(a.clone().unionInPlace(bView).toArray()).toEqual([1, 31, 64, 90, 150]);
      expect(a.clone().intersectInPlace(bView).toArray()).toEqual([31, 150]);
      expect(a.clone().differenceInPlace(bView).toArray()).toEqual([1, 64]);
      expect(a.clone().symmetricDifferenceInPlace(bView).toArray()).toEqual([1, 64, 90]);
      expect(new BitSet().copyFrom(bView).toArray()).toEqual([31, 90, 150]);
    });
  });

  describe('transactional extend()', () => {
    it('fast-paths BitSet and array sources and rolls back atomically on invalid input', () => {
      const bs = BitSet.of(1, 35);

      // Fast-path BitSet
      bs.extend(BitSet.of(2, 35, 100));
      expect(bs.toArray()).toEqual([1, 2, 35, 100]);

      // Array validation before mutation
      expect(() => bs.extend([10, 500, -1])).toThrow(RangeError);
      expect(bs.toArray()).toEqual([1, 2, 35, 100]);
      expect(bs.usedWordCount).toBe(4);

      // Generator rollback on invalid index mid-stream
      function* badIndexGen(): Generator<number> {
        yield 3;
        yield 200;
        yield 1.25;
      }
      expect(() => bs.extend(badIndexGen())).toThrow(RangeError);
      expect(bs.toArray()).toEqual([1, 2, 35, 100]);
      expect(bs.usedWordCount).toBe(4);
      expect(bs.size).toBe(4);

      // Generator rollback on user exception mid-stream
      function* throwingGen(): Generator<number> {
        yield 4;
        yield 300;
        throw new Error('stream aborted');
      }
      expect(() => bs.extend(throwingGen())).toThrow('stream aborted');
      expect(bs.toArray()).toEqual([1, 2, 35, 100]);
      expect(bs.usedWordCount).toBe(4);
      expect(bs.size).toBe(4);
    });
  });

  describe('type-level contracts', () => {
    it('enforces IReadonlyBitSet immutability, chaining types, and type-guard narrowing', () => {
      const bs = new BitSet();
      const readonlyView: IReadonlyBitSet = bs;

      expectTypeOf(bs.add(0)).toEqualTypeOf<boolean>();
      expectTypeOf(bs.addChain(0)).toEqualTypeOf<BitSet>();
      expectTypeOf(bs.unionInPlace(readonlyView)).toEqualTypeOf<BitSet>();
      expectTypeOf(bs.union(readonlyView)).toEqualTypeOf<BitSet>();
      expectTypeOf(bs.equals(readonlyView)).toEqualTypeOf<boolean>();

      const unknownVal: unknown = bs;
      if (BitSet.isBitSet(unknownVal)) {
        expectTypeOf(unknownVal).toEqualTypeOf<IBitSet>();
      }

      // @ts-expect-error IReadonlyBitSet must not allow single-bit mutation
      readonlyView.add(1);
      // @ts-expect-error IReadonlyBitSet must not allow bulk mutation
      readonlyView.unionInPlace(bs);
      // @ts-expect-error IReadonlyBitSet must not allow clear
      readonlyView.clear();
    });
  });
});