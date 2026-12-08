// src/containers/prefix/trie/iterators.ts

import { IteratorKind } from '../../../core';
import type { IForwardIterator, IteratorStep } from '../../../core';

const NIL = -1;
const FLAG_TERMINAL = 2;
const INITIAL_CHAR_BUF_CAPACITY = 64;
const EMPTY_U16 = new Uint16Array(0);

/**
 * Internal read-only SoA view of a `Trie` shared with forward iterators.
 * Keeps `iterators.ts` decoupled from concrete `Trie` implementation details.
 *
 * @internal
 */
export interface ITrieView<V> {
  readonly _firstChild: Int32Array;
  readonly _nextSibling: Int32Array;
  readonly _parent: Int32Array;
  readonly _charCode: Uint16Array;
  readonly _flags: Uint8Array;
  readonly _values: (V | undefined)[];
  readonly _root: number;
}

function findAnchorNode<V>(view: ITrieView<V>, prefix: string): number {
  let node = view._root;
  if (node === NIL) {
    return NIL;
  }

  const len = prefix.length;
  if (len === 0) {
    return node;
  }

  const firstChild = view._firstChild;
  const nextSibling = view._nextSibling;
  const charCode = view._charCode;

  for (let i = 0; i < len; i++) {
    const target = prefix.charCodeAt(i);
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

function growCharBuf(buf: Uint16Array, minRequired: number): Uint16Array {
  let nextCap = buf.length === 0 ? INITIAL_CHAR_BUF_CAPACITY : buf.length * 2;
  if (nextCap < minRequired) {
    nextCap = minRequired;
  }
  const next = new Uint16Array(nextCap);
  for (let i = 0; i < buf.length; i++) {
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
export class TrieEntryIterator<V> implements IForwardIterator<[string, V]> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: ITrieView<V>;
  private readonly _prefix: string;
  private _anchorNode: number;
  private _cursor: number;
  private _charBuf: Uint16Array;
  private _bufLen: number;
  private _currentIndex: number;
  private readonly _pair: [string, V];
  private readonly _stepResult: { value: [string, V] | undefined; done: boolean };

  constructor(view: ITrieView<V>, prefix = '') {
    this._view = view;
    this._prefix = prefix;
    this._anchorNode = findAnchorNode(view, prefix);
    this._cursor = this._anchorNode;

    const prefixLen = prefix.length;
    if (this._anchorNode !== NIL && prefixLen > 0) {
      const cap =
        prefixLen > INITIAL_CHAR_BUF_CAPACITY
          ? prefixLen
          : INITIAL_CHAR_BUF_CAPACITY;
      const buf = new Uint16Array(cap);
      for (let i = 0; i < prefixLen; i++) {
        buf[i] = prefix.charCodeAt(i);
      }
      this._charBuf = buf;
      this._bufLen = prefixLen;
    } else {
      this._charBuf = EMPTY_U16;
      this._bufLen = 0;
    }

    this._currentIndex = 0;
    this._pair = [undefined as unknown as string, undefined as unknown as V];
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    const prefix = this._prefix;
    const anchor = findAnchorNode(view, prefix);
    this._anchorNode = anchor;
    this._cursor = anchor;

    const prefixLen = prefix.length;
    if (anchor !== NIL && prefixLen > 0) {
      if (this._charBuf.length < prefixLen) {
        this._charBuf = new Uint16Array(
          prefixLen > INITIAL_CHAR_BUF_CAPACITY
            ? prefixLen
            : INITIAL_CHAR_BUF_CAPACITY
        );
      }
      const buf = this._charBuf;
      for (let i = 0; i < prefixLen; i++) {
        buf[i] = prefix.charCodeAt(i);
      }
      this._bufLen = prefixLen;
    } else {
      this._bufLen = 0;
    }

    this._currentIndex = 0;
    this._pair[0] = undefined as unknown as string;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[string, V]> {
    const view = this._view;
    const firstChild = view._firstChild;
    const nextSibling = view._nextSibling;
    const parent = view._parent;
    const charCode = view._charCode;
    const flags = view._flags;
    const anchor = this._anchorNode;

    let cursor = this._cursor;
    let buf = this._charBuf;
    let bufLen = this._bufLen;

    while (cursor !== NIL) {
      const isTerminal = (flags[cursor] & FLAG_TERMINAL) !== 0;
      let key: string | undefined;
      let val: V | undefined;

      if (isTerminal) {
        key =
          bufLen === this._prefix.length
            ? this._prefix
            : materializeString(buf, bufLen);
        val = view._values[cursor] as V;
      }

      const fc = firstChild[cursor];
      if (fc !== NIL) {
        cursor = fc;
        if (bufLen >= buf.length) {
          buf = growCharBuf(buf, bufLen + 1);
          this._charBuf = buf;
        }
        buf[bufLen++] = charCode[fc];
      } else {
        while (cursor !== anchor && nextSibling[cursor] === NIL) {
          cursor = parent[cursor];
          bufLen--;
        }
        if (cursor === anchor) {
          cursor = NIL;
        } else {
          cursor = nextSibling[cursor];
          buf[bufLen - 1] = charCode[cursor];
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
export class TrieKeyIterator<V> implements IForwardIterator<string> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: ITrieView<V>;
  private readonly _prefix: string;
  private _anchorNode: number;
  private _cursor: number;
  private _charBuf: Uint16Array;
  private _bufLen: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: string | undefined; done: boolean };

  constructor(view: ITrieView<V>, prefix = '') {
    this._view = view;
    this._prefix = prefix;
    this._anchorNode = findAnchorNode(view, prefix);
    this._cursor = this._anchorNode;

    const prefixLen = prefix.length;
    if (this._anchorNode !== NIL && prefixLen > 0) {
      const cap =
        prefixLen > INITIAL_CHAR_BUF_CAPACITY
          ? prefixLen
          : INITIAL_CHAR_BUF_CAPACITY;
      const buf = new Uint16Array(cap);
      for (let i = 0; i < prefixLen; i++) {
        buf[i] = prefix.charCodeAt(i);
      }
      this._charBuf = buf;
      this._bufLen = prefixLen;
    } else {
      this._charBuf = EMPTY_U16;
      this._bufLen = 0;
    }

    this._currentIndex = 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    const prefix = this._prefix;
    const anchor = findAnchorNode(view, prefix);
    this._anchorNode = anchor;
    this._cursor = anchor;

    const prefixLen = prefix.length;
    if (anchor !== NIL && prefixLen > 0) {
      if (this._charBuf.length < prefixLen) {
        this._charBuf = new Uint16Array(
          prefixLen > INITIAL_CHAR_BUF_CAPACITY
            ? prefixLen
            : INITIAL_CHAR_BUF_CAPACITY
        );
      }
      const buf = this._charBuf;
      for (let i = 0; i < prefixLen; i++) {
        buf[i] = prefix.charCodeAt(i);
      }
      this._bufLen = prefixLen;
    } else {
      this._bufLen = 0;
    }

    this._currentIndex = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<string> {
    const view = this._view;
    const firstChild = view._firstChild;
    const nextSibling = view._nextSibling;
    const parent = view._parent;
    const charCode = view._charCode;
    const flags = view._flags;
    const anchor = this._anchorNode;

    let cursor = this._cursor;
    let buf = this._charBuf;
    let bufLen = this._bufLen;

    while (cursor !== NIL) {
      const isTerminal = (flags[cursor] & FLAG_TERMINAL) !== 0;
      let key: string | undefined;

      if (isTerminal) {
        key =
          bufLen === this._prefix.length
            ? this._prefix
            : materializeString(buf, bufLen);
      }

      const fc = firstChild[cursor];
      if (fc !== NIL) {
        cursor = fc;
        if (bufLen >= buf.length) {
          buf = growCharBuf(buf, bufLen + 1);
          this._charBuf = buf;
        }
        buf[bufLen++] = charCode[fc];
      } else {
        while (cursor !== anchor && nextSibling[cursor] === NIL) {
          cursor = parent[cursor];
          bufLen--;
        }
        if (cursor === anchor) {
          cursor = NIL;
        } else {
          cursor = nextSibling[cursor];
          buf[bufLen - 1] = charCode[cursor];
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
export class TrieValueIterator<V> implements IForwardIterator<V> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: ITrieView<V>;
  private readonly _prefix: string;
  private _anchorNode: number;
  private _cursor: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: ITrieView<V>, prefix = '') {
    this._view = view;
    this._prefix = prefix;
    this._anchorNode = findAnchorNode(view, prefix);
    this._cursor = this._anchorNode;
    this._currentIndex = 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const anchor = findAnchorNode(this._view, this._prefix);
    this._anchorNode = anchor;
    this._cursor = anchor;
    this._currentIndex = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const view = this._view;
    const firstChild = view._firstChild;
    const nextSibling = view._nextSibling;
    const parent = view._parent;
    const flags = view._flags;
    const anchor = this._anchorNode;

    let cursor = this._cursor;

    while (cursor !== NIL) {
      const isTerminal = (flags[cursor] & FLAG_TERMINAL) !== 0;
      let val: V | undefined;

      if (isTerminal) {
        val = view._values[cursor] as V;
      }

      const fc = firstChild[cursor];
      if (fc !== NIL) {
        cursor = fc;
      } else {
        while (cursor !== anchor && nextSibling[cursor] === NIL) {
          cursor = parent[cursor];
        }
        cursor = cursor === anchor ? NIL : nextSibling[cursor];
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