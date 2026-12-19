// src/algorithms/graph/cycles.test.ts

import type { IForwardIterator } from '../../core';
import type { IReadonlyGraph } from '../../containers/graph/interfaces';
import { DisjointSet } from '../../containers/disjoint-set';
import {
  asDirectedView,
  asUndirectedView,
  DG_E_NEXT_OUT,
  DG_E_STRIDE, DG_E_TO,
  DG_V_FIRST_OUT,
  DG_V_OUT_DEGREE,
  DG_V_SHIFT,
  type IDirectedGraphInternalView,
  type IUndirectedGraphInternalView,
  NIL,
  sameValueZero, UG_E_NEXT_U, UG_E_NEXT_V,
  UG_E_STRIDE,
  UG_E_U,
  UG_E_V, UG_V_DEGREE, UG_V_FIRST_EDGE, UG_V_SHIFT
} from "./internals";
import {StdError} from "../../errors";

/**
 * Checks whether `graph` contains at least one cycle (including self-loops).
 *
 * - For undirected graphs, runs in `O(V + E * alpha(V))` using `DisjointSet`
 *   (with an `O(1)` pigeonhole shortcut when `edgeCount >= vertexCount > 0`).
 * - For directed graphs, runs an iterative 3-color DFS with early exit in `O(V + E)`.
 *
 * @template K Type of vertex keys.
 * @template V Type of vertex payloads.
 * @template E Type of edge payloads.
 * @param graph Target directed or undirected graph.
 * @throws {TypeError} If `graph` is null or not an object.
 */
export function hasCycle<K, V = void, E = void>(
  graph: IReadonlyGraph<K, V, E>
): boolean {
  if (graph === null || typeof graph !== 'object') {
    throw new StdError<'ERR_INVALID_TYPE'>('hasCycle requires a valid graph instance.', {
      code: 'ERR_INVALID_TYPE',
    });
  }

  const vCount = graph.vertexCount;
  const eCount = graph.edgeCount;
  if (vCount === 0 || eCount === 0) {
    return false;
  }

  if (!graph.isDirected) {
    if (eCount >= vCount) {
      return true;
    }

    const undirectedView = asUndirectedView(graph);
    if (undirectedView !== null) {
      return _hasCycleUndirectedFast(undirectedView);
    }
    return _hasCycleUndirectedGeneric(graph, vCount);
  }

  const directedView = asDirectedView(graph);
  if (directedView !== null) {
    return _hasCycleDirectedFast(directedView);
  }
  return _hasCycleDirectedGeneric(graph, vCount);
}

/**
 * Finds and returns a cycle in `graph` as a closed vertex sequence `[v0, v1, ..., v0]`,
 * or returns `undefined` if `graph` is acyclic.
 *
 * Supports self-loops (`[v, v]`), 2-cycles in directed graphs (`[u, v, u]`),
 * and arbitrary directed or undirected cycles using iterative 3-color DFS without recursion.
 *
 * @template K Type of vertex keys.
 * @template V Type of vertex payloads.
 * @template E Type of edge payloads.
 * @param graph Target directed or undirected graph.
 * @throws {TypeError} If `graph` is null or not an object.
 */
export function findCycle<K, V = void, E = void>(
  graph: IReadonlyGraph<K, V, E>
): K[] | undefined {
  if (graph === null || typeof graph !== 'object') {
    throw new StdError<'ERR_INVALID_TYPE'>('findCycle requires a valid graph instance.', {
      code: 'ERR_INVALID_TYPE',
    });
  }

  const vCount = graph.vertexCount;
  const eCount = graph.edgeCount;
  if (vCount === 0 || eCount === 0) {
    return undefined;
  }

  if (graph.isDirected) {
    const directedView = asDirectedView(graph);
    if (directedView !== null) {
      return _findCycleDirectedFast(directedView);
    }
    return _findCycleDirectedGeneric(graph, vCount);
  }

  const undirectedView = asUndirectedView(graph);
  if (undirectedView !== null) {
    return _findCycleUndirectedFast(undirectedView);
  }
  return _findCycleUndirectedGeneric(graph, vCount);
}

function _hasCycleUndirectedFast<K, V, E>(
  view: IUndirectedGraphInternalView<K, V, E>
): boolean {
  const vBound = view._vBumpEnd;
  const eBound = view._eBumpEnd;
  const eTopo = view._eTopo;
  const dsu = new DisjointSet(vBound);

  for (let eId = 0; eId < eBound; eId++) {
    const eBase = eId * UG_E_STRIDE;
    const u = eTopo[eBase + UG_E_U];
    if (u !== NIL) {
      const v = eTopo[eBase + UG_E_V];
      if (!dsu.unsafeUnion(u, v)) {
        return true;
      }
    }
  }

  return false;
}

function _hasCycleUndirectedGeneric<K, V, E>(
  graph: IReadonlyGraph<K, V, E>,
  vCount: number
): boolean {
  const dsu = new DisjointSet(vCount);
  const keyToId = new Map<K, number>();
  let nextId = 0;

  const edgeIter = graph.edges();
  let step = edgeIter.next();
  while (!step.done) {
    const edge = step.value;
    const uKey = edge[0];
    const vKey = edge[1];

    let uId = keyToId.get(uKey);
    if (uId === undefined) {
      uId = nextId++;
      keyToId.set(uKey, uId);
      if (uId >= dsu.size) {
        dsu.makeSet();
      }
    }

    let vId: number;
    if (sameValueZero(uKey, vKey)) {
      vId = uId;
    } else {
      const existingV = keyToId.get(vKey);
      if (existingV === undefined) {
        vId = nextId++;
        keyToId.set(vKey, vId);
        if (vId >= dsu.size) {
          dsu.makeSet();
        }
      } else {
        vId = existingV;
      }
    }

    if (!dsu.unsafeUnion(uId, vId)) {
      return true;
    }

    step = edgeIter.next();
  }

  return false;
}

function _hasCycleDirectedFast<K, V, E>(
  view: IDirectedGraphInternalView<K, V, E>
): boolean {
  const vBound = view._vBumpEnd;
  const vTopo = view._vTopo;
  const eTopo = view._eTopo;

  const color = new Uint8Array(vBound);
  const stackV = new Int32Array(vBound);
  const stackEdge = new Int32Array(vBound);

  for (let start = 0; start < vBound; start++) {
    if (color[start] !== 0) {
      continue;
    }
    const startBase = start << DG_V_SHIFT;
    const outDeg = vTopo[startBase + DG_V_OUT_DEGREE];
    if (outDeg < 0) {
      continue;
    }
    if (outDeg === 0) {
      color[start] = 2;
      continue;
    }

    color[start] = 1;
    let sp = 0;
    stackV[0] = start;
    stackEdge[0] = vTopo[startBase + DG_V_FIRST_OUT];

    while (sp >= 0) {
      const u = stackV[sp];
      let e = stackEdge[sp];
      let descended = false;

      while (e !== NIL) {
        const eBase = e * DG_E_STRIDE;
        const nextEdge = eTopo[eBase + DG_E_NEXT_OUT];
        const v = eTopo[eBase + DG_E_TO];
        const c = color[v];

        if (c === 1) {
          return true;
        }
        if (c === 0) {
          stackEdge[sp] = nextEdge;
          color[v] = 1;
          sp = (sp + 1) | 0;
          stackV[sp] = v;
          stackEdge[sp] = vTopo[(v << DG_V_SHIFT) + DG_V_FIRST_OUT];
          descended = true;
          break;
        }

        e = nextEdge;
      }

      if (!descended) {
        color[u] = 2;
        sp--;
      }
    }
  }

  return false;
}

function _hasCycleDirectedGeneric<K, V, E>(
  graph: IReadonlyGraph<K, V, E>,
  vCount: number
): boolean {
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

  const color = new Uint8Array(idx);
  const stackV = new Int32Array(idx);
  const stackIter = new Array<IForwardIterator<K> | undefined>(idx);

  for (let start = 0; start < idx; start++) {
    if (color[start] !== 0) {
      continue;
    }

    color[start] = 1;
    let sp = 0;
    stackV[0] = start;
    stackIter[0] = graph.neighbors(keys[start]);

    while (sp >= 0) {
      const u = stackV[sp];
      const nIter = stackIter[sp] as IForwardIterator<K>;
      let descended = false;
      let nStep = nIter.next();

      while (!nStep.done) {
        const v = keyToId.get(nStep.value) as number;
        const c = color[v];

        if (c === 1) {
          return true;
        }
        if (c === 0) {
          color[v] = 1;
          sp = (sp + 1) | 0;
          stackV[sp] = v;
          stackIter[sp] = graph.neighbors(keys[v]);
          descended = true;
          break;
        }

        nStep = nIter.next();
      }

      if (!descended) {
        color[u] = 2;
        stackIter[sp] = undefined;
        sp--;
      }
    }
  }

  return false;
}

function _extractCycle<K>(
  keys: (K | undefined)[],
  stackV: Int32Array,
  startIdx: number,
  endIdx: number,
  closingId: number
): K[] {
  const len = endIdx - startIdx + 2;
  const cycle = new Array<K>(len);
  for (let i = startIdx; i <= endIdx; i++) {
    cycle[i - startIdx] = keys[stackV[i]] as K;
  }
  cycle[len - 1] = keys[closingId] as K;
  return cycle;
}

function _findCycleDirectedFast<K, V, E>(
  view: IDirectedGraphInternalView<K, V, E>
): K[] | undefined {
  const vBound = view._vBumpEnd;
  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const keys = view._keys;

  const color = new Uint8Array(vBound);
  const stackV = new Int32Array(vBound);
  const stackEdge = new Int32Array(vBound);
  const stackPos = new Int32Array(vBound);

  for (let start = 0; start < vBound; start++) {
    if (color[start] !== 0) {
      continue;
    }
    const startBase = start << DG_V_SHIFT;
    const outDeg = vTopo[startBase + DG_V_OUT_DEGREE];
    if (outDeg < 0) {
      continue;
    }
    if (outDeg === 0) {
      color[start] = 2;
      continue;
    }

    color[start] = 1;
    let sp = 0;
    stackV[0] = start;
    stackPos[start] = 0;
    stackEdge[0] = vTopo[startBase + DG_V_FIRST_OUT];

    while (sp >= 0) {
      const u = stackV[sp];
      let e = stackEdge[sp];
      let descended = false;

      while (e !== NIL) {
        const eBase = e * DG_E_STRIDE;
        const nextEdge = eTopo[eBase + DG_E_NEXT_OUT];
        const v = eTopo[eBase + DG_E_TO];
        const c = color[v];

        if (c === 1) {
          return _extractCycle(keys, stackV, stackPos[v], sp, v);
        }
        if (c === 0) {
          stackEdge[sp] = nextEdge;
          color[v] = 1;
          sp = (sp + 1) | 0;
          stackV[sp] = v;
          stackPos[v] = sp;
          stackEdge[sp] = vTopo[(v << DG_V_SHIFT) + DG_V_FIRST_OUT];
          descended = true;
          break;
        }

        e = nextEdge;
      }

      if (!descended) {
        color[u] = 2;
        sp--;
      }
    }
  }

  return undefined;
}

function _findCycleDirectedGeneric<K, V, E>(
  graph: IReadonlyGraph<K, V, E>,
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

  const color = new Uint8Array(idx);
  const stackV = new Int32Array(idx);
  const stackPos = new Int32Array(idx);
  const stackIter = new Array<IForwardIterator<K> | undefined>(idx);

  for (let start = 0; start < idx; start++) {
    if (color[start] !== 0) {
      continue;
    }

    color[start] = 1;
    let sp = 0;
    stackV[0] = start;
    stackPos[start] = 0;
    stackIter[0] = graph.neighbors(keys[start]);

    while (sp >= 0) {
      const u = stackV[sp];
      const nIter = stackIter[sp] as IForwardIterator<K>;
      let descended = false;
      let nStep = nIter.next();

      while (!nStep.done) {
        const v = keyToId.get(nStep.value) as number;
        const c = color[v];

        if (c === 1) {
          return _extractCycle(keys, stackV, stackPos[v], sp, v);
        }
        if (c === 0) {
          color[v] = 1;
          sp = (sp + 1) | 0;
          stackV[sp] = v;
          stackPos[v] = sp;
          stackIter[sp] = graph.neighbors(keys[v]);
          descended = true;
          break;
        }

        nStep = nIter.next();
      }

      if (!descended) {
        color[u] = 2;
        stackIter[sp] = undefined;
        sp--;
      }
    }
  }

  return undefined;
}

function _findCycleUndirectedFast<K, V, E>(
  view: IUndirectedGraphInternalView<K, V, E>
): K[] | undefined {
  const vBound = view._vBumpEnd;
  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const keys = view._keys;

  const color = new Uint8Array(vBound);
  const stackV = new Int32Array(vBound);
  const stackEdge = new Int32Array(vBound);
  const stackParentEdge = new Int32Array(vBound);
  const stackPos = new Int32Array(vBound);

  for (let start = 0; start < vBound; start++) {
    if (color[start] !== 0) {
      continue;
    }
    const startBase = start << UG_V_SHIFT;
    const deg = vTopo[startBase + UG_V_DEGREE];
    if (deg < 0) {
      continue;
    }
    if (deg === 0) {
      color[start] = 2;
      continue;
    }

    color[start] = 1;
    let sp = 0;
    stackV[0] = start;
    stackPos[start] = 0;
    stackParentEdge[0] = NIL;
    stackEdge[0] = vTopo[startBase + UG_V_FIRST_EDGE];

    while (sp >= 0) {
      const u = stackV[sp];
      const pEdge = stackParentEdge[sp];
      let e = stackEdge[sp];
      let descended = false;

      while (e !== NIL) {
        const eBase = e * UG_E_STRIDE;
        const eU = eTopo[eBase + UG_E_U];
        const eV = eTopo[eBase + UG_E_V];
        const v = eU === u ? eV : eU;
        const nextEdge =
          eU === u ? eTopo[eBase + UG_E_NEXT_U] : eTopo[eBase + UG_E_NEXT_V];

        if (e !== pEdge) {
          const c = color[v];
          if (c === 1) {
            return _extractCycle(keys, stackV, stackPos[v], sp, v);
          }
          if (c === 0) {
            stackEdge[sp] = nextEdge;
            color[v] = 1;
            sp = (sp + 1) | 0;
            stackV[sp] = v;
            stackPos[v] = sp;
            stackParentEdge[sp] = e;
            stackEdge[sp] = vTopo[(v << UG_V_SHIFT) + UG_V_FIRST_EDGE];
            descended = true;
            break;
          }
        }

        e = nextEdge;
      }

      if (!descended) {
        color[u] = 2;
        sp--;
      }
    }
  }

  return undefined;
}

function _findCycleUndirectedGeneric<K, V, E>(
  graph: IReadonlyGraph<K, V, E>,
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

  const color = new Uint8Array(idx);
  const stackV = new Int32Array(idx);
  const stackParentV = new Int32Array(idx);
  const stackSkippedParent = new Uint8Array(idx);
  const stackPos = new Int32Array(idx);
  const stackIter = new Array<IForwardIterator<K> | undefined>(idx);

  for (let start = 0; start < idx; start++) {
    if (color[start] !== 0) {
      continue;
    }

    color[start] = 1;
    let sp = 0;
    stackV[0] = start;
    stackPos[start] = 0;
    stackParentV[0] = NIL;
    stackSkippedParent[0] = 0;
    stackIter[0] = graph.neighbors(keys[start]);

    while (sp >= 0) {
      const u = stackV[sp];
      const pV = stackParentV[sp];
      const nIter = stackIter[sp] as IForwardIterator<K>;
      let descended = false;
      let nStep = nIter.next();

      while (!nStep.done) {
        const v = keyToId.get(nStep.value) as number;
        if (v === pV && stackSkippedParent[sp] === 0) {
          stackSkippedParent[sp] = 1;
          nStep = nIter.next();
          continue;
        }

        const c = color[v];
        if (c === 1) {
          return _extractCycle(keys, stackV, stackPos[v], sp, v);
        }
        if (c === 0) {
          color[v] = 1;
          sp = (sp + 1) | 0;
          stackV[sp] = v;
          stackPos[v] = sp;
          stackParentV[sp] = u;
          stackSkippedParent[sp] = 0;
          stackIter[sp] = graph.neighbors(keys[v]);
          descended = true;
          break;
        }

        nStep = nIter.next();
      }

      if (!descended) {
        color[u] = 2;
        stackIter[sp] = undefined;
        sp--;
      }
    }
  }

  return undefined;
}