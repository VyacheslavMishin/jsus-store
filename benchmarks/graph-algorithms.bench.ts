// benchmarks/graph-algorithms.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DirectedGraph } from 'jsus-store/directed-graph';
import { Graph } from 'jsus-store/graph';
import {
  aStar,
  bfsIter,
  dfsIter,
  dijkstra,
  hasCycle,
  shortestPath,
  topologicalSort
} from 'jsus-store/graph-algorithms';
import { defineCase, runSuite } from './_shared/runner.js';

const MEDIUM_SIDE = 64; // 64 * 64 = 4_096
const LARGE_SIDE = 256; // 256 * 256 = 65_536
const MEDIUM_V = MEDIUM_SIDE * MEDIUM_SIDE;
const LARGE_V = LARGE_SIDE * LARGE_SIDE;
const EDGE_OFFSETS = [1, 13, 137, 1021] as const;

interface AdjWeightedEdge {
  readonly to: number;
  readonly w: number;
}

class NaiveBinaryMinHeap {
  private readonly _keys: number[] = [];
  private readonly _vals: number[] = [];

  get size(): number {
    return this._keys.length;
  }

  push(key: number, val: number): void {
    const keys = this._keys;
    const vals = this._vals;
    let i = keys.length;
    keys.push(key);
    vals.push(val);

    while (i > 0) {
      const p = (i - 1) >> 1;
      if (vals[p] <= val) break;
      keys[i] = keys[p];
      vals[i] = vals[p];
      i = p;
    }
    keys[i] = key;
    vals[i] = val;
  }

  pop(): [number, number] {
    const keys = this._keys;
    const vals = this._vals;
    const topK = keys[0];
    const topV = vals[0];
    const lastK = keys.pop()!;
    const lastV = vals.pop()!;
    const n = keys.length;

    if (n > 0) {
      let i = 0;
      const half = n >> 1;
      while (i < half) {
        let child = (i << 1) + 1;
        let childV = vals[child];
        const right = child + 1;
        if (right < n && vals[right] < childV) {
          child = right;
          childV = vals[right];
        }
        if (lastV <= childV) break;
        keys[i] = keys[child];
        vals[i] = childV;
        i = child;
      }
      keys[i] = lastK;
      vals[i] = lastV;
    }

    return [topK, topV];
  }
}

function buildDirectedCyclicDataset(vertexCount: number): {
  graph: DirectedGraph<string, void, number>;
  adj: Map<string, string[]>;
  start: string;
} {
  const keys = new Array<string>(vertexCount);
  const adj = new Map<string, string[]>();
  for (let i = 0; i < vertexCount; i++) {
    const k = `v_${i}`;
    keys[i] = k;
    adj.set(k, []);
  }

  const graph = new DirectedGraph<string, void, number>({
    initialVertexCapacity: vertexCount,
    initialEdgeCapacity: vertexCount * EDGE_OFFSETS.length
  });

  for (let i = 0; i < vertexCount; i++) {
    const u = keys[i];
    const list = adj.get(u)!;
    for (let k = 0; k < EDGE_OFFSETS.length; k++) {
      const v = keys[(i + EDGE_OFFSETS[k]) % vertexCount];
      graph.addEdge(u, v, (i + k) & 255);
      list.push(v);
    }
  }

  return { graph, adj, start: keys[0] };
}

function buildDagDataset(vertexCount: number): {
  graph: DirectedGraph<string, void, number>;
  adj: Map<string, string[]>;
  inDeg: Map<string, number>;
} {
  const keys = new Array<string>(vertexCount);
  const adj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();

  const graph = new DirectedGraph<string, void, number>({
    initialVertexCapacity: vertexCount,
    initialEdgeCapacity: vertexCount * EDGE_OFFSETS.length
  });

  for (let i = 0; i < vertexCount; i++) {
    const k = `v_${i}`;
    keys[i] = k;
    adj.set(k, []);
    inDeg.set(k, 0);
    graph.addVertex(k);
  }

  // Forward-only edges (i < j) guarantee a cycle-free DAG
  for (let i = 0; i < vertexCount; i++) {
    const u = keys[i];
    const list = adj.get(u)!;
    for (let k = 0; k < EDGE_OFFSETS.length; k++) {
      const j = i + EDGE_OFFSETS[k];
      if (j < vertexCount) {
        const v = keys[j];
        graph.addEdge(u, v, 1);
        list.push(v);
        inDeg.set(v, inDeg.get(v)! + 1);
      }
    }
  }

  return { graph, adj, inDeg };
}

function buildUndirectedTreeDataset(vertexCount: number): {
  graph: Graph<string>;
  adj: Map<string, string[]>;
} {
  const keys = new Array<string>(vertexCount);
  const adj = new Map<string, string[]>();
  const graph = new Graph<string>({
    initialVertexCapacity: vertexCount,
    initialEdgeCapacity: vertexCount - 1
  });

  for (let i = 0; i < vertexCount; i++) {
    const k = `v_${i}`;
    keys[i] = k;
    adj.set(k, []);
    graph.addVertex(k);
  }

  // Binary tree (V - 1 edges) bypasses the O(1) edgeCount >= vertexCount shortcut
  for (let i = 1; i < vertexCount; i++) {
    const p = (i - 1) >> 1;
    const u = keys[p];
    const v = keys[i];
    graph.addEdge(u, v);
    adj.get(u)!.push(v);
    adj.get(v)!.push(u);
  }

  return { graph, adj };
}

function buildWeightedGridDataset(side: number): {
  graph: DirectedGraph<number, void, number>;
  adj: Map<number, AdjWeightedEdge[]>;
  source: number;
  target: number;
  side: number;
} {
  const n = side * side;
  const adj = new Map<number, AdjWeightedEdge[]>();
  const graph = new DirectedGraph<number, void, number>({
    initialVertexCapacity: n,
    initialEdgeCapacity: n * 4
  });

  for (let i = 0; i < n; i++) {
    adj.set(i, []);
    graph.addVertex(i);
  }

  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const u = y * side + x;
      const list = adj.get(u)!;
      if (x + 1 < side) {
        const v = u + 1;
        const w = 1 + ((x * 31 + y * 17 + 1) & 7);
        graph.addEdge(u, v, w);
        list.push({ to: v, w });
      }
      if (y + 1 < side) {
        const v = u + side;
        const w = 1 + ((x * 13 + y * 29 + 3) & 7);
        graph.addEdge(u, v, w);
        list.push({ to: v, w });
      }
      if (x - 1 >= 0) {
        const v = u - 1;
        const w = 1 + ((x * 19 + y * 23 + 5) & 7);
        graph.addEdge(u, v, w);
        list.push({ to: v, w });
      }
      if (y - 1 >= 0) {
        const v = u - side;
        const w = 1 + ((x * 7 + y * 37 + 7) & 7);
        graph.addEdge(u, v, w);
        list.push({ to: v, w });
      }
    }
  }

  return { graph, adj, source: 0, target: n - 1, side };
}

function naiveBfsCount(adj: Map<string, string[]>, start: string): number {
  const visited = new Set<string>();
  const queue: string[] = [start];
  visited.add(start);
  let head = 0;
  let sum = 0;

  while (head < queue.length) {
    const u = queue[head++];
    sum += u.length;
    const neighbors = adj.get(u)!;
    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i];
      if (!visited.has(v)) {
        visited.add(v);
        queue.push(v);
      }
    }
  }

  return sum;
}

function naiveDfsCount(adj: Map<string, string[]>, start: string): number {
  const visited = new Set<string>();
  const stack: string[] = [start];
  visited.add(start);
  let sum = 0;

  while (stack.length > 0) {
    const u = stack.pop()!;
    sum += u.length;
    const neighbors = adj.get(u)!;
    for (let i = neighbors.length - 1; i >= 0; i--) {
      const v = neighbors[i];
      if (!visited.has(v)) {
        visited.add(v);
        stack.push(v);
      }
    }
  }

  return sum;
}

function naiveTopologicalSort(
  adj: Map<string, string[]>,
  baseInDeg: Map<string, number>
): string[] | undefined {
  const inDeg = new Map(baseInDeg);
  const queue: string[] = [];
  for (const [k, d] of inDeg) {
    if (d === 0) queue.push(k);
  }

  const out: string[] = [];
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    out.push(u);
    const neighbors = adj.get(u)!;
    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i];
      const next = inDeg.get(v)! - 1;
      inDeg.set(v, next);
      if (next === 0) {
        queue.push(v);
      }
    }
  }

  return out.length === adj.size ? out : undefined;
}

function naiveHasUndirectedCycle(adj: Map<string, string[]>): boolean {
  const visited = new Set<string>();
  const stackV: string[] = [];
  const stackP: (string | undefined)[] = [];

  for (const start of adj.keys()) {
    if (visited.has(start)) continue;
    visited.add(start);
    stackV.push(start);
    stackP.push(undefined);

    while (stackV.length > 0) {
      const u = stackV.pop()!;
      const p = stackP.pop();
      const neighbors = adj.get(u)!;
      for (let i = 0; i < neighbors.length; i++) {
        const v = neighbors[i];
        if (!visited.has(v)) {
          visited.add(v);
          stackV.push(v);
          stackP.push(u);
        } else if (v !== p) {
          return true;
        }
      }
    }
  }

  return false;
}

function naiveHasDirectedCycle(adj: Map<string, string[]>): boolean {
  const color = new Map<string, number>();
  const stackV: string[] = [];
  const stackIdx: number[] = [];

  for (const start of adj.keys()) {
    if ((color.get(start) ?? 0) !== 0) continue;
    color.set(start, 1);
    stackV.push(start);
    stackIdx.push(0);

    while (stackV.length > 0) {
      const top = stackV.length - 1;
      const u = stackV[top];
      const neighbors = adj.get(u)!;
      const idx = stackIdx[top];

      if (idx < neighbors.length) {
        stackIdx[top] = idx + 1;
        const v = neighbors[idx];
        const c = color.get(v) ?? 0;
        if (c === 1) return true;
        if (c === 0) {
          color.set(v, 1);
          stackV.push(v);
          stackIdx.push(0);
        }
      } else {
        color.set(u, 2);
        stackV.pop();
        stackIdx.pop();
      }
    }
  }

  return false;
}

function naiveDijkstra(
  adj: Map<number, AdjWeightedEdge[]>,
  source: number,
  target: number
): number {
  const dist = new Map<number, number>();
  const prev = new Map<number, number>();
  const pq = new NaiveBinaryMinHeap();

  dist.set(source, 0);
  pq.push(source, 0);

  while (pq.size > 0) {
    const [u, d] = pq.pop();
    if (d > (dist.get(u) ?? Infinity)) continue;
    if (u === target) {
      let steps = 0;
      let cur: number | undefined = target;
      while (cur !== undefined) {
        steps++;
        cur = prev.get(cur);
      }
      return d + steps;
    }

    const neighbors = adj.get(u)!;
    for (let i = 0; i < neighbors.length; i++) {
      const edge = neighbors[i];
      const nd = d + edge.w;
      if (nd < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, nd);
        prev.set(edge.to, u);
        pq.push(edge.to, nd);
      }
    }
  }

  return -1;
}

function naiveAStar(
  adj: Map<number, AdjWeightedEdge[]>,
  source: number,
  target: number,
  side: number
): number {
  const tx = target % side;
  const ty = (target / side) | 0;
  const gScore = new Map<number, number>();
  const prev = new Map<number, number>();
  const pq = new NaiveBinaryMinHeap();

  gScore.set(source, 0);
  pq.push(source, Math.abs((source % side) - tx) + Math.abs(((source / side) | 0) - ty));

  while (pq.size > 0) {
    const [u, f] = pq.pop();
    const gU = gScore.get(u) ?? Infinity;
    const hxU = Math.abs((u % side) - tx) + Math.abs(((u / side) | 0) - ty);
    if (f > gU + hxU) continue;

    if (u === target) {
      let steps = 0;
      let cur: number | undefined = target;
      while (cur !== undefined) {
        steps++;
        cur = prev.get(cur);
      }
      return gU + steps;
    }

    const neighbors = adj.get(u)!;
    for (let i = 0; i < neighbors.length; i++) {
      const edge = neighbors[i];
      const tentativeG = gU + edge.w;
      if (tentativeG < (gScore.get(edge.to) ?? Infinity)) {
        gScore.set(edge.to, tentativeG);
        prev.set(edge.to, u);
        const h =
          Math.abs((edge.to % side) - tx) +
          Math.abs(((edge.to / side) | 0) - ty);
        pq.push(edge.to, tentativeG + h);
      }
    }
  }

  return -1;
}

export async function runGraphAlgorithmsBenchmarks(): Promise<void> {
  // 1. BFS & DFS (4_096 & 65_536 out-of-L2)
  for (const [label, vCount, allocIters] of [
    ['In-L2', MEDIUM_V, 20],
    ['Out-of-L2', LARGE_V, 3]
  ] as const) {
    await runSuite({
      name: `BFS Traversal — ${label} (${vCount} vertices, ${vCount * 4} edges)`,
      cases: [
        defineCase({
          name: 'Naive Map/Set BFS (Set + Array queue)',
          baseline: true,
          allocIterations: allocIters,
          setup: () => buildDirectedCyclicDataset(vCount),
          fn(s) {
            return naiveBfsCount(s.adj, s.start);
          }
        }),
        defineCase({
          name: 'bfsIter() fresh (BitSet + StdRingDeque)',
          allocIterations: allocIters,
          setup: () => buildDirectedCyclicDataset(vCount),
          fn(s) {
            const it = bfsIter(s.graph, s.start);
            let sum = 0;
            let step = it.next();
            while (!step.done) {
              sum += step.value.length;
              step = it.next();
            }
            return sum;
          }
        }),
        defineCase({
          name: 'bfsIter() reused via reset() [0 B/op]',
          allocIterations: allocIters * 2,
          setup: () => {
            const ds = buildDirectedCyclicDataset(vCount);
            return bfsIter(ds.graph, ds.start);
          },
          fn(it) {
            it.reset();
            let sum = 0;
            let step = it.next();
            while (!step.done) {
              sum += step.value.length;
              step = it.next();
            }
            return sum;
          }
        })
      ]
    });

    await runSuite({
      name: `DFS Traversal — ${label} (${vCount} vertices, ${vCount * 4} edges)`,
      cases: [
        defineCase({
          name: 'Naive Map/Set Iterative DFS (Set + Array stack)',
          baseline: true,
          allocIterations: allocIters,
          setup: () => buildDirectedCyclicDataset(vCount),
          fn(s) {
            return naiveDfsCount(s.adj, s.start);
          }
        }),
        defineCase({
          name: 'dfsIter() fresh (BitSet + Int32Array stacks)',
          allocIterations: allocIters,
          setup: () => buildDirectedCyclicDataset(vCount),
          fn(s) {
            const it = dfsIter(s.graph, s.start);
            let sum = 0;
            let step = it.next();
            while (!step.done) {
              sum += step.value.length;
              step = it.next();
            }
            return sum;
          }
        }),
        defineCase({
          name: 'dfsIter() reused via reset() [0 B/op]',
          allocIterations: allocIters * 2,
          setup: () => {
            const ds = buildDirectedCyclicDataset(vCount);
            return dfsIter(ds.graph, ds.start);
          },
          fn(it) {
            it.reset();
            let sum = 0;
            let step = it.next();
            while (!step.done) {
              sum += step.value.length;
              step = it.next();
            }
            return sum;
          }
        })
      ]
    });
  }

  // 2. Topological Sort (4_096 & 65_536 out-of-L2)
  for (const [label, vCount, allocIters] of [
    ['In-L2', MEDIUM_V, 20],
    ['Out-of-L2', LARGE_V, 3]
  ] as const) {
    await runSuite({
      name: `Topological Sort (Kahn) — ${label} (${vCount} vertices DAG)`,
      cases: [
        defineCase({
          name: 'Naive Map<K, number> + Array queue',
          baseline: true,
          allocIterations: allocIters,
          setup: () => buildDagDataset(vCount),
          fn(s) {
            return naiveTopologicalSort(s.adj, s.inDeg)!.length;
          }
        }),
        defineCase({
          name: 'topologicalSort() (Int32Array + StdRingDeque)',
          allocIterations: allocIters,
          setup: () => buildDagDataset(vCount),
          fn(s) {
            return topologicalSort(s.graph)!.length;
          }
        })
      ]
    });
  }

  // 3. Cycle Detection (Undirected Tree & Directed DAG worst-case, 4_096 & 65_536)
  for (const [label, vCount, allocIters] of [
    ['In-L2', MEDIUM_V, 25],
    ['Out-of-L2', LARGE_V, 4]
  ] as const) {
    await runSuite({
      name: `Undirected hasCycle() — ${label} (${vCount} vertices tree, worst-case scan)`,
      cases: [
        defineCase({
          name: 'Naive Set<K> DFS',
          baseline: true,
          allocIterations: allocIters,
          setup: () => buildUndirectedTreeDataset(vCount),
          fn(s) {
            return naiveHasUndirectedCycle(s.adj) ? 1 : 0;
          }
        }),
        defineCase({
          name: 'hasCycle() (DisjointSet + linear _eTopo scan)',
          allocIterations: allocIters,
          setup: () => buildUndirectedTreeDataset(vCount),
          fn(s) {
            return hasCycle(s.graph) ? 1 : 0;
          }
        })
      ]
    });

    await runSuite({
      name: `Directed hasCycle() — ${label} (${vCount} vertices DAG, worst-case scan)`,
      cases: [
        defineCase({
          name: 'Naive Map<K, number> 3-color DFS',
          baseline: true,
          allocIterations: allocIters,
          setup: () => buildDagDataset(vCount),
          fn(s) {
            return naiveHasDirectedCycle(s.adj) ? 1 : 0;
          }
        }),
        defineCase({
          name: 'hasCycle() (Uint8Array + Int32Array stacks)',
          allocIterations: allocIters,
          setup: () => buildDagDataset(vCount),
          fn(s) {
            return hasCycle(s.graph) ? 1 : 0;
          }
        })
      ]
    });
  }

  // 4. Shortest Path (Unweighted BFS, Dijkstra, A*) on 2D Grid (4_096 & 65_536 out-of-L2)
  for (const [label, side, allocIters] of [
    ['In-L2', MEDIUM_SIDE, 20],
    ['Out-of-L2', LARGE_SIDE, 2]
  ] as const) {
    const vCount = side * side;

    await runSuite({
      name: `Weighted Dijkstra — ${label} (${side}x${side} = ${vCount} vertices grid)`,
      cases: [
        defineCase({
          name: 'Naive Map + Binary MinHeap (lazy deletion)',
          baseline: true,
          allocIterations: allocIters,
          setup: () => buildWeightedGridDataset(side),
          fn(s) {
            return naiveDijkstra(s.adj, s.source, s.target);
          }
        }),
        defineCase({
          name: 'dijkstra() (IndexedPriorityQueue + Float64Array + Int32Array)',
          allocIterations: allocIters,
          setup: () => buildWeightedGridDataset(side),
          fn(s) {
            const res = dijkstra(s.graph, s.source, s.target)!;
            return res.distance + res.path.length;
          }
        }),
        defineCase({
          name: 'shortestPath() unweighted BFS (BitSet + StdRingDeque)',
          allocIterations: allocIters,
          setup: () => buildWeightedGridDataset(side),
          fn(s) {
            return shortestPath(s.graph, s.source, s.target)!.length;
          }
        })
      ]
    });

    await runSuite({
      name: `Informed A* Search — ${label} (${side}x${side} = ${vCount} vertices grid)`,
      cases: [
        defineCase({
          name: 'Naive Map + Binary MinHeap (Manhattan)',
          baseline: true,
          allocIterations: allocIters,
          setup: () => buildWeightedGridDataset(side),
          fn(s) {
            return naiveAStar(s.adj, s.source, s.target, s.side);
          }
        }),
        defineCase({
          name: 'aStar() (IndexedPriorityQueue + Float64Array + Manhattan)',
          allocIterations: allocIters,
          setup: () => buildWeightedGridDataset(side),
          fn(s) {
            const gridSide = s.side;
            const res = aStar(s.graph, s.source, s.target, {
              heuristic: (curr: number, tgt: number) =>
                Math.abs((curr % gridSide) - (tgt % gridSide)) +
                Math.abs(((curr / gridSide) | 0) - ((tgt / gridSide) | 0))
            })!;
            return res.distance + res.path.length;
          }
        })
      ]
    });
  }
}

const entryHref =
  process.argv[1] !== undefined
    ? pathToFileURL(resolve(process.argv[1])).href
    : '';
if (import.meta.url === entryHref) {
  await runGraphAlgorithmsBenchmarks();
}