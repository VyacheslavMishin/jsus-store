// src/containers/multi-map/multi-map.ts
import type {
  IBidirectionalIterator,
  IForwardIterator
} from '../../core';
import { StdLazyPipeline } from '../../pipeline';
import type {
  ILazyPipeline,
  OperatorNode,
  PipelineFn,
  PipelinePredicate
} from '../../pipeline';
import type { IMultiMap } from './interfaces';
import {
  MultiMapAllValueIterator,
  MultiMapEntryIterator,
  MultiMapKeyIterator,
  MultiMapReverseAllValueIterator,
  MultiMapReverseEntryIterator,
  MultiMapReverseKeyIterator,
  MultiMapReverseValueIterator,
  MultiMapValueIterator
} from './iterators';
import type {
  IMultiMapBucket,
  IMultiMapValueNode,
  IMultiMapView
} from './iterators';

const MAX_FREE_NODES = 4096;
const MAX_FREE_BUCKETS = 2048;
const MAX_FREE_MAPS = 1024;

function _sameValueZero<T>(a: T, b: T): boolean {
  return a === b || (a !== a && b !== b);
}

/**
 * Insertion-ordered, hierarchically grouped one-to-many associative container (`K -> Set<V>`)
 * under `SameValueZero` equality for both keys and values.
 *
 * Keys are ordered by first insertion; values within each key are ordered by insertion.
 * Maintains the empty-bucket invariant: a key exists if and only if it holds at least one value.
 * Backed by native `Map` indices with lazy per-bucket hashing, intrusive doubly-linked lists,
 * and internal node/bucket/map pools for O(1) operations and zero-allocation traversal.
 */
export class MultiMap<K, V> implements IMultiMap<K, V>, IMultiMapView<K, V> {
  private _freeNodes: IMultiMapValueNode<V> | null;
  private _freeNodeCount: number;
  private _freeBuckets: IMultiMapBucket<K, V> | null;
  private _freeBucketCount: number;
  private readonly _freeMaps: Map<V, IMultiMapValueNode<V>>[];
  /** @internal */
  readonly _buckets: Map<K, IMultiMapBucket<K, V>>;
  /** @internal */
  _headBucket: IMultiMapBucket<K, V> | null;
  /** @internal */
  _tailBucket: IMultiMapBucket<K, V> | null;
  /** @internal */
  _size: number;

  constructor(iterable?: Iterable<readonly [K, V]>) {
    this._freeNodes = null;
    this._freeNodeCount = 0;
    this._freeBuckets = null;
    this._freeBucketCount = 0;
    this._freeMaps = [];
    this._buckets = new Map<K, IMultiMapBucket<K, V>>();
    this._headBucket = null;
    this._tailBucket = null;
    this._size = 0;

    if (iterable !== undefined) {
      this.extend(iterable);
    }
  }

  get size(): number {
    return this._size;
  }

  get keyCount(): number {
    return this._buckets.size;
  }

  get isEmpty(): boolean {
    return this._size === 0;
  }

  hasKey(key: K): boolean {
    return this._buckets.has(key);
  }

  hasEntry(key: K, value: V): boolean {
    const bucket = this._buckets.get(key);
    if (bucket === undefined) {
      return false;
    }

    if (bucket.map !== null) {
      return bucket.map.has(value);
    }

    const head = bucket.head;
    return head !== null && _sameValueZero(head.value, value);
  }

  count(key: K): number {
    const bucket = this._buckets.get(key);
    return bucket !== undefined ? bucket.size : 0;
  }

  first(key: K): V | undefined {
    const bucket = this._buckets.get(key);
    return bucket !== undefined && bucket.head !== null ? bucket.head.value : undefined;
  }

  last(key: K): V | undefined {
    const bucket = this._buckets.get(key);
    return bucket !== undefined && bucket.tail !== null ? bucket.tail.value : undefined;
  }

  set(key: K, value: V): this {
    let bucket = this._buckets.get(key);
    if (bucket === undefined) {
      bucket = this._allocBucket(key);
      this._buckets.set(key, bucket);
      this._appendBucket(bucket);
    }

    const added = this._addToBucket(bucket, value);
    if (added !== null) {
      this._size++;
    }

    return this;
  }

  trySet(key: K, value: V): boolean {
    let bucket = this._buckets.get(key);
    if (bucket === undefined) {
      bucket = this._allocBucket(key);
      this._buckets.set(key, bucket);
      this._appendBucket(bucket);
    }

    const added = this._addToBucket(bucket, value);
    if (added !== null) {
      this._size++;
      return true;
    }

    return false;
  }

  setAll(key: K, values: Iterable<V>): this {
    let bucket = this._buckets.get(key);

    if (Array.isArray(values)) {
      for (let i = 0, len = values.length; i < len; i++) {
        if (bucket === undefined) {
          bucket = this._allocBucket(key);
          this._buckets.set(key, bucket);
          this._appendBucket(bucket);
        }

        const added = this._addToBucket(bucket, values[i] as V);
        if (added !== null) {
          this._size++;
        }
      }
      return this;
    }

    for (const value of values) {
      if (bucket === undefined) {
        bucket = this._allocBucket(key);
        this._buckets.set(key, bucket);
        this._appendBucket(bucket);
      }

      const added = this._addToBucket(bucket, value);
      if (added !== null) {
        this._size++;
      }
    }

    return this;
  }

  replace(key: K, values: Iterable<V>): this {
    if (Array.isArray(values) && values.length === 0) {
      this.deleteKey(key);
      return this;
    }

    let tempHead: IMultiMapValueNode<V> | null = null;
    let tempTail: IMultiMapValueNode<V> | null = null;
    let tempCount = 0;
    let tempMap: Map<V, IMultiMapValueNode<V>> | null = null;

    try {
      if (Array.isArray(values)) {
        for (let i = 0, len = values.length; i < len; i++) {
          const value = values[i] as V;
          if (tempCount === 0) {
            const node = this._allocNode(value);
            tempHead = node;
            tempTail = node;
            tempCount = 1;
          } else if (tempMap === null) {
            if (tempHead !== null && _sameValueZero(tempHead.value, value)) {
              continue;
            }

            const map = this._allocMap();
            if (tempHead !== null) {
              map.set(tempHead.value, tempHead);
            }

            const node = this._allocNode(value);
            map.set(value, node);
            tempMap = map;

            node.prev = tempTail;
            node.next = null;
            if (tempTail !== null) {
              tempTail.next = node;
            }
            tempTail = node;
            tempCount = 2;
          } else {
            if (tempMap.has(value)) {
              continue;
            }

            const node = this._allocNode(value);
            tempMap.set(value, node);

            node.prev = tempTail;
            node.next = null;
            if (tempTail !== null) {
              tempTail.next = node;
            }
            tempTail = node;
            tempCount++;
          }
        }
      } else {
        for (const value of values) {
          if (tempCount === 0) {
            const node = this._allocNode(value);
            tempHead = node;
            tempTail = node;
            tempCount = 1;
          } else if (tempMap === null) {
            if (tempHead !== null && _sameValueZero(tempHead.value, value)) {
              continue;
            }

            const map = this._allocMap();
            if (tempHead !== null) {
              map.set(tempHead.value, tempHead);
            }

            const node = this._allocNode(value);
            map.set(value, node);
            tempMap = map;

            node.prev = tempTail;
            node.next = null;
            if (tempTail !== null) {
              tempTail.next = node;
            }
            tempTail = node;
            tempCount = 2;
          } else {
            if (tempMap.has(value)) {
              continue;
            }

            const node = this._allocNode(value);
            tempMap.set(value, node);

            node.prev = tempTail;
            node.next = null;
            if (tempTail !== null) {
              tempTail.next = node;
            }
            tempTail = node;
            tempCount++;
          }
        }
      }
    } catch (err) {
      if (tempMap !== null) {
        this._freeMap(tempMap);
      }
      this._freeNodeChain(tempHead);
      throw err;
    }

    if (tempCount === 0) {
      this.deleteKey(key);
      return this;
    }

    const existing = this._buckets.get(key);
    if (existing === undefined) {
      const bucket = this._allocBucket(key);
      bucket.head = tempHead;
      bucket.tail = tempTail;
      bucket.size = tempCount;
      bucket.map = tempMap;
      this._buckets.set(key, bucket);
      this._appendBucket(bucket);
      this._size += tempCount;
    } else {
      const oldSize = existing.size;
      const oldHead = existing.head;
      const oldMap = existing.map;

      existing.head = tempHead;
      existing.tail = tempTail;
      existing.size = tempCount;
      existing.map = tempMap;
      this._size += tempCount - oldSize;

      if (oldMap !== null) {
        this._freeMap(oldMap);
      }
      this._freeNodeChain(oldHead);
    }

    return this;
  }

  delete(key: K, value: V): boolean {
    const bucket = this._buckets.get(key);
    if (bucket === undefined) {
      return false;
    }

    if (bucket.map !== null) {
      const node = bucket.map.get(value);
      if (node === undefined) {
        return false;
      }

      bucket.map.delete(value);
      this._unlinkValueNode(bucket, node);
      this._freeNode(node);
      bucket.size--;
      this._size--;

      if (bucket.size === 0) {
        this._destroyEmptyBucket(bucket);
      }

      return true;
    }

    const head = bucket.head;
    if (head === null || !_sameValueZero(head.value, value)) {
      return false;
    }

    this._unlinkValueNode(bucket, head);
    this._freeNode(head);
    bucket.size = 0;
    this._size--;
    this._destroyEmptyBucket(bucket);
    return true;
  }

  deleteKey(key: K): boolean {
    return this.deleteAll(key) > 0;
  }

  deleteAll(key: K): number {
    const bucket = this._buckets.get(key);
    if (bucket === undefined) {
      return 0;
    }

    const removed = bucket.size;
    this._buckets.delete(key);
    this._unlinkBucket(bucket);

    if (bucket.map !== null) {
      this._freeMap(bucket.map);
      bucket.map = null;
    }

    this._freeNodeChain(bucket.head);
    this._size -= removed;
    this._freeBucket(bucket);
    return removed;
  }

  clear(): void {
    let curr = this._headBucket;
    while (curr !== null) {
      const next = curr.nextBucket;
      if (curr.map !== null) {
        this._freeMap(curr.map);
        curr.map = null;
      }
      this._freeNodeChain(curr.head);
      this._freeBucket(curr);
      curr = next;
    }

    this._buckets.clear();
    this._headBucket = null;
    this._tailBucket = null;
    this._size = 0;
  }

  extend(source: Iterable<readonly [K, V]>): this {
    const undoLog: unknown[] = [];

    try {
      if (Array.isArray(source)) {
        for (let i = 0, len = source.length; i < len; i++) {
          const entry = source[i] as readonly [K, V];
          const key = entry[0];
          const value = entry[1];

          let bucket = this._buckets.get(key);
          if (bucket === undefined) {
            bucket = this._allocBucket(key);
            this._buckets.set(key, bucket);
            this._appendBucket(bucket);
          }

          const added = this._addToBucket(bucket, value);
          if (added !== null) {
            this._size++;
            undoLog.push(bucket, added);
          }
        }
      } else {
        for (const entry of source) {
          const key = entry[0];
          const value = entry[1];

          let bucket = this._buckets.get(key);
          if (bucket === undefined) {
            bucket = this._allocBucket(key);
            this._buckets.set(key, bucket);
            this._appendBucket(bucket);
          }

          const added = this._addToBucket(bucket, value);
          if (added !== null) {
            this._size++;
            undoLog.push(bucket, added);
          }
        }
      }
    } catch (err) {
      this._rollbackUndoLog(undoLog);
      throw err;
    }

    return this;
  }

  bidirIter(): IBidirectionalIterator<[K, V]> {
    return new MultiMapEntryIterator<K, V>(this);
  }

  reverseIter(): IBidirectionalIterator<[K, V]> {
    return new MultiMapReverseEntryIterator<K, V>(this);
  }

  keys(): IBidirectionalIterator<K> {
    return new MultiMapKeyIterator<K, V>(this);
  }

  reverseKeys(): IBidirectionalIterator<K> {
    return new MultiMapReverseKeyIterator<K, V>(this);
  }

  values(key: K): IBidirectionalIterator<V> {
    return new MultiMapValueIterator<K, V>(this, key);
  }

  reverseValues(key: K): IBidirectionalIterator<V> {
    return new MultiMapReverseValueIterator<K, V>(this, key);
  }

  allValues(): IBidirectionalIterator<V> {
    return new MultiMapAllValueIterator<K, V>(this);
  }

  reverseAllValues(): IBidirectionalIterator<V> {
    return new MultiMapReverseAllValueIterator<K, V>(this);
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
    return _createSlicePipeline(() => this.bidirIter(), this._size, start, end);
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return this.bidirIter();
  }

  get [Symbol.toStringTag](): string {
    return 'MultiMap';
  }

  clone(): MultiMap<K, V> {
    const copy = new MultiMap<K, V>();
    let currBucket = this._headBucket;

    while (currBucket !== null) {
      const clonedBucket = copy._allocBucket(currBucket.key);
      copy._buckets.set(currBucket.key, clonedBucket);
      copy._appendBucket(clonedBucket);

      if (currBucket.size === 1) {
        const srcHead = currBucket.head;
        if (srcHead !== null) {
          const clonedNode = copy._allocNode(srcHead.value);
          clonedBucket.head = clonedNode;
          clonedBucket.tail = clonedNode;
          clonedBucket.size = 1;
        }
      } else {
        const clonedMap = copy._allocMap();
        clonedBucket.map = clonedMap;
        let currNode = currBucket.head;
        let count = 0;

        while (currNode !== null) {
          const clonedNode = copy._allocNode(currNode.value);
          clonedMap.set(currNode.value, clonedNode);
          copy._appendValueNode(clonedBucket, clonedNode);
          count++;
          currNode = currNode.next;
        }

        clonedBucket.size = count;
      }

      currBucket = currBucket.nextBucket;
    }

    copy._size = this._size;
    return copy;
  }

  toArray(): [K, V][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<[K, V]>(size);
    let currBucket = this._headBucket;
    let i = 0;

    while (currBucket !== null) {
      const key = currBucket.key;
      let currNode = currBucket.head;
      while (currNode !== null) {
        result[i++] = [key, currNode.value];
        currNode = currNode.next;
      }
      currBucket = currBucket.nextBucket;
    }

    return result;
  }

  toMap(): Map<K, V[]> {
    const result = new Map<K, V[]>();
    let currBucket = this._headBucket;

    while (currBucket !== null) {
      const arr = new Array<V>(currBucket.size);
      let currNode = currBucket.head;
      let i = 0;
      while (currNode !== null) {
        arr[i++] = currNode.value;
        currNode = currNode.next;
      }
      result.set(currBucket.key, arr);
      currBucket = currBucket.nextBucket;
    }

    return result;
  }

  toString(): string {
    const size = this._size;
    if (size === 0) {
      return 'MultiMap(0) {}';
    }

    let items = '';
    let currBucket = this._headBucket;
    let firstBucket = true;

    while (currBucket !== null) {
      if (!firstBucket) {
        items += ', ';
      }
      firstBucket = false;

      const k = typeof currBucket.key === 'string' ? `'${currBucket.key}'` : String(currBucket.key);
      let vals = '';
      let currNode = currBucket.head;
      let firstVal = true;

      while (currNode !== null) {
        if (!firstVal) {
          vals += ', ';
        }
        firstVal = false;
        vals += typeof currNode.value === 'string' ? `'${currNode.value}'` : String(currNode.value);
        currNode = currNode.next;
      }

      items += `${k} => [${vals}]`;
      currBucket = currBucket.nextBucket;
    }

    return `MultiMap(${size}) { ${items} }`;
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

  static from<K, V>(iterable: Iterable<readonly [K, V]>): MultiMap<K, V>;
  static from<T, K, V>(
    iterable: Iterable<T>,
    mapFn: (item: T, index: number) => readonly [K, V]
  ): MultiMap<K, V>;
  static from<T, K, V>(
    iterable: Iterable<T>,
    mapFn?: (item: T, index: number) => readonly [K, V]
  ): MultiMap<K, V> {
    const result = new MultiMap<K, V>();

    if (mapFn === undefined) {
      result.extend(iterable as Iterable<readonly [K, V]>);
    } else {
      let index = 0;
      for (const item of iterable) {
        const entry = mapFn(item, index++);
        result.set(entry[0], entry[1]);
      }
    }

    return result;
  }

  static of<K, V>(...entries: readonly [K, V][]): MultiMap<K, V> {
    const result = new MultiMap<K, V>();
    if (entries.length > 0) {
      result.extend(entries);
    }
    return result;
  }

  static isMultiMap<K = unknown, V = unknown>(value: unknown): value is IMultiMap<K, V> {
    if (typeof value !== 'object' || value === null) {
      return false;
    }
    const candidate = value as IMultiMap<K, V>;
    return (
      typeof candidate.hasKey === 'function' &&
      typeof candidate.hasEntry === 'function' &&
      typeof candidate.deleteKey === 'function' &&
      typeof candidate.deleteAll === 'function' &&
      typeof candidate.bidirIter === 'function'
    );
  }

  static isNullOrEmpty<K, V>(value: IMultiMap<K, V> | null | undefined): value is null | undefined;
  static isNullOrEmpty(value: unknown): value is null | undefined;
  static isNullOrEmpty(value: unknown): boolean {
    return !MultiMap.isMultiMap(value) || value.isEmpty;
  }

  private _rollbackUndoLog(undoLog: unknown[]): void {
    for (let i = undoLog.length - 2; i >= 0; i -= 2) {
      const bucket = undoLog[i] as IMultiMapBucket<K, V>;
      const node = undoLog[i + 1] as IMultiMapValueNode<V>;

      if (bucket.map !== null) {
        bucket.map.delete(node.value);
      }

      this._unlinkValueNode(bucket, node);
      this._freeNode(node);
      bucket.size--;
      this._size--;

      if (bucket.size === 0) {
        this._destroyEmptyBucket(bucket);
      }
    }
  }

  private _addToBucket(bucket: IMultiMapBucket<K, V>, value: V): IMultiMapValueNode<V> | null {
    if (bucket.size === 0) {
      const node = this._allocNode(value);
      bucket.head = node;
      bucket.tail = node;
      bucket.size = 1;
      return node;
    }

    if (bucket.map === null) {
      const first = bucket.head;
      if (first !== null && _sameValueZero(first.value, value)) {
        return null;
      }

      const map = this._allocMap();
      if (first !== null) {
        map.set(first.value, first);
      }

      const node = this._allocNode(value);
      map.set(value, node);
      bucket.map = map;
      this._appendValueNode(bucket, node);
      bucket.size = 2;
      return node;
    }

    if (bucket.map.has(value)) {
      return null;
    }

    const node = this._allocNode(value);
    bucket.map.set(value, node);
    this._appendValueNode(bucket, node);
    bucket.size++;
    return node;
  }

  private _destroyEmptyBucket(bucket: IMultiMapBucket<K, V>): void {
    this._buckets.delete(bucket.key);
    this._unlinkBucket(bucket);
    if (bucket.map !== null) {
      this._freeMap(bucket.map);
      bucket.map = null;
    }
    this._freeBucket(bucket);
  }

  private _appendBucket(bucket: IMultiMapBucket<K, V>): void {
    const tail = this._tailBucket;
    bucket.prevBucket = tail;
    bucket.nextBucket = null;

    if (tail !== null) {
      tail.nextBucket = bucket;
    } else {
      this._headBucket = bucket;
    }

    this._tailBucket = bucket;
  }

  private _unlinkBucket(bucket: IMultiMapBucket<K, V>): void {
    const prev = bucket.prevBucket;
    const next = bucket.nextBucket;

    if (prev !== null) {
      prev.nextBucket = next;
    } else {
      this._headBucket = next;
    }

    if (next !== null) {
      next.prevBucket = prev;
    } else {
      this._tailBucket = prev;
    }

    bucket.prevBucket = null;
    bucket.nextBucket = null;
  }

  private _appendValueNode(bucket: IMultiMapBucket<K, V>, node: IMultiMapValueNode<V>): void {
    const tail = bucket.tail;
    node.prev = tail;
    node.next = null;

    if (tail !== null) {
      tail.next = node;
    } else {
      bucket.head = node;
    }

    bucket.tail = node;
  }

  private _unlinkValueNode(bucket: IMultiMapBucket<K, V>, node: IMultiMapValueNode<V>): void {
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

  private _allocNode(value: V): IMultiMapValueNode<V> {
    const node = this._freeNodes;
    if (node !== null) {
      this._freeNodes = node.next;
      this._freeNodeCount--;
      node.value = value;
      node.next = null;
      node.prev = null;
      return node;
    }
    return {
      value,
      next: null,
      prev: null
    };
  }

  private _freeNode(node: IMultiMapValueNode<V>): void {
    node.value = undefined as unknown as V;
    node.prev = null;

    if (this._freeNodeCount < MAX_FREE_NODES) {
      node.next = this._freeNodes;
      this._freeNodes = node;
      this._freeNodeCount++;
    } else {
      node.next = null;
    }
  }

  private _freeNodeChain(head: IMultiMapValueNode<V> | null): void {
    let curr = head;
    while (curr !== null) {
      const next = curr.next;
      this._freeNode(curr);
      curr = next;
    }
  }

  private _allocBucket(key: K): IMultiMapBucket<K, V> {
    const bucket = this._freeBuckets;
    if (bucket !== null) {
      this._freeBuckets = bucket.nextBucket;
      this._freeBucketCount--;
      bucket.key = key;
      bucket.size = 0;
      bucket.head = null;
      bucket.tail = null;
      bucket.map = null;
      bucket.nextBucket = null;
      bucket.prevBucket = null;
      return bucket;
    }
    return {
      key,
      size: 0,
      head: null,
      tail: null,
      map: null,
      nextBucket: null,
      prevBucket: null
    };
  }

  private _freeBucket(bucket: IMultiMapBucket<K, V>): void {
    bucket.key = undefined as unknown as K;
    bucket.size = 0;
    bucket.head = null;
    bucket.tail = null;
    bucket.map = null;
    bucket.prevBucket = null;

    if (this._freeBucketCount < MAX_FREE_BUCKETS) {
      bucket.nextBucket = this._freeBuckets;
      this._freeBuckets = bucket;
      this._freeBucketCount++;
    } else {
      bucket.nextBucket = null;
    }
  }

  private _allocMap(): Map<V, IMultiMapValueNode<V>> {
    const recycled = this._freeMaps.pop();
    if (recycled !== undefined) {
      return recycled;
    }
    return new Map<V, IMultiMapValueNode<V>>();
  }

  private _freeMap(map: Map<V, IMultiMapValueNode<V>>): void {
    map.clear();
    if (this._freeMaps.length < MAX_FREE_MAPS) {
      this._freeMaps.push(map);
    }
  }
}

/**
 * Normalizes slice bounds and constructs a lazy slice pipeline over a bidirectional entry iterator.
 */
function _createSlicePipeline<T>(
  sourceFactory: () => IBidirectionalIterator<T>,
  len: number,
  start?: number,
  end?: number
): ILazyPipeline<T, IBidirectionalIterator<T>> {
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

  return new StdLazyPipeline<T, IBidirectionalIterator<T>>(
    sourceFactory,
    operators,
    false
  );
}