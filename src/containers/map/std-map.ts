import type {
  IBidirectionalIterator,
  ICollectionNode,
  IForwardIterator
} from '../../core';
import { StdLazyPipeline } from '../../pipeline';
import type {
  ILazyPipeline,
  OperatorNode,
  PipelineFn,
  PipelinePredicate
} from '../../pipeline';
import type { IStdMap } from './interfaces';
import {
  StdMapEntryIterator,
  StdMapKeyIterator,
  StdMapReverseEntryIterator,
  StdMapReverseKeyIterator,
  StdMapReverseValueIterator,
  StdMapValueIterator
} from './iterators';
import type { IMapListView } from './iterators';

/**
 * Insertion-ordered associative map backed by a native `Map` and a monomorphic doubly-linked list.
 * Provides O(1) lookup, O(1) bidirectional traversal, and O(1) boundary eviction / node reordering.
 */
export class StdMap<K, V> implements IStdMap<K, V>, IMapListView<K, V> {
  private readonly _map: Map<K, ICollectionNode<K, V>>;
  /** @internal */
  _head: ICollectionNode<K, V> | null;
  /** @internal */
  _tail: ICollectionNode<K, V> | null;
  /** @internal */
  _size: number;

  constructor(iterable?: Iterable<readonly [K, V]>) {
    this._map = new Map<K, ICollectionNode<K, V>>();
    this._head = null;
    this._tail = null;
    this._size = 0;

    if (iterable !== undefined) {
      this.extend(iterable);
    }
  }

  get size(): number {
    return this._size;
  }

  get isEmpty(): boolean {
    return this._size === 0;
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
    return node !== undefined ? node.value : undefined;
  }

  has(key: K): boolean {
    return this._map.has(key);
  }

  set(key: K, value: V): this {
    const existing = this._map.get(key);
    if (existing !== undefined) {
      existing.value = value;
      return this;
    }

    const node = _createNode(key, value);
    this._map.set(key, node);
    this._appendNode(node);
    this._size++;
    return this;
  }

  delete(key: K): boolean {
    const node = this._map.get(key);
    if (node === undefined) {
      return false;
    }

    this._map.delete(key);
    this._unlinkNode(node);
    this._size--;
    return true;
  }

  popFront(): [K, V] | undefined {
    const head = this._head;
    if (head === null) {
      return undefined;
    }

    const entry: [K, V] = [head.key, head.value];
    this._map.delete(head.key);
    this._unlinkNode(head);
    this._size--;
    return entry;
  }

  popBack(): [K, V] | undefined {
    const tail = this._tail;
    if (tail === null) {
      return undefined;
    }

    const entry: [K, V] = [tail.key, tail.value];
    this._map.delete(tail.key);
    this._unlinkNode(tail);
    this._size--;
    return entry;
  }

  moveToFront(key: K): boolean {
    const node = this._map.get(key);
    if (node === undefined) {
      return false;
    }

    if (node === this._head) {
      return true;
    }

    this._unlinkNode(node);
    const oldHead = this._head;
    node.prev = null;
    node.next = oldHead;

    if (oldHead !== null) {
      oldHead.prev = node;
    } else {
      this._tail = node;
    }

    this._head = node;
    return true;
  }

  moveToBack(key: K): boolean {
    const node = this._map.get(key);
    if (node === undefined) {
      return false;
    }

    if (node === this._tail) {
      return true;
    }

    this._unlinkNode(node);
    this._appendNode(node);
    return true;
  }

  clear(): void {
    let curr = this._head;
    while (curr !== null) {
      const next = curr.next;
      curr.prev = null;
      curr.next = null;
      curr = next;
    }

    this._map.clear();
    this._head = null;
    this._tail = null;
    this._size = 0;
  }

  extend(source: Iterable<readonly [K, V]>): this {
    const addedKeys: K[] = [];
    const updatedLog: unknown[] = [];

    try {
      for (const entry of source) {
        const key = entry[0];
        const value = entry[1];
        const existing = this._map.get(key);

        if (existing !== undefined) {
          updatedLog.push(key, existing.value);
          existing.value = value;
        } else {
          const node = _createNode(key, value);
          this._map.set(key, node);
          this._appendNode(node);
          this._size++;
          addedKeys.push(key);
        }
      }
    } catch (err) {
      for (let i = addedKeys.length - 1; i >= 0; i--) {
        this.delete(addedKeys[i]);
      }
      for (let i = updatedLog.length - 2; i >= 0; i -= 2) {
        const node = this._map.get(updatedLog[i] as K);
        if (node !== undefined) {
          node.value = updatedLog[i + 1] as V;
        }
      }
      throw err;
    }

    return this;
  }


  bidirIter(): IBidirectionalIterator<[K, V]> {
    return new StdMapEntryIterator<K, V>(this);
  }

  reverseIter(): IBidirectionalIterator<[K, V]> {
    return new StdMapReverseEntryIterator<K, V>(this);
  }

  keys(): IBidirectionalIterator<K> {
    return new StdMapKeyIterator<K, V>(this);
  }

  reverseKeys(): IBidirectionalIterator<K> {
    return new StdMapReverseKeyIterator<K, V>(this);
  }

  values(): IBidirectionalIterator<V> {
    return new StdMapValueIterator<K, V>(this);
  }

  reverseValues(): IBidirectionalIterator<V> {
    return new StdMapReverseValueIterator<K, V>(this);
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

  [Symbol.iterator](): Iterator<[K, V]> {
    return this.bidirIter();
  }

  get [Symbol.toStringTag](): string {
    return 'StdMap';
  }

  clone(): StdMap<K, V> {
    const copy = new StdMap<K, V>();
    const size = this._size;
    if (size === 0) {
      return copy;
    }

    const map = copy._map;
    let curr = this._head;
    let prevCopy: ICollectionNode<K, V> | null = null;

    while (curr !== null) {
      const k = curr.key;
      const node: ICollectionNode<K, V> = {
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
      return 'StdMap(0) {}';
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

    return `StdMap(${size}) { ${items} }`;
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

  static from<K, V>(iterable: Iterable<readonly [K, V]>): StdMap<K, V>;
  static from<T, K, V>(
    iterable: Iterable<T>,
    mapFn: (item: T, index: number) => readonly [K, V]
  ): StdMap<K, V>;
  static from<T, K, V>(
    iterable: Iterable<T>,
    mapFn?: (item: T, index: number) => readonly [K, V]
  ): StdMap<K, V> {
    const result = new StdMap<K, V>();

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

  static of<K, V>(...entries: readonly [K, V][]): StdMap<K, V> {
    const result = new StdMap<K, V>();
    if (entries.length > 0) {
      result.extend(entries);
    }
    return result;
  }

  static isStdMap<K = unknown, V = unknown>(value: unknown): value is StdMap<K, V> {
    return value instanceof StdMap;
  }

  static isNullOrEmpty<K, V>(value: StdMap<K, V> | null | undefined): value is null | undefined;
  static isNullOrEmpty(value: unknown): value is null | undefined;
  static isNullOrEmpty(value: unknown): boolean {
    return !StdMap.isStdMap(value) || value.isEmpty;
  }


  private _appendNode(node: ICollectionNode<K, V>): void {
    const tail = this._tail;
    node.prev = tail;
    node.next = null;

    if (tail !== null) {
      tail.next = node;
    } else {
      this._head = node;
    }

    this._tail = node;
  }

  private _unlinkNode(node: ICollectionNode<K, V>): void {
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


}

/**
 * Allocates a monomorphic doubly-linked list node with a fixed 4-field shape for V8 hidden class stability.
 */
function _createNode<K, V>(key: K, value: V): ICollectionNode<K, V> {
  return {
    key,
    value,
    next: null,
    prev: null
  };
}
