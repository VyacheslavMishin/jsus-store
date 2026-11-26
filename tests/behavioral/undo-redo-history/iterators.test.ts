import { describe, expect, it } from 'vitest';
import { IteratorKind } from '../../../src';
import type { IBidirectionalIterator } from '../../../src';
import { toLazyPipeline } from '../../../src';
// @ts-ignore
import { createCounterHistory } from './_helpers';
import type { CounterDelta } from './_helpers';
import {StdArray} from "../../../src";

function collectForwardDeltas(iter: IBidirectionalIterator<CounterDelta[]>): number[] {
  const result: number[] = [];
  let step = iter.next();
  while (!step.done) {
    const group = step.value;
    result.push(group[0].type === 'add' ? group[0].delta : Number.NaN);
    step = iter.next();
  }
  return result;
}

function collectBackwardDeltas(iter: IBidirectionalIterator<CounterDelta[]>): number[] {
  const result: number[] = [];
  let step = iter.prev();
  while (!step.done) {
    const group = step.value;
    result.push(group[0].type === 'add' ? group[0].delta : Number.NaN);
    step = iter.prev();
  }
  return result;
}

describe('UndoRedoHistory iterators', () => {
  describe('empty & boundary states', () => {
    it('handles empty history across all four iterators', () => {
      const { history } = createCounterHistory();

      const iterators = [
        history.undoIterator(),
        history.reverseUndoIterator(),
        history.redoIterator(),
        history.reverseRedoIterator()
      ];

      for (const iter of iterators) {
        expect(iter.kind).toBe(IteratorKind.Bidirectional);
        expect(iter.index).toBe(0);
        expect(iter[Symbol.iterator]()).toBe(iter);
        expect(iter.next()).toEqual({ value: undefined, done: true });
        expect(iter.prev()).toEqual({ value: undefined, done: true });
        iter.reset();
        expect([...iter]).toEqual([]);
      }
    });

    it('handles single-branch states (only undo or only redo)', () => {
      const { history } = createCounterHistory();
      history.do('add', 1);
      history.do('add', 2);

      expect(collectForwardDeltas(history.undoIterator())).toEqual([-2, -1]);
      expect(collectForwardDeltas(history.reverseUndoIterator())).toEqual([-1, -2]);
      expect(collectForwardDeltas(history.redoIterator())).toEqual([]);
      expect(collectForwardDeltas(history.reverseRedoIterator())).toEqual([]);

      history.undoAll();

      expect(collectForwardDeltas(history.undoIterator())).toEqual([]);
      expect(collectForwardDeltas(history.reverseUndoIterator())).toEqual([]);
      expect(collectForwardDeltas(history.redoIterator())).toEqual([1, 2]);
      expect(collectForwardDeltas(history.reverseRedoIterator())).toEqual([2, 1]);
    });
  });

  describe('traversal order, step reuse & pendulum navigation', () => {
    it('traverses undo and redo branches in exact forward and reverse orders', () => {
      const { history } = createCounterHistory();
      history.do('add', 1);
      history.do('add', 2);
      history.do('add', 3);
      history.do('add', 4);
      history.do('add', 5);
      history.undoSteps(2); // undo: [-1, -2, -3], redo: [4, 5]

      expect(collectForwardDeltas(history.undoIterator())).toEqual([-3, -2, -1]);
      expect(collectForwardDeltas(history.reverseUndoIterator())).toEqual([-1, -2, -3]);
      expect(collectForwardDeltas(history.redoIterator())).toEqual([4, 5]);
      expect(collectForwardDeltas(history.reverseRedoIterator())).toEqual([5, 4]);
    });

    it('reuses a single IteratorStep object and tracks index & pendulum prev() on all iterators', () => {
      const { history } = createCounterHistory();
      history.do('add', 10);
      history.do('add', 20);
      history.do('add', 30);
      history.do('add', 40);
      history.undoSteps(2); // undo: [-10, -20], redo: [30, 40]

      const cases: Array<{
        iter: IBidirectionalIterator<CounterDelta[]>;
        expected: number[];
      }> = [
        { iter: history.undoIterator(), expected: [-20, -10] },
        { iter: history.reverseUndoIterator(), expected: [-10, -20] },
        { iter: history.redoIterator(), expected: [30, 40] },
        { iter: history.reverseRedoIterator(), expected: [40, 30] }
      ];

      for (const { iter, expected } of cases) {
        // Calling prev() at left boundary (index = 0) yields done and keeps index = 0
        expect(iter.index).toBe(0);
        expect(iter.prev()).toEqual({ value: undefined, done: true });
        expect(iter.index).toBe(0);

        const step1 = iter.next();
        expect(step1.done).toBe(false);
        expect(step1.value?.[0]).toEqual({ type: 'add', delta: expected[0] });
        expect(iter.index).toBe(1);

        const step2 = iter.next();
        expect(step2).toBe(step1); // zero-allocation shared step object
        expect(step2.done).toBe(false);
        expect(step2.value?.[0]).toEqual({ type: 'add', delta: expected[1] });
        expect(iter.index).toBe(2);

        const doneStep = iter.next();
        expect(doneStep).toBe(step1);
        expect(doneStep).toEqual({ value: undefined, done: true });
        expect(iter.index).toBe(2);

        // Extra next() while exhausted stays done
        expect(iter.next()).toEqual({ value: undefined, done: true });
        expect(iter.index).toBe(2);

        // Pendulum recovery from exhausted tail via prev()
        const backValues = collectBackwardDeltas(iter);
        expect(backValues).toEqual([expected[1], expected[0]]);
        expect(iter.index).toBe(0);

        // Extra prev() at head stays done and leaves next() ready from start
        expect(iter.prev()).toEqual({ value: undefined, done: true });
        expect(iter.index).toBe(0);
        expect(iter.next().value?.[0]).toEqual({ type: 'add', delta: expected[0] });
      }
    });
  });

  describe('ring wrap-around, dynamic reset & pipeline integration', () => {
    it('maintains exact order across circular buffer wrap-around (_head !== 0)', () => {
      const { history } = createCounterHistory({
        maxCapacity: 4,
        initialCapacity: 4
      });

      for (let i = 1; i <= 7; i++) {
        history.do('add', i);
      }
      // Logical undo window: [u4, u5, u6, u7], _head = 3 (wrapped)
      history.undoSteps(2); // undo: [-4, -5], redo: [6, 7]

      expect(collectForwardDeltas(history.undoIterator())).toEqual([-5, -4]);
      expect(collectForwardDeltas(history.reverseUndoIterator())).toEqual([-4, -5]);
      expect(collectForwardDeltas(history.redoIterator())).toEqual([6, 7]);
      expect(collectForwardDeltas(history.reverseRedoIterator())).toEqual([7, 6]);
    });

    it('rebinds dynamically to current cursor and size upon reset()', () => {
      const { history } = createCounterHistory({ maxCapacity: 4 });

      const undoIt = history.undoIterator();
      const revUndoIt = history.reverseUndoIterator();
      const redoIt = history.redoIterator();
      const revRedoIt = history.reverseRedoIterator();

      history.do('add', 1);
      history.do('add', 2);
      history.do('add', 3);
      history.undo();

      undoIt.reset();
      revUndoIt.reset();
      redoIt.reset();
      revRedoIt.reset();

      expect(collectForwardDeltas(undoIt)).toEqual([-2, -1]);
      expect(collectForwardDeltas(revUndoIt)).toEqual([-1, -2]);
      expect(collectForwardDeltas(redoIt)).toEqual([3]);
      expect(collectForwardDeltas(revRedoIt)).toEqual([3]);

      // Mutate timeline: drop redo tail and push new entries causing wrap-around
      history.do('add', 4);
      history.do('add', 5);
      history.do('add', 6); // evicts 1 -> [-2, -4, -5, -6]
      history.undo(); // undo: [-2, -4, -5], redo: [6]

      undoIt.reset();
      revUndoIt.reset();
      redoIt.reset();
      revRedoIt.reset();

      expect(collectForwardDeltas(undoIt)).toEqual([-5, -4, -2]);
      expect(collectForwardDeltas(revUndoIt)).toEqual([-2, -4, -5]);
      expect(collectForwardDeltas(redoIt)).toEqual([6]);
      expect(collectForwardDeltas(revRedoIt)).toEqual([6]);

      // clearRedo() and clear() reflected after reset()
      history.clearRedo();
      redoIt.reset();
      revRedoIt.reset();
      expect(collectForwardDeltas(redoIt)).toEqual([]);
      expect(collectForwardDeltas(revRedoIt)).toEqual([]);

      history.clear();
      undoIt.reset();
      revUndoIt.reset();
      expect(collectForwardDeltas(undoIt)).toEqual([]);
      expect(collectForwardDeltas(revUndoIt)).toEqual([]);
    });

    it('integrates with for..of and toLazyPipeline()', () => {
      const { history } = createCounterHistory();
      history.do('add', 1);
      history.do('add', 2);
      history.do('add', 3);
      history.do('add', 4);
      history.do('add', 5);
      history.undo(); // undo: [-1, -2, -3, -4], redo: [5]

      const forOfDeltas: number[] = [];
      for (const group of history.undoIterator()) {
        forOfDeltas.push(group[0].type === 'add' ? group[0].delta : Number.NaN);
      }
      expect(forOfDeltas).toEqual([-4, -3, -2, -1]);

      const reusableIter = history.undoIterator();
      const pipeline = toLazyPipeline(reusableIter)
        .map((group) => (group[0].type === 'add' ? Math.abs(group[0].delta) : 0))
        .filter((n) => n % 2 === 0)
        .take(2);

      expect(pipeline.collect(StdArray).toArray()).toEqual([4, 2]);

      reusableIter.reset();
      expect(pipeline.collect(StdArray).toArray()).toEqual([4, 2]);
    });
  });
});