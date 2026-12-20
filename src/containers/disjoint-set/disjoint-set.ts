// src/containers/disjoint-set/disjoint-set.ts
import type { IBidirectionalIterator } from '../../core';
import { StdError } from '../../errors';
import type { IDisjointSet, IReadonlyDisjointSet } from './interfaces';
import {
  DisjointSetMembersIterator,
  DisjointSetReverseMembersIterator,
  DisjointSetReverseRootsIterator,
  DisjointSetRootsIterator
} from './iterators';

const MAX_SIZE = 0x3fffffff;
const MIN_GROW_CAPACITY = 16;
const EMPTY_DATA = new Int32Array(0);
const DISJOINT_SET_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.DisjointSet');

/**
 * Dense disjoint-set (Union-Find) forest over non-negative 30-bit SMI indices `[0, size)`.
 * Stores parent links (`>= 0`) and negated component sizes (`< 0`) in a single `Int32Array`,
 * using union-by-size and iterative single-pass path halving for optimal `O(m * alpha(n))` time
 * without recursion or per-element heap allocations.
 */
export class DisjointSet implements IDisjointSet {
  private _data: Int32Array;
  private _size: number;
  private _capacity: number;
  private _components: number;

  /**
   * Creates a disjoint-set universe of `initialSize` isolated singleton elements `[0, initialSize)`.
   * Throws `RangeError` if `initialSize` is negative, non-integer, or exceeds `0x3fffffff`.
   */
  constructor(initialSize = 0) {
    if ((initialSize | 0) !== initialSize || initialSize < 0 || initialSize > MAX_SIZE) {
      DisjointSet._throwInvalidSize(initialSize);
    }

    const size = initialSize + 0;
    if (size === 0) {
      this._data = EMPTY_DATA;
      this._size = 0;
      this._capacity = 0;
      this._components = 0;
    } else {
      const data = new Int32Array(size);
      data.fill(-1);
      this._data = data;
      this._size = size;
      this._capacity = size;
      this._components = size;
    }
  }

  /**
   * Branded runtime type guard identifying `DisjointSet` instances without `instanceof`.
   */
  static isDisjointSet(value: unknown): value is DisjointSet {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [DISJOINT_SET_BRAND]?: unknown })[DISJOINT_SET_BRAND] === true
    );
  }

  /**
   * Constructs a `DisjointSet` of `size` elements and atomically applies all `[a, b]` edge pairs.
   * Throws `RangeError` if `size` or any edge endpoint is invalid.
   */
  static fromEdges(
    size: number,
    edges: Iterable<readonly [number, number]>
  ): DisjointSet {
    return new DisjointSet(size).extend(edges);
  }

  get size(): number {
    return this._size;
  }

  get components(): number {
    return this._components;
  }

  get capacity(): number {
    return this._capacity;
  }

  get isEmpty(): boolean {
    return this._size === 0;
  }

  // --- Checked queries ---

  find(element: number): number {
    this._checkIndex(element);
    return this.unsafeFind(element);
  }

  connected(a: number, b: number): boolean {
    this._checkIndex(a);
    this._checkIndex(b);
    return this.unsafeConnected(a, b);
  }

  isRoot(element: number): boolean {
    this._checkIndex(element);
    return this._data[element] < 0;
  }

  setSize(element: number): number {
    this._checkIndex(element);
    return -this._data[this.unsafeFind(element)];
  }

  // --- Unchecked hot-path queries ---

  unsafeFind(element: number): number {
    const data = this._data;
    let x = element;
    let parent = data[x];
    while (parent >= 0) {
      const grandparent = data[parent];
      if (grandparent < 0) {
        return parent;
      }
      data[x] = grandparent;
      x = grandparent;
      parent = data[x];
    }
    return x;
  }

  unsafeConnected(a: number, b: number): boolean {
    if (a === b) {
      return true;
    }
    return this.unsafeFind(a) === this.unsafeFind(b);
  }

  unsafeIsRoot(element: number): boolean {
    return this._data[element] < 0;
  }

  unsafeSetSize(element: number): number {
    return -this._data[this.unsafeFind(element)];
  }

  // --- Reactive mutations ---

  union(a: number, b: number): boolean {
    this._checkIndex(a);
    this._checkIndex(b);
    return this.unsafeUnion(a, b);
  }

  unionAll(elements: Iterable<number>): boolean {
    const undo: number[] = [];
    const savedComponents = this._components;
    const size = this._size;
    let first = -1;
    let merged = false;

    try {
      for (const el of elements) {
        if ((el | 0) !== el || el < 0 || el >= size) {
          DisjointSet._throwInvalidIndex(el, size);
        }
        if (first === -1) {
          first = el;
        } else if (this._unionTracked(first, el, undo)) {
          merged = true;
        }
      }
    } catch (err) {
      this._rollback(undo, savedComponents);
      throw err;
    }

    return merged;
  }

  reset(): boolean {
    const size = this._size;
    if (this._components === size) {
      return false;
    }
    this._data.fill(-1, 0, size);
    this._components = size;
    return true;
  }

  clear(): boolean {
    if (this._size === 0) {
      return false;
    }
    this._size = 0;
    this._components = 0;
    return true;
  }

  // --- Chainable wrappers ---

  unionChain(a: number, b: number): this {
    this.union(a, b);
    return this;
  }

  unionAllChain(elements: Iterable<number>): this {
    this.unionAll(elements);
    return this;
  }

  resetChain(): this {
    this.reset();
    return this;
  }

  clearChain(): this {
    this.clear();
    return this;
  }

  // --- Unchecked hot-path mutations ---

  unsafeUnion(a: number, b: number): boolean {
    if (a === b) {
      return false;
    }

    let rootA = this.unsafeFind(a);
    let rootB = this.unsafeFind(b);
    if (rootA === rootB) {
      return false;
    }

    const data = this._data;
    let sizeA = data[rootA];
    let sizeB = data[rootB];

    if (sizeA > sizeB) {
      const tmp = rootA;
      rootA = rootB;
      rootB = tmp;
      const tmpSize = sizeA;
      sizeA = sizeB;
      sizeB = tmpSize;
    }

    data[rootA] = sizeA + sizeB;
    data[rootB] = rootA;
    this._components--;
    return true;
  }

  // --- Element growth and bulk mutations ---

  makeSet(): number {
    const id = this._size;
    if (id >= MAX_SIZE) {
      DisjointSet._throwCapacityLimit();
    }
    if (id === this._capacity) {
      this._ensureCapacityInternal(id + 1);
    }
    this._data[id] = -1;
    this._size = id + 1;
    this._components++;
    return id;
  }

  grow(count: number): this {
    if ((count | 0) !== count || count < 0 || count > MAX_SIZE - this._size) {
      DisjointSet._throwInvalidGrowCount(count, this._size);
    }
    if (count === 0) {
      return this;
    }

    const oldSize = this._size;
    const newSize = oldSize + count;
    if (newSize > this._capacity) {
      this._ensureCapacityInternal(newSize);
    }

    this._data.fill(-1, oldSize, newSize);
    this._size = newSize;
    this._components += count;
    return this;
  }

  copyFrom(other: IReadonlyDisjointSet): this {
    if (other === this) {
      return this;
    }

    const otherSize = other.size;
    if (otherSize === 0) {
      this._size = 0;
      this._components = 0;
      return this;
    }

    if (otherSize > MAX_SIZE) {
      DisjointSet._throwInvalidSize(otherSize);
    }

    if (this._capacity < otherSize) {
      this._data = new Int32Array(otherSize);
      this._capacity = otherSize;
    }

    if (DisjointSet.isDisjointSet(other)) {
      this._data.set(other._data.subarray(0, otherSize));
      this._size = otherSize;
      this._components = other._components;
      return this;
    }

    this._data.fill(-1, 0, otherSize);
    this._size = otherSize;
    this._components = otherSize;

    for (let i = 0; i < otherSize; i++) {
      const r = other.unsafeFind(i);
      if (r !== i) {
        this.unsafeUnion(i, r);
      }
    }

    return this;
  }

  extend(source: Iterable<readonly [number, number]>): this {
    const undo: number[] = [];
    const savedComponents = this._components;
    const size = this._size;

    try {
      for (const pair of source) {
        if (pair == null) {
          DisjointSet._throwInvalidPair(pair);
        }
        const a = pair[0];
        const b = pair[1];
        if ((a | 0) !== a || a < 0 || a >= size) {
          DisjointSet._throwInvalidIndex(a, size);
        }
        if ((b | 0) !== b || b < 0 || b >= size) {
          DisjointSet._throwInvalidIndex(b, size);
        }
        this._unionTracked(a, b, undo);
      }
    } catch (err) {
      this._rollback(undo, savedComponents);
      throw err;
    }

    return this;
  }

  // --- Memory management ---

  ensureCapacity(capacity: number): this {
    if ((capacity | 0) !== capacity || capacity < 0 || capacity > MAX_SIZE) {
      DisjointSet._throwInvalidSize(capacity);
    }
    if (capacity <= this._capacity) {
      return this;
    }

    const nextData = new Int32Array(capacity);
    if (this._size > 0) {
      nextData.set(this._data.subarray(0, this._size));
    }
    this._data = nextData;
    this._capacity = capacity;
    return this;
  }

  shrinkToFit(): this {
    const size = this._size;
    if (size === this._capacity) {
      return this;
    }
    if (size === 0) {
      this._data = EMPTY_DATA;
      this._capacity = 0;
      return this;
    }

    const nextData = new Int32Array(size);
    nextData.set(this._data.subarray(0, size));
    this._data = nextData;
    this._capacity = size;
    return this;
  }

  // --- Equivalence and cloning ---

  equals(other: IReadonlyDisjointSet): boolean {
    if (other === this) {
      return true;
    }
    if (this._size !== other.size || this._components !== other.components) {
      return false;
    }
    const size = this._size;
    if (size === 0) {
      return true;
    }

    const data = this._data;
    for (let i = 0; i < size; i++) {
      const parent = data[i];
      if (parent >= 0 && !other.unsafeConnected(i, parent)) {
        return false;
      }
    }
    return true;
  }

  clone(): DisjointSet {
    const size = this._size;
    if (size === 0) {
      return new DisjointSet(0);
    }

    const copy = new DisjointSet(0);
    const buf = new Int32Array(size);
    buf.set(this._data.subarray(0, size));
    copy._data = buf;
    copy._size = size;
    copy._capacity = size;
    copy._components = this._components;
    return copy;
  }

  // --- Materialization ---

  toArray(): number[] {
    const components = this._components;
    const result = new Array<number>(components);
    if (components === 0) {
      return result;
    }

    const data = this._data;
    const size = this._size;
    let out = 0;
    for (let i = 0; i < size; i++) {
      if (data[i] < 0) {
        result[out++] = i;
        if (out === components) {
          break;
        }
      }
    }
    return result;
  }

  toGroups(): number[][] {
    const components = this._components;
    if (components === 0) {
      return [];
    }

    const size = this._size;
    if (components === 1) {
      const single = new Array<number>(size);
      for (let i = 0; i < size; i++) {
        single[i] = i;
      }
      return [single];
    }

    if (components === size) {
      const groups = new Array<number[]>(size);
      for (let i = 0; i < size; i++) {
        groups[i] = [i];
      }
      return groups;
    }

    const data = this._data;
    const groups = new Array<number[]>(components);
    const groupIndex = new Int32Array(size);
    const writePos = new Int32Array(components);

    let gIdx = 0;
    for (let i = 0; i < size; i++) {
      const val = data[i];
      if (val < 0) {
        groupIndex[i] = gIdx;
        groups[gIdx] = new Array<number>(-val);
        gIdx++;
        if (gIdx === components) {
          break;
        }
      }
    }

    for (let i = 0; i < size; i++) {
      const root = this.unsafeFind(i);
      const g = groupIndex[root];
      groups[g][writePos[g]++] = i;
    }

    return groups;
  }

  toComponent(element: number): number[] {
    this._checkIndex(element);
    const root = this.unsafeFind(element);
    const targetSize = -this._data[root];
    const result = new Array<number>(targetSize);
    const size = this._size;
    let out = 0;

    for (let i = 0; i < size; i++) {
      if (this.unsafeFind(i) === root) {
        result[out++] = i;
        if (out === targetSize) {
          break;
        }
      }
    }

    return result;
  }

  toInt32Array(): Int32Array {
    return this._size === 0 ? new Int32Array(0) : this._data.slice(0, this._size);
  }

  // --- Zero-allocation reusable iterators ---

  [Symbol.iterator](): IBidirectionalIterator<number> {
    return new DisjointSetRootsIterator(this);
  }

  roots(): IBidirectionalIterator<number> {
    return new DisjointSetRootsIterator(this);
  }

  reverseRoots(): IBidirectionalIterator<number> {
    return new DisjointSetReverseRootsIterator(this);
  }

  members(element: number): IBidirectionalIterator<number> {
    this._checkIndex(element);
    return new DisjointSetMembersIterator(this, element);
  }

  reverseMembers(element: number): IBidirectionalIterator<number> {
    this._checkIndex(element);
    return new DisjointSetReverseMembersIterator(this, element);
  }

  // --- Private helpers (hot/cold split) ---

  private _checkIndex(index: number): void {
    if ((index | 0) !== index || index < 0 || index >= this._size) {
      DisjointSet._throwInvalidIndex(index, this._size);
    }
  }

  private _ensureCapacityInternal(minCapacity: number): void {
    const currentCap = this._capacity;
    let newCap = currentCap === 0 ? MIN_GROW_CAPACITY : currentCap * 2;
    if (newCap < minCapacity) {
      newCap = minCapacity;
    }
    if (newCap > MAX_SIZE) {
      newCap = MAX_SIZE;
    }

    const nextData = new Int32Array(newCap);
    if (this._size > 0) {
      nextData.set(this._data.subarray(0, this._size));
    }
    this._data = nextData;
    this._capacity = newCap;
  }

  private _findTracked(element: number, undo: number[]): number {
    const data = this._data;
    let x = element;
    let parent = data[x];
    while (parent >= 0) {
      const grandparent = data[parent];
      if (grandparent < 0) {
        return parent;
      }
      undo.push(x, parent);
      data[x] = grandparent;
      x = grandparent;
      parent = data[x];
    }
    return x;
  }

  private _unionTracked(a: number, b: number, undo: number[]): boolean {
    if (a === b) {
      return false;
    }

    let rootA = this._findTracked(a, undo);
    let rootB = this._findTracked(b, undo);
    if (rootA === rootB) {
      return false;
    }

    const data = this._data;
    let sizeA = data[rootA];
    let sizeB = data[rootB];

    if (sizeA > sizeB) {
      const tmp = rootA;
      rootA = rootB;
      rootB = tmp;
      const tmpSize = sizeA;
      sizeA = sizeB;
      sizeB = tmpSize;
    }

    undo.push(rootA, sizeA, rootB, sizeB);
    data[rootA] = sizeA + sizeB;
    data[rootB] = rootA;
    this._components--;
    return true;
  }

  private _rollback(undo: number[], savedComponents: number): void {
    const data = this._data;
    for (let i = undo.length - 2; i >= 0; i -= 2) {
      data[undo[i]] = undo[i + 1];
    }
    this._components = savedComponents;
  }

  private static _throwInvalidSize(size: number): never {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly size: number; readonly maxSize: number }>(
      `DisjointSet size/capacity must be an integer in [0, ${MAX_SIZE}], received ${size}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { size, maxSize: MAX_SIZE },
      }
    );
  }

  private static _throwInvalidIndex(index: number, size: number): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly index: number; readonly size: number }>(
      size === 0
        ? `DisjointSet is empty; index ${index} is out of bounds`
        : `DisjointSet index must be an integer in [0, ${size - 1}], received ${index}`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { index, size },
      }
    );
  }

  private static _throwInvalidGrowCount(count: number, currentSize: number): never {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly count: number; readonly currentSize: number; readonly maxSize: number }>(
      `DisjointSet grow count must be a non-negative integer with size + count <= ${MAX_SIZE}, received ${count} (current size: ${currentSize})`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { count, currentSize, maxSize: MAX_SIZE },
      }
    );
  }

  private static _throwCapacityLimit(): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly maxSize: number }>(
      `DisjointSet cannot exceed maximum size of ${MAX_SIZE}`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { maxSize: MAX_SIZE },
      }
    );
  }

  private static _throwInvalidPair(pair: unknown): never {
    throw new StdError<'ERR_INVALID_TYPE', { readonly pair: unknown }>(
      `DisjointSet.extend expects [number, number] pairs, received ${String(pair)}`,
      {
        code: 'ERR_INVALID_TYPE',
        context: { pair },
      }
    );
  }
}

/*#__PURE__*/ Object.defineProperty(DisjointSet.prototype, DISJOINT_SET_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});
