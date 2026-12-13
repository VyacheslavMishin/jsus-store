// src/algorithms/graph/internal.ts

import type { IForwardIterator } from '../../core';
import type { IReadonlyGraph } from '../../containers/graph/interfaces';
import type { IReadonlyDirectedGraph } from '../../containers/graph/directed-graph';
import type { GraphTraversalDirection } from './interfaces';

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

/**
 * Structural internal view matching `DirectedGraph` backing pools without importing the class.
 * @internal
 */
export interface IDirectedGraphInternalView<K, V, E>
  extends IReadonlyDirectedGraph<K, V, E> {
  readonly _isDirectedGraph?: true;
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
  readonly _isGraph?: true;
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
  const candidate = graph as unknown as IDirectedGraphInternalView<K, V, E>;
  return candidate._isDirectedGraph === true ? candidate : null;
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
  const candidate = graph as unknown as IUndirectedGraphInternalView<K, V, E>;
  return candidate._isGraph === true ? candidate : null;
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
    throw new TypeError(
      `maxDepth must be a number, received ${typeof maxDepth}.`
    );
  }
  if (
    maxDepth !== Infinity &&
    (!Number.isInteger(maxDepth) || maxDepth < 0)
  ) {
    throw new RangeError(
      `maxDepth must be a non-negative integer or Infinity, received ${maxDepth}.`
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
  throw new RangeError(
    `Invalid traversal direction: expected 'out' or 'in', received ${String(direction)}.`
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
    throw new TypeError(`${label} must be a number, received ${typeof value}.`);
  }
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `${label} must be a finite non-negative number, received ${value}.`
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