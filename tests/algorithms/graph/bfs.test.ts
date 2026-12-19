// tests/algorithms/graph/bfs.test.ts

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
import {
  bfsIter,
  shortestPath
} from '../../../src';
import type {
  IGraphTraversalIterator,
  IGraphTraversalOptions,
  IShortestPathOptions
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

function oracleBfsDistances<K, E = unknown>(
  adj: Map<K, { to: K; data: E }[]>,
  start: K,
  maxDepth = Infinity,
  canTraverse?: (to: K, from: K, data: E, depth: number) => boolean
): Map<K, number> {
  const dist = new Map<K, number>();
  if (!adj.has(start)) {
    return dist;
  }
  dist.set(start, 0);
  const queue: K[] = [start];
  let head = 0;

  while (head < queue.length) {
    const u = queue[head++];
    const d = dist.get(u)!;
    if (d >= maxDepth) {
      continue;
    }
    const nextD = d + 1;
    for (const edge of adj.get(u) ?? []) {
      if (!dist.has(edge.to)) {
        if (!canTraverse || canTraverse(edge.to, u, edge.data, nextD)) {
          dist.set(edge.to, nextD);
          queue.push(edge.to);
        }
      }
    }
  }
  return dist;
}

describe('BFS Graph Algorithms (bfsIter & shortestPath)', () => {
  describe('Option validation and empty/missing boundary cases', () => {
    it('validates maxDepth and direction eagerly', () => {
      const g = new DirectedGraph<string>();
      g.addVertex('A');

      expect(() => bfsIter(g, 'A', { maxDepth: -1 })).toThrow(StdError);
      expect(() => bfsIter(g, 'A', { maxDepth: 1.5 })).toThrow(StdError);
      expect(() => bfsIter(g, 'A', { maxDepth: Number.NaN })).toThrow(StdError);
      expect(() =>
        bfsIter(g, 'A', { maxDepth: '2' as unknown as number })
      ).toThrow(StdError);
      expect(() =>
        bfsIter(g, 'A', { direction: 'both' as unknown as 'out' })
      ).toThrow(StdError);

      expect(() => shortestPath(g, 'A', 'A', { maxDepth: -2 })).toThrow(StdError);
      expect(() =>
        shortestPath(g, 'A', 'A', { direction: 'up' as unknown as 'out' })
      ).toThrow(StdError);
    });

    it('returns empty traversal on empty graphs and missing start vertices', () => {
      const dg = new DirectedGraph<string>();
      const ug = new Graph<string>();

      for (const graph of [dg, ug]) {
        const it = bfsIter(graph, 'MISSING');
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
      dg.addEdge('A', 'A', 5);

      const it = bfsIter(dg, 'A');
      const s1 = it.next();
      expect(s1).toEqual({ value: 'A', done: false });
      expect(it.index).toBe(1);
      expect(it.depth).toBe(0);

      const s2 = it.next();
      expect(s2).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(1);
      expect(it.depth).toBe(-1);

      expect(shortestPath(dg, 'A', 'A')).toEqual(['A']);
      expect(shortestPath(dg, 'A', 'B')).toBeUndefined();
      expect(shortestPath(dg, 'B', 'A')).toBeUndefined();
    });
  });

  describe('DirectedGraph and Graph traversal, direction, step reuse, and reset()', () => {
    it('traverses directed graphs in level order for both out and in directions', () => {
      const dg = new DirectedGraph<string, void, number>();
      dg.setEdge('A', 'B', 1)
        .setEdge('A', 'C', 2)
        .setEdge('B', 'D', 3)
        .setEdge('C', 'D', 4)
        .setEdge('D', 'E', 5)
        .setEdge('E', 'A', 6) // cycle back to A
        .addVertex('ISO');

      const outIt = bfsIter(dg, 'A');
      const firstStep = outIt.next();
      expect(firstStep.done).toBe(false);
      expect(firstStep.value).toBe('A');
      expect(outIt.depth).toBe(0);
      expect(outIt.index).toBe(1);

      const outOrder: [string, number][] = [['A', 0]];
      while (true) {
        const step = outIt.next();
        if (step.done) break;
        expect(step).toBe(firstStep); // 0 B/op step reuse
        outOrder.push([step.value, outIt.depth]);
      }

      expect(outIt.index).toBe(5);
      expect(outIt.depth).toBe(-1);
      expect(outOrder[0]).toEqual(['A', 0]);
      expect(new Set(outOrder.slice(1, 3))).toEqual(
        new Set([
          ['B', 1],
          ['C', 1]
        ])
      );
      expect(outOrder[3]).toEqual(['D', 2]);
      expect(outOrder[4]).toEqual(['E', 3]);

      // Reverse traversal via direction: 'in' starting from 'D'
      const inOrder: [string, number][] = [];
      const inIt = bfsIter(dg, 'D', { direction: 'in' });
      let step = inIt.next();
      while (!step.done) {
        inOrder.push([step.value, inIt.depth]);
        step = inIt.next();
      }
      expect(inOrder[0]).toEqual(['D', 0]);
      expect(new Set(inOrder.slice(1, 3))).toEqual(
        new Set([
          ['B', 1],
          ['C', 1]
        ])
      );
      expect(inOrder[3]).toEqual(['A', 2]);
      expect(inOrder[4]).toEqual(['E', 3]);
    });

    it('traverses undirected Graph symmetrically and ignores direction option', () => {
      const ug = new Graph<string, void, number>();
      ug.setEdge('A', 'B', 10)
        .setEdge('B', 'C', 20)
        .setEdge('A', 'D', 30)
        .setEdge('D', 'D', 99); // self-loop on D

      const visitedOut = new Map<string, number>();
      const itOut = bfsIter(ug, 'C');
      let s = itOut.next();
      while (!s.done) {
        visitedOut.set(s.value, itOut.depth);
        s = itOut.next();
      }
      expect(visitedOut).toEqual(
        new Map([
          ['C', 0],
          ['B', 1],
          ['A', 2],
          ['D', 3]
        ])
      );

      const visitedIn = [...bfsIter(ug, 'C', { direction: 'in' })];
      expect(visitedIn).toEqual([...visitedOut.keys()]);
    });

    it('supports reset() across graph growth and fragmented pools', () => {
      const dg = new DirectedGraph<string>();
      dg.addEdge('A', 'B');
      dg.addEdge('B', 'C');
      dg.addEdge('C', 'D');
      dg.removeVertex('B'); // creates pool hole
      dg.addEdge('A', 'E');

      const it = bfsIter(dg, 'A');
      expect([...it]).toEqual(['A', 'E']);

      // Mutate graph (add more vertices beyond original _vBumpEnd) and reset
      dg.addEdge('E', 'F');
      dg.addEdge('F', 'G');
      dg.addEdge('G', 'H');
      it.reset();
      expect(it.index).toBe(0);
      expect(it.depth).toBe(-1);
      expect([...it]).toEqual(['A', 'E', 'F', 'G', 'H']);
      expect(it.index).toBe(5);
    });

    it('handles SameValueZero keys (NaN, -0/+0, objects)', () => {
      const dg = new DirectedGraph<unknown>();
      const objA = { id: 1 };
      const objB = { id: 2 };
      dg.addEdge(Number.NaN, -0);
      dg.addEdge(+0, objA);
      dg.addEdge(objA, objB);

      expect([...bfsIter(dg, Number.NaN)]).toEqual([Number.NaN, 0, objA, objB]);
      expect(shortestPath(dg, Number.NaN, objB)).toEqual([
        Number.NaN,
        0,
        objA,
        objB
      ]);
    });
  });

  describe('maxDepth, canTraverse, prune(), and LazyPipeline interoperability', () => {
    it('enforces maxDepth boundaries including maxDepth: 0', () => {
      const dg = new DirectedGraph<string>();
      dg.addEdge('0', '1a');
      dg.addEdge('0', '1b');
      dg.addEdge('1a', '2a');
      dg.addEdge('2a', '3a');

      expect([...bfsIter(dg, '0', { maxDepth: 0 })]).toEqual(['0']);
      expect(new Set(bfsIter(dg, '0', { maxDepth: 1 }))).toEqual(
        new Set(['0', '1a', '1b'])
      );
      expect(new Set(bfsIter(dg, '0', { maxDepth: 2 }))).toEqual(
        new Set(['0', '1a', '1b', '2a'])
      );
      expect(new Set(bfsIter(dg, '0', { maxDepth: Infinity }))).toEqual(
        new Set(['0', '1a', '1b', '2a', '3a'])
      );
    });

    it('evaluates canTraverse before marking visited so blocked vertices remain reachable via alternative edges', () => {
      const dg = new DirectedGraph<string, void, string>();
      dg.setEdge('A', 'B', 'blocked')
        .setEdge('A', 'C', 'open')
        .setEdge('C', 'B', 'open')
        .setEdge('B', 'D', 'open');

      const calls: [string, string, string, number][] = [];
      const visited = [
        ...bfsIter(dg, 'A', {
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

    it('supports deferred neighbor expansion with prune()', () => {
      const dg = new DirectedGraph<string>();
      // A -> B -> B1 -> B2
      // A -> C -> C1
      dg.addEdge('A', 'B');
      dg.addEdge('B', 'B1');
      dg.addEdge('B1', 'B2');
      dg.addEdge('A', 'C');
      dg.addEdge('C', 'C1');

      // Prune at start vertex A
      const itStart = bfsIter(dg, 'A');
      expect(itStart.next()).toEqual({ value: 'A', done: false });
      itStart.prune();
      itStart.prune(); // idempotent
      expect(itStart.next()).toEqual({ value: undefined, done: true });

      // Prune at B: skips B1, B2 while C and C1 still traverse normally
      const itMid = bfsIter(dg, 'A');
      const seen: string[] = [];
      let s = itMid.next();
      while (!s.done) {
        seen.push(s.value);
        if (s.value === 'B') {
          itMid.prune();
        }
        s = itMid.next();
      }
      expect(new Set(seen)).toEqual(new Set(['A', 'B', 'C', 'C1']));
    });

    it('interoperates with toLazyPipeline().collect(StdArray)', () => {
      const dg = new DirectedGraph<string>();
      dg.addEdge('R', 'A');
      dg.addEdge('R', 'B');
      dg.addEdge('A', 'C');
      dg.addEdge('B', 'D');

      const collected = toLazyPipeline(bfsIter(dg, 'R'))
        .filter((k) => k !== 'R')
        .map((k) => k.toLowerCase())
        .collect(StdArray<string>);

      expect(new Set(collected.toArray())).toEqual(new Set(['a', 'b', 'c', 'd']));
    });
  });

  describe('shortestPath() & generic IReadonlyGraph fallback', () => {
    it('finds minimum-hop path, handles maxDepth/canTraverse/direction, and returns undefined when unreachable', () => {
      const dg = new DirectedGraph<string, void, string>();
      // Long path A -> B -> C -> D -> E (4 hops)
      // Shortcut A -> D (1 hop, can be blocked)
      dg.setEdge('A', 'B', 'ok')
        .setEdge('B', 'C', 'ok')
        .setEdge('C', 'D', 'ok')
        .setEdge('D', 'E', 'ok')
        .setEdge('A', 'D', 'toll');

      expect(shortestPath(dg, 'A', 'E')).toEqual(['A', 'D', 'E']);
      expect(shortestPath(dg, 'A', 'E', { maxDepth: 2 })).toEqual(['A', 'D', 'E']);
      expect(shortestPath(dg, 'A', 'E', { maxDepth: 1 })).toBeUndefined();
      expect(shortestPath(dg, 'A', 'E', { maxDepth: 0 })).toBeUndefined();

      // Blocking the 'toll' edge forces the 4-hop detour
      expect(
        shortestPath(dg, 'A', 'E', {
          canTraverse: (_to, _from, data) => data !== 'toll'
        })
      ).toEqual(['A', 'B', 'C', 'D', 'E']);

      expect(
        shortestPath(dg, 'A', 'E', {
          maxDepth: 3,
          canTraverse: (_to, _from, data) => data !== 'toll'
        })
      ).toBeUndefined();

      // Reverse shortest path
      expect(shortestPath(dg, 'E', 'A', { direction: 'in' })).toEqual([
        'E',
        'D',
        'A'
      ]);
      expect(shortestPath(dg, 'E', 'A')).toBeUndefined();
    });

    it('falls back cleanly on generic IReadonlyGraph (with and without inEdges)', () => {
      const ug = createCustomReadonlyGraph<string, number>(
        false,
        ['A', 'B', 'C', 'D'],
        [
          ['A', 'B', 1],
          ['B', 'C', 2],
          ['C', 'D', 3]
        ]
      );
      expect([...bfsIter(ug, 'A')]).toEqual(['A', 'B', 'C', 'D']);
      expect(shortestPath(ug, 'D', 'A')).toEqual(['D', 'C', 'B', 'A']);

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
      expect([...bfsIter(dgWithIn, 'C', { direction: 'in' })]).toEqual([
        'C',
        'B',
        'A'
      ]);
      expect(shortestPath(dgWithIn, 'C', 'A', { direction: 'in' })).toEqual([
        'C',
        'B',
        'A'
      ]);

      // Directed custom graph WITHOUT inEdges (exercises buildGenericIncomingMap fallback)
      const dgNoIn = createCustomReadonlyGraph<string, number>(
        true,
        ['A', 'B', 'C'],
        [
          ['A', 'B', 1],
          ['B', 'C', 2]
        ],
        false
      ) as IReadonlyDirectedGraph<string, void, number>;
      expect([...bfsIter(dgNoIn, 'C', { direction: 'in' })]).toEqual([
        'C',
        'B',
        'A'
      ]);
      expect(shortestPath(dgNoIn, 'C', 'A', { direction: 'in' })).toEqual([
        'C',
        'B',
        'A'
      ]);
    });
  });

  describe('Randomized oracle verification (xorshift32)', () => {
    it('matches reference BFS distances and shortest paths across random directed & undirected graphs with deletions', () => {
      let state = 0x13579bdf;
      const rand = (): number => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
      };

      for (let trial = 0; trial < 30; trial++) {
        const directed = (trial & 1) === 0;
        const n = 24;
        const keys = Array.from({ length: n }, (_, i) => `v${i}`);
        const dg = directed ? new DirectedGraph<string, void, number>() : null;
        const ug = directed ? null : new Graph<string, void, number>();
        const g: IReadonlyGraph<string, void, number> = dg ?? ug!;

        for (const k of keys) {
          if (dg) dg.addVertex(k);
          else ug!.addVertex(k);
        }

        for (let e = 0; e < 56; e++) {
          const u = keys[rand() % n];
          const v = keys[rand() % n];
          const w = rand() % 10;
          if (dg) dg.setEdge(u, v, w);
          else ug!.setEdge(u, v, w);
        }

        // Introduce vertex/edge pool holes
        for (let r = 0; r < 4; r++) {
          const dead = keys[rand() % n];
          if (dg) dg.removeVertex(dead);
          else ug!.removeVertex(dead);
        }

        // Build oracle adjacency
        const adj = new Map<string, { to: string; data: number }[]>();
        for (const v of g.vertices()) {
          adj.set(v, []);
        }
        for (const [u, v, d] of g.edges()) {
          adj.get(u)!.push({ to: v, data: d });
          if (!directed && u !== v) {
            adj.get(v)!.push({ to: u, data: d });
          }
        }

        const start = keys[rand() % n];
        const target = keys[rand() % n];
        const maxDepth = rand() % 4 === 0 ? 2 : Infinity;
        const blockEven = (rand() & 1) === 1;
        const filter = blockEven
          ? (_to: string, _from: string, d: number, _depth: number) =>
            (d & 1) === 0
          : undefined;

        const oracle = oracleBfsDistances(adj, start, maxDepth, filter);

        const actual = new Map<string, number>();
        const it = bfsIter(g, start, { maxDepth, canTraverse: filter });
        let prevDepth = -1;
        let step = it.next();
        while (!step.done) {
          expect(it.depth).toBeGreaterThanOrEqual(prevDepth);
          prevDepth = it.depth;
          actual.set(step.value, it.depth);
          step = it.next();
        }
        expect(actual).toEqual(oracle);

        const path = shortestPath(g, start, target, {
          maxDepth,
          canTraverse: filter
        });
        const expectedLen = oracle.get(target);
        if (expectedLen === undefined) {
          expect(path).toBeUndefined();
        } else {
          expect(path).toBeDefined();
          expect(path!.length).toBe(expectedLen + 1);
          expect(path![0]).toBe(start);
          expect(path![path!.length - 1]).toBe(target);
          for (let i = 0; i < path!.length - 1; i++) {
            expect(g.hasEdge(path![i], path![i + 1])).toBe(true);
            if (filter) {
              expect(
                filter(
                  path![i + 1],
                  path![i],
                  g.getEdge(path![i], path![i + 1])!,
                  i + 1
                )
              ).toBe(true);
            }
          }
        }
      }
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const g = new DirectedGraph<string, number, boolean>();
      const it = bfsIter(g, 'a');

      // @ts-expect-error BFS forward iterator does not expose prev()
      it.prev();
      // @ts-expect-error BFS forward iterator does not expose seek()
      it.seek(0);
      // @ts-expect-error start vertex key must match graph key type
      bfsIter(g, 123);
      // @ts-expect-error direction must be 'out' | 'in'
      bfsIter(g, 'a', { direction: 'sideways' });
      // @ts-expect-error target vertex key must match graph key type
      shortestPath(g, 'a', 456);
    };

    it('exposes exact traversal iterator and option types', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const g = new DirectedGraph<string, number, boolean>();
      const opts: IGraphTraversalOptions<string, boolean> = {
        maxDepth: 3,
        direction: 'out',
        canTraverse: (_to, _from, data, depth) => data && depth <= 3
      };
      const spOpts: IShortestPathOptions<string, boolean> = opts;

      expectTypeOf(bfsIter(g, 'a', opts)).toEqualTypeOf<
        IGraphTraversalIterator<string>
      >();
      expectTypeOf(bfsIter(g, 'a')).toExtend<IForwardIterator<string>>();
      expectTypeOf(shortestPath(g, 'a', 'b', spOpts)).toEqualTypeOf<
        string[] | undefined
      >();
    });
  });
});