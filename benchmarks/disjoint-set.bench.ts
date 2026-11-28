// benchmarks/disjoint-set.bench.ts
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DisjointSet } from 'jsus-store/disjoint-set';
import { defineCase, runSuite } from './_shared/runner.js';

const CHURN_N = 5_000;
const CHURN_EDGES = 10_000;
const QUERY_N = 50_000;
const QUERY_EDGES = 35_000;
const QUERY_COUNT = 50_000;
const STREAM_N = 20_000;
const GROUPS_N = 20_000;
const GROUPS_EDGES = 18_000;

function createEdgePairs(edgeCount: number, vertexCount: number): Uint32Array {
  const out = new Uint32Array(edgeCount * 2);
  let state = 0x9e3779b9;
  for (let i = 0; i < edgeCount; i++) {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + 0xc2b2ae35) >>> 0;
    const u = state % vertexCount;
    state = (Math.imul(state ^ (state >>> 13), 0xc2b2ae35) + 0x27d4eb2f) >>> 0;
    const v = state % vertexCount;
    out[i * 2] = u;
    out[i * 2 + 1] = v;
  }
  return out;
}

class NaiveArrayDsu {
  readonly parent: number[];
  readonly rank: number[];

  constructor(n: number) {
    this.parent = new Array<number>(n);
    this.rank = new Array<number>(n);
    this.reset();
  }

  reset(): void {
    const p = this.parent;
    const r = this.rank;
    for (let i = 0; i < p.length; i++) {
      p[i] = i;
      r[i] = 0;
    }
  }

  find(x: number): number {
    const p = this.parent;
    if (p[x] !== x) {
      p[x] = this.find(p[x]);
    }
    return p[x];
  }

  union(a: number, b: number): boolean {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return false;
    const r = this.rank;
    if (r[ra] < r[rb]) {
      this.parent[ra] = rb;
    } else if (r[ra] > r[rb]) {
      this.parent[rb] = ra;
    } else {
      this.parent[rb] = ra;
      r[ra]++;
    }
    return true;
  }
}

class DualTypedArrayDsu {
  readonly parent: Int32Array;
  readonly rank: Int32Array;

  constructor(n: number) {
    this.parent = new Int32Array(n);
    this.rank = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      this.parent[i] = i;
    }
  }

  find(x: number): number {
    const p = this.parent;
    let root = x;
    while (p[root] !== root) {
      root = p[root];
    }
    let curr = x;
    while (curr !== root) {
      const next = p[curr];
      p[curr] = root;
      curr = next;
    }
    return root;
  }

  union(a: number, b: number): boolean {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return false;
    const r = this.rank;
    if (r[ra] < r[rb]) {
      this.parent[ra] = rb;
    } else if (r[ra] > r[rb]) {
      this.parent[rb] = ra;
    } else {
      this.parent[rb] = ra;
      r[ra]++;
    }
    return true;
  }
}

export async function runDisjointSetBenchmarks(): Promise<void> {
  await runSuite({
    name: `DisjointSet vs Set/Map vs number[] — Union Churn (reset + ${CHURN_EDGES} unions on N=${CHURN_N})`,
    cases: [
      defineCase({
        name: 'Map + Set<number>: small-to-large merge',
        baseline: true,
        allocIterations: 20,
        setup: () => ({
          edges: createEdgePairs(CHURN_EDGES, CHURN_N),
          sets: new Array<Set<number>>(CHURN_N),
        }),
        fn(s) {
          const { edges, sets } = s;
          for (let i = 0; i < CHURN_N; i++) {
            const single = new Set<number>();
            single.add(i);
            sets[i] = single;
          }
          let merges = 0;
          for (let i = 0; i < edges.length; i += 2) {
            let sa = sets[edges[i]];
            let sb = sets[edges[i + 1]];
            if (sa === sb) continue;
            if (sa.size < sb.size) {
              const tmp = sa;
              sa = sb;
              sb = tmp;
            }
            for (const item of sb) {
              sa.add(item);
              sets[item] = sa;
            }
            merges++;
          }
          return merges;
        },
      }),
      defineCase({
        name: 'number[] (parent + rank, recursive find)',
        allocIterations: 200,
        setup: () => ({
          edges: createEdgePairs(CHURN_EDGES, CHURN_N),
          dsu: new NaiveArrayDsu(CHURN_N),
        }),
        fn(s) {
          const { edges, dsu } = s;
          dsu.reset();
          let merges = 0;
          for (let i = 0; i < edges.length; i += 2) {
            if (dsu.union(edges[i], edges[i + 1])) merges++;
          }
          return merges;
        },
      }),
      defineCase({
        name: 'DisjointSet: reset() + union(a, b)',
        allocIterations: 500,
        setup: () => ({
          edges: createEdgePairs(CHURN_EDGES, CHURN_N),
          ds: new DisjointSet(CHURN_N),
        }),
        fn(s) {
          const { edges, ds } = s;
          ds.reset();
          let merges = 0;
          for (let i = 0; i < edges.length; i += 2) {
            if (ds.union(edges[i], edges[i + 1])) merges++;
          }
          return merges;
        },
      }),
      defineCase({
        name: 'DisjointSet: resetChain() + unionChain(a, b)',
        allocIterations: 500,
        setup: () => ({
          edges: createEdgePairs(CHURN_EDGES, CHURN_N),
          ds: new DisjointSet(CHURN_N),
        }),
        fn(s) {
          const { edges, ds } = s;
          ds.resetChain();
          for (let i = 0; i < edges.length; i += 2) {
            ds.unionChain(edges[i], edges[i + 1]);
          }
          return ds.components;
        },
      }),
      defineCase({
        name: 'DisjointSet: reset() + unsafeUnion(a, b)',
        allocIterations: 500,
        setup: () => ({
          edges: createEdgePairs(CHURN_EDGES, CHURN_N),
          ds: new DisjointSet(CHURN_N),
        }),
        fn(s) {
          const { edges, ds } = s;
          ds.reset();
          let merges = 0;
          for (let i = 0; i < edges.length; i += 2) {
            if (ds.unsafeUnion(edges[i], edges[i + 1])) merges++;
          }
          return merges;
        },
      }),
    ],
  });

  await runSuite({
    name: `DisjointSet vs Dual Int32Array vs number[] — Connectivity Queries (${QUERY_COUNT} checks, N=${QUERY_N})`,
    cases: [
      defineCase({
        name: 'number[] (recursive find)',
        baseline: true,
        allocIterations: 200,
        setup: () => {
          const edges = createEdgePairs(QUERY_EDGES, QUERY_N);
          const queries = createEdgePairs(QUERY_COUNT, QUERY_N);
          const dsu = new NaiveArrayDsu(QUERY_N);
          for (let i = 0; i < edges.length; i += 2) {
            dsu.union(edges[i], edges[i + 1]);
          }
          return { dsu, queries };
        },
        fn(s) {
          const { dsu, queries } = s;
          let hits = 0;
          for (let i = 0; i < queries.length; i += 2) {
            if (dsu.find(queries[i]) === dsu.find(queries[i + 1])) hits++;
          }
          return hits;
        },
      }),
      defineCase({
        name: 'Dual Int32Array (parent + rank, 2-pass find)',
        allocIterations: 500,
        setup: () => {
          const edges = createEdgePairs(QUERY_EDGES, QUERY_N);
          const queries = createEdgePairs(QUERY_COUNT, QUERY_N);
          const dsu = new DualTypedArrayDsu(QUERY_N);
          for (let i = 0; i < edges.length; i += 2) {
            dsu.union(edges[i], edges[i + 1]);
          }
          return { dsu, queries };
        },
        fn(s) {
          const { dsu, queries } = s;
          let hits = 0;
          for (let i = 0; i < queries.length; i += 2) {
            if (dsu.find(queries[i]) === dsu.find(queries[i + 1])) hits++;
          }
          return hits;
        },
      }),
      defineCase({
        name: 'DisjointSet: connected(a, b)',
        allocIterations: 500,
        setup: () => {
          const edges = createEdgePairs(QUERY_EDGES, QUERY_N);
          const queries = createEdgePairs(QUERY_COUNT, QUERY_N);
          const ds = new DisjointSet(QUERY_N);
          for (let i = 0; i < edges.length; i += 2) {
            ds.unsafeUnion(edges[i], edges[i + 1]);
          }
          return { ds, queries };
        },
        fn(s) {
          const { ds, queries } = s;
          let hits = 0;
          for (let i = 0; i < queries.length; i += 2) {
            if (ds.connected(queries[i], queries[i + 1])) hits++;
          }
          return hits;
        },
      }),
      defineCase({
        name: 'DisjointSet: unsafeConnected(a, b)',
        allocIterations: 500,
        setup: () => {
          const edges = createEdgePairs(QUERY_EDGES, QUERY_N);
          const queries = createEdgePairs(QUERY_COUNT, QUERY_N);
          const ds = new DisjointSet(QUERY_N);
          for (let i = 0; i < edges.length; i += 2) {
            ds.unsafeUnion(edges[i], edges[i + 1]);
          }
          return { ds, queries };
        },
        fn(s) {
          const { ds, queries } = s;
          let hits = 0;
          for (let i = 0; i < queries.length; i += 2) {
            if (ds.unsafeConnected(queries[i], queries[i + 1])) hits++;
          }
          return hits;
        },
      }),
    ],
  });

  await runSuite({
    name: `DisjointSet vs number[] — Dynamic Streaming Growth (${STREAM_N} makeSet + unions)`,
    cases: [
      defineCase({
        name: 'number[] push() + recursive union',
        baseline: true,
        allocIterations: 100,
        setup: () => createEdgePairs(STREAM_N, STREAM_N),
        fn(edges) {
          const p: number[] = [];
          const r: number[] = [];
          const find = (x: number): number => (p[x] === x ? x : (p[x] = find(p[x])));
          for (let i = 0; i < STREAM_N; i++) {
            p.push(i);
            r.push(0);
          }
          let merges = 0;
          for (let i = 0; i < edges.length; i += 2) {
            const ra = find(edges[i]);
            const rb = find(edges[i + 1]);
            if (ra === rb) continue;
            if (r[ra] < r[rb]) p[ra] = rb;
            else if (r[ra] > r[rb]) p[rb] = ra;
            else {
              p[rb] = ra;
              r[ra]++;
            }
            merges++;
          }
          return merges;
        },
      }),
      defineCase({
        name: 'DisjointSet: clear() + makeSet() + unsafeUnion() (reused)',
        allocIterations: 200,
        setup: () => ({
          edges: createEdgePairs(STREAM_N, STREAM_N),
          ds: new DisjointSet(STREAM_N),
        }),
        fn(s) {
          const { edges, ds } = s;
          ds.clear();
          for (let i = 0; i < STREAM_N; i++) {
            ds.makeSet();
          }
          let merges = 0;
          for (let i = 0; i < edges.length; i += 2) {
            if (ds.unsafeUnion(edges[i], edges[i + 1])) merges++;
          }
          return merges;
        },
      }),
      defineCase({
        name: 'DisjointSet: fresh makeSet() + unsafeUnion() (geometric alloc)',
        allocIterations: 100,
        setup: () => createEdgePairs(STREAM_N, STREAM_N),
        fn(edges) {
          const ds = new DisjointSet();
          for (let i = 0; i < STREAM_N; i++) {
            ds.makeSet();
          }
          let merges = 0;
          for (let i = 0; i < edges.length; i += 2) {
            if (ds.unsafeUnion(edges[i], edges[i + 1])) merges++;
          }
          return merges;
        },
      }),
    ],
  });

  await runSuite({
    name: `DisjointSet vs Map<number, number[]> — Group Materialization (N=${GROUPS_N})`,
    cases: [
      defineCase({
        name: 'Map<number, number[]>: manual grouping via find()',
        baseline: true,
        allocIterations: 50,
        setup: () => {
          const edges = createEdgePairs(GROUPS_EDGES, GROUPS_N);
          const ds = new DisjointSet(GROUPS_N);
          for (let i = 0; i < edges.length; i += 2) {
            ds.unsafeUnion(edges[i], edges[i + 1]);
          }
          return ds;
        },
        fn(ds) {
          const map = new Map<number, number[]>();
          const n = ds.size;
          for (let i = 0; i < n; i++) {
            const r = ds.unsafeFind(i);
            let arr = map.get(r);
            if (arr === undefined) {
              arr = [i];
              map.set(r, arr);
            } else {
              arr.push(i);
            }
          }
          return map.size;
        },
      }),
      defineCase({
        name: 'DisjointSet: toGroups()',
        allocIterations: 100,
        setup: () => {
          const edges = createEdgePairs(GROUPS_EDGES, GROUPS_N);
          const ds = new DisjointSet(GROUPS_N);
          for (let i = 0; i < edges.length; i += 2) {
            ds.unsafeUnion(edges[i], edges[i + 1]);
          }
          return ds;
        },
        fn(ds) {
          return ds.toGroups().length;
        },
      }),
    ],
  });

  await runSuite({
    name: `DisjointSet vs Set — Component Root Traversal (N=${QUERY_N})`,
    cases: [
      defineCase({
        name: 'Set<number>: collect roots via find() + for..of',
        baseline: true,
        allocIterations: 100,
        setup: () => {
          const edges = createEdgePairs(QUERY_EDGES, QUERY_N);
          const ds = new DisjointSet(QUERY_N);
          for (let i = 0; i < edges.length; i += 2) {
            ds.unsafeUnion(edges[i], edges[i + 1]);
          }
          return ds;
        },
        fn(ds) {
          const roots = new Set<number>();
          const n = ds.size;
          for (let i = 0; i < n; i++) {
            roots.add(ds.unsafeFind(i));
          }
          let sum = 0;
          for (const r of roots) {
            sum = (sum + r) & 0x3fffffff;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'DisjointSet: roots() + reset() (0-alloc)',
        allocIterations: 1_000,
        setup: () => {
          const edges = createEdgePairs(QUERY_EDGES, QUERY_N);
          const ds = new DisjointSet(QUERY_N);
          for (let i = 0; i < edges.length; i += 2) {
            ds.unsafeUnion(edges[i], edges[i + 1]);
          }
          return ds.roots();
        },
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum = (sum + step.value) & 0x3fffffff;
            step = iter.next();
          }
          return sum;
        },
      }),
      defineCase({
        name: 'DisjointSet: for..of',
        allocIterations: 500,
        setup: () => {
          const edges = createEdgePairs(QUERY_EDGES, QUERY_N);
          const ds = new DisjointSet(QUERY_N);
          for (let i = 0; i < edges.length; i += 2) {
            ds.unsafeUnion(edges[i], edges[i + 1]);
          }
          return ds;
        },
        fn(ds) {
          let sum = 0;
          for (const r of ds) {
            sum = (sum + r) & 0x3fffffff;
          }
          return sum;
        },
      }),
    ],
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runDisjointSetBenchmarks();
}