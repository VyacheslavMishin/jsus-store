// tests/containers/graph/graph/iterators.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline
} from '../../../../src';
import type { IForwardIterator } from '../../../../src';
import { Graph } from '../../../../src';

function createSampleUndirectedGraph(): Graph<string, number, number> {
  const g = new Graph<string, number, number>();
  g.setVertex('A', 1)
    .setVertex('B', 2)
    .setVertex('C', 3)
    .setVertex('D', 4)
    .setVertex('ISO', 5)
    .setEdge('A', 'B', 10) // B is V
    .setEdge('B', 'C', 20) // B is U
    .setEdge('D', 'B', 30) // B is V
    .setEdge('C', 'D', 40)
    .setEdge('B', 'B', 99); // self-loop on B
  return g;
}

function canonicalPair(u: string, v: string, w: number): string {
  return u <= v ? `${u}--${v}:${w}` : `${v}--${u}:${w}`;
}

describe('Graph Iterators', () => {
  describe('Global iterators: vertices(), [Symbol.iterator](), vertexEntries(), edges()', () => {
    it('handles empty graph boundaries and repeated exhausted next() calls', () => {
      const g = new Graph<string, number, number>();

      const vIt = g.vertices();
      expect(vIt.kind).toBe(IteratorKind.Forward);
      expect(vIt.index).toBe(0);
      expect(vIt.next()).toEqual({ value: undefined, done: true });
      expect(vIt.next()).toEqual({ value: undefined, done: true });
      expect(vIt.index).toBe(0);
      vIt.reset();
      expect(vIt.index).toBe(0);
      expect(vIt.next()).toEqual({ value: undefined, done: true });

      const veIt = g.vertexEntries();
      expect(veIt.kind).toBe(IteratorKind.Forward);
      expect(veIt.next()).toEqual({ value: undefined, done: true });
      expect(veIt.index).toBe(0);

      const eIt = g.edges();
      expect(eIt.kind).toBe(IteratorKind.Forward);
      expect(eIt.next()).toEqual({ value: undefined, done: true });
      expect(eIt.index).toBe(0);
    });

    it('reuses step and shared tuples in vertexEntries() and yields each undirected edge once in edges()', () => {
      const g = createSampleUndirectedGraph();

      // vertexEntries() reuses _stepResult and _pair
      const veIt = g.vertexEntries();
      const firstVeStep = veIt.next();
      expect(firstVeStep.done).toBe(false);
      expect(veIt.index).toBe(1);
      const sharedPair = firstVeStep.value!;
      const observedEntries = new Map<string, number>([
        [sharedPair[0], sharedPair[1]]
      ]);

      while (true) {
        const step = veIt.next();
        if (step.done) {
          break;
        }
        expect(step).toBe(firstVeStep);
        expect(step.value).toBe(sharedPair);
        observedEntries.set(step.value[0], step.value[1]);
      }

      expect(veIt.index).toBe(5);
      expect(veIt.next()).toEqual({ value: undefined, done: true });
      expect(observedEntries).toEqual(
        new Map([
          ['A', 1],
          ['B', 2],
          ['C', 3],
          ['D', 4],
          ['ISO', 5]
        ])
      );

      // edges() reuses _stepResult and _triple and yields each edge exactly once
      const eIt = g.edges();
      const firstEStep = eIt.next();
      expect(firstEStep.done).toBe(false);
      expect(eIt.index).toBe(1);
      const sharedTriple = firstEStep.value!;
      const observedEdges: string[] = [
        canonicalPair(sharedTriple[0], sharedTriple[1], sharedTriple[2])
      ];

      while (true) {
        const step = eIt.next();
        if (step.done) {
          break;
        }
        expect(step).toBe(firstEStep);
        expect(step.value).toBe(sharedTriple);
        observedEdges.push(
          canonicalPair(step.value[0], step.value[1], step.value[2])
        );
      }

      expect(eIt.index).toBe(5);
      expect(observedEdges).toHaveLength(5);
      expect(new Set(observedEdges)).toEqual(
        new Set(['A--B:10', 'B--C:20', 'B--D:30', 'C--D:40', 'B--B:99'])
      );
    });

    it('skips freeList holes after removals and reflects trim()/clear() on reset()', () => {
      const g = createSampleUndirectedGraph();
      g.removeVertex('B'); // removes B and its 4 incident edges, leaving C--D
      g.addVertex('E', 50);

      const vIt = g.vertices();
      expect(new Set(vIt)).toEqual(new Set(['A', 'C', 'D', 'ISO', 'E']));
      expect(vIt.index).toBe(5);

      const eIt = g.edges();
      const observedEdges: string[] = [];
      for (const [u, v, w] of eIt) {
        observedEdges.push(canonicalPair(u, v, w));
      }
      expect(observedEdges).toEqual(['C--D:40']);
      expect(eIt.index).toBe(1);

      g.trim();
      vIt.reset();
      eIt.reset();
      expect(new Set(vIt)).toEqual(new Set(['A', 'C', 'D', 'ISO', 'E']));

      const afterTrimEdges: string[] = [];
      for (const [u, v, w] of eIt) {
        afterTrimEdges.push(canonicalPair(u, v, w));
      }
      expect(afterTrimEdges).toEqual(['C--D:40']);

      g.clear();
      vIt.reset();
      eIt.reset();
      expect(vIt.next()).toEqual({ value: undefined, done: true });
      expect(eIt.next()).toEqual({ value: undefined, done: true });
    });

    it('yields undefined payloads cleanly for valueless/unweighted graphs', () => {
      const g = new Graph<string>();
      g.addEdge('X', 'Y');

      const vEntries: [string, unknown][] = [];
      for (const [k, v] of g.vertexEntries()) {
        vEntries.push([k, v]);
      }
      expect(vEntries).toEqual([
        ['X', undefined],
        ['Y', undefined]
      ]);

      const eEntries: [string, string, unknown][] = [];
      for (const [u, v, w] of g.edges()) {
        eEntries.push([u, v, w]);
      }
      expect(eEntries).toEqual([['X', 'Y', undefined]]);
    });
  });

  describe('Neighborhood & incident iterators: neighbors() and incidentEdges()', () => {
    it('returns empty iterators for absent or isolated vertices', () => {
      const g = createSampleUndirectedGraph();

      expect([...g.neighbors('MISSING')]).toEqual([]);
      expect([...g.incidentEdges('MISSING')]).toEqual([]);
      expect([...g.neighbors('ISO')]).toEqual([]);
      expect([...g.incidentEdges('ISO')]).toEqual([]);
    });

    it('traverses mixed U/V endpoints and self-loops once in neighbors() and incidentEdges()', () => {
      const g = createSampleUndirectedGraph();

      // B has edges with A (V), C (U), D (V), and self-loop B (U-only)
      const bNeighbors = [...g.neighbors('B')];
      expect(bNeighbors).toHaveLength(4);
      expect(new Set(bNeighbors)).toEqual(new Set(['A', 'C', 'D', 'B']));

      // incidentEdges('B') always puts 'B' first and reuses _stepResult/_triple
      const incIt = g.incidentEdges('B');
      const s1 = incIt.next();
      expect(s1.done).toBe(false);
      const sharedTriple = s1.value!;
      const observedInc: string[] = [
        `${sharedTriple[0]}--${sharedTriple[1]}:${sharedTriple[2]}`
      ];

      while (true) {
        const step = incIt.next();
        if (step.done) {
          break;
        }
        expect(step).toBe(s1);
        expect(step.value).toBe(sharedTriple);
        observedInc.push(`${step.value[0]}--${step.value[1]}:${step.value[2]}`);
      }

      expect(incIt.index).toBe(4);
      expect(new Set(observedInc)).toEqual(
        new Set(['B--A:10', 'B--C:20', 'B--D:30', 'B--B:99'])
      );
    });

    it('re-resolves vertex ID cleanly on reset() after removeVertex + re-add + trim()', () => {
      const g = createSampleUndirectedGraph();
      const nIt = g.neighbors('B');
      expect(new Set(nIt)).toEqual(new Set(['A', 'C', 'D', 'B']));

      g.removeVertex('B');
      nIt.reset();
      expect(nIt.next()).toEqual({ value: undefined, done: true });

      g.setEdge('Z', 'B', 77);
      g.trim();

      nIt.reset();
      expect([...nIt]).toEqual(['Z']);
      expect(nIt.index).toBe(1);
    });
  });

  describe('StdLazyPipeline interoperability and static type contracts', () => {
    it('interoperates with for..of, Set, and toLazyPipeline().collect(StdArray)', () => {
      const g = createSampleUndirectedGraph();

      expect(new Set(g)).toEqual(new Set(['A', 'B', 'C', 'D', 'ISO']));

      const heavyEdges = toLazyPipeline(g.edges())
        .filter(([, , w]) => w >= 30)
        .map(([u, v, w]) => canonicalPair(u, v, w))
        .collect(StdArray<string>);
      expect(new Set(heavyEdges.toArray())).toEqual(
        new Set(['B--D:30', 'C--D:40', 'B--B:99'])
      );

      const bNeighbors = toLazyPipeline(g.neighbors('B'))
        .filter((k) => k !== 'B')
        .collect(StdArray<string>);
      expect(new Set(bNeighbors.toArray())).toEqual(new Set(['A', 'C', 'D']));
    });

    const checkCompileTimeErrors = (): void => {
      const g = new Graph<string, number, number>();
      const vIt = g.vertices();
      const eIt = g.edges();

      // @ts-expect-error Graph forward iterator does not expose prev()
      vIt.prev();
      // @ts-expect-error Graph forward iterator does not expose seek()
      vIt.seek(0);
      // @ts-expect-error Graph forward edge iterator does not expose prev()
      eIt.prev();
      // @ts-expect-error undirected Graph does not expose inNeighbors()
      g.inNeighbors('a');
      // @ts-expect-error undirected Graph does not expose outNeighbors()
      g.outNeighbors('a');
    };

    it('exposes exact forward iterator signatures', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const g = new Graph<string, number, boolean>();

      expectTypeOf(g.vertices()).toExtend<IForwardIterator<string>>();
      expectTypeOf(g.vertexEntries()).toExtend<
        IForwardIterator<[string, number]>
      >();
      expectTypeOf(g.edges()).toExtend<
        IForwardIterator<[string, string, boolean]>
      >();
      expectTypeOf(g.neighbors('a')).toExtend<IForwardIterator<string>>();
      expectTypeOf(g.incidentEdges('a')).toExtend<
        IForwardIterator<[string, string, boolean]>
      >();
      expectTypeOf(g[Symbol.iterator]()).toExtend<Iterator<string>>();
    });
  });
});