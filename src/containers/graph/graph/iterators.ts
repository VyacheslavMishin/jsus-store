// src/containers/graph/graph/iterators.ts

import { IteratorKind } from '../../../core';
import type { IForwardIterator, IteratorStep } from '../../../core';

const NIL = -1;

// Vertex AoSoA layout (_vTopo, stride 2: vBase = vId << V_SHIFT)
const V_SHIFT = 1;
const V_FIRST_EDGE = 0;
const V_DEGREE = 1;

// Edge AoSoA layout (_eTopo, stride 6: eBase = eId * E_STRIDE)
const E_STRIDE = 6;
const E_U = 0;
const E_V = 1;
const E_NEXT_U = 2;
const E_NEXT_V = 4;

/**
 * Internal read-only view of an undirected `Graph` shared with iterators
 * and graph algorithms without leaking internal pool layout publicly.
 *
 * @internal
 */
export interface IGraphView<K, V, E> {
  readonly _vTopo: Int32Array;
  readonly _eTopo: Int32Array;
  readonly _keys: (K | undefined)[];
  readonly _values: (V | undefined)[] | null;
  readonly _edgeData: (E | undefined)[] | null;
  readonly _vBumpEnd: number;
  readonly _eBumpEnd: number;
  readonly _vertexCount: number;
  readonly _edgeCount: number;
  _getVertexId(key: K): number;
}

/**
 * Zero-allocation forward iterator over all vertex keys in an undirected `Graph` (`0 B/op`).
 */
export class GraphVertexIterator<K, V, E> implements IForwardIterator<K> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: IGraphView<K, V, E>;
  private _cursor: number;
  private _limit: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IGraphView<K, V, E>) {
    this._view = view;
    this._cursor = 0;
    this._limit = 0;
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
    this._cursor = 0;
    this._limit = this._view._vBumpEnd;
    this._currentIndex = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    const view = this._view;
    const vTopo = view._vTopo;
    const keys = view._keys;
    const limit = this._limit;
    let cursor = this._cursor;

    while (cursor < limit) {
      const id = cursor++;
      if (vTopo[(id << V_SHIFT) + V_DEGREE] >= 0) {
        this._cursor = cursor;
        this._currentIndex++;
        this._stepResult.value = keys[id] as K;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<K>;
      }
    }

    this._cursor = cursor;
    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<K> {
    return this;
  }

  private _returnDone(): IteratorStep<K> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<K>;
  }
}

/**
 * Zero-allocation forward iterator yielding `[key, value]` vertex pairs
 * in an undirected `Graph` (`0 B/op`).
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class GraphVertexEntryIterator<K, V, E>
  implements IForwardIterator<[K, V]>
{
  readonly kind = IteratorKind.Forward;
  private readonly _view: IGraphView<K, V, E>;
  private _cursor: number;
  private _limit: number;
  private _currentIndex: number;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: IGraphView<K, V, E>) {
    this._view = view;
    this._cursor = 0;
    this._limit = 0;
    this._currentIndex = 0;
    this._pair = [undefined as unknown as K, undefined as unknown as V];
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
    this._cursor = 0;
    this._limit = this._view._vBumpEnd;
    this._currentIndex = 0;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, V]> {
    const view = this._view;
    const vTopo = view._vTopo;
    const keys = view._keys;
    const values = view._values;
    const limit = this._limit;
    let cursor = this._cursor;

    while (cursor < limit) {
      const id = cursor++;
      if (vTopo[(id << V_SHIFT) + V_DEGREE] >= 0) {
        this._cursor = cursor;
        this._currentIndex++;
        this._pair[0] = keys[id] as K;
        this._pair[1] = (values === null ? undefined : values[id]) as V;
        this._stepResult.value = this._pair;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<[K, V]>;
      }
    }

    this._cursor = cursor;
    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return this;
  }

  private _returnDone(): IteratorStep<[K, V]> {
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<[K, V]>;
  }
}

/**
 * Zero-allocation forward iterator yielding `[u, v, data]` tuples
 * once per undirected edge in a `Graph` (`0 B/op`).
 *
 * @warning Reuses a shared mutable `[K, K, E]` tuple inside a shared `IteratorStep` object across calls.
 */
export class GraphEdgeIterator<K, V, E> implements IForwardIterator<[K, K, E]> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: IGraphView<K, V, E>;
  private _cursor: number;
  private _limit: number;
  private _currentIndex: number;
  private readonly _triple: [K, K, E];
  private readonly _stepResult: { value: [K, K, E] | undefined; done: boolean };

  constructor(view: IGraphView<K, V, E>) {
    this._view = view;
    this._cursor = 0;
    this._limit = 0;
    this._currentIndex = 0;
    this._triple = [
      undefined as unknown as K,
      undefined as unknown as K,
      undefined as unknown as E
    ];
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
    this._cursor = 0;
    this._limit = this._view._eBumpEnd;
    this._currentIndex = 0;
    this._triple[0] = undefined as unknown as K;
    this._triple[1] = undefined as unknown as K;
    this._triple[2] = undefined as unknown as E;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, K, E]> {
    const view = this._view;
    const eTopo = view._eTopo;
    const keys = view._keys;
    const edgeData = view._edgeData;
    const limit = this._limit;
    let cursor = this._cursor;

    while (cursor < limit) {
      const eId = cursor++;
      const eBase = eId * E_STRIDE;
      const uId = eTopo[eBase + E_U];
      if (uId !== NIL) {
        const vId = eTopo[eBase + E_V];
        this._cursor = cursor;
        this._currentIndex++;
        this._triple[0] = keys[uId] as K;
        this._triple[1] = keys[vId] as K;
        this._triple[2] = (edgeData === null ? undefined : edgeData[eId]) as E;
        this._stepResult.value = this._triple;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<[K, K, E]>;
      }
    }

    this._cursor = cursor;
    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<[K, K, E]> {
    return this;
  }

  private _returnDone(): IteratorStep<[K, K, E]> {
    this._triple[0] = undefined as unknown as K;
    this._triple[1] = undefined as unknown as K;
    this._triple[2] = undefined as unknown as E;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<[K, K, E]>;
  }
}

/**
 * Zero-allocation forward iterator over adjacent vertex keys
 * of a vertex in an undirected `Graph` (`0 B/op`).
 */
export class GraphNeighborIterator<K, V, E> implements IForwardIterator<K> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: IGraphView<K, V, E>;
  private readonly _key: K;
  private _vertexId: number;
  private _edgeCursor: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IGraphView<K, V, E>, key: K) {
    this._view = view;
    this._key = key;
    this._vertexId = NIL;
    this._edgeCursor = NIL;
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
    const vId = view._getVertexId(this._key);
    this._vertexId = vId;
    this._edgeCursor =
      vId === NIL ? NIL : view._vTopo[(vId << V_SHIFT) + V_FIRST_EDGE];
    this._currentIndex = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    const eId = this._edgeCursor;
    if (eId === NIL) {
      return this._returnDone();
    }

    const view = this._view;
    const eTopo = view._eTopo;
    const eBase = eId * E_STRIDE;
    const uId = eTopo[eBase + E_U];
    const vId = eTopo[eBase + E_V];
    let neighborId: number;

    if (uId === this._vertexId) {
      neighborId = vId;
      this._edgeCursor = eTopo[eBase + E_NEXT_U];
    } else {
      neighborId = uId;
      this._edgeCursor = eTopo[eBase + E_NEXT_V];
    }

    this._currentIndex++;
    this._stepResult.value = view._keys[neighborId] as K;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
  }

  [Symbol.iterator](): Iterator<K> {
    return this;
  }

  private _returnDone(): IteratorStep<K> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<K>;
  }
}

/**
 * Zero-allocation forward iterator yielding `[key, neighbor, data]` tuples
 * for edges incident to a vertex in an undirected `Graph` (`0 B/op`).
 *
 * @warning Reuses a shared mutable `[K, K, E]` tuple inside a shared `IteratorStep` object across calls.
 */
export class GraphIncidentEdgeIterator<K, V, E>
  implements IForwardIterator<[K, K, E]>
{
  readonly kind = IteratorKind.Forward;
  private readonly _view: IGraphView<K, V, E>;
  private readonly _key: K;
  private _vertexId: number;
  private _edgeCursor: number;
  private _currentIndex: number;
  private readonly _triple: [K, K, E];
  private readonly _stepResult: { value: [K, K, E] | undefined; done: boolean };

  constructor(view: IGraphView<K, V, E>, key: K) {
    this._view = view;
    this._key = key;
    this._vertexId = NIL;
    this._edgeCursor = NIL;
    this._currentIndex = 0;
    this._triple = [
      undefined as unknown as K,
      undefined as unknown as K,
      undefined as unknown as E
    ];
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
    const vId = view._getVertexId(this._key);
    this._vertexId = vId;
    this._edgeCursor =
      vId === NIL ? NIL : view._vTopo[(vId << V_SHIFT) + V_FIRST_EDGE];
    this._currentIndex = 0;
    this._triple[0] = undefined as unknown as K;
    this._triple[1] = undefined as unknown as K;
    this._triple[2] = undefined as unknown as E;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, K, E]> {
    const eId = this._edgeCursor;
    if (eId === NIL) {
      return this._returnDone();
    }

    const view = this._view;
    const eTopo = view._eTopo;
    const keys = view._keys;
    const edgeData = view._edgeData;
    const curId = this._vertexId;
    const eBase = eId * E_STRIDE;
    const uId = eTopo[eBase + E_U];
    const vId = eTopo[eBase + E_V];
    let neighborId: number;

    if (uId === curId) {
      neighborId = vId;
      this._edgeCursor = eTopo[eBase + E_NEXT_U];
    } else {
      neighborId = uId;
      this._edgeCursor = eTopo[eBase + E_NEXT_V];
    }

    this._currentIndex++;
    this._triple[0] = keys[curId] as K;
    this._triple[1] = keys[neighborId] as K;
    this._triple[2] = (edgeData === null ? undefined : edgeData[eId]) as E;
    this._stepResult.value = this._triple;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, K, E]>;
  }

  [Symbol.iterator](): Iterator<[K, K, E]> {
    return this;
  }

  private _returnDone(): IteratorStep<[K, K, E]> {
    this._triple[0] = undefined as unknown as K;
    this._triple[1] = undefined as unknown as K;
    this._triple[2] = undefined as unknown as E;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<[K, K, E]>;
  }
}