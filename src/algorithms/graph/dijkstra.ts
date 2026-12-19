// src/algorithms/graph/dijkstra.ts

import type { IReadonlyGraph } from '../../containers/graph/interfaces';
import type {
  GraphTraversalDirection,
  IDijkstraTree,
  IWeightedPathOptions,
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
 * Computes a weighted shortest path from `source` to `target` using Dijkstra's algorithm
 * backed by a dense 4-ary `DenseMinHeap`, `Float64Array` distances, and `Int32Array` predecessors.
 *
 * Exits early as soon as `target` is settled from the priority queue.
 * Returns `undefined` if either endpoint is absent or `target` is unreachable.
 *
 * @template K Type of vertex keys.
 * @template V Type of vertex payloads.
 * @template E Type of edge payloads.
 * @param graph Target graph to search.
 * @param source Starting vertex key.
 * @param target Destination vertex key.
 * @param options Optional weight extractor, edge filter, and traversal direction.
 * @throws {TypeError} If `graph` is invalid or any traversed edge weight is not a number.
 * @throws {RangeError} If `direction` is invalid or any traversed edge weight is negative or non-finite.
 */
export function dijkstra<K, V = void, E = void>(
  graph: IReadonlyGraph<K, V, E>,
  source: K,
  target: K,
  options?: IWeightedPathOptions<K, E>
): IWeightedPathResult<K> | undefined {
  if (graph === null || typeof graph !== 'object') {
    throw new StdError<'ERR_INVALID_TYPE'>('dijkstra requires a valid graph instance.', {
      code: 'ERR_INVALID_TYPE',
    });
  }

  const direction = resolveDirection(options?.direction);
  const getWeight = options?.getWeight;
  const canTraverse = options?.canTraverse;

  const directedView = asDirectedView(graph);
  if (directedView !== null) {
    return _dijkstraDirected(
      directedView,
      source,
      target,
      getWeight,
      canTraverse,
      direction
    );
  }

  const undirectedView = asUndirectedView(graph);
  if (undirectedView !== null) {
    return _dijkstraUndirected(
      undirectedView,
      source,
      target,
      getWeight,
      canTraverse
    );
  }

  return _dijkstraGeneric(
    graph,
    source,
    target,
    getWeight,
    canTraverse,
    direction
  );
}

/**
 * Computes the single-source shortest-path tree from `source` to all reachable vertices
 * using Dijkstra's algorithm.
 *
 * Returns `undefined` if `source` is not present in `graph`.
 *
 * @template K Type of vertex keys.
 * @template V Type of vertex payloads.
 * @template E Type of edge payloads.
 * @param graph Target graph to search.
 * @param source Root vertex key.
 * @param options Optional weight extractor, edge filter, and traversal direction.
 * @throws {TypeError} If `graph` is invalid or any traversed edge weight is not a number.
 * @throws {RangeError} If `direction` is invalid or any traversed edge weight is negative or non-finite.
 */
export function dijkstraAll<K, V = void, E = void>(
  graph: IReadonlyGraph<K, V, E>,
  source: K,
  options?: IWeightedPathOptions<K, E>
): IDijkstraTree<K> | undefined {
  if (graph === null || typeof graph !== 'object') {
    throw new StdError<'ERR_INVALID_TYPE'>('dijkstraAll requires a valid graph instance.', {
      code: 'ERR_INVALID_TYPE',
    });
  }

  const direction = resolveDirection(options?.direction);
  const getWeight = options?.getWeight;
  const canTraverse = options?.canTraverse;

  const directedView = asDirectedView(graph);
  if (directedView !== null) {
    return _dijkstraAllDirected(
      directedView,
      source,
      getWeight,
      canTraverse,
      direction
    );
  }

  const undirectedView = asUndirectedView(graph);
  if (undirectedView !== null) {
    return _dijkstraAllUndirected(
      undirectedView,
      source,
      getWeight,
      canTraverse
    );
  }

  return _dijkstraAllGeneric(
    graph,
    source,
    getWeight,
    canTraverse,
    direction
  );
}

function _reconstructWeightedPath<K>(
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

function _buildDijkstraTree<K>(
  keys: (K | undefined)[],
  sourceId: number,
  dist: Float64Array,
  prev: Int32Array,
  settled: number[]
): IDijkstraTree<K> {
  const sourceKey = keys[sourceId] as K;
  const distances = new Map<K, number>();
  const parents = new Map<K, K | undefined>();

  for (let i = 0; i < settled.length; i++) {
    const vId = settled[i];
    const vKey = keys[vId] as K;
    const pId = prev[vId];
    distances.set(vKey, dist[vId]);
    parents.set(vKey, pId === NIL ? undefined : (keys[pId] as K));
  }

  return {
    distances,
    parents,
    pathTo(target: K): K[] | undefined {
      if (!distances.has(target)) {
        return undefined;
      }

      let len = 0;
      let curr = target;
      for (;;) {
        len = (len + 1) | 0;
        if (sameValueZero(curr, sourceKey)) {
          break;
        }
        curr = parents.get(curr) as K;
      }

      const path = new Array<K>(len);
      curr = target;
      for (let i = len - 1; i >= 0; i--) {
        path[i] = i === 0 ? sourceKey : curr;
        if (i > 0) {
          curr = parents.get(curr) as K;
        }
      }

      return path;
    }
  };
}

function _dijkstraDirected<K, V, E>(
  view: IDirectedGraphInternalView<K, V, E>,
  source: K,
  target: K,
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
  if (sourceId === targetId) {
    return { path: [keys[sourceId] as K], distance: 0 };
  }

  const vBound = view._vBumpEnd;
  const dist = new Float64Array(vBound);
  dist.fill(Infinity);
  const prev = new Int32Array(vBound);
  const hops = canTraverse !== undefined ? new Int32Array(vBound) : null;
  const pq = new DenseMinHeap(vBound);

  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const edgeData = view._edgeData;
  const isOut = direction === 'out';
  const needKeys = canTraverse !== undefined || getWeight !== undefined;

  dist[sourceId] = 0;
  prev[sourceId] = NIL;
  pq.pushOrPromote(sourceId, 0);

  while (!pq.isEmpty) {
    const uId = pq.popMinKey();
    if (uId === targetId) {
      return _reconstructWeightedPath(keys, prev, targetId, dist[targetId]);
    }

    const dU = dist[uId];
    const fromKey = needKeys ? (keys[uId] as K) : (undefined as unknown as K);
    const nextHop = hops !== null ? ((hops[uId] + 1) | 0) : 0;

    if (isOut) {
      let e = vTopo[(uId << DG_V_SHIFT) + DG_V_FIRST_OUT];
      while (e !== NIL) {
        const eBase = e * DG_E_STRIDE;
        const nId = eTopo[eBase + DG_E_TO];

        if (!needKeys) {
          const w =
            edgeData === null
              ? 1
              : edgeData[e] === undefined
                ? 1
                : validateNonNegativeFinite(edgeData[e], 'Edge weight');
          const nd = dU + w;
          if (nd < dist[nId]) {
            dist[nId] = nd;
            prev[nId] = uId;
            pq.pushOrPromote(nId, nd);
          }
        } else {
          const nKey = keys[nId] as K;
          const rawData = (edgeData === null ? undefined : edgeData[e]) as E;
          if (
            canTraverse === undefined ||
            canTraverse(nKey, fromKey, rawData, nextHop)
          ) {
            const w = resolveWeight(rawData, fromKey, nKey, getWeight);
            const nd = dU + w;
            if (nd < dist[nId]) {
              dist[nId] = nd;
              prev[nId] = uId;
              if (hops !== null) {
                hops[nId] = nextHop;
              }
              pq.pushOrPromote(nId, nd);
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

        if (!needKeys) {
          const w =
            edgeData === null
              ? 1
              : edgeData[e] === undefined
                ? 1
                : validateNonNegativeFinite(edgeData[e], 'Edge weight');
          const nd = dU + w;
          if (nd < dist[nId]) {
            dist[nId] = nd;
            prev[nId] = uId;
            pq.pushOrPromote(nId, nd);
          }
        } else {
          const nKey = keys[nId] as K;
          const rawData = (edgeData === null ? undefined : edgeData[e]) as E;
          if (
            canTraverse === undefined ||
            canTraverse(nKey, fromKey, rawData, nextHop)
          ) {
            const w = resolveWeight(rawData, fromKey, nKey, getWeight);
            const nd = dU + w;
            if (nd < dist[nId]) {
              dist[nId] = nd;
              prev[nId] = uId;
              if (hops !== null) {
                hops[nId] = nextHop;
              }
              pq.pushOrPromote(nId, nd);
            }
          }
        }

        e = eTopo[eBase + DG_E_NEXT_IN];
      }
    }
  }

  return undefined;
}

function _dijkstraUndirected<K, V, E>(
  view: IUndirectedGraphInternalView<K, V, E>,
  source: K,
  target: K,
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
  if (sourceId === targetId) {
    return { path: [keys[sourceId] as K], distance: 0 };
  }

  const vBound = view._vBumpEnd;
  const dist = new Float64Array(vBound);
  dist.fill(Infinity);
  const prev = new Int32Array(vBound);
  const hops = canTraverse !== undefined ? new Int32Array(vBound) : null;
  const pq = new DenseMinHeap(vBound);

  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const edgeData = view._edgeData;
  const needKeys = canTraverse !== undefined || getWeight !== undefined;

  dist[sourceId] = 0;
  prev[sourceId] = NIL;
  pq.pushOrPromote(sourceId, 0);

  while (!pq.isEmpty) {
    const uId = pq.popMinKey();
    if (uId === targetId) {
      return _reconstructWeightedPath(keys, prev, targetId, dist[targetId]);
    }

    const dU = dist[uId];
    const fromKey = needKeys ? (keys[uId] as K) : (undefined as unknown as K);
    const nextHop = hops !== null ? ((hops[uId] + 1) | 0) : 0;
    let e = vTopo[(uId << UG_V_SHIFT) + UG_V_FIRST_EDGE];

    while (e !== NIL) {
      const eBase = e * UG_E_STRIDE;
      const eU = eTopo[eBase + UG_E_U];
      const eV = eTopo[eBase + UG_E_V];
      const nId = eU === uId ? eV : eU;
      const nextEdge =
        eU === uId ? eTopo[eBase + UG_E_NEXT_U] : eTopo[eBase + UG_E_NEXT_V];

      if (!needKeys) {
        const w =
          edgeData === null
            ? 1
            : edgeData[e] === undefined
              ? 1
              : validateNonNegativeFinite(edgeData[e], 'Edge weight');
        const nd = dU + w;
        if (nd < dist[nId]) {
          dist[nId] = nd;
          prev[nId] = uId;
          pq.pushOrPromote(nId, nd);
        }
      } else {
        const nKey = keys[nId] as K;
        const rawData = (edgeData === null ? undefined : edgeData[e]) as E;
        if (
          canTraverse === undefined ||
          canTraverse(nKey, fromKey, rawData, nextHop)
        ) {
          const w = resolveWeight(rawData, fromKey, nKey, getWeight);
          const nd = dU + w;
          if (nd < dist[nId]) {
            dist[nId] = nd;
            prev[nId] = uId;
            if (hops !== null) {
              hops[nId] = nextHop;
            }
            pq.pushOrPromote(nId, nd);
          }
        }
      }

      e = nextEdge;
    }
  }

  return undefined;
}

function _dijkstraGeneric<K, V, E>(
  graph: IReadonlyGraph<K, V, E>,
  source: K,
  target: K,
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
  let dist = new Float64Array(vBound);
  dist.fill(Infinity);
  let prev = new Int32Array(vBound);
  let hops = canTraverse !== undefined ? new Int32Array(vBound) : null;
  const pq = new DenseMinHeap(vBound);

  const keys: K[] = [];
  const keyToId = new Map<K, number>();
  const sourceId = getOrAssignGenericId(source, keyToId, keys);
  const targetId = getOrAssignGenericId(target, keyToId, keys);

  dist[sourceId] = 0;
  prev[sourceId] = NIL;
  pq.pushOrPromote(sourceId, 0);

  const isDirected = graph.isDirected;
  const isIncoming = isDirected && direction === 'in';
  let genericIncoming: Map<K, [K, K, E][]> | null = null;

  while (!pq.isEmpty) {
    const uId = pq.popMinKey();
    if (uId === targetId) {
      return _reconstructWeightedPath(keys, prev, targetId, dist[targetId]);
    }

    const dU = dist[uId];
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
          if (nId >= dist.length) {
            const grown = _growGenericArrays(dist, prev, hops, nId + 1);
            dist = grown.dist;
            prev = grown.prev;
            hops = grown.hops;
            pq.ensureVertexCapacity(nId + 1);
          }
          const nd = dU + w;
          if (nd < dist[nId]) {
            dist[nId] = nd;
            prev[nId] = uId;
            if (hops !== null) {
              hops[nId] = nextHop;
            }
            pq.pushOrPromote(nId, nd);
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
            if (nId >= dist.length) {
              const grown = _growGenericArrays(dist, prev, hops, nId + 1);
              dist = grown.dist;
              prev = grown.prev;
              hops = grown.hops;
              pq.ensureVertexCapacity(nId + 1);
            }
            const nd = dU + w;
            if (nd < dist[nId]) {
              dist[nId] = nd;
              prev[nId] = uId;
              if (hops !== null) {
                hops[nId] = nextHop;
              }
              pq.pushOrPromote(nId, nd);
            }
          }
        }
      }
    }
  }

  return undefined;
}

function _dijkstraAllDirected<K, V, E>(
  view: IDirectedGraphInternalView<K, V, E>,
  source: K,
  getWeight: ((edgeData: E, from: K, to: K) => number) | undefined,
  canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined,
  direction: GraphTraversalDirection
): IDijkstraTree<K> | undefined {
  const sourceId = view._getVertexId(source);
  if (sourceId === NIL) {
    return undefined;
  }

  const vBound = view._vBumpEnd;
  const dist = new Float64Array(vBound);
  dist.fill(Infinity);
  const prev = new Int32Array(vBound);
  const hops = canTraverse !== undefined ? new Int32Array(vBound) : null;
  const pq = new DenseMinHeap(vBound);

  const keys = view._keys;
  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const edgeData = view._edgeData;
  const isOut = direction === 'out';
  const needKeys = canTraverse !== undefined || getWeight !== undefined;

  dist[sourceId] = 0;
  prev[sourceId] = NIL;
  pq.pushOrPromote(sourceId, 0);

  const settled: number[] = [];

  while (!pq.isEmpty) {
    const uId = pq.popMinKey();
    settled.push(uId);

    const dU = dist[uId];
    const fromKey = needKeys ? (keys[uId] as K) : (undefined as unknown as K);
    const nextHop = hops !== null ? ((hops[uId] + 1) | 0) : 0;

    if (isOut) {
      let e = vTopo[(uId << DG_V_SHIFT) + DG_V_FIRST_OUT];
      while (e !== NIL) {
        const eBase = e * DG_E_STRIDE;
        const nId = eTopo[eBase + DG_E_TO];

        if (!needKeys) {
          const w =
            edgeData === null
              ? 1
              : edgeData[e] === undefined
                ? 1
                : validateNonNegativeFinite(edgeData[e], 'Edge weight');
          const nd = dU + w;
          if (nd < dist[nId]) {
            dist[nId] = nd;
            prev[nId] = uId;
            pq.pushOrPromote(nId, nd);
          }
        } else {
          const nKey = keys[nId] as K;
          const rawData = (edgeData === null ? undefined : edgeData[e]) as E;
          if (
            canTraverse === undefined ||
            canTraverse(nKey, fromKey, rawData, nextHop)
          ) {
            const w = resolveWeight(rawData, fromKey, nKey, getWeight);
            const nd = dU + w;
            if (nd < dist[nId]) {
              dist[nId] = nd;
              prev[nId] = uId;
              if (hops !== null) {
                hops[nId] = nextHop;
              }
              pq.pushOrPromote(nId, nd);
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

        if (!needKeys) {
          const w =
            edgeData === null
              ? 1
              : edgeData[e] === undefined
                ? 1
                : validateNonNegativeFinite(edgeData[e], 'Edge weight');
          const nd = dU + w;
          if (nd < dist[nId]) {
            dist[nId] = nd;
            prev[nId] = uId;
            pq.pushOrPromote(nId, nd);
          }
        } else {
          const nKey = keys[nId] as K;
          const rawData = (edgeData === null ? undefined : edgeData[e]) as E;
          if (
            canTraverse === undefined ||
            canTraverse(nKey, fromKey, rawData, nextHop)
          ) {
            const w = resolveWeight(rawData, fromKey, nKey, getWeight);
            const nd = dU + w;
            if (nd < dist[nId]) {
              dist[nId] = nd;
              prev[nId] = uId;
              if (hops !== null) {
                hops[nId] = nextHop;
              }
              pq.pushOrPromote(nId, nd);
            }
          }
        }

        e = eTopo[eBase + DG_E_NEXT_IN];
      }
    }
  }

  return _buildDijkstraTree(keys, sourceId, dist, prev, settled);
}

function _dijkstraAllUndirected<K, V, E>(
  view: IUndirectedGraphInternalView<K, V, E>,
  source: K,
  getWeight: ((edgeData: E, from: K, to: K) => number) | undefined,
  canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined
): IDijkstraTree<K> | undefined {
  const sourceId = view._getVertexId(source);
  if (sourceId === NIL) {
    return undefined;
  }

  const vBound = view._vBumpEnd;
  const dist = new Float64Array(vBound);
  dist.fill(Infinity);
  const prev = new Int32Array(vBound);
  const hops = canTraverse !== undefined ? new Int32Array(vBound) : null;
  const pq = new DenseMinHeap(vBound);

  const keys = view._keys;
  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const edgeData = view._edgeData;
  const needKeys = canTraverse !== undefined || getWeight !== undefined;

  dist[sourceId] = 0;
  prev[sourceId] = NIL;
  pq.pushOrPromote(sourceId, 0);

  const settled: number[] = [];

  while (!pq.isEmpty) {
    const uId = pq.popMinKey();
    settled.push(uId);

    const dU = dist[uId];
    const fromKey = needKeys ? (keys[uId] as K) : (undefined as unknown as K);
    const nextHop = hops !== null ? ((hops[uId] + 1) | 0) : 0;
    let e = vTopo[(uId << UG_V_SHIFT) + UG_V_FIRST_EDGE];

    while (e !== NIL) {
      const eBase = e * UG_E_STRIDE;
      const eU = eTopo[eBase + UG_E_U];
      const eV = eTopo[eBase + UG_E_V];
      const nId = eU === uId ? eV : eU;
      const nextEdge =
        eU === uId ? eTopo[eBase + UG_E_NEXT_U] : eTopo[eBase + UG_E_NEXT_V];

      if (!needKeys) {
        const w =
          edgeData === null
            ? 1
            : edgeData[e] === undefined
              ? 1
              : validateNonNegativeFinite(edgeData[e], 'Edge weight');
        const nd = dU + w;
        if (nd < dist[nId]) {
          dist[nId] = nd;
          prev[nId] = uId;
          pq.pushOrPromote(nId, nd);
        }
      } else {
        const nKey = keys[nId] as K;
        const rawData = (edgeData === null ? undefined : edgeData[e]) as E;
        if (
          canTraverse === undefined ||
          canTraverse(nKey, fromKey, rawData, nextHop)
        ) {
          const w = resolveWeight(rawData, fromKey, nKey, getWeight);
          const nd = dU + w;
          if (nd < dist[nId]) {
            dist[nId] = nd;
            prev[nId] = uId;
            if (hops !== null) {
              hops[nId] = nextHop;
            }
            pq.pushOrPromote(nId, nd);
          }
        }
      }

      e = nextEdge;
    }
  }

  return _buildDijkstraTree(keys, sourceId, dist, prev, settled);
}

function _dijkstraAllGeneric<K, V, E>(
  graph: IReadonlyGraph<K, V, E>,
  source: K,
  getWeight: ((edgeData: E, from: K, to: K) => number) | undefined,
  canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined,
  direction: GraphTraversalDirection
): IDijkstraTree<K> | undefined {
  if (!graph.hasVertex(source)) {
    return undefined;
  }

  const vBound = graph.vertexCount;
  let dist = new Float64Array(vBound);
  dist.fill(Infinity);
  let prev = new Int32Array(vBound);
  let hops = canTraverse !== undefined ? new Int32Array(vBound) : null;
  const pq = new DenseMinHeap(vBound);

  const keys: K[] = [];
  const keyToId = new Map<K, number>();
  const sourceId = getOrAssignGenericId(source, keyToId, keys);

  dist[sourceId] = 0;
  prev[sourceId] = NIL;
  pq.pushOrPromote(sourceId, 0);

  const settled: number[] = [];
  const isDirected = graph.isDirected;
  const isIncoming = isDirected && direction === 'in';
  let genericIncoming: Map<K, [K, K, E][]> | null = null;

  while (!pq.isEmpty) {
    const uId = pq.popMinKey();
    settled.push(uId);

    const dU = dist[uId];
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
          if (nId >= dist.length) {
            const grown = _growGenericArrays(dist, prev, hops, nId + 1);
            dist = grown.dist;
            prev = grown.prev;
            hops = grown.hops;
            pq.ensureVertexCapacity(nId + 1);
          }
          const nd = dU + w;
          if (nd < dist[nId]) {
            dist[nId] = nd;
            prev[nId] = uId;
            if (hops !== null) {
              hops[nId] = nextHop;
            }
            pq.pushOrPromote(nId, nd);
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
            if (nId >= dist.length) {
              const grown = _growGenericArrays(dist, prev, hops, nId + 1);
              dist = grown.dist;
              prev = grown.prev;
              hops = grown.hops;
              pq.ensureVertexCapacity(nId + 1);
            }
            const nd = dU + w;
            if (nd < dist[nId]) {
              dist[nId] = nd;
              prev[nId] = uId;
              if (hops !== null) {
                hops[nId] = nextHop;
              }
              pq.pushOrPromote(nId, nd);
            }
          }
        }
      }
    }
  }

  return _buildDijkstraTree(keys, sourceId, dist, prev, settled);
}

function _growGenericArrays(
  dist: Float64Array,
  prev: Int32Array,
  hops: Int32Array | null,
  needed: number
): { dist: Float64Array; prev: Int32Array; hops: Int32Array | null } {
  let nextCap = dist.length === 0 ? 16 : dist.length << 1;
  if (nextCap < needed) {
    nextCap = needed;
  }

  const nextDist = new Float64Array(nextCap);
  nextDist.set(dist);
  nextDist.fill(Infinity, dist.length);

  const nextPrev = new Int32Array(nextCap);
  nextPrev.set(prev);

  let nextHops: Int32Array | null = null;
  if (hops !== null) {
    nextHops = new Int32Array(nextCap);
    nextHops.set(hops);
  }

  return { dist: nextDist, prev: nextPrev, hops: nextHops };
}