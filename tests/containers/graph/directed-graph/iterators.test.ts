// tests/containers/graph/directed-graph/iterators.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline
} from '../../../../src';
import type { IForwardIterator } from '../../../../src';
import { DirectedGraph } from '../../../../src/containers/graph/directed-graph';

function createSampleDirectedGraph(): DirectedGraph<string, number, number> {
  const g = new DirectedGraph<string, number, number>();
  g.setVertex('A', 1)
    .setVertex('B', 2)
    .setVertex('C', 3)
    .setVertex('D', 4)
    .setVertex('ISO', 5)
    .setEdge('A', 'B', 10)
    .setEdge('A', 'C', 20)
    .setEdge('B', 'C', 30)
    .setEdge('C', 'D', 40)
    .setEdge('B', 'B', 99); // self-loop on B
  return g;
}

describe('DirectedGraph Iterators', () => {
  describe('Global iterators: vertices(), [Symbol.iterator](), vertexEntries(), edges()', () => {
    it('handles empty graph boundaries and repeated exhausted next() calls', () => {
      const g = new DirectedGraph<string, number, number>();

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

    it('reuses step and shared tuple references in vertexEntries() and edges()', () => {
      const g = createSampleDirectedGraph();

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
      expect(veIt.index).toBe(5);
      expect(observedEntries).toEqual(
        new Map([
          ['A', 1],
          ['B', 2],
          ['C', 3],
          ['D', 4],
          ['ISO', 5]
        ])
      );

      // edges() reuses _stepResult and _triple
      const eIt = g.edges();
      const firstEStep = eIt.next();
      expect(firstEStep.done).toBe(false);
      expect(eIt.index).toBe(1);
      const sharedTriple = firstEStep.value!;
      const observedEdges = new Set<string>([
        `${sharedTriple[0]}->${sharedTriple[1]}:${sharedTriple[2]}`
      ]);

      while (true) {
        const step = eIt.next();
        if (step.done) {
          break;
        }
        expect(step).toBe(firstEStep);
        expect(step.value).toBe(sharedTriple);
        observedEdges.add(
          `${step.value[0]}->${step.value[1]}:${step.value[2]}`
        );
      }

      expect(eIt.index).toBe(5);
      expect(observedEdges).toEqual(
        new Set(['A->B:10', 'A->C:20', 'B->C:30', 'C->D:40', 'B->B:99'])
      );
    });

    it('skips freeList holes after removals and reflects trim()/clear() on reset()', () => {
      const g = createSampleDirectedGraph();
      g.removeVertex('B'); // removes B and edges A->B, B->C, B->B
      g.addVertex('E', 50);

      const vIt = g.vertices();
      const firstKeys = [...vIt];
      expect(new Set(firstKeys)).toEqual(new Set(['A', 'C', 'D', 'ISO', 'E']));
      expect(vIt.index).toBe(5);

      const eIt = g.edges();
      const observedEdges: string[] = [];
      for (const [u, v, w] of eIt) {
        observedEdges.push(`${u}->${v}:${w}`);
      }
      expect(new Set(observedEdges)).toEqual(new Set(['A->C:20', 'C->D:40']));
      expect(eIt.index).toBe(2);

      g.trim();
      vIt.reset();
      eIt.reset();
      expect(vIt.index).toBe(0);
      expect(eIt.index).toBe(0);
      expect(new Set(vIt)).toEqual(new Set(['A', 'C', 'D', 'ISO', 'E']));

      const afterTrimEdges: string[] = [];
      for (const [u, v, w] of eIt) {
        afterTrimEdges.push(`${u}->${v}:${w}`);
      }
      expect(new Set(afterTrimEdges)).toEqual(new Set(['A->C:20', 'C->D:40']));

      g.clear();
      vIt.reset();
      eIt.reset();
      expect(vIt.next()).toEqual({ value: undefined, done: true });
      expect(eIt.next()).toEqual({ value: undefined, done: true });
    });

    it('yields undefined payloads cleanly for valueless/unweighted graphs', () => {
      const g = new DirectedGraph<string>();
      g.addVertex('X').valueOf();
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

  describe('Neighborhood & incident iterators: out*, in*, neighbors(), incidentEdges()', () => {
    it('returns empty iterators for absent or isolated vertices', () => {
      const g = createSampleDirectedGraph();

      expect([...g.outNeighbors('MISSING')]).toEqual([]);
      expect([...g.neighbors('MISSING')]).toEqual([]);
      expect([...g.inNeighbors('MISSING')]).toEqual([]);
      expect([...g.outEdges('MISSING')]).toEqual([]);
      expect([...g.inEdges('MISSING')]).toEqual([]);
      expect([...g.incidentEdges('MISSING')]).toEqual([]);

      expect([...g.outNeighbors('ISO')]).toEqual([]);
      expect([...g.inNeighbors('ISO')]).toEqual([]);
      expect([...g.incidentEdges('ISO')]).toEqual([]);
    });

    it('traverses outNeighbors/neighbors, inNeighbors, outEdges, and inEdges accurately', () => {
      const g = createSampleDirectedGraph();

      expect(new Set(g.outNeighbors('A'))).toEqual(new Set(['B', 'C']));
      expect(new Set(g.neighbors('A'))).toEqual(new Set(['B', 'C']));
      expect(new Set(g.inNeighbors('A'))).toEqual(new Set());

      expect(new Set(g.outNeighbors('B'))).toEqual(new Set(['B', 'C']));
      expect(new Set(g.inNeighbors('B'))).toEqual(new Set(['A', 'B']));

      expect(new Set(g.inNeighbors('C'))).toEqual(new Set(['A', 'B']));
      expect(new Set(g.outNeighbors('C'))).toEqual(new Set(['D']));

      // outEdges(A)
      const outA: string[] = [];
      for (const [u, v, w] of g.outEdges('A')) {
        outA.push(`${u}->${v}:${w}`);
      }
      expect(new Set(outA)).toEqual(new Set(['A->B:10', 'A->C:20']));

      // inEdges(C)
      const inC: string[] = [];
      for (const [u, v, w] of g.inEdges('C')) {
        inC.push(`${u}->${v}:${w}`);
      }
      expect(new Set(inC)).toEqual(new Set(['A->C:20', 'B->C:30']));
    });

    it('incidentEdges() covers out-only, in-only, mixed, and yields self-loops once', () => {
      const g = createSampleDirectedGraph();

      // Out-only ('A')
      const incA: string[] = [];
      for (const [u, v, w] of g.incidentEdges('A')) {
        incA.push(`${u}->${v}:${w}`);
      }
      expect(new Set(incA)).toEqual(new Set(['A->B:10', 'A->C:20']));

      // In-only ('D')
      const incD: string[] = [];
      for (const [u, v, w] of g.incidentEdges('D')) {
        incD.push(`${u}->${v}:${w}`);
      }
      expect(incD).toEqual(['C->D:40']);

      // Mixed + self-loop ('B'): A->B, B->C, B->B (B->B must appear only once!)
      const incB: string[] = [];
      for (const [u, v, w] of g.incidentEdges('B')) {
        incB.push(`${u}->${v}:${w}`);
      }
      expect(incB).toHaveLength(3);
      expect(new Set(incB)).toEqual(new Set(['A->B:10', 'B->C:30', 'B->B:99']));
    });

    it('re-resolves vertex ID cleanly on reset() after removeVertex + re-add + trim()', () => {
      const g = createSampleDirectedGraph();
      const outIt = g.outNeighbors('B');
      expect(new Set(outIt)).toEqual(new Set(['B', 'C']));

      g.removeVertex('B');
      outIt.reset();
      expect(outIt.next()).toEqual({ value: undefined, done: true });

      g.addVertex('Z', 99);
      g.setEdge('B', 'Z', 123);
      g.trim();

      outIt.reset();
      expect([...outIt]).toEqual(['Z']);
      expect(outIt.index).toBe(1);
    });
  });

  describe('sources(), sinks(), and StdLazyPipeline interoperability', () => {
    it('identifies sources (inDegree === 0) and sinks (outDegree === 0) accurately', () => {
      const g = createSampleDirectedGraph();
      // A: in=0, out=2 -> source
      // B: in=2 (A->B, B->B), out=2 (B->C, B->B) -> neither
      // C: in=2, out=1 -> neither
      // D: in=1, out=0 -> sink
      // ISO: in=0, out=0 -> both source and sink
      const srcIt = g.sources();
      const sinkIt = g.sinks();

      expect(srcIt.kind).toBe(IteratorKind.Forward);
      expect(sinkIt.kind).toBe(IteratorKind.Forward);

      expect(new Set(srcIt)).toEqual(new Set(['A', 'ISO']));
      expect(srcIt.index).toBe(2);

      expect(new Set(sinkIt)).toEqual(new Set(['D', 'ISO']));
      expect(sinkIt.index).toBe(2);

      // Remove C->D and A->B, making C a sink and keeping B non-source due to self-loop B->B
      g.removeEdge('C', 'D');
      g.removeEdge('A', 'B');
      srcIt.reset();
      sinkIt.reset();

      expect(new Set(srcIt)).toEqual(new Set(['A', 'D', 'ISO']));
      expect(new Set(sinkIt)).toEqual(new Set(['C', 'D', 'ISO']));
    });

    it('interoperates with for..of, Set, and toLazyPipeline().collect(StdArray)', () => {
      const g = createSampleDirectedGraph();

      expect(new Set(g)).toEqual(new Set(['A', 'B', 'C', 'D', 'ISO']));

      const heavyEdges = toLazyPipeline(g.edges())
        .filter(([, , w]) => w >= 20)
        .map(([u, v, w]) => `${u}->${v}:${w}`)
        .collect(StdArray<string>);
      expect(new Set(heavyEdges.toArray())).toEqual(
        new Set(['A->C:20', 'B->C:30', 'C->D:40', 'B->B:99'])
      );

      const outFromA = toLazyPipeline(g.outNeighbors('A'))
        .map((k) => `to:${k}`)
        .collect(StdArray<string>);
      expect(new Set(outFromA.toArray())).toEqual(new Set(['to:B', 'to:C']));
    });
  });

  describe('Compile-time iterator type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const g = new DirectedGraph<string, number, number>();
      const vIt = g.vertices();
      const eIt = g.edges();

      // @ts-expect-error DirectedGraph forward iterator does not expose prev()
      vIt.prev();
      // @ts-expect-error DirectedGraph forward iterator does not expose seek()
      vIt.seek(0);
      // @ts-expect-error DirectedGraph edge forward iterator does not expose prev()
      eIt.prev();
      // @ts-expect-error DirectedGraph edge forward iterator does not expose seek()
      eIt.seek(0);
    };

    it('exposes exact forward iterator signatures', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const g = new DirectedGraph<string, number, boolean>();

      expectTypeOf(g.vertices()).toExtend<IForwardIterator<string>>();
      expectTypeOf(g.vertexEntries()).toExtend<
        IForwardIterator<[string, number]>
      >();
      expectTypeOf(g.edges()).toExtend<
        IForwardIterator<[string, string, boolean]>
      >();
      expectTypeOf(g.neighbors('a')).toExtend<IForwardIterator<string>>();
      expectTypeOf(g.outNeighbors('a')).toExtend<IForwardIterator<string>>();
      expectTypeOf(g.inNeighbors('a')).toExtend<IForwardIterator<string>>();
      expectTypeOf(g.outEdges('a')).toExtend<
        IForwardIterator<[string, string, boolean]>
      >();
      expectTypeOf(g.inEdges('a')).toExtend<
        IForwardIterator<[string, string, boolean]>
      >();
      expectTypeOf(g.incidentEdges('a')).toExtend<
        IForwardIterator<[string, string, boolean]>
      >();
      expectTypeOf(g.sources()).toExtend<IForwardIterator<string>>();
      expectTypeOf(g.sinks()).toExtend<IForwardIterator<string>>();
      expectTypeOf(g[Symbol.iterator]()).toExtend<Iterator<string>>();
    });
  });
});