// tests/algorithms/graph/a-star.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../src/errors';
import { IteratorKind } from '../../../src';
import type { IForwardIterator } from '../../../src';
import { DirectedGraph } from '../../../src';
import { Graph } from '../../../src';
import type { IReadonlyGraph } from '../../../src';
import type { IReadonlyDirectedGraph } from '../../../src';
import { aStar, dijkstra, dijkstraAll } from '../../../src';
import type {
  IAStarOptions,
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
    ) => makeIter(adjIn.get(key) ?? []);
  }

  return base;
}

describe('A* Shortest-Path Algorithm (aStar)', () => {
  describe('Validation, weight/heuristic rules, and empty/absent boundaries', () => {
    it('validates graph, options.heuristic, direction, weights, and heuristic return values', () => {
      const dg = new DirectedGraph<string, void, unknown>();
      dg.addEdge('A', 'B', 1);

      expect(() =>
        aStar(null as unknown as IReadonlyGraph<string>, 'A', 'B', {
          heuristic: () => 0
        })
      ).toThrow(StdError);
      expect(() =>
        aStar(dg, 'A', 'B', null as unknown as IAStarOptions<string, unknown>)
      ).toThrow(StdError);
      expect(() =>
        aStar(dg, 'A', 'B', {} as unknown as IAStarOptions<string, unknown>)
      ).toThrow(StdError);
      expect(() =>
        aStar(dg, 'A', 'B', {
          heuristic: () => 0,
          direction: 'diag' as unknown as 'out'
        })
      ).toThrow(StdError);

      // Invalid heuristic return values
      expect(() =>
        aStar(dg, 'A', 'B', {
          heuristic: () => '0' as unknown as number
        })
      ).toThrow(StdError);
      for (const badH of [-1, -0.01, Number.NaN, Infinity, -Infinity]) {
        expect(() =>
          aStar(dg, 'A', 'B', { heuristic: () => badH })
        ).toThrow(StdError);
      }

      // Invalid edge weights
      const badW = new DirectedGraph<string, void, number>();
      badW.addEdge('A', 'B', -2);
      expect(() => aStar(badW, 'A', 'B', { heuristic: () => 0 })).toThrow(StdError);

      const strW = new DirectedGraph<string, void, string>();
      strW.addEdge('A', 'B', 'five');
      expect(() => aStar(strW, 'A', 'B', { heuristic: () => 0 })).toThrow(StdError);
    });

    it('handles absent endpoints, unreachable targets, source === target, and default weight 1', () => {
      const dg = new DirectedGraph<string>();
      dg.addEdge('A', 'B');
      dg.addEdge('B', 'C');
      dg.addVertex('ISO');

      const h = (): number => 0;
      expect(aStar(dg, 'MISSING', 'B', { heuristic: h })).toBeUndefined();
      expect(aStar(dg, 'A', 'MISSING', { heuristic: h })).toBeUndefined();
      expect(aStar(dg, 'A', 'ISO', { heuristic: h })).toBeUndefined();
      expect(aStar(dg, 'C', 'A', { heuristic: h })).toBeUndefined();

      expect(aStar(dg, 'A', 'A', { heuristic: h })).toEqual({
        path: ['A'],
        distance: 0
      });
      expect(aStar(dg, 'A', 'C', { heuristic: h })).toEqual({
        path: ['A', 'B', 'C'],
        distance: 2
      });
    });
  });

  describe('Informed heuristic search, inconsistent heuristics, options, and fast-paths', () => {
    it('explores fewer nodes than Dijkstra on a 2D Manhattan grid while matching optimal distance', () => {
      interface Cell {
        readonly x: number;
        readonly y: number;
      }
      const size = 10;
      const cells = new Map<string, Cell>();
      const ug = new Graph<string, void, number>();

      const keyOf = (x: number, y: number): string => `${x},${y}`;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const k = keyOf(x, y);
          cells.set(k, { x, y });
          ug.addVertex(k);
        }
      }

      // Wall along x = 5 from y = 0..7
      const isWall = (x: number, y: number): boolean => x === 5 && y <= 7;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (isWall(x, y)) continue;
          if (x + 1 < size && !isWall(x + 1, y)) {
            ug.addEdge(keyOf(x, y), keyOf(x + 1, y), 1);
          }
          if (y + 1 < size && !isWall(x, y + 1)) {
            ug.addEdge(keyOf(x, y), keyOf(x, y + 1), 1);
          }
        }
      }

      let heuristicCalls = 0;
      const res = aStar(ug, '0,0', '9,0', {
        heuristic: (curr, target) => {
          heuristicCalls++;
          const a = cells.get(curr)!;
          const b = cells.get(target)!;
          return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
        }
      });

      const expected = dijkstra(ug, '0,0', '9,0')!;
      expect(res).toBeDefined();
      expect(res!.distance).toBe(expected.distance);
      expect(res!.path[0]).toBe('0,0');
      expect(res!.path[res!.path.length - 1]).toBe('9,0');
      expect(res!.path.length - 1).toBe(res!.distance);
      expect(heuristicCalls).toBeLessThan(ug.vertexCount);
    });

    it('finds optimal path even under an inconsistent (non-monotone) admissible heuristic', () => {
      // S -> A (4), S -> B (1), B -> A (1), A -> T (5)
      // True distances to T: d(T)=0, d(A)=5, d(B)=6, d(S)=7
      // Admissible but inconsistent heuristic: h(S)=6, h(B)=6, h(A)=1, h(T)=0
      // Notice h(B) = 6 > cost(B,A) + h(A) = 1 + 1 = 2; A is popped early at g=4, then improved via B to g=2!
      const dg = new DirectedGraph<string, void, number>();
      dg.setEdge('S', 'A', 4)
        .setEdge('S', 'B', 1)
        .setEdge('B', 'A', 1)
        .setEdge('A', 'T', 5);

      const hMap = new Map<string, number>([
        ['S', 6],
        ['B', 6],
        ['A', 1],
        ['T', 0]
      ]);

      const res = aStar(dg, 'S', 'T', {
        heuristic: (curr) => hMap.get(curr)!
      });

      expect(res).toEqual({
        path: ['S', 'B', 'A', 'T'],
        distance: 7
      });
    });

    it('supports canTraverse before weight/heuristic evaluation, direction: in, fragmented pools, and SameValueZero', () => {
      interface EdgeInfo {
        readonly w: number;
        readonly open: boolean;
      }
      const dg = new DirectedGraph<unknown, void, EdgeInfo>();
      dg.setEdge('DEAD', 'A', { w: 1, open: true });
      dg.removeVertex('DEAD');

      dg.setEdge(Number.NaN, -0, { w: 2, open: true })
        .setEdge(+0, 'END', { w: 3, open: true })
        .setEdge(Number.NaN, 'END', { w: -100, open: false }) // blocked: negative weight must not throw
        .setEdge('END', 'END', { w: 0, open: true });

      const res = aStar(dg, Number.NaN, 'END', {
        canTraverse: (_to, _from, d) => d.open,
        getWeight: (d) => d.w,
        heuristic: () => -0 // normalized cleanly
      });
      expect(res).toEqual({
        path: [Number.NaN, 0, 'END'],
        distance: 5
      });

      const rev = aStar(dg, 'END', Number.NaN, {
        direction: 'in',
        canTraverse: (_to, _from, d) => d.open,
        getWeight: (d) => d.w,
        heuristic: () => 0
      });
      expect(rev).toEqual({
        path: ['END', 0, Number.NaN],
        distance: 5
      });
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
      expect(aStar(ug, 'D', 'A', { heuristic: () => 0 })).toEqual({
        path: ['D', 'C', 'B', 'A'],
        distance: 6
      });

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
      expect(
        aStar(dgWithIn, 'C', 'A', { direction: 'in', heuristic: () => 0 })
      ).toEqual({
        path: ['C', 'B', 'A'],
        distance: 5
      });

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
      expect(
        aStar(dgNoIn, 'C', 'A', { direction: 'in', heuristic: () => 0 })
      ).toEqual({
        path: ['C', 'B', 'A'],
        distance: 5
      });
    });
  });

  describe('Randomized oracle verification (xorshift32)', () => {
    it('matches Dijkstra optimal distance under both Euclidean and random inconsistent admissible heuristics', () => {
      let state = 0x77113399;
      const rand = (): number => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
      };

      for (let trial = 0; trial < 30; trial++) {
        const directed = (trial & 1) === 0;
        const n = 22;
        const coords = Array.from({ length: n }, () => ({
          x: rand() % 100,
          y: rand() % 100
        }));

        const dg = directed ? new DirectedGraph<number, void, number>() : null;
        const ug = directed ? null : new Graph<number, void, number>();
        const g: IReadonlyGraph<number, void, number> = dg ?? ug!;

        for (let i = 0; i < n; i++) {
          if (dg) dg.addVertex(i);
          else ug!.addVertex(i);
        }

        for (let e = 0; e < 55; e++) {
          const u = rand() % n;
          const v = rand() % n;
          const euclid = Math.hypot(
            coords[u].x - coords[v].x,
            coords[u].y - coords[v].y
          );
          // Weight >= Euclidean distance guarantees Euclidean heuristic is admissible
          const w = Math.ceil(euclid) + (rand() % 10);
          if (dg) dg.setEdge(u, v, w);
          else ug!.setEdge(u, v, w);
        }

        for (let r = 0; r < 3; r++) {
          const dead = rand() % n;
          if (dg) dg.removeVertex(dead);
          else ug!.removeVertex(dead);
        }

        const source = rand() % n;
        const target = rand() % n;
        const expected = dijkstra(g, source, target);

        // 1. Consistent Euclidean heuristic
        const resEuclid = aStar(g, source, target, {
          heuristic: (curr, tgt) =>
            Math.hypot(
              coords[curr].x - coords[tgt].x,
              coords[curr].y - coords[tgt].y
            )
        });

        if (expected === undefined) {
          expect(resEuclid).toBeUndefined();
        } else {
          expect(resEuclid).toBeDefined();
          expect(resEuclid!.distance).toBe(expected.distance);
          expect(resEuclid!.path[0]).toBe(source);
          expect(resEuclid!.path[resEuclid!.path.length - 1]).toBe(target);
          let sum = 0;
          for (let i = 0; i < resEuclid!.path.length - 1; i++) {
            sum += g.getEdge(resEuclid!.path[i], resEuclid!.path[i + 1])!;
          }
          expect(sum).toBe(expected.distance);
        }

        // 2. Intentionally inconsistent admissible heuristic: random fraction of true distance-to-target
        if (g.hasVertex(target)) {
          const revTree = dijkstraAll(g, target, { direction: 'in' })!;
          const factors = Array.from(
            { length: n },
            () => (rand() % 101) / 100
          );
          const resInconsistent = aStar(g, source, target, {
            heuristic: (curr) => {
              const trueToTarget = revTree.distances.get(curr);
              if (trueToTarget === undefined) {
                return (rand() % 50) + 1; // unreachable from curr to target: any finite >= 0 is admissible
              }
              return Math.floor(trueToTarget * factors[curr]);
            }
          });

          if (expected === undefined) {
            expect(resInconsistent).toBeUndefined();
          } else {
            expect(resInconsistent).toBeDefined();
            expect(resInconsistent!.distance).toBe(expected.distance);
          }
        }
      }
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const dg = new DirectedGraph<string, void, number>();
      // @ts-expect-error heuristic option is required
      aStar(dg, 'A', 'B', {});
      // @ts-expect-error target key must match graph key type
      aStar(dg, 'A', 123, { heuristic: () => 0 });
      // @ts-expect-error heuristic must return number
      aStar(dg, 'A', 'B', { heuristic: () => '0' });
      // @ts-expect-error heuristic parameters must match vertex key type
      aStar(dg, 'A', 'B', { heuristic: (a: number) => a });
    };

    it('exposes exact option and weighted result types', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const dg = new DirectedGraph<string, void, number>();
      const opts: IAStarOptions<string, number> = {
        heuristic: (a, b) => (a === b ? 0 : 1),
        getWeight: (d) => d,
        canTraverse: (_to, _from, d, depth) => d >= 0 && depth < 100,
        direction: 'out'
      };

      expectTypeOf(aStar(dg, 'A', 'B', opts)).toEqualTypeOf<
        IWeightedPathResult<string> | undefined
      >();
    });
  });
});