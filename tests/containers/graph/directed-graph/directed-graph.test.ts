// tests/containers/graph/directed-graph/directed-graph.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import type { IExtendable } from '../../../../src';
import { DirectedGraph } from '../../../../src';
import type {
  IDirectedGraph,
  IDirectedGraphOptions,
  IGraph,
  IReadonlyDirectedGraph,
  IReadonlyGraph
} from '../../../../src';

const NIL = -1;
const V_SHIFT = 2;
const V_FIRST_OUT = 0;
const V_FIRST_IN = 1;
const V_OUT_DEGREE = 2;
const V_IN_DEGREE = 3;

const E_STRIDE = 6;
const E_FROM = 0;
const E_TO = 1;
const E_NEXT_OUT = 2;
const E_PREV_OUT = 3;
const E_NEXT_IN = 4;
const E_PREV_IN = 5;

interface DirectedGraphInternalView<K, V, E> {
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

function edgeKey(u: string, v: string): string {
  return `${u}\u0000${v}`;
}

function assertDirectedGraphInvariants(
  graph: DirectedGraph<string, number, number>,
  oracleVertices: Map<string, number | undefined>,
  oracleEdges: Map<string, number | undefined>
): void {
  const internal = graph as unknown as DirectedGraphInternalView<
    string,
    number,
    number
  >;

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

  // 1. Live vertices, _keyToId bijection, and doubly-linked out/in lists
  const liveVertexIds = new Set<number>();
  const outVisitedEdges = new Set<number>();
  const inVisitedEdges = new Set<number>();

  for (let vId = 0; vId < internal._vBumpEnd; vId++) {
    const vBase = vId << V_SHIFT;
    const outDeg = vTopo[vBase + V_OUT_DEGREE];
    const inDeg = vTopo[vBase + V_IN_DEGREE];

    if (outDeg < 0) {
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

    // Walk outgoing doubly-linked list
    let prevOut = NIL;
    let curOut = vTopo[vBase + V_FIRST_OUT];
    let countedOut = 0;
    while (curOut !== NIL) {
      if (outVisitedEdges.has(curOut)) {
        failCheck(`Cycle or duplicate edge ${curOut} in out-list of ${k}`);
      }
      outVisitedEdges.add(curOut);
      const eBase = curOut * E_STRIDE;
      if (eTopo[eBase + E_FROM] !== vId) {
        failCheck(`Edge ${curOut} in out-list of ${vId} has from=${eTopo[eBase + E_FROM]}`);
      }
      if (eTopo[eBase + E_PREV_OUT] !== prevOut) {
        failCheck(
          `Edge ${curOut} prevOut mismatch: ${eTopo[eBase + E_PREV_OUT]} !== ${prevOut}`
        );
      }
      prevOut = curOut;
      curOut = eTopo[eBase + E_NEXT_OUT];
      countedOut++;
    }
    if (countedOut !== outDeg) {
      failCheck(`Vertex '${k}' outDegree=${outDeg} !== actual=${countedOut}`);
    }

    // Walk incoming doubly-linked list
    let prevIn = NIL;
    let curIn = vTopo[vBase + V_FIRST_IN];
    let countedIn = 0;
    while (curIn !== NIL) {
      if (inVisitedEdges.has(curIn)) {
        failCheck(`Cycle or duplicate edge ${curIn} in in-list of ${k}`);
      }
      inVisitedEdges.add(curIn);
      const eBase = curIn * E_STRIDE;
      if (eTopo[eBase + E_TO] !== vId) {
        failCheck(`Edge ${curIn} in in-list of ${vId} has to=${eTopo[eBase + E_TO]}`);
      }
      if (eTopo[eBase + E_PREV_IN] !== prevIn) {
        failCheck(
          `Edge ${curIn} prevIn mismatch: ${eTopo[eBase + E_PREV_IN]} !== ${prevIn}`
        );
      }
      prevIn = curIn;
      curIn = eTopo[eBase + E_NEXT_IN];
      countedIn++;
    }
    if (countedIn !== inDeg) {
      failCheck(`Vertex '${k}' inDegree=${inDeg} !== actual=${countedIn}`);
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
  if (
    outVisitedEdges.size !== oracleEdges.size ||
    inVisitedEdges.size !== oracleEdges.size
  ) {
    failCheck(
      `Visited edge mismatch: out=${outVisitedEdges.size}, in=${inVisitedEdges.size}, oracle=${oracleEdges.size}`
    );
  }

  // 2. Verify vertex freeList integrity & GC clearing
  const freeVertexIds = new Set<number>();
  let vf = internal._vFreeHead;
  while (vf !== NIL) {
    if (freeVertexIds.has(vf) || liveVertexIds.has(vf)) {
      failCheck(`Corrupted vertex freeList slot ${vf}`);
    }
    freeVertexIds.add(vf);
    const base = vf << V_SHIFT;
    if (
      vTopo[base + V_FIRST_IN] !== NIL ||
      vTopo[base + V_OUT_DEGREE] !== NIL ||
      vTopo[base + V_IN_DEGREE] !== NIL ||
      keys[vf] !== undefined ||
      (values !== null && values[vf] !== undefined)
    ) {
      failCheck(`Pooled vertex slot ${vf} was not cleared`);
    }
    vf = vTopo[base + V_FIRST_OUT];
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

  // 3. Verify live edges and edge freeList integrity
  const liveEdgeIds = new Set<number>();
  for (let eId = 0; eId < internal._eBumpEnd; eId++) {
    const eBase = eId * E_STRIDE;
    const fromId = eTopo[eBase + E_FROM];
    if (fromId === NIL) {
      continue;
    }
    liveEdgeIds.add(eId);
    const toId = eTopo[eBase + E_TO];
    if (!liveVertexIds.has(fromId) || !liveVertexIds.has(toId)) {
      failCheck(`Edge ${eId} connects dead vertices (${fromId} -> ${toId})`);
    }
    if (!outVisitedEdges.has(eId) || !inVisitedEdges.has(eId)) {
      failCheck(`Live edge ${eId} missing from adjacency lists`);
    }
    const ek = edgeKey(keys[fromId] as string, keys[toId] as string);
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

  const freeEdgeIds = new Set<number>();
  let ef = internal._eFreeHead;
  while (ef !== NIL) {
    if (freeEdgeIds.has(ef) || liveEdgeIds.has(ef)) {
      failCheck(`Corrupted edge freeList slot ${ef}`);
    }
    freeEdgeIds.add(ef);
    const eBase = ef * E_STRIDE;
    if (
      eTopo[eBase + E_FROM] !== NIL ||
      eTopo[eBase + E_TO] !== NIL ||
      eTopo[eBase + E_PREV_OUT] !== NIL ||
      eTopo[eBase + E_NEXT_IN] !== NIL ||
      eTopo[eBase + E_PREV_IN] !== NIL ||
      (edgeData !== null && edgeData[ef] !== undefined)
    ) {
      failCheck(`Pooled edge slot ${ef} was not cleared`);
    }
    ef = eTopo[eBase + E_NEXT_OUT];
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

  // 4. Black-box lookup verification against oracle
  for (const [k, v] of oracleVertices) {
    if (!graph.hasVertex(k) || graph.getVertex(k) !== v) {
      failCheck(`hasVertex/getVertex mismatch for '${k}'`);
    }
  }
  for (const [ek, w] of oracleEdges) {
    const sep = ek.indexOf('\u0000');
    const u = ek.slice(0, sep);
    const v = ek.slice(sep + 1);
    if (!graph.hasEdge(u, v) || graph.getEdge(u, v) !== w) {
      failCheck(`hasEdge/getEdge mismatch for '${u}' -> '${v}'`);
    }
  }
}

describe('DirectedGraph', () => {
  describe('Initialization, option validation, factories, and type guards', () => {
    it('initializes empty directed graph with lazy payload arrays', () => {
      const g = new DirectedGraph<string, number, string>();
      const internal = g as unknown as DirectedGraphInternalView<
        string,
        number,
        string
      >;

      expect(g.vertexCount).toBe(0);
      expect(g.edgeCount).toBe(0);
      expect(g.vertexCapacity).toBe(0);
      expect(g.edgeCapacity).toBe(0);
      expect(g.isEmpty).toBe(true);
      expect(g.isDirected).toBe(true);
      expect(internal._values).toBeNull();
      expect(internal._edgeData).toBeNull();

      expect(g.hasVertex('missing')).toBe(false);
      expect(g.getVertex('missing')).toBeUndefined();
      expect(g.hasEdge('a', 'b')).toBe(false);
      expect(g.getEdge('a', 'b')).toBeUndefined();
      expect(g.degree('missing')).toBe(0);
      expect(g.inDegree('missing')).toBe(0);
      expect(g.outDegree('missing')).toBe(0);
      expect(g.removeVertex('missing')).toBe(false);
      expect(g.removeEdge('a', 'b')).toBe(false);
      expect(g.toArray()).toEqual([]);
      expect(g.edgesToArray()).toEqual([]);
      expect(g.toJSON()).toEqual({
        directed: true,
        vertices: [],
        edges: []
      });
      expect(g.valueOf()).toEqual([]);
      expect(g.toString()).toBe('DirectedGraph(0, 0) {}');
      expect(Object.prototype.toString.call(g)).toBe('[object DirectedGraph]');
    });

    it('validates initial capacities and ensureCapacity bounds strictly', () => {
      expect(() => new DirectedGraph({ initialVertexCapacity: -1 })).toThrow(
        RangeError
      );
      expect(() => new DirectedGraph({ initialVertexCapacity: 1.5 })).toThrow(
        RangeError
      );
      expect(
        () => new DirectedGraph({ initialVertexCapacity: Number.NaN })
      ).toThrow(RangeError);
      expect(
        () => new DirectedGraph({ initialVertexCapacity: 0x10000000 })
      ).toThrow(RangeError);

      expect(() => new DirectedGraph({ initialEdgeCapacity: -1 })).toThrow(
        RangeError
      );
      expect(() => new DirectedGraph({ initialEdgeCapacity: 2.25 })).toThrow(
        RangeError
      );
      expect(
        () => new DirectedGraph({ initialEdgeCapacity: 0x0aaaaaab })
      ).toThrow(RangeError);
      expect(
        () =>
          new DirectedGraph({
            initialEdgeCapacity: '8' as unknown as number
          })
      ).toThrow(RangeError);

      const g = new DirectedGraph<string>({
        initialVertexCapacity: 12,
        initialEdgeCapacity: 24
      });
      expect(g.vertexCapacity).toBe(12);
      expect(g.edgeCapacity).toBe(24);
      expect(g.vertexCount).toBe(0);
      expect(g.edgeCount).toBe(0);

      expect(() => g.ensureCapacity(-1, 0)).toThrow(RangeError);
      expect(() => g.ensureCapacity(0, -1)).toThrow(RangeError);
      expect(() => g.ensureCapacity(0x10000000, 0)).toThrow(RangeError);
      expect(() => g.ensureCapacity(0, 0x0aaaaaab)).toThrow(RangeError);

      expect(g.ensureCapacity(32, 64)).toBe(g);
      expect(g.vertexCapacity).toBe(32);
      expect(g.edgeCapacity).toBe(64);
      // Lower capacity calls are no-ops
      expect(g.ensureCapacity(8, 8)).toBe(g);
      expect(g.vertexCapacity).toBe(32);
      expect(g.edgeCapacity).toBe(64);
    });

    it('constructs via iterable edges and DirectedGraph.from()', () => {
      const opts: IDirectedGraphOptions = {
        initialVertexCapacity: 8,
        initialEdgeCapacity: 8
      };
      const edges: [string, string, number][] = [
        ['A', 'B', 1],
        ['B', 'C', 2],
        ['A', 'B', 10]
      ];

      const g = new DirectedGraph<string, void, number>(opts, edges);
      expect(g.vertexCount).toBe(3);
      expect(g.edgeCount).toBe(2);
      expect(g.getEdge('A', 'B')).toBe(10);
      expect(g.getEdge('B', 'C')).toBe(2);
      expect(g.hasEdge('B', 'A')).toBe(false);

      const clonedViaFrom = DirectedGraph.from(g);
      expect(clonedViaFrom).not.toBe(g);
      expect(clonedViaFrom.edgesToArray()).toEqual(g.edgesToArray());

      const rebuiltViaFrom = DirectedGraph.from(g, {
        initialVertexCapacity: 16,
        initialEdgeCapacity: 16
      });
      expect(rebuiltViaFrom).not.toBe(g);
      expect(rebuiltViaFrom.vertexCapacity).toBe(16);
      expect(rebuiltViaFrom.edgeCapacity).toBe(16);
      expect(rebuiltViaFrom.edgesToArray()).toEqual(g.edgesToArray());

      const unweighted = DirectedGraph.from<string>([
        ['x', 'y'],
        ['y', 'z']
      ]);
      expect(unweighted.vertexCount).toBe(3);
      expect(unweighted.edgeCount).toBe(2);
      expect(unweighted.getEdge('x', 'y')).toBeUndefined();
    });

    it('identifies instances via isDirectedGraph() and formats strings/JSON/inspect', () => {
      const g = new DirectedGraph<string, string, number>();
      expect(g.toString()).toBe('DirectedGraph(0, 0) {}');

      g.setVertex('A', 'alpha').setVertex('B', 'beta').setEdge('A', 'B', 7);
      expect(g.toString()).toBe("DirectedGraph(2, 1) { 'A' -> 'B' (7) }");

      const inspectFn = (g as unknown as Record<symbol, () => string>)[
        Symbol.for('nodejs.util.inspect.custom')
        ];
      expect(inspectFn.call(g)).toBe(g.toString());
      expect(g.toJSON()).toEqual({
        directed: true,
        vertices: [
          ['A', 'alpha'],
          ['B', 'beta']
        ],
        edges: [['A', 'B', 7]]
      });
      expect(g.valueOf()).toEqual(['A', 'B']);

      // Isolated vertices toString
      const isolated = new DirectedGraph<number>();
      isolated.addVertex(1);
      isolated.addVertex(2);
      expect(isolated.toString()).toBe('DirectedGraph(2, 0) { 1, 2 }');

      expect(DirectedGraph.isDirectedGraph(g)).toBe(true);
      expect(DirectedGraph.isDirectedGraph(null)).toBe(false);
      expect(DirectedGraph.isDirectedGraph(undefined)).toBe(false);
      expect(DirectedGraph.isDirectedGraph(42)).toBe(false);
      expect(DirectedGraph.isDirectedGraph({})).toBe(false);
      expect(DirectedGraph.isDirectedGraph({ _isDirectedGraph: false })).toBe(
        false
      );
    });
  });

  describe('Vertex & edge mutations, lazy payloads, self-loops, and SameValueZero', () => {
    it('distinguishes non-overwriting add* (boolean) from upserting set* (this)', () => {
      const g = new DirectedGraph<string, number, number>();

      expect(g.addVertex('A', 1)).toBe(true);
      expect(g.addVertex('A', 99)).toBe(false);
      expect(g.getVertex('A')).toBe(1);

      expect(g.setVertex('A', 10)).toBe(g);
      expect(g.setVertex('B', 20)).toBe(g);
      expect(g.getVertex('A')).toBe(10);
      expect(g.getVertex('B')).toBe(20);

      // addEdge auto-creates missing vertices and does not overwrite existing edge data
      expect(g.addEdge('B', 'C', 5)).toBe(true);
      expect(g.hasVertex('C')).toBe(true);
      expect(g.getVertex('C')).toBeUndefined();
      expect(g.addEdge('B', 'C', 999)).toBe(false);
      expect(g.getEdge('B', 'C')).toBe(5);

      // setEdge auto-creates missing vertices and upserts existing edge data
      expect(g.setEdge('B', 'C', 50)).toBe(g);
      expect(g.getEdge('B', 'C')).toBe(50);
      expect(g.setEdge('C', 'D', 75)).toBe(g);
      expect(g.hasVertex('D')).toBe(true);
      expect(g.edgeCount).toBe(2);
      expect(g.vertexCount).toBe(4);

      // Asymmetric directed lookups
      expect(g.hasEdge('C', 'B')).toBe(false);
      expect(g.getEdge('C', 'B')).toBeUndefined();
      expect(g.removeEdge('C', 'B')).toBe(false);
      expect(g.removeEdge('missing', 'B')).toBe(false);
      expect(g.removeEdge('B', 'missing')).toBe(false);
    });

    it('keeps _values and _edgeData null until non-undefined payloads are written', () => {
      const g = new DirectedGraph<string, number | undefined, number | undefined>();
      const internal = g as unknown as DirectedGraphInternalView<
        string,
        number | undefined,
        number | undefined
      >;

      g.addVertex('A');
      g.addVertex('B', undefined);
      g.addEdge('A', 'B');
      g.setEdge('B', 'C', undefined);

      expect(internal._values).toBeNull();
      expect(internal._edgeData).toBeNull();
      expect(g.getVertex('A')).toBeUndefined();
      expect(g.getEdge('A', 'B')).toBeUndefined();

      g.setVertex('A', 42);
      expect(internal._values).not.toBeNull();
      expect(internal._edgeData).toBeNull();
      expect(g.getVertex('A')).toBe(42);

      g.setEdge('A', 'B', 7);
      expect(internal._edgeData).not.toBeNull();
      expect(g.getEdge('A', 'B')).toBe(7);

      // Overwriting with undefined clears stored values without error
      g.setVertex('A', undefined);
      g.setEdge('A', 'B', undefined);
      expect(g.getVertex('A')).toBeUndefined();
      expect(g.getEdge('A', 'B')).toBeUndefined();
    });

    it('handles self-loops cleanly in degrees, lookups, edge removal, and vertex removal', () => {
      const g = new DirectedGraph<string, void, number>();

      expect(g.addEdge('A', 'A', 1)).toBe(true);
      expect(g.addEdge('A', 'A', 2)).toBe(false);
      expect(g.vertexCount).toBe(1);
      expect(g.edgeCount).toBe(1);
      expect(g.outDegree('A')).toBe(1);
      expect(g.inDegree('A')).toBe(1);
      expect(g.degree('A')).toBe(2);
      expect(g.getEdge('A', 'A')).toBe(1);

      g.setEdge('A', 'A', 99);
      expect(g.getEdge('A', 'A')).toBe(99);

      g.addEdge('A', 'B', 10);
      g.addEdge('C', 'A', 20);
      expect(g.outDegree('A')).toBe(2);
      expect(g.inDegree('A')).toBe(2);
      expect(g.degree('A')).toBe(4);

      // removeVertex('A') unlinks self-loop once without double-free
      expect(g.removeVertex('A')).toBe(true);
      expect(g.vertexCount).toBe(2);
      expect(g.edgeCount).toBe(0);
      expect(g.outDegree('C')).toBe(0);
      expect(g.inDegree('B')).toBe(0);
      expect(g.hasEdge('A', 'A')).toBe(false);

      // Standalone self-loop removeEdge
      expect(g.addEdge('X', 'X', 5)).toBe(true);
      expect(g.removeEdge('X', 'X')).toBe(true);
      expect(g.edgeCount).toBe(0);
      expect(g.outDegree('X')).toBe(0);
      expect(g.inDegree('X')).toBe(0);
    });

    it('respects SameValueZero for NaN, -0/+0, object keys, and prototype-named keys', () => {
      const g = new DirectedGraph<unknown, string, number>();
      const objA = { id: 1 };
      const objB = { id: 2 };

      // NaN self-loop creates exactly 1 vertex, not 2
      expect(g.addEdge(Number.NaN, Number.NaN, 11)).toBe(true);
      expect(g.vertexCount).toBe(1);
      expect(g.edgeCount).toBe(1);
      expect(g.hasVertex(Number.NaN)).toBe(true);
      expect(g.hasEdge(Number.NaN, Number.NaN)).toBe(true);
      expect(g.getEdge(Number.NaN, Number.NaN)).toBe(11);
      expect(g.addEdge(Number.NaN, Number.NaN, 22)).toBe(false);
      expect(g.setEdge(Number.NaN, Number.NaN, 33)).toBe(g);
      expect(g.getEdge(Number.NaN, Number.NaN)).toBe(33);

      // -0 normalizes to +0 (matching native Map)
      expect(g.addVertex(-0, 'zero')).toBe(true);
      expect(g.hasVertex(+0)).toBe(true);
      expect(g.addVertex(+0, 'dup')).toBe(false);
      expect(g.getVertex(-0)).toBe('zero');
      expect(g.addEdge(-0, +0, 5)).toBe(true);
      expect(g.edgeCount).toBe(2);
      const arr = g.toArray();
      const zeroItem = arr.find((x) => x === 0);
      expect(Object.is(zeroItem, +0)).toBe(true);

      // Object & prototype-named keys
      g.setEdge(objA, objB, 7)
        .setEdge('__proto__', 'constructor', 8)
        .setVertex('toString', 'fn');
      expect(g.getEdge(objA, objB)).toBe(7);
      expect(g.getEdge('__proto__', 'constructor')).toBe(8);
      expect(g.getVertex('toString')).toBe('fn');
    });

    it('chooses shorter adjacency list in _findEdge and supports extendVertices/extendVertexEntries', () => {
      const g = new DirectedGraph<string, number, number>();
      // Create a high-out-degree hub 'HUB' -> 'T0'..'T29' and low-in-degree 'T5'
      for (let i = 0; i < 30; i++) {
        g.addEdge('HUB', `T${i}`, i);
      }
      // Also create a high-in-degree sink 'SINK' <- 'S0'..'S29'
      for (let i = 0; i < 30; i++) {
        g.addEdge(`S${i}`, 'SINK', i * 10);
      }

      expect(g.outDegree('HUB')).toBe(30);
      expect(g.inDegree('T5')).toBe(1);
      expect(g.getEdge('HUB', 'T5')).toBe(5);

      expect(g.inDegree('SINK')).toBe(30);
      expect(g.outDegree('S7')).toBe(1);
      expect(g.getEdge('S7', 'SINK')).toBe(70);

      expect(g.extendVertices(['V1', 'V2', 'HUB'])).toBe(g);
      expect(g.hasVertex('V1')).toBe(true);
      expect(g.hasVertex('V2')).toBe(true);
      expect(g.extendVertexEntries([['V1', 100], ['V3', 300]])).toBe(g);
      expect(g.getVertex('V1')).toBe(100);
      expect(g.getVertex('V3')).toBe(300);
    });
  });

  describe('clear(), trim(), clone(), copyFrom(), and transpose()', () => {
    it('compacts fragmented pools on trim() and resets buffers when empty', () => {
      const g = new DirectedGraph<string, number, number>();
      const internal = g as unknown as DirectedGraphInternalView<
        string,
        number,
        number
      >;

      for (let i = 0; i < 40; i++) {
        g.setVertex(`v${i}`, i);
      }
      for (let i = 0; i < 39; i++) {
        g.setEdge(`v${i}`, `v${i + 1}`, i * 2);
      }

      // Fragment both vertex and edge pools
      for (let i = 0; i < 25; i += 2) {
        g.removeVertex(`v${i}`);
      }
      g.removeEdge('v27', 'v28');

      const expectedVertices = g.vertexCount;
      const expectedEdges = g.edgeCount;
      const expectedEdgeSnapshot = g.edgesToArray();

      expect(internal._vFreeCount).toBeGreaterThan(0);
      expect(internal._eFreeCount).toBeGreaterThan(0);

      expect(g.trim()).toBe(g);
      expect(g.vertexCount).toBe(expectedVertices);
      expect(g.edgeCount).toBe(expectedEdges);
      expect(internal._vFreeCount).toBe(0);
      expect(internal._eFreeCount).toBe(0);
      expect(internal._vBumpEnd).toBe(expectedVertices);
      expect(internal._eBumpEnd).toBe(expectedEdges);
      expect(g.vertexCapacity).toBe(expectedVertices);
      expect(g.edgeCapacity).toBe(expectedEdges);

      for (const [u, v, w] of expectedEdgeSnapshot) {
        expect(g.getEdge(u, v)).toBe(w);
      }

      // Dense trim shrinks excess capacity without freeList holes
      const prealloc = new DirectedGraph<string>({
        initialVertexCapacity: 64,
        initialEdgeCapacity: 64
      });
      prealloc.addVertex('solo');
      expect(prealloc.trim()).toBe(prealloc);
      expect(prealloc.vertexCapacity).toBe(1);
      expect(prealloc.edgeCapacity).toBe(0);
      expect(prealloc.hasVertex('solo')).toBe(true);

      // clear() retains capacity, trim() releases empty buffers
      expect(g.clear()).toBe(g);
      expect(g.vertexCount).toBe(0);
      expect(g.edgeCount).toBe(0);
      expect(g.vertexCapacity).toBe(expectedVertices);
      expect(g.trim()).toBe(g);
      expect(g.vertexCapacity).toBe(0);
      expect(g.edgeCapacity).toBe(0);
      expect(internal._values).toBeNull();
      expect(internal._edgeData).toBeNull();

      // Re-grow after empty trim
      g.setEdge('rebornA', 'rebornB', 123);
      expect(g.getEdge('rebornA', 'rebornB')).toBe(123);
    });

    it('clone() and copyFrom() isolate buffers across dense, fragmented, and empty sources', () => {
      const origin = new DirectedGraph<string, number, number>();
      origin
        .setVertex('A', 1)
        .setVertex('B', 2)
        .setVertex('C', 3)
        .setVertex('D', 4)
        .setEdge('A', 'B', 10)
        .setEdge('B', 'C', 20)
        .setEdge('C', 'D', 30)
        .setEdge('A', 'A', 99);

      origin.removeVertex('B'); // creates holes

      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      expect(cloned.vertexCount).toBe(3);
      expect(cloned.edgeCount).toBe(2);
      expect(cloned.getVertex('A')).toBe(1);
      expect(cloned.getEdge('C', 'D')).toBe(30);
      expect(cloned.getEdge('A', 'A')).toBe(99);

      cloned.setEdge('C', 'A', 77).removeVertex('D');
      expect(origin.hasVertex('D')).toBe(true);
      expect(origin.hasEdge('C', 'A')).toBe(false);

      // Self copyFrom
      expect(origin.copyFrom(origin)).toBe(origin);

      // Copy fragmented into larger pre-populated destination
      const dst = new DirectedGraph<string, number, number>({
        initialVertexCapacity: 32,
        initialEdgeCapacity: 32
      });
      dst.setEdge('STALE1', 'STALE2', 999);
      expect(dst.copyFrom(origin)).toBe(dst);
      expect(dst.hasVertex('STALE1')).toBe(false);
      expect(dst.getVertex('C')).toBe(3);
      expect(dst.getEdge('C', 'D')).toBe(30);

      // Copy dense source (fast path)
      const dense = new DirectedGraph<string, number, number>();
      dense.setVertex('X', 5).setEdge('X', 'Y', 15);
      expect(dst.copyFrom(dense)).toBe(dst);
      expect(dst.vertexCount).toBe(2);
      expect(dst.edgeCount).toBe(1);
      expect(dst.getEdge('X', 'Y')).toBe(15);

      // Copy empty source
      const empty = new DirectedGraph<string, number, number>();
      expect(dst.copyFrom(empty)).toBe(dst);
      expect(dst.isEmpty).toBe(true);
      expect(dst.edgeCount).toBe(0);

      // Invalid source throws TypeError
      expect(() =>
        dst.copyFrom({} as unknown as DirectedGraph<string, number, number>)
      ).toThrow(TypeError);
    });

    it('transpose() reverses all edges on empty, dense, and fragmented graphs', () => {
      const empty = new DirectedGraph<string, number, number>();
      const emptyT = empty.transpose();
      expect(emptyT).not.toBe(empty);
      expect(emptyT.isEmpty).toBe(true);

      const g = new DirectedGraph<string, number, number>();
      g.setVertex('A', 1)
        .setVertex('B', 2)
        .setVertex('C', 3)
        .setVertex('ISO', 4)
        .setEdge('A', 'B', 10)
        .setEdge('B', 'C', 20)
        .setEdge('A', 'A', 5);
      g.removeVertex('B'); // create holes before transpose
      g.setEdge('A', 'C', 30);

      const t = g.transpose();
      expect(t).not.toBe(g);
      expect(t.vertexCount).toBe(3);
      expect(t.edgeCount).toBe(2);
      expect(t.getVertex('A')).toBe(1);
      expect(t.getVertex('C')).toBe(3);
      expect(t.getVertex('ISO')).toBe(4);
      expect(t.hasEdge('C', 'A')).toBe(true);
      expect(t.getEdge('C', 'A')).toBe(30);
      expect(t.hasEdge('A', 'C')).toBe(false);
      expect(t.getEdge('A', 'A')).toBe(5);

      // Transposing twice preserves edge directions
      const tt = t.transpose();
      expect(tt.getEdge('A', 'C')).toBe(30);
      expect(tt.hasEdge('C', 'A')).toBe(false);
    });
  });

  describe('Randomized reference oracle churn (xorshift32)', () => {
    it('maintains all pool, doubly-linked list, and payload invariants across 2,000 mixed operations', () => {
      const g = new DirectedGraph<string, number | undefined, number | undefined>();
      const oracleV = new Map<string, number | undefined>();
      const oracleE = new Map<string, number | undefined>();

      const keyPool = Array.from({ length: 48 }, (_, i) => `k${i}`);
      let state = 0x9e3779b9;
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
          const ek = edgeKey(u, v);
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
          const ek = edgeKey(u, v);
          g.setEdge(u, v, w);
          if (!oracleV.has(u)) {
            oracleV.set(u, undefined);
          }
          if (!oracleV.has(v)) {
            oracleV.set(v, undefined);
          }
          oracleE.set(ek, w);
        } else if (op <= 12) {
          const ek = edgeKey(u, v);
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
          assertDirectedGraphInvariants(
            g as DirectedGraph<string, number, number>,
            oracleV,
            oracleE
          );
        }
      }

      assertDirectedGraphInvariants(
        g as DirectedGraph<string, number, number>,
        oracleV,
        oracleE
      );

      const cloned = g.clone();
      assertDirectedGraphInvariants(
        cloned as DirectedGraph<string, number, number>,
        oracleV,
        oracleE
      );

      const copied = new DirectedGraph<string, number | undefined, number | undefined>();
      copied.copyFrom(g);
      assertDirectedGraphInvariants(
        copied as DirectedGraph<string, number, number>,
        oracleV,
        oracleE
      );
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlyDirectedGraph<string, number, string> =
        new DirectedGraph<string, number, string>();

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

      const g = new DirectedGraph<string, number, boolean>();
      // @ts-expect-error vertex key must be string
      g.addVertex(123, 1);
      // @ts-expect-error vertex payload must be number
      g.setVertex('a', 'wrong');
      // @ts-expect-error edge payload must be boolean
      g.setEdge('a', 'b', 42);
      // @ts-expect-error copyFrom requires matching generic parameters
      g.copyFrom(new DirectedGraph<string, string, boolean>());
    };

    it('satisfies IReadonlyGraph / IGraph / IReadonlyDirectedGraph / IDirectedGraph / IExtendable hierarchy', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<DirectedGraph<string, number, boolean>>().toExtend<
        IDirectedGraph<string, number, boolean>
      >();
      expectTypeOf<DirectedGraph<string, number, boolean>>().toExtend<
        IReadonlyDirectedGraph<string, number, boolean>
      >();
      expectTypeOf<DirectedGraph<string, number, boolean>>().toExtend<
        IGraph<string, number, boolean>
      >();
      expectTypeOf<DirectedGraph<string, number, boolean>>().toExtend<
        IReadonlyGraph<string, number, boolean>
      >();
      expectTypeOf<DirectedGraph<string, number, boolean>>().toExtend<
        IExtendable<readonly [string, string] | readonly [string, string, boolean]>
      >();
    });
  });
});