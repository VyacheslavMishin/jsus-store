// tests/containers/graph/graph/graph.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import type { IExtendable } from '../../../../src';
import { Graph } from '../../../../src';
import type {
  IGraph,
  IReadonlyGraph,
  IReadonlyUndirectedGraph,
  IUndirectedGraph,
  IUndirectedGraphOptions
} from '../../../../src';

const NIL = -1;
const V_SHIFT = 1;
const V_FIRST_EDGE = 0;
const V_DEGREE = 1;

const E_STRIDE = 6;
const E_U = 0;
const E_V = 1;
const E_NEXT_U = 2;
const E_PREV_U = 3;
const E_NEXT_V = 4;
const E_PREV_V = 5;

interface GraphInternalView<K, V, E> {
  readonly _keyToId: Map<K, number>;
  readonly _vTopo: Int32Array;
  readonly _eTopo: Int32Array;
  readonly _keys: (K | undefined)[];
  readonly _values: (V | undefined)[] | null;
  readonly _edgeData: (E | undefined)[] | null;
  readonly _vBumpEnd: number;
  readonly _eBumpEnd: number;
  readonly _vertexCount: number;
  readonly _edgeCount: number;
  readonly _vFreeHead: number;
  readonly _vFreeCount: number;
  readonly _vCap: number;
  readonly _eFreeHead: number;
  readonly _eFreeCount: number;
  readonly _eCap: number;
}

function failCheck(message: string): never {
  expect.fail(message);
}

function undirectedEdgeKey(u: string, v: string): string {
  return u <= v ? `${u}\u0000${v}` : `${v}\u0000${u}`;
}

function assertGraphInvariants(
  graph: Graph<string, number, number>,
  oracleVertices: Map<string, number | undefined>,
  oracleEdges: Map<string, number | undefined>
): void {
  const internal = graph as unknown as GraphInternalView<string, number, number>;

  if (graph.vertexCount !== oracleVertices.size) {
    expect(graph.vertexCount).toBe(oracleVertices.size);
  }
  if (graph.edgeCount !== oracleEdges.size) {
    expect(graph.edgeCount).toBe(oracleEdges.size);
  }
  if (graph.isEmpty !== (oracleVertices.size === 0)) {
    expect(graph.isEmpty).toBe(oracleVertices.size === 0);
  }

  const vTopo = internal._vTopo;
  const eTopo = internal._eTopo;
  const keys = internal._keys;
  const values = internal._values;
  const edgeData = internal._edgeData;

  const liveVertexIds = new Set<number>();
  const edgeVisitCounts = new Map<number, number>();

  for (let vId = 0; vId < internal._vBumpEnd; vId++) {
    const vBase = vId << V_SHIFT;
    const deg = vTopo[vBase + V_DEGREE];

    if (deg < 0) {
      continue;
    }

    liveVertexIds.add(vId);
    const k = keys[vId];
    if (k === undefined || internal._keyToId.get(k) !== vId) {
      failCheck(`Bijection broken for vertex slot ${vId} (${String(k)})`);
    }
    if (!oracleVertices.has(k)) {
      failCheck(`Unexpected live vertex '${k}' at slot ${vId}`);
    }
    const actualVal = values === null ? undefined : values[vId];
    if (actualVal !== oracleVertices.get(k)) {
      failCheck(
        `Vertex '${k}' payload mismatch: ${String(actualVal)} !== ${String(oracleVertices.get(k))}`
      );
    }

    const seenInVertexList = new Set<number>();
    let prevEdge = NIL;
    let curEdge = vTopo[vBase + V_FIRST_EDGE];
    let countedDeg = 0;

    while (curEdge !== NIL) {
      if (seenInVertexList.has(curEdge)) {
        failCheck(`Cycle or duplicate edge ${curEdge} in adjacency list of '${k}'`);
      }
      seenInVertexList.add(curEdge);
      edgeVisitCounts.set(curEdge, (edgeVisitCounts.get(curEdge) ?? 0) + 1);

      const eBase = curEdge * E_STRIDE;
      const eU = eTopo[eBase + E_U];
      const eV = eTopo[eBase + E_V];

      if (eU === vId) {
        if (eTopo[eBase + E_PREV_U] !== prevEdge) {
          failCheck(
            `Edge ${curEdge} prevU mismatch at vertex ${vId}: ${eTopo[eBase + E_PREV_U]} !== ${prevEdge}`
          );
        }
        if (eV === vId) {
          // Self-loop must never be linked on the V-side
          if (
            eTopo[eBase + E_NEXT_V] !== NIL ||
            eTopo[eBase + E_PREV_V] !== NIL
          ) {
            failCheck(`Self-loop ${curEdge} has non-NIL V-side pointers`);
          }
        }
        prevEdge = curEdge;
        curEdge = eTopo[eBase + E_NEXT_U];
      } else if (eV === vId) {
        if (eTopo[eBase + E_PREV_V] !== prevEdge) {
          failCheck(
            `Edge ${curEdge} prevV mismatch at vertex ${vId}: ${eTopo[eBase + E_PREV_V]} !== ${prevEdge}`
          );
        }
        prevEdge = curEdge;
        curEdge = eTopo[eBase + E_NEXT_V];
      } else {
        failCheck(
          `Edge ${curEdge} (${eU} -- ${eV}) does not belong to vertex ${vId}`
        );
      }

      countedDeg++;
    }

    if (countedDeg !== deg) {
      failCheck(`Vertex '${k}' degree=${deg} !== actual=${countedDeg}`);
    }
  }

  if (liveVertexIds.size !== oracleVertices.size) {
    failCheck(
      `Live vertex slot count ${liveVertexIds.size} !== oracle ${oracleVertices.size}`
    );
  }
  if (internal._keyToId.size !== oracleVertices.size) {
    failCheck(
      `_keyToId.size=${internal._keyToId.size} !== oracle ${oracleVertices.size}`
    );
  }

  // Verify vertex freeList
  const freeVertexIds = new Set<number>();
  let vf = internal._vFreeHead;
  while (vf !== NIL) {
    if (freeVertexIds.has(vf) || liveVertexIds.has(vf)) {
      failCheck(`Corrupted vertex freeList slot ${vf}`);
    }
    freeVertexIds.add(vf);
    const base = vf << V_SHIFT;
    if (
      vTopo[base + V_DEGREE] !== NIL ||
      keys[vf] !== undefined ||
      (values !== null && values[vf] !== undefined)
    ) {
      failCheck(`Pooled vertex slot ${vf} was not cleared`);
    }
    vf = vTopo[base + V_FIRST_EDGE];
  }
  if (freeVertexIds.size !== internal._vFreeCount) {
    failCheck(
      `Vertex freeList length ${freeVertexIds.size} !== _vFreeCount ${internal._vFreeCount}`
    );
  }
  if (liveVertexIds.size + freeVertexIds.size !== internal._vBumpEnd) {
    failCheck(
      `Vertex accounting mismatch: ${liveVertexIds.size} + ${freeVertexIds.size} !== ${internal._vBumpEnd}`
    );
  }

  // Verify live edges, visit multiplicities (2 for distinct endpoints, 1 for self-loop), and edge freeList
  const liveEdgeIds = new Set<number>();
  for (let eId = 0; eId < internal._eBumpEnd; eId++) {
    const eBase = eId * E_STRIDE;
    const uId = eTopo[eBase + E_U];
    if (uId === NIL) {
      continue;
    }
    liveEdgeIds.add(eId);
    const vId = eTopo[eBase + E_V];
    if (!liveVertexIds.has(uId) || !liveVertexIds.has(vId)) {
      failCheck(`Edge ${eId} connects dead vertices (${uId} -- ${vId})`);
    }
    const expectedVisits = uId === vId ? 1 : 2;
    if (edgeVisitCounts.get(eId) !== expectedVisits) {
      failCheck(
        `Edge ${eId} adjacency visit count=${String(edgeVisitCounts.get(eId))} !== ${expectedVisits}`
      );
    }

    const ek = undirectedEdgeKey(keys[uId] as string, keys[vId] as string);
    if (!oracleEdges.has(ek)) {
      failCheck(`Unexpected live edge ${ek} at slot ${eId}`);
    }
    const actualData = edgeData === null ? undefined : edgeData[eId];
    if (actualData !== oracleEdges.get(ek)) {
      failCheck(
        `Edge ${ek} data mismatch: ${String(actualData)} !== ${String(oracleEdges.get(ek))}`
      );
    }
  }

  if (liveEdgeIds.size !== oracleEdges.size) {
    failCheck(
      `Live edge slot count ${liveEdgeIds.size} !== oracle ${oracleEdges.size}`
    );
  }

  const freeEdgeIds = new Set<number>();
  let ef = internal._eFreeHead;
  while (ef !== NIL) {
    if (freeEdgeIds.has(ef) || liveEdgeIds.has(ef)) {
      failCheck(`Corrupted edge freeList slot ${ef}`);
    }
    freeEdgeIds.add(ef);
    const eBase = ef * E_STRIDE;
    if (
      eTopo[eBase + E_U] !== NIL ||
      eTopo[eBase + E_V] !== NIL ||
      eTopo[eBase + E_PREV_U] !== NIL ||
      eTopo[eBase + E_NEXT_V] !== NIL ||
      eTopo[eBase + E_PREV_V] !== NIL ||
      (edgeData !== null && edgeData[ef] !== undefined)
    ) {
      failCheck(`Pooled edge slot ${ef} was not cleared`);
    }
    ef = eTopo[eBase + E_NEXT_U];
  }
  if (freeEdgeIds.size !== internal._eFreeCount) {
    failCheck(
      `Edge freeList length ${freeEdgeIds.size} !== _eFreeCount ${internal._eFreeCount}`
    );
  }
  if (liveEdgeIds.size + freeEdgeIds.size !== internal._eBumpEnd) {
    failCheck(
      `Edge accounting mismatch: ${liveEdgeIds.size} + ${freeEdgeIds.size} !== ${internal._eBumpEnd}`
    );
  }

  // Black-box symmetry verification against oracle
  for (const [k, v] of oracleVertices) {
    if (!graph.hasVertex(k) || graph.getVertex(k) !== v) {
      failCheck(`hasVertex/getVertex mismatch for '${k}'`);
    }
  }
  for (const [ek, w] of oracleEdges) {
    const sep = ek.indexOf('\u0000');
    const u = ek.slice(0, sep);
    const v = ek.slice(sep + 1);
    if (
      !graph.hasEdge(u, v) ||
      !graph.hasEdge(v, u) ||
      graph.getEdge(u, v) !== w ||
      graph.getEdge(v, u) !== w
    ) {
      failCheck(`Symmetric edge lookup mismatch for '${u}' -- '${v}'`);
    }
  }
}

describe('Graph (Undirected)', () => {
  describe('Initialization, option validation, factories, and type guards', () => {
    it('initializes empty undirected graph with lazy payload arrays', () => {
      const g = new Graph<string, number, string>();
      const internal = g as unknown as GraphInternalView<string, number, string>;

      expect(g.vertexCount).toBe(0);
      expect(g.edgeCount).toBe(0);
      expect(g.vertexCapacity).toBe(0);
      expect(g.edgeCapacity).toBe(0);
      expect(g.isEmpty).toBe(true);
      expect(g.isDirected).toBe(false);
      expect(internal._values).toBeNull();
      expect(internal._edgeData).toBeNull();

      expect(g.hasVertex('missing')).toBe(false);
      expect(g.getVertex('missing')).toBeUndefined();
      expect(g.hasEdge('a', 'b')).toBe(false);
      expect(g.getEdge('a', 'b')).toBeUndefined();
      expect(g.degree('missing')).toBe(0);
      expect(g.removeVertex('missing')).toBe(false);
      expect(g.removeEdge('a', 'b')).toBe(false);
      expect(g.toArray()).toEqual([]);
      expect(g.edgesToArray()).toEqual([]);
      expect(g.toJSON()).toEqual({
        directed: false,
        vertices: [],
        edges: []
      });
      expect(g.valueOf()).toEqual([]);
      expect(g.toString()).toBe('Graph(0, 0) {}');
      expect(Object.prototype.toString.call(g)).toBe('[object Graph]');
    });

    it('validates initial capacities and ensureCapacity bounds strictly', () => {
      expect(() => new Graph({ initialVertexCapacity: -1 })).toThrow(
        RangeError
      );
      expect(() => new Graph({ initialVertexCapacity: 1.5 })).toThrow(
        RangeError
      );
      expect(() => new Graph({ initialVertexCapacity: Number.NaN })).toThrow(
        RangeError
      );
      expect(() => new Graph({ initialVertexCapacity: 0x10000000 })).toThrow(
        RangeError
      );

      expect(() => new Graph({ initialEdgeCapacity: -1 })).toThrow(RangeError);
      expect(() => new Graph({ initialEdgeCapacity: 0x0aaaaaab })).toThrow(
        RangeError
      );

      const g = new Graph<string>({
        initialVertexCapacity: 10,
        initialEdgeCapacity: 20
      });
      expect(g.vertexCapacity).toBe(10);
      expect(g.edgeCapacity).toBe(20);

      expect(() => g.ensureCapacity(-1, 0)).toThrow(RangeError);
      expect(() => g.ensureCapacity(0, -1)).toThrow(RangeError);
      expect(() => g.ensureCapacity(0x10000000, 0)).toThrow(RangeError);
      expect(() => g.ensureCapacity(0, 0x0aaaaaab)).toThrow(RangeError);

      expect(g.ensureCapacity(24, 48)).toBe(g);
      expect(g.vertexCapacity).toBe(24);
      expect(g.edgeCapacity).toBe(48);
      expect(g.ensureCapacity(4, 4)).toBe(g);
      expect(g.vertexCapacity).toBe(24);
      expect(g.edgeCapacity).toBe(48);
    });

    it('constructs via iterable edges and Graph.from() deduplicating reversed pairs', () => {
      const opts: IUndirectedGraphOptions = {
        initialVertexCapacity: 8,
        initialEdgeCapacity: 8
      };
      const g = new Graph<string, void, number>(opts, [
        ['A', 'B', 1],
        ['B', 'A', 10],
        ['B', 'C', 2]
      ]);

      expect(g.vertexCount).toBe(3);
      expect(g.edgeCount).toBe(2);
      expect(g.getEdge('A', 'B')).toBe(10);
      expect(g.getEdge('B', 'A')).toBe(10);

      const clonedViaFrom = Graph.from(g);
      expect(clonedViaFrom).not.toBe(g);
      expect(clonedViaFrom.edgesToArray()).toEqual(g.edgesToArray());

      const rebuiltViaFrom = Graph.from(g, {
        initialVertexCapacity: 16,
        initialEdgeCapacity: 16
      });
      expect(rebuiltViaFrom).not.toBe(g);
      expect(rebuiltViaFrom.vertexCapacity).toBe(16);
      expect(rebuiltViaFrom.edgeCapacity).toBe(16);
      expect(rebuiltViaFrom.edgesToArray()).toEqual(g.edgesToArray());

      const unweighted = Graph.from<string>([
        ['x', 'y'],
        ['y', 'x']
      ]);
      expect(unweighted.edgeCount).toBe(1);
    });

    it('identifies instances via isGraph() and formats strings/JSON/inspect', () => {
      const g = new Graph<string, string, number>();
      expect(g.toString()).toBe('Graph(0, 0) {}');

      g.setVertex('A', 'alpha').setVertex('B', 'beta').setEdge('A', 'B', 7);
      expect(g.toString()).toBe("Graph(2, 1) { 'A' -- 'B' (7) }");

      const inspectFn = (g as unknown as Record<symbol, () => string>)[
        Symbol.for('nodejs.util.inspect.custom')
        ];
      expect(inspectFn.call(g)).toBe(g.toString());
      expect(g.toJSON()).toEqual({
        directed: false,
        vertices: [
          ['A', 'alpha'],
          ['B', 'beta']
        ],
        edges: [['A', 'B', 7]]
      });
      expect(g.valueOf()).toEqual(['A', 'B']);

      const isolated = new Graph<number>();
      isolated.addVertex(1);
      isolated.addVertex(2);
      expect(isolated.toString()).toBe('Graph(2, 0) { 1, 2 }');

      expect(Graph.isGraph(g)).toBe(true);
      expect(Graph.isGraph(null)).toBe(false);
      expect(Graph.isGraph(undefined)).toBe(false);
      expect(Graph.isGraph({})).toBe(false);
      expect(Graph.isGraph({ _isGraph: false })).toBe(false);
    });
  });

  describe('Symmetric edge operations, mixed-endpoint unlinking, self-loops, and SameValueZero', () => {
    it('maintains full symmetry across addEdge, setEdge, hasEdge, getEdge, and removeEdge', () => {
      const g = new Graph<string, number, number>();

      expect(g.addVertex('A', 1)).toBe(true);
      expect(g.addVertex('A', 99)).toBe(false);
      expect(g.getVertex('A')).toBe(1);

      expect(g.setVertex('A', 10)).toBe(g);
      expect(g.getVertex('A')).toBe(10);

      expect(g.addEdge('A', 'B', 5)).toBe(true);
      expect(g.hasVertex('B')).toBe(true);
      expect(g.hasEdge('A', 'B')).toBe(true);
      expect(g.hasEdge('B', 'A')).toBe(true);
      expect(g.getEdge('A', 'B')).toBe(5);
      expect(g.getEdge('B', 'A')).toBe(5);

      // Reversed addEdge is treated as existing duplicate
      expect(g.addEdge('B', 'A', 999)).toBe(false);
      expect(g.getEdge('A', 'B')).toBe(5);

      // Reversed setEdge updates single shared edge slot
      expect(g.setEdge('B', 'A', 50)).toBe(g);
      expect(g.edgeCount).toBe(1);
      expect(g.getEdge('A', 'B')).toBe(50);
      expect(g.getEdge('B', 'A')).toBe(50);

      // Reversed removeEdge deletes the edge
      expect(g.removeEdge('B', 'A')).toBe(true);
      expect(g.removeEdge('A', 'B')).toBe(false);
      expect(g.edgeCount).toBe(0);
      expect(g.degree('A')).toBe(0);
      expect(g.degree('B')).toBe(0);
    });

    it('unlinks mixed U/V adjacency chains and self-loops cleanly without pointer corruption', () => {
      const g = new Graph<string, void, number>();

      // Deliberately interleave B as V-endpoint and B as U-endpoint plus self-loop on B
      g.addEdge('A', 'B', 1); // B is V
      g.addEdge('B', 'C', 2); // B is U
      g.addEdge('B', 'B', 3); // self-loop on B (U-only linked)
      g.addEdge('D', 'B', 4); // B is V

      expect(g.degree('B')).toBe(4);
      expect(g.edgeCount).toBe(4);

      // Remove middle edge where B is U and neighbors in B's list have mixed U/V roles
      expect(g.removeEdge('C', 'B')).toBe(true);
      expect(g.degree('B')).toBe(3);
      expect(g.degree('C')).toBe(0);
      expect(g.getEdge('A', 'B')).toBe(1);
      expect(g.getEdge('B', 'B')).toBe(3);
      expect(g.getEdge('D', 'B')).toBe(4);

      // Remove vertex B (must cleanly unlink self-loop + remaining A-B and D-B edges)
      expect(g.removeVertex('B')).toBe(true);
      expect(g.vertexCount).toBe(3);
      expect(g.edgeCount).toBe(0);
      expect(g.degree('A')).toBe(0);
      expect(g.degree('C')).toBe(0);
      expect(g.degree('D')).toBe(0);
    });

    it('keeps _values and _edgeData null until non-undefined payloads are written', () => {
      const g = new Graph<string, number | undefined, number | undefined>();
      const internal = g as unknown as GraphInternalView<
        string,
        number | undefined,
        number | undefined
      >;

      g.addVertex('A');
      g.addEdge('A', 'B');
      g.setEdge('B', 'C', undefined);

      expect(internal._values).toBeNull();
      expect(internal._edgeData).toBeNull();

      g.setVertex('A', 42);
      expect(internal._values).not.toBeNull();
      expect(internal._edgeData).toBeNull();

      g.setEdge('B', 'A', 7);
      expect(internal._edgeData).not.toBeNull();
      expect(g.getEdge('A', 'B')).toBe(7);

      g.setVertex('A', undefined);
      g.setEdge('A', 'B', undefined);
      expect(g.getVertex('A')).toBeUndefined();
      expect(g.getEdge('A', 'B')).toBeUndefined();
    });

    it('respects SameValueZero for NaN, -0/+0, object keys, and prototype-named keys', () => {
      const g = new Graph<unknown, string, number>();
      const objA = { id: 1 };
      const objB = { id: 2 };

      expect(g.addEdge(Number.NaN, Number.NaN, 11)).toBe(true);
      expect(g.vertexCount).toBe(1);
      expect(g.edgeCount).toBe(1);
      expect(g.degree(Number.NaN)).toBe(1);
      expect(g.addEdge(Number.NaN, Number.NaN, 22)).toBe(false);
      expect(g.getEdge(Number.NaN, Number.NaN)).toBe(11);

      expect(g.addVertex(-0, 'zero')).toBe(true);
      expect(g.hasVertex(+0)).toBe(true);
      expect(g.getVertex(-0)).toBe('zero');
      expect(Object.is(g.toArray().find((x) => x === 0), +0)).toBe(true);

      g.setEdge(objA, objB, 7)
        .setEdge('__proto__', 'constructor', 8)
        .setVertex('toString', 'fn');
      expect(g.getEdge(objB, objA)).toBe(7);
      expect(g.getEdge('constructor', '__proto__')).toBe(8);
      expect(g.getVertex('toString')).toBe('fn');
    });

    it('chooses smaller degree vertex in _findEdge and supports extendVertices/extendVertexEntries', () => {
      const g = new Graph<string, number, number>();
      for (let i = 0; i < 30; i++) {
        g.addEdge('HUB', `N${i}`, i);
      }

      expect(g.degree('HUB')).toBe(30);
      expect(g.degree('N12')).toBe(1);
      expect(g.getEdge('HUB', 'N12')).toBe(12);
      expect(g.getEdge('N12', 'HUB')).toBe(12);

      expect(g.extendVertices(['V1', 'V2', 'HUB'])).toBe(g);
      expect(g.extendVertexEntries([['V1', 100], ['V3', 300]])).toBe(g);
      expect(g.getVertex('V1')).toBe(100);
      expect(g.getVertex('V3')).toBe(300);
    });
  });

  describe('clear(), trim(), clone(), and copyFrom()', () => {
    it('compacts fragmented pools on trim() and resets buffers when empty', () => {
      const g = new Graph<string, number, number>();
      const internal = g as unknown as GraphInternalView<string, number, number>;

      for (let i = 0; i < 40; i++) {
        g.setVertex(`v${i}`, i);
      }
      for (let i = 0; i < 39; i++) {
        g.setEdge(`v${i}`, `v${i + 1}`, i * 2);
      }
      g.setEdge('v5', 'v5', 999);

      for (let i = 0; i < 25; i += 2) {
        g.removeVertex(`v${i}`);
      }
      g.removeEdge('v28', 'v27');

      const expectedV = g.vertexCount;
      const expectedE = g.edgeCount;
      const expectedSnapshot = g.edgesToArray();

      expect(internal._vFreeCount).toBeGreaterThan(0);
      expect(internal._eFreeCount).toBeGreaterThan(0);

      expect(g.trim()).toBe(g);
      expect(g.vertexCount).toBe(expectedV);
      expect(g.edgeCount).toBe(expectedE);
      expect(internal._vFreeCount).toBe(0);
      expect(internal._eFreeCount).toBe(0);
      expect(g.vertexCapacity).toBe(expectedV);
      expect(g.edgeCapacity).toBe(expectedE);

      for (const [u, v, w] of expectedSnapshot) {
        expect(g.getEdge(u, v)).toBe(w);
        expect(g.getEdge(v, u)).toBe(w);
      }

      // Dense trim shrinks excess capacity
      const prealloc = new Graph<string>({
        initialVertexCapacity: 64,
        initialEdgeCapacity: 64
      });
      prealloc.addVertex('solo');
      expect(prealloc.trim()).toBe(prealloc);
      expect(prealloc.vertexCapacity).toBe(1);
      expect(prealloc.edgeCapacity).toBe(0);

      // clear() + trim()
      expect(g.clear()).toBe(g);
      expect(g.vertexCount).toBe(0);
      expect(g.edgeCount).toBe(0);
      expect(g.trim()).toBe(g);
      expect(g.vertexCapacity).toBe(0);
      expect(g.edgeCapacity).toBe(0);
      expect(internal._values).toBeNull();
      expect(internal._edgeData).toBeNull();

      g.setEdge('rebornA', 'rebornB', 55);
      expect(g.getEdge('rebornB', 'rebornA')).toBe(55);
    });

    it('clone() and copyFrom() isolate buffers across dense, fragmented, and empty sources', () => {
      const origin = new Graph<string, number, number>();
      origin
        .setVertex('A', 1)
        .setVertex('B', 2)
        .setVertex('C', 3)
        .setVertex('D', 4)
        .setEdge('A', 'B', 10)
        .setEdge('B', 'C', 20)
        .setEdge('C', 'D', 30)
        .setEdge('A', 'A', 99);

      origin.removeVertex('B');

      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      expect(cloned.vertexCount).toBe(3);
      expect(cloned.edgeCount).toBe(2);
      expect(cloned.getEdge('D', 'C')).toBe(30);
      expect(cloned.getEdge('A', 'A')).toBe(99);

      cloned.setEdge('C', 'A', 77).removeVertex('D');
      expect(origin.hasVertex('D')).toBe(true);
      expect(origin.hasEdge('C', 'A')).toBe(false);

      expect(origin.copyFrom(origin)).toBe(origin);

      const dst = new Graph<string, number, number>({
        initialVertexCapacity: 32,
        initialEdgeCapacity: 32
      });
      dst.setEdge('STALE1', 'STALE2', 999);
      expect(dst.copyFrom(origin)).toBe(dst);
      expect(dst.hasVertex('STALE1')).toBe(false);
      expect(dst.getEdge('D', 'C')).toBe(30);

      const dense = new Graph<string, number, number>();
      dense.setVertex('X', 5).setEdge('X', 'Y', 15);
      expect(dst.copyFrom(dense)).toBe(dst);
      expect(dst.getEdge('Y', 'X')).toBe(15);

      const empty = new Graph<string, number, number>();
      expect(dst.copyFrom(empty)).toBe(dst);
      expect(dst.isEmpty).toBe(true);

      expect(() =>
        dst.copyFrom({} as unknown as Graph<string, number, number>)
      ).toThrow(TypeError);
    });
  });

  describe('Randomized reference oracle churn (xorshift32)', () => {
    it('maintains all pool, symmetric doubly-linked list, and self-loop invariants across 2,000 mixed operations', () => {
      const g = new Graph<string, number | undefined, number | undefined>();
      const oracleV = new Map<string, number | undefined>();
      const oracleE = new Map<string, number | undefined>();

      const keyPool = Array.from({ length: 48 }, (_, i) => `k${i}`);
      let state = 0x85ebca6b;
      const nextRand = (): number => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
      };

      const removeOracleVertex = (k: string): boolean => {
        if (!oracleV.delete(k)) {
          return false;
        }
        for (const ek of [...oracleE.keys()]) {
          const sep = ek.indexOf('\u0000');
          const u = ek.slice(0, sep);
          const v = ek.slice(sep + 1);
          if (u === k || v === k) {
            oracleE.delete(ek);
          }
        }
        return true;
      };

      for (let step = 0; step < 2000; step++) {
        const op = nextRand() % 14;
        const u = keyPool[nextRand() % keyPool.length];
        const v = keyPool[nextRand() % keyPool.length];

        if (op <= 1) {
          const val = nextRand() % 5 === 0 ? undefined : nextRand() % 10_000;
          const actual = g.addVertex(u, val);
          const expected = !oracleV.has(u);
          if (expected) {
            oracleV.set(u, val);
          }
          expect(actual).toBe(expected);
        } else if (op <= 3) {
          const val = nextRand() % 5 === 0 ? undefined : nextRand() % 10_000;
          g.setVertex(u, val);
          oracleV.set(u, val);
        } else if (op <= 5) {
          const actual = g.removeVertex(u);
          const expected = removeOracleVertex(u);
          expect(actual).toBe(expected);
        } else if (op <= 8) {
          const w = nextRand() % 4 === 0 ? undefined : nextRand() % 10_000;
          const ek = undirectedEdgeKey(u, v);
          const actual = g.addEdge(u, v, w);
          const expected = !oracleE.has(ek);
          if (expected) {
            if (!oracleV.has(u)) {
              oracleV.set(u, undefined);
            }
            if (!oracleV.has(v)) {
              oracleV.set(v, undefined);
            }
            oracleE.set(ek, w);
          }
          expect(actual).toBe(expected);
        } else if (op <= 10) {
          const w = nextRand() % 4 === 0 ? undefined : nextRand() % 10_000;
          const ek = undirectedEdgeKey(u, v);
          g.setEdge(u, v, w);
          if (!oracleV.has(u)) {
            oracleV.set(u, undefined);
          }
          if (!oracleV.has(v)) {
            oracleV.set(v, undefined);
          }
          oracleE.set(ek, w);
        } else if (op <= 12) {
          const ek = undirectedEdgeKey(u, v);
          const actual = g.removeEdge(u, v);
          const expected = oracleE.delete(ek);
          expect(actual).toBe(expected);
        } else if (step % 25 === 0) {
          g.trim();
        } else if (step % 400 === 0) {
          g.clear();
          oracleV.clear();
          oracleE.clear();
        }

        if (step % 25 === 0) {
          assertGraphInvariants(
            g as Graph<string, number, number>,
            oracleV,
            oracleE
          );
        }
      }

      assertGraphInvariants(
        g as Graph<string, number, number>,
        oracleV,
        oracleE
      );

      const cloned = g.clone();
      assertGraphInvariants(
        cloned as Graph<string, number, number>,
        oracleV,
        oracleE
      );

      const copied = new Graph<string, number | undefined, number | undefined>();
      copied.copyFrom(g);
      assertGraphInvariants(
        copied as Graph<string, number, number>,
        oracleV,
        oracleE
      );
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlyUndirectedGraph<string, number, string> =
        new Graph<string, number, string>();

      // @ts-expect-error addVertex is absent on readonly view
      ro.addVertex('a', 1);
      // @ts-expect-error setVertex is absent on readonly view
      ro.setVertex('a', 1);
      // @ts-expect-error removeVertex is absent on readonly view
      ro.removeVertex('a');
      // @ts-expect-error addEdge is absent on readonly view
      ro.addEdge('a', 'b', 'w');
      // @ts-expect-error setEdge is absent on readonly view
      ro.setEdge('a', 'b', 'w');
      // @ts-expect-error removeEdge is absent on readonly view
      ro.removeEdge('a', 'b');
      // @ts-expect-error clear is absent on readonly view
      ro.clear();
      // @ts-expect-error trim is absent on readonly view
      ro.trim();

      const g = new Graph<string, number, boolean>();
      // @ts-expect-error vertex key must be string
      g.addVertex(123, 1);
      // @ts-expect-error vertex payload must be number
      g.setVertex('a', 'wrong');
      // @ts-expect-error edge payload must be boolean
      g.setEdge('a', 'b', 42);
      // @ts-expect-error undirected Graph does not expose inDegree
      g.inDegree('a');
      // @ts-expect-error undirected Graph does not expose transpose
      g.transpose();
      // @ts-expect-error copyFrom requires matching generic parameters
      g.copyFrom(new Graph<string, string, boolean>());
    };

    it('satisfies IReadonlyGraph / IGraph / IReadonlyUndirectedGraph / IUndirectedGraph / IExtendable hierarchy', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<Graph<string, number, boolean>>().toExtend<
        IUndirectedGraph<string, number, boolean>
      >();
      expectTypeOf<Graph<string, number, boolean>>().toExtend<
        IReadonlyUndirectedGraph<string, number, boolean>
      >();
      expectTypeOf<Graph<string, number, boolean>>().toExtend<
        IGraph<string, number, boolean>
      >();
      expectTypeOf<Graph<string, number, boolean>>().toExtend<
        IReadonlyGraph<string, number, boolean>
      >();
      expectTypeOf<Graph<string, number, boolean>>().toExtend<
        IExtendable<readonly [string, string] | readonly [string, string, boolean]>
      >();
    });
  });
});