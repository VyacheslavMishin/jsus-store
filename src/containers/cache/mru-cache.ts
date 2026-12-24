import type { IBidirectionalIterator, IForwardIterator } from '../../core';
import { StdError } from '../../errors';
import { StdLazyPipeline } from '../../pipeline';
import type { ILazyPipeline, OperatorNode, PipelineFn, PipelinePredicate } from '../../pipeline';
import type { IMRUCache, IMutableCacheNode } from './interfaces';
import {
  CacheEntryIterator,
  CacheKeyIterator,
  CacheReverseEntryIterator,
  CacheReverseKeyIterator,
  CacheReverseValueIterator,
  CacheValueIterator
} from './iterators';
import type { ICacheListView } from './iterators';

const MAX_CAPACITY = 0x3fffffff;
const MRU_CACHE_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.MRUCache');

function validateCapacity(capacity: number): number {
  if ((capacity | 0) !== capacity || capacity < 1 || capacity > MAX_CAPACITY) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly capacity: number; readonly maxCapacity: number }>(
      `Cache capacity must be a positive Smi integer between 1 and ${MAX_CAPACITY}, received: ${String(capacity)}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { capacity, maxCapacity: MAX_CAPACITY },
      }
    );
  }
  return capacity;
}

/**
 * Zero-allocation Most Recently Used (MRU) cache backed by a native V8 `Map`
 * and a monomorphic doubly-linked list with an intrusive node `freeList` pool.
 *
 * - `front` (`head`) holds the **most recently used (MRU)** entry.
 * - `back` (`tail`) holds the **least recently used (LRU)** entry.
 * - When full, inserting a new key overwrites the evicted `front` node in-place without pointer rewiring or heap allocation.
 */
export class MRUCache<K, V> implements IMRUCache<K, V>, ICacheListView<K, V> {
  private readonly _map: Map<K, IMutableCacheNode<K, V>>;
  /** @internal */
  _head: IMutableCacheNode<K, V> | null;
  /** @internal */
  _tail: IMutableCacheNode<K, V> | null;
  private _freeHead: IMutableCacheNode<K, V> | null;
  /** @internal */
  _size: number;
  private _capacity: number;

  constructor(capacity: number, entries?: Iterable<readonly [K, V]>) {
    this._map = new Map<K, IMutableCacheNode<K, V>>();
    this._head = null;
    this._tail = null;
    this._freeHead = null;
    this._size = 0;
    this._capacity = validateCapacity(capacity);

    if (entries !== undefined) {
      this.extend(entries);
    }
  }

  /**
   * Cross-realm type guard verifying whether `value` is an `MRUCache` instance
   * without `instanceof` or `in` for clean tree-shaking.
   */
  static isMRUCache(value: unknown): value is MRUCache<unknown, unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [MRU_CACHE_BRAND]?: unknown })[MRU_CACHE_BRAND] === true
    );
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

  get front(): [K, V] | undefined {
    const head = this._head;
    return head !== null ? [head.key, head.value] : undefined;
  }

  get back(): [K, V] | undefined {
    const tail = this._tail;
    return tail !== null ? [tail.key, tail.value] : undefined;
  }

  get frontKey(): K | undefined {
    const head = this._head;
    return head !== null ? head.key : undefined;
  }

  get frontValue(): V | undefined {
    const head = this._head;
    return head !== null ? head.value : undefined;
  }

  get backKey(): K | undefined {
    const tail = this._tail;
    return tail !== null ? tail.key : undefined;
  }

  get backValue(): V | undefined {
    const tail = this._tail;
    return tail !== null ? tail.value : undefined;
  }

  get(key: K): V | undefined {
    const node = this._map.get(key);
    if (node === undefined) {
      return undefined;
    }

    if (node !== this._head) {
      this._moveNodeToFront(node);
    }

    return node.value;
  }

  peek(key: K): V | undefined {
    const node = this._map.get(key);
    return node !== undefined ? node.value : undefined;
  }

  has(key: K): boolean {
    return this._map.has(key);
  }

  set(key: K, value: V): this {
    this.setEvict(key, value);
    return this;
  }

  setEvict(key: K, value: V): K | undefined {
    const existing = this._map.get(key);
    if (existing !== undefined) {
      existing.value = value;
      if (existing !== this._head) {
        this._moveNodeToFront(existing);
      }
      return undefined;
    }

    if (this._size === this._capacity) {
      // Zero-allocation in-place eviction of the MRU (`head`) node;
      // since the newly inserted entry also belongs at `head`, no list rewiring is needed.
      const victim = this._head!;
      const evictedKey = victim.key;
      this._map.delete(evictedKey);
      victim.key = key;
      victim.value = value;
      this._map.set(key, victim);
      return evictedKey;
    }

    const node = this._acquireNode(key, value);
    this._map.set(key, node);
    this._attachToFront(node);
    this._size = (this._size + 1) | 0;
    return undefined;
  }

  peekVictimKey(): K | undefined {
    const head = this._head;
    return head !== null ? head.key : undefined;
  }

  popVictimKey(): K | undefined {
    const victim = this._head;
    if (victim === null) {
      return undefined;
    }

    const key = victim.key;
    this._map.delete(key);
    this._detachNode(victim);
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
    this._detachNode(node);
    this._releaseNode(node);
    this._size = (this._size - 1) | 0;
    return true;
  }

  resize(newCapacity: number): this {
    const validCapacity = validateCapacity(newCapacity);

    while (this._size > validCapacity) {
      const victim = this._head!;
      this._map.delete(victim.key);
      this._detachNode(victim);
      this._releaseNode(victim);
      this._size = (this._size - 1) | 0;
    }

    this._capacity = validCapacity;
    return this;
  }

  clear(): void {
    if (this._size === 0) {
      return;
    }

    let curr = this._head;
    while (curr !== null) {
      const next = curr.next;
      this._releaseNode(curr);
      curr = next;
    }

    this._map.clear();
    this._head = null;
    this._tail = null;
    this._size = 0;
  }

  trim(): void {
    this._freeHead = null;
  }

  extend(source: Iterable<readonly [K, V]>): this {
    for (const entry of source) {
      this.set(entry[0], entry[1]);
    }
    return this;
  }

  bidirIter(): IBidirectionalIterator<[K, V]> {
    return new CacheEntryIterator<K, V>(this);
  }

  reverseIter(): IBidirectionalIterator<[K, V]> {
    return new CacheReverseEntryIterator<K, V>(this);
  }

  keys(): IBidirectionalIterator<K> {
    return new CacheKeyIterator<K, V>(this);
  }

  reverseKeys(): IBidirectionalIterator<K> {
    return new CacheReverseKeyIterator<K, V>(this);
  }

  values(): IBidirectionalIterator<V> {
    return new CacheValueIterator<K, V>(this);
  }

  reverseValues(): IBidirectionalIterator<V> {
    return new CacheReverseValueIterator<K, V>(this);
  }

  [Symbol.iterator](): IBidirectionalIterator<[K, V]> {
    return new CacheEntryIterator<K, V>(this);
  }

  map<U>(callback: (entry: [K, V], index: number) => U): ILazyPipeline<U, IBidirectionalIterator<U>> {
    return new StdLazyPipeline<U, IBidirectionalIterator<U>>(
      () => this.bidirIter(),
      [{ type: 'map', fn: callback as PipelineFn, n: 0 }],
      false
    );
  }

  filter<S extends [K, V]>(predicate: (entry: [K, V], index: number) => entry is S): ILazyPipeline<S, IForwardIterator<S>>;
  filter(predicate: (entry: [K, V], index: number) => boolean): ILazyPipeline<[K, V], IForwardIterator<[K, V]>>;
  filter<S extends [K, V] = [K, V]>(predicate: (entry: [K, V], index: number) => boolean): ILazyPipeline<S, IForwardIterator<S>> {
    return new StdLazyPipeline<S, IForwardIterator<S>>(
      () => this.bidirIter(),
      [{ type: 'filter', fn: predicate as PipelinePredicate, n: 0 }],
      true
    );
  }

  slice(start?: number, end?: number): ILazyPipeline<[K, V], IBidirectionalIterator<[K, V]>> {
    const len = this._size;

    let normalizedStart = 0;
    if (start !== undefined && !Number.isNaN(start)) {
      const intStart = Number.isFinite(start) ? (start | 0) : (start > 0 ? len : -len);
      normalizedStart = intStart < 0 ? Math.max(0, len + intStart) : Math.min(len, intStart);
    }

    let normalizedEnd = len;
    if (end !== undefined) {
      if (Number.isNaN(end)) {
        normalizedEnd = 0;
      } else {
        const intEnd = Number.isFinite(end) ? (end | 0) : (end > 0 ? len : -len);
        normalizedEnd = intEnd < 0 ? Math.max(0, len + intEnd) : Math.min(len, intEnd);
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

  clone(): MRUCache<K, V> {
    const copy = new MRUCache<K, V>(this._capacity);
    const size = this._size;
    if (size === 0) {
      return copy;
    }

    const map = copy._map;
    let curr = this._head;
    let prevCopy: IMutableCacheNode<K, V> | null = null;

    while (curr !== null) {
      const k = curr.key;
      const node: IMutableCacheNode<K, V> = {
        key: k,
        value: curr.value,
        next: null,
        prev: prevCopy
      };

      if (prevCopy !== null) {
        prevCopy.next = node;
      } else {
        copy._head = node;
      }
      prevCopy = node;

      map.set(k, node);
      curr = curr.next;
    }

    copy._tail = prevCopy;
    copy._size = size;
    return copy;
  }

  get [Symbol.toStringTag](): string {
    return 'MRUCache';
  }

  toArray(): [K, V][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<[K, V]>(size);
    let curr = this._head;
    let i = 0;

    while (curr !== null) {
      result[i++] = [curr.key, curr.value];
      curr = curr.next;
    }

    return result;
  }

  toMap(): Map<K, V> {
    const result = new Map<K, V>();
    let curr = this._head;

    while (curr !== null) {
      result.set(curr.key, curr.value);
      curr = curr.next;
    }

    return result;
  }

  toString(): string {
    const size = this._size;
    if (size === 0) {
      return `MRUCache(0/${this._capacity}) {}`;
    }

    let items = '';
    let curr = this._head;
    let first = true;

    while (curr !== null) {
      if (!first) {
        items += ', ';
      }
      first = false;
      const k = typeof curr.key === 'string' ? `'${curr.key}'` : String(curr.key);
      const v = typeof curr.value === 'string' ? `'${curr.value}'` : String(curr.value);
      items += `${k} => ${v}`;
      curr = curr.next;
    }

    return `MRUCache(${size}/${this._capacity}) { ${items} }`;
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

  private _acquireNode(key: K, value: V): IMutableCacheNode<K, V> {
    const pooled = this._freeHead;
    if (pooled !== null) {
      this._freeHead = pooled.next;
      pooled.key = key;
      pooled.value = value;
      pooled.next = null;
      pooled.prev = null;
      return pooled;
    }

    return {
      key,
      value,
      next: null,
      prev: null
    };
  }

  private _releaseNode(node: IMutableCacheNode<K, V>): void {
    node.key = undefined as unknown as K;
    node.value = undefined as unknown as V;
    node.prev = null;
    node.next = this._freeHead;
    this._freeHead = node;
  }

  private _attachToFront(node: IMutableCacheNode<K, V>): void {
    const head = this._head;
    if (head === null) {
      this._head = node;
      this._tail = node;
      return;
    }

    node.next = head;
    head.prev = node;
    this._head = node;
  }

  private _detachNode(node: IMutableCacheNode<K, V>): void {
    const prev = node.prev;
    const next = node.next;

    if (prev !== null) {
      prev.next = next;
    } else {
      this._head = next;
    }

    if (next !== null) {
      next.prev = prev;
    } else {
      this._tail = prev;
    }

    node.prev = null;
    node.next = null;
  }

  private _moveNodeToFront(node: IMutableCacheNode<K, V>): void {
    this._detachNode(node);
    this._attachToFront(node);
  }
}

/*#__PURE__*/ Object.defineProperty(MRUCache.prototype, MRU_CACHE_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});
