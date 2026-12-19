// tests/algorithms/graph/topological-sort.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../src/errors';
import { IteratorKind } from '../../../src';
import type { IForwardIterator } from '../../../src';
import { DirectedGraph } from '../../../src';
import type { IReadonlyDirectedGraph } from '../../../src';
import { Graph } from '../../../src';
import { topologicalSort } from '../../../src';

function assertValidTopologicalOrder<K, V, E>(
  graph: IReadonlyDirectedGraph<K, V, E>,
  order: K[] | undefined
): void {
  expect(order).toBeDefined();
  const arr = order!;
  expect(arr).toHaveLength(graph.vertexCount);

  const pos = new Map<K, number>();
  for (let i = 0; i < arr.length; i++) {
    const key = arr[i];
    expect(graph.hasVertex(key)).toBe(true);
    expect(pos.has(key)).toBe(false);
    pos.set(key, i);
  }
  expect(pos.size).toBe(graph.vertexCount);

  for (const [u, v] of graph.edges()) {
    expect(pos.get(u)!).toBeLessThan(pos.get(v)!);
  }
}

function createCustomDirectedGraph<K>(
  vertices: readonly K[],
  edges: readonly (readonly [K, K])[],
  exposeInDegree = true
): IReadonlyDirectedGraph<K, void, void> {
  const vertexSet = new Set<K>(vertices);
  const adjOut = new Map<K, K[]>();
  const adjIn = new Map<K, K[]>();

  for (const v of vertices) {
    adjOut.set(v, []);
    adjIn.set(v, []);
  }
  for (const [u, v] of edges) {
    vertexSet.add(u);
    vertexSet.add(v);
    if (!adjOut.has(u)) adjOut.set(u, []);
    if (!adjOut.has(v)) adjOut.set(v, []);
    if (!adjIn.has(u)) adjIn.set(u, []);
    if (!adjIn.has(v)) adjIn.set(v, []);
    adjOut.get(u)!.push(v);
    adjIn.get(v)!.push(u);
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

  const base: Record<string, unknown> = {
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
    isDirected: true,
    hasVertex(key: K): boolean {
      return vertexSet.has(key);
    },
    getVertex(): undefined {
      return undefined;
    },
    hasEdge(from: K, to: K): boolean {
      return (adjOut.get(from) ?? []).includes(to);
    },
    getEdge(): undefined {
      return undefined;
    },
    outDegree(key: K): number {
      return adjOut.get(key)?.length ?? 0;
    },
    degree(key: K): number {
      return (adjOut.get(key)?.length ?? 0) + (adjIn.get(key)?.length ?? 0);
    },
    vertices(): IForwardIterator<K> {
      return makeIter([...vertexSet]);
    },
    vertexEntries(): IForwardIterator<[K, void]> {
      return makeIter([...vertexSet].map((k) => [k, undefined]));
    },
    edges(): IForwardIterator<[K, K, void]> {
      return makeIter(edges.map(([u, v]) => [u, v, undefined]));
    },
    neighbors(key: K): IForwardIterator<K> {
      return makeIter(adjOut.get(key) ?? []);
    },
    outNeighbors(key: K): IForwardIterator<K> {
      return makeIter(adjOut.get(key) ?? []);
    },
    inNeighbors(key: K): IForwardIterator<K> {
      return makeIter(adjIn.get(key) ?? []);
    },
    incidentEdges(key: K): IForwardIterator<[K, K, void]> {
      const inc: [K, K, void][] = [
        ...(adjOut.get(key) ?? []).map((v): [K, K, void] => [key, v, undefined]),
        ...(adjIn.get(key) ?? [])
          .filter((u) => u !== key)
          .map((u): [K, K, void] => [u, key, undefined])
      ];
      return makeIter(inc);
    },
    outEdges(key: K): IForwardIterator<[K, K, void]> {
      return makeIter(
        (adjOut.get(key) ?? []).map((v): [K, K, void] => [key, v, undefined])
      );
    },
    inEdges(key: K): IForwardIterator<[K, K, void]> {
      return makeIter(
        (adjIn.get(key) ?? []).map((u): [K, K, void] => [u, key, undefined])
      );
    },
    sources(): IForwardIterator<K> {
      return makeIter([...vertexSet].filter((k) => (adjIn.get(k)?.length ?? 0) === 0));
    },
    sinks(): IForwardIterator<K> {
      return makeIter([...vertexSet].filter((k) => (adjOut.get(k)?.length ?? 0) === 0));
    },
    transpose() {
      return createCustomDirectedGraph(
        vertices,
        edges.map(([u, v]) => [v, u]),
        exposeInDegree
      );
    },
    clone() {
      return createCustomDirectedGraph(vertices, edges, exposeInDegree);
    },
    toArray(): K[] {
      return [...vertexSet];
    },
    edgesToArray(): [K, K, void][] {
      return edges.map(([u, v]) => [u, v, undefined]);
    },
    toString(): string {
      return 'CustomDirectedGraph';
    },
    toJSON() {
      return {
        directed: true,
        vertices: [...vertexSet].map((k) => [k, undefined] as [K, void]),
        edges: edges.map(([u, v]) => [u, v, undefined] as [K, K, void])
      };
    },
    valueOf(): K[] {
      return [...vertexSet];
    },
    [Symbol.iterator](): Iterator<K> {
      return makeIter([...vertexSet]);
    }
  };

  if (exposeInDegree) {
    base.inDegree = (key: K): number => adjIn.get(key)?.length ?? 0;
  }

  return base as unknown as IReadonlyDirectedGraph<K, void, void>;
}

function oracleHasDirectedCycle<K, V, E>(
  graph: IReadonlyDirectedGraph<K, V, E>
): boolean {
  const color = new Map<K, number>();
  const dfs = (u: K): boolean => {
    color.set(u, 1);
    for (const v of graph.outNeighbors(u)) {
      const c = color.get(v) ?? 0;
      if (c === 1) return true;
      if (c === 0 && dfs(v)) return true;
    }
    color.set(u, 2);
    return false;
  };
  for (const v of graph.vertices()) {
    if ((color.get(v) ?? 0) === 0 && dfs(v)) {
      return true;
    }
  }
  return false;
}

describe('Topological Sort Algorithm (topologicalSort)', () => {
  describe('Input validation and trivial boundary graphs', () => {
    it('throws TypeError for undirected graphs and null/non-object inputs', () => {
      const ug = new Graph<string>();
      ug.addEdge('A', 'B');

      expect(() =>
        topologicalSort(ug as unknown as IReadonlyDirectedGraph<string>)
      ).toThrow(StdError);
      expect(() =>
        topologicalSort(null as unknown as IReadonlyDirectedGraph<string>)
      ).toThrow(StdError);
      expect(() =>
        topologicalSort(undefined as unknown as IReadonlyDirectedGraph<string>)
      ).toThrow(StdError);
    });

    it('handles empty, single-vertex, and edgeless graphs', () => {
      const empty = new DirectedGraph<string>();
      expect(topologicalSort(empty)).toEqual([]);

      const single = new DirectedGraph<string>();
      single.addVertex('ONLY');
      expect(topologicalSort(single)).toEqual(['ONLY']);

      const isolated = new DirectedGraph<string>();
      isolated.extendVertices(['A', 'B', 'C']);
      assertValidTopologicalOrder(isolated, topologicalSort(isolated));
    });
  });

  describe('DAGs, cycles, pool fragmentation, SameValueZero, and deep chains', () => {
    it('orders linear chains, diamonds, and multi-component DAGs validly', () => {
      const dg = new DirectedGraph<string>();
      dg.addEdge('A', 'B');
      dg.addEdge('A', 'C');
      dg.addEdge('B', 'D');
      dg.addEdge('C', 'D');
      dg.addEdge('D', 'E');
      // Second disconnected DAG component
      dg.addEdge('X', 'Y');
      dg.addVertex('ISO');

      assertValidTopologicalOrder(dg, topologicalSort(dg));
    });

    it('returns undefined when any cycle or self-loop exists and succeeds once broken', () => {
      // Self-loop
      const selfLoop = new DirectedGraph<string>();
      selfLoop.addEdge('A', 'A');
      expect(topologicalSort(selfLoop)).toBeUndefined();

      // 2-cycle
      const twoCycle = new DirectedGraph<string>();
      twoCycle.addEdge('A', 'B');
      twoCycle.addEdge('B', 'A');
      expect(topologicalSort(twoCycle)).toBeUndefined();

      // Tail leading into a 3-cycle + separate acyclic component
      const mixed = new DirectedGraph<string>();
      mixed.addEdge('ROOT', 'A');
      mixed.addEdge('A', 'B');
      mixed.addEdge('B', 'C');
      mixed.addEdge('C', 'A');
      mixed.addEdge('OK1', 'OK2');
      expect(topologicalSort(mixed)).toBeUndefined();

      // Break the cycle -> topological sort now succeeds
      mixed.removeEdge('C', 'A');
      assertValidTopologicalOrder(mixed, topologicalSort(mixed));
    });

    it('handles fragmented vertex/edge pools and SameValueZero keys', () => {
      const dg = new DirectedGraph<unknown>();
      const obj = { id: 1 };
      dg.addEdge('del1', 'A');
      dg.addEdge('A', 'del2');
      dg.addEdge('del2', 'B');
      dg.removeVertex('del1');
      dg.removeVertex('del2');

      dg.addEdge(Number.NaN, -0);
      dg.addEdge(+0, obj);
      dg.addEdge(obj, 'B');

      assertValidTopologicalOrder(dg, topologicalSort(dg));
    });

    it('sorts deep 15,000-vertex DAG chains iteratively without stack overflow', () => {
      const n = 15_000;
      const dg = new DirectedGraph<number>({
        initialVertexCapacity: n,
        initialEdgeCapacity: n - 1
      });
      for (let i = 0; i < n - 1; i++) {
        dg.addEdge(i, i + 1);
      }

      const order = topologicalSort(dg);
      expect(order).toBeDefined();
      expect(order!.length).toBe(n);
      expect(order![0]).toBe(0);
      expect(order![n - 1]).toBe(n - 1);
    });
  });

  describe('Generic IReadonlyDirectedGraph fallback', () => {
    it('supports custom directed graphs both with and without inDegree()', () => {
      const dagWithInDeg = createCustomDirectedGraph(
        ['A', 'B', 'C', 'D'],
        [
          ['A', 'B'],
          ['A', 'C'],
          ['B', 'D'],
          ['C', 'D']
        ],
        true
      );
      assertValidTopologicalOrder(dagWithInDeg, topologicalSort(dagWithInDeg));

      const dagNoInDeg = createCustomDirectedGraph(
        ['A', 'B', 'C', 'D'],
        [
          ['A', 'B'],
          ['A', 'C'],
          ['B', 'D'],
          ['C', 'D']
        ],
        false
      );
      assertValidTopologicalOrder(dagNoInDeg, topologicalSort(dagNoInDeg));

      const cyclicCustom = createCustomDirectedGraph(
        ['A', 'B', 'C'],
        [
          ['A', 'B'],
          ['B', 'C'],
          ['C', 'A']
        ],
        false
      );
      expect(topologicalSort(cyclicCustom)).toBeUndefined();
    });
  });

  describe('Randomized oracle verification (xorshift32)', () => {
    it('returns valid order for random DAGs and undefined iff a cycle exists on arbitrary directed graphs', () => {
      let state = 0xdeadbeef;
      const rand = (): number => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
      };

      // 1. Guaranteed DAGs (random topological permutation + forward-only edges + deletions)
      for (let trial = 0; trial < 25; trial++) {
        const n = 30;
        const perm = Array.from({ length: n }, (_, i) => `n${i}`);
        for (let i = n - 1; i > 0; i--) {
          const j = rand() % (i + 1);
          const tmp = perm[i];
          perm[i] = perm[j];
          perm[j] = tmp;
        }

        const dg = new DirectedGraph<string>();
        for (const k of perm) {
          dg.addVertex(k);
        }
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            if (rand() % 5 === 0) {
              dg.addEdge(perm[i], perm[j]);
            }
          }
        }
        for (let r = 0; r < 4; r++) {
          dg.removeVertex(`n${rand() % n}`);
        }

        assertValidTopologicalOrder(dg, topologicalSort(dg));
      }

      // 2. Arbitrary directed graphs (may or may not have cycles)
      for (let trial = 0; trial < 30; trial++) {
        const n = 16;
        const dg = new DirectedGraph<string>();
        for (let i = 0; i < n; i++) {
          dg.addVertex(`v${i}`);
        }
        const edgeCount = rand() % 28;
        for (let e = 0; e < edgeCount; e++) {
          dg.addEdge(`v${rand() % n}`, `v${rand() % n}`);
        }
        for (let r = 0; r < 2; r++) {
          dg.removeVertex(`v${rand() % n}`);
        }

        const hasCycleOracle = oracleHasDirectedCycle(dg);
        const order = topologicalSort(dg);
        if (hasCycleOracle) {
          expect(order).toBeUndefined();
        } else {
          assertValidTopologicalOrder(dg, order);
        }
      }
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ug = new Graph<string>();
      // @ts-expect-error topologicalSort requires a directed graph
      topologicalSort(ug);

      const dg = new DirectedGraph<number>();
      // @ts-expect-error return type is number[] | undefined, not number[]
      const strictArr: number[] = topologicalSort(dg);
      void strictArr;
    };

    it('exposes exact return type', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const dg = new DirectedGraph<string, number, boolean>();
      expectTypeOf(topologicalSort(dg)).toEqualTypeOf<string[] | undefined>();
    });
  });
});