// src/containers/prefix/radix-tree/radix-tree.ts

import type { IForwardIterator } from '../../../core';
import { StdError } from '../../../errors';
import type { IRadixTree, IRadixTreeOptions } from './interfaces';
import {
  RadixTreeEntryIterator,
  RadixTreeKeyIterator,
  RadixTreeValueIterator,
  type IRadixTreeView
} from './iterators';

const NIL = -1;
const MAX_NODE_CAPACITY = 0x0fffffff;
const MAX_CHAR_CAPACITY = 0x3fffffff;
const INITIAL_NODE_CAPACITY = 16;
const INITIAL_CHAR_CAPACITY = 64;

const EMPTY_I32 = new Int32Array(0);
const EMPTY_U16 = new Uint16Array(0);
const EMPTY_BUFFER: readonly unknown[] = [];

const FLAG_POOLED = 0;
const FLAG_ALLOCATED = 0x10000;
const FLAG_TERMINAL = 0x20000;
const FIRST_CHAR_MASK = 0xffff;
const FLAGS_MASK = 0x30000;
const RADIX_TREE_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.RadixTree');

/**
 * Array-backed compressed prefix tree / PATRICIA (`string -> V`).
 *
 * Uses a 5-buffer AoSoA + SoA layout:
 * - `_topo` (`Int32Array`, stride 4): `[firstChild, nextSibling, parent, meta]`
 *   where `meta = (flags << 16) | firstChar`
 * - `_edges` (`Int32Array`, stride 2): `[edgeStart, edgeLen]`
 * - `_subtreeCount` (`Int32Array`): terminal entry count per subtree
 * - `_values`: associated terminal values
 * - `_charPool` (`Uint16Array`): flat UTF-16 code-unit arena for compressed edges
 *
 * Maintains PATRICIA minimality (eager pruning + single-child non-terminal coalescing),
 * raw UTF-16 ordering (`charCodeAt`), zero-allocation prefix queries, and stackless
 * lexicographical `IForwardIterator` traversal.
 *
 * @template V Type of stored values.
 */
export class RadixTree<V> implements IRadixTree<V>, IRadixTreeView<V> {
  /** @internal */
  _topo: Int32Array;
  /** @internal */
  _edges: Int32Array;
  private _subtreeCount: Int32Array;
  /** @internal */
  _values: (V | undefined)[];
  /** @internal */
  _charPool: Uint16Array;
  /** @internal */
  _root: number;
  /** @internal */
  _anchorMatchedLen: number;
  private _size: number;
  private _bumpEnd: number;
  private _freeHead: number;
  private _freeCount: number;
  private _bufferCapacity: number;
  private _charBumpEnd: number;
  private _liveChars: number;
  private _charCapacity: number;

  constructor(
    options?: IRadixTreeOptions,
    entries?: Iterable<readonly [string, V]>
  ) {
    const initialCapacity =
      options?.initialCapacity === undefined ? 0 : options.initialCapacity;
    RadixTree._assertValidInitialCapacity(initialCapacity);

    if (initialCapacity === 0) {
      this._topo = EMPTY_I32;
      this._edges = EMPTY_I32;
      this._subtreeCount = EMPTY_I32;
      this._values = EMPTY_BUFFER as (V | undefined)[];
      this._bufferCapacity = 0;
    } else {
      this._topo = new Int32Array(initialCapacity << 2);
      this._edges = new Int32Array(initialCapacity << 1);
      this._subtreeCount = new Int32Array(initialCapacity);
      this._values = new Array<V | undefined>(initialCapacity);
      this._bufferCapacity = initialCapacity;
    }

    this._charPool = EMPTY_U16;
    this._root = NIL;
    this._anchorMatchedLen = 0;
    this._size = 0;
    this._bumpEnd = 0;
    this._freeHead = NIL;
    this._freeCount = 0;
    this._charBumpEnd = 0;
    this._liveChars = 0;
    this._charCapacity = 0;

    if (entries !== undefined) {
      this.extend(entries);
    }
  }

  /**
   * Cross-realm type guard verifying whether `value` is a `RadixTree` instance
   * without `instanceof` or `in` for clean tree-shaking.
   */
  static isRadixTree(value: unknown): value is RadixTree<unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [RADIX_TREE_BRAND]?: unknown })[RADIX_TREE_BRAND] === true
    );
  }

  /**
   * Materializes a `RadixTree` populated sequentially from `source`.
   * When `source` is already a `RadixTree` and `options` is omitted, returns an independent `clone()`.
   */
  static from<V>(
    source: Iterable<readonly [string, V]>,
    options?: IRadixTreeOptions
  ): RadixTree<V> {
    if (options === undefined && RadixTree.isRadixTree(source)) {
      return (source as RadixTree<V>).clone();
    }
    return new RadixTree<V>(options, source);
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
    return 'RadixTree';
  }

  has(key: string): boolean {
    const node = this._findExactNode(key);
    return (
      node !== NIL && (this._topo[(node << 2) + 3] & FLAG_TERMINAL) !== 0
    );
  }

  get(key: string): V | undefined {
    const node = this._findExactNode(key);
    return node !== NIL && (this._topo[(node << 2) + 3] & FLAG_TERMINAL) !== 0
      ? this._values[node]
      : undefined;
  }

  hasPrefix(prefix: string): boolean {
    return this._findAnchor(prefix) !== NIL;
  }

  countWithPrefix(prefix: string): number {
    const node = this._findAnchor(prefix);
    return node === NIL ? 0 : this._subtreeCount[node];
  }

  longestPrefixOf(input: string): string | undefined {
    let node = this._root;
    if (node === NIL) {
      return undefined;
    }

    const topo = this._topo;
    const edges = this._edges;
    const charPool = this._charPool;
    let matchLen = (topo[(node << 2) + 3] & FLAG_TERMINAL) !== 0 ? 0 : -1;

    const len = input.length;
    let pos = 0;

    while (pos < len) {
      const target = input.charCodeAt(pos);
      let child = topo[node << 2];
      while (
        child !== NIL &&
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) < target
        ) {
        child = topo[(child << 2) + 1];
      }
      if (
        child === NIL ||
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) !== target
      ) {
        break;
      }

      const ebase = child << 1;
      const eStart = edges[ebase];
      const eLen = edges[ebase + 1];
      if (len - pos < eLen) {
        break;
      }

      let matched = true;
      for (let j = 1; j < eLen; j++) {
        if (input.charCodeAt(pos + j) !== charPool[eStart + j]) {
          matched = false;
          break;
        }
      }
      if (!matched) {
        break;
      }

      pos += eLen;
      node = child;
      if ((topo[(node << 2) + 3] & FLAG_TERMINAL) !== 0) {
        matchLen = pos;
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

    const topo = this._topo;
    const edges = this._edges;
    const charPool = this._charPool;
    let matchNode = (topo[(node << 2) + 3] & FLAG_TERMINAL) !== 0 ? node : NIL;

    const len = input.length;
    let pos = 0;

    while (pos < len) {
      const target = input.charCodeAt(pos);
      let child = topo[node << 2];
      while (
        child !== NIL &&
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) < target
        ) {
        child = topo[(child << 2) + 1];
      }
      if (
        child === NIL ||
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) !== target
      ) {
        break;
      }

      const ebase = child << 1;
      const eStart = edges[ebase];
      const eLen = edges[ebase + 1];
      if (len - pos < eLen) {
        break;
      }

      let matched = true;
      for (let j = 1; j < eLen; j++) {
        if (input.charCodeAt(pos + j) !== charPool[eStart + j]) {
          matched = false;
          break;
        }
      }
      if (!matched) {
        break;
      }

      pos += eLen;
      node = child;
      if ((topo[(node << 2) + 3] & FLAG_TERMINAL) !== 0) {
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

    const topo = this._topo;
    const edges = this._edges;
    const charPool = this._charPool;
    let matchNode = NIL;
    let matchLen = -1;
    if ((topo[(node << 2) + 3] & FLAG_TERMINAL) !== 0) {
      matchNode = node;
      matchLen = 0;
    }

    const len = input.length;
    let pos = 0;

    while (pos < len) {
      const target = input.charCodeAt(pos);
      let child = topo[node << 2];
      while (
        child !== NIL &&
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) < target
        ) {
        child = topo[(child << 2) + 1];
      }
      if (
        child === NIL ||
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) !== target
      ) {
        break;
      }

      const ebase = child << 1;
      const eStart = edges[ebase];
      const eLen = edges[ebase + 1];
      if (len - pos < eLen) {
        break;
      }

      let matched = true;
      for (let j = 1; j < eLen; j++) {
        if (input.charCodeAt(pos + j) !== charPool[eStart + j]) {
          matched = false;
          break;
        }
      }
      if (!matched) {
        break;
      }

      pos += eLen;
      node = child;
      if ((topo[(node << 2) + 3] & FLAG_TERMINAL) !== 0) {
        matchNode = node;
        matchLen = pos;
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

    const topo = this._topo;
    if ((topo[(node << 2) + 3] & FLAG_TERMINAL) !== 0) {
      return '';
    }

    const edges = this._edges;
    const charPool = this._charPool;
    const len = input.length;
    let pos = 0;

    while (pos < len) {
      const target = input.charCodeAt(pos);
      let child = topo[node << 2];
      while (
        child !== NIL &&
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) < target
        ) {
        child = topo[(child << 2) + 1];
      }
      if (
        child === NIL ||
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) !== target
      ) {
        return undefined;
      }

      const ebase = child << 1;
      const eStart = edges[ebase];
      const eLen = edges[ebase + 1];
      if (len - pos < eLen) {
        return undefined;
      }

      for (let j = 1; j < eLen; j++) {
        if (input.charCodeAt(pos + j) !== charPool[eStart + j]) {
          return undefined;
        }
      }

      pos += eLen;
      node = child;
      if ((topo[(node << 2) + 3] & FLAG_TERMINAL) !== 0) {
        return pos === len ? input : input.slice(0, pos);
      }
    }

    return undefined;
  }

  set(key: string, value: V): this {
    const len = key.length;

    if (this._root === NIL) {
      if (len === 0) {
        this._ensureNodeSpace(1);
        const root = this._acquireNode(NIL, 0, 0, 0);
        this._root = root;
        this._topo[(root << 2) + 3] |= FLAG_TERMINAL;
        this._values[root] = value;
        this._subtreeCount[root] = 1;
        this._size = 1;
        return this;
      }

      this._ensureNodeSpace(2);
      this._ensureCharSpace(len);

      const cStart = this._charBumpEnd;
      const charPool = this._charPool;
      for (let i = 0; i < len; i++) {
        charPool[cStart + i] = key.charCodeAt(i);
      }
      this._charBumpEnd = cStart + len;
      this._liveChars += len;

      const root = this._acquireNode(NIL, 0, 0, 0);
      const firstChar = charPool[cStart];
      const leaf = this._acquireNode(root, firstChar, cStart, len);
      this._root = root;

      const topo = this._topo;
      topo[root << 2] = leaf;
      topo[(leaf << 2) + 3] |= FLAG_TERMINAL;
      this._values[leaf] = value;
      this._subtreeCount[root] = 1;
      this._subtreeCount[leaf] = 1;
      this._size = 1;
      return this;
    }

    let node = this._root;
    let pos = 0;
    let topo = this._topo;
    let edges = this._edges;
    let charPool = this._charPool;

    while (pos < len) {
      const target = key.charCodeAt(pos);
      let prev = NIL;
      let child = topo[node << 2];

      while (
        child !== NIL &&
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) < target
        ) {
        prev = child;
        child = topo[(child << 2) + 1];
      }

      if (
        child === NIL ||
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) !== target
      ) {
        const rem = len - pos;
        this._ensureNodeSpace(1);
        this._ensureCharSpace(rem);

        charPool = this._charPool;
        const cStart = this._charBumpEnd;
        for (let j = 0; j < rem; j++) {
          charPool[cStart + j] = key.charCodeAt(pos + j);
        }
        this._charBumpEnd = cStart + rem;
        this._liveChars += rem;

        const leaf = this._acquireNode(node, target, cStart, rem);
        topo = this._topo;
        topo[(leaf << 2) + 1] = child;
        topo[(leaf << 2) + 3] |= FLAG_TERMINAL;
        if (prev === NIL) {
          topo[node << 2] = leaf;
        } else {
          topo[(prev << 2) + 1] = leaf;
        }
        this._values[leaf] = value;
        this._subtreeCount[leaf] = 1;
        this._size = (this._size + 1) | 0;
        this._incrementSubtreeCounts(node);
        return this;
      }

      const ebase = child << 1;
      const eStart = edges[ebase];
      const eLen = edges[ebase + 1];
      const rem = len - pos;
      const cmpLen = rem < eLen ? rem : eLen;

      let mismatch = cmpLen;
      for (let j = 1; j < cmpLen; j++) {
        if (key.charCodeAt(pos + j) !== charPool[eStart + j]) {
          mismatch = j;
          break;
        }
      }

      if (mismatch < eLen) {
        const splitOffset = pos + mismatch;
        if (splitOffset === len) {
          this._ensureNodeSpace(1);
          topo = this._topo;
          edges = this._edges;
          charPool = this._charPool;

          const curEStart = edges[child << 1];
          const mid = this._acquireNode(node, target, curEStart, mismatch);
          topo = this._topo;
          edges = this._edges;

          const midBase = mid << 2;
          const childBase = child << 2;
          topo[midBase + 1] = topo[childBase + 1];
          topo[midBase + 3] |= FLAG_TERMINAL;
          topo[midBase] = child;
          if (prev === NIL) {
            topo[node << 2] = mid;
          } else {
            topo[(prev << 2) + 1] = mid;
          }

          const childEbase = child << 1;
          edges[childEbase] = curEStart + mismatch;
          edges[childEbase + 1] = eLen - mismatch;
          const childFirst = charPool[curEStart + mismatch];
          topo[childBase + 3] = (topo[childBase + 3] & FLAGS_MASK) | childFirst;
          topo[childBase + 2] = mid;
          topo[childBase + 1] = NIL;

          this._values[mid] = value;
          this._subtreeCount[mid] = (this._subtreeCount[child] + 1) | 0;
          this._size = (this._size + 1) | 0;
          this._incrementSubtreeCounts(node);
          return this;
        }

        const tailLen = len - splitOffset;
        this._ensureNodeSpace(2);
        this._ensureCharSpace(tailLen);

        topo = this._topo;
        edges = this._edges;
        charPool = this._charPool;

        const cStart = this._charBumpEnd;
        for (let j = 0; j < tailLen; j++) {
          charPool[cStart + j] = key.charCodeAt(splitOffset + j);
        }
        this._charBumpEnd = cStart + tailLen;
        this._liveChars += tailLen;

        const curEStart = edges[child << 1];
        const mid = this._acquireNode(node, target, curEStart, mismatch);
        const leafFirst = charPool[cStart];
        const leaf = this._acquireNode(mid, leafFirst, cStart, tailLen);

        topo = this._topo;
        edges = this._edges;

        const midBase = mid << 2;
        const childBase = child << 2;
        const leafBase = leaf << 2;

        topo[midBase + 1] = topo[childBase + 1];
        if (prev === NIL) {
          topo[node << 2] = mid;
        } else {
          topo[(prev << 2) + 1] = mid;
        }

        const childEbase = child << 1;
        edges[childEbase] = curEStart + mismatch;
        edges[childEbase + 1] = eLen - mismatch;
        const childFirst = charPool[curEStart + mismatch];
        topo[childBase + 3] = (topo[childBase + 3] & FLAGS_MASK) | childFirst;
        topo[childBase + 2] = mid;

        topo[leafBase + 3] |= FLAG_TERMINAL;
        this._values[leaf] = value;
        this._subtreeCount[leaf] = 1;
        this._subtreeCount[mid] = (this._subtreeCount[child] + 1) | 0;

        if (leafFirst < childFirst) {
          topo[midBase] = leaf;
          topo[leafBase + 1] = child;
          topo[childBase + 1] = NIL;
        } else {
          topo[midBase] = child;
          topo[childBase + 1] = leaf;
          topo[leafBase + 1] = NIL;
        }

        this._size = (this._size + 1) | 0;
        this._incrementSubtreeCounts(node);
        return this;
      }

      pos += eLen;
      node = child;
    }

    const nodeMetaIdx = (node << 2) + 3;
    if ((topo[nodeMetaIdx] & FLAG_TERMINAL) !== 0) {
      this._values[node] = value;
      return this;
    }

    topo[nodeMetaIdx] |= FLAG_TERMINAL;
    this._values[node] = value;
    this._size = (this._size + 1) | 0;
    this._incrementSubtreeCounts(node);
    return this;
  }

  delete(key: string): boolean {
    const node = this._findExactNode(key);
    if (node === NIL) {
      return false;
    }

    const topo = this._topo;
    const base = node << 2;
    if ((topo[base + 3] & FLAG_TERMINAL) === 0) {
      return false;
    }

    topo[base + 3] &= ~FLAG_TERMINAL;
    this._values[node] = undefined;
    this._size = (this._size - 1) | 0;

    const subtreeCount = this._subtreeCount;
    let curr = node;
    while (curr !== NIL) {
      subtreeCount[curr] = (subtreeCount[curr] - 1) | 0;
      curr = topo[(curr << 2) + 2];
    }

    const fc = topo[base];
    if (fc === NIL) {
      const parent = topo[base + 2];
      if (parent === NIL) {
        this._root = NIL;
        this._releaseNode(node);
        return true;
      }

      this._unlinkChild(parent, node);
      this._releaseNode(node);

      if (parent === this._root) {
        if (subtreeCount[parent] === 0) {
          this._root = NIL;
          this._releaseNode(parent);
        }
      } else if ((topo[(parent << 2) + 3] & FLAG_TERMINAL) === 0) {
        const pFc = topo[parent << 2];
        if (pFc !== NIL && topo[(pFc << 2) + 1] === NIL) {
          this._coalesce(parent, pFc);
        }
      }
    } else if (node !== this._root && topo[(fc << 2) + 1] === NIL) {
      this._coalesce(node, fc);
    }

    return true;
  }

  deletePrefix(prefix: string): number {
    const node = this._findAnchor(prefix);
    if (node === NIL) {
      return 0;
    }

    const removed = this._subtreeCount[node];
    if (node === this._root) {
      this.clear();
      return removed;
    }

    const topo = this._topo;
    const subtreeCount = this._subtreeCount;
    const parent = topo[(node << 2) + 2];

    this._unlinkChild(parent, node);
    this._size = (this._size - removed) | 0;

    let curr = parent;
    while (curr !== NIL) {
      subtreeCount[curr] = (subtreeCount[curr] - removed) | 0;
      curr = topo[(curr << 2) + 2];
    }

    this._releaseSubtree(node);

    if (parent === this._root) {
      if (subtreeCount[parent] === 0) {
        this._root = NIL;
        this._releaseNode(parent);
      }
    } else if ((topo[(parent << 2) + 3] & FLAG_TERMINAL) === 0) {
      const pFc = topo[parent << 2];
      if (pFc !== NIL && topo[(pFc << 2) + 1] === NIL) {
        this._coalesce(parent, pFc);
      }
    }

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
    this._anchorMatchedLen = 0;
    this._size = 0;
    this._bumpEnd = 0;
    this._freeHead = NIL;
    this._freeCount = 0;
    this._charBumpEnd = 0;
    this._liveChars = 0;
    return this;
  }

  trim(): this {
    if (this._size === 0) {
      if (this._bufferCapacity !== 0 || this._charCapacity !== 0) {
        this._resetEmptyBuffers();
      }
      return this;
    }

    const bumpEnd = this._bumpEnd;
    const freeCount = this._freeCount;
    const liveChars = this._liveChars;

    if (freeCount === 0 && liveChars === this._charBumpEnd) {
      if (bumpEnd < this._bufferCapacity) {
        this._reallocateNodes(bumpEnd);
      }
      if (this._charBumpEnd < this._charCapacity) {
        this._reallocateCharPoolExact(this._charBumpEnd);
      }
      return this;
    }

    const liveNodes = (bumpEnd - freeCount) | 0;
    const nextTopo = new Int32Array(liveNodes << 2);
    const nextEdges = new Int32Array(liveNodes << 1);
    const nextSubtreeCount = new Int32Array(liveNodes);
    const nextValues = new Array<V | undefined>(liveNodes);
    const nextCharPool =
      liveChars === 0 ? EMPTY_U16 : new Uint16Array(liveChars);

    RadixTree._compactCopyInto(
      this._topo,
      this._edges,
      this._subtreeCount,
      this._values,
      this._charPool,
      this._root,
      nextTopo,
      nextEdges,
      nextSubtreeCount,
      nextValues,
      nextCharPool
    );

    this._topo = nextTopo;
    this._edges = nextEdges;
    this._subtreeCount = nextSubtreeCount;
    this._values = nextValues;
    this._charPool = nextCharPool;
    this._root = 0;
    this._bumpEnd = liveNodes;
    this._freeHead = NIL;
    this._freeCount = 0;
    this._bufferCapacity = liveNodes;
    this._charBumpEnd = liveChars;
    this._charCapacity = liveChars;
    return this;
  }

  iterator(): IForwardIterator<[string, V]> {
    return new RadixTreeEntryIterator<V>(this);
  }

  keys(): IForwardIterator<string> {
    return new RadixTreeKeyIterator<V>(this);
  }

  values(): IForwardIterator<V> {
    return new RadixTreeValueIterator<V>(this);
  }

  keysWithPrefix(prefix: string): IForwardIterator<string> {
    return new RadixTreeKeyIterator<V>(this, prefix);
  }

  valuesWithPrefix(prefix: string): IForwardIterator<V> {
    return new RadixTreeValueIterator<V>(this, prefix);
  }

  entriesWithPrefix(prefix: string): IForwardIterator<[string, V]> {
    return new RadixTreeEntryIterator<V>(this, prefix);
  }

  [Symbol.iterator](): Iterator<[string, V]> {
    return new RadixTreeEntryIterator<V>(this);
  }

  clone(): RadixTree<V> {
    const copy = new RadixTree<V>();
    return copy.copyFrom(this);
  }

  copyFrom(other: RadixTree<V>): this {
    if (other === this) {
      return this;
    }
    const candidate: unknown = other;
    if (!RadixTree.isRadixTree(candidate)) {
      RadixTree._throwInvalidCopySource();
    }

    this.clear();

    const otherSize = other._size;
    if (otherSize === 0) {
      return this;
    }

    const otherBumpEnd = other._bumpEnd;
    const otherFreeCount = other._freeCount;
    const liveNodes = (otherBumpEnd - otherFreeCount) | 0;
    const liveChars = other._liveChars;

    if (this._bufferCapacity < liveNodes) {
      this._allocateExactNodes(liveNodes);
    }
    if (this._charCapacity < liveChars) {
      this._charPool = new Uint16Array(liveChars);
      this._charCapacity = liveChars;
    }

    if (otherFreeCount === 0 && liveChars === other._charBumpEnd) {
      const dstTopo = this._topo;
      const dstEdges = this._edges;
      const dstSc = this._subtreeCount;
      const dstV = this._values;
      const dstPool = this._charPool;

      const srcTopo = other._topo;
      const srcEdges = other._edges;
      const srcSc = other._subtreeCount;
      const srcV = other._values;
      const srcPool = other._charPool;

      const topoCount = liveNodes << 2;
      for (let i = 0; i < topoCount; i++) {
        dstTopo[i] = srcTopo[i];
      }
      const edgeCount = liveNodes << 1;
      for (let i = 0; i < edgeCount; i++) {
        dstEdges[i] = srcEdges[i];
      }
      for (let i = 0; i < liveNodes; i++) {
        dstSc[i] = srcSc[i];
        dstV[i] = srcV[i];
      }
      for (let i = 0; i < liveChars; i++) {
        dstPool[i] = srcPool[i];
      }

      this._root = other._root;
    } else {
      RadixTree._compactCopyInto(
        other._topo,
        other._edges,
        other._subtreeCount,
        other._values,
        other._charPool,
        other._root,
        this._topo,
        this._edges,
        this._subtreeCount,
        this._values,
        this._charPool
      );
      this._root = 0;
    }

    this._size = otherSize;
    this._bumpEnd = liveNodes;
    this._freeHead = NIL;
    this._freeCount = 0;
    this._charBumpEnd = liveChars;
    this._liveChars = liveChars;
    return this;
  }

  toArray(): [string, V][] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<[string, V]>(size);
    const iter = new RadixTreeEntryIterator<V>(this);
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

    const iter = new RadixTreeEntryIterator<V>(this);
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
      return 'RadixTree(0) {}';
    }

    let items = '';
    let first = true;
    const iter = new RadixTreeEntryIterator<V>(this);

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

    return `RadixTree(${size}) { ${items} }`;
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

  /** @internal */
  _findAnchor(prefix: string): number {
    let node = this._root;
    if (node === NIL) {
      this._anchorMatchedLen = 0;
      return NIL;
    }

    const len = prefix.length;
    if (len === 0) {
      this._anchorMatchedLen = 0;
      return node;
    }

    const topo = this._topo;
    const edges = this._edges;
    const charPool = this._charPool;
    let pos = 0;

    while (pos < len) {
      const target = prefix.charCodeAt(pos);
      let child = topo[node << 2];
      while (
        child !== NIL &&
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) < target
        ) {
        child = topo[(child << 2) + 1];
      }
      if (
        child === NIL ||
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) !== target
      ) {
        this._anchorMatchedLen = 0;
        return NIL;
      }

      const ebase = child << 1;
      const eStart = edges[ebase];
      const eLen = edges[ebase + 1];
      const rem = len - pos;
      const cmpLen = rem < eLen ? rem : eLen;

      for (let j = 1; j < cmpLen; j++) {
        if (prefix.charCodeAt(pos + j) !== charPool[eStart + j]) {
          this._anchorMatchedLen = 0;
          return NIL;
        }
      }

      if (rem <= eLen) {
        this._anchorMatchedLen = rem;
        return child;
      }

      pos += eLen;
      node = child;
    }

    this._anchorMatchedLen = 0;
    return NIL;
  }

  private _findExactNode(key: string): number {
    let node = this._root;
    if (node === NIL) {
      return NIL;
    }

    const len = key.length;
    if (len === 0) {
      return node;
    }

    const topo = this._topo;
    const edges = this._edges;
    const charPool = this._charPool;
    let pos = 0;

    while (pos < len) {
      const target = key.charCodeAt(pos);
      let child = topo[node << 2];
      while (
        child !== NIL &&
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) < target
        ) {
        child = topo[(child << 2) + 1];
      }
      if (
        child === NIL ||
        (topo[(child << 2) + 3] & FIRST_CHAR_MASK) !== target
      ) {
        return NIL;
      }

      const ebase = child << 1;
      const eStart = edges[ebase];
      const eLen = edges[ebase + 1];
      if (len - pos < eLen) {
        return NIL;
      }

      for (let j = 1; j < eLen; j++) {
        if (key.charCodeAt(pos + j) !== charPool[eStart + j]) {
          return NIL;
        }
      }

      pos += eLen;
      node = child;
    }

    return node;
  }

  private _incrementSubtreeCounts(startNode: number): void {
    const topo = this._topo;
    const subtreeCount = this._subtreeCount;
    let curr = startNode;
    while (curr !== NIL) {
      subtreeCount[curr] = (subtreeCount[curr] + 1) | 0;
      curr = topo[(curr << 2) + 2];
    }
  }

  private _ensureNodeSpace(neededNodes: number): void {
    const available =
      (this._freeCount + (this._bufferCapacity - this._bumpEnd)) | 0;
    if (available >= neededNodes) {
      return;
    }

    const minRequired = this._bumpEnd + (neededNodes - this._freeCount);
    if (minRequired > MAX_NODE_CAPACITY) {
      RadixTree._throwCapacityExceeded();
    }

    this._growNodes(minRequired);
  }

  private _ensureCharSpace(neededChars: number): void {
    if (this._charBumpEnd + neededChars <= this._charCapacity) {
      return;
    }

    const requiredLive = this._liveChars + neededChars;
    if (requiredLive > MAX_CHAR_CAPACITY) {
      RadixTree._throwCharCapacityExceeded();
    }

    const currentCap = this._charCapacity;
    let nextCap: number;
    if (
      currentCap > 0 &&
      requiredLive <= currentCap &&
      this._liveChars <= (currentCap >>> 1)
    ) {
      nextCap = currentCap;
    } else {
      nextCap = currentCap === 0 ? INITIAL_CHAR_CAPACITY : currentCap * 2;
      if (nextCap > MAX_CHAR_CAPACITY) {
        nextCap = MAX_CHAR_CAPACITY;
      }
      if (nextCap < requiredLive) {
        nextCap = requiredLive;
      }
    }

    const nextPool = new Uint16Array(nextCap);
    const oldPool = this._charPool;
    const topo = this._topo;
    const edges = this._edges;
    const limit = this._bumpEnd;
    const root = this._root;
    let writePos = 0;

    for (let id = 0; id < limit; id++) {
      if (id === root || (topo[(id << 2) + 3] & FLAG_ALLOCATED) === 0) {
        continue;
      }
      const ebase = id << 1;
      const start = edges[ebase];
      const len = edges[ebase + 1];
      edges[ebase] = writePos;
      for (let j = 0; j < len; j++) {
        nextPool[writePos + j] = oldPool[start + j];
      }
      writePos += len;
    }

    this._charPool = nextPool;
    this._charBumpEnd = writePos;
    this._charCapacity = nextCap;
  }

  private _acquireNode(
    parent: number,
    firstChar: number,
    edgeStart: number,
    edgeLen: number
  ): number {
    let id = this._freeHead;
    if (id !== NIL) {
      this._freeHead = this._topo[(id << 2) + 1];
      this._freeCount = (this._freeCount - 1) | 0;
    } else {
      id = this._bumpEnd;
      this._bumpEnd = (id + 1) | 0;
    }

    const base = id << 2;
    const topo = this._topo;
    topo[base] = NIL;
    topo[base + 1] = NIL;
    topo[base + 2] = parent;
    topo[base + 3] = FLAG_ALLOCATED | (firstChar & FIRST_CHAR_MASK);

    const ebase = id << 1;
    const edges = this._edges;
    edges[ebase] = edgeStart;
    edges[ebase + 1] = edgeLen;

    this._subtreeCount[id] = 0;
    this._values[id] = undefined;
    return id;
  }

  private _releaseNode(id: number): void {
    const ebase = id << 1;
    const edges = this._edges;
    const eLen = edges[ebase + 1];
    if (eLen > 0) {
      this._liveChars -= eLen;
      edges[ebase] = 0;
      edges[ebase + 1] = 0;
    }

    this._values[id] = undefined;
    this._subtreeCount[id] = 0;

    const base = id << 2;
    const topo = this._topo;
    topo[base] = NIL;
    topo[base + 1] = this._freeHead;
    topo[base + 2] = NIL;
    topo[base + 3] = FLAG_POOLED;

    this._freeHead = id;
    this._freeCount = (this._freeCount + 1) | 0;
  }

  private _unlinkChild(parent: number, target: number): void {
    const topo = this._topo;
    const targetNextIdx = (target << 2) + 1;
    let curr = topo[parent << 2];

    if (curr === target) {
      topo[parent << 2] = topo[targetNextIdx];
      topo[targetNextIdx] = NIL;
      return;
    }

    let prev = curr;
    curr = topo[(curr << 2) + 1];
    while (curr !== NIL) {
      if (curr === target) {
        topo[(prev << 2) + 1] = topo[targetNextIdx];
        topo[targetNextIdx] = NIL;
        return;
      }
      prev = curr;
      curr = topo[(curr << 2) + 1];
    }
  }

  private _coalesce(node: number, onlyChild: number): void {
    const edges = this._edges;
    const nEbase = node << 1;
    const nStart = edges[nEbase];
    const nLen = edges[nEbase + 1];

    const cEbase = onlyChild << 1;
    const cStart = edges[cEbase];
    const cLen = edges[cEbase + 1];
    const mergedLen = nLen + cLen;

    if (nStart + nLen === cStart) {
      edges[cEbase] = nStart;
      edges[cEbase + 1] = mergedLen;
    } else if (this._charBumpEnd + mergedLen <= this._charCapacity) {
      const dst = this._charBumpEnd;
      const pool = this._charPool;
      for (let j = 0; j < nLen; j++) {
        pool[dst + j] = pool[nStart + j];
      }
      for (let j = 0; j < cLen; j++) {
        pool[dst + nLen + j] = pool[cStart + j];
      }
      this._charBumpEnd = dst + mergedLen;
      edges[cEbase] = dst;
      edges[cEbase + 1] = mergedLen;
    } else {
      const cap = this._charCapacity;
      const nextPool = new Uint16Array(cap);
      const oldPool = this._charPool;
      const topo = this._topo;
      const limit = this._bumpEnd;
      const root = this._root;
      let writePos = 0;

      for (let id = 0; id < limit; id++) {
        if (
          id === root ||
          id === node ||
          id === onlyChild ||
          (topo[(id << 2) + 3] & FLAG_ALLOCATED) === 0
        ) {
          continue;
        }
        const ebase = id << 1;
        const start = edges[ebase];
        const len = edges[ebase + 1];
        edges[ebase] = writePos;
        for (let j = 0; j < len; j++) {
          nextPool[writePos + j] = oldPool[start + j];
        }
        writePos += len;
      }

      edges[cEbase] = writePos;
      edges[cEbase + 1] = mergedLen;
      for (let j = 0; j < nLen; j++) {
        nextPool[writePos + j] = oldPool[nStart + j];
      }
      for (let j = 0; j < cLen; j++) {
        nextPool[writePos + nLen + j] = oldPool[cStart + j];
      }
      writePos += mergedLen;

      this._charPool = nextPool;
      this._charBumpEnd = writePos;
    }

    const topo = this._topo;
    const nBase = node << 2;
    const grandParent = topo[nBase + 2];
    const nodeNextSib = topo[nBase + 1];
    const nodeFirstChar = topo[nBase + 3] & FIRST_CHAR_MASK;

    if (topo[grandParent << 2] === node) {
      topo[grandParent << 2] = onlyChild;
    } else {
      let prev = topo[grandParent << 2];
      while (topo[(prev << 2) + 1] !== node) {
        prev = topo[(prev << 2) + 1];
      }
      topo[(prev << 2) + 1] = onlyChild;
    }

    const cBase = onlyChild << 2;
    topo[cBase + 1] = nodeNextSib;
    topo[cBase + 2] = grandParent;
    topo[cBase + 3] = (topo[cBase + 3] & FLAGS_MASK) | nodeFirstChar;

    edges[nEbase] = 0;
    edges[nEbase + 1] = 0;
    this._releaseNode(node);
  }

  private _releaseSubtree(subtreeRoot: number): void {
    const topo = this._topo;
    topo[(subtreeRoot << 2) + 2] = NIL;
    let curr = subtreeRoot;

    while (curr !== NIL) {
      const base = curr << 2;
      const fc = topo[base];
      if (fc !== NIL) {
        curr = fc;
      } else {
        const next = topo[base + 1];
        const p = topo[base + 2];
        if (p !== NIL) {
          topo[p << 2] = next;
        }
        this._releaseNode(curr);
        curr = next !== NIL ? next : p;
      }
    }
  }

  private _growNodes(minRequired: number): void {
    const currentCap = this._bufferCapacity;
    let nextCap = currentCap === 0 ? INITIAL_NODE_CAPACITY : currentCap * 2;
    if (nextCap > MAX_NODE_CAPACITY) {
      nextCap = MAX_NODE_CAPACITY;
    }
    if (nextCap < minRequired) {
      nextCap = minRequired;
    }
    this._reallocateNodes(nextCap);
  }

  private _reallocateNodes(targetCapacity: number): void {
    const limit = this._bumpEnd;
    const nextTopo = new Int32Array(targetCapacity << 2);
    const nextEdges = new Int32Array(targetCapacity << 1);
    const nextSubtreeCount = new Int32Array(targetCapacity);
    const nextValues = new Array<V | undefined>(targetCapacity);

    if (limit > 0) {
      const oldTopo = this._topo;
      const oldEdges = this._edges;
      const oldSc = this._subtreeCount;
      const oldV = this._values;

      const topoCount = limit << 2;
      for (let i = 0; i < topoCount; i++) {
        nextTopo[i] = oldTopo[i];
      }
      const edgeCount = limit << 1;
      for (let i = 0; i < edgeCount; i++) {
        nextEdges[i] = oldEdges[i];
      }
      for (let i = 0; i < limit; i++) {
        nextSubtreeCount[i] = oldSc[i];
        nextValues[i] = oldV[i];
      }
    }

    this._topo = nextTopo;
    this._edges = nextEdges;
    this._subtreeCount = nextSubtreeCount;
    this._values = nextValues;
    this._bufferCapacity = targetCapacity;
  }

  private _reallocateCharPoolExact(targetCapacity: number): void {
    if (targetCapacity === 0) {
      this._charPool = EMPTY_U16;
      this._charCapacity = 0;
      return;
    }

    const nextPool = new Uint16Array(targetCapacity);
    const oldPool = this._charPool;
    const limit = this._charBumpEnd;
    for (let i = 0; i < limit; i++) {
      nextPool[i] = oldPool[i];
    }
    this._charPool = nextPool;
    this._charCapacity = targetCapacity;
  }

  private _allocateExactNodes(capacity: number): void {
    this._topo = new Int32Array(capacity << 2);
    this._edges = new Int32Array(capacity << 1);
    this._subtreeCount = new Int32Array(capacity);
    this._values = new Array<V | undefined>(capacity);
    this._bufferCapacity = capacity;
  }

  private _resetEmptyBuffers(): void {
    this._topo = EMPTY_I32;
    this._edges = EMPTY_I32;
    this._subtreeCount = EMPTY_I32;
    this._values = EMPTY_BUFFER as (V | undefined)[];
    this._charPool = EMPTY_U16;
    this._bufferCapacity = 0;
    this._charCapacity = 0;
  }

  private static _compactCopyInto<V>(
    srcTopo: Int32Array,
    srcEdges: Int32Array,
    srcSubtreeCount: Int32Array,
    srcValues: (V | undefined)[],
    srcCharPool: Uint16Array,
    srcRoot: number,
    dstTopo: Int32Array,
    dstEdges: Int32Array,
    dstSubtreeCount: Int32Array,
    dstValues: (V | undefined)[],
    dstCharPool: Uint16Array
  ): void {
    let writeNode = 0;
    let writeChar = 0;
    let srcCur = srcRoot;
    let dstParent = NIL;
    let dstPrevSibling = NIL;

    while (srcCur !== NIL) {
      const dst = writeNode++;
      const sBase = srcCur << 2;
      const dBase = dst << 2;

      dstTopo[dBase] = NIL;
      dstTopo[dBase + 1] = NIL;
      dstTopo[dBase + 2] = dstParent;
      dstTopo[dBase + 3] = srcTopo[sBase + 3];
      dstSubtreeCount[dst] = srcSubtreeCount[srcCur];
      dstValues[dst] = srcValues[srcCur];

      const sEbase = srcCur << 1;
      const dEbase = dst << 1;
      const eLen = srcEdges[sEbase + 1];
      if (eLen > 0) {
        const eStart = srcEdges[sEbase];
        dstEdges[dEbase] = writeChar;
        dstEdges[dEbase + 1] = eLen;
        for (let j = 0; j < eLen; j++) {
          dstCharPool[writeChar + j] = srcCharPool[eStart + j];
        }
        writeChar += eLen;
      } else {
        dstEdges[dEbase] = 0;
        dstEdges[dEbase + 1] = 0;
      }

      if (dstPrevSibling !== NIL) {
        dstTopo[(dstPrevSibling << 2) + 1] = dst;
      } else if (dstParent !== NIL) {
        dstTopo[dstParent << 2] = dst;
      }

      const fc = srcTopo[sBase];
      if (fc !== NIL) {
        dstParent = dst;
        dstPrevSibling = NIL;
        srcCur = fc;
      } else {
        let s = srcCur;
        let d = dst;
        while (s !== srcRoot && srcTopo[(s << 2) + 1] === NIL) {
          s = srcTopo[(s << 2) + 2];
          d = dstTopo[(d << 2) + 2];
        }
        if (s === srcRoot) {
          srcCur = NIL;
        } else {
          dstPrevSibling = d;
          dstParent = dstTopo[(d << 2) + 2];
          srcCur = srcTopo[(s << 2) + 1];
        }
      }
    }
  }

  private static _assertValidInitialCapacity(initialCapacity: number): void {
    if (
      (initialCapacity | 0) !== initialCapacity ||
      initialCapacity < 0 ||
      initialCapacity > MAX_NODE_CAPACITY
    ) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly initialCapacity: number; readonly maxNodeCapacity: number }>(
        `RadixTree initialCapacity must be an integer between 0 and ${MAX_NODE_CAPACITY}, received: ${String(initialCapacity)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { initialCapacity, maxNodeCapacity: MAX_NODE_CAPACITY },
        }
      );
    }
  }

  private static _throwCapacityExceeded(): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly maxNodeCapacity: number }>(
      `RadixTree arena node capacity cannot exceed MAX_NODE_CAPACITY (${MAX_NODE_CAPACITY}).`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { maxNodeCapacity: MAX_NODE_CAPACITY },
      }
    );
  }

  private static _throwCharCapacityExceeded(): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly maxCharCapacity: number }>(
      `RadixTree character pool capacity cannot exceed MAX_CHAR_CAPACITY (${MAX_CHAR_CAPACITY}).`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { maxCharCapacity: MAX_CHAR_CAPACITY },
      }
    );
  }

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'RadixTree.copyFrom expects another RadixTree instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}
/*#__PURE__*/ Object.defineProperty(RadixTree.prototype, RADIX_TREE_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});
