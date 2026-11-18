import { describe, expect, it, vi } from 'vitest';
import {IteratorKind, PipelineForwardIterator} from '../../src';
import type { IForwardIterator, IteratorStep, PipelineFn, OperatorNode, PipelinePredicate } from '../../src';

const NO_OPS: readonly OperatorNode[] = [];

function fromIterable<T>(iterable: Iterable<T>): IForwardIterator<T> {
  let inner = iterable[Symbol.iterator]();
  let index = 0;

  return {
    kind: IteratorKind.Forward,
    get index() {
      return index;
    },
    next(): IteratorStep<T> {
      const res = inner.next();
      if (res.done) {
        return { value: undefined, done: true };
      }
      index++;
      return { value: res.value, done: false };
    },
    reset(): void {
      inner = iterable[Symbol.iterator]();
      index = 0;
    },
    [Symbol.iterator](): Iterator<T> {
      return this;
    }
  };
}


function opMap(fn: PipelineFn): OperatorNode {
  return { type: 'map', fn, n: 0 };
}

function opFilter(fn: PipelinePredicate): OperatorNode {
  return { type: 'filter', fn, n: 0 };
}

function opSkip(n: number): OperatorNode {
  return { type: 'skip', fn: null, n };
}

function opTake(n: number): OperatorNode {
  return { type: 'take', fn: null, n };
}


describe('PipelineForwardIterator', () => {
  describe('Initialization, metadata, and zero-allocation invariants', () => {
    it('exposes Forward kind, initial indices, and resets source on construction', () => {
      const source = fromIterable(['a', 'b', 'c']);
      source.next();
      source.next();

      const resetSpy = vi.spyOn(source, 'reset');
      const it = new PipelineForwardIterator<string>(source, NO_OPS);

      expect(it.kind).toBe(IteratorKind.Forward);
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(it.index).toBe(0);
      expect(it.lastIndex).toBe(-1);
    });

    it('handles empty iterable immediately as done', () => {
      const it = new PipelineForwardIterator<number>(fromIterable([]), NO_OPS);

      expect(it.index).toBe(0);
      expect(it.lastIndex).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.lastIndex).toBe(-1);
    });

    it('reuses a single mutable IteratorStep instance across calls', () => {
      const it = new PipelineForwardIterator<number>(fromIterable([10, 20]), NO_OPS);

      const step1 = it.next();
      expect(step1).toEqual({ value: 10, done: false });

      const step2 = it.next();
      expect(step2).toBe(step1);
      expect(step2).toEqual({ value: 20, done: false });

      const stepDone = it.next();
      expect(stepDone).toBe(step1);
      expect(stepDone).toEqual({ value: undefined, done: true });
    });

    it('passes elements through unchanged without operators and tracks indices', () => {
      const it = new PipelineForwardIterator<string>(fromIterable(['x', 'y', 'z']), NO_OPS);

      expect(it.next()).toEqual({ value: 'x', done: false });
      expect(it.index).toBe(1);
      expect(it.lastIndex).toBe(0);

      expect(it.next()).toEqual({ value: 'y', done: false });
      expect(it.index).toBe(2);
      expect(it.lastIndex).toBe(1);

      expect(it.next()).toEqual({ value: 'z', done: false });
      expect(it.index).toBe(3);
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(3);
      expect(it.lastIndex).toBe(2);
    });

    it('supports native Iterable protocol via for...of', () => {
      const it = new PipelineForwardIterator<number>(fromIterable(new Set([1, 2, 3])), NO_OPS);

      expect(it[Symbol.iterator]()).toBe(it);

      const collected: number[] = [];
      for (const item of it) {
        collected.push(item);
      }

      expect(collected).toEqual([1, 2, 3]);
    });
  });
  describe('Single operators (map, filter, skip, take)', () => {
    it('transforms values with map and passes original source index', () => {
      const input = Array.of('a', 'b', 'c');
      const seenIndices: number[] = [];
      const expectedIndices = Array.of(0, 1, 2);

      const it = new PipelineForwardIterator<string>(
        fromIterable(input),
        [
          opMap((val, idx) => {
            seenIndices.push(idx);
            return `${String(val)}:${idx}`;
          })
        ]
      );

      expect(it.next()).toEqual({ value: 'a:0', done: false });
      expect(it.lastIndex).toBe(0);
      expect(it.next()).toEqual({ value: 'b:1', done: false });
      expect(it.lastIndex).toBe(1);
      expect(it.next()).toEqual({ value: 'c:2', done: false });
      expect(it.lastIndex).toBe(2);
      expect(it.next()).toEqual({ value: undefined, done: true });

      expect(seenIndices).toEqual(expectedIndices);
    });

    it('filters elements with predicate and preserves original source lastIndex', () => {
      const input = Array.of(10, 20, 25, 40);
      const seenIndices: number[] = [];
      const expectedIndices = Array.of(0, 1, 2, 3);

      const it = new PipelineForwardIterator<number>(
        fromIterable(input),
        [
          opFilter((val, idx) => {
            seenIndices.push(idx);
            return (val as number) % 2 === 0;
          })
        ]
      );

      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.lastIndex).toBe(0);

      expect(it.next()).toEqual({ value: 20, done: false });
      expect(it.lastIndex).toBe(1);

      expect(it.next()).toEqual({ value: 40, done: false });
      expect(it.lastIndex).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.lastIndex).toBe(3);
      expect(seenIndices).toEqual(expectedIndices);
    });

    it('returns done immediately when filter rejects all elements', () => {
      const input = Array.of(1, 2, 3);
      const it = new PipelineForwardIterator<number>(
        fromIterable(input),
        [opFilter(() => false)]
      );

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.lastIndex).toBe(-1);
    });

    it('skips first n elements and adjusts lastIndex to yielded source items', () => {
      const input = Array.of('a', 'b', 'c', 'd');
      const it = new PipelineForwardIterator<string>(
        fromIterable(input),
        [opSkip(2)]
      );

      expect(it.next()).toEqual({ value: 'c', done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: 'd', done: false });
      expect(it.lastIndex).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('handles skip(0) as no-op and skip(n >= length) as empty', () => {
      const input = Array.of(1, 2, 3);

      const itZero = new PipelineForwardIterator<number>(
        fromIterable(input),
        [opSkip(0)]
      );
      expect([...itZero]).toEqual(input);

      const itAll = new PipelineForwardIterator<number>(
        fromIterable(input),
        [opSkip(5)]
      );
      expect(itAll.next()).toEqual({ value: undefined, done: true });
      expect(itAll.lastIndex).toBe(-1);
    });

    it('limits output with take(n) and stops pulling from source once limit is reached', () => {
      const input = Array.of(10, 20, 30, 40);
      const source = fromIterable(input);
      const nextSpy = vi.spyOn(source, 'next');
      const it = new PipelineForwardIterator<number>(source, [opTake(2)]);

      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.lastIndex).toBe(0);
      expect(nextSpy).toHaveBeenCalledTimes(1);

      expect(it.next()).toEqual({ value: 20, done: false });
      expect(it.lastIndex).toBe(1);
      expect(nextSpy).toHaveBeenCalledTimes(2);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(nextSpy).toHaveBeenCalledTimes(2);
    });

    it('exits immediately on take(0) without ever calling source.next()', () => {
      const input = Array.of(10, 20, 30);
      const source = fromIterable(input);
      const nextSpy = vi.spyOn(source, 'next');
      const it = new PipelineForwardIterator<number>(source, [opTake(0)]);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(nextSpy).not.toHaveBeenCalled();
      expect(it.lastIndex).toBe(-1);
    });

    it('yields all available elements when take(n) exceeds source length', () => {
      const input = Array.of(1, 2, 3);
      const it = new PipelineForwardIterator<number>(
        fromIterable(input),
        [opTake(10)]
      );

      expect([...it]).toEqual(input);
    });
  });
  describe('Operator composition and execution order', () => {
    it('executes filter -> map in order and passes original source index to both', () => {
      const input = Array.of(10, 15, 20, 25, 30);
      const mapSeenIndices: number[] = [];

      const it = new PipelineForwardIterator<string>(
        fromIterable(input),
        [
          opFilter((val) => (val as number) % 10 === 0),
          opMap((val, srcIdx) => {
            mapSeenIndices.push(srcIdx);
            return `${String(val)}@${srcIdx}`;
          })
        ]
      );

      expect(it.next()).toEqual({ value: '10@0', done: false });
      expect(it.lastIndex).toBe(0);

      expect(it.next()).toEqual({ value: '20@2', done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: '30@4', done: false });
      expect(it.lastIndex).toBe(4);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(mapSeenIndices).toEqual(Array.of(0, 2, 4));
    });

    it('short-circuits remaining operators when skip or filter rejects an element', () => {
      const input = Array.of(1, 2, 3, 4);
      const mapSpy = vi.fn((val: unknown) => (val as number) * 10);

      const it = new PipelineForwardIterator<number>(
        fromIterable(input),
        [
          opSkip(1),
          opFilter((val) => (val as number) % 2 === 0),
          opMap(mapSpy)
        ]
      );

      expect([...it]).toEqual(Array.of(20, 40));
      expect(mapSpy).toHaveBeenCalledTimes(2);
    });

    it('applies skip -> filter -> take in pipeline order and stops pulling once take is satisfied', () => {
      const input = Array.of(1, 2, 3, 4, 5, 6, 7, 8);
      const source = fromIterable(input);
      const nextSpy = vi.spyOn(source, 'next');

      const it = new PipelineForwardIterator<number>(
        source,
        [
          opSkip(1),
          opFilter((val) => (val as number) % 2 === 0),
          opTake(2)
        ]
      );

      expect(it.next()).toEqual({ value: 2, done: false });
      expect(it.lastIndex).toBe(1);

      expect(it.next()).toEqual({ value: 4, done: false });
      expect(it.lastIndex).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
      // Elements 1 (idx 0, skipped), 2 (idx 1, kept #1), 3 (idx 2, filtered), 4 (idx 3, kept #2)
      expect(nextSpy).toHaveBeenCalledTimes(4);
    });

    it('respects take -> filter order by limiting items reaching filter rather than final output', () => {
      const input = Array.of(1, 2, 3, 4, 5, 6);
      const source = fromIterable(input);
      const nextSpy = vi.spyOn(source, 'next');

      const it = new PipelineForwardIterator<number>(
        source,
        [
          opTake(3),
          opFilter((val) => (val as number) % 2 === 0)
        ]
      );

      // Only first 3 elements (1, 2, 3) reach filter; only 2 passes
      expect(it.next()).toEqual({ value: 2, done: false });
      expect(it.lastIndex).toBe(1);

      expect(it.next()).toEqual({ value: undefined, done: true });
      // Pulls 1, 2, 3, then on 4th pull hits take(3) limit and terminates
      expect(nextSpy).toHaveBeenCalledTimes(4);
    });

    it('handles multiple chained skip and take operators independently via Uint32Array counters', () => {
      const input = Array.of(10, 20, 30, 40, 50, 60, 70);

      const it = new PipelineForwardIterator<number>(
        fromIterable(input),
        [
          opSkip(1), // drops 10 -> 20, 30, 40, 50, 60, 70
          opTake(4), // keeps 20, 30, 40, 50
          opSkip(2), // drops 20, 30 -> 40, 50
          opTake(1)  // keeps 40
        ]
      );

      expect(it.next()).toEqual({ value: 40, done: false });
      expect(it.lastIndex).toBe(3);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });
  });
  describe('Exhausted state and reset()', () => {
    it('stays done on repeated next() calls after source exhaustion without polling source', () => {
      const input = Array.of('a', 'b');
      const source = fromIterable(input);
      const nextSpy = vi.spyOn(source, 'next');
      const it = new PipelineForwardIterator<string>(source, NO_OPS);

      expect(it.next()).toEqual({ value: 'a', done: false });
      expect(it.next()).toEqual({ value: 'b', done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(nextSpy).toHaveBeenCalledTimes(3);

      const stepAfterDone = it.next();
      expect(stepAfterDone).toEqual({ value: undefined, done: true });
      expect(it.lastIndex).toBe(1);
      expect(nextSpy).toHaveBeenCalledTimes(3);
    });

    it('stays done on repeated next() calls after take limit is reached without polling source', () => {
      const input = Array.of(10, 20, 30);
      const source = fromIterable(input);
      const nextSpy = vi.spyOn(source, 'next');
      const it = new PipelineForwardIterator<number>(source, [opTake(1)]);

      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(nextSpy).toHaveBeenCalledTimes(1);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.lastIndex).toBe(0);
      expect(nextSpy).toHaveBeenCalledTimes(1);
    });

    it('resets source, Uint32Array operator counters, done flag, and lastIndex on reset()', () => {
      const input = Array.of(10, 20, 30, 40, 50);
      const source = fromIterable(input);
      const resetSpy = vi.spyOn(source, 'reset');

      const it = new PipelineForwardIterator<number>(
        source,
        [
          opSkip(1),
          opFilter((val) => (val as number) > 20),
          opTake(2)
        ]
      );

      // Constructor calls reset once
      expect(resetSpy).toHaveBeenCalledTimes(1);

      expect([...it]).toEqual(Array.of(30, 40));
      expect(it.lastIndex).toBe(3);
      expect(it.next().done).toBe(true);

      it.reset();

      expect(resetSpy).toHaveBeenCalledTimes(2);
      expect(it.index).toBe(0);
      expect(it.lastIndex).toBe(-1);

      expect(it.next()).toEqual({ value: 30, done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: 40, done: false });
      expect(it.lastIndex).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('allows mid-stream reset() before exhaustion', () => {
      const input = Array.of(1, 2, 3, 4);
      const it = new PipelineForwardIterator<number>(
        fromIterable(input),
        [opSkip(1), opTake(2)]
      );

      expect(it.next()).toEqual({ value: 2, done: false });
      expect(it.lastIndex).toBe(1);

      it.reset();

      expect(it.index).toBe(0);
      expect(it.lastIndex).toBe(-1);
      expect([...it]).toEqual(Array.of(2, 3));
    });
  });
});
