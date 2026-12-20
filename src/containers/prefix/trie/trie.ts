// src/containers/prefix/trie/trie.ts

import type { IForwardIterator } from '../../../core';
import { StdError } from '../../../errors';
import type { ITrie, ITrieOptions } from './interfaces';
import {
  TrieEntryIterator,
  TrieKeyIterator,
  TrieValueIterator,
  type ITrieView
} from './iterators';

const NIL = -1;
const MAX_CAPACITY = 0x3fffffff;
const INITIAL_GROW_CAPACITY = 16;

const EMPTY_I32 = new Int32Array(0);
const EMPTY_U16 = new Uint16Array(0);
const EMPTY_U8 = new Uint8Array(0);
const EMPTY_BUFFER: readonly unknown[] = [];

const enum TrieNodeFlag {
  Pooled = 0,
  Allocated = 1,
  Terminal = 2
}

const TRIE_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.Trie');

/**
 * Array-backed Left-Child Right-Sibling (LCRS) prefix tree (`string -> V`).
 *
 * Uses Structure-of-Arrays arena buffers (`_firstChild`, `_nextSibling`, `_parent`,
 * `_subtreeCount`, `_charCode`, `_flags`, `_values`) with an intrusive index `freeList`,
 * raw UTF-16 code unit indexing (`charCodeAt`), sorted sibling chains for deterministic
 * lexicographical traversal, eager pruning on `delete()`/`deletePrefix()`, and zero-overhead
 * stackless `IForwardIterator` support.
 *
 * @template V Type of stored values.
 */
export class Trie<V> implements ITrie<V>, ITrieView<V> {
  /** @internal */
  _firstChild: Int32Array;
  /** @internal */
  _nextSibling: Int32Array;
  /** @internal */
  _parent: Int32Array;
  private _subtreeCount: Int32Array;
  /** @internal */
  _charCode: Uint16Array;
  /** @internal */
  _flags: Uint8Array;
  /** @internal */
  _values: (V | undefined)[];
  /** @internal */
  _root: number;
  private _size: number;
  private _bumpEnd: number;
  private _freeHead: number;
  private _freeCount: number;
  private _bufferCapacity: number;

  constructor(
    options?: ITrieOptions,
    entries?: Iterable<readonly [string, V]>
  ) {
    const initialCapacity =
      options?.initialCapacity === undefined ? 0 : options.initialCapacity;
    Trie._assertValidInitialCapacity(initialCapacity);

    if (initialCapacity === 0) {
      this._firstChild = EMPTY_I32;
      this._nextSibling = EMPTY_I32;
      this._parent = EMPTY_I32;
      this._subtreeCount = EMPTY_I32;
      this._charCode = EMPTY_U16;
      this._flags = EMPTY_U8;
      this._values = EMPTY_BUFFER as (V | undefined)[];
      this._bufferCapacity = 0;
    } else {
      this._firstChild = new Int32Array(initialCapacity);
      this._nextSibling = new Int32Array(initialCapacity);
      this._parent = new Int32Array(initialCapacity);
      this._subtreeCount = new Int32Array(initialCapacity);
      this._charCode = new Uint16Array(initialCapacity);
      this._flags = new Uint8Array(initialCapacity);
      this._values = new Array<V | undefined>(initialCapacity);
      this._bufferCapacity = initialCapacity;
    }

    this._root = NIL;
    this._size = 0;
    this._bumpEnd = 0;
    this._freeHead = NIL;
    this._freeCount = 0;

    if (entries !== undefined) {
      this.extend(entries);
    }
  }

  /**
   * Cross-realm type guard verifying whether `value` is a `Trie` instance
   * without `instanceof` or `in` for clean tree-shaking.
   */
  static isTrie(value: unknown): value is Trie<unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [TRIE_BRAND]?: unknown })[TRIE_BRAND] === true
    );
  }

  /**
   * Materializes a `Trie` populated sequentially from `source`.
   * When `source` is already a `Trie` and `options` is omitted, returns an independent `clone()`.
   */
  static from<V>(
    source: Iterable<readonly [string, V]>,
    options?: ITrieOptions
  ): Trie<V> {
    if (options === undefined && Trie.isTrie(source)) {
      return (source as Trie<V>).clone();
    }
    return new Trie<V>(options, source);
  }

  get size(): number {
    return this._size;
  }

  get isEmpty(): boolean {
    return this._size === 0;
  }

  get nodeCount(): number {
    return (this._bumpEnd - this._freeCount) | 0;
  }

  get [Symbol.toStringTag](): string {
    return 'Trie';
  }

  has(key: string): boolean {
    const node = this._findNode(key);
    return node !== NIL && (this._flags[node] & TrieNodeFlag.Terminal) !== 0;
  }

  get(key: string): V | undefined {
    const node = this._findNode(key);
    return node !== NIL && (this._flags[node] & TrieNodeFlag.Terminal) !== 0
      ? this._values[node]
      : undefined;
  }

  hasPrefix(prefix: string): boolean {
    return this._findNode(prefix) !== NIL;
  }

  countWithPrefix(prefix: string): number {
    const node = this._findNode(prefix);
    return node === NIL ? 0 : this._subtreeCount[node];
  }

  longestPrefixOf(input: string): string | undefined {
    let node = this._root;
    if (node === NIL) {
      return undefined;
    }

    const flags = this._flags;
    let matchLen = (flags[node] & TrieNodeFlag.Terminal) !== 0 ? 0 : -1;

    const len = input.length;
    const firstChild = this._firstChild;
    const nextSibling = this._nextSibling;
    const charCode = this._charCode;

    for (let i = 0; i < len; i++) {
      const target = input.charCodeAt(i);
      let child = firstChild[node];
      while (child !== NIL && charCode[child] < target) {
        child = nextSibling[child];
      }
      if (child === NIL || charCode[child] !== target) {
        break;
      }
      node = child;
      if ((flags[node] & TrieNodeFlag.Terminal) !== 0) {
        matchLen = i + 1;
      }
    }

    if (matchLen === -1) {
      return undefined;
    }
    return matchLen === len ? input : input.slice(0, matchLen);
  }

  longestPrefixValueOf(input: string): V | undefined {
    let node = this._root;
    if (node === NIL) {
      return undefined;
    }

    const flags = this._flags;
    let matchNode = (flags[node] & TrieNodeFlag.Terminal) !== 0 ? node : NIL;

    const len = input.length;
    const firstChild = this._firstChild;
    const nextSibling = this._nextSibling;
    const charCode = this._charCode;

    for (let i = 0; i < len; i++) {
      const target = input.charCodeAt(i);
      let child = firstChild[node];
      while (child !== NIL && charCode[child] < target) {
        child = nextSibling[child];
      }
      if (child === NIL || charCode[child] !== target) {
        break;
      }
      node = child;
      if ((flags[node] & TrieNodeFlag.Terminal) !== 0) {
        matchNode = node;
      }
    }

    return matchNode === NIL ? undefined : this._values[matchNode];
  }

  longestPrefixEntryOf(input: string): [string, V] | undefined {
    let node = this._root;
    if (node === NIL) {
      return undefined;
    }

    const flags = this._flags;
    let matchNode = NIL;
    let matchLen = -1;
    if ((flags[node] & TrieNodeFlag.Terminal) !== 0) {
      matchNode = node;
      matchLen = 0;
    }

    const len = input.length;
    const firstChild = this._firstChild;
    const nextSibling = this._nextSibling;
    const charCode = this._charCode;

    for (let i = 0; i < len; i++) {
      const target = input.charCodeAt(i);
      let child = firstChild[node];
      while (child !== NIL && charCode[child] < target) {
        child = nextSibling[child];
      }
      if (child === NIL || charCode[child] !== target) {
        break;
      }
      node = child;
      if ((flags[node] & TrieNodeFlag.Terminal) !== 0) {
        matchNode = node;
        matchLen = i + 1;
      }
    }

    if (matchNode === NIL) {
      return undefined;
    }
    return [
      matchLen === len ? input : input.slice(0, matchLen),
      this._values[matchNode] as V
    ];
  }

  shortestPrefixOf(input: string): string | undefined {
    let node = this._root;
    if (node === NIL) {
      return undefined;
    }

    const flags = this._flags;
    if ((flags[node] & TrieNodeFlag.Terminal) !== 0) {
      return '';
    }

    const len = input.length;
    const firstChild = this._firstChild;
    const nextSibling = this._nextSibling;
    const charCode = this._charCode;

    for (let i = 0; i < len; i++) {
      const target = input.charCodeAt(i);
      let child = firstChild[node];
      while (child !== NIL && charCode[child] < target) {
        child = nextSibling[child];
      }
      if (child === NIL || charCode[child] !== target) {
        return undefined;
      }
      node = child;
      if ((flags[node] & TrieNodeFlag.Terminal) !== 0) {
        return i + 1 === len ? input : input.slice(0, i + 1);
      }
    }

    return undefined;
  }

  set(key: string, value: V): this {
    if (this._root === NIL) {
      this._root = this._acquireNode(NIL, 0);
    }

    let node = this._root;
    let firstChild = this._firstChild;
    let nextSibling = this._nextSibling;
    let charCode = this._charCode;
    const len = key.length;

    for (let i = 0; i < len; i++) {
      const target = key.charCodeAt(i);
      let prev = NIL;
      let child = firstChild[node];

      while (child !== NIL && charCode[child] < target) {
        prev = child;
        child = nextSibling[child];
      }

      if (child !== NIL && charCode[child] === target) {
        node = child;
      } else {
        if (
          this._freeHead === NIL &&
          this._bumpEnd === this._bufferCapacity &&
          this._bumpEnd >= MAX_CAPACITY
        ) {
          this._rollbackEmptyChain(node);
          Trie._throwCapacityExceeded();
        }

        const inserted = this._acquireNode(node, target);
        firstChild = this._firstChild;
        nextSibling = this._nextSibling;
        charCode = this._charCode;

        nextSibling[inserted] = child;
        if (prev === NIL) {
          firstChild[node] = inserted;
        } else {
          nextSibling[prev] = inserted;
        }
        node = inserted;
      }
    }

    const flags = this._flags;
    if ((flags[node] & TrieNodeFlag.Terminal) !== 0) {
      this._values[node] = value;
      return this;
    }

    flags[node] |= TrieNodeFlag.Terminal;
    this._values[node] = value;
    this._size = (this._size + 1) | 0;

    const subtreeCount = this._subtreeCount;
    const parent = this._parent;
    let curr = node;
    while (curr !== NIL) {
      subtreeCount[curr] = (subtreeCount[curr] + 1) | 0;
      curr = parent[curr];
    }

    return this;
  }

  delete(key: string): boolean {
    const node = this._findNode(key);
    if (node === NIL || (this._flags[node] & TrieNodeFlag.Terminal) === 0) {
      return false;
    }

    this._flags[node] &= ~TrieNodeFlag.Terminal;
    this._values[node] = undefined;
    this._size = (this._size - 1) | 0;

    const subtreeCount = this._subtreeCount;
    const parentArr = this._parent;
    let curr = node;

    while (curr !== NIL) {
      const parent = parentArr[curr];
      const nextCount = (subtreeCount[curr] - 1) | 0;
      subtreeCount[curr] = nextCount;
      if (nextCount === 0) {
        if (parent !== NIL) {
          this._unlinkChild(parent, curr);
        } else {
          this._root = NIL;
        }
        this._releaseNode(curr);
      }
      curr = parent;
    }

    return true;
  }

  deletePrefix(prefix: string): number {
    const node = this._findNode(prefix);
    if (node === NIL) {
      return 0;
    }

    const removed = this._subtreeCount[node];
    if (node === this._root) {
      this.clear();
      return removed;
    }

    const parent = this._parent[node];
    this._unlinkChild(parent, node);
    this._size = (this._size - removed) | 0;

    const subtreeCount = this._subtreeCount;
    const parentArr = this._parent;
    let curr = parent;

    while (curr !== NIL) {
      const nextParent = parentArr[curr];
      const nextCount = (subtreeCount[curr] - removed) | 0;
      subtreeCount[curr] = nextCount;
      if (nextCount === 0) {
        if (nextParent !== NIL) {
          this._unlinkChild(nextParent, curr);
        } else {
          this._root = NIL;
        }
        this._releaseNode(curr);
      }
      curr = nextParent;
    }

    this._releaseSubtree(node);
    return removed;
  }

  extend(source: Iterable<readonly [string, V]>): this {
    for (const entry of source) {
      this.set(entry[0], entry[1]);
    }
    return this;
  }

  clear(): this {
    const bumpEnd = this._bumpEnd;
    if (bumpEnd > 0) {
      this._values.fill(undefined, 0, bumpEnd);
    }
    this._root = NIL;
    this._size = 0;
    this._bumpEnd = 0;
    this._freeHead = NIL;
    this._freeCount = 0;
    return this;
  }

  trim(): this {
    if (this._size === 0) {
      if (this._bufferCapacity !== 0) {
        this._resetEmptyBuffers();
      }
      return this;
    }

    const bumpEnd = this._bumpEnd;
    const freeCount = this._freeCount;

    if (freeCount === 0) {
      if (bumpEnd < this._bufferCapacity) {
        this._reallocate(bumpEnd);
      }
      return this;
    }

    const liveCount = (bumpEnd - freeCount) | 0;
    const nextFirstChild = new Int32Array(liveCount);
    const nextNextSibling = new Int32Array(liveCount);
    const nextParent = new Int32Array(liveCount);
    const nextSubtreeCount = new Int32Array(liveCount);
    const nextCharCode = new Uint16Array(liveCount);
    const nextFlags = new Uint8Array(liveCount);
    const nextValues = new Array<V | undefined>(liveCount);

    Trie._compactCopyInto(
      this._firstChild,
      this._nextSibling,
      this._parent,
      this._subtreeCount,
      this._charCode,
      this._flags,
      this._values,
      this._root,
      nextFirstChild,
      nextNextSibling,
      nextParent,
      nextSubtreeCount,
      nextCharCode,
      nextFlags,
      nextValues
    );

    this._firstChild = nextFirstChild;
    this._nextSibling = nextNextSibling;
    this._parent = nextParent;
    this._subtreeCount = nextSubtreeCount;
    this._charCode = nextCharCode;
    this._flags = nextFlags;
    this._values = nextValues;
    this._root = 0;
    this._bumpEnd = liveCount;
    this._freeHead = NIL;
    this._freeCount = 0;
    this._bufferCapacity = liveCount;
    return this;
  }

  iterator(): IForwardIterator<[string, V]> {
    return new TrieEntryIterator<V>(this);
  }

  keys(): IForwardIterator<string> {
    return new TrieKeyIterator<V>(this);
  }

  values(): IForwardIterator<V> {
    return new TrieValueIterator<V>(this);
  }

  keysWithPrefix(prefix: string): IForwardIterator<string> {
    return new TrieKeyIterator<V>(this, prefix);
  }

  valuesWithPrefix(prefix: string): IForwardIterator<V> {
    return new TrieValueIterator<V>(this, prefix);
  }

  entriesWithPrefix(prefix: string): IForwardIterator<[string, V]> {
    return new TrieEntryIterator<V>(this, prefix);
  }

  [Symbol.iterator](): Iterator<[string, V]> {
    return new TrieEntryIterator<V>(this);
  }

  clone(): Trie<V> {
    const copy = new Trie<V>();
    return copy.copyFrom(this);
  }

  copyFrom(other: Trie<V>): this {
    if (other === this) {
      return this;
    }
    if (!Trie.isTrie(other)) {
      Trie._throwInvalidCopySource();
    }

    this.clear();

    const otherSize = other._size;
    if (otherSize === 0) {
      return this;
    }

    const otherBumpEnd = other._bumpEnd;
    const otherFreeCount = other._freeCount;
    const liveCount = (otherBumpEnd - otherFreeCount) | 0;

    if (this._bufferCapacity < liveCount) {
      this._allocateExactBuffers(liveCount);
    }

    if (otherFreeCount === 0) {
      const dstFc = this._firstChild;
      const dstNs = this._nextSibling;
      const dstP = this._parent;
      const dstSc = this._subtreeCount;
      const dstCc = this._charCode;
      const dstF = this._flags;
      const dstV = this._values;

      const srcFc = other._firstChild;
      const srcNs = other._nextSibling;
      const srcP = other._parent;
      const srcSc = other._subtreeCount;
      const srcCc = other._charCode;
      const srcF = other._flags;
      const srcV = other._values;

      for (let i = 0; i < liveCount; i++) {
        dstFc[i] = srcFc[i];
        dstNs[i] = srcNs[i];
        dstP[i] = srcP[i];
        dstSc[i] = srcSc[i];
        dstCc[i] = srcCc[i];
        dstF[i] = srcF[i];
        dstV[i] = srcV[i];
      }

      this._root = other._root;
    } else {
      Trie._compactCopyInto(
        other._firstChild,
        other._nextSibling,
        other._parent,
        other._subtreeCount,
        other._charCode,
        other._flags,
        other._values,
        other._root,
        this._firstChild,
        this._nextSibling,
        this._parent,
        this._subtreeCount,
        this._charCode,
        this._flags,
        this._values
      );

      this._root = 0;
    }

    this._size = otherSize;
    this._bumpEnd = liveCount;
    this._freeHead = NIL;
    this._freeCount = 0;
    return this;
  }

  toArray(): [string, V][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<[string, V]>(size);
    const iter = new TrieEntryIterator<V>(this);
    let i = 0;

    while (true) {
      const step = iter.next();
      if (step.done) {
        break;
      }
      result[i++] = [step.value[0], step.value[1]];
    }

    return result;
  }

  toMap(): Map<string, V> {
    const result = new Map<string, V>();
    if (this._size === 0) {
      return result;
    }

    const iter = new TrieEntryIterator<V>(this);
    while (true) {
      const step = iter.next();
      if (step.done) {
        break;
      }
      result.set(step.value[0], step.value[1]);
    }

    return result;
  }

  toString(): string {
    const size = this._size;
    if (size === 0) {
      return 'Trie(0) {}';
    }

    let items = '';
    let first = true;
    const iter = new TrieEntryIterator<V>(this);

    while (true) {
      const step = iter.next();
      if (step.done) {
        break;
      }
      if (!first) {
        items += ', ';
      }
      first = false;
      const rawV = step.value[1];
      const v = typeof rawV === 'string' ? `'${rawV}'` : String(rawV);
      items += `'${step.value[0]}' => ${v}`;
    }

    return `Trie(${size}) { ${items} }`;
  }

  toJSON(): [string, V][] {
    return this.toArray();
  }

  valueOf(): [string, V][] {
    return this.toArray();
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return this.toString();
  }

  private _findNode(str: string): number {
    let node = this._root;
    if (node === NIL) {
      return NIL;
    }

    const len = str.length;
    if (len === 0) {
      return node;
    }

    const firstChild = this._firstChild;
    const nextSibling = this._nextSibling;
    const charCode = this._charCode;

    for (let i = 0; i < len; i++) {
      const target = str.charCodeAt(i);
      let child = firstChild[node];
      while (child !== NIL && charCode[child] < target) {
        child = nextSibling[child];
      }
      if (child === NIL || charCode[child] !== target) {
        return NIL;
      }
      node = child;
    }

    return node;
  }

  private _acquireNode(parent: number, charCode: number): number {
    let id = this._freeHead;
    if (id !== NIL) {
      this._freeHead = this._nextSibling[id];
      this._freeCount = (this._freeCount - 1) | 0;
    } else {
      const bumpEnd = this._bumpEnd;
      if (bumpEnd === this._bufferCapacity) {
        this._grow(bumpEnd + 1);
      }
      id = bumpEnd;
      this._bumpEnd = (bumpEnd + 1) | 0;
    }

    this._firstChild[id] = NIL;
    this._nextSibling[id] = NIL;
    this._parent[id] = parent;
    this._subtreeCount[id] = 0;
    this._charCode[id] = charCode;
    this._flags[id] = TrieNodeFlag.Allocated;
    this._values[id] = undefined;
    return id;
  }

  private _releaseNode(id: number): void {
    this._values[id] = undefined;
    this._flags[id] = TrieNodeFlag.Pooled;
    this._firstChild[id] = NIL;
    this._parent[id] = NIL;
    this._subtreeCount[id] = 0;
    this._charCode[id] = 0;
    this._nextSibling[id] = this._freeHead;
    this._freeHead = id;
    this._freeCount = (this._freeCount + 1) | 0;
  }

  private _unlinkChild(parent: number, target: number): void {
    const firstChild = this._firstChild;
    const nextSibling = this._nextSibling;
    let curr = firstChild[parent];

    if (curr === target) {
      firstChild[parent] = nextSibling[target];
      nextSibling[target] = NIL;
      return;
    }

    let prev = curr;
    curr = nextSibling[curr];
    while (curr !== NIL) {
      if (curr === target) {
        nextSibling[prev] = nextSibling[target];
        nextSibling[target] = NIL;
        return;
      }
      prev = curr;
      curr = nextSibling[curr];
    }
  }

  private _releaseSubtree(subtreeRoot: number): void {
    const firstChild = this._firstChild;
    const nextSibling = this._nextSibling;
    const parentArr = this._parent;

    parentArr[subtreeRoot] = NIL;
    let curr = subtreeRoot;

    while (curr !== NIL) {
      const fc = firstChild[curr];
      if (fc !== NIL) {
        curr = fc;
      } else {
        const next = nextSibling[curr];
        const p = parentArr[curr];
        if (p !== NIL) {
          firstChild[p] = next;
        }
        this._releaseNode(curr);
        curr = next !== NIL ? next : p;
      }
    }
  }

  private _rollbackEmptyChain(startNode: number): void {
    const subtreeCount = this._subtreeCount;
    const parentArr = this._parent;
    let curr = startNode;

    while (curr !== NIL && subtreeCount[curr] === 0) {
      const parent = parentArr[curr];
      if (parent !== NIL) {
        this._unlinkChild(parent, curr);
      } else {
        this._root = NIL;
      }
      this._releaseNode(curr);
      curr = parent;
    }
  }

  private _grow(minRequired: number): void {
    if (minRequired > MAX_CAPACITY) {
      Trie._throwCapacityExceeded();
    }

    const currentCap = this._bufferCapacity;
    let nextCap = currentCap === 0 ? INITIAL_GROW_CAPACITY : currentCap * 2;
    if (nextCap > MAX_CAPACITY) {
      nextCap = MAX_CAPACITY;
    }
    if (nextCap < minRequired) {
      nextCap = minRequired;
    }

    this._reallocate(nextCap);
  }

  private _reallocate(targetCapacity: number): void {
    const limit = this._bumpEnd;
    const nextFirstChild = new Int32Array(targetCapacity);
    const nextNextSibling = new Int32Array(targetCapacity);
    const nextParent = new Int32Array(targetCapacity);
    const nextSubtreeCount = new Int32Array(targetCapacity);
    const nextCharCode = new Uint16Array(targetCapacity);
    const nextFlags = new Uint8Array(targetCapacity);
    const nextValues = new Array<V | undefined>(targetCapacity);

    if (limit > 0) {
      const oldFc = this._firstChild;
      const oldNs = this._nextSibling;
      const oldP = this._parent;
      const oldSc = this._subtreeCount;
      const oldCc = this._charCode;
      const oldF = this._flags;
      const oldV = this._values;

      for (let i = 0; i < limit; i++) {
        nextFirstChild[i] = oldFc[i];
        nextNextSibling[i] = oldNs[i];
        nextParent[i] = oldP[i];
        nextSubtreeCount[i] = oldSc[i];
        nextCharCode[i] = oldCc[i];
        nextFlags[i] = oldF[i];
        nextValues[i] = oldV[i];
      }
    }

    this._firstChild = nextFirstChild;
    this._nextSibling = nextNextSibling;
    this._parent = nextParent;
    this._subtreeCount = nextSubtreeCount;
    this._charCode = nextCharCode;
    this._flags = nextFlags;
    this._values = nextValues;
    this._bufferCapacity = targetCapacity;
  }

  private _allocateExactBuffers(capacity: number): void {
    this._firstChild = new Int32Array(capacity);
    this._nextSibling = new Int32Array(capacity);
    this._parent = new Int32Array(capacity);
    this._subtreeCount = new Int32Array(capacity);
    this._charCode = new Uint16Array(capacity);
    this._flags = new Uint8Array(capacity);
    this._values = new Array<V | undefined>(capacity);
    this._bufferCapacity = capacity;
  }

  private _resetEmptyBuffers(): void {
    this._firstChild = EMPTY_I32;
    this._nextSibling = EMPTY_I32;
    this._parent = EMPTY_I32;
    this._subtreeCount = EMPTY_I32;
    this._charCode = EMPTY_U16;
    this._flags = EMPTY_U8;
    this._values = EMPTY_BUFFER as (V | undefined)[];
    this._bufferCapacity = 0;
  }

  private static _compactCopyInto<V>(
    srcFirstChild: Int32Array,
    srcNextSibling: Int32Array,
    srcParent: Int32Array,
    srcSubtreeCount: Int32Array,
    srcCharCode: Uint16Array,
    srcFlags: Uint8Array,
    srcValues: (V | undefined)[],
    srcRoot: number,
    dstFirstChild: Int32Array,
    dstNextSibling: Int32Array,
    dstParentArr: Int32Array,
    dstSubtreeCount: Int32Array,
    dstCharCode: Uint16Array,
    dstFlags: Uint8Array,
    dstValues: (V | undefined)[]
  ): void {
    let writeIdx = 0;
    let srcCur = srcRoot;
    let dstParent = NIL;
    let dstPrevSibling = NIL;

    while (srcCur !== NIL) {
      const dst = writeIdx++;
      dstFirstChild[dst] = NIL;
      dstNextSibling[dst] = NIL;
      dstParentArr[dst] = dstParent;
      dstSubtreeCount[dst] = srcSubtreeCount[srcCur];
      dstCharCode[dst] = srcCharCode[srcCur];
      dstFlags[dst] = srcFlags[srcCur];
      dstValues[dst] = srcValues[srcCur];

      if (dstPrevSibling !== NIL) {
        dstNextSibling[dstPrevSibling] = dst;
      } else if (dstParent !== NIL) {
        dstFirstChild[dstParent] = dst;
      }

      const fc = srcFirstChild[srcCur];
      if (fc !== NIL) {
        dstParent = dst;
        dstPrevSibling = NIL;
        srcCur = fc;
      } else {
        let s = srcCur;
        let d = dst;
        while (s !== srcRoot && srcNextSibling[s] === NIL) {
          s = srcParent[s];
          d = dstParentArr[d];
        }
        if (s === srcRoot) {
          srcCur = NIL;
        } else {
          dstPrevSibling = d;
          dstParent = dstParentArr[d];
          srcCur = srcNextSibling[s];
        }
      }
    }
  }

  private static _assertValidInitialCapacity(initialCapacity: number): void {
    if (
      (initialCapacity | 0) !== initialCapacity ||
      initialCapacity < 0 ||
      initialCapacity > MAX_CAPACITY
    ) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly initialCapacity: number; readonly maxCapacity: number }>(
        `Trie initialCapacity must be an integer between 0 and ${MAX_CAPACITY}, received: ${String(initialCapacity)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { initialCapacity, maxCapacity: MAX_CAPACITY },
        }
      );
    }
  }

  private static _throwCapacityExceeded(): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly maxCapacity: number }>(
      `Trie arena node capacity cannot exceed MAX_CAPACITY (${MAX_CAPACITY}).`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { maxCapacity: MAX_CAPACITY },
      }
    );
  }

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'Trie.copyFrom expects another Trie instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}
/*#__PURE__*/ Object.defineProperty(Trie.prototype, TRIE_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});
