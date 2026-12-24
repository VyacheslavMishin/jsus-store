import type { IBidirectionalIterator, IForwardIterator } from '../../../core';
import { StdError } from '../../../errors';
import {
  StdLazyPipeline,
  type ILazyPipeline,
  type OperatorNode,
  type PipelineFn,
  type PipelinePredicate
} from '../../../pipeline';
import type { ILFUCache } from './interfaces';
import {
  LFUCacheEntryIterator,
  LFUCacheKeyIterator,
  LFUCacheReverseEntryIterator,
  LFUCacheReverseKeyIterator,
  LFUCacheReverseValueIterator,
  LFUCacheValueIterator,
  type ILFUCacheView
} from './iterators';

const MAX_CAPACITY = 0x3fffffff;
const LFU_CACHE_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.LFUCache');

interface LFUNode<K, V> {
  key: K;
  value: V;
  bucket: LFUBucket<K, V> | null;
  next: LFUNode<K, V> | null;
  prev: LFUNode<K, V> | null;
}

interface LFUBucket<K, V> {
  freq: number;
  head: LFUNode<K, V> | null;
  tail: LFUNode<K, V> | null;
  next: LFUBucket<K, V> | null;
  prev: LFUBucket<K, V> | null;
}

/**
 * Zero-allocation O(1) Least Frequently Used (LFU) cache backed by a native V8 `Map`
 * and a two-level intrusive doubly-linked list (ordered frequency buckets and
 * intra-bucket recency lists) with dual `freeList` pools.
 *
 * - `front` holds the **most recently used (MRU)** entry in the highest-frequency bucket.
 * - `back` holds the **least recently used (LRU)** entry in the lowest-frequency bucket (eviction victim).
 * - When full, inserting a new key reuses the evicted `back` node in place (`0 B/op`).
 */
export class LFUCache<K, V> implements ILFUCache<K, V>, ILFUCacheView<K, V> {
  private readonly _map: Map<K, LFUNode<K, V>>;
  /** @internal */
  _frontBucket: LFUBucket<K, V> | null;
  /** @internal */
  _backBucket: LFUBucket<K, V> | null;
  private _freeNodeHead: LFUNode<K, V> | null;
  private _freeBucketHead: LFUBucket<K, V> | null;
  /** @internal */
  _size: number;
  private _capacity: number;

  constructor(capacity: number, entries?: Iterable<readonly [K, V]>) {
    LFUCache._assertValidCapacity(capacity);

    this._map = new Map<K, LFUNode<K, V>>();
    this._frontBucket = null;
    this._backBucket = null;
    this._freeNodeHead = null;
    this._freeBucketHead = null;
    this._size = 0;
    this._capacity = capacity;

    if (entries !== undefined) {
      this.extend(entries);
    }
  }

  /**
   * Cross-realm type guard verifying whether `value` is an `LFUCache` instance
   * without `instanceof` or `in` for clean tree-shaking.
   */
  static isLFUCache(value: unknown): value is LFUCache<unknown, unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [LFU_CACHE_BRAND]?: unknown })[LFU_CACHE_BRAND] === true
    );
  }

  /**
   * Materializes an `LFUCache` with the specified `capacity` populated sequentially
   * from `source` (`last-write-wins` updates increment frequency).
   */
  static from<K, V>(
    capacity: number,
    source: Iterable<readonly [K, V]>
  ): LFUCache<K, V> {
    return new LFUCache<K, V>(capacity, source);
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

  get minFrequency(): number {
    const back = this._backBucket;
    return back !== null ? back.freq : 0;
  }

  get maxFrequency(): number {
    const front = this._frontBucket;
    return front !== null ? front.freq : 0;
  }

  get front(): [K, V] | undefined {
    const frontBucket = this._frontBucket;
    if (frontBucket === null) {
      return undefined;
    }
    const head = frontBucket.head!;
    return [head.key, head.value];
  }

  get back(): [K, V] | undefined {
    const backBucket = this._backBucket;
    if (backBucket === null) {
      return undefined;
    }
    const tail = backBucket.tail!;
    return [tail.key, tail.value];
  }

  get frontKey(): K | undefined {
    const frontBucket = this._frontBucket;
    return frontBucket !== null ? frontBucket.head!.key : undefined;
  }

  get frontValue(): V | undefined {
    const frontBucket = this._frontBucket;
    return frontBucket !== null ? frontBucket.head!.value : undefined;
  }

  get backKey(): K | undefined {
    const backBucket = this._backBucket;
    return backBucket !== null ? backBucket.tail!.key : undefined;
  }

  get backValue(): V | undefined {
    const backBucket = this._backBucket;
    return backBucket !== null ? backBucket.tail!.value : undefined;
  }

  get [Symbol.toStringTag](): string {
    return 'LFUCache';
  }

  get(key: K): V | undefined {
    const node = this._map.get(key);
    if (node === undefined) {
      return undefined;
    }

    this._touchNode(node);
    return node.value;
  }

  peek(key: K): V | undefined {
    const node = this._map.get(key);
    return node !== undefined ? node.value : undefined;
  }

  has(key: K): boolean {
    return this._map.has(key);
  }

  peekFrequency(key: K): number {
    const node = this._map.get(key);
    return node !== undefined ? node.bucket!.freq : 0;
  }

  set(key: K, value: V): this {
    this.setEvict(key, value);
    return this;
  }

  setEvict(key: K, value: V): K | undefined {
    const existing = this._map.get(key);
    if (existing !== undefined) {
      existing.value = value;
      this._touchNode(existing);
      return undefined;
    }

    if (this._size === this._capacity) {
      const minBucket = this._backBucket!;
      const victim = minBucket.tail!;
      const evictedKey = victim.key;
      this._map.delete(evictedKey);
      victim.key = key;
      victim.value = value;
      this._map.set(key, victim);

      if (minBucket.freq === 1) {
        if (victim.prev !== null) {
          this._unlinkNodeFromBucket(minBucket, victim);
          this._pushNodeFront(minBucket, victim);
        }
      } else if (victim.prev === null) {
        minBucket.freq = 1;
      } else {
        this._unlinkNodeFromBucket(minBucket, victim);
        const freqOneBucket = this._acquireBucket(1);
        this._appendBucketTail(freqOneBucket);
        this._pushNodeFront(freqOneBucket, victim);
      }

      return evictedKey;
    }

    const node = this._acquireNode(key, value);
    this._map.set(key, node);
    this._size = (this._size + 1) | 0;

    const backBucket = this._backBucket;
    if (backBucket !== null && backBucket.freq === 1) {
      this._pushNodeFront(backBucket, node);
    } else {
      const freqOneBucket = this._acquireBucket(1);
      this._appendBucketTail(freqOneBucket);
      this._pushNodeFront(freqOneBucket, node);
    }

    return undefined;
  }

  peekVictimKey(): K | undefined {
    const backBucket = this._backBucket;
    return backBucket !== null ? backBucket.tail!.key : undefined;
  }

  popVictimKey(): K | undefined {
    const minBucket = this._backBucket;
    if (minBucket === null) {
      return undefined;
    }

    const victim = minBucket.tail!;
    const key = victim.key;
    this._map.delete(key);
    this._unlinkNodeFromBucket(minBucket, victim);
    if (minBucket.head === null) {
      this._unlinkBucket(minBucket);
      this._releaseBucket(minBucket);
    }
    this._releaseNode(victim);
    this._size = (this._size - 1) | 0;
    return key;
  }

  delete(key: K): boolean {
    const node = this._map.get(key);
    if (node === undefined) {
      return false;
    }

    this._map.delete(key);
    this._size = (this._size - 1) | 0;

    const bucket = node.bucket!;
    this._unlinkNodeFromBucket(bucket, node);
    if (bucket.head === null) {
      this._unlinkBucket(bucket);
      this._releaseBucket(bucket);
    }
    this._releaseNode(node);
    return true;
  }

  resize(newCapacity: number): this {
    LFUCache._assertValidCapacity(newCapacity);

    while (this._size > newCapacity) {
      const minBucket = this._backBucket!;
      const victim = minBucket.tail!;
      this._map.delete(victim.key);
      this._unlinkNodeFromBucket(minBucket, victim);
      if (minBucket.head === null) {
        this._unlinkBucket(minBucket);
        this._releaseBucket(minBucket);
      }
      this._releaseNode(victim);
      this._size = (this._size - 1) | 0;
    }

    this._capacity = newCapacity;
    return this;
  }

  clear(): this {
    if (this._size === 0) {
      return this;
    }

    let bucket = this._frontBucket;
    while (bucket !== null) {
      const nextBucket = bucket.next;
      let node = bucket.head;
      while (node !== null) {
        const nextNode = node.next;
        this._releaseNode(node);
        node = nextNode;
      }
      this._releaseBucket(bucket);
      bucket = nextBucket;
    }

    this._map.clear();
    this._frontBucket = null;
    this._backBucket = null;
    this._size = 0;
    return this;
  }

  trim(): this {
    this._freeNodeHead = null;
    this._freeBucketHead = null;
    return this;
  }

  extend(source: Iterable<readonly [K, V]>): this {
    for (const entry of source) {
      this.set(entry[0], entry[1]);
    }
    return this;
  }

  iterator(): IBidirectionalIterator<[K, V]> {
    return new LFUCacheEntryIterator<K, V>(this);
  }

  bidirIter(): IBidirectionalIterator<[K, V]> {
    return new LFUCacheEntryIterator<K, V>(this);
  }

  reverseIter(): IBidirectionalIterator<[K, V]> {
    return new LFUCacheReverseEntryIterator<K, V>(this);
  }

  keys(): IBidirectionalIterator<K> {
    return new LFUCacheKeyIterator<K, V>(this);
  }

  reverseKeys(): IBidirectionalIterator<K> {
    return new LFUCacheReverseKeyIterator<K, V>(this);
  }

  values(): IBidirectionalIterator<V> {
    return new LFUCacheValueIterator<K, V>(this);
  }

  reverseValues(): IBidirectionalIterator<V> {
    return new LFUCacheReverseValueIterator<K, V>(this);
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return new LFUCacheEntryIterator<K, V>(this);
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

  clone(): LFUCache<K, V> {
    const copy = new LFUCache<K, V>(this._capacity);
    return copy.copyFrom(this);
  }

  copyFrom(other: LFUCache<K, V>): this {
    if (other === this) {
      return this;
    }
    if (!LFUCache.isLFUCache(other)) {
      LFUCache._throwInvalidCopySource();
    }

    this.clear();
    this._capacity = other._capacity;

    const otherSize = other._size;
    if (otherSize === 0) {
      return this;
    }

    const map = this._map;
    let srcBucket = other._frontBucket;

    while (srcBucket !== null) {
      const dstBucket = this._acquireBucket(srcBucket.freq);
      this._appendBucketTail(dstBucket);

      let srcNode = srcBucket.head;
      while (srcNode !== null) {
        const k = srcNode.key;
        const dstNode = this._acquireNode(k, srcNode.value);
        this._pushNodeBack(dstBucket, dstNode);
        map.set(k, dstNode);
        srcNode = srcNode.next;
      }

      srcBucket = srcBucket.next;
    }

    this._size = otherSize;
    return this;
  }

  toArray(): [K, V][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<[K, V]>(size);
    let bucket = this._frontBucket;
    let i = 0;

    while (bucket !== null) {
      let node = bucket.head;
      while (node !== null) {
        result[i++] = [node.key, node.value];
        node = node.next;
      }
      bucket = bucket.next;
    }

    return result;
  }

  toMap(): Map<K, V> {
    const result = new Map<K, V>();
    let bucket = this._frontBucket;

    while (bucket !== null) {
      let node = bucket.head;
      while (node !== null) {
        result.set(node.key, node.value);
        node = node.next;
      }
      bucket = bucket.next;
    }

    return result;
  }

  toString(): string {
    const size = this._size;
    if (size === 0) {
      return `LFUCache(0/${this._capacity}) {}`;
    }

    let items = '';
    let bucket = this._frontBucket;
    let first = true;

    while (bucket !== null) {
      let node = bucket.head;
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
      bucket = bucket.next;
    }

    return `LFUCache(${size}/${this._capacity}) { ${items} }`;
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

  private _touchNode(node: LFUNode<K, V>): void {
    const bucket = node.bucket!;
    const nextFreq = bucket.freq + 1;
    const prevBucket = bucket.prev;

    if (node.prev === null && node.next === null) {
      if (prevBucket !== null && prevBucket.freq === nextFreq) {
        this._unlinkBucket(bucket);
        this._releaseBucket(bucket);
        this._pushNodeFront(prevBucket, node);
      } else {
        bucket.freq = nextFreq;
      }
      return;
    }

    this._unlinkNodeFromBucket(bucket, node);
    if (prevBucket !== null && prevBucket.freq === nextFreq) {
      this._pushNodeFront(prevBucket, node);
    } else {
      const target = this._acquireBucket(nextFreq);
      this._insertBucketBefore(bucket, target);
      this._pushNodeFront(target, node);
    }
  }

  private _acquireNode(key: K, value: V): LFUNode<K, V> {
    const pooled = this._freeNodeHead;
    if (pooled !== null) {
      this._freeNodeHead = pooled.next;
      pooled.key = key;
      pooled.value = value;
      pooled.bucket = null;
      pooled.next = null;
      pooled.prev = null;
      return pooled;
    }

    return {
      key,
      value,
      bucket: null,
      next: null,
      prev: null
    };
  }

  private _releaseNode(node: LFUNode<K, V>): void {
    node.key = undefined as unknown as K;
    node.value = undefined as unknown as V;
    node.bucket = null;
    node.prev = null;
    node.next = this._freeNodeHead;
    this._freeNodeHead = node;
  }

  private _acquireBucket(freq: number): LFUBucket<K, V> {
    const pooled = this._freeBucketHead;
    if (pooled !== null) {
      this._freeBucketHead = pooled.next;
      pooled.freq = freq;
      pooled.head = null;
      pooled.tail = null;
      pooled.next = null;
      pooled.prev = null;
      return pooled;
    }

    return {
      freq,
      head: null,
      tail: null,
      next: null,
      prev: null
    };
  }

  private _releaseBucket(bucket: LFUBucket<K, V>): void {
    bucket.freq = 0;
    bucket.head = null;
    bucket.tail = null;
    bucket.prev = null;
    bucket.next = this._freeBucketHead;
    this._freeBucketHead = bucket;
  }

  private _pushNodeFront(bucket: LFUBucket<K, V>, node: LFUNode<K, V>): void {
    node.bucket = bucket;
    node.prev = null;
    const head = bucket.head;
    node.next = head;
    if (head !== null) {
      head.prev = node;
    } else {
      bucket.tail = node;
    }
    bucket.head = node;
  }

  private _pushNodeBack(bucket: LFUBucket<K, V>, node: LFUNode<K, V>): void {
    node.bucket = bucket;
    node.next = null;
    const tail = bucket.tail;
    node.prev = tail;
    if (tail !== null) {
      tail.next = node;
    } else {
      bucket.head = node;
    }
    bucket.tail = node;
  }

  private _unlinkNodeFromBucket(
    bucket: LFUBucket<K, V>,
    node: LFUNode<K, V>
  ): void {
    const prev = node.prev;
    const next = node.next;

    if (prev !== null) {
      prev.next = next;
    } else {
      bucket.head = next;
    }

    if (next !== null) {
      next.prev = prev;
    } else {
      bucket.tail = prev;
    }

    node.prev = null;
    node.next = null;
  }

  private _insertBucketBefore(
    refBucket: LFUBucket<K, V>,
    newBucket: LFUBucket<K, V>
  ): void {
    const prev = refBucket.prev;
    newBucket.prev = prev;
    newBucket.next = refBucket;
    refBucket.prev = newBucket;

    if (prev !== null) {
      prev.next = newBucket;
    } else {
      this._frontBucket = newBucket;
    }
  }

  private _appendBucketTail(newBucket: LFUBucket<K, V>): void {
    const tail = this._backBucket;
    newBucket.prev = tail;
    newBucket.next = null;

    if (tail !== null) {
      tail.next = newBucket;
    } else {
      this._frontBucket = newBucket;
    }

    this._backBucket = newBucket;
  }

  private _unlinkBucket(bucket: LFUBucket<K, V>): void {
    const prev = bucket.prev;
    const next = bucket.next;

    if (prev !== null) {
      prev.next = next;
    } else {
      this._frontBucket = next;
    }

    if (next !== null) {
      next.prev = prev;
    } else {
      this._backBucket = prev;
    }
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

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'LFUCache.copyFrom expects another LFUCache instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}

/*#__PURE__*/ Object.defineProperty(LFUCache.prototype, LFU_CACHE_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});