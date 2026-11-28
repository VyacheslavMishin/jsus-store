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
import type { IStdSet } from './interfaces';
import { StdSetIterator, StdSetReverseIterator } from './iterators';
import type { ISetListView } from './iterators';

/**
 * Insertion-ordered unique value collection backed by a native `Map` and a monomorphic doubly-linked list.
 * Provides O(1) membership lookup, O(1) bidirectional traversal, and O(1) boundary eviction / reordering.
 */
export class StdSet<T> implements IStdSet<T>, ISetListView<T> {
  private readonly _map: Map<T, ICollectionNode<T, undefined>>;
  /** @internal */
  _head: ICollectionNode<T, undefined> | null;
  /** @internal */
  _tail: ICollectionNode<T, undefined> | null;
  /** @internal */
  _size: number;

  constructor(iterable?: Iterable<T>) {
    this._map = new Map<T, ICollectionNode<T, undefined>>();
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

  get front(): T | undefined {
    const head = this._head;
    return head !== null ? head.key : undefined;
  }

  get back(): T | undefined {
    const tail = this._tail;
    return tail !== null ? tail.key : undefined;
  }

  has(value: T): boolean {
    return this._map.has(value);
  }

  add(value: T): this {
    if (this._map.has(value)) {
      return this;
    }

    const node = _createSetNode(value);
    this._map.set(value, node);
    this._appendNode(node);
    this._size++;
    return this;
  }

  delete(value: T): boolean {
    const node = this._map.get(value);
    if (node === undefined) {
      return false;
    }

    this._map.delete(value);
    this._unlinkNode(node);
    this._size--;
    return true;
  }

  popFront(): T | undefined {
    const head = this._head;
    if (head === null) {
      return undefined;
    }

    const value = head.key;
    this._map.delete(value);
    this._unlinkNode(head);
    this._size--;
    return value;
  }

  popBack(): T | undefined {
    const tail = this._tail;
    if (tail === null) {
      return undefined;
    }

    const value = tail.key;
    this._map.delete(value);
    this._unlinkNode(tail);
    this._size--;
    return value;
  }

  moveToFront(value: T): boolean {
    const node = this._map.get(value);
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

  moveToBack(value: T): boolean {
    const node = this._map.get(value);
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

  union(other: Iterable<T>): StdSet<T> {
    const result = new StdSet<T>();
    result.extend(this);
    result.extend(other);
    return result;
  }

  intersection(other: Iterable<T>): StdSet<T> {
    const result = new StdSet<T>();
    if (this._size === 0) {
      return result;
    }

    if (other instanceof StdSet || other instanceof Set) {
      if (other.size === 0) {
        return result;
      }

      if (this._size <= other.size) {
        let curr = this._head;
        while (curr !== null) {
          if (other.has(curr.key)) {
            result.add(curr.key);
          }
          curr = curr.next;
        }
      } else {
        for (const item of other) {
          if (this._map.has(item)) {
            result.add(item);
          }
        }
      }
      return result;
    }

    for (const item of other) {
      if (this._map.has(item)) {
        result.add(item);
      }
    }

    return result;
  }

  difference(other: Iterable<T>): StdSet<T> {
    const result = new StdSet<T>();
    if (this._size === 0) {
      return result;
    }

    if (other instanceof StdSet || other instanceof Set) {
      let curr = this._head;
      while (curr !== null) {
        if (!other.has(curr.key)) {
          result.add(curr.key);
        }
        curr = curr.next;
      }
      return result;
    }

    result.extend(this);
    for (const item of other) {
      result.delete(item);
    }
    return result;
  }

  symmetricDifference(other: Iterable<T>): StdSet<T> {
    const result = new StdSet<T>();
    result.extend(this);

    if (other instanceof StdSet || other instanceof Set) {
      for (const item of other) {
        if (result.has(item)) {
          result.delete(item);
        } else {
          result.add(item);
        }
      }
      return result;
    }

    const seen = new Set<T>();
    for (const item of other) {
      if (!seen.has(item)) {
        seen.add(item);
        if (result.has(item)) {
          result.delete(item);
        } else {
          result.add(item);
        }
      }
    }

    return result;
  }

  isSubsetOf(other: Iterable<T>): boolean {
    if (this._size === 0) {
      return true;
    }

    if (other instanceof StdSet || other instanceof Set) {
      if (this._size > other.size) {
        return false;
      }
      let curr = this._head;
      while (curr !== null) {
        if (!other.has(curr.key)) {
          return false;
        }
        curr = curr.next;
      }
      return true;
    }

    const otherSet = new Set<T>(other);
    if (this._size > otherSet.size) {
      return false;
    }
    let curr = this._head;
    while (curr !== null) {
      if (!otherSet.has(curr.key)) {
        return false;
      }
      curr = curr.next;
    }
    return true;
  }

  isSupersetOf(other: Iterable<T>): boolean {
    if ((other instanceof StdSet || other instanceof Set) && this._size < other.size) {
      return false;
    }

    for (const item of other) {
      if (!this._map.has(item)) {
        return false;
      }
    }
    return true;
  }

  isDisjointFrom(other: Iterable<T>): boolean {
    if (this._size === 0) {
      return true;
    }

    if (other instanceof StdSet || other instanceof Set) {
      if (other.size === 0) {
        return true;
      }
      if (this._size <= other.size) {
        let curr = this._head;
        while (curr !== null) {
          if (other.has(curr.key)) {
            return false;
          }
          curr = curr.next;
        }
      } else {
        for (const item of other) {
          if (this._map.has(item)) {
            return false;
          }
        }
      }
      return true;
    }

    for (const item of other) {
      if (this._map.has(item)) {
        return false;
      }
    }
    return true;
  }

  extend(source: Iterable<T>): this {
    const added: T[] = [];

    try {
      for (const item of source) {
        if (!this._map.has(item)) {
          const node = _createSetNode(item);
          this._map.set(item, node);
          this._appendNode(node);
          this._size++;
          added.push(item);
        }
      }
    } catch (err) {
      for (let i = added.length - 1; i >= 0; i--) {
        this.delete(added[i]);
      }
      throw err;
    }

    return this;
  }

  bidirIter(): IBidirectionalIterator<T> {
    return new StdSetIterator<T>(this);
  }

  reverseIter(): IBidirectionalIterator<T> {
    return new StdSetReverseIterator<T>(this);
  }

  map<U>(callback: (value: T, index: number) => U): ILazyPipeline<U, IBidirectionalIterator<U>> {
    return new StdLazyPipeline<U, IBidirectionalIterator<U>>(
      () => this.bidirIter(),
      [{ type: 'map', fn: callback as PipelineFn, n: 0 }],
      false
    );
  }

  filter<S extends T>(predicate: (value: T, index: number) => value is S): ILazyPipeline<S, IForwardIterator<S>>;
  filter(predicate: (value: T, index: number) => boolean): ILazyPipeline<T, IForwardIterator<T>>;
  filter<S extends T = T>(predicate: (value: T, index: number) => boolean): ILazyPipeline<S, IForwardIterator<S>> {
    return new StdLazyPipeline<S, IForwardIterator<S>>(
      () => this.bidirIter(),
      [{ type: 'filter', fn: predicate as PipelinePredicate, n: 0 }],
      true
    );
  }

  slice(start?: number, end?: number): ILazyPipeline<T, IBidirectionalIterator<T>> {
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

    return new StdLazyPipeline<T, IBidirectionalIterator<T>>(
      () => this.bidirIter(),
      operators,
      false
    );
  }

  [Symbol.iterator](): Iterator<T> {
    return this.bidirIter();
  }

  get [Symbol.toStringTag](): string {
    return 'StdSet';
  }

  clone(): StdSet<T> {
    const copy = new StdSet<T>();
    const size = this._size;
    if (size === 0) {
      return copy;
    }

    const map = copy._map;
    let curr = this._head;
    let prevCopy: ICollectionNode<T, undefined> | null = null;

    while (curr !== null) {
      const k = curr.key;
      const node: ICollectionNode<T, undefined> = {
        key: k,
        value: undefined,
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

  toArray(): T[] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<T>(size);
    let curr = this._head;
    let i = 0;

    while (curr !== null) {
      result[i++] = curr.key;
      curr = curr.next;
    }

    return result;
  }

  toSet(): Set<T> {
    const result = new Set<T>();
    let curr = this._head;

    while (curr !== null) {
      result.add(curr.key);
      curr = curr.next;
    }

    return result;
  }

  toString(): string {
    const size = this._size;
    if (size === 0) {
      return 'StdSet(0) {}';
    }

    let items = '';
    let curr = this._head;
    let first = true;

    while (curr !== null) {
      if (!first) {
        items += ', ';
      }
      first = false;
      items += typeof curr.key === 'string' ? `'${curr.key}'` : String(curr.key);
      curr = curr.next;
    }

    return `StdSet(${size}) { ${items} }`;
  }

  toJSON(): T[] {
    return this.toArray();
  }

  valueOf(): T[] {
    return this.toArray();
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return this.toString();
  }

  static from<T>(iterable: Iterable<T>): StdSet<T>;
  static from<T, U>(iterable: Iterable<T>, mapFn: (item: T, index: number) => U): StdSet<U>;
  static from<T, U = T>(
    iterable: Iterable<T>,
    mapFn?: (item: T, index: number) => U
  ): StdSet<U> {
    const result = new StdSet<U>();

    if (mapFn === undefined) {
      result.extend(iterable as Iterable<U>);
    } else {
      let index = 0;
      for (const item of iterable) {
        result.add(mapFn(item, index++));
      }
    }

    return result;
  }

  static of<T>(...items: T[]): StdSet<T> {
    const result = new StdSet<T>();
    if (items.length > 0) {
      result.extend(items);
    }
    return result;
  }

  static isStdSet<T = unknown>(value: unknown): value is StdSet<T> {
    return value instanceof StdSet;
  }

  static isNullOrEmpty<T>(value: StdSet<T> | null | undefined): value is null | undefined;
  static isNullOrEmpty(value: unknown): value is null | undefined;
  static isNullOrEmpty(value: unknown): boolean {
    return !StdSet.isStdSet(value) || value.isEmpty;
  }


  private _appendNode(node: ICollectionNode<T, undefined>): void {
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

  private _unlinkNode(node: ICollectionNode<T, undefined>): void {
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
 * Allocates a monomorphic 4-field node matching `StdMap` nodes to preserve a single V8 hidden class.
 */
function _createSetNode<T>(value: T): ICollectionNode<T, undefined> {
  return {
    key: value,
    value: undefined,
    next: null,
    prev: null
  };
}
