// src/containers/graph/directed-graph/directed-graph.ts

import type { IForwardIterator } from '../../../core';
import { StdError } from '../../../errors';
import type { IGraphSnapshot } from '../interfaces';
import type {
  IDirectedGraph,
  IDirectedGraphOptions,
  IReadonlyDirectedGraph
} from './interfaces';
import {
  DirectedGraphEdgeIterator,
  DirectedGraphInEdgeIterator,
  DirectedGraphInNeighborIterator,
  DirectedGraphIncidentEdgeIterator,
  DirectedGraphOutEdgeIterator,
  DirectedGraphOutNeighborIterator,
  DirectedGraphSinkIterator,
  DirectedGraphSourceIterator,
  DirectedGraphVertexEntryIterator,
  DirectedGraphVertexIterator,
  type IDirectedGraphView
} from './iterators';

const NIL = -1;
const MAX_VERTEX_CAPACITY = 0x0fffffff;
const MAX_EDGE_CAPACITY = 0x0aaaaaaa;
const INITIAL_VERTEX_CAPACITY = 16;
const INITIAL_EDGE_CAPACITY = 16;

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
const E_PREV_OUT = 3;
const E_NEXT_IN = 4;
const E_PREV_IN = 5;

const EMPTY_I32 = new Int32Array(0);
const EMPTY_BUFFER: readonly unknown[] = [];
const DIRECTED_GRAPH_BRAND: unique symbol = /*#__PURE__*/ Symbol.for(
  'jsus-store.DirectedGraph'
);

/**
 * Array-backed directed graph (`K`, `V`, `E`) with intrusive doubly-linked adjacency lists.
 *
 * Uses a cache-local AoSoA + SoA pool layout:
 * - `_keyToId: Map<K, number>` mapping external vertex keys (`SameValueZero`) to dense `int32` IDs
 * - `_vTopo` (`Int32Array`, stride 4): `[firstOut, firstIn, outDegree, inDegree]`
 * - `_eTopo` (`Int32Array`, stride 6): `[from, to, nextOut, prevOut, nextIn, prevIn]`
 * - `_keys` and lazy `_values` / `_edgeData` arrays (`null` until non-`undefined` payloads are written)
 *
 * Supports `O(1)` vertex operations, `O(outDeg + inDeg)` vertex removal,
 * `O(min(outDeg(u), inDeg(v)))` edge lookup, self-loops, atomic capacity guards,
 * and reusable zero-allocation `IForwardIterator` traversal.
 *
 * @template K Type of unique vertex keys.
 * @template V Type of optional vertex payloads (`void` for valueless vertices).
 * @template E Type of optional edge payloads (`void` for unweighted edges).
 */
export class DirectedGraph<K, V = void, E = void>
  implements IDirectedGraph<K, V, E>, IDirectedGraphView<K, V, E>
{
  private readonly _keyToId: Map<K, number>;
  /** @internal */
  _vTopo: Int32Array;
  /** @internal */
  _eTopo: Int32Array;
  /** @internal */
  _keys: (K | undefined)[];
  /** @internal */
  _values: (V | undefined)[] | null;
  /** @internal */
  _edgeData: (E | undefined)[] | null;
  /** @internal */
  _vBumpEnd: number;
  /** @internal */
  _eBumpEnd: number;
  /** @internal */
  _vertexCount: number;
  /** @internal */
  _edgeCount: number;
  private _vFreeHead: number;
  private _vFreeCount: number;
  private _vCap: number;
  private _eFreeHead: number;
  private _eFreeCount: number;
  private _eCap: number;

  constructor(
    options?: IDirectedGraphOptions,
    edges?: Iterable<readonly [K, K] | readonly [K, K, E]>
  ) {
    const initialV =
      options?.initialVertexCapacity === undefined
        ? 0
        : options.initialVertexCapacity;
    const initialE =
      options?.initialEdgeCapacity === undefined
        ? 0
        : options.initialEdgeCapacity;

    DirectedGraph._assertValidCapacity(
      initialV,
      MAX_VERTEX_CAPACITY,
      'initialVertexCapacity'
    );
    DirectedGraph._assertValidCapacity(
      initialE,
      MAX_EDGE_CAPACITY,
      'initialEdgeCapacity'
    );

    this._keyToId = new Map<K, number>();

    if (initialV === 0) {
      this._vTopo = EMPTY_I32;
      this._keys = EMPTY_BUFFER as (K | undefined)[];
      this._vCap = 0;
    } else {
      this._vTopo = new Int32Array(initialV << V_SHIFT);
      this._keys = new Array<K | undefined>(initialV);
      this._vCap = initialV;
    }

    if (initialE === 0) {
      this._eTopo = EMPTY_I32;
      this._eCap = 0;
    } else {
      this._eTopo = new Int32Array(initialE * E_STRIDE);
      this._eCap = initialE;
    }

    this._values = null;
    this._edgeData = null;
    this._vBumpEnd = 0;
    this._eBumpEnd = 0;
    this._vertexCount = 0;
    this._edgeCount = 0;
    this._vFreeHead = NIL;
    this._vFreeCount = 0;
    this._eFreeHead = NIL;
    this._eFreeCount = 0;

    if (edges !== undefined) {
      this.extend(edges);
    }
  }

  /**
   * Cross-realm type guard verifying whether `value` is a `DirectedGraph` instance
   * without `instanceof` or `in` for clean tree-shaking.
   */
  static isDirectedGraph(
    value: unknown
  ): value is DirectedGraph<unknown, unknown, unknown> {
    return (
      value !== null &&
      typeof value === 'object' &&
      (value as { readonly [DIRECTED_GRAPH_BRAND]?: unknown })[DIRECTED_GRAPH_BRAND] === true
    );
  }

  /**
   * Materializes a `DirectedGraph` from an existing directed graph or an iterable of edges.
   * When `source` is already a `DirectedGraph` and `options` is omitted, returns an independent `clone()`.
   */
  static from<K, V = void, E = void>(
    source:
      | IReadonlyDirectedGraph<K, V, E>
      | Iterable<readonly [K, K] | readonly [K, K, E]>,
    options?: IDirectedGraphOptions
  ): DirectedGraph<K, V, E> {
    if (DirectedGraph.isDirectedGraph(source)) {
      if (options === undefined) {
        return (source as DirectedGraph<K, V, E>).clone();
      }
      const graph = new DirectedGraph<K, V, E>(options);
      return graph.copyFrom(source as DirectedGraph<K, V, E>);
    }

    return new DirectedGraph<K, V, E>(
      options,
      source as Iterable<readonly [K, K] | readonly [K, K, E]>
    );
  }

  get vertexCount(): number {
    return this._vertexCount;
  }

  get edgeCount(): number {
    return this._edgeCount;
  }

  get vertexCapacity(): number {
    return this._vCap;
  }

  get edgeCapacity(): number {
    return this._eCap;
  }

  get isEmpty(): boolean {
    return this._vertexCount === 0;
  }

  get isDirected(): true {
    return true;
  }

  get [Symbol.toStringTag](): string {
    return 'DirectedGraph';
  }

  hasVertex(key: K): boolean {
    return this._keyToId.has(key);
  }

  getVertex(key: K): V | undefined {
    const values = this._values;
    if (values === null) {
      return undefined;
    }
    const id = this._keyToId.get(key);
    return id === undefined ? undefined : values[id];
  }

  hasEdge(from: K, to: K): boolean {
    const uId = this._keyToId.get(from);
    if (uId === undefined) {
      return false;
    }
    const vId = from === to ? uId : this._keyToId.get(to);
    if (vId === undefined) {
      return false;
    }
    return this._findEdge(uId, vId) !== NIL;
  }

  getEdge(from: K, to: K): E | undefined {
    const edgeData = this._edgeData;
    if (edgeData === null) {
      return undefined;
    }
    const uId = this._keyToId.get(from);
    if (uId === undefined) {
      return undefined;
    }
    const vId = from === to ? uId : this._keyToId.get(to);
    if (vId === undefined) {
      return undefined;
    }
    const eId = this._findEdge(uId, vId);
    return eId === NIL ? undefined : edgeData[eId];
  }

  degree(key: K): number {
    const id = this._keyToId.get(key);
    if (id === undefined) {
      return 0;
    }
    const base = id << V_SHIFT;
    return (
      (this._vTopo[base + V_OUT_DEGREE] + this._vTopo[base + V_IN_DEGREE]) | 0
    );
  }

  inDegree(key: K): number {
    const id = this._keyToId.get(key);
    return id === undefined ? 0 : this._vTopo[(id << V_SHIFT) + V_IN_DEGREE];
  }

  outDegree(key: K): number {
    const id = this._keyToId.get(key);
    return id === undefined ? 0 : this._vTopo[(id << V_SHIFT) + V_OUT_DEGREE];
  }

  addVertex(key: K, value?: V): boolean {
    if (this._keyToId.has(key)) {
      return false;
    }
    this._ensureVertexSpace(1);
    this._acquireVertex(key, value);
    return true;
  }

  setVertex(key: K, value: V): this {
    const existing = this._keyToId.get(key);
    if (existing !== undefined) {
      if (value !== undefined) {
        if (this._values === null) {
          this._values = new Array<V | undefined>(this._vCap);
        }
        this._values[existing] = value;
      } else if (this._values !== null) {
        this._values[existing] = undefined;
      }
      return this;
    }

    this._ensureVertexSpace(1);
    this._acquireVertex(key, value);
    return this;
  }

  removeVertex(key: K): boolean {
    const vId = this._keyToId.get(key);
    if (vId === undefined) {
      return false;
    }

    const vTopo = this._vTopo;
    const vBase = vId << V_SHIFT;

    while (vTopo[vBase + V_FIRST_OUT] !== NIL) {
      this._unlinkAndReleaseEdge(vTopo[vBase + V_FIRST_OUT]);
    }
    while (vTopo[vBase + V_FIRST_IN] !== NIL) {
      this._unlinkAndReleaseEdge(vTopo[vBase + V_FIRST_IN]);
    }

    this._releaseVertex(key, vId);
    return true;
  }

  addEdge(from: K, to: K, data?: E): boolean {
    const sameKey = from === to || (from !== from && to !== to);
    const uExisting = this._keyToId.get(from);
    const vExisting = sameKey ? uExisting : this._keyToId.get(to);

    if (
      uExisting !== undefined &&
      vExisting !== undefined &&
      this._findEdge(uExisting, vExisting) !== NIL
    ) {
      return false;
    }

    const needV =
      (uExisting === undefined ? 1 : 0) +
      (!sameKey && vExisting === undefined ? 1 : 0);
    if (needV > 0) {
      this._ensureVertexSpace(needV);
    }
    this._ensureEdgeSpace(1);

    const uId =
      uExisting !== undefined ? uExisting : this._acquireVertex(from, undefined);
    const vId = sameKey
      ? uId
      : vExisting !== undefined
        ? vExisting
        : this._acquireVertex(to, undefined);

    this._linkNewEdge(uId, vId, data);
    return true;
  }

  setEdge(from: K, to: K, data: E): this {
    const sameKey = from === to || (from !== from && to !== to);
    const uExisting = this._keyToId.get(from);
    const vExisting = sameKey ? uExisting : this._keyToId.get(to);

    if (uExisting !== undefined && vExisting !== undefined) {
      const existingEdge = this._findEdge(uExisting, vExisting);
      if (existingEdge !== NIL) {
        if (data !== undefined) {
          if (this._edgeData === null) {
            this._edgeData = new Array<E | undefined>(this._eCap);
          }
          this._edgeData[existingEdge] = data;
        } else if (this._edgeData !== null) {
          this._edgeData[existingEdge] = undefined;
        }
        return this;
      }
    }

    const needV =
      (uExisting === undefined ? 1 : 0) +
      (!sameKey && vExisting === undefined ? 1 : 0);
    if (needV > 0) {
      this._ensureVertexSpace(needV);
    }
    this._ensureEdgeSpace(1);

    const uId =
      uExisting !== undefined ? uExisting : this._acquireVertex(from, undefined);
    const vId = sameKey
      ? uId
      : vExisting !== undefined
        ? vExisting
        : this._acquireVertex(to, undefined);

    this._linkNewEdge(uId, vId, data);
    return this;
  }

  removeEdge(from: K, to: K): boolean {
    const uId = this._keyToId.get(from);
    if (uId === undefined) {
      return false;
    }
    const vId = from === to ? uId : this._keyToId.get(to);
    if (vId === undefined) {
      return false;
    }
    const eId = this._findEdge(uId, vId);
    if (eId === NIL) {
      return false;
    }
    this._unlinkAndReleaseEdge(eId);
    return true;
  }

  extend(source: Iterable<readonly [K, K] | readonly [K, K, E]>): this {
    for (const entry of source) {
      this.setEdge(entry[0], entry[1], entry[2] as E);
    }
    return this;
  }

  extendVertices(source: Iterable<K>): this {
    for (const key of source) {
      this.addVertex(key);
    }
    return this;
  }

  extendVertexEntries(source: Iterable<readonly [K, V]>): this {
    for (const entry of source) {
      this.setVertex(entry[0], entry[1]);
    }
    return this;
  }

  clear(): this {
    this._keyToId.clear();

    const vBumpEnd = this._vBumpEnd;
    if (vBumpEnd > 0) {
      this._keys.fill(undefined, 0, vBumpEnd);
      if (this._values !== null) {
        this._values.fill(undefined, 0, vBumpEnd);
      }
    }

    const eBumpEnd = this._eBumpEnd;
    if (eBumpEnd > 0 && this._edgeData !== null) {
      this._edgeData.fill(undefined, 0, eBumpEnd);
    }

    this._vBumpEnd = 0;
    this._eBumpEnd = 0;
    this._vertexCount = 0;
    this._edgeCount = 0;
    this._vFreeHead = NIL;
    this._vFreeCount = 0;
    this._eFreeHead = NIL;
    this._eFreeCount = 0;
    return this;
  }

  trim(): this {
    const liveV = this._vertexCount;
    if (liveV === 0) {
      if (
        this._vCap !== 0 ||
        this._eCap !== 0 ||
        this._values !== null ||
        this._edgeData !== null
      ) {
        this._resetEmptyBuffers();
      }
      return this;
    }

    const liveE = this._edgeCount;
    if (liveE === 0 && this._edgeData !== null) {
      this._edgeData = null;
    }

    if (this._vFreeCount === 0 && this._eFreeCount === 0) {
      if (this._vBumpEnd < this._vCap) {
        this._reallocateVertices(this._vBumpEnd);
      }
      if (this._eBumpEnd < this._eCap) {
        this._reallocateEdges(this._eBumpEnd);
      }
      return this;
    }

    const vBumpEnd = this._vBumpEnd;
    const eBumpEnd = this._eBumpEnd;
    const oldVTopo = this._vTopo;
    const oldETopo = this._eTopo;
    const oldKeys = this._keys;
    const oldValues = this._values;
    const oldEdgeData = this._edgeData;

    const nextVTopo = new Int32Array(liveV << V_SHIFT);
    const nextKeys = new Array<K | undefined>(liveV);
    const nextValues =
      oldValues !== null ? new Array<V | undefined>(liveV) : null;
    const idMap = new Int32Array(vBumpEnd);

    for (let i = 0; i < liveV; i++) {
      const base = i << V_SHIFT;
      nextVTopo[base + V_FIRST_OUT] = NIL;
      nextVTopo[base + V_FIRST_IN] = NIL;
    }

    const keyToId = this._keyToId;
    keyToId.clear();

    let writeV = 0;
    for (let oldV = 0; oldV < vBumpEnd; oldV++) {
      if (oldVTopo[(oldV << V_SHIFT) + V_OUT_DEGREE] >= 0) {
        const newV = writeV++;
        const key = oldKeys[oldV] as K;
        idMap[oldV] = newV;
        nextKeys[newV] = key;
        keyToId.set(key, newV);
        if (nextValues !== null && oldValues !== null) {
          nextValues[newV] = oldValues[oldV];
        }
      }
    }

    const nextETopo =
      liveE === 0 ? EMPTY_I32 : new Int32Array(liveE * E_STRIDE);
    const nextEdgeData =
      liveE > 0 && oldEdgeData !== null ? new Array<E | undefined>(liveE) : null;

    if (liveE > 0) {
      let writeE = 0;
      for (let oldE = 0; oldE < eBumpEnd; oldE++) {
        const oldEBase = oldE * E_STRIDE;
        const oldFrom = oldETopo[oldEBase + E_FROM];
        if (oldFrom !== NIL) {
          const newE = writeE++;
          const newU = idMap[oldFrom];
          const newV = idMap[oldETopo[oldEBase + E_TO]];

          DirectedGraph._linkEdgeRaw(
            nextVTopo,
            nextETopo,
            newE,
            newU,
            newV
          );

          if (nextEdgeData !== null && oldEdgeData !== null) {
            nextEdgeData[newE] = oldEdgeData[oldE];
          }
        }
      }
    }

    this._vTopo = nextVTopo;
    this._keys = nextKeys;
    this._values = nextValues;
    this._eTopo = nextETopo;
    this._edgeData = nextEdgeData;
    this._vBumpEnd = liveV;
    this._eBumpEnd = liveE;
    this._vFreeHead = NIL;
    this._vFreeCount = 0;
    this._vCap = liveV;
    this._eFreeHead = NIL;
    this._eFreeCount = 0;
    this._eCap = liveE;
    return this;
  }

  ensureCapacity(minVertices: number, minEdges = 0): this {
    DirectedGraph._assertValidCapacity(
      minVertices,
      MAX_VERTEX_CAPACITY,
      'minVertices'
    );
    DirectedGraph._assertValidCapacity(minEdges, MAX_EDGE_CAPACITY, 'minEdges');

    if (minVertices > this._vCap) {
      this._reallocateVertices(minVertices);
    }
    if (minEdges > this._eCap) {
      this._reallocateEdges(minEdges);
    }
    return this;
  }

  vertices(): IForwardIterator<K> {
    return new DirectedGraphVertexIterator<K, V, E>(this);
  }

  vertexEntries(): IForwardIterator<[K, V]> {
    return new DirectedGraphVertexEntryIterator<K, V, E>(this);
  }

  edges(): IForwardIterator<[K, K, E]> {
    return new DirectedGraphEdgeIterator<K, V, E>(this);
  }

  neighbors(key: K): IForwardIterator<K> {
    return new DirectedGraphOutNeighborIterator<K, V, E>(this, key);
  }

  outNeighbors(key: K): IForwardIterator<K> {
    return new DirectedGraphOutNeighborIterator<K, V, E>(this, key);
  }

  inNeighbors(key: K): IForwardIterator<K> {
    return new DirectedGraphInNeighborIterator<K, V, E>(this, key);
  }

  incidentEdges(key: K): IForwardIterator<[K, K, E]> {
    return new DirectedGraphIncidentEdgeIterator<K, V, E>(this, key);
  }

  outEdges(key: K): IForwardIterator<[K, K, E]> {
    return new DirectedGraphOutEdgeIterator<K, V, E>(this, key);
  }

  inEdges(key: K): IForwardIterator<[K, K, E]> {
    return new DirectedGraphInEdgeIterator<K, V, E>(this, key);
  }

  sources(): IForwardIterator<K> {
    return new DirectedGraphSourceIterator<K, V, E>(this);
  }

  sinks(): IForwardIterator<K> {
    return new DirectedGraphSinkIterator<K, V, E>(this);
  }

  [Symbol.iterator](): Iterator<K> {
    return new DirectedGraphVertexIterator<K, V, E>(this);
  }

  transpose(): DirectedGraph<K, V, E> {
    const liveV = this._vertexCount;
    if (liveV === 0) {
      return new DirectedGraph<K, V, E>();
    }

    const liveE = this._edgeCount;
    const out = new DirectedGraph<K, V, E>({
      initialVertexCapacity: liveV,
      initialEdgeCapacity: liveE
    });

    const vBumpEnd = this._vBumpEnd;
    const srcVTopo = this._vTopo;
    const srcKeys = this._keys;
    const srcValues = this._values;

    const dstVTopo = out._vTopo;
    const dstKeys = out._keys;
    const dstValues =
      srcValues !== null ? new Array<V | undefined>(liveV) : null;
    const dstKeyToId = out._keyToId;

    for (let i = 0; i < liveV; i++) {
      const base = i << V_SHIFT;
      dstVTopo[base + V_FIRST_OUT] = NIL;
      dstVTopo[base + V_FIRST_IN] = NIL;
    }

    const idMap = this._vFreeCount === 0 ? null : new Int32Array(vBumpEnd);
    let writeV = 0;
    for (let oldV = 0; oldV < vBumpEnd; oldV++) {
      if (srcVTopo[(oldV << V_SHIFT) + V_OUT_DEGREE] >= 0) {
        const newV = writeV++;
        const key = srcKeys[oldV] as K;
        if (idMap !== null) {
          idMap[oldV] = newV;
        }
        dstKeys[newV] = key;
        dstKeyToId.set(key, newV);
        if (dstValues !== null && srcValues !== null) {
          dstValues[newV] = srcValues[oldV];
        }
      }
    }

    const srcEdgeData = this._edgeData;
    const dstEdgeData =
      liveE > 0 && srcEdgeData !== null ? new Array<E | undefined>(liveE) : null;

    if (liveE > 0) {
      const eBumpEnd = this._eBumpEnd;
      const srcETopo = this._eTopo;
      const dstETopo = out._eTopo;
      let writeE = 0;

      for (let oldE = 0; oldE < eBumpEnd; oldE++) {
        const oldEBase = oldE * E_STRIDE;
        const oldFrom = srcETopo[oldEBase + E_FROM];
        if (oldFrom !== NIL) {
          const oldTo = srcETopo[oldEBase + E_TO];
          const newE = writeE++;
          const revFrom = idMap !== null ? idMap[oldTo] : oldTo;
          const revTo = idMap !== null ? idMap[oldFrom] : oldFrom;

          DirectedGraph._linkEdgeRaw(
            dstVTopo,
            dstETopo,
            newE,
            revFrom,
            revTo
          );

          if (dstEdgeData !== null && srcEdgeData !== null) {
            dstEdgeData[newE] = srcEdgeData[oldE];
          }
        }
      }
    }

    out._values = dstValues;
    out._edgeData = dstEdgeData;
    out._vBumpEnd = liveV;
    out._eBumpEnd = liveE;
    out._vertexCount = liveV;
    out._edgeCount = liveE;
    return out;
  }

  clone(): DirectedGraph<K, V, E> {
    const copy = new DirectedGraph<K, V, E>();
    return copy.copyFrom(this);
  }

  copyFrom(other: DirectedGraph<K, V, E>): this {
    if (other === this) {
      return this;
    }
    const candidate: unknown = other;
    if (!DirectedGraph.isDirectedGraph(candidate)) {
      DirectedGraph._throwInvalidCopySource();
    }

    this.clear();

    const liveV = other._vertexCount;
    if (liveV === 0) {
      this._values = null;
      this._edgeData = null;
      return this;
    }

    const liveE = other._edgeCount;
    if (this._vCap < liveV) {
      this._allocateExactVertices(liveV);
    }
    if (this._eCap < liveE) {
      this._allocateExactEdges(liveE);
    }

    const srcValues = other._values;
    if (srcValues !== null) {
      if (this._values === null) {
        this._values = new Array<V | undefined>(this._vCap);
      }
    } else {
      this._values = null;
    }

    const srcEdgeData = other._edgeData;
    if (liveE > 0 && srcEdgeData !== null) {
      if (this._edgeData === null) {
        this._edgeData = new Array<E | undefined>(this._eCap);
      }
    } else {
      this._edgeData = null;
    }

    const dstVTopo = this._vTopo;
    const dstKeys = this._keys;
    const dstValues = this._values;
    const dstETopo = this._eTopo;
    const dstEdgeData = this._edgeData;
    const dstKeyToId = this._keyToId;

    if (other._vFreeCount === 0 && other._eFreeCount === 0) {
      const srcVTopo = other._vTopo;
      const srcKeys = other._keys;
      const vTopoLen = liveV << V_SHIFT;
      for (let i = 0; i < vTopoLen; i++) {
        dstVTopo[i] = srcVTopo[i];
      }
      for (let i = 0; i < liveV; i++) {
        const key = srcKeys[i] as K;
        dstKeys[i] = key;
        dstKeyToId.set(key, i);
        if (dstValues !== null && srcValues !== null) {
          dstValues[i] = srcValues[i];
        }
      }

      if (liveE > 0) {
        const srcETopo = other._eTopo;
        const eTopoLen = liveE * E_STRIDE;
        for (let i = 0; i < eTopoLen; i++) {
          dstETopo[i] = srcETopo[i];
        }
        if (dstEdgeData !== null && srcEdgeData !== null) {
          for (let i = 0; i < liveE; i++) {
            dstEdgeData[i] = srcEdgeData[i];
          }
        }
      }
    } else {
      for (let i = 0; i < liveV; i++) {
        const base = i << V_SHIFT;
        dstVTopo[base + V_FIRST_OUT] = NIL;
        dstVTopo[base + V_FIRST_IN] = NIL;
        dstVTopo[base + V_OUT_DEGREE] = 0;
        dstVTopo[base + V_IN_DEGREE] = 0;
      }

      const srcVBumpEnd = other._vBumpEnd;
      const srcVTopo = other._vTopo;
      const srcKeys = other._keys;
      const idMap = new Int32Array(srcVBumpEnd);

      let writeV = 0;
      for (let oldV = 0; oldV < srcVBumpEnd; oldV++) {
        if (srcVTopo[(oldV << V_SHIFT) + V_OUT_DEGREE] >= 0) {
          const newV = writeV++;
          const key = srcKeys[oldV] as K;
          idMap[oldV] = newV;
          dstKeys[newV] = key;
          dstKeyToId.set(key, newV);
          if (dstValues !== null && srcValues !== null) {
            dstValues[newV] = srcValues[oldV];
          }
        }
      }

      if (liveE > 0) {
        const srcEBumpEnd = other._eBumpEnd;
        const srcETopo = other._eTopo;
        let writeE = 0;
        for (let oldE = 0; oldE < srcEBumpEnd; oldE++) {
          const oldEBase = oldE * E_STRIDE;
          const oldFrom = srcETopo[oldEBase + E_FROM];
          if (oldFrom !== NIL) {
            const newE = writeE++;
            const newU = idMap[oldFrom];
            const newV = idMap[srcETopo[oldEBase + E_TO]];

            DirectedGraph._linkEdgeRaw(
              dstVTopo,
              dstETopo,
              newE,
              newU,
              newV
            );

            if (dstEdgeData !== null && srcEdgeData !== null) {
              dstEdgeData[newE] = srcEdgeData[oldE];
            }
          }
        }
      }
    }

    this._vertexCount = liveV;
    this._edgeCount = liveE;
    this._vBumpEnd = liveV;
    this._eBumpEnd = liveE;
    this._vFreeHead = NIL;
    this._vFreeCount = 0;
    this._eFreeHead = NIL;
    this._eFreeCount = 0;
    return this;
  }

  toArray(): K[] {
    const count = this._vertexCount;
    if (count === 0) {
      return [];
    }

    const result = new Array<K>(count);
    const vTopo = this._vTopo;
    const keys = this._keys;
    const limit = this._vBumpEnd;
    let write = 0;

    for (let id = 0; id < limit; id++) {
      if (vTopo[(id << V_SHIFT) + V_OUT_DEGREE] >= 0) {
        result[write++] = keys[id] as K;
      }
    }

    return result;
  }

  edgesToArray(): [K, K, E][] {
    const count = this._edgeCount;
    if (count === 0) {
      return [];
    }

    const result = new Array<[K, K, E]>(count);
    const eTopo = this._eTopo;
    const keys = this._keys;
    const edgeData = this._edgeData;
    const limit = this._eBumpEnd;
    let write = 0;

    for (let eId = 0; eId < limit; eId++) {
      const eBase = eId * E_STRIDE;
      const fromId = eTopo[eBase + E_FROM];
      if (fromId !== NIL) {
        const toId = eTopo[eBase + E_TO];
        result[write++] = [
          keys[fromId] as K,
          keys[toId] as K,
          (edgeData === null ? undefined : edgeData[eId]) as E
        ];
      }
    }

    return result;
  }

  toString(): string {
    const vCount = this._vertexCount;
    const eCount = this._edgeCount;
    if (vCount === 0) {
      return 'DirectedGraph(0, 0) {}';
    }

    let items = '';
    let first = true;
    const eTopo = this._eTopo;
    const keys = this._keys;
    const edgeData = this._edgeData;
    const eLimit = this._eBumpEnd;

    for (let eId = 0; eId < eLimit; eId++) {
      const eBase = eId * E_STRIDE;
      const fromId = eTopo[eBase + E_FROM];
      if (fromId !== NIL) {
        if (!first) {
          items += ', ';
        }
        first = false;
        const fromStr = DirectedGraph._formatToken(keys[fromId]);
        const toStr = DirectedGraph._formatToken(keys[eTopo[eBase + E_TO]]);
        if (edgeData !== null && edgeData[eId] !== undefined) {
          items += `${fromStr} -> ${toStr} (${DirectedGraph._formatToken(edgeData[eId])})`;
        } else {
          items += `${fromStr} -> ${toStr}`;
        }
      }
    }

    if (eCount === 0) {
      const vTopo = this._vTopo;
      const vLimit = this._vBumpEnd;
      for (let vId = 0; vId < vLimit; vId++) {
        if (vTopo[(vId << V_SHIFT) + V_OUT_DEGREE] >= 0) {
          if (!first) {
            items += ', ';
          }
          first = false;
          items += DirectedGraph._formatToken(keys[vId]);
        }
      }
    }

    return `DirectedGraph(${vCount}, ${eCount}) { ${items} }`;
  }

  toJSON(): IGraphSnapshot<K, V, E> {
    const vCount = this._vertexCount;
    const vertices = new Array<[K, V]>(vCount);
    if (vCount > 0) {
      const vTopo = this._vTopo;
      const keys = this._keys;
      const values = this._values;
      const limit = this._vBumpEnd;
      let write = 0;
      for (let id = 0; id < limit; id++) {
        if (vTopo[(id << V_SHIFT) + V_OUT_DEGREE] >= 0) {
          vertices[write++] = [
            keys[id] as K,
            (values === null ? undefined : values[id]) as V
          ];
        }
      }
    }

    return {
      directed: true,
      vertices,
      edges: this.edgesToArray()
    };
  }

  valueOf(): K[] {
    return this.toArray();
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return this.toString();
  }

  /** @internal */
  _getVertexId(key: K): number {
    const id = this._keyToId.get(key);
    return id === undefined ? NIL : id;
  }

  private _findEdge(uId: number, vId: number): number {
    const vTopo = this._vTopo;
    const uBase = uId << V_SHIFT;
    const vBase = vId << V_SHIFT;
    const outDeg = vTopo[uBase + V_OUT_DEGREE];
    const inDeg = vTopo[vBase + V_IN_DEGREE];

    if (outDeg === 0 || inDeg === 0) {
      return NIL;
    }

    const eTopo = this._eTopo;
    if (outDeg <= inDeg) {
      let e = vTopo[uBase + V_FIRST_OUT];
      while (e !== NIL) {
        const eBase = e * E_STRIDE;
        if (eTopo[eBase + E_TO] === vId) {
          return e;
        }
        e = eTopo[eBase + E_NEXT_OUT];
      }
    } else {
      let e = vTopo[vBase + V_FIRST_IN];
      while (e !== NIL) {
        const eBase = e * E_STRIDE;
        if (eTopo[eBase + E_FROM] === uId) {
          return e;
        }
        e = eTopo[eBase + E_NEXT_IN];
      }
    }

    return NIL;
  }

  private _acquireVertex(key: K, value: V | undefined): number {
    let id = this._vFreeHead;
    if (id !== NIL) {
      this._vFreeHead = this._vTopo[(id << V_SHIFT) + V_FIRST_OUT];
      this._vFreeCount = (this._vFreeCount - 1) | 0;
    } else {
      id = this._vBumpEnd;
      this._vBumpEnd = (id + 1) | 0;
    }

    const storedKey = key === 0 ? (0 as unknown as K) : key;
    this._keyToId.set(storedKey, id);
    this._keys[id] = storedKey;

    if (value !== undefined) {
      if (this._values === null) {
        this._values = new Array<V | undefined>(this._vCap);
      }
      this._values[id] = value;
    } else if (this._values !== null) {
      this._values[id] = undefined;
    }

    const base = id << V_SHIFT;
    const vTopo = this._vTopo;
    vTopo[base + V_FIRST_OUT] = NIL;
    vTopo[base + V_FIRST_IN] = NIL;
    vTopo[base + V_OUT_DEGREE] = 0;
    vTopo[base + V_IN_DEGREE] = 0;

    this._vertexCount = (this._vertexCount + 1) | 0;
    return id;
  }

  private _releaseVertex(key: K, id: number): void {
    this._keyToId.delete(key);
    this._keys[id] = undefined;
    if (this._values !== null) {
      this._values[id] = undefined;
    }

    const base = id << V_SHIFT;
    const vTopo = this._vTopo;
    vTopo[base + V_FIRST_OUT] = this._vFreeHead;
    vTopo[base + V_FIRST_IN] = NIL;
    vTopo[base + V_OUT_DEGREE] = NIL;
    vTopo[base + V_IN_DEGREE] = NIL;

    this._vFreeHead = id;
    this._vFreeCount = (this._vFreeCount + 1) | 0;
    this._vertexCount = (this._vertexCount - 1) | 0;
  }

  private _linkNewEdge(uId: number, vId: number, data: E | undefined): void {
    let eId = this._eFreeHead;
    if (eId !== NIL) {
      this._eFreeHead = this._eTopo[eId * E_STRIDE + E_NEXT_OUT];
      this._eFreeCount = (this._eFreeCount - 1) | 0;
    } else {
      eId = this._eBumpEnd;
      this._eBumpEnd = (eId + 1) | 0;
    }

    if (data !== undefined) {
      if (this._edgeData === null) {
        this._edgeData = new Array<E | undefined>(this._eCap);
      }
      this._edgeData[eId] = data;
    } else if (this._edgeData !== null) {
      this._edgeData[eId] = undefined;
    }

    DirectedGraph._linkEdgeRaw(this._vTopo, this._eTopo, eId, uId, vId);
    this._edgeCount = (this._edgeCount + 1) | 0;
  }

  private _unlinkAndReleaseEdge(eId: number): void {
    const eTopo = this._eTopo;
    const vTopo = this._vTopo;
    const eBase = eId * E_STRIDE;
    const fromId = eTopo[eBase + E_FROM];
    const toId = eTopo[eBase + E_TO];
    const nextOut = eTopo[eBase + E_NEXT_OUT];
    const prevOut = eTopo[eBase + E_PREV_OUT];
    const nextIn = eTopo[eBase + E_NEXT_IN];
    const prevIn = eTopo[eBase + E_PREV_IN];

    if (prevOut !== NIL) {
      eTopo[prevOut * E_STRIDE + E_NEXT_OUT] = nextOut;
    } else {
      vTopo[(fromId << V_SHIFT) + V_FIRST_OUT] = nextOut;
    }
    if (nextOut !== NIL) {
      eTopo[nextOut * E_STRIDE + E_PREV_OUT] = prevOut;
    }
    const fromDegIdx = (fromId << V_SHIFT) + V_OUT_DEGREE;
    vTopo[fromDegIdx] = (vTopo[fromDegIdx] - 1) | 0;

    if (prevIn !== NIL) {
      eTopo[prevIn * E_STRIDE + E_NEXT_IN] = nextIn;
    } else {
      vTopo[(toId << V_SHIFT) + V_FIRST_IN] = nextIn;
    }
    if (nextIn !== NIL) {
      eTopo[nextIn * E_STRIDE + E_PREV_IN] = prevIn;
    }
    const toDegIdx = (toId << V_SHIFT) + V_IN_DEGREE;
    vTopo[toDegIdx] = (vTopo[toDegIdx] - 1) | 0;

    if (this._edgeData !== null) {
      this._edgeData[eId] = undefined;
    }

    eTopo[eBase + E_FROM] = NIL;
    eTopo[eBase + E_TO] = NIL;
    eTopo[eBase + E_NEXT_OUT] = this._eFreeHead;
    eTopo[eBase + E_PREV_OUT] = NIL;
    eTopo[eBase + E_NEXT_IN] = NIL;
    eTopo[eBase + E_PREV_IN] = NIL;

    this._eFreeHead = eId;
    this._eFreeCount = (this._eFreeCount + 1) | 0;
    this._edgeCount = (this._edgeCount - 1) | 0;
  }

  private _ensureVertexSpace(needed: number): void {
    const available =
      (this._vFreeCount + (this._vCap - this._vBumpEnd)) | 0;
    if (available >= needed) {
      return;
    }

    const minRequired = this._vBumpEnd + (needed - this._vFreeCount);
    if (minRequired > MAX_VERTEX_CAPACITY) {
      DirectedGraph._throwVertexCapacityExceeded();
    }

    let nextCap = this._vCap === 0 ? INITIAL_VERTEX_CAPACITY : this._vCap * 2;
    if (nextCap > MAX_VERTEX_CAPACITY) {
      nextCap = MAX_VERTEX_CAPACITY;
    }
    if (nextCap < minRequired) {
      nextCap = minRequired;
    }
    this._reallocateVertices(nextCap);
  }

  private _ensureEdgeSpace(needed: number): void {
    const available =
      (this._eFreeCount + (this._eCap - this._eBumpEnd)) | 0;
    if (available >= needed) {
      return;
    }

    const minRequired = this._eBumpEnd + (needed - this._eFreeCount);
    if (minRequired > MAX_EDGE_CAPACITY) {
      DirectedGraph._throwEdgeCapacityExceeded();
    }

    let nextCap = this._eCap === 0 ? INITIAL_EDGE_CAPACITY : this._eCap * 2;
    if (nextCap > MAX_EDGE_CAPACITY) {
      nextCap = MAX_EDGE_CAPACITY;
    }
    if (nextCap < minRequired) {
      nextCap = minRequired;
    }
    this._reallocateEdges(nextCap);
  }

  private _reallocateVertices(targetCapacity: number): void {
    if (targetCapacity === 0) {
      this._vTopo = EMPTY_I32;
      this._keys = EMPTY_BUFFER as (K | undefined)[];
      this._values = null;
      this._vCap = 0;
      return;
    }

    const limit = this._vBumpEnd;
    const nextVTopo = new Int32Array(targetCapacity << V_SHIFT);
    const nextKeys = new Array<K | undefined>(targetCapacity);
    const oldValues = this._values;
    const nextValues =
      oldValues !== null ? new Array<V | undefined>(targetCapacity) : null;

    if (limit > 0) {
      const oldVTopo = this._vTopo;
      const oldKeys = this._keys;
      const topoLen = limit << V_SHIFT;
      for (let i = 0; i < topoLen; i++) {
        nextVTopo[i] = oldVTopo[i];
      }
      for (let i = 0; i < limit; i++) {
        nextKeys[i] = oldKeys[i];
      }
      if (nextValues !== null && oldValues !== null) {
        for (let i = 0; i < limit; i++) {
          nextValues[i] = oldValues[i];
        }
      }
    }

    this._vTopo = nextVTopo;
    this._keys = nextKeys;
    this._values = nextValues;
    this._vCap = targetCapacity;
  }

  private _reallocateEdges(targetCapacity: number): void {
    if (targetCapacity === 0) {
      this._eTopo = EMPTY_I32;
      this._edgeData = null;
      this._eCap = 0;
      return;
    }

    const limit = this._eBumpEnd;
    const nextETopo = new Int32Array(targetCapacity * E_STRIDE);
    const oldEdgeData = this._edgeData;
    const nextEdgeData =
      oldEdgeData !== null ? new Array<E | undefined>(targetCapacity) : null;

    if (limit > 0) {
      const oldETopo = this._eTopo;
      const topoLen = limit * E_STRIDE;
      for (let i = 0; i < topoLen; i++) {
        nextETopo[i] = oldETopo[i];
      }
      if (nextEdgeData !== null && oldEdgeData !== null) {
        for (let i = 0; i < limit; i++) {
          nextEdgeData[i] = oldEdgeData[i];
        }
      }
    }

    this._eTopo = nextETopo;
    this._edgeData = nextEdgeData;
    this._eCap = targetCapacity;
  }

  private _allocateExactVertices(capacity: number): void {
    this._vTopo = new Int32Array(capacity << V_SHIFT);
    this._keys = new Array<K | undefined>(capacity);
    this._values = null;
    this._vCap = capacity;
  }

  private _allocateExactEdges(capacity: number): void {
    if (capacity === 0) {
      this._eTopo = EMPTY_I32;
      this._edgeData = null;
      this._eCap = 0;
      return;
    }
    this._eTopo = new Int32Array(capacity * E_STRIDE);
    this._edgeData = null;
    this._eCap = capacity;
  }

  private _resetEmptyBuffers(): void {
    this._vTopo = EMPTY_I32;
    this._eTopo = EMPTY_I32;
    this._keys = EMPTY_BUFFER as (K | undefined)[];
    this._values = null;
    this._edgeData = null;
    this._vCap = 0;
    this._eCap = 0;
  }

  private static _linkEdgeRaw(
    vTopo: Int32Array,
    eTopo: Int32Array,
    eId: number,
    uId: number,
    vId: number
  ): void {
    const eBase = eId * E_STRIDE;
    const uBase = uId << V_SHIFT;
    const vBase = vId << V_SHIFT;

    const oldFirstOut = vTopo[uBase + V_FIRST_OUT];
    eTopo[eBase + E_FROM] = uId;
    eTopo[eBase + E_TO] = vId;
    eTopo[eBase + E_NEXT_OUT] = oldFirstOut;
    eTopo[eBase + E_PREV_OUT] = NIL;
    if (oldFirstOut !== NIL) {
      eTopo[oldFirstOut * E_STRIDE + E_PREV_OUT] = eId;
    }
    vTopo[uBase + V_FIRST_OUT] = eId;
    vTopo[uBase + V_OUT_DEGREE] = (vTopo[uBase + V_OUT_DEGREE] + 1) | 0;

    const oldFirstIn = vTopo[vBase + V_FIRST_IN];
    eTopo[eBase + E_NEXT_IN] = oldFirstIn;
    eTopo[eBase + E_PREV_IN] = NIL;
    if (oldFirstIn !== NIL) {
      eTopo[oldFirstIn * E_STRIDE + E_PREV_IN] = eId;
    }
    vTopo[vBase + V_FIRST_IN] = eId;
    vTopo[vBase + V_IN_DEGREE] = (vTopo[vBase + V_IN_DEGREE] + 1) | 0;
  }

  private static _formatToken(value: unknown): string {
    return typeof value === 'string' ? `'${value}'` : String(value);
  }

  private static _assertValidCapacity(
    value: number,
    max: number,
    name: string
  ): void {
    if ((value | 0) !== value || value < 0 || value > max) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly option: string; readonly value: number; readonly max: number }>(
        `DirectedGraph ${name} must be an integer between 0 and ${max}, received: ${String(value)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { option: name, value, max },
        }
      );
    }
  }

  private static _throwVertexCapacityExceeded(): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly maxVertexCapacity: number }>(
      `DirectedGraph vertex capacity cannot exceed MAX_VERTEX_CAPACITY (${MAX_VERTEX_CAPACITY}).`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { maxVertexCapacity: MAX_VERTEX_CAPACITY },
      }
    );
  }

  private static _throwEdgeCapacityExceeded(): never {
    throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly maxEdgeCapacity: number }>(
      `DirectedGraph edge capacity cannot exceed MAX_EDGE_CAPACITY (${MAX_EDGE_CAPACITY}).`,
      {
        code: 'ERR_OUT_OF_BOUNDS',
        context: { maxEdgeCapacity: MAX_EDGE_CAPACITY },
      }
    );
  }

  private static _throwInvalidCopySource(): never {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'DirectedGraph.copyFrom expects another DirectedGraph instance.',
      { code: 'ERR_INVALID_TYPE' }
    );
  }
}
/*#__PURE__*/ Object.defineProperty(DirectedGraph.prototype, DIRECTED_GRAPH_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});

