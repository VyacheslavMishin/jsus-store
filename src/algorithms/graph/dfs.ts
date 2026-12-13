// src/algorithms/graph/dfs.ts

import { IteratorKind } from '../../core';
import type { IForwardIterator, IteratorStep } from '../../core';
import type { IReadonlyGraph } from '../../containers/graph/interfaces';
import type {
  GraphTraversalDirection,
  IGraphTraversalIterator,
  IGraphTraversalOptions
} from './interfaces';
import {
  asDirectedView,
  asUndirectedView, buildGenericIncomingMap, DG_E_FROM, DG_E_NEXT_IN,
  DG_E_NEXT_OUT,
  DG_E_STRIDE,
  DG_E_TO,
  DG_V_FIRST_IN,
  DG_V_FIRST_OUT,
  DG_V_SHIFT, getGenericIncidentEdges,
  getOrAssignGenericId,
  type IDirectedGraphInternalView,
  type IUndirectedGraphInternalView,
  NIL,
  resolveDirection,
  resolveMaxDepth,
  sameValueZero,
  UG_E_NEXT_U,
  UG_E_NEXT_V,
  UG_E_STRIDE,
  UG_E_U,
  UG_E_V,
  UG_V_FIRST_EDGE,
  UG_V_SHIFT
} from "./internals";
import {BitSet} from "../../containers/bit-set";

const EMPTY_I32 = new Int32Array(0);

const enum DfsMode {
  Directed = 0,
  Undirected = 1,
  Generic = 2
}

/**
 * Zero-allocation iterative pre-order depth-first traversal iterator
 * backed by fixed `Int32Array` frame stacks (`stackV`, `stackEdge`, `depths`)
 * and `BitSet` visited tracking, supporting `prune()` and `maxDepth`.
 * @internal
 */
class DfsTraversalIterator<K, V, E> implements IGraphTraversalIterator<K> {
  readonly kind: IteratorKind = IteratorKind.Forward;

  _index: number;
  _depth: number;

  readonly _graph: IReadonlyGraph<K, V, E>;
  readonly _directedView: IDirectedGraphInternalView<K, V, E> | null;
  readonly _undirectedView: IUndirectedGraphInternalView<K, V, E> | null;
  readonly _mode: DfsMode;
  readonly _start: K;
  readonly _maxDepth: number;
  readonly _canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined;
  readonly _direction: GraphTraversalDirection;

  _visited: BitSet;
  _stackV: Int32Array;
  _stackEdge: Int32Array;
  _depths: Int32Array;
  _sp: number;

  _genericKeys: K[];
  _genericKeyToId: Map<K, number> | null;
  _genericIters: (IForwardIterator<[K, K, E]> | null | undefined)[];
  _genericListPos: Int32Array;
  _genericIncoming: Map<K, [K, K, E][]> | null;

  _started: boolean;
  _pruned: boolean;
  _canPrune: boolean;
  _exhausted: boolean;

  readonly _step: { value: K | undefined; done: boolean };

  constructor(
    graph: IReadonlyGraph<K, V, E>,
    start: K,
    maxDepth: number,
    canTraverse:
      | ((to: K, from: K, edgeData: E, depth: number) => boolean)
      | undefined,
    direction: GraphTraversalDirection
  ) {
    this._graph = graph;
    this._start = start;
    this._maxDepth = maxDepth;
    this._canTraverse = canTraverse;
    this._direction = direction;

    const directedView = asDirectedView(graph);
    const undirectedView =
      directedView === null ? asUndirectedView(graph) : null;

    this._directedView = directedView;
    this._undirectedView = undirectedView;
    this._mode =
      directedView !== null
        ? DfsMode.Directed
        : undirectedView !== null
          ? DfsMode.Undirected
          : DfsMode.Generic;

    const vBound =
      directedView !== null
        ? directedView._vBumpEnd
        : undirectedView !== null
          ? undirectedView._vBumpEnd
          : graph.vertexCount;

    this._visited = new BitSet(vBound);
    this._stackV = vBound > 0 ? new Int32Array(vBound) : EMPTY_I32;
    this._stackEdge =
      this._mode !== DfsMode.Generic && vBound > 0
        ? new Int32Array(vBound)
        : EMPTY_I32;
    this._depths = vBound > 0 ? new Int32Array(vBound) : EMPTY_I32;
    this._sp = -1;

    this._genericKeys = [];
    this._genericKeyToId =
      this._mode === DfsMode.Generic ? new Map<K, number>() : null;
    this._genericIters = [];
    this._genericListPos =
      this._mode === DfsMode.Generic && vBound > 0
        ? new Int32Array(vBound)
        : EMPTY_I32;
    this._genericIncoming = null;

    this._index = -1;
    this._depth = -1;
    this._started = false;
    this._pruned = false;
    this._canPrune = false;
    this._exhausted = true;
    this._step = { value: undefined, done: false };

    this._initStart();
  }

  get index(): number {
    return this._index;
  }

  get depth(): number {
    return this._depth;
  }

  prune(): void {
    if (this._canPrune) {
      this._pruned = true;
    }
  }

  reset(): void {
    this._visited.clear();
    this._index = -1;
    this._depth = -1;
    this._sp = -1;
    this._started = false;
    this._pruned = false;
    this._canPrune = false;

    if (this._genericKeyToId !== null) {
      this._genericKeyToId.clear();
      this._genericKeys.length = 0;
      this._genericIters.length = 0;
      this._genericIncoming = null;
    }

    this._initStart();
  }

  next(): IteratorStep<K> {
    if (this._exhausted) {
      this._step.value = undefined;
      this._step.done = true;
      return this._step as IteratorStep<K>;
    }

    if (!this._started) {
      this._started = true;
      this._depth = 0;
      this._index = 0;
      this._pruned = false;
      this._canPrune = true;

      const startId = this._stackV[0];
      this._step.value = this._keyOf(startId);
      this._step.done = false;
      return this._step as IteratorStep<K>;
    }

    if (this._pruned) {
      this._sp = (this._sp - 1) | 0;
      this._pruned = false;
    }

    const nextId =
      this._mode === DfsMode.Directed
        ? this._advanceDirected()
        : this._mode === DfsMode.Undirected
          ? this._advanceUndirected()
          : this._advanceGeneric();

    if (nextId === NIL) {
      this._exhausted = true;
      this._index = -1;
      this._depth = -1;
      this._canPrune = false;
      this._step.value = undefined;
      this._step.done = true;
      return this._step as IteratorStep<K>;
    }

    this._depth = this._depths[nextId];
    this._index = (this._index + 1) | 0;
    this._pruned = false;
    this._canPrune = true;
    this._step.value = this._keyOf(nextId);
    this._step.done = false;
    return this._step as IteratorStep<K>;
  }

  [Symbol.iterator](): Iterator<K> {
    return this;
  }

  _keyOf(vId: number): K {
    if (this._mode === DfsMode.Directed) {
      return (this._directedView as IDirectedGraphInternalView<K, V, E>)._keys[
        vId
        ] as K;
    }
    if (this._mode === DfsMode.Undirected) {
      return (
        this._undirectedView as IUndirectedGraphInternalView<K, V, E>
      )._keys[vId] as K;
    }
    return this._genericKeys[vId];
  }

  _initStart(): void {
    if (this._mode === DfsMode.Directed) {
      const view = this._directedView as IDirectedGraphInternalView<K, V, E>;
      const vBound = view._vBumpEnd;
      this._ensureFastCapacity(vBound);

      const startId = view._getVertexId(this._start);
      if (startId === NIL) {
        this._exhausted = true;
        return;
      }

      this._visited.unsafeAdd(startId);
      this._depths[startId] = 0;
      this._sp = 0;
      this._stackV[0] = startId;
      this._stackEdge[0] =
        this._maxDepth > 0
          ? view._vTopo[
          (startId << DG_V_SHIFT) +
          (this._direction === 'out' ? DG_V_FIRST_OUT : DG_V_FIRST_IN)
            ]
          : NIL;
      this._exhausted = false;
      return;
    }

    if (this._mode === DfsMode.Undirected) {
      const view = this._undirectedView as IUndirectedGraphInternalView<K, V, E>;
      const vBound = view._vBumpEnd;
      this._ensureFastCapacity(vBound);

      const startId = view._getVertexId(this._start);
      if (startId === NIL) {
        this._exhausted = true;
        return;
      }

      this._visited.unsafeAdd(startId);
      this._depths[startId] = 0;
      this._sp = 0;
      this._stackV[0] = startId;
      this._stackEdge[0] =
        this._maxDepth > 0
          ? view._vTopo[(startId << UG_V_SHIFT) + UG_V_FIRST_EDGE]
          : NIL;
      this._exhausted = false;
      return;
    }

    const graph = this._graph;
    if (!graph.hasVertex(this._start)) {
      this._exhausted = true;
      return;
    }

    this._ensureGenericCapacity(graph.vertexCount);
    const startId = getOrAssignGenericId(
      this._start,
      this._genericKeyToId as Map<K, number>,
      this._genericKeys
    );
    this._ensureGenericCapacity(startId + 1);

    this._visited.unsafeAdd(startId);
    this._depths[startId] = 0;
    this._sp = 0;
    this._stackV[0] = startId;
    this._genericIters[0] = undefined;
    this._genericListPos[0] = 0;
    this._exhausted = false;
  }

  _advanceDirected(): number {
    const view = this._directedView as IDirectedGraphInternalView<K, V, E>;
    const vTopo = view._vTopo;
    const eTopo = view._eTopo;
    const keys = view._keys;
    const edgeData = view._edgeData;
    const visited = this._visited;
    const stackV = this._stackV;
    const stackEdge = this._stackEdge;
    const depths = this._depths;
    const maxDepth = this._maxDepth;
    const canTraverse = this._canTraverse;
    const isOut = this._direction === 'out';
    const firstOffset = isOut ? DG_V_FIRST_OUT : DG_V_FIRST_IN;

    let sp = this._sp;

    while (sp >= 0) {
      const uId = stackV[sp];
      const uDepth = depths[uId];
      if (uDepth >= maxDepth) {
        sp--;
        continue;
      }

      const nextDepth = (uDepth + 1) | 0;
      const fromKey = keys[uId] as K;
      let e = stackEdge[sp];

      if (isOut) {
        while (e !== NIL) {
          const eBase = e * DG_E_STRIDE;
          const nextEdge = eTopo[eBase + DG_E_NEXT_OUT];
          const nId = eTopo[eBase + DG_E_TO];

          if (!visited.unsafeHas(nId)) {
            if (
              canTraverse === undefined ||
              canTraverse(
                keys[nId] as K,
                fromKey,
                (edgeData === null ? undefined : edgeData[e]) as E,
                nextDepth
              )
            ) {
              stackEdge[sp] = nextEdge;
              visited.unsafeAdd(nId);
              depths[nId] = nextDepth;
              sp = (sp + 1) | 0;
              stackV[sp] = nId;
              stackEdge[sp] =
                nextDepth < maxDepth
                  ? vTopo[(nId << DG_V_SHIFT) + firstOffset]
                  : NIL;
              this._sp = sp;
              return nId;
            }
          }

          e = nextEdge;
        }
      } else {
        while (e !== NIL) {
          const eBase = e * DG_E_STRIDE;
          const nextEdge = eTopo[eBase + DG_E_NEXT_IN];
          const nId = eTopo[eBase + DG_E_FROM];

          if (!visited.unsafeHas(nId)) {
            if (
              canTraverse === undefined ||
              canTraverse(
                keys[nId] as K,
                fromKey,
                (edgeData === null ? undefined : edgeData[e]) as E,
                nextDepth
              )
            ) {
              stackEdge[sp] = nextEdge;
              visited.unsafeAdd(nId);
              depths[nId] = nextDepth;
              sp = (sp + 1) | 0;
              stackV[sp] = nId;
              stackEdge[sp] =
                nextDepth < maxDepth
                  ? vTopo[(nId << DG_V_SHIFT) + firstOffset]
                  : NIL;
              this._sp = sp;
              return nId;
            }
          }

          e = nextEdge;
        }
      }

      sp--;
    }

    this._sp = -1;
    return NIL;
  }

  _advanceUndirected(): number {
    const view = this._undirectedView as IUndirectedGraphInternalView<K, V, E>;
    const vTopo = view._vTopo;
    const eTopo = view._eTopo;
    const keys = view._keys;
    const edgeData = view._edgeData;
    const visited = this._visited;
    const stackV = this._stackV;
    const stackEdge = this._stackEdge;
    const depths = this._depths;
    const maxDepth = this._maxDepth;
    const canTraverse = this._canTraverse;

    let sp = this._sp;

    while (sp >= 0) {
      const uId = stackV[sp];
      const uDepth = depths[uId];
      if (uDepth >= maxDepth) {
        sp--;
        continue;
      }

      const nextDepth = (uDepth + 1) | 0;
      const fromKey = keys[uId] as K;
      let e = stackEdge[sp];

      while (e !== NIL) {
        const eBase = e * UG_E_STRIDE;
        const eU = eTopo[eBase + UG_E_U];
        const eV = eTopo[eBase + UG_E_V];
        const nId = eU === uId ? eV : eU;
        const nextEdge =
          eU === uId ? eTopo[eBase + UG_E_NEXT_U] : eTopo[eBase + UG_E_NEXT_V];

        if (!visited.unsafeHas(nId)) {
          if (
            canTraverse === undefined ||
            canTraverse(
              keys[nId] as K,
              fromKey,
              (edgeData === null ? undefined : edgeData[e]) as E,
              nextDepth
            )
          ) {
            stackEdge[sp] = nextEdge;
            visited.unsafeAdd(nId);
            depths[nId] = nextDepth;
            sp = (sp + 1) | 0;
            stackV[sp] = nId;
            stackEdge[sp] =
              nextDepth < maxDepth
                ? vTopo[(nId << UG_V_SHIFT) + UG_V_FIRST_EDGE]
                : NIL;
            this._sp = sp;
            return nId;
          }
        }

        e = nextEdge;
      }

      sp--;
    }

    this._sp = -1;
    return NIL;
  }

  _advanceGeneric(): number {
    const graph = this._graph;
    const genericKeys = this._genericKeys;
    const keyToId = this._genericKeyToId as Map<K, number>;
    const genericIters = this._genericIters;
    const visited = this._visited;
    const maxDepth = this._maxDepth;
    const canTraverse = this._canTraverse;
    const isDirected = graph.isDirected;
    const isIncoming = isDirected && this._direction === 'in';

    let sp = this._sp;

    while (sp >= 0) {
      const uId = this._stackV[sp];
      const uDepth = this._depths[uId];
      if (uDepth >= maxDepth) {
        genericIters[sp] = undefined;
        sp--;
        continue;
      }

      const nextDepth = (uDepth + 1) | 0;
      const fromKey = genericKeys[uId];
      let edgeIter = genericIters[sp];

      if (edgeIter === undefined) {
        edgeIter = getGenericIncidentEdges(graph, fromKey, this._direction);
        genericIters[sp] = edgeIter;
      }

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
          const nId = getOrAssignGenericId(nKey, keyToId, genericKeys);
          this._ensureGenericCapacity(Math.max(nId + 1, sp + 2));

          if (!visited.unsafeHas(nId)) {
            if (
              canTraverse === undefined ||
              canTraverse(nKey, fromKey, edge[2], nextDepth)
            ) {
              visited.unsafeAdd(nId);
              this._depths[nId] = nextDepth;
              sp = (sp + 1) | 0;
              this._stackV[sp] = nId;
              genericIters[sp] = undefined;
              this._genericListPos[sp] = 0;
              this._sp = sp;
              return nId;
            }
          }
          step = edgeIter.next();
        }
        genericIters[sp] = undefined;
        sp--;
      } else {
        if (this._genericIncoming === null) {
          this._genericIncoming = buildGenericIncomingMap(graph);
        }
        const list = this._genericIncoming.get(fromKey);
        if (list !== undefined) {
          let pos = this._genericListPos[sp];
          let descended = false;
          while (pos < list.length) {
            const edge = list[pos++];
            const nKey = edge[0];
            const nId = getOrAssignGenericId(nKey, keyToId, genericKeys);
            this._ensureGenericCapacity(Math.max(nId + 1, sp + 2));

            if (!visited.unsafeHas(nId)) {
              if (
                canTraverse === undefined ||
                canTraverse(nKey, fromKey, edge[2], nextDepth)
              ) {
                this._genericListPos[sp] = pos;
                visited.unsafeAdd(nId);
                this._depths[nId] = nextDepth;
                sp = (sp + 1) | 0;
                this._stackV[sp] = nId;
                genericIters[sp] = undefined;
                this._genericListPos[sp] = 0;
                this._sp = sp;
                descended = true;
                return nId;
              }
            }
          }
          if (!descended) {
            this._genericListPos[sp] = 0;
            genericIters[sp] = undefined;
            sp--;
          }
        } else {
          genericIters[sp] = undefined;
          sp--;
        }
      }
    }

    this._sp = -1;
    return NIL;
  }

  _ensureFastCapacity(needed: number): void {
    if (needed > this._visited.capacity) {
      this._visited.ensureCapacity(needed);
    }
    if (needed > this._stackV.length) {
      this._stackV = new Int32Array(needed);
      this._stackEdge = new Int32Array(needed);
      this._depths = new Int32Array(needed);
    }
  }

  _ensureGenericCapacity(needed: number): void {
    if (needed > this._visited.capacity) {
      this._visited.ensureCapacity(needed);
    }
    if (needed > this._depths.length) {
      let nextCap = this._depths.length === 0 ? 16 : this._depths.length << 1;
      if (nextCap < needed) {
        nextCap = needed;
      }

      const nextStackV = new Int32Array(nextCap);
      nextStackV.set(this._stackV);
      this._stackV = nextStackV;

      const nextDepths = new Int32Array(nextCap);
      nextDepths.set(this._depths);
      this._depths = nextDepths;

      const nextListPos = new Int32Array(nextCap);
      nextListPos.set(this._genericListPos);
      this._genericListPos = nextListPos;
    }
  }
}

/**
 * Creates a reusable zero-allocation iterative pre-order depth-first traversal iterator
 * starting at `start`.
 *
 * Uses explicit `Int32Array` frame stacks (`stackV`, `stackEdge`, `depths`) without recursion
 * so deep graphs cannot overflow the JS call stack. Calling `prune()` on the yielded step
 * skips descending into its unvisited neighbors.
 * Yields an empty sequence if `start` is not present in `graph`.
 *
 * @template K Type of vertex keys.
 * @template V Type of vertex payloads.
 * @template E Type of edge payloads.
 * @param graph Target graph to traverse.
 * @param start Starting vertex key.
 * @param options Optional traversal filters, depth bound, and direction.
 */
export function dfsIter<K, V = void, E = void>(
  graph: IReadonlyGraph<K, V, E>,
  start: K,
  options?: IGraphTraversalOptions<K, E>
): IGraphTraversalIterator<K> {
  const maxDepth = resolveMaxDepth(options?.maxDepth);
  const direction = resolveDirection(options?.direction);
  return new DfsTraversalIterator<K, V, E>(
    graph,
    start,
    maxDepth,
    options?.canTraverse,
    direction
  );
}