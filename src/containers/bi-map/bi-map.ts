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
import type { IBiMap } from './interfaces';
import {
  BiMapEntryIterator,
  BiMapInverseEntryIterator,
  BiMapInverseReverseEntryIterator,
  BiMapKeyIterator,
  BiMapReverseEntryIterator,
  BiMapReverseKeyIterator,
  BiMapReverseValueIterator,
  BiMapValueIterator
} from './iterators';
import type { IBiMapListView, IBiMapNode } from './iterators';

const MAX_FREE_NODES = 4096;

const enum UndoOp {
  Added = 0,
  UpdatedValue = 1,
  UpdatedKey = 2,
  Removed = 3
}

/**
 * Insertion-ordered bidirectional associative map maintaining a strict 1:1 bijection
 * between keys (`K`) and values (`V`).
 * Backed by dual native `Map` indices and a shared monomorphic doubly-linked list
 * for O(1) lookup in both directions, O(1) bidirectional traversal, and O(1) reordering.
 */
export class BiMap<K, V> implements IBiMap<K, V>, IBiMapListView<K, V> {
  /** @internal */
  private _freeList: IBiMapNode<K, V> | null;
  /** @internal */
  private _freeCount: number;
  private readonly _forward: Map<K, IBiMapNode<K, V>>;
  private readonly _backward: Map<V, IBiMapNode<K, V>>;
  /** @internal */
  _head: IBiMapNode<K, V> | null;
  /** @internal */
  _tail: IBiMapNode<K, V> | null;
  /** @internal */
  _size: number;
  private _inverse: IBiMap<V, K> | null;

  constructor(iterable?: Iterable<readonly [K, V]>) {
    this._freeList = null;
    this._freeCount = 0;
    this._forward = new Map<K, IBiMapNode<K, V>>();
    this._backward = new Map<V, IBiMapNode<K, V>>();
    this._head = null;
    this._tail = null;
    this._size = 0;
    this._inverse = null;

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

  get inverse(): IBiMap<V, K> {
    let inv = this._inverse;
    if (inv === null) {
      inv = new BiMapInverseView<K, V>(this);
      this._inverse = inv;
    }
    return inv;
  }

  get(key: K): V | undefined {
    const node = this._forward.get(key);
    return node !== undefined ? node.value : undefined;
  }

  has(key: K): boolean {
    return this._forward.has(key);
  }

  getKey(value: V): K | undefined {
    const node = this._backward.get(value);
    return node !== undefined ? node.key : undefined;
  }

  hasValue(value: V): boolean {
    return this._backward.has(value);
  }

  set(key: K, value: V): this {
    const existingByKey = this._forward.get(key);
    const existingByVal = this._backward.get(value);

    if (existingByKey !== undefined && existingByKey === existingByVal) {
      return this;
    }

    if (existingByVal !== undefined) {
      this._forward.delete(existingByVal.key);
      this._backward.delete(value);
      this._unlinkNode(existingByVal);
      this._freeNode(existingByVal);
      this._size--;
    }

    if (existingByKey !== undefined) {
      this._backward.delete(existingByKey.value);
      existingByKey.value = value;
      this._backward.set(value, existingByKey);
      return this;
    }

    const node = this._allocNode(key, value);
    this._forward.set(key, node);
    this._backward.set(value, node);
    this._appendNode(node);
    this._size++;
    return this;
  }

  trySet(key: K, value: V): boolean {
    if (this._forward.has(key) || this._backward.has(value)) {
      return false;
    }

    const node = this._allocNode(key, value);
    this._forward.set(key, node);
    this._backward.set(value, node);
    this._appendNode(node);
    this._size++;
    return true;
  }


  delete(key: K): boolean {
    const node = this._forward.get(key);
    if (node === undefined) {
      return false;
    }

    this._forward.delete(key);
    this._backward.delete(node.value);
    this._unlinkNode(node);
    this._freeNode(node);
    this._size--;
    return true;
  }

  deleteByValue(value: V): boolean {
    const node = this._backward.get(value);
    if (node === undefined) {
      return false;
    }

    this._forward.delete(node.key);
    this._backward.delete(value);
    this._unlinkNode(node);
    this._freeNode(node);
    this._size--;
    return true;
  }

  popFront(): [K, V] | undefined {
    const head = this._head;
    if (head === null) {
      return undefined;
    }

    const entry: [K, V] = [head.key, head.value];
    this._forward.delete(head.key);
    this._backward.delete(head.value);
    this._unlinkNode(head);
    this._freeNode(head);
    this._size--;
    return entry;
  }

  popBack(): [K, V] | undefined {
    const tail = this._tail;
    if (tail === null) {
      return undefined;
    }

    const entry: [K, V] = [tail.key, tail.value];
    this._forward.delete(tail.key);
    this._backward.delete(tail.value);
    this._unlinkNode(tail);
    this._freeNode(tail);
    this._size--;
    return entry;
  }


  moveToFront(key: K): boolean {
    const node = this._forward.get(key);
    if (node === undefined) {
      return false;
    }

    if (node !== this._head) {
      this._unlinkNode(node);
      this._prependNode(node);
    }

    return true;
  }

  moveToBack(key: K): boolean {
    const node = this._forward.get(key);
    if (node === undefined) {
      return false;
    }

    if (node !== this._tail) {
      this._unlinkNode(node);
      this._appendNode(node);
    }

    return true;
  }

  clear(): void {
    let curr = this._head;
    while (curr !== null) {
      const next = curr.next;
      this._freeNode(curr);
      curr = next;
    }

    this._forward.clear();
    this._backward.clear();
    this._head = null;
    this._tail = null;
    this._size = 0;
  }

  extend(source: Iterable<readonly [K, V]>): this {
    const undoLog: unknown[] = [];

    try {
      for (const entry of source) {
        const key = entry[0];
        const value = entry[1];

        const existingByKey = this._forward.get(key);
        const existingByVal = this._backward.get(value);

        if (existingByKey !== undefined && existingByKey === existingByVal) {
          continue;
        }

        if (existingByVal !== undefined) {
          const prevBeforeUnlink = existingByVal.prev;
          this._forward.delete(existingByVal.key);
          this._backward.delete(value);
          this._unlinkNode(existingByVal);
          this._size--;
          undoLog.push(UndoOp.Removed, existingByVal, prevBeforeUnlink);
        }

        if (existingByKey !== undefined) {
          const oldValue = existingByKey.value;
          this._backward.delete(oldValue);
          existingByKey.value = value;
          this._backward.set(value, existingByKey);
          undoLog.push(UndoOp.UpdatedValue, existingByKey, oldValue);
        } else {
          const node = this._allocNode(key, value);
          this._forward.set(key, node);
          this._backward.set(value, node);
          this._appendNode(node);
          this._size++;
          undoLog.push(UndoOp.Added, node, null);
        }
      }
    } catch (err) {
      this._rollbackUndoLog(undoLog);
      throw err;
    }

    for (let i = 0; i < undoLog.length; i += 3) {
      if (undoLog[i] === UndoOp.Removed) {
        this._freeNode(undoLog[i + 1] as IBiMapNode<K, V>);
      }
    }

    return this;
  }


  bidirIter(): IBidirectionalIterator<[K, V]> {
    return new BiMapEntryIterator<K, V>(this);
  }

  reverseIter(): IBidirectionalIterator<[K, V]> {
    return new BiMapReverseEntryIterator<K, V>(this);
  }

  keys(): IBidirectionalIterator<K> {
    return new BiMapKeyIterator<K, V>(this);
  }

  reverseKeys(): IBidirectionalIterator<K> {
    return new BiMapReverseKeyIterator<K, V>(this);
  }

  values(): IBidirectionalIterator<V> {
    return new BiMapValueIterator<K, V>(this);
  }

  reverseValues(): IBidirectionalIterator<V> {
    return new BiMapReverseValueIterator<K, V>(this);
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
    return 'BiMap';
  }

  clone(): BiMap<K, V> {
    const copy = new BiMap<K, V>();
    const size = this._size;
    if (size === 0) {
      return copy;
    }

    const fwd = copy._forward;
    const bwd = copy._backward;
    let curr = this._head;
    let prevCopy: IBiMapNode<K, V> | null = null;

    while (curr !== null) {
      const k = curr.key;
      const v = curr.value;
      const node: IBiMapNode<K, V> = {
        key: k,
        value: v,
        next: null,
        prev: prevCopy
      };

      if (prevCopy !== null) {
        prevCopy.next = node;
      } else {
        copy._head = node;
      }
      prevCopy = node;

      fwd.set(k, node);
      bwd.set(v, node);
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
      return 'BiMap(0) {}';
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
      items += `${k} <=> ${v}`;
      curr = curr.next;
    }

    return `BiMap(${size}) { ${items} }`;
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

  static from<K, V>(iterable: Iterable<readonly [K, V]>): BiMap<K, V>;
  static from<T, K, V>(
    iterable: Iterable<T>,
    mapFn: (item: T, index: number) => readonly [K, V]
  ): BiMap<K, V>;
  static from<T, K, V>(
    iterable: Iterable<T>,
    mapFn?: (item: T, index: number) => readonly [K, V]
  ): BiMap<K, V> {
    const result = new BiMap<K, V>();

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

  static of<K, V>(...entries: readonly [K, V][]): BiMap<K, V> {
    const result = new BiMap<K, V>();
    if (entries.length > 0) {
      result.extend(entries);
    }
    return result;
  }

  static isBiMap<K = unknown, V = unknown>(value: unknown): value is IBiMap<K, V> {
    if (typeof value !== 'object' || value === null) {
      return false;
    }
    const candidate = value as IBiMap<K, V>;
    return (
      typeof candidate.getKey === 'function' &&
      typeof candidate.hasValue === 'function' &&
      typeof candidate.deleteByValue === 'function' &&
      candidate.inverse !== undefined
    );
  }


  static isNullOrEmpty<K, V>(value: IBiMap<K, V> | null | undefined): value is null | undefined;
  static isNullOrEmpty(value: unknown): value is null | undefined;
  static isNullOrEmpty(value: unknown): boolean {
    return !BiMap.isBiMap(value) || value.isEmpty;
  }

  /** @internal */
  /** @internal */
  _setInverse(value: V, key: K): void {
    const existingByVal = this._backward.get(value);
    const existingByKey = this._forward.get(key);

    if (existingByVal !== undefined && existingByVal === existingByKey) {
      return;
    }

    if (existingByKey !== undefined) {
      this._forward.delete(key);
      this._backward.delete(existingByKey.value);
      this._unlinkNode(existingByKey);
      this._freeNode(existingByKey);
      this._size--;
    }

    if (existingByVal !== undefined) {
      this._forward.delete(existingByVal.key);
      existingByVal.key = key;
      this._forward.set(key, existingByVal);
      return;
    }

    const node = this._allocNode(key, value);
    this._forward.set(key, node);
    this._backward.set(value, node);
    this._appendNode(node);
    this._size++;
  }

  /** @internal */
  _trySetInverse(value: V, key: K): boolean {
    if (this._backward.has(value) || this._forward.has(key)) {
      return false;
    }

    const node = this._allocNode(key, value);
    this._forward.set(key, node);
    this._backward.set(value, node);
    this._appendNode(node);
    this._size++;
    return true;
  }

  /** @internal */
  _popFrontInverse(): [V, K] | undefined {
    const head = this._head;
    if (head === null) {
      return undefined;
    }

    const entry: [V, K] = [head.value, head.key];
    this._forward.delete(head.key);
    this._backward.delete(head.value);
    this._unlinkNode(head);
    this._freeNode(head);
    this._size--;
    return entry;
  }

  /** @internal */
  _popBackInverse(): [V, K] | undefined {
    const tail = this._tail;
    if (tail === null) {
      return undefined;
    }

    const entry: [V, K] = [tail.value, tail.key];
    this._forward.delete(tail.key);
    this._backward.delete(tail.value);
    this._unlinkNode(tail);
    this._freeNode(tail);
    this._size--;
    return entry;
  }

  /** @internal */
  _moveToFrontByValue(value: V): boolean {
    const node = this._backward.get(value);
    if (node === undefined) {
      return false;
    }

    if (node !== this._head) {
      this._unlinkNode(node);
      this._prependNode(node);
    }

    return true;
  }

  /** @internal */
  _moveToBackByValue(value: V): boolean {
    const node = this._backward.get(value);
    if (node === undefined) {
      return false;
    }

    if (node !== this._tail) {
      this._unlinkNode(node);
      this._appendNode(node);
    }

    return true;
  }

  /** @internal */
  /** @internal */
  _extendInverse(source: Iterable<readonly [V, K]>): void {
    const undoLog: unknown[] = [];

    try {
      for (const entry of source) {
        const value = entry[0];
        const key = entry[1];

        const existingByVal = this._backward.get(value);
        const existingByKey = this._forward.get(key);

        if (existingByVal !== undefined && existingByVal === existingByKey) {
          continue;
        }

        if (existingByKey !== undefined) {
          const prevBeforeUnlink = existingByKey.prev;
          this._forward.delete(key);
          this._backward.delete(existingByKey.value);
          this._unlinkNode(existingByKey);
          this._size--;
          undoLog.push(UndoOp.Removed, existingByKey, prevBeforeUnlink);
        }

        if (existingByVal !== undefined) {
          const oldKey = existingByVal.key;
          this._forward.delete(oldKey);
          existingByVal.key = key;
          this._forward.set(key, existingByVal);
          undoLog.push(UndoOp.UpdatedKey, existingByVal, oldKey);
        } else {
          const node = this._allocNode(key, value);
          this._forward.set(key, node);
          this._backward.set(value, node);
          this._appendNode(node);
          this._size++;
          undoLog.push(UndoOp.Added, node, null);
        }
      }
    } catch (err) {
      this._rollbackUndoLog(undoLog);
      throw err;
    }

    for (let i = 0; i < undoLog.length; i += 3) {
      if (undoLog[i] === UndoOp.Removed) {
        this._freeNode(undoLog[i + 1] as IBiMapNode<K, V>);
      }
    }
  }

  private _rollbackUndoLog(undoLog: unknown[]): void {
    for (let i = undoLog.length - 3; i >= 0; i -= 3) {
      const op = undoLog[i] as UndoOp;
      const node = undoLog[i + 1] as IBiMapNode<K, V>;

      if (op === UndoOp.Added) {
        this._forward.delete(node.key);
        this._backward.delete(node.value);
        this._unlinkNode(node);
        this._freeNode(node);
        this._size--;
      } else if (op === UndoOp.UpdatedValue) {
        const oldValue = undoLog[i + 2] as V;
        this._backward.delete(node.value);
        node.value = oldValue;
        this._backward.set(oldValue, node);
      } else if (op === UndoOp.UpdatedKey) {
        const oldKey = undoLog[i + 2] as K;
        this._forward.delete(node.key);
        node.key = oldKey;
        this._forward.set(oldKey, node);
      } else {
        const prevBeforeUnlink = undoLog[i + 2] as IBiMapNode<K, V> | null;
        this._forward.set(node.key, node);
        this._backward.set(node.value, node);
        this._restoreNodeAfter(node, prevBeforeUnlink);
        this._size++;
      }
    }
  }

  private _prependNode(node: IBiMapNode<K, V>): void {
    const oldHead = this._head;
    node.prev = null;
    node.next = oldHead;

    if (oldHead !== null) {
      oldHead.prev = node;
    } else {
      this._tail = node;
    }

    this._head = node;
  }

  private _appendNode(node: IBiMapNode<K, V>): void {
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

  private _restoreNodeAfter(node: IBiMapNode<K, V>, prev: IBiMapNode<K, V> | null): void {
    if (prev === null) {
      this._prependNode(node);
      return;
    }

    const next = prev.next;
    node.prev = prev;
    node.next = next;
    prev.next = node;

    if (next !== null) {
      next.prev = node;
    } else {
      this._tail = node;
    }
  }

  private _unlinkNode(node: IBiMapNode<K, V>): void {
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

  private _allocNode(key: K, value: V): IBiMapNode<K, V> {
    const node = this._freeList;
    if (node !== null) {
      this._freeList = node.next;
      this._freeCount--;
      node.key = key;
      node.value = value;
      node.next = null;
      node.prev = null;
      return node;
    }
    return {
      key,
      value,
      next: null,
      prev: null
    };
  }

  private _freeNode(node: IBiMapNode<K, V>): void {
    node.key = undefined as unknown as K;
    node.value = undefined as unknown as V;
    node.prev = null;

    if (this._freeCount < MAX_FREE_NODES) {
      node.next = this._freeList;
      this._freeList = node;
      this._freeCount++;
    } else {
      node.next = null;
    }
  }

}

/**
 * Live inverse view over a parent `BiMap<K, V>` presenting keys and values swapped (`IBiMap<V, K>`).
 * All reads and mutations operate directly on the parent's hash indices and linked list in O(1) time.
 */
class BiMapInverseView<K, V> implements IBiMap<V, K> {
  private readonly _origin: BiMap<K, V>;

  constructor(origin: BiMap<K, V>) {
    this._origin = origin;
  }

  get size(): number {
    return this._origin._size;
  }

  get isEmpty(): boolean {
    return this._origin._size === 0;
  }

  get front(): [V, K] | undefined {
    const head = this._origin._head;
    return head !== null ? [head.value, head.key] : undefined;
  }

  get back(): [V, K] | undefined {
    const tail = this._origin._tail;
    return tail !== null ? [tail.value, tail.key] : undefined;
  }

  get frontKey(): V | undefined {
    const head = this._origin._head;
    return head !== null ? head.value : undefined;
  }

  get frontValue(): K | undefined {
    const head = this._origin._head;
    return head !== null ? head.key : undefined;
  }

  get backKey(): V | undefined {
    const tail = this._origin._tail;
    return tail !== null ? tail.value : undefined;
  }

  get backValue(): K | undefined {
    const tail = this._origin._tail;
    return tail !== null ? tail.key : undefined;
  }

  get inverse(): IBiMap<K, V> {
    return this._origin;
  }

  get(key: V): K | undefined {
    return this._origin.getKey(key);
  }

  has(key: V): boolean {
    return this._origin.hasValue(key);
  }

  getKey(value: K): V | undefined {
    return this._origin.get(value);
  }

  hasValue(value: K): boolean {
    return this._origin.has(value);
  }

  set(key: V, value: K): this {
    this._origin._setInverse(key, value);
    return this;
  }

  trySet(key: V, value: K): boolean {
    return this._origin._trySetInverse(key, value);
  }

  delete(key: V): boolean {
    return this._origin.deleteByValue(key);
  }

  deleteByValue(value: K): boolean {
    return this._origin.delete(value);
  }

  popFront(): [V, K] | undefined {
    return this._origin._popFrontInverse();
  }

  popBack(): [V, K] | undefined {
    return this._origin._popBackInverse();
  }

  moveToFront(key: V): boolean {
    return this._origin._moveToFrontByValue(key);
  }

  moveToBack(key: V): boolean {
    return this._origin._moveToBackByValue(key);
  }

  clear(): void {
    this._origin.clear();
  }

  extend(source: Iterable<readonly [V, K]>): this {
    this._origin._extendInverse(source);
    return this;
  }

  bidirIter(): IBidirectionalIterator<[V, K]> {
    return new BiMapInverseEntryIterator<K, V>(this._origin);
  }

  reverseIter(): IBidirectionalIterator<[V, K]> {
    return new BiMapInverseReverseEntryIterator<K, V>(this._origin);
  }

  keys(): IBidirectionalIterator<V> {
    return new BiMapValueIterator<K, V>(this._origin);
  }

  reverseKeys(): IBidirectionalIterator<V> {
    return new BiMapReverseValueIterator<K, V>(this._origin);
  }

  values(): IBidirectionalIterator<K> {
    return new BiMapKeyIterator<K, V>(this._origin);
  }

  reverseValues(): IBidirectionalIterator<K> {
    return new BiMapReverseKeyIterator<K, V>(this._origin);
  }

  map<U>(callback: (entry: [V, K], index: number) => U): ILazyPipeline<U, IBidirectionalIterator<U>> {
    return new StdLazyPipeline<U, IBidirectionalIterator<U>>(
      () => this.bidirIter(),
      [{ type: 'map', fn: callback as PipelineFn, n: 0 }],
      false
    );
  }

  filter<S extends [V, K]>(predicate: (entry: [V, K], index: number) => entry is S): ILazyPipeline<S, IForwardIterator<S>>;
  filter(predicate: (entry: [V, K], index: number) => boolean): ILazyPipeline<[V, K], IForwardIterator<[V, K]>>;
  filter<S extends [V, K] = [V, K]>(predicate: (entry: [V, K], index: number) => boolean): ILazyPipeline<S, IForwardIterator<S>> {
    return new StdLazyPipeline<S, IForwardIterator<S>>(
      () => this.bidirIter(),
      [{ type: 'filter', fn: predicate as PipelinePredicate, n: 0 }],
      true
    );
  }

  slice(start?: number, end?: number): ILazyPipeline<[V, K], IBidirectionalIterator<[V, K]>> {
    return _createSlicePipeline(() => this.bidirIter(), this._origin._size, start, end);
  }

  [Symbol.iterator](): Iterator<[V, K]> {
    return this.bidirIter();
  }

  get [Symbol.toStringTag](): string {
    return 'BiMapInverse';
  }

  clone(): BiMap<V, K> {
    const copy = new BiMap<V, K>();
    let curr = this._origin._head;
    while (curr !== null) {
      copy.set(curr.value, curr.key);
      curr = curr.next;
    }
    return copy;
  }

  toArray(): [V, K][] {
    const size = this._origin._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<[V, K]>(size);
    let curr = this._origin._head;
    let i = 0;

    while (curr !== null) {
      result[i++] = [curr.value, curr.key];
      curr = curr.next;
    }

    return result;
  }

  toMap(): Map<V, K> {
    const result = new Map<V, K>();
    let curr = this._origin._head;

    while (curr !== null) {
      result.set(curr.value, curr.key);
      curr = curr.next;
    }

    return result;
  }

  toString(): string {
    const size = this._origin._size;
    if (size === 0) {
      return 'BiMapInverse(0) {}';
    }

    let items = '';
    let curr = this._origin._head;
    let first = true;

    while (curr !== null) {
      if (!first) {
        items += ', ';
      }
      first = false;
      const k = typeof curr.value === 'string' ? `'${curr.value}'` : String(curr.value);
      const v = typeof curr.key === 'string' ? `'${curr.key}'` : String(curr.key);
      items += `${k} <=> ${v}`;
      curr = curr.next;
    }

    return `BiMapInverse(${size}) { ${items} }`;
  }

  toJSON(): [V, K][] {
    return this.toArray();
  }

  valueOf(): [V, K][] {
    return this.toArray();
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return this.toString();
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