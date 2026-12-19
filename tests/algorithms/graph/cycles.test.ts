// tests/algorithms/graph/cycles.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../src/errors';
import { IteratorKind } from '../../../src';
import type { IForwardIterator } from '../../../src';
import { DirectedGraph } from '../../../src/containers/graph/directed-graph';
import { Graph } from '../../../src/containers/graph/graph';
import type { IReadonlyGraph } from '../../../src/containers/graph/interfaces';
import {
  findCycle,
  hasCycle,
  topologicalSort
} from '../../../src/algorithms/graph';

function sameValueZero<T>(a: T, b: T): boolean {
  return a === b || (a !== a && b !== b);
}

function assertValidCycle<K, V, E>(
  graph: IReadonlyGraph<K, V, E>,
  cycle: K[] | undefined,
  allowParallelUndirected = false
): void {
  expect(cycle).toBeDefined();
  const arr = cycle!;
  expect(arr.length).toBeGreaterThanOrEqual(2);
  expect(sameValueZero(arr[0], arr[arr.length - 1])).toBe(true);

  const uniqueInternal = new Set<K>();
  for (let i = 0; i < arr.length - 1; i++) {
    const u = arr[i];
    const v = arr[i + 1];
    expect(graph.hasVertex(u)).toBe(true);
    expect(uniqueInternal.has(u)).toBe(false);
    uniqueInternal.add(u);
    expect(graph.hasEdge(u, v)).toBe(true);
  }

  if (!graph.isDirected && !allowParallelUndirected && arr.length > 2) {
    expect(arr.length).toBeGreaterThanOrEqual(4);
  }
}

function createCustomReadonlyGraph<K>(
  directed: boolean,
  vertices: readonly K[],
  edges: readonly (readonly [K, K])[]
): IReadonlyGraph<K, void, void> {
  const vertexSet = new Set<K>(vertices);
  const adj = new Map<K, K[]>();

  for (const v of vertices) {
    adj.set(v, []);
  }
  for (const [u, v] of edges) {
    vertexSet.add(u);
    vertexSet.add(v);
    if (!adj.has(u)) adj.set(u, []);
    if (!adj.has(v)) adj.set(v, []);
    adj.get(u)!.push(v);
    if (!directed && !sameValueZero(u, v)) {
      adj.get(v)!.push(u);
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

  return {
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
      return (adj.get(from) ?? []).some((n) => sameValueZero(n, to));
    },
    getEdge(): undefined {
      return undefined;
    },
    degree(key: K): number {
      return adj.get(key)?.length ?? 0;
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
      return makeIter(adj.get(key) ?? []);
    },
    incidentEdges(key: K): IForwardIterator<[K, K, void]> {
      return makeIter(
        (adj.get(key) ?? []).map((n): [K, K, void] => [key, n, undefined])
      );
    },
    clone() {
      return createCustomReadonlyGraph(directed, vertices, edges);
    },
    toArray(): K[] {
      return [...vertexSet];
    },
    edgesToArray(): [K, K, void][] {
      return edges.map(([u, v]) => [u, v, undefined]);
    },
    toString(): string {
      return 'CustomGraph';
    },
    toJSON() {
      return {
        directed,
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
}

describe('Graph Cycle Detection Algorithms (hasCycle & findCycle)', () => {
  describe('Input validation, empty graphs, and edgeless graphs', () => {
    it('throws TypeError for null/non-object inputs', () => {
      expect(() =>
        hasCycle(null as unknown as IReadonlyGraph<string>)
      ).toThrow(StdError);
      expect(() =>
        findCycle(undefined as unknown as IReadonlyGraph<string>)
      ).toThrow(StdError);
    });

    it('returns false / undefined on empty and edgeless directed & undirected graphs', () => {
      const dg = new DirectedGraph<string>();
      const ug = new Graph<string>();

      expect(hasCycle(dg)).toBe(false);
      expect(findCycle(dg)).toBeUndefined();
      expect(hasCycle(ug)).toBe(false);
      expect(findCycle(ug)).toBeUndefined();

      dg.extendVertices(['A', 'B', 'C']);
      ug.extendVertices(['A', 'B', 'C']);

      expect(hasCycle(dg)).toBe(false);
      expect(findCycle(dg)).toBeUndefined();
      expect(hasCycle(ug)).toBe(false);
      expect(findCycle(ug)).toBeUndefined();
    });
  });

  describe('Undirected Graph cycle detection', () => {
    it('returns false / undefined on trees and forests', () => {
      const ug = new Graph<string>();
      ug.addEdge('A', 'B');
      ug.addEdge('B', 'C');
      ug.addEdge('B', 'D');
      // Disconnected second tree
      ug.addEdge('X', 'Y');
      ug.addVertex('ISO');

      expect(hasCycle(ug)).toBe(false);
      expect(findCycle(ug)).toBeUndefined();
    });

    it('detects self-loops, triangles (with edgeCount < vertexCount and >= vertexCount), and excludes tails', () => {
      // Self-loop
      const selfLoop = new Graph<string>();
      selfLoop.addEdge('A', 'A');
      expect(hasCycle(selfLoop)).toBe(true);
      expect(findCycle(selfLoop)).toEqual(['A', 'A']);

      // Triangle with extra isolated vertices so edgeCount (3) < vertexCount (8) (bypasses pigeonhole shortcut)
      const sparse = new Graph<string>();
      sparse.extendVertices(['I1', 'I2', 'I3', 'I4', 'I5']);
      sparse.addEdge('X', 'Y');
      sparse.addEdge('Y', 'A');
      sparse.addEdge('A', 'B');
      sparse.addEdge('B', 'C');
      sparse.addEdge('C', 'A');

      expect(sparse.edgeCount).toBeLessThan(sparse.vertexCount);
      expect(hasCycle(sparse)).toBe(true);
      const cycle = findCycle(sparse);
      assertValidCycle(sparse, cycle);
      expect(cycle!.length).toBe(4);
      expect(new Set(cycle)).toEqual(new Set(['A', 'B', 'C']));

      // Breaking the cycle resolves both functions
      sparse.removeEdge('C', 'A');
      expect(hasCycle(sparse)).toBe(false);
      expect(findCycle(sparse)).toBeUndefined();
    });
  });

  describe('DirectedGraph cycle detection', () => {
    it('distinguishes diamond DAGs from directed cycles', () => {
      const dag = new DirectedGraph<string>();
      dag.addEdge('A', 'B');
      dag.addEdge('A', 'C');
      dag.addEdge('B', 'D');
      dag.addEdge('C', 'D');

      expect(hasCycle(dag)).toBe(false);
      expect(findCycle(dag)).toBeUndefined();
    });

    it('detects self-loops, 2-cycles, and multi-node cycles while excluding leading tails', () => {
      const selfLoop = new DirectedGraph<string>();
      selfLoop.addEdge('S', 'S');
      expect(hasCycle(selfLoop)).toBe(true);
      expect(findCycle(selfLoop)).toEqual(['S', 'S']);

      const twoCycle = new DirectedGraph<string>();
      twoCycle.addEdge('A', 'B');
      twoCycle.addEdge('B', 'A');
      expect(hasCycle(twoCycle)).toBe(true);
      const c2 = findCycle(twoCycle);
      assertValidCycle(twoCycle, c2);
      expect(c2!.length).toBe(3);

      const withTail = new DirectedGraph<string>();
      withTail.addEdge('TAIL1', 'TAIL2');
      withTail.addEdge('TAIL2', 'A');
      withTail.addEdge('A', 'B');
      withTail.addEdge('B', 'C');
      withTail.addEdge('C', 'A');
      withTail.addEdge('DAG1', 'DAG2');

      expect(hasCycle(withTail)).toBe(true);
      const c3 = findCycle(withTail);
      assertValidCycle(withTail, c3);
      expect(c3!.length).toBe(4);
      expect(new Set(c3)).toEqual(new Set(['A', 'B', 'C']));
    });

    it('handles deep 15,000-vertex chains without call stack overflow', () => {
      const n = 15_000;
      const dg = new DirectedGraph<number>({
        initialVertexCapacity: n,
        initialEdgeCapacity: n
      });
      for (let i = 0; i < n - 1; i++) {
        dg.addEdge(i, i + 1);
      }

      expect(hasCycle(dg)).toBe(false);
      expect(findCycle(dg)).toBeUndefined();

      dg.addEdge(n - 1, 0);
      expect(hasCycle(dg)).toBe(true);
      const cycle = findCycle(dg);
      assertValidCycle(dg, cycle);
      expect(cycle!.length).toBe(n + 1);
    });

    it('handles fragmented pools and SameValueZero keys', () => {
      const dg = new DirectedGraph<unknown>();
      dg.addEdge('dead1', 'dead2');
      dg.removeVertex('dead1');
      dg.removeVertex('dead2');

      dg.addEdge(Number.NaN, -0);
      dg.addEdge(+0, Number.NaN);

      expect(hasCycle(dg)).toBe(true);
      const cycle = findCycle(dg);
      assertValidCycle(dg, cycle);
      expect(cycle!.length).toBe(3);
    });
  });

  describe('Generic IReadonlyGraph fallback', () => {
    it('detects cycles and acyclic structures on custom undirected and directed graphs', () => {
      const ugTree = createCustomReadonlyGraph(
        false,
        ['A', 'B', 'C'],
        [
          ['A', 'B'],
          ['B', 'C']
        ]
      );
      expect(hasCycle(ugTree)).toBe(false);
      expect(findCycle(ugTree)).toBeUndefined();

      const ugCycle = createCustomReadonlyGraph(
        false,
        ['A', 'B', 'C', 'D'],
        [
          ['D', 'A'],
          ['A', 'B'],
          ['B', 'C'],
          ['C', 'A']
        ]
      );
      expect(hasCycle(ugCycle)).toBe(true);
      assertValidCycle(ugCycle, findCycle(ugCycle));

      // Custom undirected multigraph with parallel edges A -- B
      const ugParallel = createCustomReadonlyGraph(
        false,
        ['A', 'B'],
        [
          ['A', 'B'],
          ['A', 'B']
        ]
      );
      expect(hasCycle(ugParallel)).toBe(true);
      assertValidCycle(ugParallel, findCycle(ugParallel), true);

      // Custom directed DAG & cycle
      const dgDag = createCustomReadonlyGraph(
        true,
        ['A', 'B', 'C'],
        [
          ['A', 'B'],
          ['A', 'C'],
          ['B', 'C']
        ]
      );
      expect(hasCycle(dgDag)).toBe(false);
      expect(findCycle(dgDag)).toBeUndefined();

      const dgCycle = createCustomReadonlyGraph(
        true,
        ['A', 'B', 'C'],
        [
          ['A', 'B'],
          ['B', 'C'],
          ['C', 'A']
        ]
      );
      expect(hasCycle(dgCycle)).toBe(true);
      assertValidCycle(dgCycle, findCycle(dgCycle));
    });
  });

  describe('Randomized cross-validation (xorshift32)', () => {
    it('keeps hasCycle(), findCycle(), and topologicalSort() mutually consistent', () => {
      let state = 0x51a7b3c9;
      const rand = (): number => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
      };

      for (let trial = 0; trial < 40; trial++) {
        const directed = (trial & 1) === 0;
        const n = 18;
        const dg = directed ? new DirectedGraph<string>() : null;
        const ug = directed ? null : new Graph<string>();
        const g: IReadonlyGraph<string> = dg ?? ug!;

        for (let i = 0; i < n; i++) {
          if (dg) dg.addVertex(`v${i}`);
          else ug!.addVertex(`v${i}`);
        }

        const edgeCount = rand() % 24;
        for (let e = 0; e < edgeCount; e++) {
          const u = `v${rand() % n}`;
          const v = `v${rand() % n}`;
          if (dg) dg.addEdge(u, v);
          else ug!.addEdge(u, v);
        }

        for (let r = 0; r < 3; r++) {
          const dead = `v${rand() % n}`;
          if (dg) dg.removeVertex(dead);
          else ug!.removeVertex(dead);
        }

        const cyclic = hasCycle(g);
        const cycle = findCycle(g);

        if (cyclic) {
          assertValidCycle(g, cycle);
        } else {
          expect(cycle).toBeUndefined();
        }

        if (dg) {
          expect(topologicalSort(dg) === undefined).toBe(cyclic);
        }
      }
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      // @ts-expect-error hasCycle requires an IReadonlyGraph
      hasCycle(123);
      // @ts-expect-error findCycle requires an IReadonlyGraph
      findCycle({});

      const g = new Graph<string>();
      // @ts-expect-error findCycle may return undefined
      const strictCycle: string[] = findCycle(g);
      void strictCycle;
    };

    it('exposes exact boolean and K[] | undefined return types', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const dg = new DirectedGraph<number, string, boolean>();
      const ug = new Graph<string, number, number>();

      expectTypeOf(hasCycle(dg)).toEqualTypeOf<boolean>();
      expectTypeOf(hasCycle(ug)).toEqualTypeOf<boolean>();
      expectTypeOf(findCycle(dg)).toEqualTypeOf<number[] | undefined>();
      expectTypeOf(findCycle(ug)).toEqualTypeOf<string[] | undefined>();
    });
  });
});