// benchmarks/directed-graph.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DirectedGraph } from 'jsus-store/directed-graph';
import { defineCase, runSuite } from './_shared/runner.js';

const MEDIUM_V = 4_096;
const LARGE_V = 65_536;
const LOOKUP_OPS = 10_000;
const NEIGHBOR_QUERIES = 1_000;
const CHURN_OPS = 1_000;
const CHURN_POOL = 4_096;
const CHURN_WINDOW = 2_048;

const EDGE_OFFSETS = [1, 13, 137, 1021] as const;

interface NaiveGraphNode<K, V, E> {
  readonly key: K;
  value: V | undefined;
  readonly out: Map<NaiveGraphNode<K, V, E>, E>;
  readonly inSet: Set<NaiveGraphNode<K, V, E>>;
}

/**
 * Classic JS OOP object-wrapper directed graph baseline.
 * Maintains per-node `Map` (out) and `Set` (in) for O(deg) vertex removal.
 */
class NaiveObjectDirectedGraph<K, V, E> {
  private readonly _nodes = new Map<K, NaiveGraphNode<K, V, E>>();
  private _edgeCount = 0;

  get vertexCount(): number {
    return this._nodes.size;
  }

  get edgeCount(): number {
    return this._edgeCount;
  }

  addEdge(from: K, to: K, data: E): boolean {
    let u = this._nodes.get(from);
    if (u === undefined) {
      u = { key: from, value: undefined, out: new Map(), inSet: new Set() };
      this._nodes.set(from, u);
    }
    let v = from === to ? u : this._nodes.get(to);
    if (v === undefined) {
      v = { key: to, value: undefined, out: new Map(), inSet: new Set() };
      this._nodes.set(to, v);
    }
    if (u.out.has(v)) {
      return false;
    }
    u.out.set(v, data);
    v.inSet.add(u);
    this._edgeCount++;
    return true;
  }

  getEdge(from: K, to: K): E | undefined {
    const u = this._nodes.get(from);
    if (u === undefined) return undefined;
    const v = from === to ? u : this._nodes.get(to);
    if (v === undefined) return undefined;
    return u.out.get(v);
  }

  removeVertex(key: K): boolean {
    const node = this._nodes.get(key);
    if (node === undefined) return false;
    for (const target of node.out.keys()) {
      if (target !== node) {
        target.inSet.delete(node);
      }
      this._edgeCount--;
    }
    for (const src of node.inSet) {
      if (src !== node) {
        src.out.delete(node);
        this._edgeCount--;
      }
    }
    node.out.clear();
    node.inSet.clear();
    this._nodes.delete(key);
    return true;
  }

  sumOutNeighborWeights(key: K): number {
    const node = this._nodes.get(key);
    if (node === undefined) return 0;
    let count = 0;
    for (const target of node.out.keys()) {
      count += (target.key as string).length;
    }
    return count;
  }

  sumAllEdgeWeights(this: NaiveObjectDirectedGraph<K, V, number>): number {
    let sum = 0;
    for (const node of this._nodes.values()) {
      for (const w of node.out.values()) {
        sum += w;
      }
    }
    return sum;
  }
}

/**
 * Lean idiomatic JS directed graph baseline using nested Maps without node wrappers.
 */
class NestedMapDirectedGraph<K, V, E> {
  private readonly _out = new Map<K, Map<K, E>>();
  private readonly _in = new Map<K, Set<K>>();
  private readonly _values = new Map<K, V | undefined>();
  private _edgeCount = 0;

  get vertexCount(): number {
    return this._out.size;
  }

  get edgeCount(): number {
    return this._edgeCount;
  }

  addEdge(from: K, to: K, data: E): boolean {
    let fromOut = this._out.get(from);
    if (fromOut === undefined) {
      fromOut = new Map();
      this._out.set(from, fromOut);
      this._in.set(from, new Set());
      this._values.set(from, undefined);
    }
    if (!this._out.has(to)) {
      this._out.set(to, new Map());
      this._in.set(to, new Set());
      this._values.set(to, undefined);
    }
    if (fromOut.has(to)) {
      return false;
    }
    fromOut.set(to, data);
    this._in.get(to)!.add(from);
    this._edgeCount++;
    return true;
  }

  getEdge(from: K, to: K): E | undefined {
    const fromOut = this._out.get(from);
    return fromOut === undefined ? undefined : fromOut.get(to);
  }

  removeVertex(key: K): boolean {
    const outMap = this._out.get(key);
    if (outMap === undefined) return false;
    for (const target of outMap.keys()) {
      if (target !== key) {
        this._in.get(target)!.delete(key);
      }
      this._edgeCount--;
    }
    const inSet = this._in.get(key)!;
    for (const src of inSet) {
      if (src !== key) {
        this._out.get(src)!.delete(key);
        this._edgeCount--;
      }
    }
    this._out.delete(key);
    this._in.delete(key);
    this._values.delete(key);
    return true;
  }

  sumOutNeighborLengths(key: K): number {
    const outMap = this._out.get(key);
    if (outMap === undefined) return 0;
    let sum = 0;
    for (const target of outMap.keys()) {
      sum += (target as string).length;
    }
    return sum;
  }

  sumAllEdgeWeights(this: NestedMapDirectedGraph<K, V, number>): number {
    let sum = 0;
    for (const outMap of this._out.values()) {
      for (const w of outMap.values()) {
        sum += w;
      }
    }
    return sum;
  }
}

interface GraphDataset {
  readonly keys: string[];
  readonly edgeU: string[];
  readonly edgeV: string[];
  readonly edgeW: number[];
}

function createGraphDataset(vertexCount: number): GraphDataset {
  const keys = new Array<string>(vertexCount);
  for (let i = 0; i < vertexCount; i++) {
    keys[i] = `v_${i}`;
  }

  const edgeCount = vertexCount * EDGE_OFFSETS.length;
  const edgeU = new Array<string>(edgeCount);
  const edgeV = new Array<string>(edgeCount);
  const edgeW = new Array<number>(edgeCount);

  let write = 0;
  for (let i = 0; i < vertexCount; i++) {
    const u = keys[i];
    for (let k = 0; k < EDGE_OFFSETS.length; k++) {
      const targetIdx = (i + EDGE_OFFSETS[k]) % vertexCount;
      edgeU[write] = u;
      edgeV[write] = keys[targetIdx];
      edgeW[write] = (write & 1023) + 1;
      write++;
    }
  }

  return { keys, edgeU, edgeV, edgeW };
}

function createShuffledKeys(count: number): string[] {
  const keys = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    keys[i] = `v_${i}`;
  }
  let seed = 0xdeadbeef;
  for (let i = count - 1; i > 0; i--) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const j = (seed >>> 0) % (i + 1);
    const tmp = keys[i];
    keys[i] = keys[j];
    keys[j] = tmp;
  }
  return keys;
}

function createLookupPairs(
  keys: readonly string[],
  opCount: number
): { qU: string[]; qV: string[] } {
  const n = keys.length;
  const qU = new Array<string>(opCount);
  const qV = new Array<string>(opCount);
  let seed = 0x9e3779b9;

  for (let i = 0; i < opCount; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const uIdx = (seed >>> 0) % n;
    // 50% hit (one of EDGE_OFFSETS), 50% miss (+2 is never in EDGE_OFFSETS)
    const offset =
      (i & 1) === 0 ? EDGE_OFFSETS[i & 3] : 2;
    qU[i] = keys[uIdx];
    qV[i] = keys[(uIdx + offset) % n];
  }

  return { qU, qV };
}

function createNeighborQueries(
  keys: readonly string[],
  opCount: number
): string[] {
  const out = new Array<string>(opCount);
  let seed = 0x517cc1b7;
  for (let i = 0; i < opCount; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = keys[(seed >>> 0) % keys.length];
  }
  return out;
}

function fillDirectedGraph(
  ds: GraphDataset,
  prealloc = false
): DirectedGraph<string, void, number> {
  const g = prealloc
    ? new DirectedGraph<string, void, number>({
      initialVertexCapacity: ds.keys.length,
      initialEdgeCapacity: ds.edgeU.length
    })
    : new DirectedGraph<string, void, number>();
  const { edgeU, edgeV, edgeW } = ds;
  for (let i = 0; i < edgeU.length; i++) {
    g.addEdge(edgeU[i], edgeV[i], edgeW[i]);
  }
  return g;
}

function fillNaiveDirectedGraph(
  ds: GraphDataset
): NaiveObjectDirectedGraph<string, void, number> {
  const g = new NaiveObjectDirectedGraph<string, void, number>();
  const { edgeU, edgeV, edgeW } = ds;
  for (let i = 0; i < edgeU.length; i++) {
    g.addEdge(edgeU[i], edgeV[i], edgeW[i]);
  }
  return g;
}

function fillNestedMapDirectedGraph(
  ds: GraphDataset
): NestedMapDirectedGraph<string, void, number> {
  const g = new NestedMapDirectedGraph<string, void, number>();
  const { edgeU, edgeV, edgeW } = ds;
  for (let i = 0; i < edgeU.length; i++) {
    g.addEdge(edgeU[i], edgeV[i], edgeW[i]);
  }
  return g;
}

export async function runDirectedGraphBenchmarks(): Promise<void> {
  await runSuite({
    name: `DirectedGraph — Bulk Build & Memory (${MEDIUM_V} vertices, ${MEDIUM_V * 4} edges)`,
    cases: [
      defineCase({
        name: 'NaiveObjectDirectedGraph (Node wrapper + Map/Set): addEdge()',
        baseline: true,
        allocIterations: 3,
        setup: () => createGraphDataset(MEDIUM_V),
        fn(ds) {
          return fillNaiveDirectedGraph(ds).edgeCount;
        }
      }),
      defineCase({
        name: 'NestedMapDirectedGraph (Map<K, Map> + Set): addEdge()',
        allocIterations: 3,
        setup: () => createGraphDataset(MEDIUM_V),
        fn(ds) {
          return fillNestedMapDirectedGraph(ds).edgeCount;
        }
      }),
      defineCase({
        name: 'DirectedGraph (jsus-store AoSoA+SoA, dynamic): addEdge()',
        allocIterations: 5,
        setup: () => createGraphDataset(MEDIUM_V),
        fn(ds) {
          return fillDirectedGraph(ds, false).edgeCount;
        }
      }),
      defineCase({
        name: 'DirectedGraph (jsus-store AoSoA+SoA, prealloc): addEdge()',
        allocIterations: 5,
        setup: () => createGraphDataset(MEDIUM_V),
        fn(ds) {
          return fillDirectedGraph(ds, true).edgeCount;
        }
      })
    ]
  });

  await runSuite({
    name: `DirectedGraph — Point Lookup getEdge() (${MEDIUM_V} vertices, ${LOOKUP_OPS} mixed hit/miss)`,
    cases: [
      defineCase({
        name: 'NaiveObjectDirectedGraph: getEdge()',
        baseline: true,
        allocIterations: 50,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          const q = createLookupPairs(ds.keys, LOOKUP_OPS);
          return { ...q, graph: fillNaiveDirectedGraph(ds) };
        },
        fn(s) {
          const { qU, qV, graph } = s;
          let sum = 0;
          for (let i = 0; i < qU.length; i++) {
            const w = graph.getEdge(qU[i], qV[i]);
            if (w !== undefined) sum += w;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'NestedMapDirectedGraph: getEdge()',
        allocIterations: 50,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          const q = createLookupPairs(ds.keys, LOOKUP_OPS);
          return { ...q, graph: fillNestedMapDirectedGraph(ds) };
        },
        fn(s) {
          const { qU, qV, graph } = s;
          let sum = 0;
          for (let i = 0; i < qU.length; i++) {
            const w = graph.getEdge(qU[i], qV[i]);
            if (w !== undefined) sum += w;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'DirectedGraph (jsus-store): getEdge() [0 B/op]',
        allocIterations: 50,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          const q = createLookupPairs(ds.keys, LOOKUP_OPS);
          return { ...q, graph: fillDirectedGraph(ds, true) };
        },
        fn(s) {
          const { qU, qV, graph } = s;
          let sum = 0;
          for (let i = 0; i < qU.length; i++) {
            const w = graph.getEdge(qU[i], qV[i]);
            if (w !== undefined) sum += w;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `DirectedGraph — Full Edge Traversal (${MEDIUM_V} vertices, ${MEDIUM_V * 4} edges)`,
    cases: [
      defineCase({
        name: 'NaiveObjectDirectedGraph: nested out.values() scan',
        baseline: true,
        allocIterations: 20,
        setup: () => fillNaiveDirectedGraph(createGraphDataset(MEDIUM_V)),
        fn(graph) {
          return graph.sumAllEdgeWeights();
        }
      }),
      defineCase({
        name: 'NestedMapDirectedGraph: nested Map.values() scan',
        allocIterations: 20,
        setup: () => fillNestedMapDirectedGraph(createGraphDataset(MEDIUM_V)),
        fn(graph) {
          return graph.sumAllEdgeWeights();
        }
      }),
      defineCase({
        name: 'DirectedGraph (jsus-store): edges() + reset() [0 B/op]',
        allocIterations: 100,
        setup: () => fillDirectedGraph(createGraphDataset(MEDIUM_V), true).edges(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const [u, v, w] = step.value;
            sum += u.length + v.length + w;
            step = iter.next();
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `DirectedGraph — Outgoing Neighbor Scan (${MEDIUM_V} vertices, ${NEIGHBOR_QUERIES} queries)`,
    cases: [
      defineCase({
        name: 'NaiveObjectDirectedGraph: out.keys()',
        baseline: true,
        allocIterations: 100,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          return {
            queries: createNeighborQueries(ds.keys, NEIGHBOR_QUERIES),
            graph: fillNaiveDirectedGraph(ds)
          };
        },
        fn(s) {
          const { queries, graph } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            total += graph.sumOutNeighborWeights(queries[i]);
          }
          return total;
        }
      }),
      defineCase({
        name: 'NestedMapDirectedGraph: out.keys()',
        allocIterations: 100,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          return {
            queries: createNeighborQueries(ds.keys, NEIGHBOR_QUERIES),
            graph: fillNestedMapDirectedGraph(ds)
          };
        },
        fn(s) {
          const { queries, graph } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            total += graph.sumOutNeighborLengths(queries[i]);
          }
          return total;
        }
      }),
      defineCase({
        name: 'DirectedGraph (jsus-store): outNeighbors()',
        allocIterations: 100,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          return {
            queries: createNeighborQueries(ds.keys, NEIGHBOR_QUERIES),
            graph: fillDirectedGraph(ds, true)
          };
        },
        fn(s) {
          const { queries, graph } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            const it = graph.outNeighbors(queries[i]);
            let step = it.next();
            while (!step.done) {
              total += step.value.length;
              step = it.next();
            }
          }
          return total;
        }
      })
    ]
  });

  await runSuite({
    name: `DirectedGraph — Sliding-Window Vertex Churn (removeVertex + addEdge x4, ${CHURN_OPS} ops over ${CHURN_WINDOW} active)`,
    cases: [
      defineCase({
        name: 'NaiveObjectDirectedGraph: removeVertex() + addEdge()',
        baseline: true,
        allocIterations: 10,
        setup: () => {
          const keys = createShuffledKeys(CHURN_POOL);
          const graph = new NaiveObjectDirectedGraph<string, void, number>();
          for (let i = 0; i < CHURN_WINDOW; i++) {
            const u = keys[i];
            graph.addEdge(u, keys[(i + 1) % CHURN_WINDOW], 1);
            graph.addEdge(u, keys[(i + 7) % CHURN_WINDOW], 2);
            graph.addEdge(u, keys[(i + 31) % CHURN_WINDOW], 3);
            graph.addEdge(u, keys[(i + 137) % CHURN_WINDOW], 4);
          }
          return { keys, graph, cursor: CHURN_WINDOW };
        },
        fn(s) {
          const { keys, graph } = s;
          let c = s.cursor;
          let removed = 0;
          for (let i = 0; i < CHURN_OPS; i++) {
            const addKey = keys[c & 4095];
            const delKey = keys[(c - CHURN_WINDOW) & 4095];
            if (graph.removeVertex(delKey)) removed++;
            graph.addEdge(addKey, keys[(c - 1) & 4095], 1);
            graph.addEdge(addKey, keys[(c - 7) & 4095], 2);
            graph.addEdge(addKey, keys[(c - 31) & 4095], 3);
            graph.addEdge(addKey, keys[(c - 137) & 4095], 4);
            c++;
          }
          s.cursor = c;
          return removed;
        }
      }),
      defineCase({
        name: 'NestedMapDirectedGraph: removeVertex() + addEdge()',
        allocIterations: 10,
        setup: () => {
          const keys = createShuffledKeys(CHURN_POOL);
          const graph = new NestedMapDirectedGraph<string, void, number>();
          for (let i = 0; i < CHURN_WINDOW; i++) {
            const u = keys[i];
            graph.addEdge(u, keys[(i + 1) % CHURN_WINDOW], 1);
            graph.addEdge(u, keys[(i + 7) % CHURN_WINDOW], 2);
            graph.addEdge(u, keys[(i + 31) % CHURN_WINDOW], 3);
            graph.addEdge(u, keys[(i + 137) % CHURN_WINDOW], 4);
          }
          return { keys, graph, cursor: CHURN_WINDOW };
        },
        fn(s) {
          const { keys, graph } = s;
          let c = s.cursor;
          let removed = 0;
          for (let i = 0; i < CHURN_OPS; i++) {
            const addKey = keys[c & 4095];
            const delKey = keys[(c - CHURN_WINDOW) & 4095];
            if (graph.removeVertex(delKey)) removed++;
            graph.addEdge(addKey, keys[(c - 1) & 4095], 1);
            graph.addEdge(addKey, keys[(c - 7) & 4095], 2);
            graph.addEdge(addKey, keys[(c - 31) & 4095], 3);
            graph.addEdge(addKey, keys[(c - 137) & 4095], 4);
            c++;
          }
          s.cursor = c;
          return removed;
        }
      }),
      defineCase({
        name: 'DirectedGraph (jsus-store): removeVertex() + addEdge() [freeList reuse]',
        allocIterations: 10,
        setup: () => {
          const keys = createShuffledKeys(CHURN_POOL);
          const graph = new DirectedGraph<string, void, number>({
            initialVertexCapacity: CHURN_WINDOW + 16,
            initialEdgeCapacity: CHURN_WINDOW * 4 + 64
          });
          for (let i = 0; i < CHURN_WINDOW; i++) {
            const u = keys[i];
            graph.addEdge(u, keys[(i + 1) % CHURN_WINDOW], 1);
            graph.addEdge(u, keys[(i + 7) % CHURN_WINDOW], 2);
            graph.addEdge(u, keys[(i + 31) % CHURN_WINDOW], 3);
            graph.addEdge(u, keys[(i + 137) % CHURN_WINDOW], 4);
          }
          return { keys, graph, cursor: CHURN_WINDOW };
        },
        fn(s) {
          const { keys, graph } = s;
          let c = s.cursor;
          let removed = 0;
          for (let i = 0; i < CHURN_OPS; i++) {
            const addKey = keys[c & 4095];
            const delKey = keys[(c - CHURN_WINDOW) & 4095];
            if (graph.removeVertex(delKey)) removed++;
            graph.addEdge(addKey, keys[(c - 1) & 4095], 1);
            graph.addEdge(addKey, keys[(c - 7) & 4095], 2);
            graph.addEdge(addKey, keys[(c - 31) & 4095], 3);
            graph.addEdge(addKey, keys[(c - 137) & 4095], 4);
            c++;
          }
          s.cursor = c;
          return removed;
        }
      })
    ]
  });

  await runSuite({
    name: `DirectedGraph — Out-of-L2 Bulk Build & Memory (${LARGE_V} vertices, ${LARGE_V * 4} edges)`,
    cases: [
      defineCase({
        name: 'NaiveObjectDirectedGraph: addEdge()',
        baseline: true,
        allocIterations: 2,
        setup: () => createGraphDataset(LARGE_V),
        fn(ds) {
          return fillNaiveDirectedGraph(ds).edgeCount;
        }
      }),
      defineCase({
        name: 'NestedMapDirectedGraph: addEdge()',
        allocIterations: 2,
        setup: () => createGraphDataset(LARGE_V),
        fn(ds) {
          return fillNestedMapDirectedGraph(ds).edgeCount;
        }
      }),
      defineCase({
        name: 'DirectedGraph (jsus-store, dynamic): addEdge()',
        allocIterations: 2,
        setup: () => createGraphDataset(LARGE_V),
        fn(ds) {
          return fillDirectedGraph(ds, false).edgeCount;
        }
      }),
      defineCase({
        name: 'DirectedGraph (jsus-store, prealloc): addEdge()',
        allocIterations: 2,
        setup: () => createGraphDataset(LARGE_V),
        fn(ds) {
          return fillDirectedGraph(ds, true).edgeCount;
        }
      })
    ]
  });

  await runSuite({
    name: `DirectedGraph — Out-of-L2 Full Edge Traversal (${LARGE_V} vertices, ${LARGE_V * 4} edges)`,
    cases: [
      defineCase({
        name: 'NaiveObjectDirectedGraph: nested out.values() scan',
        baseline: true,
        allocIterations: 5,
        setup: () => fillNaiveDirectedGraph(createGraphDataset(LARGE_V)),
        fn(graph) {
          return graph.sumAllEdgeWeights();
        }
      }),
      defineCase({
        name: 'NestedMapDirectedGraph: nested Map.values() scan',
        allocIterations: 5,
        setup: () => fillNestedMapDirectedGraph(createGraphDataset(LARGE_V)),
        fn(graph) {
          return graph.sumAllEdgeWeights();
        }
      }),
      defineCase({
        name: 'DirectedGraph (jsus-store): edges() + reset() [0 B/op]',
        allocIterations: 10,
        setup: () => fillDirectedGraph(createGraphDataset(LARGE_V), true).edges(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const [u, v, w] = step.value;
            sum += u.length + v.length + w;
            step = iter.next();
          }
          return sum;
        }
      })
    ]
  });
}

const entryHref =
  process.argv[1] !== undefined
    ? pathToFileURL(resolve(process.argv[1])).href
    : '';
if (import.meta.url === entryHref) {
  await runDirectedGraphBenchmarks();
}