// src/containers/prefix/radix-tree/iterators.ts

import { IteratorKind } from '../../../core';
import type { IForwardIterator, IteratorStep } from '../../../core';

const NIL = -1;
const FLAG_TERMINAL_SHIFTED = 0x20000;
const INITIAL_CHAR_BUF_CAPACITY = 64;
const EMPTY_U16 = new Uint16Array(0);

/**
 * Internal read-only view of a `RadixTree` shared with forward iterators.
 * Keeps prefix-anchor resolution and arena buffers decoupled from `iterators.ts`.
 *
 * @internal
 */
export interface IRadixTreeView<V> {
  readonly _topo: Int32Array;
  readonly _edges: Int32Array;
  readonly _charPool: Uint16Array;
  readonly _values: (V | undefined)[];
  readonly _root: number;
  readonly _anchorMatchedLen: number;
  _findAnchor(prefix: string): number;
}

function materializeString(buf: Uint16Array, len: number): string {
  if (len === 0) {
    return '';
  }
  if (len === 1) {
    return String.fromCharCode(buf[0]);
  }

  let out = '';
  let i = 0;
  const limit = len - 7;
  while (i < limit) {
    out += String.fromCharCode(
      buf[i],
      buf[i + 1],
      buf[i + 2],
      buf[i + 3],
      buf[i + 4],
      buf[i + 5],
      buf[i + 6],
      buf[i + 7]
    );
    i += 8;
  }
  while (i < len) {
    out += String.fromCharCode(buf[i++]);
  }
  return out;
}

function growCharBuf(
  buf: Uint16Array,
  usedLen: number,
  minRequired: number
): Uint16Array {
  let nextCap = buf.length === 0 ? INITIAL_CHAR_BUF_CAPACITY : buf.length * 2;
  if (nextCap < minRequired) {
    nextCap = minRequired;
  }
  const next = new Uint16Array(nextCap);
  for (let i = 0; i < usedLen; i++) {
    next[i] = buf[i];
  }
  return next;
}

/**
 * Stackless lexicographical forward iterator yielding `[string, V]` pairs
 * for all entries (or entries matching `prefix`) in UTF-16 code unit order.
 *
 * @warning Reuses a shared mutable `[string, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class RadixTreeEntryIterator<V> implements IForwardIterator<[string, V]> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: IRadixTreeView<V>;
  private readonly _prefix: string;
  private _anchorNode: number;
  private _cursor: number;
  private _charBuf: Uint16Array;
  private _bufLen: number;
  private _currentIndex: number;
  private readonly _pair: [string, V];
  private readonly _stepResult: { value: [string, V] | undefined; done: boolean };

  constructor(view: IRadixTreeView<V>, prefix = '') {
    this._view = view;
    this._prefix = prefix;
    this._anchorNode = NIL;
    this._cursor = NIL;
    this._charBuf = EMPTY_U16;
    this._bufLen = 0;
    this._currentIndex = 0;
    this._pair = [undefined as unknown as string, undefined as unknown as V];
    this._stepResult = {
      value: undefined,
      done: false
    };

    this.reset();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    const prefix = this._prefix;
    const anchor = view._findAnchor(prefix);
    this._anchorNode = anchor;
    this._cursor = anchor;

    if (anchor === NIL || anchor === view._root) {
      this._bufLen = 0;
    } else {
      const ebase = anchor << 1;
      const edgeStart = view._edges[ebase];
      const edgeLen = view._edges[ebase + 1];
      const matched = view._anchorMatchedLen;
      const remain = edgeLen - matched;
      const prefixLen = prefix.length;
      const totalLen = prefixLen + remain;

      if (this._charBuf.length < totalLen) {
        this._charBuf = new Uint16Array(
          totalLen > INITIAL_CHAR_BUF_CAPACITY
            ? totalLen
            : INITIAL_CHAR_BUF_CAPACITY
        );
      }

      const buf = this._charBuf;
      for (let i = 0; i < prefixLen; i++) {
        buf[i] = prefix.charCodeAt(i);
      }
      if (remain > 0) {
        const charPool = view._charPool;
        const srcOffset = edgeStart + matched;
        for (let j = 0; j < remain; j++) {
          buf[prefixLen + j] = charPool[srcOffset + j];
        }
      }
      this._bufLen = totalLen;
    }

    this._currentIndex = 0;
    this._pair[0] = undefined as unknown as string;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[string, V]> {
    const view = this._view;
    const topo = view._topo;
    const edges = view._edges;
    const charPool = view._charPool;
    const anchor = this._anchorNode;

    let cursor = this._cursor;
    let buf = this._charBuf;
    let bufLen = this._bufLen;

    while (cursor !== NIL) {
      const base = cursor << 2;
      const isTerminal = (topo[base + 3] & FLAG_TERMINAL_SHIFTED) !== 0;
      let key: string | undefined;
      let val: V | undefined;

      if (isTerminal) {
        key =
          bufLen === this._prefix.length
            ? this._prefix
            : materializeString(buf, bufLen);
        val = view._values[cursor] as V;
      }

      const fc = topo[base];
      if (fc !== NIL) {
        cursor = fc;
        const ebase = fc << 1;
        const eStart = edges[ebase];
        const eLen = edges[ebase + 1];
        if (bufLen + eLen > buf.length) {
          buf = growCharBuf(buf, bufLen, bufLen + eLen);
          this._charBuf = buf;
        }
        for (let j = 0; j < eLen; j++) {
          buf[bufLen + j] = charPool[eStart + j];
        }
        bufLen += eLen;
      } else {
        while (cursor !== anchor && topo[(cursor << 2) + 1] === NIL) {
          bufLen -= edges[(cursor << 1) + 1];
          cursor = topo[(cursor << 2) + 2];
        }
        if (cursor === anchor) {
          cursor = NIL;
        } else {
          bufLen -= edges[(cursor << 1) + 1];
          cursor = topo[(cursor << 2) + 1];
          const ebase = cursor << 1;
          const eStart = edges[ebase];
          const eLen = edges[ebase + 1];
          if (bufLen + eLen > buf.length) {
            buf = growCharBuf(buf, bufLen, bufLen + eLen);
            this._charBuf = buf;
          }
          for (let j = 0; j < eLen; j++) {
            buf[bufLen + j] = charPool[eStart + j];
          }
          bufLen += eLen;
        }
      }

      if (isTerminal) {
        this._cursor = cursor;
        this._bufLen = bufLen;
        this._currentIndex++;
        this._pair[0] = key as string;
        this._pair[1] = val as V;
        this._stepResult.value = this._pair;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<[string, V]>;
      }
    }

    this._cursor = NIL;
    this._bufLen = bufLen;
    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<[string, V]> {
    return this;
  }

  private _returnDone(): IteratorStep<[string, V]> {
    this._pair[0] = undefined as unknown as string;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<[string, V]>;
  }
}

/**
 * Stackless lexicographical forward iterator over stored keys
 * (or keys matching `prefix`) in UTF-16 code unit order.
 */
export class RadixTreeKeyIterator<V> implements IForwardIterator<string> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: IRadixTreeView<V>;
  private readonly _prefix: string;
  private _anchorNode: number;
  private _cursor: number;
  private _charBuf: Uint16Array;
  private _bufLen: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: string | undefined; done: boolean };

  constructor(view: IRadixTreeView<V>, prefix = '') {
    this._view = view;
    this._prefix = prefix;
    this._anchorNode = NIL;
    this._cursor = NIL;
    this._charBuf = EMPTY_U16;
    this._bufLen = 0;
    this._currentIndex = 0;
    this._stepResult = {
      value: undefined,
      done: false
    };

    this.reset();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    const prefix = this._prefix;
    const anchor = view._findAnchor(prefix);
    this._anchorNode = anchor;
    this._cursor = anchor;

    if (anchor === NIL || anchor === view._root) {
      this._bufLen = 0;
    } else {
      const ebase = anchor << 1;
      const edgeStart = view._edges[ebase];
      const edgeLen = view._edges[ebase + 1];
      const matched = view._anchorMatchedLen;
      const remain = edgeLen - matched;
      const prefixLen = prefix.length;
      const totalLen = prefixLen + remain;

      if (this._charBuf.length < totalLen) {
        this._charBuf = new Uint16Array(
          totalLen > INITIAL_CHAR_BUF_CAPACITY
            ? totalLen
            : INITIAL_CHAR_BUF_CAPACITY
        );
      }

      const buf = this._charBuf;
      for (let i = 0; i < prefixLen; i++) {
        buf[i] = prefix.charCodeAt(i);
      }
      if (remain > 0) {
        const charPool = view._charPool;
        const srcOffset = edgeStart + matched;
        for (let j = 0; j < remain; j++) {
          buf[prefixLen + j] = charPool[srcOffset + j];
        }
      }
      this._bufLen = totalLen;
    }

    this._currentIndex = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<string> {
    const view = this._view;
    const topo = view._topo;
    const edges = view._edges;
    const charPool = view._charPool;
    const anchor = this._anchorNode;

    let cursor = this._cursor;
    let buf = this._charBuf;
    let bufLen = this._bufLen;

    while (cursor !== NIL) {
      const base = cursor << 2;
      const isTerminal = (topo[base + 3] & FLAG_TERMINAL_SHIFTED) !== 0;
      let key: string | undefined;

      if (isTerminal) {
        key =
          bufLen === this._prefix.length
            ? this._prefix
            : materializeString(buf, bufLen);
      }

      const fc = topo[base];
      if (fc !== NIL) {
        cursor = fc;
        const ebase = fc << 1;
        const eStart = edges[ebase];
        const eLen = edges[ebase + 1];
        if (bufLen + eLen > buf.length) {
          buf = growCharBuf(buf, bufLen, bufLen + eLen);
          this._charBuf = buf;
        }
        for (let j = 0; j < eLen; j++) {
          buf[bufLen + j] = charPool[eStart + j];
        }
        bufLen += eLen;
      } else {
        while (cursor !== anchor && topo[(cursor << 2) + 1] === NIL) {
          bufLen -= edges[(cursor << 1) + 1];
          cursor = topo[(cursor << 2) + 2];
        }
        if (cursor === anchor) {
          cursor = NIL;
        } else {
          bufLen -= edges[(cursor << 1) + 1];
          cursor = topo[(cursor << 2) + 1];
          const ebase = cursor << 1;
          const eStart = edges[ebase];
          const eLen = edges[ebase + 1];
          if (bufLen + eLen > buf.length) {
            buf = growCharBuf(buf, bufLen, bufLen + eLen);
            this._charBuf = buf;
          }
          for (let j = 0; j < eLen; j++) {
            buf[bufLen + j] = charPool[eStart + j];
          }
          bufLen += eLen;
        }
      }

      if (isTerminal) {
        this._cursor = cursor;
        this._bufLen = bufLen;
        this._currentIndex++;
        this._stepResult.value = key;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<string>;
      }
    }

    this._cursor = NIL;
    this._bufLen = bufLen;
    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<string> {
    return this;
  }

  private _returnDone(): IteratorStep<string> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<string>;
  }
}

/**
 * Stackless zero-allocation forward iterator over stored values
 * (or values whose keys match `prefix`) in lexicographical key order (`0 B/op`).
 */
export class RadixTreeValueIterator<V> implements IForwardIterator<V> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: IRadixTreeView<V>;
  private readonly _prefix: string;
  private _anchorNode: number;
  private _cursor: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: IRadixTreeView<V>, prefix = '') {
    this._view = view;
    this._prefix = prefix;
    this._anchorNode = NIL;
    this._cursor = NIL;
    this._currentIndex = 0;
    this._stepResult = {
      value: undefined,
      done: false
    };

    this.reset();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const anchor = this._view._findAnchor(this._prefix);
    this._anchorNode = anchor;
    this._cursor = anchor;
    this._currentIndex = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const view = this._view;
    const topo = view._topo;
    const anchor = this._anchorNode;

    let cursor = this._cursor;

    while (cursor !== NIL) {
      const base = cursor << 2;
      const isTerminal = (topo[base + 3] & FLAG_TERMINAL_SHIFTED) !== 0;
      let val: V | undefined;

      if (isTerminal) {
        val = view._values[cursor] as V;
      }

      const fc = topo[base];
      if (fc !== NIL) {
        cursor = fc;
      } else {
        while (cursor !== anchor && topo[(cursor << 2) + 1] === NIL) {
          cursor = topo[(cursor << 2) + 2];
        }
        cursor = cursor === anchor ? NIL : topo[(cursor << 2) + 1];
      }

      if (isTerminal) {
        this._cursor = cursor;
        this._currentIndex++;
        this._stepResult.value = val;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<V>;
      }
    }

    this._cursor = NIL;
    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<V> {
    return this;
  }

  private _returnDone(): IteratorStep<V> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<V>;
  }
}