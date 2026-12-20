import type {
  IBidirectionalIterator,
  IRandomAccessIterator
} from '../../core';
import { StdError } from '../../errors';
import type { IBitSet, IReadonlyBitSet } from './interfaces';
import {
  BitSetBitsIterator,
  BitSetIterator,
  BitSetRangeIterator,
  BitSetReverseBitsIterator,
  BitSetReverseIterator,
  BitSetReverseRangeIterator
} from './iterators';

const MAX_BIT = 0x3fffffff;
const MAX_BOUND = 0x40000000;
const MAX_WORD_COUNT = 0x02000000;
const MAX_WORD_INDEX = 0x01ffffff;
const MIN_CAPACITY_WORDS = 4;

const EMPTY_WORDS = new Uint32Array(0);
const BIT_SET_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.BitSet');

/**
 * Dense dynamic bit set over 30-bit SMI indices `[0, 0x3fffffff]` backed by a `Uint32Array`.
 *
 * Features:
 * - Lazy zero-word start (`EMPTY_WORDS`) with geometric growth on first write.
 * - Clean-tail invariant (`_usedWords`) so trailing zero words are never scanned.
 * - O(1) incremental `size` on single-bit updates and lazy SWAR `popCount` after bulk mutations.
 * - Hybrid reactivity (`add`/`delete`/`set`/`toggle`/`clear` returning `boolean`) with `*Chain` wrappers.
 */
export class BitSet implements IBitSet {
  /**
   * Maximum supported bit index (`2^30 - 1`), keeping indices and word counts inside V8 SMI.
   */
  static readonly MAX_BIT = MAX_BIT;

  private _words: Uint32Array;
  private _usedWords: number;
  private _size: number;

  /**
   * Creates a new `BitSet`, optionally pre-allocating space for `initialCapacityBits` bits.
   * Throws `RangeError` if `initialCapacityBits` is outside `[0, MAX_BIT + 1]`.
   */
  constructor(initialCapacityBits?: number) {
    if (initialCapacityBits === undefined || initialCapacityBits === 0) {
      this._words = EMPTY_WORDS;
    } else {
      if ((initialCapacityBits >>> 0) !== initialCapacityBits || initialCapacityBits > MAX_BOUND) {
        BitSet._throwInvalidBound('initialCapacityBits', initialCapacityBits, MAX_BOUND);
      }
      const wordsNeeded = ((initialCapacityBits - 1) >>> 5) + 1;
      this._words = new Uint32Array(wordsNeeded);
    }

    this._usedWords = 0;
    this._size = 0;
  }

  /**
   * Type guard that identifies `BitSet` instances without `instanceof` or `in`.
   */
  static isBitSet(value: unknown): value is IBitSet {
    if (typeof value !== 'object' || value === null) {
      return false;
    }
    const candidate = value as IBitSet & { readonly _isBitSet?: unknown };
    return (
      (value as { readonly [BIT_SET_BRAND]?: unknown })[BIT_SET_BRAND] === true &&
      typeof candidate.has === 'function' &&
      typeof candidate.add === 'function' &&
      typeof candidate.unionInPlace === 'function' &&
      typeof candidate.firstSetBit === 'function'
    );
  }

  /**
   * Creates a `BitSet` containing all given bit indices.
   * Validates all indices before allocating the exact required buffer.
   */
  static of(...indices: number[]): BitSet {
    const len = indices.length;
    if (len === 0) {
      return new BitSet();
    }

    let maxBit = 0;
    for (let i = 0; i < len; i++) {
      const idx = indices[i];
      if ((idx >>> 0) !== idx || idx > MAX_BIT) {
        BitSet._throwInvalidBitIndex(idx);
      }
      if (idx > maxBit) {
        maxBit = idx;
      }
    }

    const result = new BitSet(maxBit + 1);
    for (let i = 0; i < len; i++) {
      result.unsafeAdd(indices[i]);
    }
    return result;
  }

  /**
   * Materializes a `BitSet` from any `Iterable<number>` (fast-pathing existing `BitSet` instances and arrays).
   */
  static from(source: Iterable<number>): BitSet {
    if (BitSet.isBitSet(source)) {
      return new BitSet().copyFrom(source);
    }

    const result = new BitSet();
    result.extend(source);
    return result;
  }

  /**
   * Creates a `BitSet` from a sequence of 32-bit unsigned words.
   * Throws `RangeError` if `words.length > MAX_WORD_COUNT`.
   */
  static fromWords(words: ArrayLike<number>): BitSet {
    const len = words.length;
    if (len > MAX_WORD_COUNT) {
      BitSet._throwInvalidWordCount(len);
    }

    let used = len;
    while (used > 0 && (words[used - 1] >>> 0) === 0) {
      used--;
    }

    if (used === 0) {
      return new BitSet();
    }

    const result = new BitSet(used * 32);
    const dst = result._words;
    for (let i = 0; i < used; i++) {
      dst[i] = words[i] >>> 0;
    }
    result._usedWords = used;
    result._size = -1;
    return result;
  }

  // --- Properties ---

  get size(): number {
    if (this._size !== -1) {
      return this._size;
    }

    const words = this._words;
    const used = this._usedWords;
    let total = 0;
    for (let i = 0; i < used; i++) {
      total += BitSet._popCount32(words[i]);
    }
    this._size = total;
    return total;
  }

  get isEmpty(): boolean {
    return this._usedWords === 0;
  }

  get capacity(): number {
    return this._words.length * 32;
  }

  get usedWordCount(): number {
    return this._usedWords;
  }

  // --- Point & word inspection ---

  has(index: number): boolean {
    if ((index >>> 0) !== index || index > MAX_BIT) {
      BitSet._throwInvalidBitIndex(index);
    }
    const wordIdx = index >>> 5;
    return wordIdx < this._usedWords && (this._words[wordIdx] & (1 << (index & 31))) !== 0;
  }

  unsafeHas(index: number): boolean {
    const wordIdx = index >>> 5;
    return wordIdx < this._usedWords && (this._words[wordIdx] & (1 << (index & 31))) !== 0;
  }

  wordAt(wordIndex: number): number {
    if ((wordIndex >>> 0) !== wordIndex || wordIndex > MAX_WORD_INDEX) {
      BitSet._throwInvalidWordIndex(wordIndex);
    }
    return wordIndex < this._usedWords ? this._words[wordIndex] : 0;
  }

  unsafeWordAt(wordIndex: number): number {
    return this._words[wordIndex];
  }

  // --- Bit search ---

  firstSetBit(): number {
    const used = this._usedWords;
    if (used === 0) {
      return -1;
    }
    const words = this._words;
    for (let i = 0; i < used; i++) {
      const word = words[i];
      if (word !== 0) {
        return (i << 5) + (31 - Math.clz32(word & -word));
      }
    }
    return -1;
  }

  lastSetBit(): number {
    const used = this._usedWords;
    if (used === 0) {
      return -1;
    }
    const lastIdx = used - 1;
    return (lastIdx << 5) + (31 - Math.clz32(this._words[lastIdx]));
  }

  nextSetBit(fromIndex: number, endExclusive?: number): number {
    if ((fromIndex >>> 0) !== fromIndex || fromIndex > MAX_BIT) {
      BitSet._throwInvalidBitIndex(fromIndex);
    }

    const used = this._usedWords;
    const maxWordsBits = used * 32;
    let limitBit: number;
    if (endExclusive === undefined) {
      limitBit = maxWordsBits;
    } else {
      if ((endExclusive >>> 0) !== endExclusive || endExclusive > MAX_BOUND) {
        BitSet._throwInvalidBound('endExclusive', endExclusive, MAX_BOUND);
      }
      limitBit = endExclusive < maxWordsBits ? endExclusive : maxWordsBits;
    }

    if (fromIndex >= limitBit || used === 0) {
      return -1;
    }

    const words = this._words;
    let wordIdx = fromIndex >>> 5;
    const lastWordIdx = (limitBit - 1) >>> 5;
    const startMask = ~0 << (fromIndex & 31);

    if (wordIdx === lastWordIdx) {
      const endMask = ~0 >>> (31 - ((limitBit - 1) & 31));
      const word = words[wordIdx] & startMask & endMask;
      return word !== 0 ? (wordIdx << 5) + (31 - Math.clz32(word & -word)) : -1;
    }

    let word = words[wordIdx] & startMask;
    if (word !== 0) {
      return (wordIdx << 5) + (31 - Math.clz32(word & -word));
    }

    while (++wordIdx < lastWordIdx) {
      word = words[wordIdx];
      if (word !== 0) {
        return (wordIdx << 5) + (31 - Math.clz32(word & -word));
      }
    }

    const endMask = ~0 >>> (31 - ((limitBit - 1) & 31));
    word = words[lastWordIdx] & endMask;
    return word !== 0 ? (lastWordIdx << 5) + (31 - Math.clz32(word & -word)) : -1;
  }

  prevSetBit(fromIndex: number, startInclusive?: number): number {
    if ((fromIndex >>> 0) !== fromIndex || fromIndex > MAX_BIT) {
      BitSet._throwInvalidBitIndex(fromIndex);
    }

    let lo = 0;
    if (startInclusive !== undefined) {
      if ((startInclusive >>> 0) !== startInclusive || startInclusive > MAX_BIT) {
        BitSet._throwInvalidBitIndex(startInclusive);
      }
      lo = startInclusive;
    }

    const used = this._usedWords;
    if (used === 0) {
      return -1;
    }

    const maxWordsBit = used * 32 - 1;
    const hi = fromIndex < maxWordsBit ? fromIndex : maxWordsBit;
    if (hi < lo) {
      return -1;
    }

    const words = this._words;
    let wordIdx = hi >>> 5;
    const firstWordIdx = lo >>> 5;
    const endMask = ~0 >>> (31 - (hi & 31));

    if (wordIdx === firstWordIdx) {
      const startMask = ~0 << (lo & 31);
      const word = words[wordIdx] & endMask & startMask;
      return word !== 0 ? (wordIdx << 5) + (31 - Math.clz32(word)) : -1;
    }

    let word = words[wordIdx] & endMask;
    if (word !== 0) {
      return (wordIdx << 5) + (31 - Math.clz32(word));
    }

    while (--wordIdx > firstWordIdx) {
      word = words[wordIdx];
      if (word !== 0) {
        return (wordIdx << 5) + (31 - Math.clz32(word));
      }
    }

    const startMask = ~0 << (lo & 31);
    word = words[firstWordIdx] & startMask;
    return word !== 0 ? (firstWordIdx << 5) + (31 - Math.clz32(word)) : -1;
  }

  nextClearBit(fromIndex: number): number {
    if ((fromIndex >>> 0) !== fromIndex || fromIndex > MAX_BIT) {
      BitSet._throwInvalidBitIndex(fromIndex);
    }

    const used = this._usedWords;
    let wordIdx = fromIndex >>> 5;
    if (wordIdx >= used) {
      return fromIndex;
    }

    const words = this._words;
    let inv = ~words[wordIdx] & (~0 << (fromIndex & 31));
    if (inv !== 0) {
      const bit = (wordIdx << 5) + (31 - Math.clz32(inv & -inv));
      return bit <= MAX_BIT ? bit : -1;
    }

    while (++wordIdx < used) {
      inv = ~words[wordIdx];
      if (inv !== 0) {
        const bit = (wordIdx << 5) + (31 - Math.clz32(inv & -inv));
        return bit <= MAX_BIT ? bit : -1;
      }
    }

    const nextBit = used * 32;
    return nextBit <= MAX_BIT ? nextBit : -1;
  }

  prevClearBit(fromIndex: number): number {
    if ((fromIndex >>> 0) !== fromIndex || fromIndex > MAX_BIT) {
      BitSet._throwInvalidBitIndex(fromIndex);
    }

    const used = this._usedWords;
    let wordIdx = fromIndex >>> 5;
    if (wordIdx >= used) {
      return fromIndex;
    }

    const words = this._words;
    let inv = ~words[wordIdx] & (~0 >>> (31 - (fromIndex & 31)));
    if (inv !== 0) {
      return (wordIdx << 5) + (31 - Math.clz32(inv));
    }

    while (--wordIdx >= 0) {
      inv = ~words[wordIdx];
      if (inv !== 0) {
        return (wordIdx << 5) + (31 - Math.clz32(inv));
      }
    }

    return -1;
  }

  countRange(from: number, to: number): number {
    this._validateRange(from, to);

    const used = this._usedWords;
    const maxWordsBits = used * 32;
    const limit = to < maxWordsBits ? to : maxWordsBits;
    if (from >= limit || used === 0) {
      return 0;
    }

    const words = this._words;
    const startWordIdx = from >>> 5;
    const endWordIdx = (limit - 1) >>> 5;
    const startMask = ~0 << (from & 31);
    const endMask = ~0 >>> (31 - ((limit - 1) & 31));

    if (startWordIdx === endWordIdx) {
      return BitSet._popCount32(words[startWordIdx] & startMask & endMask);
    }

    let total = BitSet._popCount32(words[startWordIdx] & startMask);
    for (let i = startWordIdx + 1; i < endWordIdx; i++) {
      total += BitSet._popCount32(words[i]);
    }
    total += BitSet._popCount32(words[endWordIdx] & endMask);
    return total;
  }

  // --- Reactive single-bit & clear mutations ---

  add(index: number): boolean {
    if ((index >>> 0) !== index || index > MAX_BIT) {
      BitSet._throwInvalidBitIndex(index);
    }

    const wordIdx = index >>> 5;
    const mask = 1 << (index & 31);
    if (wordIdx >= this._words.length) {
      this._ensureWordCapacity(wordIdx + 1);
    }

    const words = this._words;
    const prev = words[wordIdx];
    if ((prev & mask) !== 0) {
      return false;
    }

    words[wordIdx] = (prev | mask) >>> 0;
    if (wordIdx >= this._usedWords) {
      this._usedWords = wordIdx + 1;
    }
    if (this._size !== -1) {
      this._size++;
    }
    return true;
  }

  delete(index: number): boolean {
    if ((index >>> 0) !== index || index > MAX_BIT) {
      BitSet._throwInvalidBitIndex(index);
    }

    const wordIdx = index >>> 5;
    if (wordIdx >= this._usedWords) {
      return false;
    }

    const mask = 1 << (index & 31);
    const words = this._words;
    const prev = words[wordIdx];
    if ((prev & mask) === 0) {
      return false;
    }

    const next = (prev & ~mask) >>> 0;
    words[wordIdx] = next;
    if (this._size !== -1) {
      this._size--;
    }
    if (next === 0 && wordIdx === this._usedWords - 1) {
      this._trimTailFrom(wordIdx);
    }
    return true;
  }

  set(index: number, value: boolean): boolean {
    return value ? this.add(index) : this.delete(index);
  }

  toggle(index: number): boolean {
    if ((index >>> 0) !== index || index > MAX_BIT) {
      BitSet._throwInvalidBitIndex(index);
    }

    const wordIdx = index >>> 5;
    const mask = 1 << (index & 31);
    if (wordIdx >= this._words.length) {
      this._ensureWordCapacity(wordIdx + 1);
    }

    const words = this._words;
    const next = (words[wordIdx] ^ mask) >>> 0;
    words[wordIdx] = next;

    const becameSet = (next & mask) !== 0;
    if (becameSet) {
      if (wordIdx >= this._usedWords) {
        this._usedWords = wordIdx + 1;
      }
      if (this._size !== -1) {
        this._size++;
      }
    } else {
      if (this._size !== -1) {
        this._size--;
      }
      if (next === 0 && wordIdx === this._usedWords - 1) {
        this._trimTailFrom(wordIdx);
      }
    }

    return becameSet;
  }

  clear(): boolean {
    const used = this._usedWords;
    if (used === 0) {
      return false;
    }
    this._words.fill(0, 0, used);
    this._usedWords = 0;
    this._size = 0;
    return true;
  }

  // --- Chainable wrappers over reactive mutations ---

  addChain(index: number): this {
    this.add(index);
    return this;
  }

  deleteChain(index: number): this {
    this.delete(index);
    return this;
  }

  setChain(index: number, value: boolean): this {
    this.set(index, value);
    return this;
  }

  toggleChain(index: number): this {
    this.toggle(index);
    return this;
  }

  clearChain(): this {
    this.clear();
    return this;
  }

  // --- Unchecked hot-path mutations ---

  unsafeAdd(index: number): void {
    const wordIdx = index >>> 5;
    const mask = 1 << (index & 31);
    const words = this._words;
    const prev = words[wordIdx];
    if ((prev & mask) === 0) {
      words[wordIdx] = (prev | mask) >>> 0;
      if (wordIdx >= this._usedWords) {
        this._usedWords = wordIdx + 1;
      }
      if (this._size !== -1) {
        this._size++;
      }
    }
  }

  unsafeDelete(index: number): void {
    const wordIdx = index >>> 5;
    if (wordIdx >= this._usedWords) {
      return;
    }
    const mask = 1 << (index & 31);
    const words = this._words;
    const prev = words[wordIdx];
    if ((prev & mask) !== 0) {
      const next = (prev & ~mask) >>> 0;
      words[wordIdx] = next;
      if (this._size !== -1) {
        this._size--;
      }
      if (next === 0 && wordIdx === this._usedWords - 1) {
        this._trimTailFrom(wordIdx);
      }
    }
  }

  unsafeSet(index: number, value: boolean): void {
    if (value) {
      this.unsafeAdd(index);
    } else {
      this.unsafeDelete(index);
    }
  }

  // --- Chainable range mutations ---

  setRange(from: number, to: number): this {
    this._validateRange(from, to);
    if (from === to) {
      return this;
    }

    const startWord = from >>> 5;
    const endWord = (to - 1) >>> 5;
    if (endWord >= this._words.length) {
      this._ensureWordCapacity(endWord + 1);
    }

    const words = this._words;
    const startMask = ~0 << (from & 31);
    const endMask = ~0 >>> (31 - ((to - 1) & 31));

    if (startWord === endWord) {
      words[startWord] = (words[startWord] | (startMask & endMask)) >>> 0;
    } else {
      words[startWord] = (words[startWord] | startMask) >>> 0;
      for (let i = startWord + 1; i < endWord; i++) {
        words[i] = 0xffffffff;
      }
      words[endWord] = (words[endWord] | endMask) >>> 0;
    }

    if (endWord + 1 > this._usedWords) {
      this._usedWords = endWord + 1;
    }
    this._size = -1;
    return this;
  }

  clearRange(from: number, to: number): this {
    this._validateRange(from, to);

    const used = this._usedWords;
    const limit = to < used * 32 ? to : used * 32;
    if (from >= limit || used === 0) {
      return this;
    }

    const words = this._words;
    const startWord = from >>> 5;
    const endWord = (limit - 1) >>> 5;
    const startMask = ~0 << (from & 31);
    const endMask = ~0 >>> (31 - ((limit - 1) & 31));

    if (startWord === endWord) {
      words[startWord] = (words[startWord] & ~(startMask & endMask)) >>> 0;
    } else {
      words[startWord] = (words[startWord] & ~startMask) >>> 0;
      words.fill(0, startWord + 1, endWord);
      words[endWord] = (words[endWord] & ~endMask) >>> 0;
    }

    this._size = -1;
    if (endWord === used - 1 && words[endWord] === 0) {
      this._trimTailFrom(endWord);
    }
    return this;
  }

  flipRange(from: number, to: number): this {
    this._validateRange(from, to);
    if (from === to) {
      return this;
    }

    const startWord = from >>> 5;
    const endWord = (to - 1) >>> 5;
    if (endWord >= this._words.length) {
      this._ensureWordCapacity(endWord + 1);
    }

    const words = this._words;
    const startMask = ~0 << (from & 31);
    const endMask = ~0 >>> (31 - ((to - 1) & 31));

    if (startWord === endWord) {
      words[startWord] = (words[startWord] ^ (startMask & endMask)) >>> 0;
    } else {
      words[startWord] = (words[startWord] ^ startMask) >>> 0;
      for (let i = startWord + 1; i < endWord; i++) {
        words[i] = (~words[i]) >>> 0;
      }
      words[endWord] = (words[endWord] ^ endMask) >>> 0;
    }

    const maxWord = endWord + 1 > this._usedWords ? endWord + 1 : this._usedWords;
    this._size = -1;
    this._trimTailFrom(maxWord);
    return this;
  }

  // --- Chainable bulk set-algebra mutations ---

  unionInPlace(other: IReadonlyBitSet): this {
    if (other === this) {
      return this;
    }

    const otherUsed = other.usedWordCount;
    if (otherUsed === 0) {
      return this;
    }

    if (otherUsed > this._words.length) {
      this._ensureWordCapacity(otherUsed);
    }

    const words = this._words;
    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < otherUsed; i++) {
        words[i] = (words[i] | otherWords[i]) >>> 0;
      }
    } else {
      for (let i = 0; i < otherUsed; i++) {
        words[i] = (words[i] | other.unsafeWordAt(i)) >>> 0;
      }
    }

    if (otherUsed > this._usedWords) {
      this._usedWords = otherUsed;
    }
    this._size = -1;
    return this;
  }

  intersectInPlace(other: IReadonlyBitSet): this {
    if (other === this) {
      return this;
    }

    const used = this._usedWords;
    if (used === 0) {
      return this;
    }

    const otherUsed = other.usedWordCount;
    if (otherUsed === 0) {
      return this.clearChain();
    }

    const common = used < otherUsed ? used : otherUsed;
    const words = this._words;

    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < common; i++) {
        words[i] = (words[i] & otherWords[i]) >>> 0;
      }
    } else {
      for (let i = 0; i < common; i++) {
        words[i] = (words[i] & other.unsafeWordAt(i)) >>> 0;
      }
    }

    if (used > common) {
      words.fill(0, common, used);
    }

    this._size = -1;
    this._trimTailFrom(common);
    return this;
  }

  differenceInPlace(other: IReadonlyBitSet): this {
    if (other === this) {
      return this.clearChain();
    }

    const used = this._usedWords;
    const otherUsed = other.usedWordCount;
    if (used === 0 || otherUsed === 0) {
      return this;
    }

    const common = used < otherUsed ? used : otherUsed;
    const words = this._words;

    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < common; i++) {
        words[i] = (words[i] & ~otherWords[i]) >>> 0;
      }
    } else {
      for (let i = 0; i < common; i++) {
        words[i] = (words[i] & ~other.unsafeWordAt(i)) >>> 0;
      }
    }

    this._size = -1;
    this._trimTailFrom(used);
    return this;
  }

  symmetricDifferenceInPlace(other: IReadonlyBitSet): this {
    if (other === this) {
      return this.clearChain();
    }

    const otherUsed = other.usedWordCount;
    if (otherUsed === 0) {
      return this;
    }

    if (otherUsed > this._words.length) {
      this._ensureWordCapacity(otherUsed);
    }

    const words = this._words;
    const maxUsed = this._usedWords > otherUsed ? this._usedWords : otherUsed;

    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < otherUsed; i++) {
        words[i] = (words[i] ^ otherWords[i]) >>> 0;
      }
    } else {
      for (let i = 0; i < otherUsed; i++) {
        words[i] = (words[i] ^ other.unsafeWordAt(i)) >>> 0;
      }
    }

    this._size = -1;
    this._trimTailFrom(maxUsed);
    return this;
  }

  copyFrom(other: IReadonlyBitSet): this {
    if (other === this) {
      return this;
    }

    const otherUsed = other.usedWordCount;
    if (otherUsed === 0) {
      return this.clearChain();
    }

    if (otherUsed > this._words.length) {
      this._words = new Uint32Array(otherUsed);
    } else if (this._usedWords > otherUsed) {
      this._words.fill(0, otherUsed, this._usedWords);
    }

    const words = this._words;
    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < otherUsed; i++) {
        words[i] = otherWords[i];
      }
      this._size = other._size;
    } else {
      for (let i = 0; i < otherUsed; i++) {
        words[i] = other.unsafeWordAt(i) >>> 0;
      }
      this._size = -1;
    }

    this._usedWords = otherUsed;
    return this;
  }

  extend(source: Iterable<number>): this {
    if (BitSet.isBitSet(source)) {
      return this.unionInPlace(source);
    }

    if (Array.isArray(source)) {
      const len = source.length;
      if (len === 0) {
        return this;
      }

      let maxBit = 0;
      for (let i = 0; i < len; i++) {
        const idx = source[i];
        if ((idx >>> 0) !== idx || idx > MAX_BIT) {
          BitSet._throwInvalidBitIndex(idx);
        }
        if (idx > maxBit) {
          maxBit = idx;
        }
      }

      const requiredWords = (maxBit >>> 5) + 1;
      if (requiredWords > this._words.length) {
        this._ensureWordCapacity(requiredWords);
      }

      for (let i = 0; i < len; i++) {
        this.unsafeAdd(source[i]);
      }
      return this;
    }

    const prevUsedWords = this._usedWords;
    const prevSize = this._size;
    const undoWords: number[] = [];
    const undoValues: number[] = [];

    try {
      for (const idx of source) {
        if ((idx >>> 0) !== idx || idx > MAX_BIT) {
          BitSet._throwInvalidBitIndex(idx);
        }

        const wordIdx = idx >>> 5;
        const mask = 1 << (idx & 31);
        if (wordIdx >= this._words.length) {
          this._ensureWordCapacity(wordIdx + 1);
        }

        const words = this._words;
        const prev = words[wordIdx];
        if ((prev & mask) === 0) {
          undoWords.push(wordIdx);
          undoValues.push(prev);
          words[wordIdx] = (prev | mask) >>> 0;
          if (wordIdx >= this._usedWords) {
            this._usedWords = wordIdx + 1;
          }
          if (this._size !== -1) {
            this._size++;
          }
        }
      }
    } catch (err) {
      const words = this._words;
      for (let k = undoWords.length - 1; k >= 0; k--) {
        words[undoWords[k]] = undoValues[k];
      }
      if (this._usedWords > prevUsedWords) {
        words.fill(0, prevUsedWords, this._usedWords);
      }
      this._usedWords = prevUsedWords;
      this._size = prevSize;
      throw err;
    }

    return this;
  }

  // --- Memory management ---

  ensureCapacity(bitCount: number): this {
    if ((bitCount >>> 0) !== bitCount || bitCount > MAX_BOUND) {
      BitSet._throwInvalidBound('bitCount', bitCount, MAX_BOUND);
    }
    if (bitCount > 0) {
      const wordsNeeded = ((bitCount - 1) >>> 5) + 1;
      if (wordsNeeded > this._words.length) {
        this._ensureWordCapacity(wordsNeeded);
      }
    }
    return this;
  }

  shrinkToFit(): this {
    const used = this._usedWords;
    if (used === this._words.length) {
      return this;
    }
    this._words = used === 0 ? EMPTY_WORDS : this._words.slice(0, used);
    return this;
  }

  // --- Terminal mathematical predicates and cardinality metrics ---

  equals(other: IReadonlyBitSet): boolean {
    if (other === this) {
      return true;
    }

    const used = this._usedWords;
    const otherUsed = other.usedWordCount;
    if (used !== otherUsed) {
      return false;
    }

    const words = this._words;
    if (BitSet._isConcrete(other)) {
      if (this._size !== -1 && other._size !== -1 && this._size !== other._size) {
        return false;
      }
      const otherWords = other._words;
      for (let i = 0; i < used; i++) {
        if (words[i] !== otherWords[i]) {
          return false;
        }
      }
      return true;
    }

    for (let i = 0; i < used; i++) {
      if (words[i] !== (other.unsafeWordAt(i) >>> 0)) {
        return false;
      }
    }
    return true;
  }

  intersects(other: IReadonlyBitSet): boolean {
    if (other === this) {
      return this._usedWords !== 0;
    }

    const used = this._usedWords;
    const otherUsed = other.usedWordCount;
    if (used === 0 || otherUsed === 0) {
      return false;
    }

    const common = used < otherUsed ? used : otherUsed;
    const words = this._words;

    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < common; i++) {
        if ((words[i] & otherWords[i]) !== 0) {
          return true;
        }
      }
      return false;
    }

    for (let i = 0; i < common; i++) {
      if ((words[i] & other.unsafeWordAt(i)) !== 0) {
        return true;
      }
    }
    return false;
  }

  isDisjointFrom(other: IReadonlyBitSet): boolean {
    return !this.intersects(other);
  }

  isSubsetOf(other: IReadonlyBitSet): boolean {
    if (other === this) {
      return true;
    }

    const used = this._usedWords;
    if (used === 0) {
      return true;
    }

    const otherUsed = other.usedWordCount;
    if (used > otherUsed) {
      return false;
    }

    const words = this._words;
    if (BitSet._isConcrete(other)) {
      if (this._size !== -1 && other._size !== -1 && this._size > other._size) {
        return false;
      }
      const otherWords = other._words;
      for (let i = 0; i < used; i++) {
        if ((words[i] & ~otherWords[i]) !== 0) {
          return false;
        }
      }
      return true;
    }

    for (let i = 0; i < used; i++) {
      if ((words[i] & ~other.unsafeWordAt(i)) !== 0) {
        return false;
      }
    }
    return true;
  }

  isSupersetOf(other: IReadonlyBitSet): boolean {
    return other.isSubsetOf(this);
  }

  intersectCount(other: IReadonlyBitSet): number {
    if (other === this) {
      return this.size;
    }

    const used = this._usedWords;
    const otherUsed = other.usedWordCount;
    if (used === 0 || otherUsed === 0) {
      return 0;
    }

    const common = used < otherUsed ? used : otherUsed;
    const words = this._words;
    let total = 0;

    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < common; i++) {
        const w = words[i] & otherWords[i];
        if (w !== 0) {
          total += BitSet._popCount32(w);
        }
      }
      return total;
    }

    for (let i = 0; i < common; i++) {
      const w = words[i] & other.unsafeWordAt(i);
      if (w !== 0) {
        total += BitSet._popCount32(w);
      }
    }
    return total;
  }

  unionCount(other: IReadonlyBitSet): number {
    if (other === this) {
      return this.size;
    }

    const used = this._usedWords;
    const otherUsed = other.usedWordCount;
    if (used === 0) {
      return other.size;
    }
    if (otherUsed === 0) {
      return this.size;
    }

    const common = used < otherUsed ? used : otherUsed;
    const words = this._words;
    let total = 0;

    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < common; i++) {
        total += BitSet._popCount32(words[i] | otherWords[i]);
      }
      for (let i = common; i < used; i++) {
        total += BitSet._popCount32(words[i]);
      }
      for (let i = common; i < otherUsed; i++) {
        total += BitSet._popCount32(otherWords[i]);
      }
      return total;
    }

    for (let i = 0; i < common; i++) {
      total += BitSet._popCount32(words[i] | other.unsafeWordAt(i));
    }
    for (let i = common; i < used; i++) {
      total += BitSet._popCount32(words[i]);
    }
    for (let i = common; i < otherUsed; i++) {
      total += BitSet._popCount32(other.unsafeWordAt(i));
    }
    return total;
  }

  differenceCount(other: IReadonlyBitSet): number {
    if (other === this) {
      return 0;
    }

    const used = this._usedWords;
    if (used === 0) {
      return 0;
    }

    const otherUsed = other.usedWordCount;
    if (otherUsed === 0) {
      return this.size;
    }

    const common = used < otherUsed ? used : otherUsed;
    const words = this._words;
    let total = 0;

    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < common; i++) {
        const w = words[i] & ~otherWords[i];
        if (w !== 0) {
          total += BitSet._popCount32(w);
        }
      }
    } else {
      for (let i = 0; i < common; i++) {
        const w = words[i] & ~other.unsafeWordAt(i);
        if (w !== 0) {
          total += BitSet._popCount32(w);
        }
      }
    }

    for (let i = common; i < used; i++) {
      const w = words[i];
      if (w !== 0) {
        total += BitSet._popCount32(w);
      }
    }
    return total;
  }

  symmetricDifferenceCount(other: IReadonlyBitSet): number {
    if (other === this) {
      return 0;
    }

    const used = this._usedWords;
    const otherUsed = other.usedWordCount;
    if (used === 0) {
      return other.size;
    }
    if (otherUsed === 0) {
      return this.size;
    }

    const common = used < otherUsed ? used : otherUsed;
    const words = this._words;
    let total = 0;

    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < common; i++) {
        const w = words[i] ^ otherWords[i];
        if (w !== 0) {
          total += BitSet._popCount32(w);
        }
      }
      for (let i = common; i < used; i++) {
        total += BitSet._popCount32(words[i]);
      }
      for (let i = common; i < otherUsed; i++) {
        total += BitSet._popCount32(otherWords[i]);
      }
      return total;
    }

    for (let i = 0; i < common; i++) {
      const w = words[i] ^ other.unsafeWordAt(i);
      if (w !== 0) {
        total += BitSet._popCount32(w);
      }
    }
    for (let i = common; i < used; i++) {
      total += BitSet._popCount32(words[i]);
    }
    for (let i = common; i < otherUsed; i++) {
      total += BitSet._popCount32(other.unsafeWordAt(i));
    }
    return total;
  }

  // --- Immutable set-algebra operations ---

  clone(): BitSet {
    const used = this._usedWords;
    if (used === 0) {
      return new BitSet();
    }
    const copy = new BitSet(used * 32);
    const src = this._words;
    const dst = copy._words;
    for (let i = 0; i < used; i++) {
      dst[i] = src[i];
    }
    copy._usedWords = used;
    copy._size = this._size;
    return copy;
  }

  union(other: IReadonlyBitSet): BitSet {
    const maxWords = this._usedWords > other.usedWordCount
      ? this._usedWords
      : other.usedWordCount;
    const result = new BitSet(maxWords * 32);
    return result.copyFrom(this).unionInPlace(other);
  }

  intersection(other: IReadonlyBitSet): BitSet {
    const minWords = this._usedWords < other.usedWordCount
      ? this._usedWords
      : other.usedWordCount;
    if (minWords === 0) {
      return new BitSet();
    }
    const result = new BitSet(minWords * 32);
    const dst = result._words;
    const words = this._words;

    if (BitSet._isConcrete(other)) {
      const otherWords = other._words;
      for (let i = 0; i < minWords; i++) {
        dst[i] = (words[i] & otherWords[i]) >>> 0;
      }
    } else {
      for (let i = 0; i < minWords; i++) {
        dst[i] = (words[i] & other.unsafeWordAt(i)) >>> 0;
      }
    }

    result._size = -1;
    result._trimTailFrom(minWords);
    return result;
  }

  difference(other: IReadonlyBitSet): BitSet {
    return this.clone().differenceInPlace(other);
  }

  symmetricDifference(other: IReadonlyBitSet): BitSet {
    const maxWords = this._usedWords > other.usedWordCount
      ? this._usedWords
      : other.usedWordCount;
    const result = new BitSet(maxWords * 32);
    return result.copyFrom(this).symmetricDifferenceInPlace(other);
  }

  // --- Materialization ---

  toArray(): number[] {
    const count = this.size;
    if (count === 0) {
      return [];
    }

    const result = new Array<number>(count);
    const words = this._words;
    const used = this._usedWords;
    let outIdx = 0;

    for (let wIdx = 0; wIdx < used; wIdx++) {
      let word = words[wIdx];
      if (word === 0) {
        continue;
      }
      const base = wIdx << 5;
      while (word !== 0) {
        const lsb = word & -word;
        result[outIdx++] = base + (31 - Math.clz32(lsb));
        word ^= lsb;
      }
    }

    return result;
  }

  toUint32Array(): Uint32Array {
    return this._words.slice(0, this._usedWords);
  }

  // --- Iterators ---

  iterator(): IBidirectionalIterator<number> {
    return new BitSetIterator(this);
  }

  reverseIterator(): IBidirectionalIterator<number> {
    return new BitSetReverseIterator(this);
  }

  rangeIterator(from: number, to: number): IBidirectionalIterator<number> {
    this._validateRange(from, to);
    return new BitSetRangeIterator(this, from, to);
  }

  reverseRangeIterator(from: number, to: number): IBidirectionalIterator<number> {
    this._validateRange(from, to);
    return new BitSetReverseRangeIterator(this, from, to);
  }

  bitsIterator(bitLength?: number): IRandomAccessIterator<boolean> {
    if (bitLength !== undefined) {
      if ((bitLength >>> 0) !== bitLength || bitLength > MAX_BOUND) {
        BitSet._throwInvalidBound('bitLength', bitLength, MAX_BOUND);
      }
    }
    return new BitSetBitsIterator(this, bitLength);
  }

  reverseBitsIterator(bitLength?: number): IRandomAccessIterator<boolean> {
    if (bitLength !== undefined) {
      if ((bitLength >>> 0) !== bitLength || bitLength > MAX_BOUND) {
        BitSet._throwInvalidBound('bitLength', bitLength, MAX_BOUND);
      }
    }
    return new BitSetReverseBitsIterator(this, bitLength);
  }

  [Symbol.iterator](): Iterator<number> {
    return new BitSetIterator(this);
  }

  // --- Private helpers ---

  private _validateRange(from: number, to: number): void {
    if ((from >>> 0) !== from || from > MAX_BOUND) {
      BitSet._throwInvalidBound('from', from, MAX_BOUND);
    }
    if ((to >>> 0) !== to || to > MAX_BOUND) {
      BitSet._throwInvalidBound('to', to, MAX_BOUND);
    }
    if (from > to) {
      BitSet._throwInvalidRange(from, to);
    }
  }

  private _ensureWordCapacity(minWords: number): void {
    const currentLen = this._words.length;
    let nextLen = currentLen === 0 ? MIN_CAPACITY_WORDS : currentLen * 2;
    if (nextLen < minWords) {
      nextLen = minWords <= MIN_CAPACITY_WORDS
        ? MIN_CAPACITY_WORDS
        : 1 << (32 - Math.clz32(minWords - 1));
    }
    if (nextLen > MAX_WORD_COUNT) {
      nextLen = MAX_WORD_COUNT;
    }

    const nextWords = new Uint32Array(nextLen);
    if (this._usedWords > 0) {
      nextWords.set(this._words);
    }
    this._words = nextWords;
  }

  private _trimTailFrom(startLimit: number): void {
    const words = this._words;
    let u = startLimit;
    while (u > 0 && words[u - 1] === 0) {
      u--;
    }
    this._usedWords = u;
    if (u === 0) {
      this._size = 0;
    }
  }

  private static _popCount32(v: number): number {
    v = v - ((v >>> 1) & 0x55555555);
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
  }

  private static _isConcrete(value: IReadonlyBitSet): value is BitSet {
    return (value as { readonly [BIT_SET_BRAND]?: unknown })[BIT_SET_BRAND] === true;
  }

  private static _throwInvalidBitIndex(index: number): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly index: number; readonly max: number }>(
      `BitSet index out of bounds: expected integer in [0, ${MAX_BIT}], got ${index}`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { index, max: MAX_BIT },
      }
    );
  }

  private static _throwInvalidBound(name: string, value: number, max: number): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly name: string; readonly value: number; readonly max: number }>(
      `BitSet ${name} out of bounds: expected integer in [0, ${max}], got ${value}`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { name, value, max },
      }
    );
  }

  private static _throwInvalidRange(from: number, to: number): never {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly from: number; readonly to: number }>(
      `BitSet range [${from}, ${to}) is invalid: expected from <= to`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { from, to },
      }
    );
  }

  private static _throwInvalidWordIndex(wordIndex: number): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly wordIndex: number; readonly max: number }>(
      `BitSet wordIndex out of bounds: expected integer in [0, ${MAX_WORD_INDEX}], got ${wordIndex}`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { wordIndex, max: MAX_WORD_INDEX },
      }
    );
  }

  private static _throwInvalidWordCount(wordCount: number): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly wordCount: number; readonly max: number }>(
      `BitSet word count out of bounds: expected <= ${MAX_WORD_COUNT}, got ${wordCount}`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { wordCount, max: MAX_WORD_COUNT },
      }
    );
  }
}

/*#__PURE__*/ Object.defineProperty(BitSet.prototype, BIT_SET_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});
