// tests/algorithms/graph/dfs.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../src/errors';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline
} from '../../../src';
import type { IForwardIterator } from '../../../src';
import { DirectedGraph } from '../../../src';
import { Graph } from '../../../src';
import type { IReadonlyGraph } from '../../../src';
import type { IReadonlyDirectedGraph } from '../../../src';
import { dfsIter } from '../../../src';
import type {
  IGraphTraversalIterator,
  IGraphTraversalOptions
} from '../../../src/algorithms/graph';

function createCustomReadonlyGraph<K, E = void>(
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

  const makeArrayForwardIter = <T>(items: readonly T[]): IForwardIterator<T> => {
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
      return makeArrayForwardIter([...vertexSet]);
    },
    vertexEntries(): IForwardIterator<[K, void]> {
      return makeArrayForwardIter([...vertexSet].map((k) => [k, undefined]));
    },
    edges(): IForwardIterator<[K, K, E]> {
      return makeArrayForwardIter(edges.map(([u, v, d]) => [u, v, d]));
    },
    neighbors(key: K): IForwardIterator<K> {
      const list = (adjOut.get(key) ?? []).map(([u, v]) =>
        directed ? v : u === key ? v : u
      );
      return makeArrayForwardIter(list);
    },
    incidentEdges(key: K): IForwardIterator<[K, K, E]> {
      return makeArrayForwardIter(adjOut.get(key) ?? []);
    },
    clone() {
      return createCustomReadonlyGraph(directed, vertices, edges, exposeInEdges);
    },
    toArray(): K[] {
      return [...vertexSet];
    },
    edgesToArray(): [K, K, E][] {
      return edges.map(([u, v, d]) => [u, v, d]);
    },
    toString(): string {
      return 'CustomGraph';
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
      return makeArrayForwardIter([...vertexSet]);
    }
  };

  if (directed && exposeInEdges) {
    (base as unknown as { inEdges: (k: K) => IForwardIterator<[K, K, E]> }).inEdges = (
      key: K
    ) => makeArrayForwardIter(adjIn.get(key) ?? []);
  }

  return base;
}

function oracleDfsPreOrder<K, E>(
  u: K,
  depth: number,
  maxDepth: number,
  visited: Set<K>,
  out: [K, number][],
  getNeighbors: (key: K) => [K, E][],
  canTraverse?: (to: K, from: K, data: E, depth: number) => boolean
): void {
  visited.add(u);
  out.push([u, depth]);
  if (depth >= maxDepth) {
    return;
  }
  const nextDepth = depth + 1;
  for (const [to, data] of getNeighbors(u)) {
    if (!visited.has(to)) {
      if (!canTraverse || canTraverse(to, u, data, nextDepth)) {
        oracleDfsPreOrder(
          to,
          nextDepth,
          maxDepth,
          visited,
          out,
          getNeighbors,
          canTraverse
        );
      }
    }
  }
}

describe('DFS Graph Algorithm (dfsIter)', () => {
  describe('Option validation and empty/missing/self-loop boundary cases', () => {
    it('validates maxDepth and direction eagerly', () => {
      const g = new DirectedGraph<string>();
      g.addVertex('A');

      expect(() => dfsIter(g, 'A', { maxDepth: -1 })).toThrow(StdError);
      expect(() => dfsIter(g, 'A', { maxDepth: 2.5 })).toThrow(StdError);
      expect(() => dfsIter(g, 'A', { maxDepth: Number.NaN })).toThrow(StdError);
      expect(() =>
        dfsIter(g, 'A', { maxDepth: '3' as unknown as number })
      ).toThrow(StdError);
      expect(() =>
        dfsIter(g, 'A', { direction: 'all' as unknown as 'out' })
      ).toThrow(StdError);
    });

    it('returns empty sequence on empty graphs and absent start vertices', () => {
      const dg = new DirectedGraph<string>();
      const ug = new Graph<string>();

      for (const graph of [dg, ug]) {
        const it = dfsIter(graph, 'MISSING');
        expect(it.kind).toBe(IteratorKind.Forward);
        expect(it.index).toBe(0);
        expect(it.depth).toBe(-1);
        it.prune(); // safe no-op before start
        expect(it.next()).toEqual({ value: undefined, done: true });
        expect(it.next()).toEqual({ value: undefined, done: true });
        expect(it.index).toBe(0);
        expect(it.depth).toBe(-1);
        it.prune(); // safe no-op after exhaustion
        it.reset();
        expect(it.index).toBe(0);
        expect(it.depth).toBe(-1);
        expect(it.next()).toEqual({ value: undefined, done: true });
      }
    });

    it('handles single-vertex and self-loop graphs cleanly', () => {
      const dg = new DirectedGraph<string, void, number>();
      dg.addEdge('A', 'A', 42);

      const it = dfsIter(dg, 'A');
      expect(it.next()).toEqual({ value: 'A', done: false });
      expect(it.index).toBe(1);
      expect(it.depth).toBe(0);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(1);
      expect(it.depth).toBe(-1);
    });
  });

  describe('Pre-order traversal, deep chains, direction, step reuse, and reset()', () => {
    it('visits vertices in strict iterative pre-order for both out and in directions', () => {
      const dg = new DirectedGraph<string>();
      // DirectedGraph prepends to head of out-list, so adding C then B makes B first out of A
      dg.addEdge('A', 'C');
      dg.addEdge('A', 'B');
      dg.addEdge('B', 'B2');
      dg.addEdge('B', 'B1');
      dg.addEdge('C', 'C1');
      dg.addEdge('B1', 'A'); // cycle back to A

      const it = dfsIter(dg, 'A');
      const firstStep = it.next();
      expect(firstStep).toEqual({ value: 'A', done: false });
      expect(it.depth).toBe(0);
      expect(it.index).toBe(1);

      const order: [string, number][] = [['A', 0]];
      while (true) {
        const step = it.next();
        if (step.done) break;
        expect(step).toBe(firstStep); // 0 B/op step reuse
        order.push([step.value, it.depth]);
      }

      expect(it.index).toBe(6);
      expect(it.depth).toBe(-1);
      expect(order).toEqual([
        ['A', 0],
        ['B', 1],
        ['B1', 2],
        ['B2', 2],
        ['C', 1],
        ['C1', 2]
      ]);

      // Reverse DFS via direction: 'in' from C1 -> C -> A -> B1 -> B
      const inTree = new DirectedGraph<string>();
      inTree.addEdge('X', 'Y');
      inTree.addEdge('Y', 'Z');
      inTree.addEdge('W', 'Z');
      expect([...dfsIter(inTree, 'Z', { direction: 'in' })]).toEqual([
        'Z',
        'W',
        'Y',
        'X'
      ]);
    });

    it('traverses deep 20,000-vertex chains iteratively without call stack overflow', () => {
      const depthCount = 20_000;
      const dg = new DirectedGraph<number>({
        initialVertexCapacity: depthCount,
        initialEdgeCapacity: depthCount - 1
      });
      for (let i = 0; i < depthCount - 1; i++) {
        dg.addEdge(i, i + 1);
      }

      const it = dfsIter(dg, 0);
      let count = 0;
      let lastDepth = -1;
      let step = it.next();
      while (!step.done) {
        expect(step.value).toBe(count);
        expect(it.depth).toBe(count);
        lastDepth = it.depth;
        count++;
        step = it.next();
      }

      expect(count).toBe(depthCount);
      expect(lastDepth).toBe(depthCount - 1);
      expect(it.index).toBe(depthCount);
    });

    it('traverses undirected Graph symmetrically and supports reset() across mutations', () => {
      const ug = new Graph<string>();
      ug.addEdge('A', 'C');
      ug.addEdge('A', 'B');
      ug.addEdge('B', 'D');
      ug.addEdge('D', 'D'); // self-loop

      const firstPass = [...dfsIter(ug, 'A')];
      expect(firstPass).toEqual(['A', 'B', 'D', 'C']);
      expect([...dfsIter(ug, 'A', { direction: 'in' })]).toEqual(firstPass);

      const it = dfsIter(ug, 'A');
      expect([...it]).toEqual(['A', 'B', 'D', 'C']);

      ug.removeVertex('B'); // removes B and edge B--D, leaving D isolated
      ug.addEdge('C', 'E');
      ug.addEdge('E', 'F');

      it.reset();
      expect(it.index).toBe(0);
      expect(it.depth).toBe(-1);
      expect([...it]).toEqual(['A', 'C', 'E', 'F']);
      expect(it.index).toBe(4);
    });

    it('handles SameValueZero keys (NaN, -0/+0, objects)', () => {
      const dg = new DirectedGraph<unknown>();
      const obj = { id: 1 };
      dg.addEdge(Number.NaN, -0);
      dg.addEdge(+0, obj);

      expect([...dfsIter(dg, Number.NaN)]).toEqual([Number.NaN, 0, obj]);
    });
  });

  describe('maxDepth, canTraverse, prune(), and LazyPipeline interoperability', () => {
    it('enforces maxDepth boundaries including maxDepth: 0', () => {
      const dg = new DirectedGraph<string>();
      dg.addEdge('0', '1b');
      dg.addEdge('0', '1a');
      dg.addEdge('1a', '2a');
      dg.addEdge('2a', '3a');

      expect([...dfsIter(dg, '0', { maxDepth: 0 })]).toEqual(['0']);
      expect([...dfsIter(dg, '0', { maxDepth: 1 })]).toEqual(['0', '1a', '1b']);
      expect([...dfsIter(dg, '0', { maxDepth: 2 })]).toEqual([
        '0',
        '1a',
        '2a',
        '1b'
      ]);
      expect([...dfsIter(dg, '0', { maxDepth: Infinity })]).toEqual([
        '0',
        '1a',
        '2a',
        '3a',
        '1b'
      ]);
    });

    it('evaluates canTraverse before marking visited so vertices remain reachable via other branches', () => {
      const dg = new DirectedGraph<string, void, string>();
      dg.setEdge('A', 'C', 'open')
        .setEdge('A', 'B', 'blocked') // checked first (head of out-list)
        .setEdge('C', 'B', 'open')
        .setEdge('B', 'D', 'open');

      const calls: [string, string, string, number][] = [];
      const visited = [
        ...dfsIter(dg, 'A', {
          canTraverse: (to, from, edgeData, depth) => {
            calls.push([to, from, edgeData, depth]);
            return edgeData !== 'blocked';
          }
        })
      ];

      expect(visited).toEqual(['A', 'C', 'B', 'D']);
      expect(calls).toContainEqual(['B', 'A', 'blocked', 1]);
      expect(calls).toContainEqual(['B', 'C', 'open', 2]);
      expect(calls).toContainEqual(['D', 'B', 'open', 3]);
    });

    it('supports subtree pruning via prune() without skipping sibling branches', () => {
      const dg = new DirectedGraph<string>();
      dg.addEdge('A', 'C');
      dg.addEdge('A', 'B');
      dg.addEdge('B', 'B2');
      dg.addEdge('B', 'B1');
      dg.addEdge('B1', 'B1a');
      dg.addEdge('C', 'C1');

      // Prune on start vertex A
      const itStart = dfsIter(dg, 'A');
      expect(itStart.next()).toEqual({ value: 'A', done: false });
      itStart.prune();
      itStart.prune(); // idempotent
      expect(itStart.next()).toEqual({ value: undefined, done: true });

      // Prune on B: skips B1, B1a, B2 while C and C1 still execute
      const itMid = dfsIter(dg, 'A');
      const seen: string[] = [];
      let s = itMid.next();
      while (!s.done) {
        seen.push(s.value);
        if (s.value === 'B') {
          itMid.prune();
        }
        s = itMid.next();
      }
      expect(seen).toEqual(['A', 'B', 'C', 'C1']);
    });

    it('interoperates with toLazyPipeline().collect(StdArray)', () => {
      const dg = new DirectedGraph<string>();
      dg.addEdge('R', 'B');
      dg.addEdge('R', 'A');
      dg.addEdge('A', 'C');

      const collected = toLazyPipeline(dfsIter(dg, 'R'))
        .filter((k) => k !== 'R')
        .map((k) => k.toLowerCase())
        .collect(StdArray<string>);

      expect(collected.toArray()).toEqual(['a', 'c', 'b']);
    });
  });

  describe('Generic IReadonlyGraph fallback', () => {
    it('supports undirected and directed custom graphs (with/without inEdges), maxDepth, and prune()', () => {
      const ug = createCustomReadonlyGraph<string, number>(
        false,
        ['A', 'B', 'C', 'D'],
        [
          ['A', 'B', 1],
          ['B', 'C', 2],
          ['A', 'D', 3]
        ]
      );
      expect([...dfsIter(ug, 'A')]).toEqual(['A', 'B', 'C', 'D']);
      expect([...dfsIter(ug, 'A', { maxDepth: 1 })]).toEqual(['A', 'B', 'D']);

      const pruneIt = dfsIter(ug, 'A');
      const pruned: string[] = [];
      let s = pruneIt.next();
      while (!s.done) {
        pruned.push(s.value);
        if (s.value === 'B') pruneIt.prune();
        s = pruneIt.next();
      }
      expect(pruned).toEqual(['A', 'B', 'D']);

      // Directed custom graph WITH inEdges
      const dgWithIn = createCustomReadonlyGraph<string, number>(
        true,
        ['A', 'B', 'C'],
        [
          ['A', 'B', 1],
          ['B', 'C', 2]
        ],
        true
      );
      expect([...dfsIter(dgWithIn, 'C', { direction: 'in' })]).toEqual([
        'C',
        'B',
        'A'
      ]);

      // Directed custom graph WITHOUT inEdges
      const dgNoIn = createCustomReadonlyGraph<string, number>(
        true,
        ['A', 'B', 'C'],
        [
          ['A', 'B', 1],
          ['B', 'C', 2]
        ],
        false
      ) as IReadonlyDirectedGraph<string, void, number>;
      expect([...dfsIter(dgNoIn, 'C', { direction: 'in' })]).toEqual([
        'C',
        'B',
        'A'
      ]);
    });
  });

  describe('Randomized oracle verification (xorshift32)', () => {
    it('matches recursive pre-order DFS oracle exactly across random directed & undirected graphs', () => {
      let state = 0x2468ace1;
      const rand = (): number => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
      };

      for (let trial = 0; trial < 30; trial++) {
        const directed = (trial & 1) === 0;
        const n = 22;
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
          const w = rand() % 10;
          if (dg) dg.setEdge(u, v, w);
          else ug!.setEdge(u, v, w);
        }

        for (let r = 0; r < 4; r++) {
          const dead = keys[rand() % n];
          if (dg) dg.removeVertex(dead);
          else ug!.removeVertex(dead);
        }

        const start = keys[rand() % n];
        const maxDepth = rand() % 3 === 0 ? 3 : Infinity;
        const blockEven = (rand() & 1) === 1;
        const filter = blockEven
          ? (_to: string, _from: string, d: number, _depth: number) =>
            (d & 1) === 0
          : undefined;

        const getNeighbors = (k: string): [string, number][] => {
          if (dg) {
            const list: [string, number][] = [];
            for (const [, to, data] of dg.outEdges(k)) {
              list.push([to, data]);
            }
            return list;
          }
          const list: [string, number][] = [];
          for (const [eu, ev, data] of ug!.incidentEdges(k)) {
            list.push([eu === k ? ev : eu, data]);
          }
          return list;
        };

        const oracleOut: [string, number][] = [];
        if (g.hasVertex(start)) {
          oracleDfsPreOrder(
            start,
            0,
            maxDepth,
            new Set<string>(),
            oracleOut,
            getNeighbors,
            filter
          );
        }

        const actualOut: [string, number][] = [];
        const it = dfsIter(g, start, { maxDepth, canTraverse: filter });
        let step = it.next();
        while (!step.done) {
          actualOut.push([step.value, it.depth]);
          step = it.next();
        }

        expect(actualOut).toEqual(oracleOut);
      }
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const g = new DirectedGraph<string, number, boolean>();
      const it = dfsIter(g, 'a');

      // @ts-expect-error DFS forward iterator does not expose prev()
      it.prev();
      // @ts-expect-error DFS forward iterator does not expose seek()
      it.seek(0);
      // @ts-expect-error start vertex key must match graph key type
      dfsIter(g, 123);
      // @ts-expect-error direction must be 'out' | 'in'
      dfsIter(g, 'a', { direction: 'backward' });
    };

    it('exposes exact traversal iterator and option types', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const g = new DirectedGraph<string, number, boolean>();
      const opts: IGraphTraversalOptions<string, boolean> = {
        maxDepth: 5,
        direction: 'in',
        canTraverse: (_to, _from, data, depth) => data && depth <= 5
      };

      expectTypeOf(dfsIter(g, 'a', opts)).toEqualTypeOf<
        IGraphTraversalIterator<string>
      >();
      expectTypeOf(dfsIter(g, 'a')).toExtend<IForwardIterator<string>>();
    });
  });
});