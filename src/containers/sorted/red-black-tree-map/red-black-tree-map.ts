// src/containers/sorted/red-black-tree-map/red-black-tree-map.ts

import { defaultComparator } from '../../../algorithms/sorting';
import type {
  Comparator,
  IBidirectionalIterator,
  IForwardIterator
} from '../../../core';
import {
  StdLazyPipeline,
  type ILazyPipeline,
  type OperatorNode,
  type PipelineFn,
  type PipelinePredicate
} from '../../../pipeline';
import type { ISortedRangeOptions } from '../interfaces';
import type { IRedBlackTreeMap } from './interfaces';
import {
  RedBlackTreeMapEntryIterator,
  RedBlackTreeMapKeyIterator,
  RedBlackTreeMapValueIterator,
  type IRedBlackTreeMapView
} from './iterators';
import {StdError} from "../../../errors";

const NIL = -1;
const BLACK = 0;
const RED = 1;

const RIGHT = 1;
const PARENT = 2;
const COLOR = 3;
const STRIDE = 4;

const MAX_CAPACITY = 0x0fffffff;
const INITIAL_GROW_CAPACITY = 16;

const EMPTY_NODES = new Int32Array(0);
const EMPTY_ARRAY: readonly unknown[] = [];

type IsHomogeneousNaturalKey<K> = [K] extends [number]
  ? true
  : [K] extends [string]
    ? true
    : [K] extends [bigint]
      ? true
      : false;

const RED_BLACK_TREE_MAP_BRAND: unique symbol = /*#__PURE__*/ Symbol.for(
  'jsus-store.RedBlackTreeMap'
);

type RedBlackTreeMapArgs<K> = IsHomogeneousNaturalKey<K> extends true
  ? [comparator?: Comparator<K>, initialCapacity?: number]
  : [comparator: Comparator<K>, initialCapacity?: number];

/**
 * Red-Black Tree associative map (`IRedBlackTreeMap<K, V>`) backed by a flat
 * 3-array AoSoA arena (`_nodes: Int32Array` with stride 4 + `_keys` + `_values`).
 *
 * Guarantees O(log N) worst-case lookup, insertion, deletion, and neighbor/range
 * queries (`first*`, `last*`, `floor*`, `ceiling*`, `lower*`, `higher*`), O(1)
 * boundary inspection via cached `_minNode`/`_maxNode`, stackless lockstep compaction
 * in `trim()`/`clone()`/`copyFrom()`, and zero-allocation bidirectional iterators.
 *
 * @template K Type of keys defining the sort order.
 * @template V Type of associated values.
 */
export class RedBlackTreeMap<K, V>
  implements IRedBlackTreeMap<K, V>, IRedBlackTreeMapView<K, V>
{
  /** @internal */
  _comparator: Comparator<K>;
  private _isDefaultCmp: boolean;
  /** @internal */
  _nodes: Int32Array;
  /** @internal */
  _keys: K[];
  /** @internal */
  _values: V[];
  /** @internal */
  _size: number;
  private _capacity: number;
  private _tail: number;
  private _freeHead: number;
  private _root: number;
  private _minNode: number;
  private _maxNode: number;

  /**
   * Creates an empty `RedBlackTreeMap`.
   *
   * For homogeneous `number`, `string`, or `bigint` keys, `comparator` defaults to
   * `defaultComparator`. For object, tuple, or mixed union keys, a three-way
   * `comparator` is required at compile time.
   *
   * @param args `[comparator?, initialCapacity?]` (`initialCapacity = 0` defers allocation until first insert).
   */
  constructor(...args: RedBlackTreeMapArgs<K>) {
    const rawComparator = args[0] as Comparator<K> | undefined;
    const rawCapacity = args[1] as number | undefined;

    if (rawComparator !== undefined && typeof rawComparator !== 'function') {
      RedBlackTreeMap._throwInvalidComparator();
    }

    const initialCapacity = rawCapacity === undefined ? 0 : rawCapacity;
    const cmp =
      rawComparator === undefined
        ? (defaultComparator as Comparator<K>)
        : rawComparator;

    this._comparator = cmp;
    this._isDefaultCmp = cmp === (defaultComparator as Comparator<K>);
    this._size = 0;
    this._tail = 0;
    this._freeHead = NIL;
    this._root = NIL;
    this._minNode = NIL;
    this._maxNode = NIL;

    if (initialCapacity === 0) {
      this._nodes = EMPTY_NODES;
      this._keys = EMPTY_ARRAY as K[];
      this._values = EMPTY_ARRAY as V[];
      this._capacity = 0;
    } else {
      RedBlackTreeMap._assertValidCapacity(initialCapacity);
      this._nodes = new Int32Array(initialCapacity * STRIDE);
      this._keys = new Array<K>(initialCapacity);
      this._values = new Array<V>(initialCapacity);
      this._capacity = initialCapacity;
    }
  }

  /**
   * Cross-realm type guard verifying whether `value` is a `RedBlackTreeMap` instance
   * without `instanceof` or `in` for clean tree-shaking.
   */
  static isRedBlackTreeMap(
    value: unknown
  ): value is RedBlackTreeMap<unknown, unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [RED_BLACK_TREE_MAP_BRAND]?: unknown })[
        RED_BLACK_TREE_MAP_BRAND
      ] === true
    );
  }

  /**
   * Materializes a `RedBlackTreeMap` from any `Iterable<readonly [K, V]>`.
   */
  static from<K extends number, V>(
    source: Iterable<readonly [K, V]>,
    comparator?: Comparator<K>
  ): RedBlackTreeMap<K, V>;
  static from<K extends string, V>(
    source: Iterable<readonly [K, V]>,
    comparator?: Comparator<K>
  ): RedBlackTreeMap<K, V>;
  static from<K extends bigint, V>(
    source: Iterable<readonly [K, V]>,
    comparator?: Comparator<K>
  ): RedBlackTreeMap<K, V>;
  static from<K, V>(
    source: Iterable<readonly [K, V]>,
    comparator: Comparator<K>
  ): RedBlackTreeMap<K, V>;
  static from<K, V>(
    source: Iterable<readonly [K, V]>,
    comparator?: Comparator<K>
  ): RedBlackTreeMap<K, V> {
    const cmp =
      comparator === undefined
        ? (defaultComparator as Comparator<K>)
        : comparator;

    if (
      RedBlackTreeMap.isRedBlackTreeMap(source) &&
      source._comparator === cmp
    ) {
      return (source as RedBlackTreeMap<K, V>).clone();
    }

    const map = new RedBlackTreeMap<K, V>(...([cmp] as RedBlackTreeMapArgs<K>));
    map.extend(source);
    return map;
  }

  /** Number of key-value entries currently stored in the tree. */
  get size(): number {
    return this._size;
  }

  /** Current allocated node slot capacity of the internal AoSoA arena. */
  get capacity(): number {
    return this._capacity;
  }

  /** `true` if the map contains zero entries. */
  get isEmpty(): boolean {
    return this._size === 0;
  }

  /** Three-way comparator defining the total ordering of keys. */
  get comparator(): Comparator<K> {
    return this._comparator;
  }

  get [Symbol.toStringTag](): string {
    return 'RedBlackTreeMap';
  }

  has(key: K): boolean {
    return this._findNode(key) !== NIL;
  }

  get(key: K): V | undefined {
    const node = this._findNode(key);
    return node !== NIL ? this._values[node] : undefined;
  }

  firstKey(): K | undefined {
    const min = this._minNode;
    return min !== NIL ? this._keys[min] : undefined;
  }

  lastKey(): K | undefined {
    const max = this._maxNode;
    return max !== NIL ? this._keys[max] : undefined;
  }

  firstEntry(): [K, V] | undefined {
    const min = this._minNode;
    return min !== NIL
      ? [this._keys[min] as K, this._values[min] as V]
      : undefined;
  }

  lastEntry(): [K, V] | undefined {
    const max = this._maxNode;
    return max !== NIL
      ? [this._keys[max] as K, this._values[max] as V]
      : undefined;
  }

  floorKey(key: K): K | undefined {
    const node = this._floorNode(key);
    return node !== NIL ? this._keys[node] : undefined;
  }

  floorEntry(key: K): [K, V] | undefined {
    const node = this._floorNode(key);
    return node !== NIL
      ? [this._keys[node] as K, this._values[node] as V]
      : undefined;
  }

  ceilingKey(key: K): K | undefined {
    const node = this._ceilingNode(key);
    return node !== NIL ? this._keys[node] : undefined;
  }

  ceilingEntry(key: K): [K, V] | undefined {
    const node = this._ceilingNode(key);
    return node !== NIL
      ? [this._keys[node] as K, this._values[node] as V]
      : undefined;
  }

  lowerKey(key: K): K | undefined {
    const node = this._lowerNode(key);
    return node !== NIL ? this._keys[node] : undefined;
  }

  lowerEntry(key: K): [K, V] | undefined {
    const node = this._lowerNode(key);
    return node !== NIL
      ? [this._keys[node] as K, this._values[node] as V]
      : undefined;
  }

  higherKey(key: K): K | undefined {
    const node = this._higherNode(key);
    return node !== NIL ? this._keys[node] : undefined;
  }

  higherEntry(key: K): [K, V] | undefined {
    const node = this._higherNode(key);
    return node !== NIL
      ? [this._keys[node] as K, this._values[node] as V]
      : undefined;
  }

  /**
   * Inserts `key` with `value`, or updates only the value if an equivalent key
   * (`comparator(existing, key) === 0`) already exists.
   *
   * @throws {TypeError} If `key` is `NaN` when using `defaultComparator`.
   * @throws {RangeError} If capacity exceeds `MAX_CAPACITY`.
   * @returns `this` for fluent chaining.
   */
  set(key: K, value: V): this {
    if (this._isDefaultCmp) {
      if (key !== key) {
        RedBlackTreeMap._throwInvalidNaNKey();
      }

      if (this._root === NIL) {
        const root = this._allocNode(key, value, NIL);
        this._nodes[(root << 2) + COLOR] = BLACK;
        this._root = root;
        this._minNode = root;
        this._maxNode = root;
        this._size = 1;
        return this;
      }

      const keys = this._keys;
      let nodes = this._nodes;
      let cur = this._root;
      let parent = NIL;
      let goLeft = false;

      while (cur !== NIL) {
        parent = cur;
        const curKey = keys[cur] as K;
        if (key < curKey) {
          goLeft = true;
          cur = nodes[cur << 2];
        } else if (key > curKey) {
          goLeft = false;
          cur = nodes[(cur << 2) + RIGHT];
        } else {
          this._values[cur] = value;
          return this;
        }
      }

      const z = this._allocNode(key, value, parent);
      nodes = this._nodes;
      if (goLeft) {
        nodes[parent << 2] = z;
        if (parent === this._minNode) {
          this._minNode = z;
        }
      } else {
        nodes[(parent << 2) + RIGHT] = z;
        if (parent === this._maxNode) {
          this._maxNode = z;
        }
      }

      this._size++;
      this._insertFixup(z);
      return this;
    }

    if (this._root === NIL) {
      const root = this._allocNode(key, value, NIL);
      this._nodes[(root << 2) + COLOR] = BLACK;
      this._root = root;
      this._minNode = root;
      this._maxNode = root;
      this._size = 1;
      return this;
    }

    const cmp = this._comparator;
    const keys = this._keys;
    let nodes = this._nodes;
    let cur = this._root;
    let parent = NIL;
    let order = 0;

    while (cur !== NIL) {
      parent = cur;
      order = cmp(key, keys[cur] as K);
      if (order === 0) {
        this._values[cur] = value;
        return this;
      }
      cur = order < 0 ? nodes[cur << 2] : nodes[(cur << 2) + RIGHT];
    }

    const z = this._allocNode(key, value, parent);
    nodes = this._nodes;

    if (order < 0) {
      nodes[parent << 2] = z;
      if (parent === this._minNode) {
        this._minNode = z;
      }
    } else {
      nodes[(parent << 2) + RIGHT] = z;
      if (parent === this._maxNode) {
        this._maxNode = z;
      }
    }

    this._size++;
    this._insertFixup(z);
    return this;
  }

  delete(key: K): boolean {
    const node = this._findNode(key);
    if (node === NIL) {
      return false;
    }
    this._deleteNode(node);
    return true;
  }

  pollFirst(): [K, V] | undefined {
    const min = this._minNode;
    if (min === NIL) {
      return undefined;
    }
    const entry: [K, V] = [this._keys[min] as K, this._values[min] as V];
    this._deleteNode(min);
    return entry;
  }

  pollLast(): [K, V] | undefined {
    const max = this._maxNode;
    if (max === NIL) {
      return undefined;
    }
    const entry: [K, V] = [this._keys[max] as K, this._values[max] as V];
    this._deleteNode(max);
    return entry;
  }

  extend(source: Iterable<readonly [K, V]>): this {
    for (const entry of source) {
      this.set(entry[0], entry[1]);
    }
    return this;
  }

  clear(): this {
    if (this._size === 0 && this._tail === 0) {
      return this;
    }

    const tail = this._tail;
    if (tail > 0) {
      this._keys.fill(undefined as unknown as K, 0, tail);
      this._values.fill(undefined as unknown as V, 0, tail);
    }

    this._size = 0;
    this._tail = 0;
    this._freeHead = NIL;
    this._root = NIL;
    this._minNode = NIL;
    this._maxNode = NIL;
    return this;
  }

  ensureCapacity(minCapacity: number): this {
    RedBlackTreeMap._assertValidCapacity(minCapacity);
    if (minCapacity <= this._capacity) {
      return this;
    }

    const nextNodes = new Int32Array(minCapacity * STRIDE);
    if (this._tail > 0) {
      nextNodes.set(this._nodes);
    }

    const nextKeys = new Array<K>(minCapacity);
    const nextValues = new Array<V>(minCapacity);
    const oldKeys = this._keys;
    const oldValues = this._values;
    const tail = this._tail;

    for (let i = 0; i < tail; i++) {
      nextKeys[i] = oldKeys[i] as K;
      nextValues[i] = oldValues[i] as V;
    }

    this._nodes = nextNodes;
    this._keys = nextKeys;
    this._values = nextValues;
    this._capacity = minCapacity;
    return this;
  }

  trim(): this {
    const size = this._size;
    if (size === 0) {
      this._nodes = EMPTY_NODES;
      this._keys = EMPTY_ARRAY as K[];
      this._values = EMPTY_ARRAY as V[];
      this._capacity = 0;
      this._tail = 0;
      this._freeHead = NIL;
      this._root = NIL;
      this._minNode = NIL;
      this._maxNode = NIL;
      return this;
    }

    if (size === this._capacity && this._freeHead === NIL) {
      return this;
    }

    const nextNodes = new Int32Array(size * STRIDE);
    const nextKeys = new Array<K>(size);
    const nextValues = new Array<V>(size);

    this._copyCompactFrom(this, nextNodes, nextKeys, nextValues);
    this._capacity = size;
    return this;
  }

  clone(): RedBlackTreeMap<K, V> {
    const copy = new RedBlackTreeMap<K, V>(
      ...([this._comparator, 0] as RedBlackTreeMapArgs<K>)
    );
    const size = this._size;
    if (size === 0) {
      return copy;
    }

    const nextNodes = new Int32Array(size * STRIDE);
    const nextKeys = new Array<K>(size);
    const nextValues = new Array<V>(size);

    copy._copyCompactFrom(this, nextNodes, nextKeys, nextValues);
    copy._capacity = size;
    return copy;
  }

  copyFrom(other: RedBlackTreeMap<K, V>): this {
    if (other === this) {
      return this;
    }
    if (!RedBlackTreeMap.isRedBlackTreeMap(other)) {
      RedBlackTreeMap._throwInvalidCopySource();
    }

    this._comparator = other._comparator;
    this._isDefaultCmp = other._isDefaultCmp;
    const otherSize = other._size;

    if (otherSize === 0) {
      return this.clear();
    }

    if (this._capacity >= otherSize) {
      const prevTail = this._tail;
      this._copyCompactFrom(other, this._nodes, this._keys, this._values);
      if (prevTail > otherSize) {
        this._keys.fill(undefined as unknown as K, otherSize, prevTail);
        this._values.fill(undefined as unknown as V, otherSize, prevTail);
      }
      return this;
    }

    const nextNodes = new Int32Array(otherSize * STRIDE);
    const nextKeys = new Array<K>(otherSize);
    const nextValues = new Array<V>(otherSize);

    this._copyCompactFrom(other, nextNodes, nextKeys, nextValues);
    this._capacity = otherSize;
    return this;
  }

  /**
   * Creates a reusable forward bidirectional iterator yielding `[key, value]` pairs
   * in ascending key order.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   * Mutating the tree during active iteration yields undefined traversal order.
   */
  iterator(): IBidirectionalIterator<[K, V]> {
    return new RedBlackTreeMapEntryIterator<K, V>(this);
  }

  /**
   * Creates a reusable forward bidirectional iterator yielding `[key, value]` pairs
   * in ascending key order.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   * Mutating the tree during active iteration yields undefined traversal order.
   */
  bidirIter(): IBidirectionalIterator<[K, V]> {
    return new RedBlackTreeMapEntryIterator<K, V>(this);
  }

  /**
   * Creates a reusable reverse bidirectional iterator yielding `[key, value]` pairs
   * in descending key order.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   * Mutating the tree during active iteration yields undefined traversal order.
   */
  reverseIter(): IBidirectionalIterator<[K, V]> {
    return new RedBlackTreeMapEntryIterator<K, V>(this, { reverse: true });
  }

  keys(): IBidirectionalIterator<K> {
    return new RedBlackTreeMapKeyIterator<K, V>(this);
  }

  reverseKeys(): IBidirectionalIterator<K> {
    return new RedBlackTreeMapKeyIterator<K, V>(this, { reverse: true });
  }

  values(): IBidirectionalIterator<V> {
    return new RedBlackTreeMapValueIterator<K, V>(this);
  }

  reverseValues(): IBidirectionalIterator<V> {
    return new RedBlackTreeMapValueIterator<K, V>(this, { reverse: true });
  }

  entriesRange(
    options?: ISortedRangeOptions<K>
  ): IBidirectionalIterator<[K, V]> {
    return new RedBlackTreeMapEntryIterator<K, V>(this, options);
  }

  keysRange(options?: ISortedRangeOptions<K>): IBidirectionalIterator<K> {
    return new RedBlackTreeMapKeyIterator<K, V>(this, options);
  }

  valuesRange(options?: ISortedRangeOptions<K>): IBidirectionalIterator<V> {
    return new RedBlackTreeMapValueIterator<K, V>(this, options);
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return new RedBlackTreeMapEntryIterator<K, V>(this);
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

  toArray(): [K, V][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<[K, V]>(size);
    const keys = this._keys;
    const values = this._values;
    let node = this._minNode;
    let i = 0;

    while (node !== NIL) {
      result[i++] = [keys[node] as K, values[node] as V];
      node = this._successorNode(node);
    }

    return result;
  }

  toMap(): Map<K, V> {
    const result = new Map<K, V>();
    const keys = this._keys;
    const values = this._values;
    let node = this._minNode;

    while (node !== NIL) {
      result.set(keys[node] as K, values[node] as V);
      node = this._successorNode(node);
    }

    return result;
  }

  toString(): string {
    const size = this._size;
    if (size === 0) {
      return 'RedBlackTreeMap(0) {}';
    }

    const keys = this._keys;
    const values = this._values;
    let items = '';
    let node = this._minNode;
    let first = true;

    while (node !== NIL) {
      if (!first) {
        items += ', ';
      }
      first = false;
      const rawKey = keys[node];
      const rawValue = values[node];
      const k = typeof rawKey === 'string' ? `'${rawKey}'` : String(rawKey);
      const v =
        typeof rawValue === 'string' ? `'${rawValue}'` : String(rawValue);
      items += `${k} => ${v}`;
      node = this._successorNode(node);
    }

    return `RedBlackTreeMap(${size}) { ${items} }`;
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

  /** @internal */
  _successorNode(node: number): number {
    const nodes = this._nodes;
    let cur = nodes[(node << 2) + RIGHT];
    if (cur !== NIL) {
      while (true) {
        const left = nodes[cur << 2];
        if (left === NIL) {
          return cur;
        }
        cur = left;
      }
    }

    cur = node;
    let parent = nodes[(cur << 2) + PARENT];
    while (parent !== NIL && cur === nodes[(parent << 2) + RIGHT]) {
      cur = parent;
      parent = nodes[(parent << 2) + PARENT];
    }
    return parent;
  }

  /** @internal */
  _predecessorNode(node: number): number {
    const nodes = this._nodes;
    let cur = nodes[node << 2];
    if (cur !== NIL) {
      while (true) {
        const right = nodes[(cur << 2) + RIGHT];
        if (right === NIL) {
          return cur;
        }
        cur = right;
      }
    }

    cur = node;
    let parent = nodes[(cur << 2) + PARENT];
    while (parent !== NIL && cur === nodes[parent << 2]) {
      cur = parent;
      parent = nodes[(parent << 2) + PARENT];
    }
    return parent;
  }

  /** @internal */
  _findRangeStart(
    hasFrom: boolean,
    fromKey: K,
    fromInclusive: boolean,
    hasTo: boolean,
    toKey: K,
    toInclusive: boolean
  ): number {
    if (this._root === NIL) {
      return NIL;
    }

    if (this._isDefaultCmp) {
      if ((hasFrom && fromKey !== fromKey) || (hasTo && toKey !== toKey)) {
        return NIL;
      }
      if (hasFrom && hasTo) {
        if (
          fromKey > toKey ||
          (!(fromKey < toKey) && (!fromInclusive || !toInclusive))
        ) {
          return NIL;
        }
      }
    } else if (hasFrom && hasTo) {
      const boundCmp = this._comparator(fromKey, toKey);
      if (boundCmp > 0 || (boundCmp === 0 && (!fromInclusive || !toInclusive))) {
        return NIL;
      }
    }

    if (!hasFrom) {
      return this._minNode;
    }

    return fromInclusive
      ? this._ceilingNode(fromKey)
      : this._higherNode(fromKey);
  }

  /** @internal */
  _findRangeEnd(
    lowNode: number,
    hasTo: boolean,
    toKey: K,
    toInclusive: boolean
  ): number {
    if (lowNode === NIL) {
      return NIL;
    }
    if (!hasTo) {
      return this._maxNode;
    }

    const highNode = toInclusive
      ? this._floorNode(toKey)
      : this._lowerNode(toKey);
    if (highNode === NIL) {
      return NIL;
    }

    if (lowNode !== highNode) {
      const lowKey = this._keys[lowNode] as K;
      const highKey = this._keys[highNode] as K;
      if (this._isDefaultCmp) {
        if (lowKey > highKey) {
          return NIL;
        }
      } else if (this._comparator(lowKey, highKey) > 0) {
        return NIL;
      }
    }

    return highNode;
  }

  private _findNode(key: K): number {
    const nodes = this._nodes;
    const keys = this._keys;
    let cur = this._root;

    if (this._isDefaultCmp) {
      if (key !== key) {
        return NIL;
      }
      while (cur !== NIL) {
        const curKey = keys[cur] as K;
        if (key < curKey) {
          cur = nodes[cur << 2];
        } else if (key > curKey) {
          cur = nodes[(cur << 2) + RIGHT];
        } else {
          return cur;
        }
      }
      return NIL;
    }

    const cmp = this._comparator;
    while (cur !== NIL) {
      const order = cmp(key, keys[cur] as K);
      if (order === 0) {
        return cur;
      }
      cur = order < 0 ? nodes[cur << 2] : nodes[(cur << 2) + RIGHT];
    }

    return NIL;
  }

  private _floorNode(key: K): number {
    const nodes = this._nodes;
    const keys = this._keys;
    let cur = this._root;
    let best = NIL;

    if (this._isDefaultCmp) {
      if (key !== key) {
        return NIL;
      }
      while (cur !== NIL) {
        const curKey = keys[cur] as K;
        if (curKey < key) {
          best = cur;
          cur = nodes[(cur << 2) + RIGHT];
        } else if (curKey > key) {
          cur = nodes[cur << 2];
        } else {
          return cur;
        }
      }
      return best;
    }

    const cmp = this._comparator;
    while (cur !== NIL) {
      const order = cmp(keys[cur] as K, key);
      if (order === 0) {
        return cur;
      }
      if (order < 0) {
        best = cur;
        cur = nodes[(cur << 2) + RIGHT];
      } else {
        cur = nodes[cur << 2];
      }
    }

    return best;
  }

  private _ceilingNode(key: K): number {
    const nodes = this._nodes;
    const keys = this._keys;
    let cur = this._root;
    let best = NIL;

    if (this._isDefaultCmp) {
      if (key !== key) {
        return NIL;
      }
      while (cur !== NIL) {
        const curKey = keys[cur] as K;
        if (curKey > key) {
          best = cur;
          cur = nodes[cur << 2];
        } else if (curKey < key) {
          cur = nodes[(cur << 2) + RIGHT];
        } else {
          return cur;
        }
      }
      return best;
    }

    const cmp = this._comparator;
    while (cur !== NIL) {
      const order = cmp(keys[cur] as K, key);
      if (order === 0) {
        return cur;
      }
      if (order > 0) {
        best = cur;
        cur = nodes[cur << 2];
      } else {
        cur = nodes[(cur << 2) + RIGHT];
      }
    }

    return best;
  }

  private _lowerNode(key: K): number {
    const nodes = this._nodes;
    const keys = this._keys;
    let cur = this._root;
    let best = NIL;

    if (this._isDefaultCmp) {
      if (key !== key) {
        return NIL;
      }
      while (cur !== NIL) {
        const curKey = keys[cur] as K;
        if (curKey < key) {
          best = cur;
          cur = nodes[(cur << 2) + RIGHT];
        } else {
          cur = nodes[cur << 2];
        }
      }
      return best;
    }

    const cmp = this._comparator;
    while (cur !== NIL) {
      const order = cmp(keys[cur] as K, key);
      if (order < 0) {
        best = cur;
        cur = nodes[(cur << 2) + RIGHT];
      } else {
        cur = nodes[cur << 2];
      }
    }

    return best;
  }

  private _higherNode(key: K): number {
    const nodes = this._nodes;
    const keys = this._keys;
    let cur = this._root;
    let best = NIL;

    if (this._isDefaultCmp) {
      if (key !== key) {
        return NIL;
      }
      while (cur !== NIL) {
        const curKey = keys[cur] as K;
        if (curKey > key) {
          best = cur;
          cur = nodes[cur << 2];
        } else {
          cur = nodes[(cur << 2) + RIGHT];
        }
      }
      return best;
    }

    const cmp = this._comparator;
    while (cur !== NIL) {
      const order = cmp(keys[cur] as K, key);
      if (order > 0) {
        best = cur;
        cur = nodes[cur << 2];
      } else {
        cur = nodes[(cur << 2) + RIGHT];
      }
    }

    return best;
  }

  private _allocNode(key: K, value: V, parent: number): number {
    let idx = this._freeHead;
    if (idx !== NIL) {
      const base = idx << 2;
      const nodes = this._nodes;
      this._freeHead = nodes[base + PARENT];
      nodes[base] = NIL;
      nodes[base + RIGHT] = NIL;
      nodes[base + PARENT] = parent;
      nodes[base + COLOR] = RED;
      this._keys[idx] = key;
      this._values[idx] = value;
      return idx;
    }

    idx = this._tail;
    if (idx === this._capacity) {
      this._grow(idx + 1);
    }
    this._tail = idx + 1;

    const base = idx << 2;
    const nodes = this._nodes;
    nodes[base] = NIL;
    nodes[base + RIGHT] = NIL;
    nodes[base + PARENT] = parent;
    nodes[base + COLOR] = RED;
    this._keys[idx] = key;
    this._values[idx] = value;
    return idx;
  }

  private _freeNode(idx: number): void {
    const base = idx << 2;
    const nodes = this._nodes;
    nodes[base] = NIL;
    nodes[base + RIGHT] = NIL;
    nodes[base + PARENT] = this._freeHead;
    nodes[base + COLOR] = BLACK;
    this._freeHead = idx;
    this._keys[idx] = undefined as unknown as K;
    this._values[idx] = undefined as unknown as V;
  }

  private _grow(minRequired: number): void {
    if (minRequired > MAX_CAPACITY) {
      RedBlackTreeMap._throwCapacityExceeded();
    }

    const currentCap = this._capacity;
    let nextCap =
      currentCap === 0 ? INITIAL_GROW_CAPACITY : currentCap * 2;
    if (nextCap > MAX_CAPACITY) {
      nextCap = MAX_CAPACITY;
    }
    if (nextCap < minRequired) {
      nextCap = minRequired;
    }

    const nextNodes = new Int32Array(nextCap * STRIDE);
    if (currentCap > 0) {
      nextNodes.set(this._nodes);
    }

    const nextKeys = new Array<K>(nextCap);
    const nextValues = new Array<V>(nextCap);
    const oldKeys = this._keys;
    const oldValues = this._values;
    const tail = this._tail;

    for (let i = 0; i < tail; i++) {
      nextKeys[i] = oldKeys[i] as K;
      nextValues[i] = oldValues[i] as V;
    }

    this._nodes = nextNodes;
    this._keys = nextKeys;
    this._values = nextValues;
    this._capacity = nextCap;
  }

  private _rotateLeft(x: number): void {
    const nodes = this._nodes;
    const xBase = x << 2;
    const y = nodes[xBase + RIGHT];
    const yBase = y << 2;
    const b = nodes[yBase];

    nodes[xBase + RIGHT] = b;
    if (b !== NIL) {
      nodes[(b << 2) + PARENT] = x;
    }

    const p = nodes[xBase + PARENT];
    nodes[yBase + PARENT] = p;
    if (p === NIL) {
      this._root = y;
    } else if (x === nodes[p << 2]) {
      nodes[p << 2] = y;
    } else {
      nodes[(p << 2) + RIGHT] = y;
    }

    nodes[yBase] = x;
    nodes[xBase + PARENT] = y;
  }

  private _rotateRight(y: number): void {
    const nodes = this._nodes;
    const yBase = y << 2;
    const x = nodes[yBase];
    const xBase = x << 2;
    const b = nodes[xBase + RIGHT];

    nodes[yBase] = b;
    if (b !== NIL) {
      nodes[(b << 2) + PARENT] = y;
    }

    const p = nodes[yBase + PARENT];
    nodes[xBase + PARENT] = p;
    if (p === NIL) {
      this._root = x;
    } else if (y === nodes[(p << 2) + RIGHT]) {
      nodes[(p << 2) + RIGHT] = x;
    } else {
      nodes[p << 2] = x;
    }

    nodes[xBase + RIGHT] = y;
    nodes[yBase + PARENT] = x;
  }

  private _insertFixup(node: number): void {
    const nodes = this._nodes;
    let z = node;

    while (z !== this._root) {
      const p = nodes[(z << 2) + PARENT];
      if (nodes[(p << 2) + COLOR] === BLACK) {
        break;
      }

      const gp = nodes[(p << 2) + PARENT];
      if (p === nodes[gp << 2]) {
        const u = nodes[(gp << 2) + RIGHT];
        if (u !== NIL && nodes[(u << 2) + COLOR] === RED) {
          nodes[(p << 2) + COLOR] = BLACK;
          nodes[(u << 2) + COLOR] = BLACK;
          nodes[(gp << 2) + COLOR] = RED;
          z = gp;
        } else {
          if (z === nodes[(p << 2) + RIGHT]) {
            z = p;
            this._rotateLeft(z);
          }
          const np = nodes[(z << 2) + PARENT];
          const ngp = nodes[(np << 2) + PARENT];
          nodes[(np << 2) + COLOR] = BLACK;
          nodes[(ngp << 2) + COLOR] = RED;
          this._rotateRight(ngp);
          break;
        }
      } else {
        const u = nodes[gp << 2];
        if (u !== NIL && nodes[(u << 2) + COLOR] === RED) {
          nodes[(p << 2) + COLOR] = BLACK;
          nodes[(u << 2) + COLOR] = BLACK;
          nodes[(gp << 2) + COLOR] = RED;
          z = gp;
        } else {
          if (z === nodes[p << 2]) {
            z = p;
            this._rotateRight(z);
          }
          const np = nodes[(z << 2) + PARENT];
          const ngp = nodes[(np << 2) + PARENT];
          nodes[(np << 2) + COLOR] = BLACK;
          nodes[(ngp << 2) + COLOR] = RED;
          this._rotateLeft(ngp);
          break;
        }
      }
    }

    nodes[(this._root << 2) + COLOR] = BLACK;
  }

  private _transplant(u: number, v: number): void {
    const nodes = this._nodes;
    const uParent = nodes[(u << 2) + PARENT];
    if (uParent === NIL) {
      this._root = v;
    } else if (u === nodes[uParent << 2]) {
      nodes[uParent << 2] = v;
    } else {
      nodes[(uParent << 2) + RIGHT] = v;
    }
    if (v !== NIL) {
      nodes[(v << 2) + PARENT] = uParent;
    }
  }

  private _deleteNode(z: number): void {
    if (this._size === 1) {
      this._freeNode(z);
      this._root = NIL;
      this._minNode = NIL;
      this._maxNode = NIL;
      this._size = 0;
      return;
    }

    if (z === this._minNode) {
      this._minNode = this._successorNode(z);
    }
    if (z === this._maxNode) {
      this._maxNode = this._predecessorNode(z);
    }

    const nodes = this._nodes;
    const zBase = z << 2;
    const zLeft = nodes[zBase];
    const zRight = nodes[zBase + RIGHT];

    let y = z;
    let yOriginalColor = nodes[zBase + COLOR];
    let x: number;
    let xParent: number;

    if (zLeft === NIL) {
      x = zRight;
      xParent = nodes[zBase + PARENT];
      this._transplant(z, zRight);
    } else if (zRight === NIL) {
      x = zLeft;
      xParent = nodes[zBase + PARENT];
      this._transplant(z, zLeft);
    } else {
      y = zRight;
      while (true) {
        const yLeft = nodes[y << 2];
        if (yLeft === NIL) {
          break;
        }
        y = yLeft;
      }

      const yBase = y << 2;
      yOriginalColor = nodes[yBase + COLOR];
      x = nodes[yBase + RIGHT];

      if (nodes[yBase + PARENT] === z) {
        xParent = y;
      } else {
        xParent = nodes[yBase + PARENT];
        this._transplant(y, x);
        nodes[yBase + RIGHT] = zRight;
        nodes[(zRight << 2) + PARENT] = y;
      }

      this._transplant(z, y);
      nodes[yBase] = zLeft;
      nodes[(zLeft << 2) + PARENT] = y;
      nodes[yBase + COLOR] = nodes[zBase + COLOR];
    }

    this._freeNode(z);
    this._size--;

    if (yOriginalColor === BLACK) {
      this._deleteFixup(x, xParent);
    }
  }

  private _deleteFixup(node: number, parent: number): void {
    const nodes = this._nodes;
    let x = node;
    let xParent = parent;

    while (x !== this._root && (x === NIL || nodes[(x << 2) + COLOR] === BLACK)) {
      if (x === nodes[xParent << 2]) {
        let w = nodes[(xParent << 2) + RIGHT];
        if (nodes[(w << 2) + COLOR] === RED) {
          nodes[(w << 2) + COLOR] = BLACK;
          nodes[(xParent << 2) + COLOR] = RED;
          this._rotateLeft(xParent);
          w = nodes[(xParent << 2) + RIGHT];
        }

        const wLeft = nodes[w << 2];
        const wRight = nodes[(w << 2) + RIGHT];
        if (
          (wLeft === NIL || nodes[(wLeft << 2) + COLOR] === BLACK) &&
          (wRight === NIL || nodes[(wRight << 2) + COLOR] === BLACK)
        ) {
          nodes[(w << 2) + COLOR] = RED;
          x = xParent;
          xParent = nodes[(x << 2) + PARENT];
        } else {
          if (wRight === NIL || nodes[(wRight << 2) + COLOR] === BLACK) {
            if (wLeft !== NIL) {
              nodes[(wLeft << 2) + COLOR] = BLACK;
            }
            nodes[(w << 2) + COLOR] = RED;
            this._rotateRight(w);
            w = nodes[(xParent << 2) + RIGHT];
          }

          nodes[(w << 2) + COLOR] = nodes[(xParent << 2) + COLOR];
          nodes[(xParent << 2) + COLOR] = BLACK;
          const nextWRight = nodes[(w << 2) + RIGHT];
          if (nextWRight !== NIL) {
            nodes[(nextWRight << 2) + COLOR] = BLACK;
          }
          this._rotateLeft(xParent);
          x = this._root;
          break;
        }
      } else {
        let w = nodes[xParent << 2];
        if (nodes[(w << 2) + COLOR] === RED) {
          nodes[(w << 2) + COLOR] = BLACK;
          nodes[(xParent << 2) + COLOR] = RED;
          this._rotateRight(xParent);
          w = nodes[xParent << 2];
        }

        const wLeft = nodes[w << 2];
        const wRight = nodes[(w << 2) + RIGHT];
        if (
          (wRight === NIL || nodes[(wRight << 2) + COLOR] === BLACK) &&
          (wLeft === NIL || nodes[(wLeft << 2) + COLOR] === BLACK)
        ) {
          nodes[(w << 2) + COLOR] = RED;
          x = xParent;
          xParent = nodes[(x << 2) + PARENT];
        } else {
          if (wLeft === NIL || nodes[(wLeft << 2) + COLOR] === BLACK) {
            if (wRight !== NIL) {
              nodes[(wRight << 2) + COLOR] = BLACK;
            }
            nodes[(w << 2) + COLOR] = RED;
            this._rotateLeft(w);
            w = nodes[xParent << 2];
          }

          nodes[(w << 2) + COLOR] = nodes[(xParent << 2) + COLOR];
          nodes[(xParent << 2) + COLOR] = BLACK;
          const nextWLeft = nodes[w << 2];
          if (nextWLeft !== NIL) {
            nodes[(nextWLeft << 2) + COLOR] = BLACK;
          }
          this._rotateRight(xParent);
          x = this._root;
          break;
        }
      }
    }

    if (x !== NIL) {
      nodes[(x << 2) + COLOR] = BLACK;
    }
  }

  private _copyCompactFrom(
    source: RedBlackTreeMap<K, V>,
    dstNodes: Int32Array,
    dstKeys: K[],
    dstValues: V[]
  ): void {
    const srcNodes = source._nodes;
    const srcKeys = source._keys;
    const srcValues = source._values;
    const srcRoot = source._root;
    const srcMin = source._minNode;
    const srcMax = source._maxNode;
    const count = source._size;

    let src = srcRoot;
    let dst = 0;
    let nextDst = 1;
    let newMin = 0;
    let newMax = 0;

    dstNodes[0] = NIL;
    dstNodes[RIGHT] = NIL;
    dstNodes[PARENT] = NIL;
    dstNodes[COLOR] = srcNodes[(srcRoot << 2) + COLOR];
    dstKeys[0] = srcKeys[srcRoot] as K;
    dstValues[0] = srcValues[srcRoot] as V;
    if (srcRoot === srcMin) {
      newMin = 0;
    }
    if (srcRoot === srcMax) {
      newMax = 0;
    }

    while (true) {
      const srcBase = src << 2;
      const dstBase = dst << 2;
      const srcLeft = srcNodes[srcBase];

      if (srcLeft !== NIL) {
        const childDst = nextDst++;
        const childBase = childDst << 2;
        dstNodes[dstBase] = childDst;
        dstNodes[childBase] = NIL;
        dstNodes[childBase + RIGHT] = NIL;
        dstNodes[childBase + PARENT] = dst;
        dstNodes[childBase + COLOR] = srcNodes[(srcLeft << 2) + COLOR];
        dstKeys[childDst] = srcKeys[srcLeft] as K;
        dstValues[childDst] = srcValues[srcLeft] as V;
        if (srcLeft === srcMin) {
          newMin = childDst;
        }
        if (srcLeft === srcMax) {
          newMax = childDst;
        }
        src = srcLeft;
        dst = childDst;
        continue;
      }

      const srcRight = srcNodes[srcBase + RIGHT];
      if (srcRight !== NIL) {
        const childDst = nextDst++;
        const childBase = childDst << 2;
        dstNodes[dstBase + RIGHT] = childDst;
        dstNodes[childBase] = NIL;
        dstNodes[childBase + RIGHT] = NIL;
        dstNodes[childBase + PARENT] = dst;
        dstNodes[childBase + COLOR] = srcNodes[(srcRight << 2) + COLOR];
        dstKeys[childDst] = srcKeys[srcRight] as K;
        dstValues[childDst] = srcValues[srcRight] as V;
        if (srcRight === srcMin) {
          newMin = childDst;
        }
        if (srcRight === srcMax) {
          newMax = childDst;
        }
        src = srcRight;
        dst = childDst;
        continue;
      }

      while (true) {
        const pSrc = srcNodes[(src << 2) + PARENT];
        const pDst = dstNodes[(dst << 2) + PARENT];
        if (pSrc === NIL) {
          this._nodes = dstNodes;
          this._keys = dstKeys;
          this._values = dstValues;
          this._size = count;
          this._tail = count;
          this._freeHead = NIL;
          this._root = 0;
          this._minNode = newMin;
          this._maxNode = newMax;
          return;
        }

        const pSrcBase = pSrc << 2;
        const pSrcRight = srcNodes[pSrcBase + RIGHT];
        if (src === srcNodes[pSrcBase] && pSrcRight !== NIL) {
          const childDst = nextDst++;
          const childBase = childDst << 2;
          dstNodes[(pDst << 2) + RIGHT] = childDst;
          dstNodes[childBase] = NIL;
          dstNodes[childBase + RIGHT] = NIL;
          dstNodes[childBase + PARENT] = pDst;
          dstNodes[childBase + COLOR] = srcNodes[(pSrcRight << 2) + COLOR];
          dstKeys[childDst] = srcKeys[pSrcRight] as K;
          dstValues[childDst] = srcValues[pSrcRight] as V;
          if (pSrcRight === srcMin) {
            newMin = childDst;
          }
          if (pSrcRight === srcMax) {
            newMax = childDst;
          }
          src = pSrcRight;
          dst = childDst;
          break;
        }

        src = pSrc;
        dst = pDst;
      }
    }
  }

  private static _assertValidCapacity(capacity: number): void {
    if (!Number.isInteger(capacity) || capacity < 0 || capacity > MAX_CAPACITY) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly capacity: number; readonly maxCapacity: number }>(
        `Invalid RedBlackTreeMap capacity: ${String(capacity)}. Expected an integer in [0, ${MAX_CAPACITY}].`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { capacity, maxCapacity: MAX_CAPACITY },
        }
      );
    }
  }

  private static _throwCapacityExceeded(): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly maxCapacity: number }>(
      `RedBlackTreeMap capacity limit exceeded (max: ${MAX_CAPACITY}).`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { maxCapacity: MAX_CAPACITY },
      }
    );
  }

  private static _throwInvalidComparator(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'RedBlackTreeMap comparator must be a function.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }

  private static _throwInvalidNaNKey(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'RedBlackTreeMap cannot use NaN as a key with defaultComparator.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'RedBlackTreeMap.copyFrom expects another RedBlackTreeMap instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}
/*#__PURE__*/ Object.defineProperty(
    RedBlackTreeMap.prototype,
    RED_BLACK_TREE_MAP_BRAND,
    {
      value: true,
      enumerable: false,
      configurable: false,
      writable: false,
    }
);