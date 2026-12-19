// src/algorithms/graph/a-star.ts

import type { IReadonlyGraph } from '../../containers/graph/interfaces';
import type {
  GraphTraversalDirection,
  IAStarOptions,
  IWeightedPathResult
} from './interfaces';
import {
  asDirectedView,
  asUndirectedView,
  buildGenericIncomingMap,
  DenseMinHeap,
  DG_E_FROM,
  DG_E_NEXT_IN,
  DG_E_NEXT_OUT,
  DG_E_STRIDE,
  DG_E_TO,
  DG_V_FIRST_IN,
  DG_V_FIRST_OUT,
  DG_V_SHIFT,
  getGenericIncidentEdges,
  getOrAssignGenericId,
  NIL,
  resolveDirection,
  resolveWeight,
  sameValueZero,
  UG_E_NEXT_U,
  UG_E_NEXT_V,
  UG_E_STRIDE,
  UG_E_U,
  UG_E_V,
  UG_V_FIRST_EDGE,
  UG_V_SHIFT,
  validateNonNegativeFinite,
  type IDirectedGraphInternalView,
  type IUndirectedGraphInternalView
} from './internals';
import {StdError} from "../../errors";

/**
 * Computes a weighted shortest path from `source` to `target` using the A* search algorithm
 * backed by a dense 4-ary `DenseMinHeap`, `Float64Array` `gScore`, and `Int32Array` predecessors.
 *
 * Omits a hard `closed` set so that re-discovering a vertex with a strictly lower `gScore`
 * re-enqueues it safely, preserving optimality even under inconsistent admissible heuristics.
 * Returns `undefined` if either endpoint is absent or `target` is unreachable.
 *
 * @template K Type of vertex keys.
 * @template V Type of vertex payloads.
 * @template E Type of edge payloads.
 * @param graph Target graph to search.
 * @param source Starting vertex key.
 * @param target Destination vertex key.
 * @param options Heuristic function, optional weight extractor, edge filter, and traversal direction.
 * @throws {TypeError} If `graph` or `options.heuristic` is invalid, or any weight/heuristic is not a number.
 * @throws {RangeError} If `direction` is invalid or any traversed edge weight/heuristic is negative or non-finite.
 */
export function aStar<K, V = void, E = void>(
  graph: IReadonlyGraph<K, V, E>,
  source: K,
  target: K,
  options: IAStarOptions<K, E>
): IWeightedPathResult<K> | undefined {
  if (graph === null || typeof graph !== 'object') {
    throw new StdError<'ERR_INVALID_TYPE'>('aStar requires a valid graph instance.', {
      code: 'ERR_INVALID_TYPE',
    });
  }
  if (
    options === null ||
    typeof options !== 'object' ||
    typeof options.heuristic !== 'function'
  ) {
    throw new StdError<'ERR_INVALID_TYPE'>('aStar requires options with a heuristic function.', {
      code: 'ERR_INVALID_TYPE',
    });
  }

  const direction = resolveDirection(options.direction);
  const heuristic = options.heuristic;
  const getWeight = options.getWeight;
  const canTraverse = options.canTraverse;

  const directedView = asDirectedView(graph);
  if (directedView !== null) {
    return _aStarDirected(
      directedView,
      source,
      target,
      heuristic,
      getWeight,
      canTraverse,
      direction
    );
  }

  const undirectedView = asUndirectedView(graph);
  if (undirectedView !== null) {
    return _aStarUndirected(
      undirectedView,
      source,
      target,
      heuristic,
      getWeight,
      canTraverse
    );
  }

  return _aStarGeneric(
    graph,
    source,
    target,
    heuristic,
    getWeight,
    canTraverse,
    direction
  );
}

function _reconstructAStarPath<K>(
  keys: (K | undefined)[],
  prev: Int32Array,
  targetId: number,
  distance: number
): IWeightedPathResult<K> {
  let len = 0;
  let walk = targetId;
  while (walk !== NIL) {
    len = (len + 1) | 0;
    walk = prev[walk];
  }

  const path = new Array<K>(len);
  walk = targetId;
  for (let i = len - 1; i >= 0; i--) {
    path[i] = keys[walk] as K;
    walk = prev[walk];
  }

  return { path, distance };
}

function _aStarDirected<K, V, E>(
  view: IDirectedGraphInternalView<K, V, E>,
  source: K,
  target: K,
  heuristic: (current: K, target: K) => number,
  getWeight: ((edgeData: E, from: K, to: K) => number) | undefined,
  canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined,
  direction: GraphTraversalDirection
): IWeightedPathResult<K> | undefined {
  const sourceId = view._getVertexId(source);
  if (sourceId === NIL) {
    return undefined;
  }
  const targetId = sameValueZero(source, target)
    ? sourceId
    : view._getVertexId(target);
  if (targetId === NIL) {
    return undefined;
  }

  const keys = view._keys;
  const sourceKey = keys[sourceId] as K;
  if (sourceId === targetId) {
    return { path: [sourceKey], distance: 0 };
  }

  const targetKey = keys[targetId] as K;
  const vBound = view._vBumpEnd;
  const gScore = new Float64Array(vBound);
  gScore.fill(Infinity);
  const prev = new Int32Array(vBound);
  const hops = canTraverse !== undefined ? new Int32Array(vBound) : null;
  const pq = new DenseMinHeap(vBound);

  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const edgeData = view._edgeData;
  const isOut = direction === 'out';
  const needFromKey = canTraverse !== undefined || getWeight !== undefined;

  const h0 = validateNonNegativeFinite(
    heuristic(sourceKey, targetKey),
    'Heuristic value'
  );
  gScore[sourceId] = 0;
  prev[sourceId] = NIL;
  pq.pushOrPromote(sourceId, h0);

  while (!pq.isEmpty) {
    const uId = pq.popMinKey();
    if (uId === targetId) {
      return _reconstructAStarPath(keys, prev, targetId, gScore[targetId]);
    }

    const gU = gScore[uId];
    const fromKey = needFromKey
      ? (keys[uId] as K)
      : (undefined as unknown as K);
    const nextHop = hops !== null ? ((hops[uId] + 1) | 0) : 0;

    if (isOut) {
      let e = vTopo[(uId << DG_V_SHIFT) + DG_V_FIRST_OUT];
      while (e !== NIL) {
        const eBase = e * DG_E_STRIDE;
        const nId = eTopo[eBase + DG_E_TO];
        const nKey = keys[nId] as K;

        if (!needFromKey) {
          const w =
            edgeData === null
              ? 1
              : edgeData[e] === undefined
                ? 1
                : validateNonNegativeFinite(edgeData[e], 'Edge weight');
          const tentativeG = gU + w;
          if (tentativeG < gScore[nId]) {
            gScore[nId] = tentativeG;
            prev[nId] = uId;
            const h = validateNonNegativeFinite(
              heuristic(nKey, targetKey),
              'Heuristic value'
            );
            pq.pushOrPromote(nId, tentativeG + h);
          }
        } else {
          const rawData = (edgeData === null ? undefined : edgeData[e]) as E;
          if (
            canTraverse === undefined ||
            canTraverse(nKey, fromKey, rawData, nextHop)
          ) {
            const w = resolveWeight(rawData, fromKey, nKey, getWeight);
            const tentativeG = gU + w;
            if (tentativeG < gScore[nId]) {
              gScore[nId] = tentativeG;
              prev[nId] = uId;
              if (hops !== null) {
                hops[nId] = nextHop;
              }
              const h = validateNonNegativeFinite(
                heuristic(nKey, targetKey),
                'Heuristic value'
              );
              pq.pushOrPromote(nId, tentativeG + h);
            }
          }
        }

        e = eTopo[eBase + DG_E_NEXT_OUT];
      }
    } else {
      let e = vTopo[(uId << DG_V_SHIFT) + DG_V_FIRST_IN];
      while (e !== NIL) {
        const eBase = e * DG_E_STRIDE;
        const nId = eTopo[eBase + DG_E_FROM];
        const nKey = keys[nId] as K;

        if (!needFromKey) {
          const w =
            edgeData === null
              ? 1
              : edgeData[e] === undefined
                ? 1
                : validateNonNegativeFinite(edgeData[e], 'Edge weight');
          const tentativeG = gU + w;
          if (tentativeG < gScore[nId]) {
            gScore[nId] = tentativeG;
            prev[nId] = uId;
            const h = validateNonNegativeFinite(
              heuristic(nKey, targetKey),
              'Heuristic value'
            );
            pq.pushOrPromote(nId, tentativeG + h);
          }
        } else {
          const rawData = (edgeData === null ? undefined : edgeData[e]) as E;
          if (
            canTraverse === undefined ||
            canTraverse(nKey, fromKey, rawData, nextHop)
          ) {
            const w = resolveWeight(rawData, fromKey, nKey, getWeight);
            const tentativeG = gU + w;
            if (tentativeG < gScore[nId]) {
              gScore[nId] = tentativeG;
              prev[nId] = uId;
              if (hops !== null) {
                hops[nId] = nextHop;
              }
              const h = validateNonNegativeFinite(
                heuristic(nKey, targetKey),
                'Heuristic value'
              );
              pq.pushOrPromote(nId, tentativeG + h);
            }
          }
        }

        e = eTopo[eBase + DG_E_NEXT_IN];
      }
    }
  }

  return undefined;
}

function _aStarUndirected<K, V, E>(
  view: IUndirectedGraphInternalView<K, V, E>,
  source: K,
  target: K,
  heuristic: (current: K, target: K) => number,
  getWeight: ((edgeData: E, from: K, to: K) => number) | undefined,
  canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined
): IWeightedPathResult<K> | undefined {
  const sourceId = view._getVertexId(source);
  if (sourceId === NIL) {
    return undefined;
  }
  const targetId = sameValueZero(source, target)
    ? sourceId
    : view._getVertexId(target);
  if (targetId === NIL) {
    return undefined;
  }

  const keys = view._keys;
  const sourceKey = keys[sourceId] as K;
  if (sourceId === targetId) {
    return { path: [sourceKey], distance: 0 };
  }

  const targetKey = keys[targetId] as K;
  const vBound = view._vBumpEnd;
  const gScore = new Float64Array(vBound);
  gScore.fill(Infinity);
  const prev = new Int32Array(vBound);
  const hops = canTraverse !== undefined ? new Int32Array(vBound) : null;
  const pq = new DenseMinHeap(vBound);

  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const edgeData = view._edgeData;
  const needFromKey = canTraverse !== undefined || getWeight !== undefined;

  const h0 = validateNonNegativeFinite(
    heuristic(sourceKey, targetKey),
    'Heuristic value'
  );
  gScore[sourceId] = 0;
  prev[sourceId] = NIL;
  pq.pushOrPromote(sourceId, h0);

  while (!pq.isEmpty) {
    const uId = pq.popMinKey();
    if (uId === targetId) {
      return _reconstructAStarPath(keys, prev, targetId, gScore[targetId]);
    }

    const gU = gScore[uId];
    const fromKey = needFromKey
      ? (keys[uId] as K)
      : (undefined as unknown as K);
    const nextHop = hops !== null ? ((hops[uId] + 1) | 0) : 0;
    let e = vTopo[(uId << UG_V_SHIFT) + UG_V_FIRST_EDGE];

    while (e !== NIL) {
      const eBase = e * UG_E_STRIDE;
      const eU = eTopo[eBase + UG_E_U];
      const eV = eTopo[eBase + UG_E_V];
      const nId = eU === uId ? eV : eU;
      const nextEdge =
        eU === uId ? eTopo[eBase + UG_E_NEXT_U] : eTopo[eBase + UG_E_NEXT_V];
      const nKey = keys[nId] as K;

      if (!needFromKey) {
        const w =
          edgeData === null
            ? 1
            : edgeData[e] === undefined
              ? 1
              : validateNonNegativeFinite(edgeData[e], 'Edge weight');
        const tentativeG = gU + w;
        if (tentativeG < gScore[nId]) {
          gScore[nId] = tentativeG;
          prev[nId] = uId;
          const h = validateNonNegativeFinite(
            heuristic(nKey, targetKey),
            'Heuristic value'
          );
          pq.pushOrPromote(nId, tentativeG + h);
        }
      } else {
        const rawData = (edgeData === null ? undefined : edgeData[e]) as E;
        if (
          canTraverse === undefined ||
          canTraverse(nKey, fromKey, rawData, nextHop)
        ) {
          const w = resolveWeight(rawData, fromKey, nKey, getWeight);
          const tentativeG = gU + w;
          if (tentativeG < gScore[nId]) {
            gScore[nId] = tentativeG;
            prev[nId] = uId;
            if (hops !== null) {
              hops[nId] = nextHop;
            }
            const h = validateNonNegativeFinite(
              heuristic(nKey, targetKey),
              'Heuristic value'
            );
            pq.pushOrPromote(nId, tentativeG + h);
          }
        }
      }

      e = nextEdge;
    }
  }

  return undefined;
}

function _aStarGeneric<K, V, E>(
  graph: IReadonlyGraph<K, V, E>,
  source: K,
  target: K,
  heuristic: (current: K, target: K) => number,
  getWeight: ((edgeData: E, from: K, to: K) => number) | undefined,
  canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined,
  direction: GraphTraversalDirection
): IWeightedPathResult<K> | undefined {
  if (!graph.hasVertex(source) || !graph.hasVertex(target)) {
    return undefined;
  }
  if (sameValueZero(source, target)) {
    return { path: [source], distance: 0 };
  }

  const vBound = graph.vertexCount;
  let gScore = new Float64Array(vBound);
  gScore.fill(Infinity);
  let prev = new Int32Array(vBound);
  let hops = canTraverse !== undefined ? new Int32Array(vBound) : null;
  const pq = new DenseMinHeap(vBound);

  const keys: K[] = [];
  const keyToId = new Map<K, number>();
  const sourceId = getOrAssignGenericId(source, keyToId, keys);
  const targetId = getOrAssignGenericId(target, keyToId, keys);

  const h0 = validateNonNegativeFinite(
    heuristic(source, target),
    'Heuristic value'
  );
  gScore[sourceId] = 0;
  prev[sourceId] = NIL;
  pq.pushOrPromote(sourceId, h0);

  const isDirected = graph.isDirected;
  const isIncoming = isDirected && direction === 'in';
  let genericIncoming: Map<K, [K, K, E][]> | null = null;

  while (!pq.isEmpty) {
    const uId = pq.popMinKey();
    if (uId === targetId) {
      return _reconstructAStarPath(keys, prev, targetId, gScore[targetId]);
    }

    const gU = gScore[uId];
    const fromKey = keys[uId];
    const nextHop = hops !== null ? ((hops[uId] + 1) | 0) : 0;
    const edgeIter = getGenericIncidentEdges(graph, fromKey, direction);

    if (edgeIter !== null) {
      let step = edgeIter.next();
      while (!step.done) {
        const edge = step.value;
        const nKey = isDirected
          ? isIncoming
            ? edge[0]
            : edge[1]
          : sameValueZero(edge[0], fromKey)
            ? edge[1]
            : edge[0];
        const rawData = edge[2];

        if (
          canTraverse === undefined ||
          canTraverse(nKey, fromKey, rawData, nextHop)
        ) {
          const w = resolveWeight(rawData, fromKey, nKey, getWeight);
          const nId = getOrAssignGenericId(nKey, keyToId, keys);
          if (nId >= gScore.length) {
            const grown = _growAStarArrays(gScore, prev, hops, nId + 1);
            gScore = grown.gScore;
            prev = grown.prev;
            hops = grown.hops;
            pq.ensureVertexCapacity(nId + 1);
          }
          const tentativeG = gU + w;
          if (tentativeG < gScore[nId]) {
            gScore[nId] = tentativeG;
            prev[nId] = uId;
            if (hops !== null) {
              hops[nId] = nextHop;
            }
            const h = validateNonNegativeFinite(
              heuristic(nKey, target),
              'Heuristic value'
            );
            pq.pushOrPromote(nId, tentativeG + h);
          }
        }
        step = edgeIter.next();
      }
    } else {
      if (genericIncoming === null) {
        genericIncoming = buildGenericIncomingMap(graph);
      }
      const list = genericIncoming.get(fromKey);
      if (list !== undefined) {
        for (let i = 0; i < list.length; i++) {
          const edge = list[i];
          const nKey = edge[0];
          const rawData = edge[2];

          if (
            canTraverse === undefined ||
            canTraverse(nKey, fromKey, rawData, nextHop)
          ) {
            const w = resolveWeight(rawData, fromKey, nKey, getWeight);
            const nId = getOrAssignGenericId(nKey, keyToId, keys);
            if (nId >= gScore.length) {
              const grown = _growAStarArrays(gScore, prev, hops, nId + 1);
              gScore = grown.gScore;
              prev = grown.prev;
              hops = grown.hops;
              pq.ensureVertexCapacity(nId + 1);
            }
            const tentativeG = gU + w;
            if (tentativeG < gScore[nId]) {
              gScore[nId] = tentativeG;
              prev[nId] = uId;
              if (hops !== null) {
                hops[nId] = nextHop;
              }
              const h = validateNonNegativeFinite(
                heuristic(nKey, target),
                'Heuristic value'
              );
              pq.pushOrPromote(nId, tentativeG + h);
            }
          }
        }
      }
    }
  }

  return undefined;
}

function _growAStarArrays(
  gScore: Float64Array,
  prev: Int32Array,
  hops: Int32Array | null,
  needed: number
): { gScore: Float64Array; prev: Int32Array; hops: Int32Array | null } {
  let nextCap = gScore.length === 0 ? 16 : gScore.length << 1;
  if (nextCap < needed) {
    nextCap = needed;
  }

  const nextG = new Float64Array(nextCap);
  nextG.set(gScore);
  nextG.fill(Infinity, gScore.length);

  const nextPrev = new Int32Array(nextCap);
  nextPrev.set(prev);

  let nextHops: Int32Array | null = null;
  if (hops !== null) {
    nextHops = new Int32Array(nextCap);
    nextHops.set(hops);
  }

  return { gScore: nextG, prev: nextPrev, hops: nextHops };
}