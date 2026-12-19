// tests/algorithms/graph/dijkstra.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../src/errors';
import { IteratorKind } from '../../../src';
import type { IForwardIterator } from '../../../src';
import { DirectedGraph } from '../../../src';
import { Graph } from '../../../src';
import type { IReadonlyGraph } from '../../../src';
import type { IReadonlyDirectedGraph } from '../../../src';
import { dijkstra, dijkstraAll } from '../../../src';
import type {
  IDijkstraTree,
  IWeightedPathOptions,
  IWeightedPathResult
} from '../../../src/algorithms/graph';

function createCustomWeightedGraph<K, E>(
  directed: boolean,
  vertices: readonly K[],
  edges: readonly (readonly [K, K, E])[],
  exposeInEdges = true
): IReadonlyGraph<K, void, E> {
  const vertexSet = new Set<K>(vertices);
  const adjOut = new Map<K, [K, K, E][]>();
  const adjIn = new Map<K, [K, K, E][]>();

  for (const v of vertices) {
    adjOut.set(v, []);
    adjIn.set(v, []);
  }
  for (const [u, v, d] of edges) {
    vertexSet.add(u);
    vertexSet.add(v);
    if (!adjOut.has(u)) adjOut.set(u, []);
    if (!adjOut.has(v)) adjOut.set(v, []);
    if (!adjIn.has(u)) adjIn.set(u, []);
    if (!adjIn.has(v)) adjIn.set(v, []);
    adjOut.get(u)!.push([u, v, d]);
    adjIn.get(v)!.push([u, v, d]);
    if (!directed && u !== v) {
      adjOut.get(v)!.push([u, v, d]);
    }
  }

  const makeIter = <T>(items: readonly T[]): IForwardIterator<T> => {
    let cursor = 0;
    const step = { value: undefined as unknown as T, done: false };
    const it: IForwardIterator<T> = {
      kind: IteratorKind.Forward,
      get index(): number {
        return cursor;
      },
      next() {
        if (cursor < items.length) {
          step.value = items[cursor++];
          step.done = false;
          return step as { value: T; done: false };
        }
        return { value: undefined, done: true };
      },
      reset(): void {
        cursor = 0;
      },
      [Symbol.iterator](): Iterator<T> {
        return it;
      }
    };
    return it;
  };

  const base: IReadonlyGraph<K, void, E> = {
    get vertexCount(): number {
      return vertexSet.size;
    },
    get edgeCount(): number {
      return edges.length;
    },
    get vertexCapacity(): number {
      return vertexSet.size;
    },
    get edgeCapacity(): number {
      return edges.length;
    },
    get isEmpty(): boolean {
      return vertexSet.size === 0;
    },
    get isDirected(): boolean {
      return directed;
    },
    hasVertex(key: K): boolean {
      return vertexSet.has(key);
    },
    getVertex(): undefined {
      return undefined;
    },
    hasEdge(from: K, to: K): boolean {
      return (adjOut.get(from) ?? []).some(
        ([u, v]) => (u === from && v === to) || (!directed && u === to && v === from)
      );
    },
    getEdge(from: K, to: K): E | undefined {
      const found = (adjOut.get(from) ?? []).find(
        ([u, v]) => (u === from && v === to) || (!directed && u === to && v === from)
      );
      return found?.[2];
    },
    degree(key: K): number {
      return directed
        ? (adjOut.get(key)?.length ?? 0) + (adjIn.get(key)?.length ?? 0)
        : (adjOut.get(key)?.length ?? 0);
    },
    vertices(): IForwardIterator<K> {
      return makeIter([...vertexSet]);
    },
    vertexEntries(): IForwardIterator<[K, void]> {
      return makeIter([...vertexSet].map((k) => [k, undefined]));
    },
    edges(): IForwardIterator<[K, K, E]> {
      return makeIter(edges.map(([u, v, d]) => [u, v, d]));
    },
    neighbors(key: K): IForwardIterator<K> {
      const list = (adjOut.get(key) ?? []).map(([u, v]) =>
        directed ? v : u === key ? v : u
      );
      return makeIter(list);
    },
    incidentEdges(key: K): IForwardIterator<[K, K, E]> {
      return makeIter(adjOut.get(key) ?? []);
    },
    clone() {
      return createCustomWeightedGraph(directed, vertices, edges, exposeInEdges);
    },
    toArray(): K[] {
      return [...vertexSet];
    },
    edgesToArray(): [K, K, E][] {
      return edges.map(([u, v, d]) => [u, v, d]);
    },
    toString(): string {
      return 'CustomWeightedGraph';
    },
    toJSON() {
      return {
        directed,
        vertices: [...vertexSet].map((k) => [k, undefined] as [K, void]),
        edges: edges.map(([u, v, d]) => [u, v, d] as [K, K, E])
      };
    },
    valueOf(): K[] {
      return [...vertexSet];
    },
    [Symbol.iterator](): Iterator<K> {
      return makeIter([...vertexSet]);
    }
  };

  if (directed && exposeInEdges) {
    (base as unknown as { inEdges: (k: K) => IForwardIterator<[K, K, E]> }).inEdges = (
      key: K
    ) => makeArrayIter(adjIn.get(key) ?? []);
  }

  function makeArrayIter<T>(items: readonly T[]): IForwardIterator<T> {
    return makeIter(items);
  }

  return base;
}

function oracleDijkstra<K, E>(
  vertices: readonly K[],
  adj: Map<K, { to: K; data: E }[]>,
  source: K,
  getWeight: (d: E, u: K, v: K) => number
): Map<K, number> {
  const dist = new Map<K, number>();
  if (!adj.has(source)) return dist;
  for (const v of vertices) {
    dist.set(v, Infinity);
  }
  dist.set(source, 0);

  const visited = new Set<K>();
  for (;;) {
    let bestU: K | undefined;
    let bestD = Infinity;
    let found = false;

    for (const [k, d] of dist) {
      if (!visited.has(k) && d < bestD) {
        bestD = d;
        bestU = k;
        found = true;
      }
    }
    if (!found) break;
    const u = bestU as K;
    visited.add(u);

    for (const edge of adj.get(u) ?? []) {
      const w = getWeight(edge.data, u, edge.to);
      const nd = bestD + w;
      if (nd < dist.get(edge.to)!) {
        dist.set(edge.to, nd);
      }
    }
  }

  for (const [k, d] of dist) {
    if (d === Infinity) {
      dist.delete(k);
    }
  }
  return dist;
}

describe('Dijkstra Shortest-Path Algorithms (dijkstra & dijkstraAll)', () => {
  describe('Validation, weight rules, and empty/absent boundaries', () => {
    it('validates graph, direction, and numeric non-negative finite weights strictly', () => {
      expect(() =>
        dijkstra(null as unknown as IReadonlyGraph<string>, 'A', 'B')
      ).toThrow(StdError);
      expect(() =>
        dijkstraAll(undefined as unknown as IReadonlyGraph<string>, 'A')
      ).toThrow(StdError);

      const dg = new DirectedGraph<string, void, unknown>();
      dg.addEdge('A', 'B', 1);
      expect(() =>
        dijkstra(dg, 'A', 'B', { direction: 'side' as unknown as 'out' })
      ).toThrow(StdError);

      // Non-numeric payload without getWeight throws TypeError
      const strGraph = new DirectedGraph<string, void, string>();
      strGraph.addEdge('A', 'B', '5');
      expect(() => dijkstra(strGraph, 'A', 'B')).toThrow(StdError);
      expect(() => dijkstraAll(strGraph, 'A')).toThrow(StdError);

      // Negative, NaN, and Infinity weights throw RangeError
      for (const badWeight of [-1, -0.001, Number.NaN, Infinity, -Infinity]) {
        const bad = new DirectedGraph<string, void, number>();
        bad.addEdge('A', 'B', badWeight);
        expect(() => dijkstra(bad, 'A', 'B')).toThrow(StdError);
        expect(() => dijkstraAll(bad, 'A')).toThrow(StdError);
      }

      // getWeight return value validation
      const objGraph = new DirectedGraph<string, void, { w: number }>();
      objGraph.addEdge('A', 'B', { w: -5 });
      expect(() =>
        dijkstra(objGraph, 'A', 'B', { getWeight: (d) => d.w })
      ).toThrow(StdError);
      expect(() =>
        dijkstra(objGraph, 'A', 'B', {
          getWeight: () => 'bad' as unknown as number
        })
      ).toThrow(StdError);
    });

    it('defaults undefined edge payloads to weight 1 and normalizes -0 to +0', () => {
      const unweighted = new DirectedGraph<string>();
      unweighted.addEdge('A', 'B');
      unweighted.addEdge('B', 'C');
      expect(dijkstra(unweighted, 'A', 'C')).toEqual({
        path: ['A', 'B', 'C'],
        distance: 2
      });

      const zeroEdge = new DirectedGraph<string, void, number>();
      zeroEdge.addEdge('A', 'B', -0);
      const res = dijkstra(zeroEdge, 'A', 'B');
      expect(res).toBeDefined();
      expect(res!.path).toEqual(['A', 'B']);
      expect(Object.is(res!.distance, +0)).toBe(true);
    });

    it('returns undefined for missing endpoints or unreachable targets and handles source === target', () => {
      const dg = new DirectedGraph<string, void, number>();
      dg.addEdge('A', 'B', 3);
      dg.addVertex('ISO');

      expect(dijkstra(dg, 'MISSING', 'B')).toBeUndefined();
      expect(dijkstra(dg, 'A', 'MISSING')).toBeUndefined();
      expect(dijkstra(dg, 'B', 'A')).toBeUndefined();
      expect(dijkstra(dg, 'A', 'ISO')).toBeUndefined();
      expect(dijkstra(dg, 'A', 'A')).toEqual({ path: ['A'], distance: 0 });

      expect(dijkstraAll(dg, 'MISSING')).toBeUndefined();
      const tree = dijkstraAll(dg, 'A')!;
      expect(tree.distances).toEqual(
        new Map([
          ['A', 0],
          ['B', 3]
        ])
      );
      expect(tree.parents).toEqual(
        new Map<string, string | undefined>([
          ['A', undefined],
          ['B', 'A']
        ])
      );
      expect(tree.pathTo('A')).toEqual(['A']);
      expect(tree.pathTo('B')).toEqual(['A', 'B']);
      expect(tree.pathTo('ISO')).toBeUndefined();
      expect(tree.pathTo('MISSING')).toBeUndefined();
    });
  });

  describe('Weighted shortest paths, getWeight, canTraverse, direction, and edge cases', () => {
    it('prefers lower-weight multi-hop paths over higher-weight direct edges', () => {
      const dg = new DirectedGraph<string, void, number>();
      dg.setEdge('A', 'D', 10)
        .setEdge('A', 'B', 1)
        .setEdge('B', 'C', 2)
        .setEdge('C', 'D', 3)
        .setEdge('D', 'D', 0) // zero-weight self-loop
        .setEdge('B', 'E', 0)
        .setEdge('E', 'D', 1); // A -> B (1) -> E (0) -> D (1) = 2

      expect(dijkstra(dg, 'A', 'D')).toEqual({
        path: ['A', 'B', 'E', 'D'],
        distance: 2
      });

      const tree = dijkstraAll(dg, 'A')!;
      expect(tree.distances.get('D')).toBe(2);
      expect(tree.pathTo('D')).toEqual(['A', 'B', 'E', 'D']);
    });

    it('supports custom getWeight(data, from, to), canTraverse before weight validation, and direction: in', () => {
      interface EdgeInfo {
        readonly cost: number;
        readonly blocked?: boolean;
      }
      const dg = new DirectedGraph<string, void, EdgeInfo>();
      dg.setEdge('A', 'B', { cost: -999, blocked: true }) // negative cost on blocked edge must NOT throw!
        .setEdge('A', 'C', { cost: 4 })
        .setEdge('C', 'B', { cost: 2 })
        .setEdge('B', 'D', { cost: 3 });

      const seenCalls: [string, string, number][] = [];
      const res = dijkstra(dg, 'A', 'D', {
        canTraverse: (_to, _from, data, depth) => {
          seenCalls.push([_from, _to, depth]);
          return data.blocked !== true;
        },
        getWeight: (data) => data.cost
      });

      expect(res).toEqual({
        path: ['A', 'C', 'B', 'D'],
        distance: 9
      });
      expect(seenCalls).toContainEqual(['A', 'B', 1]);
      expect(seenCalls).toContainEqual(['A', 'C', 1]);
      expect(seenCalls).toContainEqual(['C', 'B', 2]);
      expect(seenCalls).toContainEqual(['B', 'D', 3]);

      // Reverse direction: 'in' starting from D
      const revWeights: [string, string][] = [];
      const revRes = dijkstra(dg, 'D', 'A', {
        direction: 'in',
        canTraverse: (_to, _from, data) => data.blocked !== true,
        getWeight: (data, from, to) => {
          revWeights.push([from, to]);
          return data.cost;
        }
      });
      expect(revRes).toEqual({
        path: ['D', 'B', 'C', 'A'],
        distance: 9
      });
      expect(revWeights).toContainEqual(['D', 'B']);
    });

    it('works on undirected Graph, fragmented pools, SameValueZero keys, and undefined vertex keys', () => {
      const ug = new Graph<unknown, void, number>();
      ug.setEdge('DEAD', 'A', 1);
      ug.removeVertex('DEAD');

      ug.setEdge(Number.NaN, -0, 2)
        .setEdge(+0, undefined, 3)
        .setEdge(undefined, 'END', 4)
        .setEdge(Number.NaN, 'END', 50);

      const res = dijkstra(ug, 'END', Number.NaN);
      expect(res).toEqual({
        path: ['END', undefined, 0, Number.NaN],
        distance: 9
      });

      const tree = dijkstraAll(ug, 'END')!;
      expect(tree.distances.get(Number.NaN)).toBe(9);
      expect(tree.pathTo(Number.NaN)).toEqual(['END', undefined, 0, Number.NaN]);
      expect(tree.pathTo(undefined)).toEqual(['END', undefined]);
      expect(tree.pathTo('END')).toEqual(['END']);
    });
  });

  describe('Generic IReadonlyGraph fallback', () => {
    it('supports undirected and directed custom graphs (with and without inEdges)', () => {
      const ug = createCustomWeightedGraph<string, number>(
        false,
        ['A', 'B', 'C', 'D'],
        [
          ['A', 'B', 2],
          ['B', 'C', 3],
          ['A', 'C', 10],
          ['C', 'D', 1]
        ]
      );
      expect(dijkstra(ug, 'D', 'A')).toEqual({
        path: ['D', 'C', 'B', 'A'],
        distance: 6
      });
      expect(dijkstraAll(ug, 'A')!.pathTo('D')).toEqual(['A', 'B', 'C', 'D']);

      // Directed custom graph WITH inEdges
      const dgWithIn = createCustomWeightedGraph<string, number>(
        true,
        ['A', 'B', 'C'],
        [
          ['A', 'B', 2],
          ['B', 'C', 3],
          ['A', 'C', 10]
        ],
        true
      );
      expect(dijkstra(dgWithIn, 'C', 'A', { direction: 'in' })).toEqual({
        path: ['C', 'B', 'A'],
        distance: 5
      });

      // Directed custom graph WITHOUT inEdges
      const dgNoIn = createCustomWeightedGraph<string, number>(
        true,
        ['A', 'B', 'C'],
        [
          ['A', 'B', 2],
          ['B', 'C', 3],
          ['A', 'C', 10]
        ],
        false
      ) as IReadonlyDirectedGraph<string, void, number>;
      expect(dijkstra(dgNoIn, 'C', 'A', { direction: 'in' })).toEqual({
        path: ['C', 'B', 'A'],
        distance: 5
      });
      expect(dijkstraAll(dgNoIn, 'C', { direction: 'in' })!.pathTo('A')).toEqual([
        'C',
        'B',
        'A'
      ]);
    });
  });

  describe('Randomized oracle verification (xorshift32)', () => {
    it('matches reference O(V^2) Dijkstra oracle on random weighted directed & undirected graphs', () => {
      let state = 0xabcdef01;
      const rand = (): number => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
      };

      for (let trial = 0; trial < 30; trial++) {
        const directed = (trial & 1) === 0;
        const n = 20;
        const keys = Array.from({ length: n }, (_, i) => `v${i}`);
        const dg = directed ? new DirectedGraph<string, void, number>() : null;
        const ug = directed ? null : new Graph<string, void, number>();
        const g: IReadonlyGraph<string, void, number> = dg ?? ug!;

        for (const k of keys) {
          if (dg) dg.addVertex(k);
          else ug!.addVertex(k);
        }

        for (let e = 0; e < 50; e++) {
          const u = keys[rand() % n];
          const v = keys[rand() % n];
          const w = rand() % 20; // includes 0-weight edges
          if (dg) dg.setEdge(u, v, w);
          else ug!.setEdge(u, v, w);
        }

        for (let r = 0; r < 3; r++) {
          const dead = keys[rand() % n];
          if (dg) dg.removeVertex(dead);
          else ug!.removeVertex(dead);
        }

        const liveVertices = g.toArray();
        const adj = new Map<string, { to: string; data: number }[]>();
        for (const v of liveVertices) {
          adj.set(v, []);
        }
        for (const [u, v, d] of g.edges()) {
          adj.get(u)!.push({ to: v, data: d });
          if (!directed && u !== v) {
            adj.get(v)!.push({ to: u, data: d });
          }
        }

        const source = keys[rand() % n];
        const oracle = oracleDijkstra(liveVertices, adj, source, (d) => d);
        const tree = dijkstraAll(g, source);

        if (!g.hasVertex(source)) {
          expect(tree).toBeUndefined();
          continue;
        }

        expect(tree).toBeDefined();
        expect(tree!.distances).toEqual(oracle);

        for (const target of liveVertices) {
          const expectedDist = oracle.get(target);
          const single = dijkstra(g, source, target);
          const treePath = tree!.pathTo(target);

          if (expectedDist === undefined) {
            expect(single).toBeUndefined();
            expect(treePath).toBeUndefined();
          } else {
            expect(single).toBeDefined();
            expect(single!.distance).toBe(expectedDist);
            expect(single!.path[0]).toBe(source);
            expect(single!.path[single!.path.length - 1]).toBe(target);

            let pathSum = 0;
            for (let i = 0; i < single!.path.length - 1; i++) {
              const u = single!.path[i];
              const v = single!.path[i + 1];
              expect(g.hasEdge(u, v)).toBe(true);
              pathSum += g.getEdge(u, v)!;
            }
            expect(pathSum).toBe(expectedDist);

            expect(treePath).toBeDefined();
            expect(treePath![0]).toBe(source);
            expect(treePath![treePath!.length - 1]).toBe(target);
            let treeSum = 0;
            for (let i = 0; i < treePath!.length - 1; i++) {
              treeSum += g.getEdge(treePath![i], treePath![i + 1])!;
            }
            expect(treeSum).toBe(expectedDist);
          }
        }
      }
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const dg = new DirectedGraph<string, void, number>();
      // @ts-expect-error target key must match graph key type
      dijkstra(dg, 'A', 123);
      // @ts-expect-error source key must match graph key type
      dijkstraAll(dg, 123);
      // @ts-expect-error direction must be 'out' | 'in'
      dijkstra(dg, 'A', 'B', { direction: 'left' });
      // @ts-expect-error edgeData type in getWeight must be number
      dijkstra(dg, 'A', 'B', { getWeight: (d: string) => d.length });
    };

    it('exposes exact weighted path result and tree types', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const dg = new DirectedGraph<string, void, number>();
      const opts: IWeightedPathOptions<string, number> = {
        getWeight: (d) => d,
        canTraverse: (_to, _from, d, depth) => d > 0 && depth < 10,
        direction: 'out'
      };

      expectTypeOf(dijkstra(dg, 'A', 'B', opts)).toEqualTypeOf<
        IWeightedPathResult<string> | undefined
      >();
      expectTypeOf(dijkstraAll(dg, 'A', opts)).toEqualTypeOf<
        IDijkstraTree<string> | undefined
      >();
    });
  });
});