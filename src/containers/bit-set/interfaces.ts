import type {
  IBidirectionalIterator,
  IExtendable,
  IRandomAccessIterator
} from '../../core';

/**
 * Read-only view of a dense dynamic bit set over non-negative 30-bit SMI indices `[0, 0x3fffffff]`.
 * Stores 32 flags per `Uint32Array` word with word-level parallelism for bulk set operations.
 */
export interface IReadonlyBitSet extends Iterable<number> {
  /**
   * Number of set (`1`) bits.
   * Maintained in O(1) for single-bit mutations and computed lazily via SWAR popcount after bulk updates.
   */
  readonly size: number;

  /**
   * Returns `true` if no bits are set (`usedWordCount === 0`) in O(1) time.
   */
  readonly isEmpty: boolean;

  /**
   * Currently allocated buffer capacity in bits (`words.length * 32`).
   */
  readonly capacity: number;

  /**
   * Number of active 32-bit words up to the highest non-zero word inclusive.
   * All words at indices `>= usedWordCount` are guaranteed to be `0`.
   */
  readonly usedWordCount: number;

  /**
   * Returns `true` if bit `index` is set.
   * Throws `RangeError` if `index` is negative, non-integer, or exceeds `MAX_BIT`.
   */
  has(index: number): boolean;

  /**
   * Unchecked bit lookup without index validation or range errors.
   * Returns `false` if `index` exceeds the currently allocated capacity.
   */
  unsafeHas(index: number): boolean;

  /**
   * Safely reads the unsigned 32-bit word at `wordIndex`.
   * Returns `0` when `wordIndex >= usedWordCount`.
   * Throws `RangeError` if `wordIndex` is negative, non-integer, or exceeds `MAX_WORD_INDEX`.
   */
  wordAt(wordIndex: number): number;

  /**
   * Unchecked read of the unsigned 32-bit word at `wordIndex` within `[0, usedWordCount)`.
   */
  unsafeWordAt(wordIndex: number): number;

  /**
   * Returns the index of the lowest set bit, or `-1` if the set is empty.
   */
  firstSetBit(): number;

  /**
   * Returns the index of the highest set bit, or `-1` if the set is empty.
   */
  lastSetBit(): number;

  /**
   * Returns the index of the first set bit `>= fromIndex` (and `< endExclusive` if specified),
   * or `-1` if none exists.
   * Throws `RangeError` if bounds are invalid (`fromIndex` outside `[0, MAX_BIT]` or `endExclusive` outside `[0, MAX_BIT + 1]`).
   */
  nextSetBit(fromIndex: number, endExclusive?: number): number;

  /**
   * Returns the index of the first set bit `<= fromIndex` (and `>= startInclusive` if specified),
   * or `-1` if none exists.
   * Throws `RangeError` if bounds are invalid (`[0, MAX_BIT]`).
   */
  prevSetBit(fromIndex: number, startInclusive?: number): number;

  /**
   * Returns the index of the first clear (`0`) bit `>= fromIndex` within `[0, MAX_BIT]`, or `-1` if none exists.
   * Throws `RangeError` if `fromIndex` is invalid.
   */
  nextClearBit(fromIndex: number): number;

  /**
   * Returns the index of the first clear (`0`) bit `<= fromIndex` within `[0, fromIndex]`, or `-1` if none exists.
   * Throws `RangeError` if `fromIndex` is invalid.
   */
  prevClearBit(fromIndex: number): number;

  /**
   * Counts set bits inside the half-open interval `[from, to)` without allocations.
   * Throws `RangeError` if `from < 0`, `to > MAX_BIT + 1`, `from > to`, or non-integer bounds are given.
   */
  countRange(from: number, to: number): number;

  // --- Terminal mathematical predicates and cardinality metrics ---

  /**
   * Returns `true` if `this` and `other` contain the exact same set of bits.
   */
  equals(other: IReadonlyBitSet): boolean;

  /**
   * Returns `true` if `this` and `other` share at least one set bit (early exit).
   */
  intersects(other: IReadonlyBitSet): boolean;

  /**
   * Returns `true` if `this` and `other` share no set bits (`!intersects(other)`).
   */
  isDisjointFrom(other: IReadonlyBitSet): boolean;

  /**
   * Returns `true` if every set bit in `this` is also set in `other`.
   */
  isSubsetOf(other: IReadonlyBitSet): boolean;

  /**
   * Returns `true` if `this` contains every set bit present in `other`.
   */
  isSupersetOf(other: IReadonlyBitSet): boolean;

  /**
   * Returns the cardinality of `this ∩ other` without allocating a new `BitSet`.
   */
  intersectCount(other: IReadonlyBitSet): number;

  /**
   * Returns the cardinality of `this ∪ other` without allocating a new `BitSet`.
   */
  unionCount(other: IReadonlyBitSet): number;

  /**
   * Returns the cardinality of `this \ other` without allocating a new `BitSet`.
   */
  differenceCount(other: IReadonlyBitSet): number;

  /**
   * Returns the cardinality of `this △ other` without allocating a new `BitSet`.
   */
  symmetricDifferenceCount(other: IReadonlyBitSet): number;

  // --- Immutable set-algebra operations ---

  /**
   * Creates an independent copy of this bit set.
   */
  clone(): IBitSet;

  /**
   * Returns a new bit set representing the union `this ∪ other`.
   */
  union(other: IReadonlyBitSet): IBitSet;

  /**
   * Returns a new bit set representing the intersection `this ∩ other`.
   */
  intersection(other: IReadonlyBitSet): IBitSet;

  /**
   * Returns a new bit set representing the difference `this \ other`.
   */
  difference(other: IReadonlyBitSet): IBitSet;

  /**
   * Returns a new bit set representing the symmetric difference `this △ other`.
   */
  symmetricDifference(other: IReadonlyBitSet): IBitSet;

  // --- Materialization ---

  /**
   * Returns a sorted array containing indices of all set bits.
   */
  toArray(): number[];

  /**
   * Returns a sliced `Uint32Array` copy of the active words `[0, usedWordCount)`.
   */
  toUint32Array(): Uint32Array;

  // --- Zero-allocation reusable iterators ---

  /**
   * Returns a zero-allocation forward bidirectional iterator over set bit indices (ascending).
   */
  iterator(): IBidirectionalIterator<number>;

  /**
   * Returns a zero-allocation reverse bidirectional iterator over set bit indices (descending).
   */
  reverseIterator(): IBidirectionalIterator<number>;

  /**
   * Returns a zero-allocation forward bidirectional iterator over set bit indices in `[from, to)`.
   */
  rangeIterator(from: number, to: number): IBidirectionalIterator<number>;

  /**
   * Returns a zero-allocation reverse bidirectional iterator over set bit indices in `[from, to)`.
   */
  reverseRangeIterator(from: number, to: number): IBidirectionalIterator<number>;

  /**
   * Returns a zero-allocation forward random-access iterator (`direction = 1`) yielding boolean flags
   * for bit positions `[0, bitLength)`. Defaults `bitLength` to `usedWordCount * 32`.
   */
  bitsIterator(bitLength?: number): IRandomAccessIterator<boolean>;

  /**
   * Returns a zero-allocation reverse random-access iterator (`direction = -1`) yielding boolean flags
   * from `bitLength - 1` down to `0`. Defaults `bitLength` to `usedWordCount * 32`.
   */
  reverseBitsIterator(bitLength?: number): IRandomAccessIterator<boolean>;
}

/**
 * Mutable dense dynamic bit set contract.
 */
export interface IBitSet extends IReadonlyBitSet, IExtendable<number> {
  // --- Reactive single-bit & clear mutations (return boolean) ---

  /**
   * Sets bit `index` to `1`.
   * Returns `true` if the bit transitioned from `0` to `1`.
   */
  add(index: number): boolean;

  /**
   * Clears bit `index` to `0`.
   * Returns `true` if the bit transitioned from `1` to `0`.
   */
  delete(index: number): boolean;

  /**
   * Sets bit `index` to `value`.
   * Returns `true` if the bit state changed.
   */
  set(index: number, value: boolean): boolean;

  /**
   * Flips bit `index`.
   * Returns the **new bit state** (`true` if now `1`, `false` if now `0`).
   */
  toggle(index: number): boolean;

  /**
   * Clears all set bits while retaining the allocated backing buffer for zero-allocation reuse.
   * Returns `true` if the set was non-empty before clearing.
   */
  clear(): boolean;

  // --- Chainable wrappers over reactive mutations ---

  /**
   * Chainable wrapper for `add(index)`.
   */
  addChain(index: number): this;

  /**
   * Chainable wrapper for `delete(index)`.
   */
  deleteChain(index: number): this;

  /**
   * Chainable wrapper for `set(index, value)`.
   */
  setChain(index: number, value: boolean): this;

  /**
   * Chainable wrapper for `toggle(index)`.
   */
  toggleChain(index: number): this;

  /**
   * Chainable wrapper for `clear()`.
   */
  clearChain(): this;

  // --- Unchecked hot-path mutations ---

  /**
   * Unchecked `1` bit write without bounds validation or buffer growth.
   * Caller must ensure `0 <= index < capacity`.
   */
  unsafeAdd(index: number): void;

  /**
   * Unchecked `0` bit write without bounds validation.
   * Caller must ensure `0 <= index < capacity` (or no-op if out of active words).
   */
  unsafeDelete(index: number): void;

  /**
   * Unchecked bit write to `value` without bounds validation or buffer growth.
   * Caller must ensure `0 <= index < capacity`.
   */
  unsafeSet(index: number, value: boolean): void;

  // --- Chainable range and bulk set-algebra mutations ---

  /**
   * Sets all bits in the half-open interval `[from, to)` to `1`.
   */
  setRange(from: number, to: number): this;

  /**
   * Clears all bits in the half-open interval `[from, to)` to `0`.
   */
  clearRange(from: number, to: number): this;

  /**
   * Flips all bits in the half-open interval `[from, to)`.
   */
  flipRange(from: number, to: number): this;

  /**
   * Mutating union: `this |= other`.
   */
  unionInPlace(other: IReadonlyBitSet): this;

  /**
   * Mutating intersection: `this &= other`.
   */
  intersectInPlace(other: IReadonlyBitSet): this;

  /**
   * Mutating difference: `this &= ~other`.
   */
  differenceInPlace(other: IReadonlyBitSet): this;

  /**
   * Mutating symmetric difference: `this ^= other`.
   */
  symmetricDifferenceInPlace(other: IReadonlyBitSet): this;

  /**
   * Overwrites `this` with an exact copy of `other`, reusing existing capacity whenever sufficient.
   */
  copyFrom(other: IReadonlyBitSet): this;

  /**
   * Atomically adds all bit indices yielded by `source`.
   * If any yielded index is invalid, rolls back partial changes before throwing `RangeError`.
   */
  extend(source: Iterable<number>): this;

  // --- Chainable memory management ---

  /**
   * Ensures the backing buffer can store at least `bitCount` bits without reallocation.
   */
  ensureCapacity(bitCount: number): this;

  /**
   * Shrinks the backing `Uint32Array` to match `usedWordCount` words.
   */
  shrinkToFit(): this;
}