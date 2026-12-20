// src/containers/sorted/btree-map/btree-map.ts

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
import type { IBTreeMap } from './interfaces';
import {
  BTreeMapEntryIterator,
  BTreeMapKeyIterator,
  BTreeMapValueIterator,
  type IBTreeMapView,
  type IBTreeNodeView
} from './iterators';
import {StdError} from "../../../errors";

const MIN_DEGREE = 16;
const MIN_KEYS = MIN_DEGREE - 1; // 15
const MAX_KEYS = 2 * MIN_DEGREE - 1; // 31
const SPLIT_MID = MIN_DEGREE - 1; // 15

type IsHomogeneousNaturalKey<K> = [K] extends [number]
  ? true
  : [K] extends [string]
    ? true
    : [K] extends [bigint]
      ? true
      : false;

const BTREE_MAP_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.BTreeMap');

type BTreeMapArgs<K> = IsHomogeneousNaturalKey<K> extends true
  ? [comparator?: Comparator<K>]
  : [comparator: Comparator<K>];

/**
 * Monomorphic B-Tree node storing keys and values in separate contiguous arrays
 * for binary-search cache locality; leaves omit `children` (`undefined`).
 */
class BTreeNode<K, V> implements IBTreeNodeView<K, V> {
  keys: K[];
  values: V[];
  children: BTreeNode<K, V>[] | undefined;

  constructor(
    keys: K[],
    values: V[],
    children: BTreeNode<K, V>[] | undefined
  ) {
    this.keys = keys;
    this.values = values;
    this.children = children;
  }
}

/**
 * Cache-friendly in-memory B-Tree associative map (`IBTreeMap<K, V>`) with
 * fixed minimum degree `t = 8` (`minKeys = 7`, `maxKeys = 15`, `maxChildren = 16`).
 *
 * Stores each key-value pair once in separate contiguous `keys`/`values` arrays
 * (no duplicated routing keys in internal nodes), omits `children` on leaves,
 * performs reactive bottom-up splits/merges without node `parent` pointers,
 * and provides zero-allocation bidirectional range iterators.
 *
 * @template K Type of keys defining the sort order.
 * @template V Type of associated values.
 */
export class BTreeMap<K, V> implements IBTreeMap<K, V>, IBTreeMapView<K, V> {
  private _comparator: Comparator<K>;
  private _isDefaultCmp: boolean;
  private _root: BTreeNode<K, V> | undefined;
  /** @internal */
  _size: number;
  private _height: number;
  private _nodeCount: number;
  private readonly _pathNodes: (BTreeNode<K, V> | undefined)[];
  private readonly _pathIndices: number[];
  private _boundIdx: number;
  /** @internal */
  _rangeFirstNode: IBTreeNodeView<K, V> | undefined;
  /** @internal */
  _rangeFirstIdx: number;
  /** @internal */
  _rangeLastNode: IBTreeNodeView<K, V> | undefined;
  /** @internal */
  _rangeLastIdx: number;

  /**
   * Creates an empty `BTreeMap`.
   *
   * For homogeneous `number`, `string`, or `bigint` keys, `comparator` defaults to
   * `defaultComparator`. For object, tuple, or mixed union keys, a three-way
   * `comparator` is required at compile time.
   */
  constructor(...args: BTreeMapArgs<K>) {
    const rawComparator = args[0] as Comparator<K> | undefined;

    if (rawComparator !== undefined && typeof rawComparator !== 'function') {
      BTreeMap._throwInvalidComparator();
    }

    const cmp =
      rawComparator === undefined
        ? (defaultComparator as Comparator<K>)
        : rawComparator;

    this._comparator = cmp;
    this._isDefaultCmp = cmp === (defaultComparator as Comparator<K>);
    this._root = undefined;
    this._size = 0;
    this._height = 0;
    this._nodeCount = 0;
    this._pathNodes = [];
    this._pathIndices = [];
    this._boundIdx = 0;
    this._rangeFirstNode = undefined;
    this._rangeFirstIdx = 0;
    this._rangeLastNode = undefined;
    this._rangeLastIdx = 0;
  }

  /**
   * Cross-realm type guard verifying whether `value` is a `BTreeMap` instance
   * without `instanceof` or `in` for clean tree-shaking.
   */
  static isBTreeMap(value: unknown): value is BTreeMap<unknown, unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [BTREE_MAP_BRAND]?: unknown })[BTREE_MAP_BRAND] === true
    );
  }

  /**
   * Materializes a `BTreeMap` from any `Iterable<readonly [K, V]>`.
   */
  static from<K extends number, V>(
    source: Iterable<readonly [K, V]>,
    comparator?: Comparator<K>
  ): BTreeMap<K, V>;
  static from<K extends string, V>(
    source: Iterable<readonly [K, V]>,
    comparator?: Comparator<K>
  ): BTreeMap<K, V>;
  static from<K extends bigint, V>(
    source: Iterable<readonly [K, V]>,
    comparator?: Comparator<K>
  ): BTreeMap<K, V>;
  static from<K, V>(
    source: Iterable<readonly [K, V]>,
    comparator: Comparator<K>
  ): BTreeMap<K, V>;
  static from<K, V>(
    source: Iterable<readonly [K, V]>,
    comparator?: Comparator<K>
  ): BTreeMap<K, V> {
    const cmp =
      comparator === undefined
        ? (defaultComparator as Comparator<K>)
        : comparator;

    if (BTreeMap.isBTreeMap(source) && source._comparator === cmp) {
      return (source as BTreeMap<K, V>).clone();
    }

    const map = new BTreeMap<K, V>(...([cmp] as BTreeMapArgs<K>));
    map.extend(source);
    return map;
  }

  /** Number of key-value entries currently stored in the tree. */
  get size(): number {
    return this._size;
  }

  /** `true` if the map contains zero entries. */
  get isEmpty(): boolean {
    return this._size === 0;
  }

  /** Three-way comparator defining the total ordering of keys. */
  get comparator(): Comparator<K> {
    return this._comparator;
  }

  /** Current number of levels in the tree (`0` when empty, `>= 1` when non-empty). */
  get height(): number {
    return this._height;
  }

  /** Current number of allocated nodes in the tree (`0` when empty). */
  get nodeCount(): number {
    return this._nodeCount;
  }

  /** Minimum degree `t` of the B-Tree (`8`). */
  get minDegree(): number {
    return MIN_DEGREE;
  }

  get [Symbol.toStringTag](): string {
    return 'BTreeMap';
  }

  has(key: K): boolean {
    let node = this._root;
    if (node === undefined) {
      return false;
    }

    if (this._isDefaultCmp) {
      if (key !== key) {
        return false;
      }
      while (true) {
        const keys = node.keys;
        const len = keys.length;
        let lo = 0;
        let hi = len;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((keys[mid] as K) < key) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
        if (lo < len && !(key < (keys[lo] as K))) {
          return true;
        }
        const children = node.children;
        if (children === undefined) {
          return false;
        }
        node = children[lo] as BTreeNode<K, V>;
      }
    }

    const cmp = this._comparator;
    while (true) {
      const keys = node.keys;
      let lo = 0;
      let hi = keys.length;
      let found = false;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const order = cmp(keys[mid] as K, key);
        if (order < 0) {
          lo = mid + 1;
        } else if (order > 0) {
          hi = mid;
        } else {
          found = true;
          break;
        }
      }
      if (found) {
        return true;
      }
      const children = node.children;
      if (children === undefined) {
        return false;
      }
      node = children[lo] as BTreeNode<K, V>;
    }
  }

  get(key: K): V | undefined {
    let node = this._root;
    if (node === undefined) {
      return undefined;
    }

    if (this._isDefaultCmp) {
      if (key !== key) {
        return undefined;
      }
      while (true) {
        const keys = node.keys;
        const len = keys.length;
        let lo = 0;
        let hi = len;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((keys[mid] as K) < key) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
        if (lo < len && !(key < (keys[lo] as K))) {
          return node.values[lo];
        }
        const children = node.children;
        if (children === undefined) {
          return undefined;
        }
        node = children[lo] as BTreeNode<K, V>;
      }
    }

    const cmp = this._comparator;
    while (true) {
      const keys = node.keys;
      let lo = 0;
      let hi = keys.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const order = cmp(keys[mid] as K, key);
        if (order < 0) {
          lo = mid + 1;
        } else if (order > 0) {
          hi = mid;
        } else {
          return node.values[mid];
        }
      }
      const children = node.children;
      if (children === undefined) {
        return undefined;
      }
      node = children[lo] as BTreeNode<K, V>;
    }
  }

  firstKey(): K | undefined {
    const leaf = this._firstLeaf();
    return leaf !== undefined ? leaf.keys[0] : undefined;
  }

  lastKey(): K | undefined {
    const leaf = this._lastLeaf();
    return leaf !== undefined ? leaf.keys[leaf.keys.length - 1] : undefined;
  }

  firstEntry(): [K, V] | undefined {
    const leaf = this._firstLeaf();
    return leaf !== undefined
      ? [leaf.keys[0] as K, leaf.values[0] as V]
      : undefined;
  }

  lastEntry(): [K, V] | undefined {
    const leaf = this._lastLeaf();
    if (leaf === undefined) {
      return undefined;
    }
    const lastIdx = leaf.keys.length - 1;
    return [leaf.keys[lastIdx] as K, leaf.values[lastIdx] as V];
  }

  floorKey(key: K): K | undefined {
    const node = this._floorNode(key);
    return node !== undefined ? node.keys[this._boundIdx] : undefined;
  }

  floorEntry(key: K): [K, V] | undefined {
    const node = this._floorNode(key);
    if (node === undefined) {
      return undefined;
    }
    const idx = this._boundIdx;
    return [node.keys[idx] as K, node.values[idx] as V];
  }

  ceilingKey(key: K): K | undefined {
    const node = this._ceilingNode(key);
    return node !== undefined ? node.keys[this._boundIdx] : undefined;
  }

  ceilingEntry(key: K): [K, V] | undefined {
    const node = this._ceilingNode(key);
    if (node === undefined) {
      return undefined;
    }
    const idx = this._boundIdx;
    return [node.keys[idx] as K, node.values[idx] as V];
  }

  lowerKey(key: K): K | undefined {
    const node = this._lowerNode(key);
    return node !== undefined ? node.keys[this._boundIdx] : undefined;
  }

  lowerEntry(key: K): [K, V] | undefined {
    const node = this._lowerNode(key);
    if (node === undefined) {
      return undefined;
    }
    const idx = this._boundIdx;
    return [node.keys[idx] as K, node.values[idx] as V];
  }

  higherKey(key: K): K | undefined {
    const node = this._higherNode(key);
    return node !== undefined ? node.keys[this._boundIdx] : undefined;
  }

  higherEntry(key: K): [K, V] | undefined {
    const node = this._higherNode(key);
    if (node === undefined) {
      return undefined;
    }
    const idx = this._boundIdx;
    return [node.keys[idx] as K, node.values[idx] as V];
  }

  /**
   * Inserts `key` with `value`, or updates only the value if an equivalent key
   * (`comparator(existing, key) === 0`) already exists.
   *
   * @throws {TypeError} If `key` is `NaN` when using `defaultComparator`.
   * @returns `this` for fluent chaining.
   */
  set(key: K, value: V): this {
    const isDefault = this._isDefaultCmp;
    if (isDefault && key !== key) {
      BTreeMap._throwInvalidNaNKey();
    }

    let node = this._root;
    if (node === undefined) {
      this._root = new BTreeNode<K, V>([key], [value], undefined);
      this._size = 1;
      this._height = 1;
      this._nodeCount = 1;
      return this;
    }

    const pathNodes = this._pathNodes;
    const pathIndices = this._pathIndices;
    let depth = 0;

    if (isDefault) {
      while (true) {
        const keys = node.keys;
        const len = keys.length;
        let lo = 0;
        let hi = len;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((keys[mid] as K) < key) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }

        if (lo < len && !(key < (keys[lo] as K))) {
          node.values[lo] = value;
          this._clearPath(depth);
          return this;
        }

        const children = node.children;
        if (children === undefined) {
          BTreeMap._insertAt(keys, lo, key);
          BTreeMap._insertAt(node.values, lo, value);
          this._size++;

          if (keys.length > MAX_KEYS) {
            this._splitUp(node, depth);
          } else {
            this._clearPath(depth);
          }
          return this;
        }

        pathNodes[depth] = node;
        pathIndices[depth] = lo;
        depth++;
        node = children[lo] as BTreeNode<K, V>;
      }
    }

    const cmp = this._comparator;
    while (true) {
      const keys = node.keys;
      let lo = 0;
      let hi = keys.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const order = cmp(keys[mid] as K, key);
        if (order < 0) {
          lo = mid + 1;
        } else if (order > 0) {
          hi = mid;
        } else {
          node.values[mid] = value;
          this._clearPath(depth);
          return this;
        }
      }

      const children = node.children;
      if (children === undefined) {
        BTreeMap._insertAt(keys, lo, key);
        BTreeMap._insertAt(node.values, lo, value);
        this._size++;

        if (keys.length > MAX_KEYS) {
          this._splitUp(node, depth);
        } else {
          this._clearPath(depth);
        }
        return this;
      }

      pathNodes[depth] = node;
      pathIndices[depth] = lo;
      depth++;
      node = children[lo] as BTreeNode<K, V>;
    }
  }

  delete(key: K): boolean {
    let node = this._root;
    if (node === undefined) {
      return false;
    }

    const isDefault = this._isDefaultCmp;
    if (isDefault && key !== key) {
      return false;
    }

    const pathNodes = this._pathNodes;
    const pathIndices = this._pathIndices;
    let depth = 0;

    if (isDefault) {
      while (true) {
        const keys = node.keys;
        const len = keys.length;
        let lo = 0;
        let hi = len;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((keys[mid] as K) < key) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }

        if (lo < len && !(key < (keys[lo] as K))) {
          this._deleteAt(node, lo, depth);
          return true;
        }

        const children = node.children;
        if (children === undefined) {
          this._clearPath(depth);
          return false;
        }

        pathNodes[depth] = node;
        pathIndices[depth] = lo;
        depth++;
        node = children[lo] as BTreeNode<K, V>;
      }
    }

    const cmp = this._comparator;
    while (true) {
      const keys = node.keys;
      let lo = 0;
      let hi = keys.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const order = cmp(keys[mid] as K, key);
        if (order < 0) {
          lo = mid + 1;
        } else if (order > 0) {
          hi = mid;
        } else {
          this._deleteAt(node, mid, depth);
          return true;
        }
      }

      const children = node.children;
      if (children === undefined) {
        this._clearPath(depth);
        return false;
      }

      pathNodes[depth] = node;
      pathIndices[depth] = lo;
      depth++;
      node = children[lo] as BTreeNode<K, V>;
    }
  }

  pollFirst(): [K, V] | undefined {
    let node = this._root;
    if (node === undefined) {
      return undefined;
    }

    const pathNodes = this._pathNodes;
    const pathIndices = this._pathIndices;
    let depth = 0;

    while (node.children !== undefined) {
      pathNodes[depth] = node;
      pathIndices[depth] = 0;
      depth++;
      node = node.children[0] as BTreeNode<K, V>;
    }

    const entry: [K, V] = [node.keys[0] as K, node.values[0] as V];
    BTreeMap._removeAt(node.keys, 0);
    BTreeMap._removeAt(node.values, 0);
    this._size--;
    this._rebalanceUp(node, depth);
    return entry;
  }

  pollLast(): [K, V] | undefined {
    let node = this._root;
    if (node === undefined) {
      return undefined;
    }

    const pathNodes = this._pathNodes;
    const pathIndices = this._pathIndices;
    let depth = 0;

    while (node.children !== undefined) {
      const lastChildIdx = node.keys.length;
      pathNodes[depth] = node;
      pathIndices[depth] = lastChildIdx;
      depth++;
      node = node.children[lastChildIdx] as BTreeNode<K, V>;
    }

    const entry: [K, V] = [
      node.keys.pop() as K,
      node.values.pop() as V
    ];
    this._size--;
    this._rebalanceUp(node, depth);
    return entry;
  }

  extend(source: Iterable<readonly [K, V]>): this {
    const isDefault = this._isDefaultCmp;
    const cmp = this._comparator;
    let monotonic = true;
    let rightLeaf = this._lastLeaf();

    for (const entry of source) {
      const k = entry[0];
      const v = entry[1];

      if (!monotonic) {
        this.set(k, v);
        continue;
      }

      if (isDefault && k !== k) {
        BTreeMap._throwInvalidNaNKey();
      }

      if (rightLeaf === undefined) {
        this.set(k, v);
        rightLeaf = this._root;
        continue;
      }

      const rKeys = rightLeaf.keys;
      const lastIdx = rKeys.length - 1;
      const lastKey = rKeys[lastIdx] as K;

      if (isDefault) {
        if (lastKey < k) {
          if (rKeys.length < MAX_KEYS) {
            rKeys.push(k);
            rightLeaf.values.push(v);
            this._size++;
          } else {
            this.set(k, v);
            rightLeaf = this._lastLeaf();
          }
        } else if (!(k < lastKey)) {
          rightLeaf.values[lastIdx] = v;
        } else {
          monotonic = false;
          this.set(k, v);
        }
      } else {
        const order = cmp(lastKey, k);
        if (order < 0) {
          if (rKeys.length < MAX_KEYS) {
            rKeys.push(k);
            rightLeaf.values.push(v);
            this._size++;
          } else {
            this.set(k, v);
            rightLeaf = this._lastLeaf();
          }
        } else if (order === 0) {
          rightLeaf.values[lastIdx] = v;
        } else {
          monotonic = false;
          this.set(k, v);
        }
      }
    }

    return this;
  }

  clear(): this {
    this._root = undefined;
    this._size = 0;
    this._height = 0;
    this._nodeCount = 0;
    this._pathNodes.length = 0;
    this._pathIndices.length = 0;
    this._rangeFirstNode = undefined;
    this._rangeLastNode = undefined;
    return this;
  }

  trim(): this {
    this._pathNodes.length = 0;
    this._pathIndices.length = 0;
    this._rangeFirstNode = undefined;
    this._rangeLastNode = undefined;
    if (this._root !== undefined) {
      BTreeMap._trimNode(this._root);
    }
    return this;
  }

  clone(): BTreeMap<K, V> {
    const copy = new BTreeMap<K, V>(
      ...([this._comparator] as BTreeMapArgs<K>)
    );
    if (this._root === undefined) {
      return copy;
    }

    copy._root = BTreeMap._cloneNode(this._root);
    copy._size = this._size;
    copy._height = this._height;
    copy._nodeCount = this._nodeCount;
    return copy;
  }

  copyFrom(other: BTreeMap<K, V>): this {
    if (other === this) {
      return this;
    }
    const candidate: unknown = other;
    if (!BTreeMap.isBTreeMap(candidate)) {
      BTreeMap._throwInvalidCopySource();
    }

    this._comparator = other._comparator;
    this._isDefaultCmp = other._isDefaultCmp;
    this._pathNodes.length = 0;
    this._pathIndices.length = 0;
    this._rangeFirstNode = undefined;
    this._rangeLastNode = undefined;

    if (other._root === undefined) {
      this._root = undefined;
      this._size = 0;
      this._height = 0;
      this._nodeCount = 0;
      return this;
    }

    this._root = BTreeMap._cloneNode(other._root);
    this._size = other._size;
    this._height = other._height;
    this._nodeCount = other._nodeCount;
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
    return new BTreeMapEntryIterator<K, V>(this);
  }

  /**
   * Creates a reusable forward bidirectional iterator yielding `[key, value]` pairs
   * in ascending key order.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   * Mutating the tree during active iteration yields undefined traversal order.
   */
  bidirIter(): IBidirectionalIterator<[K, V]> {
    return new BTreeMapEntryIterator<K, V>(this);
  }

  /**
   * Creates a reusable reverse bidirectional iterator yielding `[key, value]` pairs
   * in descending key order.
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   * Mutating the tree during active iteration yields undefined traversal order.
   */
  reverseIter(): IBidirectionalIterator<[K, V]> {
    return new BTreeMapEntryIterator<K, V>(this, { reverse: true });
  }

  keys(): IBidirectionalIterator<K> {
    return new BTreeMapKeyIterator<K, V>(this);
  }

  reverseKeys(): IBidirectionalIterator<K> {
    return new BTreeMapKeyIterator<K, V>(this, { reverse: true });
  }

  values(): IBidirectionalIterator<V> {
    return new BTreeMapValueIterator<K, V>(this);
  }

  reverseValues(): IBidirectionalIterator<V> {
    return new BTreeMapValueIterator<K, V>(this, { reverse: true });
  }

  entriesRange(
    options?: ISortedRangeOptions<K>
  ): IBidirectionalIterator<[K, V]> {
    return new BTreeMapEntryIterator<K, V>(this, options);
  }

  keysRange(options?: ISortedRangeOptions<K>): IBidirectionalIterator<K> {
    return new BTreeMapKeyIterator<K, V>(this, options);
  }

  valuesRange(options?: ISortedRangeOptions<K>): IBidirectionalIterator<V> {
    return new BTreeMapValueIterator<K, V>(this, options);
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return new BTreeMapEntryIterator<K, V>(this);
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
    if (size === 0 || this._root === undefined) {
      return [];
    }

    const result = new Array<[K, V]>(size);
    BTreeMap._collectArray(this._root, result, 0);
    return result;
  }

  toMap(): Map<K, V> {
    const result = new Map<K, V>();
    if (this._root !== undefined) {
      BTreeMap._collectMap(this._root, result);
    }
    return result;
  }

  toString(): string {
    const size = this._size;
    if (size === 0 || this._root === undefined) {
      return 'BTreeMap(0) {}';
    }

    const parts: string[] = [];
    BTreeMap._collectStrings(this._root, parts);
    return `BTreeMap(${size}) { ${parts.join(', ')} }`;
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
  _initRange(
    hasFrom: boolean,
    fromKey: K,
    fromInclusive: boolean,
    hasTo: boolean,
    toKey: K,
    toInclusive: boolean,
    reverse: boolean,
    stackNodes: (IBTreeNodeView<K, V> | undefined)[],
    stackIndices: number[]
  ): number {
    if (this._root === undefined) {
      return -1;
    }

    if (this._isDefaultCmp) {
      if ((hasFrom && fromKey !== fromKey) || (hasTo && toKey !== toKey)) {
        return -1;
      }
      if (hasFrom && hasTo) {
        if (
          fromKey > toKey ||
          (!(fromKey < toKey) && (!fromInclusive || !toInclusive))
        ) {
          return -1;
        }
      }
    } else if (hasFrom && hasTo) {
      const boundCmp = this._comparator(fromKey, toKey);
      if (
        boundCmp > 0 ||
        (boundCmp === 0 && (!fromInclusive || !toInclusive))
      ) {
        return -1;
      }
    }

    if (!reverse) {
      const lowDepth = hasFrom
        ? this._seekBoundPath(
          fromKey,
          fromInclusive,
          true,
          stackNodes,
          stackIndices
        )
        : this._seekFirstPath(stackNodes, stackIndices);
      if (lowDepth < 0) {
        return -1;
      }

      const lowNode = stackNodes[lowDepth] as BTreeNode<K, V>;
      const lowIdx = stackIndices[lowDepth] as number;

      let highNode: BTreeNode<K, V> | undefined;
      let highIdx: number;

      if (hasTo) {
        highNode = toInclusive
          ? this._floorNode(toKey)
          : this._lowerNode(toKey);
        if (highNode === undefined) {
          return -1;
        }
        highIdx = this._boundIdx;

        if (lowNode === highNode) {
          if (lowIdx > highIdx) {
            return -1;
          }
        } else if (
          this._compareKeys(
            lowNode.keys[lowIdx] as K,
            highNode.keys[highIdx] as K
          ) > 0
        ) {
          return -1;
        }
      } else {
        highNode = this._lastLeaf() as BTreeNode<K, V>;
        highIdx = highNode.keys.length - 1;
      }

      this._rangeFirstNode = lowNode;
      this._rangeFirstIdx = lowIdx;
      this._rangeLastNode = highNode;
      this._rangeLastIdx = highIdx;
      return lowDepth;
    }

    const highDepth = hasTo
      ? this._seekBoundPath(toKey, toInclusive, false, stackNodes, stackIndices)
      : this._seekLastPath(stackNodes, stackIndices);
    if (highDepth < 0) {
      return -1;
    }

    const highNode = stackNodes[highDepth] as BTreeNode<K, V>;
    const highIdx = stackIndices[highDepth] as number;

    let lowNode: BTreeNode<K, V> | undefined;
    let lowIdx: number;

    if (hasFrom) {
      lowNode = fromInclusive
        ? this._ceilingNode(fromKey)
        : this._higherNode(fromKey);
      if (lowNode === undefined) {
        return -1;
      }
      lowIdx = this._boundIdx;

      if (lowNode === highNode) {
        if (lowIdx > highIdx) {
          return -1;
        }
      } else if (
        this._compareKeys(
          lowNode.keys[lowIdx] as K,
          highNode.keys[highIdx] as K
        ) > 0
      ) {
        return -1;
      }
    } else {
      lowNode = this._firstLeaf() as BTreeNode<K, V>;
      lowIdx = 0;
    }

    this._rangeFirstNode = highNode;
    this._rangeFirstIdx = highIdx;
    this._rangeLastNode = lowNode;
    this._rangeLastIdx = lowIdx;
    return highDepth;
  }

  /** @internal */
  _stepForward(
    stackNodes: (IBTreeNodeView<K, V> | undefined)[],
    stackIndices: number[],
    depth: number
  ): number {
    const node = stackNodes[depth] as BTreeNode<K, V>;
    const idx = stackIndices[depth] as number;
    const children = node.children;

    if (children !== undefined) {
      const nextChildIdx = idx + 1;
      stackIndices[depth] = nextChildIdx;
      let d = depth + 1;
      let cur = children[nextChildIdx] as BTreeNode<K, V>;
      while (cur.children !== undefined) {
        stackNodes[d] = cur;
        stackIndices[d] = 0;
        d++;
        cur = cur.children[0] as BTreeNode<K, V>;
      }
      stackNodes[d] = cur;
      stackIndices[d] = 0;
      return d;
    }

    if (idx + 1 < node.keys.length) {
      stackIndices[depth] = idx + 1;
      return depth;
    }

    let d = depth;
    while (d > 0) {
      stackNodes[d] = undefined;
      d--;
      const parent = stackNodes[d] as BTreeNode<K, V>;
      const pIdx = stackIndices[d] as number;
      if (pIdx < parent.keys.length) {
        return d;
      }
    }

    return -1;
  }

  /** @internal */
  _stepBackward(
    stackNodes: (IBTreeNodeView<K, V> | undefined)[],
    stackIndices: number[],
    depth: number
  ): number {
    const node = stackNodes[depth] as BTreeNode<K, V>;
    const idx = stackIndices[depth] as number;
    const children = node.children;

    if (children !== undefined) {
      let d = depth + 1;
      let cur = children[idx] as BTreeNode<K, V>;
      while (cur.children !== undefined) {
        const lastChildIdx = cur.keys.length;
        stackNodes[d] = cur;
        stackIndices[d] = lastChildIdx;
        d++;
        cur = cur.children[lastChildIdx] as BTreeNode<K, V>;
      }
      stackNodes[d] = cur;
      stackIndices[d] = cur.keys.length - 1;
      return d;
    }

    if (idx > 0) {
      stackIndices[depth] = idx - 1;
      return depth;
    }

    let d = depth;
    while (d > 0) {
      stackNodes[d] = undefined;
      d--;
      const pIdx = stackIndices[d] as number;
      if (pIdx > 0) {
        stackIndices[d] = pIdx - 1;
        return d;
      }
    }

    return -1;
  }

  private _compareKeys(a: K, b: K): number {
    if (this._isDefaultCmp) {
      return a < b ? -1 : a > b ? 1 : 0;
    }
    return this._comparator(a, b);
  }

  private _firstLeaf(): BTreeNode<K, V> | undefined {
    let node = this._root;
    if (node === undefined) {
      return undefined;
    }
    while (node.children !== undefined) {
      node = node.children[0] as BTreeNode<K, V>;
    }
    return node;
  }

  private _lastLeaf(): BTreeNode<K, V> | undefined {
    let node = this._root;
    if (node === undefined) {
      return undefined;
    }
    while (node.children !== undefined) {
      node = node.children[node.keys.length] as BTreeNode<K, V>;
    }
    return node;
  }

  private _floorNode(key: K): BTreeNode<K, V> | undefined {
    let node = this._root;
    if (node === undefined) {
      return undefined;
    }

    let bestNode: BTreeNode<K, V> | undefined;
    let bestIdx = 0;

    if (this._isDefaultCmp) {
      if (key !== key) {
        return undefined;
      }
      while (true) {
        const keys = node.keys;
        const len = keys.length;
        let lo = 0;
        let hi = len;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((keys[mid] as K) < key) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
        if (lo < len && !(key < (keys[lo] as K))) {
          this._boundIdx = lo;
          return node;
        }
        if (lo > 0) {
          bestNode = node;
          bestIdx = lo - 1;
        }
        const children = node.children;
        if (children === undefined) {
          this._boundIdx = bestIdx;
          return bestNode;
        }
        node = children[lo] as BTreeNode<K, V>;
      }
    }

    const cmp = this._comparator;
    while (true) {
      const keys = node.keys;
      let lo = 0;
      let hi = keys.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const order = cmp(keys[mid] as K, key);
        if (order < 0) {
          lo = mid + 1;
        } else if (order > 0) {
          hi = mid;
        } else {
          this._boundIdx = mid;
          return node;
        }
      }
      if (lo > 0) {
        bestNode = node;
        bestIdx = lo - 1;
      }
      const children = node.children;
      if (children === undefined) {
        this._boundIdx = bestIdx;
        return bestNode;
      }
      node = children[lo] as BTreeNode<K, V>;
    }
  }

  private _ceilingNode(key: K): BTreeNode<K, V> | undefined {
    let node = this._root;
    if (node === undefined) {
      return undefined;
    }

    let bestNode: BTreeNode<K, V> | undefined;
    let bestIdx = 0;

    if (this._isDefaultCmp) {
      if (key !== key) {
        return undefined;
      }
      while (true) {
        const keys = node.keys;
        const len = keys.length;
        let lo = 0;
        let hi = len;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((keys[mid] as K) < key) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
        if (lo < len) {
          if (!(key < (keys[lo] as K))) {
            this._boundIdx = lo;
            return node;
          }
          bestNode = node;
          bestIdx = lo;
        }
        const children = node.children;
        if (children === undefined) {
          this._boundIdx = bestIdx;
          return bestNode;
        }
        node = children[lo] as BTreeNode<K, V>;
      }
    }

    const cmp = this._comparator;
    while (true) {
      const keys = node.keys;
      const len = keys.length;
      let lo = 0;
      let hi = len;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const order = cmp(keys[mid] as K, key);
        if (order < 0) {
          lo = mid + 1;
        } else if (order > 0) {
          hi = mid;
        } else {
          this._boundIdx = mid;
          return node;
        }
      }
      if (lo < len) {
        bestNode = node;
        bestIdx = lo;
      }
      const children = node.children;
      if (children === undefined) {
        this._boundIdx = bestIdx;
        return bestNode;
      }
      node = children[lo] as BTreeNode<K, V>;
    }
  }

  private _lowerNode(key: K): BTreeNode<K, V> | undefined {
    let node = this._root;
    if (node === undefined) {
      return undefined;
    }

    const isDefault = this._isDefaultCmp;
    if (isDefault && key !== key) {
      return undefined;
    }

    const cmp = this._comparator;
    let bestNode: BTreeNode<K, V> | undefined;
    let bestIdx = 0;

    while (true) {
      const keys = node.keys;
      const len = keys.length;
      let lo = 0;
      let hi = len;
      if (isDefault) {
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((keys[mid] as K) < key) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
      } else {
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (cmp(keys[mid] as K, key) < 0) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
      }

      if (lo > 0) {
        bestNode = node;
        bestIdx = lo - 1;
      }
      const children = node.children;
      if (children === undefined) {
        this._boundIdx = bestIdx;
        return bestNode;
      }
      node = children[lo] as BTreeNode<K, V>;
    }
  }

  private _higherNode(key: K): BTreeNode<K, V> | undefined {
    let node = this._root;
    if (node === undefined) {
      return undefined;
    }

    const isDefault = this._isDefaultCmp;
    if (isDefault && key !== key) {
      return undefined;
    }

    const cmp = this._comparator;
    let bestNode: BTreeNode<K, V> | undefined;
    let bestIdx = 0;

    while (true) {
      const keys = node.keys;
      const len = keys.length;
      let lo = 0;
      let hi = len;
      if (isDefault) {
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (key < (keys[mid] as K)) {
            hi = mid;
          } else {
            lo = mid + 1;
          }
        }
      } else {
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (cmp(key, keys[mid] as K) < 0) {
            hi = mid;
          } else {
            lo = mid + 1;
          }
        }
      }

      if (lo < len) {
        bestNode = node;
        bestIdx = lo;
      }
      const children = node.children;
      if (children === undefined) {
        this._boundIdx = bestIdx;
        return bestNode;
      }
      node = children[lo] as BTreeNode<K, V>;
    }
  }

  private _seekFirstPath(
    stackNodes: (IBTreeNodeView<K, V> | undefined)[],
    stackIndices: number[]
  ): number {
    let node = this._root;
    if (node === undefined) {
      return -1;
    }

    let d = 0;
    while (node.children !== undefined) {
      stackNodes[d] = node;
      stackIndices[d] = 0;
      d++;
      node = node.children[0] as BTreeNode<K, V>;
    }
    stackNodes[d] = node;
    stackIndices[d] = 0;
    return d;
  }

  private _seekLastPath(
    stackNodes: (IBTreeNodeView<K, V> | undefined)[],
    stackIndices: number[]
  ): number {
    let node = this._root;
    if (node === undefined) {
      return -1;
    }

    let d = 0;
    while (node.children !== undefined) {
      const lastChildIdx = node.keys.length;
      stackNodes[d] = node;
      stackIndices[d] = lastChildIdx;
      d++;
      node = node.children[lastChildIdx] as BTreeNode<K, V>;
    }
    stackNodes[d] = node;
    stackIndices[d] = node.keys.length - 1;
    return d;
  }

  private _seekBoundPath(
    key: K,
    inclusive: boolean,
    isLowerBound: boolean,
    stackNodes: (IBTreeNodeView<K, V> | undefined)[],
    stackIndices: number[]
  ): number {
    let node = this._root;
    if (node === undefined) {
      return -1;
    }

    const isDefault = this._isDefaultCmp;
    const cmp = this._comparator;
    let d = 0;
    let bestDepth = -1;
    let bestKeyIdx = 0;

    while (true) {
      const keys = node.keys;
      const len = keys.length;
      let lo = 0;
      let hi = len;
      let matched = false;

      if (isDefault) {
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((keys[mid] as K) < key) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
        matched = lo < len && !(key < (keys[lo] as K));
      } else {
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const order = cmp(keys[mid] as K, key);
          if (order < 0) {
            lo = mid + 1;
          } else if (order > 0) {
            hi = mid;
          } else {
            lo = mid;
            matched = true;
            break;
          }
        }
      }

      if (matched) {
        if (inclusive) {
          stackNodes[d] = node;
          stackIndices[d] = lo;
          return d;
        }

        const children = node.children;
        if (isLowerBound) {
          if (children !== undefined) {
            stackNodes[d] = node;
            stackIndices[d] = lo + 1;
            d++;
            let cur = children[lo + 1] as BTreeNode<K, V>;
            while (cur.children !== undefined) {
              stackNodes[d] = cur;
              stackIndices[d] = 0;
              d++;
              cur = cur.children[0] as BTreeNode<K, V>;
            }
            stackNodes[d] = cur;
            stackIndices[d] = 0;
            return d;
          }
          if (lo + 1 < len) {
            stackNodes[d] = node;
            stackIndices[d] = lo + 1;
            return d;
          }
        } else {
          if (children !== undefined) {
            stackNodes[d] = node;
            stackIndices[d] = lo;
            d++;
            let cur = children[lo] as BTreeNode<K, V>;
            while (cur.children !== undefined) {
              const lastChildIdx = cur.keys.length;
              stackNodes[d] = cur;
              stackIndices[d] = lastChildIdx;
              d++;
              cur = cur.children[lastChildIdx] as BTreeNode<K, V>;
            }
            stackNodes[d] = cur;
            stackIndices[d] = cur.keys.length - 1;
            return d;
          }
          if (lo > 0) {
            stackNodes[d] = node;
            stackIndices[d] = lo - 1;
            return d;
          }
        }

        if (bestDepth >= 0) {
          stackIndices[bestDepth] = bestKeyIdx;
        }
        return bestDepth;
      }

      stackNodes[d] = node;
      stackIndices[d] = lo;

      if (isLowerBound) {
        if (lo < len) {
          bestDepth = d;
          bestKeyIdx = lo;
        }
      } else if (lo > 0) {
        bestDepth = d;
        bestKeyIdx = lo - 1;
      }

      const children = node.children;
      if (children === undefined) {
        if (bestDepth >= 0) {
          stackIndices[bestDepth] = bestKeyIdx;
        }
        return bestDepth;
      }

      d++;
      node = children[lo] as BTreeNode<K, V>;
    }
  }

  private _clearPath(count: number): void {
    const pathNodes = this._pathNodes;
    for (let i = 0; i < count; i++) {
      pathNodes[i] = undefined;
    }
  }

  private _splitUp(node: BTreeNode<K, V>, depth: number): void {
    const pathNodes = this._pathNodes;
    const pathIndices = this._pathIndices;
    let cur = node;
    let d = depth;

    while (cur.keys.length > MAX_KEYS) {
      const keys = cur.keys;
      const values = cur.values;
      const children = cur.children;
      const medKey = keys[SPLIT_MID] as K;
      const medVal = values[SPLIT_MID] as V;

      const rightKeys = keys.slice(SPLIT_MID + 1);
      const rightValues = values.slice(SPLIT_MID + 1);
      keys.length = SPLIT_MID;
      values.length = SPLIT_MID;

      let rightChildren: BTreeNode<K, V>[] | undefined;
      if (children !== undefined) {
        rightChildren = children.slice(SPLIT_MID + 1);
        children.length = SPLIT_MID + 1;
      }

      const right = new BTreeNode<K, V>(rightKeys, rightValues, rightChildren);
      this._nodeCount++;

      if (d === 0) {
        this._root = new BTreeNode<K, V>([medKey], [medVal], [cur, right]);
        this._height++;
        this._nodeCount++;
        return;
      }

      d--;
      const parent = pathNodes[d] as BTreeNode<K, V>;
      const pIdx = pathIndices[d] as number;
      pathNodes[d] = undefined;

      BTreeMap._insertAt(parent.keys, pIdx, medKey);
      BTreeMap._insertAt(parent.values, pIdx, medVal);
      BTreeMap._insertAt(
        parent.children as BTreeNode<K, V>[],
        pIdx + 1,
        right
      );

      cur = parent;
    }

    this._clearPath(d);
  }

  private _deleteAt(node: BTreeNode<K, V>, idx: number, depth: number): void {
    const children = node.children;
    if (children === undefined) {
      BTreeMap._removeAt(node.keys, idx);
      BTreeMap._removeAt(node.values, idx);
      this._size--;
      this._rebalanceUp(node, depth);
      return;
    }

    const pathNodes = this._pathNodes;
    const pathIndices = this._pathIndices;
    pathNodes[depth] = node;
    pathIndices[depth] = idx;
    let d = depth + 1;
    let cur = children[idx] as BTreeNode<K, V>;

    while (cur.children !== undefined) {
      const lastChildIdx = cur.keys.length;
      pathNodes[d] = cur;
      pathIndices[d] = lastChildIdx;
      d++;
      cur = cur.children[lastChildIdx] as BTreeNode<K, V>;
    }

    node.keys[idx] = cur.keys.pop() as K;
    node.values[idx] = cur.values.pop() as V;
    this._size--;
    this._rebalanceUp(cur, d);
  }

  private _rebalanceUp(node: BTreeNode<K, V>, depth: number): void {
    const pathNodes = this._pathNodes;
    const pathIndices = this._pathIndices;
    let cur = node;
    let d = depth;

    while (d > 0 && cur.keys.length < MIN_KEYS) {
      d--;
      const parent = pathNodes[d] as BTreeNode<K, V>;
      const cIdx = pathIndices[d] as number;
      pathNodes[d] = undefined;

      const pChildren = parent.children as BTreeNode<K, V>[];
      const pKeys = parent.keys;
      const pValues = parent.values;

      if (cIdx > 0) {
        const left = pChildren[cIdx - 1] as BTreeNode<K, V>;
        if (left.keys.length > MIN_KEYS) {
          const sepIdx = cIdx - 1;
          BTreeMap._insertAt(cur.keys, 0, pKeys[sepIdx] as K);
          BTreeMap._insertAt(cur.values, 0, pValues[sepIdx] as V);
          pKeys[sepIdx] = left.keys.pop() as K;
          pValues[sepIdx] = left.values.pop() as V;

          if (cur.children !== undefined) {
            const movedChild = (
              left.children as BTreeNode<K, V>[]
            ).pop() as BTreeNode<K, V>;
            BTreeMap._insertAt(cur.children, 0, movedChild);
          }

          this._clearPath(d);
          return;
        }
      }

      if (cIdx < pKeys.length) {
        const right = pChildren[cIdx + 1] as BTreeNode<K, V>;
        if (right.keys.length > MIN_KEYS) {
          cur.keys.push(pKeys[cIdx] as K);
          cur.values.push(pValues[cIdx] as V);
          pKeys[cIdx] = right.keys[0] as K;
          pValues[cIdx] = right.values[0] as V;
          BTreeMap._removeAt(right.keys, 0);
          BTreeMap._removeAt(right.values, 0);

          if (cur.children !== undefined) {
            const rChildren = right.children as BTreeNode<K, V>[];
            cur.children.push(rChildren[0] as BTreeNode<K, V>);
            BTreeMap._removeAt(rChildren, 0);
          }

          this._clearPath(d);
          return;
        }
      }

      let left: BTreeNode<K, V>;
      let right: BTreeNode<K, V>;
      let sepIdx: number;

      if (cIdx > 0) {
        sepIdx = cIdx - 1;
        left = pChildren[sepIdx] as BTreeNode<K, V>;
        right = cur;
      } else {
        sepIdx = cIdx;
        left = cur;
        right = pChildren[cIdx + 1] as BTreeNode<K, V>;
      }

      const lKeys = left.keys;
      const lValues = left.values;
      const rKeys = right.keys;
      const rValues = right.values;

      lKeys.push(pKeys[sepIdx] as K);
      lValues.push(pValues[sepIdx] as V);

      const rLen = rKeys.length;
      for (let i = 0; i < rLen; i++) {
        lKeys.push(rKeys[i] as K);
        lValues.push(rValues[i] as V);
      }

      if (left.children !== undefined) {
        const lChildren = left.children;
        const rChildren = right.children as BTreeNode<K, V>[];
        const rcLen = rChildren.length;
        for (let i = 0; i < rcLen; i++) {
          lChildren.push(rChildren[i] as BTreeNode<K, V>);
        }
        rChildren.length = 0;
      }

      rKeys.length = 0;
      rValues.length = 0;
      right.children = undefined;
      this._nodeCount--;

      BTreeMap._removeAt(pKeys, sepIdx);
      BTreeMap._removeAt(pValues, sepIdx);
      BTreeMap._removeAt(pChildren, sepIdx + 1);

      cur = parent;
    }

    this._clearPath(d);

    if (d === 0 && cur.keys.length === 0) {
      if (cur.children !== undefined) {
        const newRoot = cur.children[0] as BTreeNode<K, V>;
        cur.children.length = 0;
        cur.children = undefined;
        this._root = newRoot;
        this._height--;
        this._nodeCount--;
      } else {
        this._root = undefined;
        this._height = 0;
        this._nodeCount = 0;
      }
    }
  }

  private static _insertAt<T>(arr: T[], idx: number, item: T): void {
    const len = arr.length;
    if (idx === len) {
      arr.push(item);
      return;
    }
    arr.push(arr[len - 1] as T);
    for (let i = len - 1; i > idx; i--) {
      arr[i] = arr[i - 1] as T;
    }
    arr[idx] = item;
  }

  private static _removeAt<T>(arr: T[], idx: number): void {
    const last = arr.length - 1;
    for (let i = idx; i < last; i++) {
      arr[i] = arr[i + 1] as T;
    }
    arr.pop();
  }

  private static _cloneNode<K, V>(node: BTreeNode<K, V>): BTreeNode<K, V> {
    const keys = node.keys.slice();
    const values = node.values.slice();
    const srcChildren = node.children;
    let children: BTreeNode<K, V>[] | undefined;

    if (srcChildren !== undefined) {
      const cLen = srcChildren.length;
      children = [];
      for (let i = 0; i < cLen; i++) {
        children.push(
          BTreeMap._cloneNode(srcChildren[i] as BTreeNode<K, V>)
        );
      }
    }

    return new BTreeNode<K, V>(keys, values, children);
  }

  private static _trimNode<K, V>(node: BTreeNode<K, V>): void {
    node.keys = node.keys.slice();
    node.values = node.values.slice();

    const children = node.children;
    if (children !== undefined) {
      const trimmed = children.slice();
      node.children = trimmed;
      const cLen = trimmed.length;
      for (let i = 0; i < cLen; i++) {
        BTreeMap._trimNode(trimmed[i] as BTreeNode<K, V>);
      }
    }
  }

  private static _collectArray<K, V>(
    node: BTreeNode<K, V>,
    out: [K, V][],
    offset: number
  ): number {
    const keys = node.keys;
    const values = node.values;
    const children = node.children;
    const len = keys.length;
    let pos = offset;

    if (children === undefined) {
      for (let i = 0; i < len; i++) {
        out[pos++] = [keys[i] as K, values[i] as V];
      }
      return pos;
    }

    for (let i = 0; i < len; i++) {
      pos = BTreeMap._collectArray(
        children[i] as BTreeNode<K, V>,
        out,
        pos
      );
      out[pos++] = [keys[i] as K, values[i] as V];
    }
    return BTreeMap._collectArray(
      children[len] as BTreeNode<K, V>,
      out,
      pos
    );
  }

  private static _collectMap<K, V>(
    node: BTreeNode<K, V>,
    out: Map<K, V>
  ): void {
    const keys = node.keys;
    const values = node.values;
    const children = node.children;
    const len = keys.length;

    if (children === undefined) {
      for (let i = 0; i < len; i++) {
        out.set(keys[i] as K, values[i] as V);
      }
      return;
    }

    for (let i = 0; i < len; i++) {
      BTreeMap._collectMap(children[i] as BTreeNode<K, V>, out);
      out.set(keys[i] as K, values[i] as V);
    }
    BTreeMap._collectMap(children[len] as BTreeNode<K, V>, out);
  }

  private static _collectStrings<K, V>(
    node: BTreeNode<K, V>,
    out: string[]
  ): void {
    const keys = node.keys;
    const values = node.values;
    const children = node.children;
    const len = keys.length;

    if (children === undefined) {
      for (let i = 0; i < len; i++) {
        const rawKey = keys[i];
        const rawValue = values[i];
        const k = typeof rawKey === 'string' ? `'${rawKey}'` : String(rawKey);
        const v =
          typeof rawValue === 'string' ? `'${rawValue}'` : String(rawValue);
        out.push(`${k} => ${v}`);
      }
      return;
    }

    for (let i = 0; i < len; i++) {
      BTreeMap._collectStrings(children[i] as BTreeNode<K, V>, out);
      const rawKey = keys[i];
      const rawValue = values[i];
      const k = typeof rawKey === 'string' ? `'${rawKey}'` : String(rawKey);
      const v =
        typeof rawValue === 'string' ? `'${rawValue}'` : String(rawValue);
      out.push(`${k} => ${v}`);
    }
    BTreeMap._collectStrings(children[len] as BTreeNode<K, V>, out);
  }

  private static _throwInvalidComparator(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'BTreeMap comparator must be a function.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }

  private static _throwInvalidNaNKey(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'BTreeMap cannot use NaN as a key with defaultComparator.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'BTreeMap.copyFrom expects another BTreeMap instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}
/*#__PURE__*/ Object.defineProperty(BTreeMap.prototype, BTREE_MAP_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});