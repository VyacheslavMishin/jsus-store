// src/algorithms/graph/bfs.ts

import { IteratorKind } from '../../core';
import type { IteratorStep } from '../../core';
import type { IReadonlyGraph } from '../../containers/graph/interfaces';
import { StdRingDeque } from '../../containers/ring-queue';
import type {
  GraphTraversalDirection,
  IGraphTraversalIterator,
  IGraphTraversalOptions,
  IShortestPathOptions
} from './interfaces';
import {
  asDirectedView,
  asUndirectedView,
  buildGenericIncomingMap,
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
  type IDirectedGraphInternalView,
  type IUndirectedGraphInternalView,
  NIL, resolveDirection,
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

const MIN_QUEUE_CAP = 16;
const MAX_INIT_QUEUE_CAP = 256;

const enum BfsMode {
  Directed = 0,
  Undirected = 1,
  Generic = 2
}

/**
 * Zero-allocation breadth-first traversal iterator with deferred neighbor expansion
 * for `prune()` and `maxDepth` support.
 * @internal
 */
class BfsTraversalIterator<K, V, E> implements IGraphTraversalIterator<K> {
  readonly kind: IteratorKind = IteratorKind.Forward;

  _index: number;
  _depth: number;

  readonly _graph: IReadonlyGraph<K, V, E>;
  readonly _directedView: IDirectedGraphInternalView<K, V, E> | null;
  readonly _undirectedView: IUndirectedGraphInternalView<K, V, E> | null;
  readonly _mode: BfsMode;
  readonly _start: K;
  readonly _maxDepth: number;
  readonly _canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined;
  readonly _direction: GraphTraversalDirection;

  _visited: BitSet;
  _queue: StdRingDeque<number>;
  _depths: Int32Array;
  _genericKeys: K[];
  _genericKeyToId: Map<K, number> | null;
  _genericIncoming: Map<K, [K, K, E][]> | null;

  _pendingId: number;
  _pendingDepth: number;
  _pruned: boolean;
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
        ? BfsMode.Directed
        : undirectedView !== null
          ? BfsMode.Undirected
          : BfsMode.Generic;

    const vBound =
      directedView !== null
        ? directedView._vBumpEnd
        : undirectedView !== null
          ? undirectedView._vBumpEnd
          : graph.vertexCount;

    const initQueueCap =
      vBound < MIN_QUEUE_CAP
        ? MIN_QUEUE_CAP
        : vBound > MAX_INIT_QUEUE_CAP
          ? MAX_INIT_QUEUE_CAP
          : vBound;

    this._visited = new BitSet(vBound);
    this._queue = new StdRingDeque<number>({ initialCapacity: initQueueCap });
    this._depths = vBound > 0 ? new Int32Array(vBound) : new Int32Array(0);
    this._genericKeys = [];
    this._genericKeyToId =
      this._mode === BfsMode.Generic ? new Map<K, number>() : null;
    this._genericIncoming = null;

    this._index = -1;
    this._depth = -1;
    this._pendingId = NIL;
    this._pendingDepth = -1;
    this._pruned = false;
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
    if (this._pendingId !== NIL) {
      this._pruned = true;
    }
  }

  reset(): void {
    this._visited.clear();
    this._queue.clear();
    this._index = -1;
    this._depth = -1;
    this._pendingId = NIL;
    this._pendingDepth = -1;
    this._pruned = false;

    if (this._genericKeyToId !== null) {
      this._genericKeyToId.clear();
      this._genericKeys.length = 0;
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

    if (this._pendingId !== NIL) {
      if (!this._pruned && this._pendingDepth < this._maxDepth) {
        this._expandPending(this._pendingId, (this._pendingDepth + 1) | 0);
      }
      this._pendingId = NIL;
      this._pruned = false;
    }

    const queue = this._queue;
    if (queue.length === 0) {
      this._exhausted = true;
      this._index = -1;
      this._depth = -1;
      this._step.value = undefined;
      this._step.done = true;
      return this._step as IteratorStep<K>;
    }

    const currId = queue.popFront() as number;
    const currDepth = this._depths[currId];
    this._pendingId = currId;
    this._pendingDepth = currDepth;
    this._pruned = false;
    this._depth = currDepth;
    this._index = (this._index + 1) | 0;

    let key: K;
    if (this._mode === BfsMode.Directed) {
      key = (this._directedView as IDirectedGraphInternalView<K, V, E>)._keys[
        currId
        ] as K;
    } else if (this._mode === BfsMode.Undirected) {
      key = (
        this._undirectedView as IUndirectedGraphInternalView<K, V, E>
      )._keys[currId] as K;
    } else {
      key = this._genericKeys[currId];
    }

    this._step.value = key;
    this._step.done = false;
    return this._step as IteratorStep<K>;
  }

  [Symbol.iterator](): Iterator<K> {
    return this;
  }

  _initStart(): void {
    if (this._mode === BfsMode.Directed) {
      const view = this._directedView as IDirectedGraphInternalView<K, V, E>;
      const vBound = view._vBumpEnd;
      if (vBound > this._visited.capacity) {
        this._visited.ensureCapacity(vBound);
      }
      if (vBound > this._depths.length) {
        this._depths = new Int32Array(vBound);
      }
      const startId = view._getVertexId(this._start);
      if (startId === NIL) {
        this._exhausted = true;
        return;
      }
      this._visited.unsafeAdd(startId);
      this._depths[startId] = 0;
      this._queue.tryPushBack(startId);
      this._exhausted = false;
      return;
    }

    if (this._mode === BfsMode.Undirected) {
      const view = this._undirectedView as IUndirectedGraphInternalView<K, V, E>;
      const vBound = view._vBumpEnd;
      if (vBound > this._visited.capacity) {
        this._visited.ensureCapacity(vBound);
      }
      if (vBound > this._depths.length) {
        this._depths = new Int32Array(vBound);
      }
      const startId = view._getVertexId(this._start);
      if (startId === NIL) {
        this._exhausted = true;
        return;
      }
      this._visited.unsafeAdd(startId);
      this._depths[startId] = 0;
      this._queue.tryPushBack(startId);
      this._exhausted = false;
      return;
    }

    const graph = this._graph;
    if (!graph.hasVertex(this._start)) {
      this._exhausted = true;
      return;
    }

    const vBound = graph.vertexCount;
    if (vBound > this._visited.capacity) {
      this._visited.ensureCapacity(vBound);
    }
    if (vBound > this._depths.length) {
      this._depths = new Int32Array(vBound);
    }

    const startId = getOrAssignGenericId(
      this._start,
      this._genericKeyToId as Map<K, number>,
      this._genericKeys
    );
    this._visited.unsafeAdd(startId);
    this._depths[startId] = 0;
    this._queue.tryPushBack(startId);
    this._exhausted = false;
  }

  _expandPending(uId: number, nextDepth: number): void {
    const visited = this._visited;
    const depths = this._depths;
    const queue = this._queue;
    const canTraverse = this._canTraverse;

    if (this._mode === BfsMode.Directed) {
      const view = this._directedView as IDirectedGraphInternalView<K, V, E>;
      const vTopo = view._vTopo;
      const eTopo = view._eTopo;
      const keys = view._keys;
      const edgeData = view._edgeData;
      const fromKey = keys[uId] as K;

      if (this._direction === 'out') {
        let e = vTopo[(uId << DG_V_SHIFT) + DG_V_FIRST_OUT];
        while (e !== NIL) {
          const eBase = e * DG_E_STRIDE;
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
              visited.unsafeAdd(nId);
              depths[nId] = nextDepth;
              queue.tryPushBack(nId);
            }
          }
          e = eTopo[eBase + DG_E_NEXT_OUT];
        }
      } else {
        let e = vTopo[(uId << DG_V_SHIFT) + DG_V_FIRST_IN];
        while (e !== NIL) {
          const eBase = e * DG_E_STRIDE;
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
              visited.unsafeAdd(nId);
              depths[nId] = nextDepth;
              queue.tryPushBack(nId);
            }
          }
          e = eTopo[eBase + DG_E_NEXT_IN];
        }
      }
      return;
    }

    if (this._mode === BfsMode.Undirected) {
      const view = this._undirectedView as IUndirectedGraphInternalView<K, V, E>;
      const vTopo = view._vTopo;
      const eTopo = view._eTopo;
      const keys = view._keys;
      const edgeData = view._edgeData;
      const fromKey = keys[uId] as K;

      let e = vTopo[(uId << UG_V_SHIFT) + UG_V_FIRST_EDGE];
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
            visited.unsafeAdd(nId);
            depths[nId] = nextDepth;
            queue.tryPushBack(nId);
          }
        }
        e = nextEdge;
      }
      return;
    }

    const graph = this._graph;
    const genericKeys = this._genericKeys;
    const keyToId = this._genericKeyToId as Map<K, number>;
    const fromKey = genericKeys[uId];
    const isDirected = graph.isDirected;
    const isIncoming = isDirected && this._direction === 'in';
    const edgeIter = getGenericIncidentEdges(graph, fromKey, this._direction);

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
        this._ensureGenericBufferCapacity(nId + 1);

        if (!visited.unsafeHas(nId)) {
          if (
            canTraverse === undefined ||
            canTraverse(nKey, fromKey, edge[2], nextDepth)
          ) {
            visited.unsafeAdd(nId);
            this._depths[nId] = nextDepth;
            queue.tryPushBack(nId);
          }
        }
        step = edgeIter.next();
      }
      return;
    }

    if (this._genericIncoming === null) {
      this._genericIncoming = buildGenericIncomingMap(graph);
    }
    const list = this._genericIncoming.get(fromKey);
    if (list !== undefined) {
      for (let i = 0; i < list.length; i++) {
        const edge = list[i];
        const nKey = edge[0];
        const nId = getOrAssignGenericId(nKey, keyToId, genericKeys);
        this._ensureGenericBufferCapacity(nId + 1);

        if (!visited.unsafeHas(nId)) {
          if (
            canTraverse === undefined ||
            canTraverse(nKey, fromKey, edge[2], nextDepth)
          ) {
            visited.unsafeAdd(nId);
            this._depths[nId] = nextDepth;
            queue.tryPushBack(nId);
          }
        }
      }
    }
  }

  _ensureGenericBufferCapacity(needed: number): void {
    if (needed > this._visited.capacity) {
      this._visited.ensureCapacity(needed);
    }
    if (needed > this._depths.length) {
      let nextCap = this._depths.length === 0 ? 16 : this._depths.length << 1;
      if (nextCap < needed) {
        nextCap = needed;
      }
      const nextDepths = new Int32Array(nextCap);
      nextDepths.set(this._depths);
      this._depths = nextDepths;
    }
  }
}

/**
 * Creates a reusable zero-allocation breadth-first traversal iterator starting at `start`.
 *
 * Uses deferred neighbor expansion so calling `prune()` on the yielded step prevents
 * its outgoing/incident neighbors from being discovered and enqueued.
 * Yields an empty sequence if `start` is not present in `graph`.
 *
 * @template K Type of vertex keys.
 * @template V Type of vertex payloads.
 * @template E Type of edge payloads.
 * @param graph Target graph to traverse.
 * @param start Starting vertex key.
 * @param options Optional traversal filters, depth bound, and direction.
 */
export function bfsIter<K, V = void, E = void>(
  graph: IReadonlyGraph<K, V, E>,
  start: K,
  options?: IGraphTraversalOptions<K, E>
): IGraphTraversalIterator<K> {
  const maxDepth = resolveMaxDepth(options?.maxDepth);
  const direction = resolveDirection(options?.direction);
  return new BfsTraversalIterator<K, V, E>(
    graph,
    start,
    maxDepth,
    options?.canTraverse,
    direction
  );
}

/**
 * Finds an unweighted shortest path (minimum number of edges) from `source` to `target`
 * using breadth-first search with early exit upon discovering `target`.
 *
 * Returns `undefined` if either endpoint is absent or no valid path exists within options.
 *
 * @template K Type of vertex keys.
 * @template V Type of vertex payloads.
 * @template E Type of edge payloads.
 * @param graph Target graph to search.
 * @param source Starting vertex key.
 * @param target Destination vertex key.
 * @param options Optional edge filter, depth bound, and direction.
 */
export function shortestPath<K, V = void, E = void>(
  graph: IReadonlyGraph<K, V, E>,
  source: K,
  target: K,
  options?: IShortestPathOptions<K, E>
): K[] | undefined {
  const maxDepth = resolveMaxDepth(options?.maxDepth);
  const direction = resolveDirection(options?.direction);
  const canTraverse = options?.canTraverse;

  const directedView = asDirectedView(graph);
  if (directedView !== null) {
    return _shortestPathDirected(
      directedView,
      source,
      target,
      maxDepth,
      canTraverse,
      direction
    );
  }

  const undirectedView = asUndirectedView(graph);
  if (undirectedView !== null) {
    return _shortestPathUndirected(
      undirectedView,
      source,
      target,
      maxDepth,
      canTraverse
    );
  }

  return _shortestPathGeneric(
    graph,
    source,
    target,
    maxDepth,
    canTraverse,
    direction
  );
}

function _reconstructPath<K>(
  keys: (K | undefined)[],
  parent: Int32Array,
  uId: number,
  targetId: number
): K[] {
  let len = 1;
  let walk = uId;
  while (walk !== NIL) {
    len = (len + 1) | 0;
    walk = parent[walk];
  }

  const path = new Array<K>(len);
  path[len - 1] = keys[targetId] as K;
  walk = uId;
  for (let i = len - 2; i >= 0; i--) {
    path[i] = keys[walk] as K;
    walk = parent[walk];
  }
  return path;
}

function _shortestPathDirected<K, V, E>(
  view: IDirectedGraphInternalView<K, V, E>,
  source: K,
  target: K,
  maxDepth: number,
  canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined,
  direction: GraphTraversalDirection
): K[] | undefined {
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
    return [keys[sourceId] as K];
  }
  if (maxDepth === 0) {
    return undefined;
  }

  const vBound = view._vBumpEnd;
  const visited = new BitSet(vBound);
  const parent = new Int32Array(vBound);
  const initCap =
    vBound < MIN_QUEUE_CAP
      ? MIN_QUEUE_CAP
      : vBound > MAX_INIT_QUEUE_CAP
        ? MAX_INIT_QUEUE_CAP
        : vBound;
  const queue = new StdRingDeque<number>({ initialCapacity: initCap });

  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const edgeData = view._edgeData;
  const isOut = direction === 'out';

  visited.unsafeAdd(sourceId);
  parent[sourceId] = NIL;
  queue.tryPushBack(sourceId);

  let currentDepth = 0;
  let levelRemaining = 1;

  while (queue.length > 0) {
    if (currentDepth >= maxDepth) {
      break;
    }

    const nextDepth = (currentDepth + 1) | 0;
    const uId = queue.popFront() as number;
    levelRemaining--;

    const fromKey = keys[uId] as K;

    if (isOut) {
      let e = vTopo[(uId << DG_V_SHIFT) + DG_V_FIRST_OUT];
      while (e !== NIL) {
        const eBase = e * DG_E_STRIDE;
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
            if (nId === targetId) {
              return _reconstructPath(keys, parent, uId, targetId);
            }
            visited.unsafeAdd(nId);
            parent[nId] = uId;
            queue.tryPushBack(nId);
          }
        }
        e = eTopo[eBase + DG_E_NEXT_OUT];
      }
    } else {
      let e = vTopo[(uId << DG_V_SHIFT) + DG_V_FIRST_IN];
      while (e !== NIL) {
        const eBase = e * DG_E_STRIDE;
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
            if (nId === targetId) {
              return _reconstructPath(keys, parent, uId, targetId);
            }
            visited.unsafeAdd(nId);
            parent[nId] = uId;
            queue.tryPushBack(nId);
          }
        }
        e = eTopo[eBase + DG_E_NEXT_IN];
      }
    }

    if (levelRemaining === 0) {
      currentDepth = nextDepth;
      levelRemaining = queue.length;
    }
  }

  return undefined;
}

function _shortestPathUndirected<K, V, E>(
  view: IUndirectedGraphInternalView<K, V, E>,
  source: K,
  target: K,
  maxDepth: number,
  canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined
): K[] | undefined {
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
    return [keys[sourceId] as K];
  }
  if (maxDepth === 0) {
    return undefined;
  }

  const vBound = view._vBumpEnd;
  const visited = new BitSet(vBound);
  const parent = new Int32Array(vBound);
  const initCap =
    vBound < MIN_QUEUE_CAP
      ? MIN_QUEUE_CAP
      : vBound > MAX_INIT_QUEUE_CAP
        ? MAX_INIT_QUEUE_CAP
        : vBound;
  const queue = new StdRingDeque<number>({ initialCapacity: initCap });

  const vTopo = view._vTopo;
  const eTopo = view._eTopo;
  const edgeData = view._edgeData;

  visited.unsafeAdd(sourceId);
  parent[sourceId] = NIL;
  queue.tryPushBack(sourceId);

  let currentDepth = 0;
  let levelRemaining = 1;

  while (queue.length > 0) {
    if (currentDepth >= maxDepth) {
      break;
    }

    const nextDepth = (currentDepth + 1) | 0;
    const uId = queue.popFront() as number;
    levelRemaining--;

    const fromKey = keys[uId] as K;
    let e = vTopo[(uId << UG_V_SHIFT) + UG_V_FIRST_EDGE];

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
          if (nId === targetId) {
            return _reconstructPath(keys, parent, uId, targetId);
          }
          visited.unsafeAdd(nId);
          parent[nId] = uId;
          queue.tryPushBack(nId);
        }
      }

      e = nextEdge;
    }

    if (levelRemaining === 0) {
      currentDepth = nextDepth;
      levelRemaining = queue.length;
    }
  }

  return undefined;
}

function _shortestPathGeneric<K, V, E>(
  graph: IReadonlyGraph<K, V, E>,
  source: K,
  target: K,
  maxDepth: number,
  canTraverse:
    | ((to: K, from: K, edgeData: E, depth: number) => boolean)
    | undefined,
  direction: GraphTraversalDirection
): K[] | undefined {
  if (!graph.hasVertex(source) || !graph.hasVertex(target)) {
    return undefined;
  }
  if (sameValueZero(source, target)) {
    return [source];
  }
  if (maxDepth === 0) {
    return undefined;
  }

  const vBound = graph.vertexCount;
  const visited = new BitSet(vBound);
  let parent = new Int32Array(vBound);
  const initCap =
    vBound < MIN_QUEUE_CAP
      ? MIN_QUEUE_CAP
      : vBound > MAX_INIT_QUEUE_CAP
        ? MAX_INIT_QUEUE_CAP
        : vBound;
  const queue = new StdRingDeque<number>({ initialCapacity: initCap });

  const keys: K[] = [];
  const keyToId = new Map<K, number>();
  const sourceId = getOrAssignGenericId(source, keyToId, keys);
  const targetId = getOrAssignGenericId(target, keyToId, keys);

  visited.unsafeAdd(sourceId);
  parent[sourceId] = NIL;
  queue.tryPushBack(sourceId);

  const isDirected = graph.isDirected;
  const isIncoming = isDirected && direction === 'in';
  let genericIncoming: Map<K, [K, K, E][]> | null = null;

  let currentDepth = 0;
  let levelRemaining = 1;

  while (queue.length > 0) {
    if (currentDepth >= maxDepth) {
      break;
    }

    const nextDepth = (currentDepth + 1) | 0;
    const uId = queue.popFront() as number;
    levelRemaining--;

    const fromKey = keys[uId];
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
        const nId = getOrAssignGenericId(nKey, keyToId, keys);
        if (nId >= visited.capacity) {
          visited.ensureCapacity(nId + 1);
        }
        if (nId >= parent.length) {
          const nextParent = new Int32Array(
            Math.max(nId + 1, parent.length << 1)
          );
          nextParent.set(parent);
          parent = nextParent;
        }

        if (!visited.unsafeHas(nId)) {
          if (
            canTraverse === undefined ||
            canTraverse(nKey, fromKey, edge[2], nextDepth)
          ) {
            if (nId === targetId) {
              return _reconstructPath(keys, parent, uId, targetId);
            }
            visited.unsafeAdd(nId);
            parent[nId] = uId;
            queue.tryPushBack(nId);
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
          const nId = getOrAssignGenericId(nKey, keyToId, keys);
          if (nId >= visited.capacity) {
            visited.ensureCapacity(nId + 1);
          }
          if (nId >= parent.length) {
            const nextParent = new Int32Array(
              Math.max(nId + 1, parent.length << 1)
            );
            nextParent.set(parent);
            parent = nextParent;
          }

          if (!visited.unsafeHas(nId)) {
            if (
              canTraverse === undefined ||
              canTraverse(nKey, fromKey, edge[2], nextDepth)
            ) {
              if (nId === targetId) {
                return _reconstructPath(keys, parent, uId, targetId);
              }
              visited.unsafeAdd(nId);
              parent[nId] = uId;
              queue.tryPushBack(nId);
            }
          }
        }
      }
    }

    if (levelRemaining === 0) {
      currentDepth = nextDepth;
      levelRemaining = queue.length;
    }
  }

  return undefined;
}