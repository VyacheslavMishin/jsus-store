// src/algorithms/graph/internal.ts

import type { IForwardIterator } from '../../core';
import type { IReadonlyGraph } from '../../containers/graph/interfaces';
import type { IReadonlyDirectedGraph } from '../../containers/graph/directed-graph';
import type { GraphTraversalDirection } from './interfaces';
import {StdError} from "../../errors";


const DIRECTED_GRAPH_BRAND: unique symbol = /*#__PURE__*/ Symbol.for(
    'jsus-store.DirectedGraph'
);
const GRAPH_BRAND: unique symbol = /*#__PURE__*/ Symbol.for('jsus-store.Graph');

/**
 * Sentinel index representing null / absent vertex or edge IDs.
 * @internal
 */
export const NIL = -1;

// DirectedGraph AoSoA layout (_vTopo stride 4, _eTopo stride 6)
/** @internal */
export const DG_V_SHIFT = 2;
/** @internal */
export const DG_V_FIRST_OUT = 0;
/** @internal */
export const DG_V_FIRST_IN = 1;
/** @internal */
export const DG_V_OUT_DEGREE = 2;
/** @internal */
export const DG_V_IN_DEGREE = 3;

/** @internal */
export const DG_E_STRIDE = 6;
/** @internal */
export const DG_E_FROM = 0;
/** @internal */
export const DG_E_TO = 1;
/** @internal */
export const DG_E_NEXT_OUT = 2;
/** @internal */
export const DG_E_PREV_OUT = 3;
/** @internal */
export const DG_E_NEXT_IN = 4;
/** @internal */
export const DG_E_PREV_IN = 5;

// Undirected Graph AoSoA layout (_vTopo stride 2, _eTopo stride 6)
/** @internal */
export const UG_V_SHIFT = 1;
/** @internal */
export const UG_V_FIRST_EDGE = 0;
/** @internal */
export const UG_V_DEGREE = 1;

/** @internal */
export const UG_E_STRIDE = 6;
/** @internal */
export const UG_E_U = 0;
/** @internal */
export const UG_E_V = 1;
/** @internal */
export const UG_E_NEXT_U = 2;
/** @internal */
export const UG_E_PREV_U = 3;
/** @internal */
export const UG_E_NEXT_V = 4;
/** @internal */
export const UG_E_PREV_V = 5;

const MIN_HEAP_CAP = 16;
const MAX_INIT_HEAP_CAP = 512;

/**
 * Structural internal view matching `DirectedGraph` backing pools without importing the class.
 * @internal
 */
export interface IDirectedGraphInternalView<K, V, E>
  extends IReadonlyDirectedGraph<K, V, E> {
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
 * Structural internal view matching undirected `Graph` backing pools without importing the class.
 * @internal
 */
export interface IUndirectedGraphInternalView<K, V, E>
  extends IReadonlyGraph<K, V, E> {
  readonly isDirected: false;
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
 * Dense 4-ary indexed min-heap over integer vertex IDs `[0, vertexBound)`
 * backed purely by `Int32Array` and `Float64Array` (zero `Map` hashing).
 * @internal
 */
export class DenseMinHeap {
  _heapKeys: Int32Array;
  _heapVals: Float64Array;
  _pos: Int32Array;
  _size: number;

  constructor(vertexBound: number) {
    const posCap = vertexBound > 0 ? vertexBound : 0;
    const initHeapCap =
      posCap < MIN_HEAP_CAP
        ? MIN_HEAP_CAP
        : posCap > MAX_INIT_HEAP_CAP
          ? MAX_INIT_HEAP_CAP
          : posCap;

    this._heapKeys = new Int32Array(initHeapCap);
    this._heapVals = new Float64Array(initHeapCap);
    this._pos = new Int32Array(posCap);
    if (posCap > 0) {
      this._pos.fill(NIL);
    }
    this._size = 0;
  }

  get isEmpty(): boolean {
    return this._size === 0;
  }

  ensureVertexCapacity(needed: number): void {
    const oldLen = this._pos.length;
    if (needed <= oldLen) {
      return;
    }
    let nextCap = oldLen === 0 ? 16 : oldLen << 1;
    if (nextCap < needed) {
      nextCap = needed;
    }
    const nextPos = new Int32Array(nextCap);
    nextPos.set(this._pos);
    nextPos.fill(NIL, oldLen);
    this._pos = nextPos;
  }

  pushOrPromote(key: number, val: number): void {
    const pos = this._pos;
    const existing = pos[key];
    if (existing === NIL) {
      const idx = this._size;
      if (idx === this._heapKeys.length) {
        this._growHeap();
      }
      this._size = (idx + 1) | 0;
      if (idx === 0) {
        this._heapKeys[0] = key;
        this._heapVals[0] = val;
        pos[key] = 0;
      } else {
        this._siftUp(idx, key, val);
      }
      return;
    }

    if (val < this._heapVals[existing]) {
      if (existing === 0) {
        this._heapVals[0] = val;
      } else {
        this._siftUp(existing, key, val);
      }
    }
  }

  popMinKey(): number {
    const keys = this._heapKeys;
    const vals = this._heapVals;
    const pos = this._pos;

    const topKey = keys[0];
    pos[topKey] = NIL;

    const lastIdx = (this._size - 1) | 0;
    this._size = lastIdx;

    if (lastIdx > 0) {
      this._siftDownBounce(keys[lastIdx], vals[lastIdx], lastIdx);
    }

    return topKey;
  }

  _siftUp(index: number, key: number, val: number): void {
    const keys = this._heapKeys;
    const vals = this._heapVals;
    const pos = this._pos;
    let p = index;

    while (p > 0) {
      const parent = (p - 1) >> 2;
      const parentVal = vals[parent];
      if (val >= parentVal) {
        break;
      }
      const parentKey = keys[parent];
      keys[p] = parentKey;
      vals[p] = parentVal;
      pos[parentKey] = p;
      p = parent;
    }

    keys[p] = key;
    vals[p] = val;
    pos[key] = p;
  }

  _siftDownBounce(key: number, val: number, size: number): void {
    const keys = this._heapKeys;
    const vals = this._heapVals;
    const pos = this._pos;
    let p = 0;
    const fullLimit = (size - 5) >> 2;

    while (p <= fullLimit) {
      const firstChild = (p << 2) + 1;
      let minChild = firstChild;
      let minVal = vals[firstChild];

      const c1 = firstChild + 1;
      const v1 = vals[c1];
      if (v1 < minVal) {
        minChild = c1;
        minVal = v1;
      }

      const c2 = firstChild + 2;
      const v2 = vals[c2];
      if (v2 < minVal) {
        minChild = c2;
        minVal = v2;
      }

      const c3 = firstChild + 3;
      const v3 = vals[c3];
      if (v3 < minVal) {
        minChild = c3;
        minVal = v3;
      }

      const minKey = keys[minChild];
      keys[p] = minKey;
      vals[p] = minVal;
      pos[minKey] = p;
      p = minChild;
    }

    const lastParent = (size - 2) >> 2;
    if (p <= lastParent) {
      const firstChild = (p << 2) + 1;
      let minChild = firstChild;
      let minVal = vals[firstChild];

      const c1 = firstChild + 1;
      if (c1 < size) {
        const v1 = vals[c1];
        if (v1 < minVal) {
          minChild = c1;
          minVal = v1;
        }

        const c2 = firstChild + 2;
        if (c2 < size) {
          const v2 = vals[c2];
          if (v2 < minVal) {
            minChild = c2;
            minVal = v2;
          }
        }
      }

      const minKey = keys[minChild];
      keys[p] = minKey;
      vals[p] = minVal;
      pos[minKey] = p;
      p = minChild;
    }

    while (p > 0) {
      const parent = (p - 1) >> 2;
      const parentVal = vals[parent];
      if (val >= parentVal) {
        break;
      }
      const parentKey = keys[parent];
      keys[p] = parentKey;
      vals[p] = parentVal;
      pos[parentKey] = p;
      p = parent;
    }

    keys[p] = key;
    vals[p] = val;
    pos[key] = p;
  }

  _growHeap(): void {
    const nextCap = this._heapKeys.length << 1;
    const nextKeys = new Int32Array(nextCap);
    const nextVals = new Float64Array(nextCap);
    nextKeys.set(this._heapKeys);
    nextVals.set(this._heapVals);
    this._heapKeys = nextKeys;
    this._heapVals = nextVals;
  }
}

/**
 * Checks `SameValueZero` equality (matches JS `Map` and graph key semantics).
 * @internal
 */
export function sameValueZero<T>(a: T, b: T): boolean {
  return a === b || (a !== a && b !== b);
}

/**
 * Returns the fast-path internal view if `graph` is a `DirectedGraph` instance, or `null`.
 * @internal
 */
export function asDirectedView<K, V, E>(
    graph: IReadonlyGraph<K, V, E>
): IDirectedGraphInternalView<K, V, E> | null {
  if (graph === null || typeof graph !== 'object') {
    return null;
  }
  if ((graph as { readonly [DIRECTED_GRAPH_BRAND]?: unknown })[DIRECTED_GRAPH_BRAND] !== true) {
    return null;
  }
  return graph as unknown as IDirectedGraphInternalView<K, V, E>;
}

/**
 * Returns the fast-path internal view if `graph` is an undirected `Graph` instance, or `null`.
 * @internal
 */
export function asUndirectedView<K, V, E>(
    graph: IReadonlyGraph<K, V, E>
): IUndirectedGraphInternalView<K, V, E> | null {
  if (graph === null || typeof graph !== 'object') {
    return null;
  }
  if ((graph as { readonly [GRAPH_BRAND]?: unknown })[GRAPH_BRAND] !== true) {
    return null;
  }
  return graph as unknown as IUndirectedGraphInternalView<K, V, E>;
}

/**
 * Validates and normalizes `maxDepth` option (`Infinity` when omitted).
 * @internal
 */
export function resolveMaxDepth(maxDepth: number | undefined): number {
  if (maxDepth === undefined) {
    return Infinity;
  }
  if (typeof maxDepth !== 'number') {
    throw new StdError<'ERR_INVALID_TYPE', { readonly actualType: string }>(
      `maxDepth must be a number, received ${typeof maxDepth}.`,
      {
        code: 'ERR_INVALID_TYPE',
        context: { actualType: typeof maxDepth },
      }
    );
  }
  if (
    maxDepth !== Infinity &&
    (!Number.isInteger(maxDepth) || maxDepth < 0)
  ) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly maxDepth: number }>(
      `maxDepth must be a non-negative integer or Infinity, received ${maxDepth}.`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { maxDepth },
      }
    );
  }
  return maxDepth;
}

/**
 * Validates and normalizes `direction` option (`'out'` when omitted).
 * @internal
 */
export function resolveDirection(
  direction: GraphTraversalDirection | undefined
): GraphTraversalDirection {
  if (direction === undefined || direction === 'out') {
    return 'out';
  }
  if (direction === 'in') {
    return 'in';
  }
  throw new StdError<'ERR_INVALID_ARGUMENT', { readonly direction: unknown }>(
    `Invalid traversal direction: expected 'out' or 'in', received ${String(direction)}.`,
    {
      code: 'ERR_INVALID_ARGUMENT',
      context: { direction },
    }
  );
}

/**
 * Validates that a numeric value (edge weight or heuristic estimate) is finite and non-negative.
 * Normalizes `-0` to `0`.
 * @internal
 */
export function validateNonNegativeFinite(
  value: unknown,
  label: string
): number {
  if (typeof value !== 'number') {
    throw new StdError<'ERR_INVALID_TYPE', { readonly label: string; readonly actualType: string }>(
      `${label} must be a number, received ${typeof value}.`,
      {
        code: 'ERR_INVALID_TYPE',
        context: { label, actualType: typeof value },
      }
    );
  }
  if (!Number.isFinite(value) || value < 0) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly label: string; readonly value: number }>(
      `${label} must be a finite non-negative number, received ${value}.`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { label, value },
      }
    );
  }
  return value === 0 ? 0 : value;
}

/**
 * Resolves edge weight from `edgeData` using `getWeight` or default numeric/undefined rules.
 * @internal
 */
export function resolveWeight<K, E>(
  edgeData: E,
  from: K,
  to: K,
  getWeight?: (edgeData: E, from: K, to: K) => number
): number {
  if (getWeight !== undefined) {
    return validateNonNegativeFinite(
      getWeight(edgeData, from, to),
      'Edge weight'
    );
  }
  if (edgeData === undefined) {
    return 1;
  }
  return validateNonNegativeFinite(edgeData, 'Edge weight');
}

/**
 * Assigns or retrieves a dense zero-based integer ID for `key` in generic graph fallbacks.
 * @internal
 */
export function getOrAssignGenericId<K>(
  key: K,
  keyToId: Map<K, number>,
  keys: K[]
): number {
  let id = keyToId.get(key);
  if (id === undefined) {
    id = keys.length;
    keys.push(key);
    keyToId.set(key, id);
  }
  return id;
}

/**
 * Checks whether a directed `IReadonlyGraph` implements `inEdges()` from `IReadonlyDirectedGraph`.
 * @internal
 */
export function hasInEdgesMethod<K, V, E>(
  graph: IReadonlyGraph<K, V, E>
): graph is IReadonlyDirectedGraph<K, V, E> {
  return (
    typeof (graph as unknown as IReadonlyDirectedGraph<K, V, E>).inEdges ===
    'function'
  );
}

/**
 * Returns an edge iterator for `key` respecting `direction` on generic `IReadonlyGraph` instances.
 * Falls back to `null` only if `graph.isDirected && direction === 'in'` and `inEdges()` is absent.
 * @internal
 */
export function getGenericIncidentEdges<K, V, E>(
  graph: IReadonlyGraph<K, V, E>,
  key: K,
  direction: GraphTraversalDirection
): IForwardIterator<[K, K, E]> | null {
  if (!graph.isDirected || direction === 'out') {
    return graph.incidentEdges(key);
  }
  if (hasInEdgesMethod(graph)) {
    return graph.inEdges(key);
  }
  return null;
}

/**
 * Builds an incoming-edge lookup map from `graph.edges()` for custom directed `IReadonlyGraph`
 * implementations that do not expose `inEdges()`.
 * @internal
 */
export function buildGenericIncomingMap<K, V, E>(
  graph: IReadonlyGraph<K, V, E>
): Map<K, [K, K, E][]> {
  const incoming = new Map<K, [K, K, E][]>();
  const edgeIter = graph.edges();
  let step = edgeIter.next();
  while (!step.done) {
    const edge = step.value;
    const from = edge[0];
    const to = edge[1];
    const data = edge[2];
    let list = incoming.get(to);
    if (list === undefined) {
      list = [];
      incoming.set(to, list);
    }
    list.push([from, to, data]);
    step = edgeIter.next();
  }
  return incoming;
}