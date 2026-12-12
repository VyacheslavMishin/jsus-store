// src/containers/graph/directed-graph/iterators.ts

import { IteratorKind } from '../../../core';
import type { IForwardIterator, IteratorStep } from '../../../core';

const NIL = -1;

// Vertex AoSoA layout (_vTopo, stride 4: vBase = vId << V_SHIFT)
const V_SHIFT = 2;
const V_FIRST_OUT = 0;
const V_FIRST_IN = 1;
const V_OUT_DEGREE = 2;
const V_IN_DEGREE = 3;

// Edge AoSoA layout (_eTopo, stride 6: eBase = eId * E_STRIDE)
const E_STRIDE = 6;
const E_FROM = 0;
const E_TO = 1;
const E_NEXT_OUT = 2;
const E_NEXT_IN = 4;

/**
 * Internal read-only view of a `DirectedGraph` shared with iterators
 * and graph algorithms without leaking internal pool layout publicly.
 *
 * @internal
 */
export interface IDirectedGraphView<K, V, E> {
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
 * Zero-allocation forward iterator over all vertex keys in a `DirectedGraph` (`0 B/op`).
 */
export class DirectedGraphVertexIterator<K, V, E> implements IForwardIterator<K> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: IDirectedGraphView<K, V, E>;
  private _cursor: number;
  private _limit: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IDirectedGraphView<K, V, E>) {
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
      if (vTopo[(id << V_SHIFT) + V_OUT_DEGREE] >= 0) {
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
 * in a `DirectedGraph` (`0 B/op`).
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class DirectedGraphVertexEntryIterator<K, V, E>
  implements IForwardIterator<[K, V]>
{
  readonly kind = IteratorKind.Forward;
  private readonly _view: IDirectedGraphView<K, V, E>;
  private _cursor: number;
  private _limit: number;
  private _currentIndex: number;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: IDirectedGraphView<K, V, E>) {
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
      if (vTopo[(id << V_SHIFT) + V_OUT_DEGREE] >= 0) {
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
 * Zero-allocation forward iterator yielding `[from, to, data]` tuples
 * for all edges in a `DirectedGraph` (`0 B/op`).
 *
 * @warning Reuses a shared mutable `[K, K, E]` tuple inside a shared `IteratorStep` object across calls.
 */
export class DirectedGraphEdgeIterator<K, V, E>
  implements IForwardIterator<[K, K, E]>
{
  readonly kind = IteratorKind.Forward;
  private readonly _view: IDirectedGraphView<K, V, E>;
  private _cursor: number;
  private _limit: number;
  private _currentIndex: number;
  private readonly _triple: [K, K, E];
  private readonly _stepResult: { value: [K, K, E] | undefined; done: boolean };

  constructor(view: IDirectedGraphView<K, V, E>) {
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
      const fromId = eTopo[eBase + E_FROM];
      if (fromId !== NIL) {
        const toId = eTopo[eBase + E_TO];
        this._cursor = cursor;
        this._currentIndex++;
        this._triple[0] = keys[fromId] as K;
        this._triple[1] = keys[toId] as K;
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
 * Zero-allocation forward iterator over outgoing neighbor keys of a vertex
 * in a `DirectedGraph` (`0 B/op`).
 */
export class DirectedGraphOutNeighborIterator<K, V, E>
  implements IForwardIterator<K>
{
  readonly kind = IteratorKind.Forward;
  private readonly _view: IDirectedGraphView<K, V, E>;
  private readonly _key: K;
  private _edgeCursor: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IDirectedGraphView<K, V, E>, key: K) {
    this._view = view;
    this._key = key;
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
    this._edgeCursor =
      vId === NIL ? NIL : view._vTopo[(vId << V_SHIFT) + V_FIRST_OUT];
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
    const toId = eTopo[eBase + E_TO];
    this._edgeCursor = eTopo[eBase + E_NEXT_OUT];
    this._currentIndex++;
    this._stepResult.value = view._keys[toId] as K;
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
 * Zero-allocation forward iterator over incoming neighbor keys of a vertex
 * in a `DirectedGraph` (`0 B/op`).
 */
export class DirectedGraphInNeighborIterator<K, V, E>
  implements IForwardIterator<K>
{
  readonly kind = IteratorKind.Forward;
  private readonly _view: IDirectedGraphView<K, V, E>;
  private readonly _key: K;
  private _edgeCursor: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IDirectedGraphView<K, V, E>, key: K) {
    this._view = view;
    this._key = key;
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
    this._edgeCursor =
      vId === NIL ? NIL : view._vTopo[(vId << V_SHIFT) + V_FIRST_IN];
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
    const fromId = eTopo[eBase + E_FROM];
    this._edgeCursor = eTopo[eBase + E_NEXT_IN];
    this._currentIndex++;
    this._stepResult.value = view._keys[fromId] as K;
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
 * Zero-allocation forward iterator yielding `[from, to, data]` tuples
 * for outgoing edges of a vertex in a `DirectedGraph` (`0 B/op`).
 *
 * @warning Reuses a shared mutable `[K, K, E]` tuple inside a shared `IteratorStep` object across calls.
 */
export class DirectedGraphOutEdgeIterator<K, V, E>
  implements IForwardIterator<[K, K, E]>
{
  readonly kind = IteratorKind.Forward;
  private readonly _view: IDirectedGraphView<K, V, E>;
  private readonly _key: K;
  private _edgeCursor: number;
  private _currentIndex: number;
  private readonly _triple: [K, K, E];
  private readonly _stepResult: { value: [K, K, E] | undefined; done: boolean };

  constructor(view: IDirectedGraphView<K, V, E>, key: K) {
    this._view = view;
    this._key = key;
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
    this._edgeCursor =
      vId === NIL ? NIL : view._vTopo[(vId << V_SHIFT) + V_FIRST_OUT];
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
    const eBase = eId * E_STRIDE;
    const fromId = eTopo[eBase + E_FROM];
    const toId = eTopo[eBase + E_TO];

    this._edgeCursor = eTopo[eBase + E_NEXT_OUT];
    this._currentIndex++;
    this._triple[0] = keys[fromId] as K;
    this._triple[1] = keys[toId] as K;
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

/**
 * Zero-allocation forward iterator yielding `[from, to, data]` tuples
 * for incoming edges of a vertex in a `DirectedGraph` (`0 B/op`).
 *
 * @warning Reuses a shared mutable `[K, K, E]` tuple inside a shared `IteratorStep` object across calls.
 */
export class DirectedGraphInEdgeIterator<K, V, E>
  implements IForwardIterator<[K, K, E]>
{
  readonly kind = IteratorKind.Forward;
  private readonly _view: IDirectedGraphView<K, V, E>;
  private readonly _key: K;
  private _edgeCursor: number;
  private _currentIndex: number;
  private readonly _triple: [K, K, E];
  private readonly _stepResult: { value: [K, K, E] | undefined; done: boolean };

  constructor(view: IDirectedGraphView<K, V, E>, key: K) {
    this._view = view;
    this._key = key;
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
    this._edgeCursor =
      vId === NIL ? NIL : view._vTopo[(vId << V_SHIFT) + V_FIRST_IN];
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
    const eBase = eId * E_STRIDE;
    const fromId = eTopo[eBase + E_FROM];
    const toId = eTopo[eBase + E_TO];

    this._edgeCursor = eTopo[eBase + E_NEXT_IN];
    this._currentIndex++;
    this._triple[0] = keys[fromId] as K;
    this._triple[1] = keys[toId] as K;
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

/**
 * Zero-allocation forward iterator yielding `[from, to, data]` tuples for all
 * edges incident to a vertex (outgoing first, then non-loop incoming) in a `DirectedGraph` (`0 B/op`).
 * Self-loops are yielded once during the outgoing pass.
 *
 * @warning Reuses a shared mutable `[K, K, E]` tuple inside a shared `IteratorStep` object across calls.
 */
export class DirectedGraphIncidentEdgeIterator<K, V, E>
  implements IForwardIterator<[K, K, E]>
{
  readonly kind = IteratorKind.Forward;
  private readonly _view: IDirectedGraphView<K, V, E>;
  private readonly _key: K;
  private _vertexId: number;
  private _edgeCursor: number;
  private _phase: 0 | 1;
  private _currentIndex: number;
  private readonly _triple: [K, K, E];
  private readonly _stepResult: { value: [K, K, E] | undefined; done: boolean };

  constructor(view: IDirectedGraphView<K, V, E>, key: K) {
    this._view = view;
    this._key = key;
    this._vertexId = NIL;
    this._edgeCursor = NIL;
    this._phase = 0;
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

    if (vId === NIL) {
      this._edgeCursor = NIL;
      this._phase = 1;
    } else {
      const vBase = vId << V_SHIFT;
      const firstOut = view._vTopo[vBase + V_FIRST_OUT];
      if (firstOut !== NIL) {
        this._phase = 0;
        this._edgeCursor = firstOut;
      } else {
        this._phase = 1;
        this._edgeCursor = view._vTopo[vBase + V_FIRST_IN];
      }
    }

    this._currentIndex = 0;
    this._triple[0] = undefined as unknown as K;
    this._triple[1] = undefined as unknown as K;
    this._triple[2] = undefined as unknown as E;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, K, E]> {
    const view = this._view;
    const vTopo = view._vTopo;
    const eTopo = view._eTopo;
    const keys = view._keys;
    const edgeData = view._edgeData;
    const vId = this._vertexId;
    let cursor = this._edgeCursor;

    while (cursor !== NIL) {
      const eId = cursor;
      const eBase = eId * E_STRIDE;
      const fromId = eTopo[eBase + E_FROM];
      const toId = eTopo[eBase + E_TO];

      if (this._phase === 0) {
        const nextOut = eTopo[eBase + E_NEXT_OUT];
        if (nextOut !== NIL) {
          this._edgeCursor = nextOut;
        } else {
          this._phase = 1;
          this._edgeCursor = vTopo[(vId << V_SHIFT) + V_FIRST_IN];
        }
      } else {
        cursor = eTopo[eBase + E_NEXT_IN];
        this._edgeCursor = cursor;
        if (fromId === toId) {
          continue;
        }
      }

      this._currentIndex++;
      this._triple[0] = keys[fromId] as K;
      this._triple[1] = keys[toId] as K;
      this._triple[2] = (edgeData === null ? undefined : edgeData[eId]) as E;
      this._stepResult.value = this._triple;
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<[K, K, E]>;
    }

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
 * Zero-allocation forward iterator over source vertices (`inDegree === 0`)
 * in a `DirectedGraph` (`0 B/op`).
 */
export class DirectedGraphSourceIterator<K, V, E> implements IForwardIterator<K> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: IDirectedGraphView<K, V, E>;
  private _cursor: number;
  private _limit: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IDirectedGraphView<K, V, E>) {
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
      if (vTopo[(id << V_SHIFT) + V_IN_DEGREE] === 0) {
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
 * Zero-allocation forward iterator over sink vertices (`outDegree === 0`)
 * in a `DirectedGraph` (`0 B/op`).
 */
export class DirectedGraphSinkIterator<K, V, E> implements IForwardIterator<K> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: IDirectedGraphView<K, V, E>;
  private _cursor: number;
  private _limit: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IDirectedGraphView<K, V, E>) {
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
      if (vTopo[(id << V_SHIFT) + V_OUT_DEGREE] === 0) {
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