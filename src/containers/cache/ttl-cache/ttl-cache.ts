// src/containers/cache/ttl-cache/ttl-cache.ts

import type { IForwardIterator } from '../../../core';
import { StdError } from '../../../errors';
import type { ITTLCache, ITTLCacheOptions } from './interfaces';
import {
  TTLCacheEntryIterator,
  TTLCacheKeyIterator,
  TTLCacheValueIterator,
  type ITTLCacheView
} from './iterators';

const MAX_CAPACITY = 0x3fffffff;
const INITIAL_GROW_CAPACITY = 16;
const PRUNE_BUDGET_ON_SET = 8;
const EMPTY_BUFFER: readonly unknown[] = [];
const EMPTY_F64 = new Float64Array(0);
const DEFAULT_NOW: () => number = Date.now;
const TTL_CACHE_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.TTLCache');

/**
 * Zero-timer, array-backed 4-ary min-heap TTL cache (`O(1)` lookup/peek, `O(log4 N)` expiry maintenance).
 *
 * Uses Structure-of-Arrays (`_keys`, `_values`, `Float64Array` `_expiresAt` and `_ttls`) plus a single
 * native V8 `Map<K, number>` index for unboxed 64-bit timestamp comparisons, zero object-node
 * allocations, incremental head pruning on `set()`, and exact head pruning on `prune()`/`size`.
 *
 * @template K Type of cache keys under `SameValueZero` equality.
 * @template V Type of cached values.
 */
export class TTLCache<K, V> implements ITTLCache<K, V>, ITTLCacheView<K, V> {
  private readonly _indexMap: Map<K, number>;
  /** @internal */
  _keys: (K | undefined)[];
  /** @internal */
  _values: (V | undefined)[];
  /** @internal */
  _expiresAt: Float64Array;
  private _ttls: Float64Array;
  /** @internal */
  _size: number;
  private _bufferCapacity: number;
  private _maxSize: number;
  private _defaultTtl: number;
  private _updateAgeOnGet: boolean;
  /** @internal */
  _now: () => number;

  constructor(
    options?: ITTLCacheOptions,
    entries?: Iterable<readonly [K, V]>
  ) {
    const defaultTtl = options?.ttl === undefined ? Infinity : options.ttl;
    TTLCache._assertValidDefaultTtl(defaultTtl);

    const maxSize = options?.maxSize === undefined ? MAX_CAPACITY : options.maxSize;
    TTLCache._assertValidMaxSize(maxSize);

    const updateAgeOnGet =
      options?.updateAgeOnGet === undefined ? false : options.updateAgeOnGet;
    if (typeof updateAgeOnGet !== 'boolean') {
      TTLCache._throwInvalidUpdateAgeOnGet(updateAgeOnGet);
    }

    const now = options?.now === undefined ? DEFAULT_NOW : options.now;
    if (typeof now !== 'function') {
      TTLCache._throwInvalidClock(now);
    }

    const initialCapacity =
      options?.initialCapacity === undefined ? 0 : options.initialCapacity;
    TTLCache._assertValidInitialCapacity(initialCapacity, maxSize);

    this._indexMap = new Map<K, number>();

    if (initialCapacity === 0) {
      this._keys = EMPTY_BUFFER as (K | undefined)[];
      this._values = EMPTY_BUFFER as (V | undefined)[];
      this._expiresAt = EMPTY_F64;
      this._ttls = EMPTY_F64;
      this._bufferCapacity = 0;
    } else {
      this._keys = new Array<K | undefined>(initialCapacity);
      this._values = new Array<V | undefined>(initialCapacity);
      this._expiresAt = new Float64Array(initialCapacity);
      this._ttls = new Float64Array(initialCapacity);
      this._bufferCapacity = initialCapacity;
    }

    this._size = 0;
    this._maxSize = maxSize;
    this._defaultTtl = defaultTtl;
    this._updateAgeOnGet = updateAgeOnGet;
    this._now = now;

    if (entries !== undefined) {
      this.extend(entries);
    }
  }

  /**
   * Cross-realm type guard verifying whether `value` is a `TTLCache` instance
   * without `instanceof` or `in` for clean tree-shaking.
   */
  static isTTLCache(value: unknown): value is TTLCache<unknown, unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [TTL_CACHE_BRAND]?: unknown })[TTL_CACHE_BRAND] === true
    );
  }

  /**
   * Materializes a `TTLCache` populated sequentially from `source`.
   * When `source` is already a `TTLCache` and `options` is omitted, returns an independent `clone()`.
   */
  static from<K, V>(
    source: Iterable<readonly [K, V]>,
    options?: ITTLCacheOptions
  ): TTLCache<K, V> {
    if (options === undefined && TTLCache.isTTLCache(source)) {
      return (source as TTLCache<K, V>).clone();
    }
    return new TTLCache<K, V>(options, source);
  }

  get size(): number {
    if (this._size > 0) {
      const now = this._now();
      if (this._expiresAt[0] <= now) {
        this._pruneAt(now);
      }
    }
    return this._size;
  }

  get isEmpty(): boolean {
    return this.size === 0;
  }

  get maxSize(): number {
    return this._maxSize;
  }

  get defaultTtl(): number {
    return this._defaultTtl;
  }

  get updateAgeOnGet(): boolean {
    return this._updateAgeOnGet;
  }

  get isFull(): boolean {
    return this.size >= this._maxSize;
  }

  get [Symbol.toStringTag](): string {
    return 'TTLCache';
  }

  get(key: K): V | undefined {
    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      return undefined;
    }

    const now = this._now();
    const oldExp = this._expiresAt[idx];
    if (now >= oldExp) {
      this._removeAt(idx);
      return undefined;
    }

    const value = this._values[idx] as V;
    if (this._updateAgeOnGet) {
      const entryTtl = this._ttls[idx];
      if (entryTtl !== Infinity) {
        const newExp = now + entryTtl;
        this._reposition(idx, key, value, newExp, entryTtl, oldExp);
      }
    }

    return value;
  }

  peek(key: K): V | undefined {
    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      return undefined;
    }
    return this._now() < this._expiresAt[idx]
      ? (this._values[idx] as V)
      : undefined;
  }

  has(key: K): boolean {
    const idx = this._indexMap.get(key);
    return idx !== undefined && this._now() < this._expiresAt[idx];
  }

  expiresAt(key: K): number | undefined {
    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      return undefined;
    }
    const exp = this._expiresAt[idx];
    return this._now() < exp ? exp : undefined;
  }

  remainingTtl(key: K): number | undefined {
    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      return undefined;
    }
    const exp = this._expiresAt[idx];
    if (exp === Infinity) {
      return Infinity;
    }
    const rem = exp - this._now();
    return rem > 0 ? rem : undefined;
  }

  peekEarliest(): [K, V] | undefined {
    if (this._size > 0) {
      const now = this._now();
      if (this._expiresAt[0] <= now) {
        this._pruneAt(now);
      }
    }
    return this._size === 0
      ? undefined
      : [this._keys[0] as K, this._values[0] as V];
  }

  earliestKey(): K | undefined {
    if (this._size > 0) {
      const now = this._now();
      if (this._expiresAt[0] <= now) {
        this._pruneAt(now);
      }
    }
    return this._size === 0 ? undefined : (this._keys[0] as K);
  }

  peekEarliestExpiresAt(): number | undefined {
    return this._size === 0 ? undefined : this._expiresAt[0];
  }

  popExpiredKey(): K | undefined {
    if (this._size === 0 || this._expiresAt[0] > this._now()) {
      return undefined;
    }
    const key = this._keys[0] as K;
    this._popRoot();
    return key;
  }

  popEarliestKey(): K | undefined {
    if (this._size === 0) {
      return undefined;
    }
    const key = this._keys[0] as K;
    this._popRoot();
    return key;
  }

  set(key: K, value: V, ttl?: number): this {
    let effectiveTtl: number;
    if (ttl === undefined) {
      effectiveTtl = this._defaultTtl;
    } else {
      TTLCache._assertValidEntryTtl(ttl);
      effectiveTtl = ttl;
    }

    const now = this._now();
    const existingIdx = this._indexMap.get(key);

    if (effectiveTtl <= 0) {
      if (existingIdx !== undefined) {
        this._removeAt(existingIdx);
      }
      return this;
    }

    const newExp = effectiveTtl === Infinity ? Infinity : now + effectiveTtl;

    if (existingIdx !== undefined) {
      this._reposition(
        existingIdx,
        key,
        value,
        newExp,
        effectiveTtl,
        this._expiresAt[existingIdx]
      );
      if (this._size > 0 && this._expiresAt[0] <= now) {
        this._pruneBoundedAt(now, PRUNE_BUDGET_ON_SET);
      }
      return this;
    }

    if (this._size > 0 && this._expiresAt[0] <= now) {
      this._pruneBoundedAt(now, PRUNE_BUDGET_ON_SET);
    }

    if (this._size >= this._maxSize) {
      this._popRoot();
    }

    const size = this._size;
    if (size === this._bufferCapacity) {
      this._grow(size + 1);
    }
    this._size = size + 1;

    if (size === 0) {
      this._keys[0] = key;
      this._values[0] = value;
      this._expiresAt[0] = newExp;
      this._ttls[0] = effectiveTtl;
      this._indexMap.set(key, 0);
      return this;
    }

    this._siftUp(size, key, value, newExp, effectiveTtl);
    return this;
  }

  touch(key: K, ttl?: number): boolean {
    if (ttl !== undefined) {
      TTLCache._assertValidEntryTtl(ttl);
    }

    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      return false;
    }

    const now = this._now();
    const oldExp = this._expiresAt[idx];
    if (now >= oldExp) {
      this._removeAt(idx);
      return false;
    }

    const effectiveTtl = ttl === undefined ? this._ttls[idx] : ttl;
    if (effectiveTtl <= 0) {
      this._removeAt(idx);
      return true;
    }

    const newExp = effectiveTtl === Infinity ? Infinity : now + effectiveTtl;
    this._reposition(
      idx,
      key,
      this._values[idx] as V,
      newExp,
      effectiveTtl,
      oldExp
    );
    return true;
  }

  delete(key: K): boolean {
    const idx = this._indexMap.get(key);
    if (idx === undefined) {
      return false;
    }

    const wasAlive = this._now() < this._expiresAt[idx];
    this._removeAt(idx);
    return wasAlive;
  }

  prune(): number {
    if (this._size === 0) {
      return 0;
    }
    const now = this._now();
    if (this._expiresAt[0] > now) {
      return 0;
    }
    return this._pruneAt(now);
  }

  clear(): this {
    const size = this._size;
    if (size > 0) {
      this._keys.fill(undefined, 0, size);
      this._values.fill(undefined, 0, size);
      this._indexMap.clear();
      this._size = 0;
    }
    return this;
  }

  trim(): this {
    if (this._size > 0) {
      const now = this._now();
      if (this._expiresAt[0] <= now) {
        this._pruneAt(now);
      }
    }

    const size = this._size;
    if (size === this._bufferCapacity) {
      return this;
    }

    if (size === 0) {
      this._resetEmptyBuffers();
      return this;
    }

    this._reallocate(size);
    return this;
  }

  extend(source: Iterable<readonly [K, V]>): this {
    for (const entry of source) {
      this.set(entry[0], entry[1]);
    }
    return this;
  }

  iterator(): IForwardIterator<[K, V]> {
    return new TTLCacheEntryIterator<K, V>(this);
  }

  keys(): IForwardIterator<K> {
    return new TTLCacheKeyIterator<K, V>(this);
  }

  values(): IForwardIterator<V> {
    return new TTLCacheValueIterator<K, V>(this);
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return new TTLCacheEntryIterator<K, V>(this);
  }

  clone(): TTLCache<K, V> {
    const copy = new TTLCache<K, V>({
      ttl: this._defaultTtl,
      maxSize: this._maxSize,
      updateAgeOnGet: this._updateAgeOnGet,
      now: this._now
    });
    return copy.copyFrom(this);
  }

  copyFrom(other: TTLCache<K, V>): this {
    if (other === this) {
      return this;
    }
    if (!TTLCache.isTTLCache(other)) {
      TTLCache._throwInvalidCopySource();
    }

    this.clear();

    const otherMaxSize = other._maxSize;
    this._defaultTtl = other._defaultTtl;
    this._maxSize = otherMaxSize;
    this._updateAgeOnGet = other._updateAgeOnGet;
    this._now = other._now;

    const otherSize = other._size;
    if (otherSize === 0) {
      if (this._bufferCapacity > otherMaxSize) {
        this._resetEmptyBuffers();
      }
      return this;
    }

    const now = other._now();
    const otherKeys = other._keys;
    const otherValues = other._values;
    const otherExp = other._expiresAt;
    const otherTtls = other._ttls;
    const indexMap = this._indexMap;

    // Fast path: root is alive => all entries in [0, otherSize) are alive and heap-ordered.
    if (otherExp[0] > now) {
      if (
        this._bufferCapacity < otherSize ||
        this._bufferCapacity > otherMaxSize
      ) {
        this._keys = new Array<K | undefined>(otherSize);
        this._values = new Array<V | undefined>(otherSize);
        this._expiresAt = new Float64Array(otherSize);
        this._ttls = new Float64Array(otherSize);
        this._bufferCapacity = otherSize;
      }

      const keys = this._keys;
      const values = this._values;
      const exp = this._expiresAt;
      const ttls = this._ttls;

      for (let i = 0; i < otherSize; i++) {
        const k = otherKeys[i] as K;
        keys[i] = k;
        values[i] = otherValues[i];
        exp[i] = otherExp[i];
        ttls[i] = otherTtls[i];
        indexMap.set(k, i);
      }

      this._size = otherSize;
      return this;
    }

    // Filtered path: collect only live entries without mutating `other`, then heapify in O(N).
    let liveCount = 0;
    for (let i = 0; i < otherSize; i++) {
      if (otherExp[i] > now) {
        liveCount++;
      }
    }

    if (liveCount === 0) {
      if (this._bufferCapacity > otherMaxSize) {
        this._resetEmptyBuffers();
      }
      return this;
    }

    if (
      this._bufferCapacity < liveCount ||
      this._bufferCapacity > otherMaxSize
    ) {
      this._keys = new Array<K | undefined>(liveCount);
      this._values = new Array<V | undefined>(liveCount);
      this._expiresAt = new Float64Array(liveCount);
      this._ttls = new Float64Array(liveCount);
      this._bufferCapacity = liveCount;
    }

    const keys = this._keys;
    const values = this._values;
    const exp = this._expiresAt;
    const ttls = this._ttls;

    let writeIdx = 0;
    for (let i = 0; i < otherSize; i++) {
      const e = otherExp[i];
      if (e > now) {
        const k = otherKeys[i] as K;
        keys[writeIdx] = k;
        values[writeIdx] = otherValues[i];
        exp[writeIdx] = e;
        ttls[writeIdx] = otherTtls[i];
        indexMap.set(k, writeIdx);
        writeIdx++;
      }
    }

    this._size = liveCount;
    if (liveCount > 1) {
      this._heapify();
    }
    return this;
  }

  toArray(): [K, V][] {
    if (this._size > 0) {
      const now = this._now();
      if (this._expiresAt[0] <= now) {
        this._pruneAt(now);
      }
    }

    const size = this._size;
    if (size === 0) {
      return [];
    }

    const keys = this._keys;
    const values = this._values;
    const result = new Array<[K, V]>(size);
    for (let i = 0; i < size; i++) {
      result[i] = [keys[i] as K, values[i] as V];
    }
    return result;
  }

  toMap(): Map<K, V> {
    if (this._size > 0) {
      const now = this._now();
      if (this._expiresAt[0] <= now) {
        this._pruneAt(now);
      }
    }

    const size = this._size;
    const result = new Map<K, V>();
    if (size === 0) {
      return result;
    }

    const keys = this._keys;
    const values = this._values;
    for (let i = 0; i < size; i++) {
      result.set(keys[i] as K, values[i] as V);
    }
    return result;
  }

  toString(): string {
    if (this._size > 0) {
      const now = this._now();
      if (this._expiresAt[0] <= now) {
        this._pruneAt(now);
      }
    }

    const size = this._size;
    const capLabel =
      this._maxSize < MAX_CAPACITY ? `${size}/${this._maxSize}` : `${size}`;

    if (size === 0) {
      return `TTLCache(${capLabel}) {}`;
    }

    const keys = this._keys;
    const values = this._values;
    let items = '';

    for (let i = 0; i < size; i++) {
      if (i > 0) {
        items += ', ';
      }
      const rawK = keys[i];
      const rawV = values[i];
      const k = typeof rawK === 'string' ? `'${rawK}'` : String(rawK);
      const v = typeof rawV === 'string' ? `'${rawV}'` : String(rawV);
      items += `${k} => ${v}`;
    }

    return `TTLCache(${capLabel}) { ${items} }`;
  }

  toJSON(): [K, V][] {
    return this.toArray();
  }

  valueOf(): [K, V][] {
    return this.toArray();
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return this.toString();
  }

  private _pruneAt(now: number): number {
    let removed = 0;
    while (this._size > 0 && this._expiresAt[0] <= now) {
      this._popRoot();
      removed++;
    }
    return removed;
  }

  private _pruneBoundedAt(now: number, budget: number): void {
    let remaining = budget;
    while (remaining > 0 && this._size > 0 && this._expiresAt[0] <= now) {
      this._popRoot();
      remaining--;
    }
  }

  private _reposition(
    idx: number,
    key: K,
    value: V,
    newExp: number,
    newTtl: number,
    oldExp: number
  ): void {
    this._values[idx] = value;
    this._ttls[idx] = newTtl;

    if (newExp === oldExp) {
      return;
    }

    if (newExp < oldExp) {
      if (idx === 0) {
        this._expiresAt[0] = newExp;
      } else {
        this._siftUp(idx, key, value, newExp, newTtl);
      }
      return;
    }

    this._siftDown(idx, key, value, newExp, newTtl, this._size);
  }

  private _removeAt(idx: number): void {
    const keys = this._keys;
    const values = this._values;
    const exp = this._expiresAt;
    const ttls = this._ttls;

    this._indexMap.delete(keys[idx] as K);
    const lastIdx = this._size - 1;
    this._size = lastIdx;

    if (idx === lastIdx) {
      keys[lastIdx] = undefined;
      values[lastIdx] = undefined;
      return;
    }

    const lastKey = keys[lastIdx] as K;
    const lastVal = values[lastIdx] as V;
    const lastExp = exp[lastIdx];
    const lastTtl = ttls[lastIdx];
    keys[lastIdx] = undefined;
    values[lastIdx] = undefined;

    if (idx > 0 && lastExp < exp[(idx - 1) >> 2]) {
      this._siftUp(idx, lastKey, lastVal, lastExp, lastTtl);
    } else {
      this._siftDown(idx, lastKey, lastVal, lastExp, lastTtl, lastIdx);
    }
  }

  private _popRoot(): void {
    const keys = this._keys;
    const values = this._values;
    this._indexMap.delete(keys[0] as K);

    const lastIdx = this._size - 1;
    this._size = lastIdx;

    if (lastIdx > 0) {
      const lastKey = keys[lastIdx] as K;
      const lastVal = values[lastIdx] as V;
      const lastExp = this._expiresAt[lastIdx];
      const lastTtl = this._ttls[lastIdx];
      keys[lastIdx] = undefined;
      values[lastIdx] = undefined;
      this._siftDownBounce(0, lastKey, lastVal, lastExp, lastTtl, lastIdx);
    } else {
      keys[0] = undefined;
      values[0] = undefined;
    }
  }

  private _siftUp(
    index: number,
    key: K,
    value: V,
    exp: number,
    ttl: number
  ): void {
    const keys = this._keys;
    const values = this._values;
    const expiresAt = this._expiresAt;
    const ttls = this._ttls;
    const indexMap = this._indexMap;
    let pos = index;

    while (pos > 0) {
      const parent = (pos - 1) >> 2;
      const parentExp = expiresAt[parent];
      if (exp >= parentExp) {
        break;
      }

      const parentKey = keys[parent] as K;
      keys[pos] = parentKey;
      values[pos] = values[parent];
      expiresAt[pos] = parentExp;
      ttls[pos] = ttls[parent];
      indexMap.set(parentKey, pos);
      pos = parent;
    }

    keys[pos] = key;
    values[pos] = value;
    expiresAt[pos] = exp;
    ttls[pos] = ttl;
    indexMap.set(key, pos);
  }

  private _siftDown(
    index: number,
    key: K,
    value: V,
    exp: number,
    ttl: number,
    size: number
  ): void {
    const keys = this._keys;
    const values = this._values;
    const expiresAt = this._expiresAt;
    const ttls = this._ttls;
    const indexMap = this._indexMap;
    let pos = index;
    const fullLimit = (size - 5) >> 2;

    while (pos <= fullLimit) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minExp = expiresAt[firstChild];

      const c1 = firstChild + 1;
      const e1 = expiresAt[c1];
      if (e1 < minExp) {
        minChild = c1;
        minExp = e1;
      }

      const c2 = firstChild + 2;
      const e2 = expiresAt[c2];
      if (e2 < minExp) {
        minChild = c2;
        minExp = e2;
      }

      const c3 = firstChild + 3;
      const e3 = expiresAt[c3];
      if (e3 < minExp) {
        minChild = c3;
        minExp = e3;
      }

      if (exp <= minExp) {
        keys[pos] = key;
        values[pos] = value;
        expiresAt[pos] = exp;
        ttls[pos] = ttl;
        indexMap.set(key, pos);
        return;
      }

      const minKey = keys[minChild] as K;
      keys[pos] = minKey;
      values[pos] = values[minChild];
      expiresAt[pos] = minExp;
      ttls[pos] = ttls[minChild];
      indexMap.set(minKey, pos);
      pos = minChild;
    }

    const lastParent = (size - 2) >> 2;
    if (pos <= lastParent) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minExp = expiresAt[firstChild];

      const c1 = firstChild + 1;
      if (c1 < size) {
        const e1 = expiresAt[c1];
        if (e1 < minExp) {
          minChild = c1;
          minExp = e1;
        }

        const c2 = firstChild + 2;
        if (c2 < size) {
          const e2 = expiresAt[c2];
          if (e2 < minExp) {
            minChild = c2;
            minExp = e2;
          }
        }
      }

      if (exp > minExp) {
        const minKey = keys[minChild] as K;
        keys[pos] = minKey;
        values[pos] = values[minChild];
        expiresAt[pos] = minExp;
        ttls[pos] = ttls[minChild];
        indexMap.set(minKey, pos);
        pos = minChild;
      }
    }

    keys[pos] = key;
    values[pos] = value;
    expiresAt[pos] = exp;
    ttls[pos] = ttl;
    indexMap.set(key, pos);
  }

  private _siftDownBounce(
    index: number,
    key: K,
    value: V,
    exp: number,
    ttl: number,
    size: number
  ): void {
    const keys = this._keys;
    const values = this._values;
    const expiresAt = this._expiresAt;
    const ttls = this._ttls;
    const indexMap = this._indexMap;
    let pos = index;
    const fullLimit = (size - 5) >> 2;

    while (pos <= fullLimit) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minExp = expiresAt[firstChild];

      const c1 = firstChild + 1;
      const e1 = expiresAt[c1];
      if (e1 < minExp) {
        minChild = c1;
        minExp = e1;
      }

      const c2 = firstChild + 2;
      const e2 = expiresAt[c2];
      if (e2 < minExp) {
        minChild = c2;
        minExp = e2;
      }

      const c3 = firstChild + 3;
      const e3 = expiresAt[c3];
      if (e3 < minExp) {
        minChild = c3;
        minExp = e3;
      }

      const minKey = keys[minChild] as K;
      keys[pos] = minKey;
      values[pos] = values[minChild];
      expiresAt[pos] = minExp;
      ttls[pos] = ttls[minChild];
      indexMap.set(minKey, pos);
      pos = minChild;
    }

    const lastParent = (size - 2) >> 2;
    if (pos <= lastParent) {
      const firstChild = (pos << 2) + 1;
      let minChild = firstChild;
      let minExp = expiresAt[firstChild];

      const c1 = firstChild + 1;
      if (c1 < size) {
        const e1 = expiresAt[c1];
        if (e1 < minExp) {
          minChild = c1;
          minExp = e1;
        }

        const c2 = firstChild + 2;
        if (c2 < size) {
          const e2 = expiresAt[c2];
          if (e2 < minExp) {
            minChild = c2;
            minExp = e2;
          }
        }
      }

      const minKey = keys[minChild] as K;
      keys[pos] = minKey;
      values[pos] = values[minChild];
      expiresAt[pos] = minExp;
      ttls[pos] = ttls[minChild];
      indexMap.set(minKey, pos);
      pos = minChild;
    }

    while (pos > index) {
      const parent = (pos - 1) >> 2;
      const parentExp = expiresAt[parent];
      if (exp >= parentExp) {
        break;
      }

      const parentKey = keys[parent] as K;
      keys[pos] = parentKey;
      values[pos] = values[parent];
      expiresAt[pos] = parentExp;
      ttls[pos] = ttls[parent];
      indexMap.set(parentKey, pos);
      pos = parent;
    }

    keys[pos] = key;
    values[pos] = value;
    expiresAt[pos] = exp;
    ttls[pos] = ttl;
    indexMap.set(key, pos);
  }

  private _heapify(): void {
    const keys = this._keys;
    const values = this._values;
    const expiresAt = this._expiresAt;
    const ttls = this._ttls;
    const size = this._size;

    for (let i = (size - 2) >> 2; i >= 0; i--) {
      this._siftDown(
        i,
        keys[i] as K,
        values[i] as V,
        expiresAt[i],
        ttls[i],
        size
      );
    }
  }

  private _grow(minRequired: number): void {
    const maxSize = this._maxSize;
    const currentCap = this._bufferCapacity;
    let nextCap = currentCap === 0 ? INITIAL_GROW_CAPACITY : currentCap * 2;
    if (nextCap > maxSize) {
      nextCap = maxSize;
    }
    if (nextCap < minRequired) {
      nextCap = minRequired;
    }

    this._reallocate(nextCap);
  }

  private _reallocate(targetCapacity: number): void {
    const size = this._size;
    const nextKeys = new Array<K | undefined>(targetCapacity);
    const nextValues = new Array<V | undefined>(targetCapacity);
    const nextExp = new Float64Array(targetCapacity);
    const nextTtls = new Float64Array(targetCapacity);

    if (size > 0) {
      const oldKeys = this._keys;
      const oldValues = this._values;
      const oldExp = this._expiresAt;
      const oldTtls = this._ttls;
      for (let i = 0; i < size; i++) {
        nextKeys[i] = oldKeys[i];
        nextValues[i] = oldValues[i];
        nextExp[i] = oldExp[i];
        nextTtls[i] = oldTtls[i];
      }
    }

    this._keys = nextKeys;
    this._values = nextValues;
    this._expiresAt = nextExp;
    this._ttls = nextTtls;
    this._bufferCapacity = targetCapacity;
  }

  private _resetEmptyBuffers(): void {
    this._keys = EMPTY_BUFFER as (K | undefined)[];
    this._values = EMPTY_BUFFER as (V | undefined)[];
    this._expiresAt = EMPTY_F64;
    this._ttls = EMPTY_F64;
    this._bufferCapacity = 0;
  }

  private static _assertValidDefaultTtl(ttl: number): void {
    if (typeof ttl !== 'number' || Number.isNaN(ttl) || ttl < 0) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly ttl: number }>(
        `TTLCache default ttl must be a non-negative number (or Infinity), received: ${String(ttl)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { ttl },
        }
      );
    }
  }

  private static _assertValidEntryTtl(ttl: number): void {
    if (typeof ttl !== 'number' || Number.isNaN(ttl) || ttl === -Infinity) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly ttl: number }>(
        `TTLCache entry ttl must be a number other than NaN or -Infinity, received: ${String(ttl)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { ttl },
        }
      );
    }
  }

  private static _assertValidMaxSize(maxSize: number): void {
    if ((maxSize | 0) !== maxSize || maxSize < 1 || maxSize > MAX_CAPACITY) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly maxSize: number; readonly maxCapacity: number }>(
        `TTLCache maxSize must be a positive Smi integer between 1 and ${MAX_CAPACITY}, received: ${String(maxSize)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { maxSize, maxCapacity: MAX_CAPACITY },
        }
      );
    }
  }

  private static _assertValidInitialCapacity(
    initialCapacity: number,
    maxSize: number
  ): void {
    if (
      (initialCapacity | 0) !== initialCapacity ||
      initialCapacity < 0 ||
      initialCapacity > maxSize
    ) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly initialCapacity: number; readonly maxSize: number }>(
        `TTLCache initialCapacity must be an integer between 0 and maxSize (${maxSize}), received: ${String(initialCapacity)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { initialCapacity, maxSize },
        }
      );
    }
  }

  private static _throwInvalidUpdateAgeOnGet(value: unknown): never {
    throw new StdError<'ERR_INVALID_TYPE', { readonly updateAgeOnGet: unknown }>(
      `TTLCache updateAgeOnGet must be a boolean, received: ${String(value)}`,
      {
        code: 'ERR_INVALID_TYPE',
        context: { updateAgeOnGet: value },
      }
    );
  }

  private static _throwInvalidClock(value: unknown): never {
    throw new StdError<'ERR_INVALID_TYPE', { readonly now: unknown }>(
      `TTLCache now option must be a function, received: ${String(value)}`,
      {
        code: 'ERR_INVALID_TYPE',
        context: { now: value },
      }
    );
  }

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'TTLCache.copyFrom expects another TTLCache instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}
/*#__PURE__*/ Object.defineProperty(TTLCache.prototype, TTL_CACHE_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});
