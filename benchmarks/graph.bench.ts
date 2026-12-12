// benchmarks/graph.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Graph } from 'jsus-store/graph';
import { defineCase, runSuite } from './_shared/runner.js';

const MEDIUM_V = 4_096;
const LARGE_V = 65_536;
const LOOKUP_OPS = 10_000;
const NEIGHBOR_QUERIES = 1_000;
const CHURN_OPS = 1_000;
const CHURN_POOL = 4_096;
const CHURN_WINDOW = 2_048;

// Sums of any two offsets <= 2042 < 4096, guaranteeing 4*V distinct undirected edges.
const EDGE_OFFSETS = [1, 13, 137, 1021] as const;

interface NaiveUndirectedNode<K, V, E> {
  readonly id: number;
  readonly key: K;
  value: V | undefined;
  readonly adj: Map<NaiveUndirectedNode<K, V, E>, E>;
}

/**
 * Classic JS OOP object-wrapper undirected graph baseline.
 * Maintains symmetric `adj` maps for O(deg) vertex removal.
 */
class NaiveObjectGraph<K, V, E> {
  private readonly _nodes = new Map<K, NaiveUndirectedNode<K, V, E>>();
  private _nextId = 0;
  private _edgeCount = 0;

  get vertexCount(): number {
    return this._nodes.size;
  }

  get edgeCount(): number {
    return this._edgeCount;
  }

  addEdge(uKey: K, vKey: K, data: E): boolean {
    let u = this._nodes.get(uKey);
    if (u === undefined) {
      u = {
        id: this._nextId++,
        key: uKey,
        value: undefined,
        adj: new Map()
      };
      this._nodes.set(uKey, u);
    }
    let v = uKey === vKey ? u : this._nodes.get(vKey);
    if (v === undefined) {
      v = {
        id: this._nextId++,
        key: vKey,
        value: undefined,
        adj: new Map()
      };
      this._nodes.set(vKey, v);
    }
    if (u.adj.has(v)) {
      return false;
    }
    u.adj.set(v, data);
    if (u !== v) {
      v.adj.set(u, data);
    }
    this._edgeCount++;
    return true;
  }

  getEdge(uKey: K, vKey: K): E | undefined {
    const u = this._nodes.get(uKey);
    if (u === undefined) return undefined;
    const v = uKey === vKey ? u : this._nodes.get(vKey);
    if (v === undefined) return undefined;
    return u.adj.get(v);
  }

  removeVertex(key: K): boolean {
    const node = this._nodes.get(key);
    if (node === undefined) return false;
    for (const nbr of node.adj.keys()) {
      if (nbr !== node) {
        nbr.adj.delete(node);
      }
      this._edgeCount--;
    }
    node.adj.clear();
    this._nodes.delete(key);
    return true;
  }

  sumNeighborLengths(key: K): number {
    const node = this._nodes.get(key);
    if (node === undefined) return 0;
    let sum = 0;
    for (const nbr of node.adj.keys()) {
      sum += (nbr.key as string).length;
    }
    return sum;
  }

  sumAllEdges(this: NaiveObjectGraph<K, V, number>): number {
    let sum = 0;
    for (const node of this._nodes.values()) {
      const uLen = (node.key as string).length;
      const uId = node.id;
      for (const [nbr, w] of node.adj) {
        if (uId <= nbr.id) {
          sum += uLen + (nbr.key as string).length + w;
        }
      }
    }
    return sum;
  }
}

/**
 * Lean idiomatic JS undirected graph baseline using nested Maps without node wrappers.
 */
class NestedMapGraph<K, V, E> {
  private readonly _adj = new Map<K, Map<K, E>>();
  private readonly _values = new Map<K, V | undefined>();
  private _edgeCount = 0;

  get vertexCount(): number {
    return this._adj.size;
  }

  get edgeCount(): number {
    return this._edgeCount;
  }

  addEdge(u: K, v: K, data: E): boolean {
    let uAdj = this._adj.get(u);
    if (uAdj === undefined) {
      uAdj = new Map();
      this._adj.set(u, uAdj);
      this._values.set(u, undefined);
    }
    let vAdj = u === v ? uAdj : this._adj.get(v);
    if (vAdj === undefined) {
      vAdj = new Map();
      this._adj.set(v, vAdj);
      this._values.set(v, undefined);
    }
    if (uAdj.has(v)) {
      return false;
    }
    uAdj.set(v, data);
    if (u !== v) {
      vAdj.set(u, data);
    }
    this._edgeCount++;
    return true;
  }

  getEdge(u: K, v: K): E | undefined {
    const uAdj = this._adj.get(u);
    return uAdj === undefined ? undefined : uAdj.get(v);
  }

  removeVertex(key: K): boolean {
    const adj = this._adj.get(key);
    if (adj === undefined) return false;
    for (const nbr of adj.keys()) {
      if (nbr !== key) {
        this._adj.get(nbr)!.delete(key);
      }
      this._edgeCount--;
    }
    this._adj.delete(key);
    this._values.delete(key);
    return true;
  }

  sumNeighborLengths(key: K): number {
    const adj = this._adj.get(key);
    if (adj === undefined) return 0;
    let sum = 0;
    for (const nbr of adj.keys()) {
      sum += (nbr as string).length;
    }
    return sum;
  }

  sumAllEdges(this: NestedMapGraph<string, V, number>): number {
    let sum = 0;
    for (const [u, adj] of this._adj) {
      const uLen = u.length;
      for (const [v, w] of adj) {
        if (u <= v) {
          sum += uLen + v.length + w;
        }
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
    const offset = (i & 1) === 0 ? EDGE_OFFSETS[i & 3] : 2;
    // Mix query endpoint order to exercise symmetric lookup
    if ((i & 2) === 0) {
      qU[i] = keys[uIdx];
      qV[i] = keys[(uIdx + offset) % n];
    } else {
      qU[i] = keys[(uIdx + offset) % n];
      qV[i] = keys[uIdx];
    }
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

function fillUndirectedGraph(
  ds: GraphDataset,
  prealloc = false
): Graph<string, void, number> {
  const g = prealloc
    ? new Graph<string, void, number>({
      initialVertexCapacity: ds.keys.length,
      initialEdgeCapacity: ds.edgeU.length
    })
    : new Graph<string, void, number>();
  const { edgeU, edgeV, edgeW } = ds;
  for (let i = 0; i < edgeU.length; i++) {
    g.addEdge(edgeU[i], edgeV[i], edgeW[i]);
  }
  return g;
}

function fillNaiveGraph(
  ds: GraphDataset
): NaiveObjectGraph<string, void, number> {
  const g = new NaiveObjectGraph<string, void, number>();
  const { edgeU, edgeV, edgeW } = ds;
  for (let i = 0; i < edgeU.length; i++) {
    g.addEdge(edgeU[i], edgeV[i], edgeW[i]);
  }
  return g;
}

function fillNestedMapGraph(
  ds: GraphDataset
): NestedMapGraph<string, void, number> {
  const g = new NestedMapGraph<string, void, number>();
  const { edgeU, edgeV, edgeW } = ds;
  for (let i = 0; i < edgeU.length; i++) {
    g.addEdge(edgeU[i], edgeV[i], edgeW[i]);
  }
  return g;
}

export async function runGraphBenchmarks(): Promise<void> {
  await runSuite({
    name: `Graph (Undirected) — Bulk Build & Memory (${MEDIUM_V} vertices, ${MEDIUM_V * 4} edges)`,
    cases: [
      defineCase({
        name: 'NaiveObjectGraph (Node wrapper + Map): addEdge()',
        baseline: true,
        allocIterations: 3,
        setup: () => createGraphDataset(MEDIUM_V),
        fn(ds) {
          return fillNaiveGraph(ds).edgeCount;
        }
      }),
      defineCase({
        name: 'NestedMapGraph (Map<K, Map>): addEdge()',
        allocIterations: 3,
        setup: () => createGraphDataset(MEDIUM_V),
        fn(ds) {
          return fillNestedMapGraph(ds).edgeCount;
        }
      }),
      defineCase({
        name: 'Graph (jsus-store AoSoA+SoA, dynamic): addEdge()',
        allocIterations: 5,
        setup: () => createGraphDataset(MEDIUM_V),
        fn(ds) {
          return fillUndirectedGraph(ds, false).edgeCount;
        }
      }),
      defineCase({
        name: 'Graph (jsus-store AoSoA+SoA, prealloc): addEdge()',
        allocIterations: 5,
        setup: () => createGraphDataset(MEDIUM_V),
        fn(ds) {
          return fillUndirectedGraph(ds, true).edgeCount;
        }
      })
    ]
  });

  await runSuite({
    name: `Graph (Undirected) — Point Lookup getEdge() (${MEDIUM_V} vertices, ${LOOKUP_OPS} symmetric hit/miss)`,
    cases: [
      defineCase({
        name: 'NaiveObjectGraph: getEdge()',
        baseline: true,
        allocIterations: 50,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          const q = createLookupPairs(ds.keys, LOOKUP_OPS);
          return { ...q, graph: fillNaiveGraph(ds) };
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
        name: 'NestedMapGraph: getEdge()',
        allocIterations: 50,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          const q = createLookupPairs(ds.keys, LOOKUP_OPS);
          return { ...q, graph: fillNestedMapGraph(ds) };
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
        name: 'Graph (jsus-store): getEdge() [0 B/op]',
        allocIterations: 50,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          const q = createLookupPairs(ds.keys, LOOKUP_OPS);
          return { ...q, graph: fillUndirectedGraph(ds, true) };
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
    name: `Graph (Undirected) — Full Edge Traversal (${MEDIUM_V} vertices, ${MEDIUM_V * 4} unique edges)`,
    cases: [
      defineCase({
        name: 'NaiveObjectGraph: deduplicated adj scan (uId <= nbr.id)',
        baseline: true,
        allocIterations: 20,
        setup: () => fillNaiveGraph(createGraphDataset(MEDIUM_V)),
        fn(graph) {
          return graph.sumAllEdges();
        }
      }),
      defineCase({
        name: 'NestedMapGraph: deduplicated Map scan (u <= v)',
        allocIterations: 20,
        setup: () => fillNestedMapGraph(createGraphDataset(MEDIUM_V)),
        fn(graph) {
          return graph.sumAllEdges();
        }
      }),
      defineCase({
        name: 'Graph (jsus-store): edges() + reset() [0 B/op, no dedup]',
        allocIterations: 100,
        setup: () =>
          fillUndirectedGraph(createGraphDataset(MEDIUM_V), true).edges(),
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
    name: `Graph (Undirected) — Neighbor Scan (${MEDIUM_V} vertices, deg=8, ${NEIGHBOR_QUERIES} queries)`,
    cases: [
      defineCase({
        name: 'NaiveObjectGraph: adj.keys()',
        baseline: true,
        allocIterations: 100,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          return {
            queries: createNeighborQueries(ds.keys, NEIGHBOR_QUERIES),
            graph: fillNaiveGraph(ds)
          };
        },
        fn(s) {
          const { queries, graph } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            total += graph.sumNeighborLengths(queries[i]);
          }
          return total;
        }
      }),
      defineCase({
        name: 'NestedMapGraph: adj.keys()',
        allocIterations: 100,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          return {
            queries: createNeighborQueries(ds.keys, NEIGHBOR_QUERIES),
            graph: fillNestedMapGraph(ds)
          };
        },
        fn(s) {
          const { queries, graph } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            total += graph.sumNeighborLengths(queries[i]);
          }
          return total;
        }
      }),
      defineCase({
        name: 'Graph (jsus-store): neighbors()',
        allocIterations: 100,
        setup: () => {
          const ds = createGraphDataset(MEDIUM_V);
          return {
            queries: createNeighborQueries(ds.keys, NEIGHBOR_QUERIES),
            graph: fillUndirectedGraph(ds, true)
          };
        },
        fn(s) {
          const { queries, graph } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            const it = graph.neighbors(queries[i]);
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
    name: `Graph (Undirected) — Sliding-Window Vertex Churn (removeVertex + addEdge x4, ${CHURN_OPS} ops over ${CHURN_WINDOW} active)`,
    cases: [
      defineCase({
        name: 'NaiveObjectGraph: removeVertex() + addEdge()',
        baseline: true,
        allocIterations: 10,
        setup: () => {
          const keys = createShuffledKeys(CHURN_POOL);
          const graph = new NaiveObjectGraph<string, void, number>();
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
        name: 'NestedMapGraph: removeVertex() + addEdge()',
        allocIterations: 10,
        setup: () => {
          const keys = createShuffledKeys(CHURN_POOL);
          const graph = new NestedMapGraph<string, void, number>();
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
        name: 'Graph (jsus-store): removeVertex() + addEdge() [freeList reuse]',
        allocIterations: 10,
        setup: () => {
          const keys = createShuffledKeys(CHURN_POOL);
          const graph = new Graph<string, void, number>({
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
    name: `Graph (Undirected) — Out-of-L2 Bulk Build & Memory (${LARGE_V} vertices, ${LARGE_V * 4} edges)`,
    cases: [
      defineCase({
        name: 'NaiveObjectGraph: addEdge()',
        baseline: true,
        allocIterations: 2,
        setup: () => createGraphDataset(LARGE_V),
        fn(ds) {
          return fillNaiveGraph(ds).edgeCount;
        }
      }),
      defineCase({
        name: 'NestedMapGraph: addEdge()',
        allocIterations: 2,
        setup: () => createGraphDataset(LARGE_V),
        fn(ds) {
          return fillNestedMapGraph(ds).edgeCount;
        }
      }),
      defineCase({
        name: 'Graph (jsus-store, dynamic): addEdge()',
        allocIterations: 2,
        setup: () => createGraphDataset(LARGE_V),
        fn(ds) {
          return fillUndirectedGraph(ds, false).edgeCount;
        }
      }),
      defineCase({
        name: 'Graph (jsus-store, prealloc): addEdge()',
        allocIterations: 2,
        setup: () => createGraphDataset(LARGE_V),
        fn(ds) {
          return fillUndirectedGraph(ds, true).edgeCount;
        }
      })
    ]
  });

  await runSuite({
    name: `Graph (Undirected) — Out-of-L2 Full Edge Traversal (${LARGE_V} vertices, ${LARGE_V * 4} unique edges)`,
    cases: [
      defineCase({
        name: 'NaiveObjectGraph: deduplicated adj scan (uId <= nbr.id)',
        baseline: true,
        allocIterations: 5,
        setup: () => fillNaiveGraph(createGraphDataset(LARGE_V)),
        fn(graph) {
          return graph.sumAllEdges();
        }
      }),
      defineCase({
        name: 'NestedMapGraph: deduplicated Map scan (u <= v)',
        allocIterations: 5,
        setup: () => fillNestedMapGraph(createGraphDataset(LARGE_V)),
        fn(graph) {
          return graph.sumAllEdges();
        }
      }),
      defineCase({
        name: 'Graph (jsus-store): edges() + reset() [0 B/op, no dedup]',
        allocIterations: 10,
        setup: () =>
          fillUndirectedGraph(createGraphDataset(LARGE_V), true).edges(),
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
  await runGraphBenchmarks();
}