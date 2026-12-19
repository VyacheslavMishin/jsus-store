// src/algorithms/graph/topological-sort.ts

import type { IReadonlyDirectedGraph } from '../../containers/graph/directed-graph';
import { StdRingDeque } from '../../containers/ring-queue';
import {
  asDirectedView, DG_E_NEXT_OUT, DG_E_STRIDE, DG_E_TO, DG_V_FIRST_OUT,
  DG_V_IN_DEGREE,
  DG_V_OUT_DEGREE,
  DG_V_SHIFT,
  type IDirectedGraphInternalView, NIL
} from "./internals";
import {StdError} from "../../errors";

const MIN_QUEUE_CAP = 16;
const MAX_INIT_QUEUE_CAP = 4096;

/**
 * Computes a topological ordering of all vertices in a directed graph using
 * Kahn's iterative algorithm.
 *
 * Returns an array of vertex keys `[v0, v1, ...]` such that for every directed
 * edge `(u, v)`, `u` appears before `v`, or returns `undefined` if `graph` contains
 * at least one cycle (including self-loops).
 *
 * @template K Type of vertex keys.
 * @template V Type of vertex payloads.
 * @template E Type of edge payloads.
 * @param graph Target directed graph (`graph.isDirected === true`).
 * @throws {TypeError} If `graph` is null/non-object or not a directed graph (`!graph.isDirected`).
 */
export function topologicalSort<K, V = void, E = void>(
  graph: IReadonlyDirectedGraph<K, V, E>
): K[] | undefined {
  if (graph === null || typeof graph !== 'object' || !graph.isDirected) {
    throw new StdError<'ERR_INVALID_TYPE'>(
      'topologicalSort requires a directed graph (graph.isDirected === true).',
      { code: 'ERR_INVALID_TYPE' }
    );
  }

  const vCount = graph.vertexCount;
  if (vCount === 0) {
    return [];
  }

  const directedView = asDirectedView(graph);
  if (directedView !== null) {
    return _topologicalSortFast(directedView, vCount);
  }

  return _topologicalSortGeneric(graph, vCount);
}

function _topologicalSortFast<K, V, E>(
  view: IDirectedGraphInternalView<K, V, E>,
  vCount: number
): K[] | undefined {
  const vBound = view._vBumpEnd;
  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const keys = view._keys;

  const inDeg = new Int32Array(vBound);
  const initCap =
    vCount < MIN_QUEUE_CAP
      ? MIN_QUEUE_CAP
      : vCount > MAX_INIT_QUEUE_CAP
        ? MAX_INIT_QUEUE_CAP
        : vCount;
  const queue = new StdRingDeque<number>({ initialCapacity: initCap });

  for (let vId = 0; vId < vBound; vId++) {
    const vBase = vId << DG_V_SHIFT;
    if (vTopo[vBase + DG_V_OUT_DEGREE] >= 0) {
      const deg = vTopo[vBase + DG_V_IN_DEGREE];
      inDeg[vId] = deg;
      if (deg === 0) {
        queue.tryPushBack(vId);
      }
    }
  }

  const result = new Array<K>(vCount);
  let written = 0;

  while (queue.length > 0) {
    const uId = queue.popFront() as number;
    result[written++] = keys[uId] as K;

    let e = vTopo[(uId << DG_V_SHIFT) + DG_V_FIRST_OUT];
    while (e !== NIL) {
      const eBase = e * DG_E_STRIDE;
      const toId = eTopo[eBase + DG_E_TO];
      const nextDeg = (inDeg[toId] - 1) | 0;
      inDeg[toId] = nextDeg;
      if (nextDeg === 0) {
        queue.tryPushBack(toId);
      }
      e = eTopo[eBase + DG_E_NEXT_OUT];
    }
  }

  return written === vCount ? result : undefined;
}

function _topologicalSortGeneric<K, V, E>(
  graph: IReadonlyDirectedGraph<K, V, E>,
  vCount: number
): K[] | undefined {
  const keys = new Array<K>(vCount);
  const keyToId = new Map<K, number>();

  const vIter = graph.vertices();
  let vStep = vIter.next();
  let idx = 0;
  while (!vStep.done) {
    const key = vStep.value;
    keys[idx] = key;
    keyToId.set(key, idx);
    idx++;
    vStep = vIter.next();
  }

  const inDeg = new Int32Array(vCount);
  if (typeof graph.inDegree === 'function') {
    for (let i = 0; i < vCount; i++) {
      inDeg[i] = graph.inDegree(keys[i]);
    }
  } else {
    const eIter = graph.edges();
    let eStep = eIter.next();
    while (!eStep.done) {
      const toId = keyToId.get(eStep.value[1]) as number;
      inDeg[toId] = (inDeg[toId] + 1) | 0;
      eStep = eIter.next();
    }
  }

  const initCap =
    vCount < MIN_QUEUE_CAP
      ? MIN_QUEUE_CAP
      : vCount > MAX_INIT_QUEUE_CAP
        ? MAX_INIT_QUEUE_CAP
        : vCount;
  const queue = new StdRingDeque<number>({ initialCapacity: initCap });

  for (let i = 0; i < vCount; i++) {
    if (inDeg[i] === 0) {
      queue.tryPushBack(i);
    }
  }

  const result = new Array<K>(vCount);
  let written = 0;

  while (queue.length > 0) {
    const uId = queue.popFront() as number;
    const uKey = keys[uId];
    result[written++] = uKey;

    const nIter = graph.neighbors(uKey);
    let nStep = nIter.next();
    while (!nStep.done) {
      const toId = keyToId.get(nStep.value) as number;
      const nextDeg = (inDeg[toId] - 1) | 0;
      inDeg[toId] = nextDeg;
      if (nextDeg === 0) {
        queue.tryPushBack(toId);
      }
      nStep = nIter.next();
    }
  }

  return written === vCount ? result : undefined;
}