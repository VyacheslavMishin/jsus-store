import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline,
  type IForwardIterator,
  QuadHeap,
  QuadHeapDrainIterator,
  QuadHeapIterator
} from '../../../../src';

describe('QuadHeap Iterators', () => {
  describe('QuadHeapIterator - forward traversal and reset()', () => {
    it('exposes Forward kind and initial cursor index 0', () => {
      const heap = QuadHeap.from([3, 1, 2, 5, 4]);
      const it = heap.iterator();

      expect(it).toBeInstanceOf(QuadHeapIterator);
      expect(it.kind).toBe(IteratorKind.Forward);
      expect(it.index).toBe(0);
    });

    it('handles empty heap immediately as done', () => {
      const heap = new QuadHeap<string>();
      const it = heap.iterator();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
    });

    it('iterates sequentially in internal 4-ary heap order and stays done after exhaustion', () => {
      const heap = QuadHeap.from([5, 2, 8, 1, 4, 7, 3, 6]);
      const expected = heap.toArray();
      const it = heap.iterator();

      for (let i = 0; i < expected.length; i++) {
        expect(it.index).toBe(i);
        expect(it.next()).toEqual({ value: expected[i], done: false });
      }

      expect(it.index).toBe(expected.length);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(expected.length);
      expect(heap.size).toBe(expected.length);
    });

    it('resets cursor and updates boundary dynamically on reset() even after buffer growth', () => {
      const heap = new QuadHeap<number>(undefined, 2);
      heap.push(20).push(10);
      const it = heap.iterator();

      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.next()).toEqual({ value: 20, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Triggers internal buffer reallocation (capacity 2 -> 16 -> 32)
      for (let i = 0; i < 20; i++) {
        heap.push(100 - i);
      }

      it.reset();
      expect(it.index).toBe(0);

      const expected = heap.toArray();
      const collected: number[] = [];
      for (const item of it) {
        collected.push(item);
      }

      expect(collected).toEqual(expected);
      expect(it.index).toBe(expected.length);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('handles empty-to-non-empty and non-empty-to-clear transitions via reset()', () => {
      const heap = new QuadHeap<number>();
      const it = heap.iterator();

      expect(it.next()).toEqual({ value: undefined, done: true });

      heap.push(3).push(1).push(2).push(4).push(5);
      it.reset();
      expect(it.index).toBe(0);
      expect([...it]).toEqual(heap.toArray());

      heap.clear();
      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });
  });

  describe('QuadHeapDrainIterator - destructive priority traversal and reset()', () => {
    it('exposes Forward kind and initial index 0', () => {
      const heap = QuadHeap.from([4, 1, 3, 2, 5]);
      const it = heap.drainIterator();

      expect(it).toBeInstanceOf(QuadHeapDrainIterator);
      expect(it.kind).toBe(IteratorKind.Forward);
      expect(it.index).toBe(0);
    });

    it('handles empty heap immediately as done', () => {
      const heap = new QuadHeap<number>();
      const it = heap.drainIterator();

      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('pops elements in strict sorted priority order and leaves heap empty', () => {
      const heap = QuadHeap.from([9, 3, 7, 1, 5, 3, 8, 2]);
      const expected = [1, 2, 3, 3, 5, 7, 8, 9];
      const it = heap.drainIterator();

      for (let i = 0; i < expected.length; i++) {
        expect(it.index).toBe(i);
        expect(it.next()).toEqual({ value: expected[i], done: false });
        expect(heap.size).toBe(expected.length - 1 - i);
      }

      expect(heap.isEmpty).toBe(true);
      expect(it.index).toBe(expected.length);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('stays exhausted after draining until reset() is explicitly called', () => {
      const heap = QuadHeap.from([2, 1]);
      const it = heap.drainIterator();

      expect(it.next()).toEqual({ value: 1, done: false });
      expect(it.next()).toEqual({ value: 2, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });

      heap.push(10).push(5).push(7);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(heap.size).toBe(3);

      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: 5, done: false });
      expect(it.next()).toEqual({ value: 7, done: false });
      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(heap.isEmpty).toBe(true);
    });

    it('supports partial draining while keeping remaining elements valid in the heap', () => {
      const heap = QuadHeap.from([40, 10, 30, 20, 50, 60]);
      const it = heap.drainIterator();

      expect(it.next()).toEqual({ value: 10, done: false });
      expect(it.next()).toEqual({ value: 20, done: false });
      expect(it.index).toBe(2);

      expect(heap.size).toBe(4);
      expect(heap.peek()).toBe(30);
      expect(heap.drain()).toEqual([30, 40, 50, 60]);
    });
  });

  describe('Zero-allocation, Iterable protocol, and Pipeline composition', () => {
    it('reuses a single IteratorStep object reference across steps and done boundary', () => {
      const heap = QuadHeap.from([1, 2, 3, 4, 5]);
      const bufIt = heap.iterator();

      const bStep1 = bufIt.next();
      const bStep2 = bufIt.next();
      const bStep3 = bufIt.next();
      bufIt.next();
      bufIt.next();
      const bDone = bufIt.next();
      expect(bStep1).toBe(bStep2);
      expect(bStep2).toBe(bStep3);
      expect(bDone).toBe(bStep1);
      expect(bDone.done).toBe(true);

      bufIt.reset();
      const bAfterReset = bufIt.next();
      expect(bAfterReset).toBe(bStep1);
      expect(bAfterReset.done).toBe(false);

      const drainIt = heap.drainIterator();
      const dStep1 = drainIt.next();
      const dStep2 = drainIt.next();
      const dStep3 = drainIt.next();
      drainIt.next();
      drainIt.next();
      const dDone = drainIt.next();
      expect(dStep1).toBe(dStep2);
      expect(dStep2).toBe(dStep3);
      expect(dDone).toBe(dStep1);
      expect(dDone.done).toBe(true);
    });

    it('works with native for...of, spread syntax, and lazy pipelines', () => {
      const heap = QuadHeap.from([5, 1, 4, 2, 3, 6]);

      expect([...heap.iterator()]).toEqual(heap.toArray());

      const filtered = toLazyPipeline(heap.iterator())
        .filter((v) => v > 2)
        .collect(StdArray<number>)
        .toArray();
      expect(filtered.sort((a, b) => a - b)).toEqual([3, 4, 5, 6]);
      expect(heap.size).toBe(6);

      const top2 = toLazyPipeline(heap.drainIterator())
        .take(2)
        .collect(StdArray<number>)
        .toArray();
      expect(top2).toEqual([1, 2]);
      expect(heap.size).toBe(4);
      expect([...heap.drainIterator()]).toEqual([3, 4, 5, 6]);
      expect(heap.isEmpty).toBe(true);
    });
  });

  describe('Type contracts', () => {
    it('implements IForwardIterator without Bidirectional/RandomAccess methods', () => {
      const heap = new QuadHeap<number>();
      const bufIt = heap.iterator();
      const drainIt = heap.drainIterator();

      expectTypeOf(bufIt).toExtend<IForwardIterator<number>>();
      expectTypeOf(drainIt).toExtend<IForwardIterator<number>>();
      expectTypeOf(bufIt[Symbol.iterator]()).toExtend<Iterator<number>>();

      const checkCompileTimeErrors = (): void => {
        // @ts-expect-error Forward iterator must not expose prev()
        void bufIt.prev;

        // @ts-expect-error Forward iterator must not expose seek()
        void bufIt.seek;

        // @ts-expect-error Drain iterator must not expose prev()
        void drainIt.prev;
      };

      expect(typeof checkCompileTimeErrors).toBe('function');
    });
  });
});