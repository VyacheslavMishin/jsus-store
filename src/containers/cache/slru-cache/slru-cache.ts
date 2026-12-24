// src/containers/cache/slru-cache/slru-cache.ts

import type { IBidirectionalIterator, IForwardIterator } from '../../../core';
import { StdError } from '../../../errors';
import {
  StdLazyPipeline,
  type ILazyPipeline,
  type OperatorNode,
  type PipelineFn,
  type PipelinePredicate
} from '../../../pipeline';
import type { ISLRUCache, ISLRUCacheOptions } from './interfaces';
import {
  SLRUCacheEntryIterator,
  SLRUCacheKeyIterator,
  SLRUCacheReverseEntryIterator,
  SLRUCacheReverseKeyIterator,
  SLRUCacheReverseValueIterator,
  SLRUCacheValueIterator,
  type ISLRUCacheView
} from './iterators';

const MAX_CAPACITY = 0x3fffffff;
const DEFAULT_PROTECTED_RATIO = 0.8;
const SLRU_CACHE_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.SLRUCache');

const enum SLRUSegment {
  Pooled = 0,
  Probationary = 1,
  Protected = 2
}

interface SLRUNode<K, V> {
  key: K;
  value: V;
  segment: SLRUSegment;
  next: SLRUNode<K, V> | null;
  prev: SLRUNode<K, V> | null;
}

/**
 * Zero-allocation O(1) Segmented LRU (SLRU) scan-resistant cache backed by a native V8 `Map`,
 * two intrusive doubly-linked LRU lists (`protected` and `probationary`),
 * and a shared node `freeList` pool.
 *
 * - `front` holds the **most recently used (MRU)** entry in `protected`
 *   (or `probationary` MRU if `protected` is empty).
 * - `back` holds the **least recently used (LRU)** entry in `probationary`
 *   (or `protected` LRU if `probationary` is empty), which is evicted first when full.
 */
export class SLRUCache<K, V> implements ISLRUCache<K, V>, ISLRUCacheView<K, V> {
  private readonly _map: Map<K, SLRUNode<K, V>>;
  /** @internal */
  _protHead: SLRUNode<K, V> | null;
  /** @internal */
  _protTail: SLRUNode<K, V> | null;
  /** @internal */
  _probHead: SLRUNode<K, V> | null;
  /** @internal */
  _probTail: SLRUNode<K, V> | null;
  private _freeNodeHead: SLRUNode<K, V> | null;
  /** @internal */
  _size: number;
  private _protSize: number;
  private _probSize: number;
  private _capacity: number;
  private _protectedCapacity: number;
  private _protectedRatio: number;

  constructor(
    capacity: number,
    entries?: Iterable<readonly [K, V]>,
    options?: ISLRUCacheOptions
  ) {
    SLRUCache._assertValidCapacity(capacity);

    const protectedRatio = options?.protectedRatio ?? DEFAULT_PROTECTED_RATIO;
    SLRUCache._assertValidRatio(protectedRatio);

    this._map = new Map<K, SLRUNode<K, V>>();
    this._protHead = null;
    this._protTail = null;
    this._probHead = null;
    this._probTail = null;
    this._freeNodeHead = null;
    this._size = 0;
    this._protSize = 0;
    this._probSize = 0;
    this._capacity = capacity;
    this._protectedCapacity = 0;
    this._protectedRatio = protectedRatio;
    this._recomputeQuota(capacity);

    if (entries !== undefined) {
      this.extend(entries);
    }
  }

  /**
   * Cross-realm type guard verifying whether `value` is an `SLRUCache` instance
   * without `instanceof` or `in` for clean tree-shaking.
   */
  static isSLRUCache(value: unknown): value is SLRUCache<unknown, unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [SLRU_CACHE_BRAND]?: unknown })[SLRU_CACHE_BRAND] === true
    );
  }

  /**
   * Materializes an `SLRUCache` with the specified `capacity` and optional segment ratio
   * populated sequentially from `source`.
   */
  static from<K, V>(
    capacity: number,
    source: Iterable<readonly [K, V]>,
    options?: ISLRUCacheOptions
  ): SLRUCache<K, V> {
    return new SLRUCache<K, V>(capacity, source, options);
  }

  get size(): number {
    return this._size;
  }

  get capacity(): number {
    return this._capacity;
  }

  get isEmpty(): boolean {
    return this._size === 0;
  }

  get isFull(): boolean {
    return this._size === this._capacity;
  }

  get protectedSize(): number {
    return this._protSize;
  }

  get probationarySize(): number {
    return this._probSize;
  }

  get protectedCapacity(): number {
    return this._protectedCapacity;
  }

  get protectedRatio(): number {
    return this._protectedRatio;
  }

  get front(): [K, V] | undefined {
    const node = this._protHead !== null ? this._protHead : this._probHead;
    return node !== null ? [node.key, node.value] : undefined;
  }

  get back(): [K, V] | undefined {
    const node = this._probTail !== null ? this._probTail : this._protTail;
    return node !== null ? [node.key, node.value] : undefined;
  }

  get frontKey(): K | undefined {
    const node = this._protHead !== null ? this._protHead : this._probHead;
    return node !== null ? node.key : undefined;
  }

  get frontValue(): V | undefined {
    const node = this._protHead !== null ? this._protHead : this._probHead;
    return node !== null ? node.value : undefined;
  }

  get backKey(): K | undefined {
    const node = this._probTail !== null ? this._probTail : this._protTail;
    return node !== null ? node.key : undefined;
  }

  get backValue(): V | undefined {
    const node = this._probTail !== null ? this._probTail : this._protTail;
    return node !== null ? node.value : undefined;
  }

  get [Symbol.toStringTag](): string {
    return 'SLRUCache';
  }

  get(key: K): V | undefined {
    const node = this._map.get(key);
    if (node === undefined) {
      return undefined;
    }

    if (node.segment === SLRUSegment.Protected) {
      if (node !== this._protHead) {
        this._unlinkProt(node);
        this._pushProtFront(node);
      }
      return node.value;
    }

    this._promoteToProtected(node);
    return node.value;
  }

  peek(key: K): V | undefined {
    const node = this._map.get(key);
    return node !== undefined ? node.value : undefined;
  }

  has(key: K): boolean {
    return this._map.has(key);
  }

  isProtected(key: K): boolean {
    const node = this._map.get(key);
    return node !== undefined && node.segment === SLRUSegment.Protected;
  }

  set(key: K, value: V): this {
    this.setEvict(key, value);
    return this;
  }

  setEvict(key: K, value: V): K | undefined {
    const existing = this._map.get(key);
    if (existing !== undefined) {
      existing.value = value;
      if (existing.segment === SLRUSegment.Protected) {
        if (existing !== this._protHead) {
          this._unlinkProt(existing);
          this._pushProtFront(existing);
        }
      } else {
        this._promoteToProtected(existing);
      }
      return undefined;
    }

    if (this._size < this._capacity) {
      const node = this._acquireNode(key, value, SLRUSegment.Probationary);
      this._map.set(key, node);
      this._pushProbFront(node);
      this._probSize = (this._probSize + 1) | 0;
      this._size = (this._size + 1) | 0;
      return undefined;
    }

    if (this._probSize > 0) {
      const victim = this._probTail!;
      const evictedKey = victim.key;
      this._map.delete(evictedKey);
      victim.key = key;
      victim.value = value;
      this._map.set(key, victim);
      if (victim.prev !== null) {
        this._unlinkProb(victim);
        this._pushProbFront(victim);
      }
      return evictedKey;
    }

    // Fallback when probationary is empty (e.g. protectedRatio === 1): evict protected LRU in place.
    const victim = this._protTail!;
    const evictedKey = victim.key;
    this._map.delete(evictedKey);
    this._unlinkProt(victim);
    this._protSize = (this._protSize - 1) | 0;

    victim.key = key;
    victim.value = value;
    victim.segment = SLRUSegment.Probationary;
    this._map.set(key, victim);
    this._pushProbFront(victim);
    this._probSize = (this._probSize + 1) | 0;
    return evictedKey;
  }

  peekVictimKey(): K | undefined {
    const node = this._probTail !== null ? this._probTail : this._protTail;
    return node !== null ? node.key : undefined;
  }

  popVictimKey(): K | undefined {
    if (this._probSize > 0) {
      const victim = this._probTail!;
      const key = victim.key;
      this._map.delete(key);
      this._unlinkProb(victim);
      this._probSize = (this._probSize - 1) | 0;
      this._size = (this._size - 1) | 0;
      this._releaseNode(victim);
      return key;
    }

    if (this._protSize > 0) {
      const victim = this._protTail!;
      const key = victim.key;
      this._map.delete(key);
      this._unlinkProt(victim);
      this._protSize = (this._protSize - 1) | 0;
      this._size = (this._size - 1) | 0;
      this._releaseNode(victim);
      return key;
    }

    return undefined;
  }

  delete(key: K): boolean {
    const node = this._map.get(key);
    if (node === undefined) {
      return false;
    }

    this._map.delete(key);
    if (node.segment === SLRUSegment.Protected) {
      this._unlinkProt(node);
      this._protSize = (this._protSize - 1) | 0;
    } else {
      this._unlinkProb(node);
      this._probSize = (this._probSize - 1) | 0;
    }

    this._size = (this._size - 1) | 0;
    this._releaseNode(node);
    return true;
  }

  resize(newCapacity: number): this {
    SLRUCache._assertValidCapacity(newCapacity);

    this._capacity = newCapacity;
    this._recomputeQuota(newCapacity);

    // Step 1: demote excess protected LRU tails into probationary MRU head.
    while (this._protSize > this._protectedCapacity) {
      const demoted = this._protTail!;
      this._unlinkProt(demoted);
      this._protSize = (this._protSize - 1) | 0;
      demoted.segment = SLRUSegment.Probationary;
      this._pushProbFront(demoted);
      this._probSize = (this._probSize + 1) | 0;
    }

    // Step 2: evict oldest probationary entries until size fits newCapacity.
    while (this._size > newCapacity) {
      const victim = this._probTail!;
      this._map.delete(victim.key);
      this._unlinkProb(victim);
      this._probSize = (this._probSize - 1) | 0;
      this._size = (this._size - 1) | 0;
      this._releaseNode(victim);
    }

    return this;
  }

  clear(): this {
    if (this._size === 0) {
      return this;
    }

    let node = this._protHead;
    while (node !== null) {
      const next = node.next;
      this._releaseNode(node);
      node = next;
    }

    node = this._probHead;
    while (node !== null) {
      const next = node.next;
      this._releaseNode(node);
      node = next;
    }

    this._map.clear();
    this._protHead = null;
    this._protTail = null;
    this._probHead = null;
    this._probTail = null;
    this._size = 0;
    this._protSize = 0;
    this._probSize = 0;
    return this;
  }

  trim(): this {
    this._freeNodeHead = null;
    return this;
  }

  extend(source: Iterable<readonly [K, V]>): this {
    for (const entry of source) {
      this.set(entry[0], entry[1]);
    }
    return this;
  }

  iterator(): IBidirectionalIterator<[K, V]> {
    return new SLRUCacheEntryIterator<K, V>(this);
  }

  bidirIter(): IBidirectionalIterator<[K, V]> {
    return new SLRUCacheEntryIterator<K, V>(this);
  }

  reverseIter(): IBidirectionalIterator<[K, V]> {
    return new SLRUCacheReverseEntryIterator<K, V>(this);
  }

  keys(): IBidirectionalIterator<K> {
    return new SLRUCacheKeyIterator<K, V>(this);
  }

  reverseKeys(): IBidirectionalIterator<K> {
    return new SLRUCacheReverseKeyIterator<K, V>(this);
  }

  values(): IBidirectionalIterator<V> {
    return new SLRUCacheValueIterator<K, V>(this);
  }

  reverseValues(): IBidirectionalIterator<V> {
    return new SLRUCacheReverseValueIterator<K, V>(this);
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return new SLRUCacheEntryIterator<K, V>(this);
  }

  map<U>(
    callback: (entry: [K, V], index: number) => U
  ): ILazyPipeline<U, IBidirectionalIterator<U>> {
    return new StdLazyPipeline<U, IBidirectionalIterator<U>>(
      () => this.bidirIter(),
      [{ type: 'map', fn: callback as PipelineFn, n: 0 }],
      false
    );
  }

  filter<S extends [K, V]>(
    predicate: (entry: [K, V], index: number) => entry is S
  ): ILazyPipeline<S, IForwardIterator<S>>;
  filter(
    predicate: (entry: [K, V], index: number) => boolean
  ): ILazyPipeline<[K, V], IForwardIterator<[K, V]>>;
  filter<S extends [K, V] = [K, V]>(
    predicate: (entry: [K, V], index: number) => boolean
  ): ILazyPipeline<S, IForwardIterator<S>> {
    return new StdLazyPipeline<S, IForwardIterator<S>>(
      () => this.bidirIter(),
      [{ type: 'filter', fn: predicate as PipelinePredicate, n: 0 }],
      true
    );
  }

  slice(
    start?: number,
    end?: number
  ): ILazyPipeline<[K, V], IBidirectionalIterator<[K, V]>> {
    const len = this._size;

    let normalizedStart = 0;
    if (start !== undefined && !Number.isNaN(start)) {
      const intStart = Number.isFinite(start)
        ? start | 0
        : start > 0
          ? len
          : -len;
      normalizedStart =
        intStart < 0 ? Math.max(0, len + intStart) : Math.min(len, intStart);
    }

    let normalizedEnd = len;
    if (end !== undefined) {
      if (Number.isNaN(end)) {
        normalizedEnd = 0;
      } else {
        const intEnd = Number.isFinite(end) ? end | 0 : end > 0 ? len : -len;
        normalizedEnd =
          intEnd < 0 ? Math.max(0, len + intEnd) : Math.min(len, intEnd);
      }
    }

    const count = Math.max(0, normalizedEnd - normalizedStart);
    const operators: OperatorNode[] = [];

    if (normalizedStart > 0) {
      operators.push({ type: 'skip', fn: null, n: normalizedStart });
    }

    operators.push({ type: 'take', fn: null, n: count });

    return new StdLazyPipeline<[K, V], IBidirectionalIterator<[K, V]>>(
      () => this.bidirIter(),
      operators,
      false
    );
  }

  clone(): SLRUCache<K, V> {
    const copy = new SLRUCache<K, V>(this._capacity);
    return copy.copyFrom(this);
  }

  copyFrom(other: SLRUCache<K, V>): this {
    if (other === this) {
      return this;
    }
    if (!SLRUCache.isSLRUCache(other)) {
      SLRUCache._throwInvalidCopySource();
    }

    this.clear();
    this._capacity = other._capacity;
    this._protectedRatio = other._protectedRatio;
    this._protectedCapacity = other._protectedCapacity;

    const otherSize = other._size;
    if (otherSize === 0) {
      return this;
    }

    const map = this._map;

    let srcNode = other._protHead;
    while (srcNode !== null) {
      const k = srcNode.key;
      const dstNode = this._acquireNode(k, srcNode.value, SLRUSegment.Protected);
      this._pushProtBack(dstNode);
      map.set(k, dstNode);
      srcNode = srcNode.next;
    }

    srcNode = other._probHead;
    while (srcNode !== null) {
      const k = srcNode.key;
      const dstNode = this._acquireNode(
        k,
        srcNode.value,
        SLRUSegment.Probationary
      );
      this._pushProbBack(dstNode);
      map.set(k, dstNode);
      srcNode = srcNode.next;
    }

    this._protSize = other._protSize;
    this._probSize = other._probSize;
    this._size = otherSize;
    return this;
  }

  toArray(): [K, V][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<[K, V]>(size);
    let i = 0;

    let node = this._protHead;
    while (node !== null) {
      result[i++] = [node.key, node.value];
      node = node.next;
    }

    node = this._probHead;
    while (node !== null) {
      result[i++] = [node.key, node.value];
      node = node.next;
    }

    return result;
  }

  toMap(): Map<K, V> {
    const result = new Map<K, V>();

    let node = this._protHead;
    while (node !== null) {
      result.set(node.key, node.value);
      node = node.next;
    }

    node = this._probHead;
    while (node !== null) {
      result.set(node.key, node.value);
      node = node.next;
    }

    return result;
  }

  toString(): string {
    const size = this._size;
    if (size === 0) {
      return `SLRUCache(0/${this._capacity}) {}`;
    }

    let items = '';
    let first = true;

    let node = this._protHead;
    while (node !== null) {
      if (!first) {
        items += ', ';
      }
      first = false;
      const k = typeof node.key === 'string' ? `'${node.key}'` : String(node.key);
      const v = typeof node.value === 'string' ? `'${node.value}'` : String(node.value);
      items += `${k} => ${v}`;
      node = node.next;
    }

    node = this._probHead;
    while (node !== null) {
      if (!first) {
        items += ', ';
      }
      first = false;
      const k = typeof node.key === 'string' ? `'${node.key}'` : String(node.key);
      const v = typeof node.value === 'string' ? `'${node.value}'` : String(node.value);
      items += `${k} => ${v}`;
      node = node.next;
    }

    return `SLRUCache(${size}/${this._capacity}) { ${items} }`;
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

  private _recomputeQuota(capacity: number): void {
    const ratio = this._protectedRatio;
    if (ratio === 0) {
      this._protectedCapacity = 0;
    } else if (ratio === 1) {
      this._protectedCapacity = capacity;
    } else {
      const raw = Math.floor(capacity * ratio);
      this._protectedCapacity = raw < 1 ? 1 : raw > capacity ? capacity : raw;
    }
  }

  private _promoteToProtected(node: SLRUNode<K, V>): void {
    if (this._protectedCapacity === 0) {
      if (node !== this._probHead) {
        this._unlinkProb(node);
        this._pushProbFront(node);
      }
      return;
    }

    this._unlinkProb(node);
    this._probSize = (this._probSize - 1) | 0;

    if (this._protSize === this._protectedCapacity) {
      const demoted = this._protTail!;
      this._unlinkProt(demoted);
      this._protSize = (this._protSize - 1) | 0;
      demoted.segment = SLRUSegment.Probationary;
      this._pushProbFront(demoted);
      this._probSize = (this._probSize + 1) | 0;
    }

    node.segment = SLRUSegment.Protected;
    this._pushProtFront(node);
    this._protSize = (this._protSize + 1) | 0;
  }

  private _acquireNode(
    key: K,
    value: V,
    segment: SLRUSegment
  ): SLRUNode<K, V> {
    const pooled = this._freeNodeHead;
    if (pooled !== null) {
      this._freeNodeHead = pooled.next;
      pooled.key = key;
      pooled.value = value;
      pooled.segment = segment;
      pooled.next = null;
      pooled.prev = null;
      return pooled;
    }

    return {
      key,
      value,
      segment,
      next: null,
      prev: null
    };
  }

  private _releaseNode(node: SLRUNode<K, V>): void {
    node.key = undefined as unknown as K;
    node.value = undefined as unknown as V;
    node.segment = SLRUSegment.Pooled;
    node.prev = null;
    node.next = this._freeNodeHead;
    this._freeNodeHead = node;
  }

  private _pushProtFront(node: SLRUNode<K, V>): void {
    node.prev = null;
    const head = this._protHead;
    node.next = head;
    if (head !== null) {
      head.prev = node;
    } else {
      this._protTail = node;
    }
    this._protHead = node;
  }

  private _pushProtBack(node: SLRUNode<K, V>): void {
    node.next = null;
    const tail = this._protTail;
    node.prev = tail;
    if (tail !== null) {
      tail.next = node;
    } else {
      this._protHead = node;
    }
    this._protTail = node;
  }

  private _unlinkProt(node: SLRUNode<K, V>): void {
    const prev = node.prev;
    const next = node.next;

    if (prev !== null) {
      prev.next = next;
    } else {
      this._protHead = next;
    }

    if (next !== null) {
      next.prev = prev;
    } else {
      this._protTail = prev;
    }

    node.prev = null;
    node.next = null;
  }

  private _pushProbFront(node: SLRUNode<K, V>): void {
    node.prev = null;
    const head = this._probHead;
    node.next = head;
    if (head !== null) {
      head.prev = node;
    } else {
      this._probTail = node;
    }
    this._probHead = node;
  }

  private _pushProbBack(node: SLRUNode<K, V>): void {
    node.next = null;
    const tail = this._probTail;
    node.prev = tail;
    if (tail !== null) {
      tail.next = node;
    } else {
      this._probHead = node;
    }
    this._probTail = node;
  }

  private _unlinkProb(node: SLRUNode<K, V>): void {
    const prev = node.prev;
    const next = node.next;

    if (prev !== null) {
      prev.next = next;
    } else {
      this._probHead = next;
    }

    if (next !== null) {
      next.prev = prev;
    } else {
      this._probTail = prev;
    }

    node.prev = null;
    node.next = null;
  }

  private static _assertValidCapacity(capacity: number): void {
    if ((capacity | 0) !== capacity || capacity < 1 || capacity > MAX_CAPACITY) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly capacity: number; readonly maxCapacity: number }>(
        `Cache capacity must be a positive Smi integer between 1 and ${MAX_CAPACITY}, received: ${String(capacity)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { capacity, maxCapacity: MAX_CAPACITY },
        }
      );
    }
  }

  private static _assertValidRatio(protectedRatio: number): void {
    if (
      typeof protectedRatio !== 'number' ||
      !Number.isFinite(protectedRatio) ||
      protectedRatio < 0 ||
      protectedRatio > 1
    ) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly protectedRatio: number }>(
        `SLRUCache protectedRatio must be a finite number in [0, 1], received: ${String(protectedRatio)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { protectedRatio },
        }
      );
    }
  }

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'SLRUCache.copyFrom expects another SLRUCache instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}

/*#__PURE__*/ Object.defineProperty(SLRUCache.prototype, SLRU_CACHE_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});