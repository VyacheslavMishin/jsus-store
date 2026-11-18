import { describe, expect, it, vi } from 'vitest';
import {
  type IBidirectionalIterator,
  IteratorKind,
  type IteratorStep,
  type OperatorNode,
  PipelineBidirectionalIterator,
  type PipelineFn
} from "../../src";

const NO_OPS: readonly OperatorNode[] = [];

function opMap(fn: PipelineFn): OperatorNode {
  return { type: 'map', fn, n: 0 };
}

function opSkip(n: number): OperatorNode {
  return { type: 'skip', fn: null, n };
}

function opTake(n: number): OperatorNode {
  return { type: 'take', fn: null, n };
}

function fromBidirectionalArray<T>(items: readonly T[]): IBidirectionalIterator<T> {
  let cursor = 0;

  return {
    kind: IteratorKind.Bidirectional,
    get index() {
      return cursor;
    },
    next(): IteratorStep<T> {
      if (cursor >= items.length) {
        return { value: undefined, done: true };
      }
      return { value: items[cursor++], done: false };
    },
    prev(): IteratorStep<T> {
      if (cursor <= 0) {
        return { value: undefined, done: true };
      }
      return { value: items[--cursor], done: false };
    },
    reset(): void {
      cursor = 0;
    },
    [Symbol.iterator](): Iterator<T> {
      return this;
    }
  };
}

describe('PipelineBidirectionalIterator', () => {
  describe('Initialization, metadata, and zero-allocation invariants', () => {
    it('exposes Bidirectional kind, initial indices, and resets source on construction', () => {
      const input = Array.of('a', 'b', 'c');
      const source = fromBidirectionalArray(input);
      source.next();
      source.next();

      const resetSpy = vi.spyOn(source, 'reset');
      const it = new PipelineBidirectionalIterator<string>(source, NO_OPS);

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(it.index).toBe(0);
      expect(it.lastIndex).toBe(-1);
    });

    it('handles empty source immediately as done for both next() and prev()', () => {
      const source = fromBidirectionalArray<number>([]);
      const it = new PipelineBidirectionalIterator<number>(source, NO_OPS);

      expect(it.index).toBe(0);
      expect(it.lastIndex).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.lastIndex).toBe(-1);
    });

    it('reuses a single mutable IteratorStep instance across next() and prev() calls', () => {
      const input = Array.of(10, 20);
      const it = new PipelineBidirectionalIterator<number>(fromBidirectionalArray(input), NO_OPS);

      const step1 = it.next();
      expect(step1).toEqual({ value: 10, done: false });

      const step2 = it.next();
      expect(step2).toBe(step1);
      expect(step2).toEqual({ value: 20, done: false });

      const stepPrev = it.prev();
      expect(stepPrev).toBe(step1);
      expect(stepPrev).toEqual({ value: 20, done: false });

      it.prev();
      const stepDone = it.prev();
      expect(stepDone).toBe(step1);
      expect(stepDone).toEqual({ value: undefined, done: true });
    });

    it('supports native Iterable protocol via for...of', () => {
      const input = Array.of(1, 2, 3);
      const it = new PipelineBidirectionalIterator<number>(fromBidirectionalArray(input), NO_OPS);

      expect(it[Symbol.iterator]()).toBe(it);

      const collected: number[] = [];
      for (const item of it) {
        collected.push(item);
      }

      expect(collected).toEqual(input);
    });
  });
  describe('Virtual window folding [start, end) and map transformations', () => {
    it('folds single skip and take into a virtual window and tracks lastIndex', () => {
      const input = Array.of('a', 'b', 'c', 'd', 'e');
      const it = new PipelineBidirectionalIterator<string>(
        fromBidirectionalArray(input),
        [opSkip(1), opTake(2)]
      );

      expect(it.next()).toEqual({ value: 'b', done: false });
      expect(it.lastIndex).toBe(1);

      expect(it.next()).toEqual({ value: 'c', done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.lastIndex).toBe(2);
    });

    it('folds multiple consecutive skip and take operators into a single [start, end) range', () => {
      const input = Array.of(10, 20, 30, 40, 50, 60, 70);
      // skip(1) -> [1, Inf)
      // take(4) -> [1, 5) (length = 4)
      // skip(1) -> [2, 5) (length = 3)
      // take(2) -> [2, 4) (length = 2 -> elements 30, 40)
      const it = new PipelineBidirectionalIterator<number>(
        fromBidirectionalArray(input),
        [opSkip(1), opTake(4), opSkip(1), opTake(2)]
      );

      expect(it.next()).toEqual({ value: 30, done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: 40, done: false });
      expect(it.lastIndex).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('marks iterator as immediately done without polling source when window is empty', () => {
      const input = Array.of(1, 2, 3);

      const sourceTakeZero = fromBidirectionalArray(input);
      const nextSpy1 = vi.spyOn(sourceTakeZero, 'next');
      const itTakeZero = new PipelineBidirectionalIterator<number>(sourceTakeZero, [opTake(0)]);
      expect(itTakeZero.next()).toEqual({ value: undefined, done: true });
      expect(nextSpy1).not.toHaveBeenCalled();

      const sourceOverSkipped = fromBidirectionalArray(input);
      const nextSpy2 = vi.spyOn(sourceOverSkipped, 'next');
      const itOverSkipped = new PipelineBidirectionalIterator<number>(
        sourceOverSkipped,
        [opTake(2), opSkip(3)]
      );
      expect(itOverSkipped.next()).toEqual({ value: undefined, done: true });
      expect(nextSpy2).not.toHaveBeenCalled();

      const sourceSkipInf = fromBidirectionalArray(input);
      const nextSpy3 = vi.spyOn(sourceSkipInf, 'next');
      const itSkipInf = new PipelineBidirectionalIterator<number>(
        sourceSkipInf,
        [opSkip(Infinity)]
      );
      expect(itSkipInf.next()).toEqual({ value: undefined, done: true });
      expect(nextSpy3).not.toHaveBeenCalled();
    });

    it('handles skip exceeding source length cleanly during fast-forward', () => {
      const input = Array.of(10, 20);
      const it = new PipelineBidirectionalIterator<number>(
        fromBidirectionalArray(input),
        [opSkip(5)]
      );

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.lastIndex).toBe(-1);
    });

    it('applies chained map functions in order with original source index and skips mappers before start', () => {
      const input = Array.of(10, 20, 30, 40);
      const firstMapSpy = vi.fn((val: unknown) => (val as number) + 1);
      const seenIndices: number[] = [];

      const it = new PipelineBidirectionalIterator<string>(
        fromBidirectionalArray(input),
        [
          opSkip(1),
          opMap(firstMapSpy),
          opMap((val, srcIdx) => {
            seenIndices.push(srcIdx);
            return `${String(val)}@${srcIdx}`;
          }),
          opTake(2)
        ]
      );

      expect(it.next()).toEqual({ value: '21@1', done: false });
      expect(it.lastIndex).toBe(1);

      expect(it.next()).toEqual({ value: '31@2', done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: undefined, done: true });
      // Item 10 (index 0) was fast-forwarded without invoking mappers; item 40 (index 3) was past take(2)
      expect(firstMapSpy).toHaveBeenCalledTimes(2);
      expect(seenIndices).toEqual(Array.of(1, 2));
    });
  });
  describe('Bidirectional traversal (prev) and pendulum reversals', () => {
    it('returns done immediately on prev() before any forward steps without polling source', () => {
      const input = Array.of(10, 20, 30);
      const source = fromBidirectionalArray(input);
      const prevSpy = vi.spyOn(source, 'prev');
      const it = new PipelineBidirectionalIterator<number>(source, NO_OPS);

      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(prevSpy).not.toHaveBeenCalled();
      expect(it.lastIndex).toBe(-1);
    });

    it('stops prev() at the left boundary of the virtual skip window', () => {
      const input = Array.of('a', 'b', 'c', 'd', 'e');
      const source = fromBidirectionalArray(input);
      const prevSpy = vi.spyOn(source, 'prev');
      const it = new PipelineBidirectionalIterator<string>(source, [opSkip(2), opTake(2)]);

      expect(it.next()).toEqual({ value: 'c', done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: 'd', done: false });
      expect(it.lastIndex).toBe(3);

      expect(it.prev()).toEqual({ value: 'd', done: false });
      expect(it.lastIndex).toBe(3);

      expect(it.prev()).toEqual({ value: 'c', done: false });
      expect(it.lastIndex).toBe(2);

      // Reached _start (index 2); must not step back into skipped elements 'b' or 'a'
      expect(prevSpy).toHaveBeenCalledTimes(2);
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(prevSpy).toHaveBeenCalledTimes(2);
    });

    it('revives exhausted iterator via prev() after reaching take limit or source end', () => {
      const input = Array.of(10, 20, 30, 40);
      const it = new PipelineBidirectionalIterator<number>(
        fromBidirectionalArray(input),
        [opSkip(1), opTake(2)]
      );

      expect(it.next()).toEqual({ value: 20, done: false });
      expect(it.next()).toEqual({ value: 30, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Stepping backward from exhausted state revives traversal
      expect(it.prev()).toEqual({ value: 30, done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.prev()).toEqual({ value: 20, done: false });
      expect(it.lastIndex).toBe(1);

      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('applies map transformations with source index during backward traversal', () => {
      const input = Array.of(10, 20, 30);
      const it = new PipelineBidirectionalIterator<string>(
        fromBidirectionalArray(input),
        [
          opSkip(1),
          opMap((val, idx) => `${String(val)}#${idx}`)
        ]
      );

      expect(it.next()).toEqual({ value: '20#1', done: false });
      expect(it.next()).toEqual({ value: '30#2', done: false });

      expect(it.prev()).toEqual({ value: '30#2', done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.prev()).toEqual({ value: '20#1', done: false });
      expect(it.lastIndex).toBe(1);
    });

    it('handles pendulum direction switching between next() and prev()', () => {
      const input = Array.of('x', 'y', 'z');
      const it = new PipelineBidirectionalIterator<string>(
        fromBidirectionalArray(input),
        [opMap((val) => String(val).toUpperCase())]
      );

      expect(it.next()).toEqual({ value: 'X', done: false });
      expect(it.next()).toEqual({ value: 'Y', done: false });

      expect(it.prev()).toEqual({ value: 'Y', done: false });
      expect(it.lastIndex).toBe(1);

      expect(it.next()).toEqual({ value: 'Y', done: false });
      expect(it.lastIndex).toBe(1);

      expect(it.next()).toEqual({ value: 'Z', done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: undefined, done: true });
    });
  });
  describe('State reset via reset()', () => {
    it('resets cursor, source, lastIndex, and allows full re-traversal after exhaustion', () => {
      const input = Array.of(10, 20, 30, 40, 50);
      const source = fromBidirectionalArray(input);
      const resetSpy = vi.spyOn(source, 'reset');

      const it = new PipelineBidirectionalIterator<number>(
        source,
        [
          opSkip(1),
          opMap((val) => (val as number) * 2),
          opTake(2)
        ]
      );

      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect([...it]).toEqual(Array.of(40, 60));
      expect(it.lastIndex).toBe(2);
      expect(it.next().done).toBe(true);

      it.reset();

      expect(resetSpy).toHaveBeenCalledTimes(2);
      expect(it.index).toBe(0);
      expect(it.lastIndex).toBe(-1);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      expect(it.next()).toEqual({ value: 40, done: false });
      expect(it.lastIndex).toBe(1);

      expect(it.next()).toEqual({ value: 60, done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('keeps empty-window iterator exhausted after reset()', () => {
      const input = Array.of(1, 2, 3);
      const it = new PipelineBidirectionalIterator<number>(
        fromBidirectionalArray(input),
        [opTake(0)]
      );

      expect(it.next().done).toBe(true);
      it.reset();
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });
  });
});
