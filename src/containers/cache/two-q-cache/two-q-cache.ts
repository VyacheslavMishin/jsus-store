// src/containers/cache/two-q-cache/two-q-cache.ts

import type { IBidirectionalIterator, IForwardIterator } from '../../../core';
import { StdError } from '../../../errors';
import {
  StdLazyPipeline,
  type ILazyPipeline,
  type OperatorNode,
  type PipelineFn,
  type PipelinePredicate
} from '../../../pipeline';
import type { ITwoQCache, ITwoQCacheOptions } from './interfaces';
import {
  TwoQCacheEntryIterator,
  TwoQCacheKeyIterator,
  TwoQCacheReverseEntryIterator,
  TwoQCacheReverseKeyIterator,
  TwoQCacheReverseValueIterator,
  TwoQCacheValueIterator,
  type ITwoQCacheView
} from './iterators';

const MAX_CAPACITY = 0x3fffffff;
const DEFAULT_IN_RATIO = 0.25;
const DEFAULT_OUT_RATIO = 0.5;
const TWO_Q_CACHE_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.TwoQCache');

const enum TwoQSegment {
  Pooled = 0,
  A1in = 1,
  Am = 2,
  A1out = 3
}

interface TwoQNode<K, V> {
  key: K;
  value: V;
  queue: TwoQSegment;
  next: TwoQNode<K, V> | null;
  prev: TwoQNode<K, V> | null;
}

/**
 * Zero-allocation O(1) Two-Queue (2Q) scan-resistant cache backed by a native V8 `Map`,
 * three intrusive doubly-linked lists (`A1in` FIFO, `A1out` FIFO ghost, `Am` LRU),
 * and a shared node `freeList` pool.
 *
 * - `front` holds the **most recently used (MRU)** entry in `Am` (or `A1in` head if `Am` is empty).
 * - `back` holds the **oldest** entry in `A1in` (or `Am` LRU tail if `A1in` is empty).
 * - Non-resident ghost keys in `A1out` store no values and are invisible to `size`, `has()`,
 *   `peek()`, `get()`, and iterators.
 */
export class TwoQCache<K, V> implements ITwoQCache<K, V>, ITwoQCacheView<K, V> {
  private readonly _map: Map<K, TwoQNode<K, V>>;
  /** @internal */
  _inHead: TwoQNode<K, V> | null;
  /** @internal */
  _inTail: TwoQNode<K, V> | null;
  /** @internal */
  _mainHead: TwoQNode<K, V> | null;
  /** @internal */
  _mainTail: TwoQNode<K, V> | null;
  private _outHead: TwoQNode<K, V> | null;
  private _outTail: TwoQNode<K, V> | null;
  private _freeNodeHead: TwoQNode<K, V> | null;
  /** @internal */
  _size: number;
  private _inSize: number;
  private _mainSize: number;
  private _ghostSize: number;
  private _capacity: number;
  private _inCapacity: number;
  private _outCapacity: number;
  private _inRatio: number;
  private _outRatio: number;

  constructor(
    capacity: number,
    entries?: Iterable<readonly [K, V]>,
    options?: ITwoQCacheOptions
  ) {
    TwoQCache._assertValidCapacity(capacity);

    const inRatio = options?.inRatio ?? DEFAULT_IN_RATIO;
    const outRatio = options?.outRatio ?? DEFAULT_OUT_RATIO;
    TwoQCache._assertValidRatios(inRatio, outRatio);

    this._map = new Map<K, TwoQNode<K, V>>();
    this._inHead = null;
    this._inTail = null;
    this._mainHead = null;
    this._mainTail = null;
    this._outHead = null;
    this._outTail = null;
    this._freeNodeHead = null;
    this._size = 0;
    this._inSize = 0;
    this._mainSize = 0;
    this._ghostSize = 0;
    this._capacity = capacity;
    this._inRatio = inRatio;
    this._outRatio = outRatio;
    this._inCapacity = 1;
    this._outCapacity = 0;
    this._recomputeQuotas(capacity);

    if (entries !== undefined) {
      this.extend(entries);
    }
  }

  /**
   * Cross-realm type guard verifying whether `value` is a `TwoQCache` instance
   * without `instanceof` or `in` for clean tree-shaking.
   */
  static isTwoQCache(value: unknown): value is TwoQCache<unknown, unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [TWO_Q_CACHE_BRAND]?: unknown })[TWO_Q_CACHE_BRAND] === true
    );
  }

  /**
   * Materializes a `TwoQCache` with the specified `capacity` and optional queue ratios
   * populated sequentially from `source`.
   */
  static from<K, V>(
    capacity: number,
    source: Iterable<readonly [K, V]>,
    options?: ITwoQCacheOptions
  ): TwoQCache<K, V> {
    return new TwoQCache<K, V>(capacity, source, options);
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

  get inSize(): number {
    return this._inSize;
  }

  get mainSize(): number {
    return this._mainSize;
  }

  get ghostSize(): number {
    return this._ghostSize;
  }

  get inCapacity(): number {
    return this._inCapacity;
  }

  get outCapacity(): number {
    return this._outCapacity;
  }

  get inRatio(): number {
    return this._inRatio;
  }

  get outRatio(): number {
    return this._outRatio;
  }

  get front(): [K, V] | undefined {
    const node = this._mainHead !== null ? this._mainHead : this._inHead;
    return node !== null ? [node.key, node.value] : undefined;
  }

  get back(): [K, V] | undefined {
    const node = this._inTail !== null ? this._inTail : this._mainTail;
    return node !== null ? [node.key, node.value] : undefined;
  }

  get frontKey(): K | undefined {
    const node = this._mainHead !== null ? this._mainHead : this._inHead;
    return node !== null ? node.key : undefined;
  }

  get frontValue(): V | undefined {
    const node = this._mainHead !== null ? this._mainHead : this._inHead;
    return node !== null ? node.value : undefined;
  }

  get backKey(): K | undefined {
    const node = this._inTail !== null ? this._inTail : this._mainTail;
    return node !== null ? node.key : undefined;
  }

  get backValue(): V | undefined {
    const node = this._inTail !== null ? this._inTail : this._mainTail;
    return node !== null ? node.value : undefined;
  }

  get [Symbol.toStringTag](): string {
    return 'TwoQCache';
  }

  get(key: K): V | undefined {
    const node = this._map.get(key);
    if (node === undefined) {
      return undefined;
    }

    const queue = node.queue;
    if (queue === TwoQSegment.Am) {
      if (node !== this._mainHead) {
        this._unlinkMain(node);
        this._pushMainFront(node);
      }
      return node.value;
    }

    if (queue === TwoQSegment.A1in) {
      return node.value;
    }

    return undefined;
  }

  peek(key: K): V | undefined {
    const node = this._map.get(key);
    return node !== undefined && node.queue !== TwoQSegment.A1out
      ? node.value
      : undefined;
  }

  has(key: K): boolean {
    const node = this._map.get(key);
    return node !== undefined && node.queue !== TwoQSegment.A1out;
  }

  hasGhost(key: K): boolean {
    const node = this._map.get(key);
    return node !== undefined && node.queue === TwoQSegment.A1out;
  }

  set(key: K, value: V): this {
    this.setEvict(key, value);
    return this;
  }

  setEvict(key: K, value: V): K | undefined {
    const existing = this._map.get(key);
    if (existing !== undefined) {
      const queue = existing.queue;
      if (queue === TwoQSegment.Am) {
        existing.value = value;
        if (existing !== this._mainHead) {
          this._unlinkMain(existing);
          this._pushMainFront(existing);
        }
        return undefined;
      }

      if (queue === TwoQSegment.A1in) {
        existing.value = value;
        return undefined;
      }

      // Ghost hit in A1out -> promote directly to Am MRU head.
      this._unlinkOut(existing);
      this._ghostSize = (this._ghostSize - 1) | 0;
      existing.value = value;

      let evictedKey: K | undefined;
      if (this._size === this._capacity) {
        if (this._inSize > this._inCapacity || this._mainSize === 0) {
          evictedKey = this._inTail!.key;
          this._evictInToOut();
        } else {
          evictedKey = this._mainTail!.key;
          this._evictMain();
        }
      }

      existing.queue = TwoQSegment.Am;
      this._pushMainFront(existing);
      this._mainSize = (this._mainSize + 1) | 0;
      this._size = (this._size + 1) | 0;
      return evictedKey;
    }

    if (this._size < this._capacity) {
      const node = this._acquireNode(key, value, TwoQSegment.A1in);
      this._map.set(key, node);
      this._pushInFront(node);
      this._inSize = (this._inSize + 1) | 0;
      this._size = (this._size + 1) | 0;
      return undefined;
    }

    // Full cache miss: reclaim one slot and insert new entry into A1in.
    if (this._inSize >= this._inCapacity && this._inSize > 0) {
      const victim = this._inTail!;
      const evictedKey = victim.key;
      if (this._outCapacity === 0) {
        this._map.delete(evictedKey);
        victim.key = key;
        victim.value = value;
        this._map.set(key, victim);
        if (victim.prev !== null) {
          this._unlinkIn(victim);
          this._pushInFront(victim);
        }
        return evictedKey;
      }

      this._unlinkIn(victim);
      victim.value = undefined as unknown as V;
      victim.queue = TwoQSegment.A1out;
      this._pushOutFront(victim);
      this._ghostSize = (this._ghostSize + 1) | 0;

      let newNode: TwoQNode<K, V>;
      if (this._ghostSize > this._outCapacity) {
        newNode = this._outTail!;
        this._map.delete(newNode.key);
        this._unlinkOut(newNode);
        this._ghostSize = (this._ghostSize - 1) | 0;
        newNode.key = key;
        newNode.value = value;
        newNode.queue = TwoQSegment.A1in;
      } else {
        newNode = this._acquireNode(key, value, TwoQSegment.A1in);
      }

      this._map.set(key, newNode);
      this._pushInFront(newNode);
      return evictedKey;
    }

    // A1in is below quota while Am holds excess capacity: reuse Am LRU tail in place.
    const victim = this._mainTail!;
    const evictedKey = victim.key;
    this._map.delete(evictedKey);
    this._unlinkMain(victim);
    this._mainSize = (this._mainSize - 1) | 0;

    victim.key = key;
    victim.value = value;
    victim.queue = TwoQSegment.A1in;
    this._map.set(key, victim);
    this._pushInFront(victim);
    this._inSize = (this._inSize + 1) | 0;
    return evictedKey;
  }

  peekVictimKey(): K | undefined {
    if (this._size === 0) {
      return undefined;
    }
    if ((this._inSize >= this._inCapacity && this._inSize > 0) || this._mainSize === 0) {
      return this._inTail!.key;
    }
    return this._mainTail!.key;
  }

  popVictimKey(): K | undefined {
    if (this._size === 0) {
      return undefined;
    }
    if ((this._inSize >= this._inCapacity && this._inSize > 0) || this._mainSize === 0) {
      const key = this._inTail!.key;
      this._evictInToOut();
      return key;
    }
    const key = this._mainTail!.key;
    this._evictMain();
    return key;
  }

  delete(key: K): boolean {
    const node = this._map.get(key);
    if (node === undefined) {
      return false;
    }

    this._map.delete(key);
    const queue = node.queue;

    if (queue === TwoQSegment.A1in) {
      this._unlinkIn(node);
      this._inSize = (this._inSize - 1) | 0;
      this._size = (this._size - 1) | 0;
      this._releaseNode(node);
      return true;
    }

    if (queue === TwoQSegment.Am) {
      this._unlinkMain(node);
      this._mainSize = (this._mainSize - 1) | 0;
      this._size = (this._size - 1) | 0;
      this._releaseNode(node);
      return true;
    }

    // Explicit deletion of a ghost clears its key reference for GC while reporting false.
    this._unlinkOut(node);
    this._ghostSize = (this._ghostSize - 1) | 0;
    this._releaseNode(node);
    return false;
  }

  resize(newCapacity: number): this {
    TwoQCache._assertValidCapacity(newCapacity);

    this._capacity = newCapacity;
    this._recomputeQuotas(newCapacity);

    while (this._size > newCapacity) {
      if (this._inSize > this._inCapacity || this._mainSize === 0) {
        this._evictInToOut();
      } else {
        this._evictMain();
      }
    }

    while (this._ghostSize > this._outCapacity) {
      this._evictOutTail();
    }

    return this;
  }

  clear(): this {
    if (this._size === 0 && this._ghostSize === 0) {
      return this;
    }

    let node = this._mainHead;
    while (node !== null) {
      const next = node.next;
      this._releaseNode(node);
      node = next;
    }

    node = this._inHead;
    while (node !== null) {
      const next = node.next;
      this._releaseNode(node);
      node = next;
    }

    node = this._outHead;
    while (node !== null) {
      const next = node.next;
      this._releaseNode(node);
      node = next;
    }

    this._map.clear();
    this._mainHead = null;
    this._mainTail = null;
    this._inHead = null;
    this._inTail = null;
    this._outHead = null;
    this._outTail = null;
    this._size = 0;
    this._inSize = 0;
    this._mainSize = 0;
    this._ghostSize = 0;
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
    return new TwoQCacheEntryIterator<K, V>(this);
  }

  bidirIter(): IBidirectionalIterator<[K, V]> {
    return new TwoQCacheEntryIterator<K, V>(this);
  }

  reverseIter(): IBidirectionalIterator<[K, V]> {
    return new TwoQCacheReverseEntryIterator<K, V>(this);
  }

  keys(): IBidirectionalIterator<K> {
    return new TwoQCacheKeyIterator<K, V>(this);
  }

  reverseKeys(): IBidirectionalIterator<K> {
    return new TwoQCacheReverseKeyIterator<K, V>(this);
  }

  values(): IBidirectionalIterator<V> {
    return new TwoQCacheValueIterator<K, V>(this);
  }

  reverseValues(): IBidirectionalIterator<V> {
    return new TwoQCacheReverseValueIterator<K, V>(this);
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return new TwoQCacheEntryIterator<K, V>(this);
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

  clone(): TwoQCache<K, V> {
    const copy = new TwoQCache<K, V>(this._capacity);
    return copy.copyFrom(this);
  }

  copyFrom(other: TwoQCache<K, V>): this {
    if (other === this) {
      return this;
    }
    if (!TwoQCache.isTwoQCache(other)) {
      TwoQCache._throwInvalidCopySource();
    }

    this.clear();
    this._capacity = other._capacity;
    this._inRatio = other._inRatio;
    this._outRatio = other._outRatio;
    this._inCapacity = other._inCapacity;
    this._outCapacity = other._outCapacity;

    const map = this._map;

    let srcNode = other._mainHead;
    while (srcNode !== null) {
      const k = srcNode.key;
      const dstNode = this._acquireNode(k, srcNode.value, TwoQSegment.Am);
      this._pushMainBack(dstNode);
      map.set(k, dstNode);
      srcNode = srcNode.next;
    }

    srcNode = other._inHead;
    while (srcNode !== null) {
      const k = srcNode.key;
      const dstNode = this._acquireNode(k, srcNode.value, TwoQSegment.A1in);
      this._pushInBack(dstNode);
      map.set(k, dstNode);
      srcNode = srcNode.next;
    }

    srcNode = other._outHead;
    while (srcNode !== null) {
      const k = srcNode.key;
      const dstNode = this._acquireNode(
        k,
        undefined as unknown as V,
        TwoQSegment.A1out
      );
      this._pushOutBack(dstNode);
      map.set(k, dstNode);
      srcNode = srcNode.next;
    }

    this._mainSize = other._mainSize;
    this._inSize = other._inSize;
    this._ghostSize = other._ghostSize;
    this._size = other._size;
    return this;
  }

  toArray(): [K, V][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<[K, V]>(size);
    let i = 0;

    let node = this._mainHead;
    while (node !== null) {
      result[i++] = [node.key, node.value];
      node = node.next;
    }

    node = this._inHead;
    while (node !== null) {
      result[i++] = [node.key, node.value];
      node = node.next;
    }

    return result;
  }

  toMap(): Map<K, V> {
    const result = new Map<K, V>();

    let node = this._mainHead;
    while (node !== null) {
      result.set(node.key, node.value);
      node = node.next;
    }

    node = this._inHead;
    while (node !== null) {
      result.set(node.key, node.value);
      node = node.next;
    }

    return result;
  }

  toString(): string {
    const size = this._size;
    if (size === 0) {
      return `TwoQCache(0/${this._capacity}) {}`;
    }

    let items = '';
    let first = true;

    let node = this._mainHead;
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

    node = this._inHead;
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

    return `TwoQCache(${size}/${this._capacity}) { ${items} }`;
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

  private _recomputeQuotas(capacity: number): void {
    const inRatio = this._inRatio;
    if (inRatio === DEFAULT_IN_RATIO) {
      const rawIn = capacity >> 2;
      this._inCapacity = rawIn > 0 ? rawIn : 1;
    } else {
      const rawIn = Math.floor(capacity * inRatio);
      this._inCapacity = rawIn < 1 ? 1 : rawIn > capacity ? capacity : rawIn;
    }

    const outRatio = this._outRatio;
    if (outRatio === 0) {
      this._outCapacity = 0;
    } else if (outRatio === DEFAULT_OUT_RATIO) {
      const rawOut = capacity >> 1;
      this._outCapacity = rawOut > 0 ? rawOut : 1;
    } else {
      const rawOut = Math.floor(capacity * outRatio);
      this._outCapacity =
        rawOut >= MAX_CAPACITY ? MAX_CAPACITY : rawOut > 0 ? rawOut : 1;
    }
  }

  private _evictInToOut(): void {
    const victim = this._inTail!;
    this._unlinkIn(victim);
    this._inSize = (this._inSize - 1) | 0;
    this._size = (this._size - 1) | 0;

    if (this._outCapacity === 0) {
      this._map.delete(victim.key);
      this._releaseNode(victim);
      return;
    }

    victim.value = undefined as unknown as V;
    victim.queue = TwoQSegment.A1out;
    this._pushOutFront(victim);
    this._ghostSize = (this._ghostSize + 1) | 0;

    if (this._ghostSize > this._outCapacity) {
      this._evictOutTail();
    }
  }

  private _evictMain(): void {
    const victim = this._mainTail!;
    this._map.delete(victim.key);
    this._unlinkMain(victim);
    this._mainSize = (this._mainSize - 1) | 0;
    this._size = (this._size - 1) | 0;
    this._releaseNode(victim);
  }

  private _evictOutTail(): void {
    const victim = this._outTail!;
    this._map.delete(victim.key);
    this._unlinkOut(victim);
    this._ghostSize = (this._ghostSize - 1) | 0;
    this._releaseNode(victim);
  }

  private _acquireNode(
    key: K,
    value: V,
    queue: TwoQSegment
  ): TwoQNode<K, V> {
    const pooled = this._freeNodeHead;
    if (pooled !== null) {
      this._freeNodeHead = pooled.next;
      pooled.key = key;
      pooled.value = value;
      pooled.queue = queue;
      pooled.next = null;
      pooled.prev = null;
      return pooled;
    }

    return {
      key,
      value,
      queue,
      next: null,
      prev: null
    };
  }

  private _releaseNode(node: TwoQNode<K, V>): void {
    node.key = undefined as unknown as K;
    node.value = undefined as unknown as V;
    node.queue = TwoQSegment.Pooled;
    node.prev = null;
    node.next = this._freeNodeHead;
    this._freeNodeHead = node;
  }

  private _pushInFront(node: TwoQNode<K, V>): void {
    node.prev = null;
    const head = this._inHead;
    node.next = head;
    if (head !== null) {
      head.prev = node;
    } else {
      this._inTail = node;
    }
    this._inHead = node;
  }

  private _pushInBack(node: TwoQNode<K, V>): void {
    node.next = null;
    const tail = this._inTail;
    node.prev = tail;
    if (tail !== null) {
      tail.next = node;
    } else {
      this._inHead = node;
    }
    this._inTail = node;
  }

  private _unlinkIn(node: TwoQNode<K, V>): void {
    const prev = node.prev;
    const next = node.next;

    if (prev !== null) {
      prev.next = next;
    } else {
      this._inHead = next;
    }

    if (next !== null) {
      next.prev = prev;
    } else {
      this._inTail = prev;
    }

    node.prev = null;
    node.next = null;
  }

  private _pushMainFront(node: TwoQNode<K, V>): void {
    node.prev = null;
    const head = this._mainHead;
    node.next = head;
    if (head !== null) {
      head.prev = node;
    } else {
      this._mainTail = node;
    }
    this._mainHead = node;
  }

  private _pushMainBack(node: TwoQNode<K, V>): void {
    node.next = null;
    const tail = this._mainTail;
    node.prev = tail;
    if (tail !== null) {
      tail.next = node;
    } else {
      this._mainHead = node;
    }
    this._mainTail = node;
  }

  private _unlinkMain(node: TwoQNode<K, V>): void {
    const prev = node.prev;
    const next = node.next;

    if (prev !== null) {
      prev.next = next;
    } else {
      this._mainHead = next;
    }

    if (next !== null) {
      next.prev = prev;
    } else {
      this._mainTail = prev;
    }

    node.prev = null;
    node.next = null;
  }

  private _pushOutFront(node: TwoQNode<K, V>): void {
    node.prev = null;
    const head = this._outHead;
    node.next = head;
    if (head !== null) {
      head.prev = node;
    } else {
      this._outTail = node;
    }
    this._outHead = node;
  }

  private _pushOutBack(node: TwoQNode<K, V>): void {
    node.next = null;
    const tail = this._outTail;
    node.prev = tail;
    if (tail !== null) {
      tail.next = node;
    } else {
      this._outHead = node;
    }
    this._outTail = node;
  }

  private _unlinkOut(node: TwoQNode<K, V>): void {
    const prev = node.prev;
    const next = node.next;

    if (prev !== null) {
      prev.next = next;
    } else {
      this._outHead = next;
    }

    if (next !== null) {
      next.prev = prev;
    } else {
      this._outTail = prev;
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

  private static _assertValidRatios(inRatio: number, outRatio: number): void {
    if (
      typeof inRatio !== 'number' ||
      !Number.isFinite(inRatio) ||
      inRatio <= 0 ||
      inRatio > 1
    ) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly inRatio: number }>(
        `TwoQCache inRatio must be a finite number in (0, 1], received: ${String(inRatio)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { inRatio },
        }
      );
    }

    if (
      typeof outRatio !== 'number' ||
      !Number.isFinite(outRatio) ||
      outRatio < 0
    ) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly outRatio: number }>(
        `TwoQCache outRatio must be a finite number >= 0, received: ${String(outRatio)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { outRatio },
        }
      );
    }
  }

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'TwoQCache.copyFrom expects another TwoQCache instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}

/*#__PURE__*/ Object.defineProperty(TwoQCache.prototype, TWO_Q_CACHE_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});
