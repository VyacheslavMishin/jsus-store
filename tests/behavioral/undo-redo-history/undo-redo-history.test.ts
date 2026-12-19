import { describe, expect, expectTypeOf, it } from 'vitest';
import { StdError } from '../../../src';
import { UndoRedoHistory, isUndoRedoHistory } from '../../../src';
import {StdRingDeque} from "../../../src";
// @ts-ignore
import {createCounterHistory, createMiniGraphHistory} from "./_helpers";

describe('UndoRedoHistory', () => {
  describe('initial state, identity & type guards', () => {
    it('initializes with empty state and safe defaults', () => {
      const { target, history } = createCounterHistory({ initialValue: 10 });

      expect(history.target).toBe(target);
      expect(history.size).toBe(0);
      expect(history.undoCount).toBe(0);
      expect(history.redoCount).toBe(0);
      expect(history.cursor).toBe(0);
      expect(history.maxCapacity).toBe(1 << 30);
      expect(history.isEmpty).toBe(true);
      expect(history.canUndo).toBe(false);
      expect(history.canRedo).toBe(false);
      expect(history.isExecuting).toBe(false);
      expect(history.peekUndo()).toBeUndefined();
      expect(history.peekRedo()).toBeUndefined();

      expect(history.undo()).toBe(false);
      expect(history.redo()).toBe(false);
      expect(history.undoSteps(3)).toBe(0);
      expect(history.redoSteps(3)).toBe(0);
      expect(history.undoAll()).toBe(0);
      expect(history.redoAll()).toBe(0);
      expect(history.goTo(0)).toBe(0);
    });

    it('recognizes instances via isUndoRedoHistory without instanceof', () => {
      const { history } = createCounterHistory();

      expect(UndoRedoHistory.isUndoRedoHistory(history)).toBe(true);
      expect(isUndoRedoHistory(history)).toBe(true);
      expect(Object.prototype.toString.call(history)).toBe('[object UndoRedoHistory]');
      expect(history.toString()).toBe('UndoRedoHistory(undo=0, redo=0, maxCapacity=1073741824)');

      expect(isUndoRedoHistory(null)).toBe(false);
      expect(isUndoRedoHistory(undefined)).toBe(false);
      expect(isUndoRedoHistory(42)).toBe(false);
      expect(isUndoRedoHistory({})).toBe(false);
      expect(isUndoRedoHistory(new Map())).toBe(false);
    });
  });

  describe('core lifecycle, navigation & clearing', () => {
    it('supports do, undo, redo, peekUndo, peekRedo and all payload forms', () => {
      const { target, history } = createCounterHistory();

      expect(history.do('add', 5)).toBe(true);
      expect(history.do('setLabel')).toBe(true); // optional payload omitted -> 'default'
      expect(history.do('setLabel', 'active')).toBe(true);
      expect(history.do('reset')).toBe(true); // 0-arg strategy

      expect(target).toEqual({ value: 0, label: 'active' });
      expect(history.size).toBe(4);
      expect(history.undoCount).toBe(4);
      expect(history.redoCount).toBe(0);
      expect(history.cursor).toBe(4);
      expect(history.canUndo).toBe(true);
      expect(history.canRedo).toBe(false);
      expect(history.peekUndo()).toEqual([{ type: 'add', delta: 5 }]);
      expect(history.peekRedo()).toBeUndefined();

      expect(history.undo()).toBe(true);
      expect(target).toEqual({ value: 5, label: 'active' });
      expect(history.cursor).toBe(3);
      expect(history.undoCount).toBe(3);
      expect(history.redoCount).toBe(1);
      expect(history.canRedo).toBe(true);
      expect(history.peekUndo()).toEqual([{ type: 'label', value: 'default' }]);
      expect(history.peekRedo()).toEqual([{ type: 'add', delta: -5 }]);

      expect(history.redo()).toBe(true);
      expect(target).toEqual({ value: 0, label: 'active' });
      expect(history.cursor).toBe(4);
      expect(history.peekRedo()).toBeUndefined();
    });

    it('drops all pending redo entries on a new do()', () => {
      const { target, history } = createCounterHistory();

      history.do('add', 1);
      history.do('add', 2);
      history.do('add', 3);
      expect(target.value).toBe(6);

      expect(history.undoSteps(2)).toBe(2);
      expect(target.value).toBe(1);
      expect(history.undoCount).toBe(1);
      expect(history.redoCount).toBe(2);

      expect(history.do('add', 10)).toBe(true);
      expect(target.value).toBe(11);
      expect(history.size).toBe(2);
      expect(history.undoCount).toBe(2);
      expect(history.redoCount).toBe(0);
      expect(history.canRedo).toBe(false);
      expect(history.redo()).toBe(false);
    });

    it('supports undoSteps, redoSteps, undoAll, redoAll and goTo', () => {
      const { target, history } = createCounterHistory();

      history.do('add', 1);
      history.do('add', 2);
      history.do('add', 4);
      history.do('add', 8);

      expect(history.undoSteps(0)).toBe(0);
      expect(history.undoSteps(2)).toBe(2);
      expect(target.value).toBe(3);
      expect(history.cursor).toBe(2);

      expect(history.redoSteps(0)).toBe(0);
      expect(history.redoSteps(10)).toBe(2); // clamped to available redo
      expect(target.value).toBe(15);
      expect(history.cursor).toBe(4);

      expect(history.undoAll()).toBe(4);
      expect(target.value).toBe(0);
      expect(history.cursor).toBe(0);
      expect(history.undoAll()).toBe(0);

      expect(history.redoAll()).toBe(4);
      expect(target.value).toBe(15);
      expect(history.cursor).toBe(4);
      expect(history.redoAll()).toBe(0);

      expect(history.goTo(4)).toBe(0);
      expect(history.goTo(1)).toBe(3);
      expect(target.value).toBe(1);
      expect(history.cursor).toBe(1);

      expect(history.goTo(3)).toBe(2);
      expect(target.value).toBe(7);
      expect(history.cursor).toBe(3);
    });

    it('supports clear() and clearRedo()', () => {
      const { target, history } = createCounterHistory();

      history.do('add', 10);
      history.do('add', 20);
      history.do('add', 30);
      history.undo();

      history.clearRedo();
      expect(history.size).toBe(2);
      expect(history.undoCount).toBe(2);
      expect(history.redoCount).toBe(0);
      expect(history.canRedo).toBe(false);
      expect(target.value).toBe(30);

      history.clear();
      expect(history.size).toBe(0);
      expect(history.cursor).toBe(0);
      expect(history.isEmpty).toBe(true);
      expect(history.canUndo).toBe(false);
      expect(history.peekUndo()).toBeUndefined();
      expect(target.value).toBe(30);
    });
  });

  describe('non-commutative multi-delta cascade (mini-graph)', () => {
    it('reverts and reapplies dependent edge/node deltas in strict order', () => {
      const { target, history } = createMiniGraphHistory();

      history.do('addNode', 'A');
      history.do('addNode', 'B');
      history.do('addNode', 'C');
      history.do('addEdge', { from: 'A', to: 'B' });
      history.do('addEdge', { from: 'B', to: 'C' });
      history.do('addEdge', { from: 'C', to: 'A' });

      expect(history.do('removeNode', 'B')).toBe(true);
      expect(target.nodes).toEqual(new Set(['A', 'C']));
      expect(target.edges).toEqual([{ from: 'C', to: 'A' }]);

      expect(history.undo()).toBe(true);
      expect(target.nodes).toEqual(new Set(['A', 'B', 'C']));
      expect(target.edges).toEqual([
        { from: 'A', to: 'B' },
        { from: 'B', to: 'C' },
        { from: 'C', to: 'A' }
      ]);

      expect(history.redo()).toBe(true);
      expect(target.nodes).toEqual(new Set(['A', 'C']));
      expect(target.edges).toEqual([{ from: 'C', to: 'A' }]);

      expect(history.undoAll()).toBe(7);
      expect(target.nodes.size).toBe(0);
      expect(target.edges).toEqual([]);

      expect(history.redoAll()).toBe(7);
      expect(target.nodes).toEqual(new Set(['A', 'C']));
      expect(target.edges).toEqual([{ from: 'C', to: 'A' }]);
    });
  });

  describe('circular capacity, eviction & lazy growth', () => {
    it('handles maxCapacity = 1 edge cases', () => {
      const { target, history } = createCounterHistory({ maxCapacity: 1 });

      expect(history.maxCapacity).toBe(1);
      history.do('add', 10);
      history.do('add', 20);

      expect(history.size).toBe(1);
      expect(history.undoCount).toBe(1);
      expect(target.value).toBe(30);

      expect(history.undo()).toBe(true);
      expect(target.value).toBe(10);
      expect(history.undo()).toBe(false);

      expect(history.redo()).toBe(true);
      expect(target.value).toBe(30);

      history.undo();
      history.do('add', 5);
      expect(target.value).toBe(15);
      expect(history.size).toBe(1);
      expect(history.redoCount).toBe(0);
      expect(history.undo()).toBe(true);
      expect(target.value).toBe(10);
    });

    it('truncates redo tail before checking eviction on non-power-of-two maxCapacity', () => {
      const { target, history } = createCounterHistory({ maxCapacity: 3 });

      history.do('add', 1);
      history.do('add', 2);
      history.do('add', 3); // [u1, u2, u3], value = 6

      expect(history.undoSteps(2)).toBe(2); // [u1 | r2, r3], value = 1

      // Truncating 2 redo entries frees 2 slots, so u1 must NOT be evicted.
      history.do('add', 10); // [u1, u10], value = 11
      expect(history.size).toBe(2);
      expect(history.undoCount).toBe(2);
      expect(history.undoAll()).toBe(2);
      expect(target.value).toBe(0);
    });

    it('maintains ring consistency across multiple wrap-arounds and resizes', () => {
      const { target, history } = createCounterHistory({
        maxCapacity: 5,
        initialCapacity: 2
      });

      for (let i = 1; i <= 12; i++) {
        history.do('add', i);
      }

      // Retained steps: 8, 9, 10, 11, 12 (sum = 50; total = 78)
      expect(target.value).toBe(78);
      expect(history.size).toBe(5);
      expect(history.undoCount).toBe(5);

      expect(history.undoSteps(3)).toBe(3); // reverts 12, 11, 10 -> 45
      expect(target.value).toBe(45);
      expect(history.redo()).toBe(true); // reapplies 10 -> 55
      expect(target.value).toBe(55);

      history.do('add', 100); // drops 11, 12 -> [8, 9, 10, 100], value = 155
      history.do('add', 200); // [8, 9, 10, 100, 200], value = 355
      history.do('add', 300); // evicts 8 -> [9, 10, 100, 200, 300], value = 655

      expect(history.undoAll()).toBe(5);
      expect(target.value).toBe(36); // 1..8 sum = 36
    });

    it('grows lazily up to larger capacity without losing older steps', () => {
      const { target, history } = createCounterHistory({
        initialCapacity: 2,
        maxCapacity: 100
      });

      for (let i = 1; i <= 40; i++) {
        history.do('add', 1);
      }

      expect(target.value).toBe(40);
      expect(history.size).toBe(40);
      expect(history.undoAll()).toBe(40);
      expect(target.value).toBe(0);
      expect(history.redoAll()).toBe(40);
      expect(target.value).toBe(40);
    });
  });

  describe('isEmptyGroup filtering & exotic TDeltaGroup shapes', () => {
    it('records empty groups by default, and skips them when isEmptyGroup is configured', () => {
      const withoutFilter = createCounterHistory({ useIsEmptyGroup: false });
      expect(withoutFilter.history.do('add', 0)).toBe(true);
      expect(withoutFilter.history.size).toBe(1);
      expect(withoutFilter.history.undo()).toBe(true);

      const withFilter = createCounterHistory({ maxCapacity: 2, useIsEmptyGroup: true });
      expect(withFilter.history.do('add', 0)).toBe(false);
      expect(withFilter.history.size).toBe(0);

      withFilter.history.do('add', 5);
      withFilter.history.do('add', 10);
      withFilter.history.undo(); // cursor = 1, redoCount = 1

      // No-op must preserve redo tail
      expect(withFilter.history.do('add', 0)).toBe(false);
      expect(withFilter.history.redoCount).toBe(1);
      expect(withFilter.history.redo()).toBe(true);
      expect(withFilter.target.value).toBe(15);

      // No-op at full capacity must not evict oldest undo step
      expect(withFilter.history.size).toBe(2);
      expect(withFilter.history.do('add', 0)).toBe(false);
      expect(withFilter.history.undoAll()).toBe(2);
      expect(withFilter.target.value).toBe(0);
    });

    it('works with StdRingDeque as opaque TDeltaGroup (no Array dependency)', () => {
      const target = { count: 0 };
      const history = new UndoRedoHistory({
        target,
        isEmptyGroup: (group: StdRingDeque<number>) => group.isEmpty,
        strategies: {
          addMany: (state, nums: number[]): StdRingDeque<number> => {
            const inverse = new StdRingDeque<number>();
            for (let i = nums.length - 1; i >= 0; i--) {
              state.count += nums[i];
              inverse.pushBack(-nums[i]);
            }
            return inverse;
          }
        },
        applyDeltas: (state, group: StdRingDeque<number>): StdRingDeque<number> => {
          const inverse = new StdRingDeque<number>({ initialCapacity: group.length || 1 });
          for (let i = group.length - 1; i >= 0; i--) {
            const d = group.unsafeAt(i);
            state.count += d;
            inverse.pushBack(-d);
          }
          return inverse;
        }
      });

      expect(history.do('addMany', [])).toBe(false);
      expect(history.do('addMany', [1, 2, 3])).toBe(true);
      expect(target.count).toBe(6);
      expect(history.undo()).toBe(true);
      expect(target.count).toBe(0);
      expect(history.redo()).toBe(true);
      expect(target.count).toBe(6);
    });

    it('supports in-place self-inverting group references and falsy delta values', () => {
      const target = { sum: 0 };
      const falsyHistory = new UndoRedoHistory({
        target,
        strategies: {
          add: (state, n: number): number => {
            state.sum += n;
            return -n;
          }
        },
        applyDeltas: (state, d: number): number => {
          state.sum += d;
          return -d;
        }
      });

      expect(falsyHistory.do('add', 0)).toBe(true);
      expect(falsyHistory.peekUndo()).toBe(-0);
      expect(falsyHistory.undo()).toBe(true);
      expect(falsyHistory.peekRedo()).toBe(0);
      expect(falsyHistory.redo()).toBe(true);

      const inPlaceState = { value: 10 };
      const inPlaceHistory = new UndoRedoHistory({
        target: inPlaceState,
        strategies: {
          delta: (state, n: number): { delta: number } => {
            state.value += n;
            return { delta: -n };
          }
        },
        applyDeltas: (state, packet: { delta: number }): { delta: number } => {
          state.value += packet.delta;
          packet.delta = -packet.delta;
          return packet;
        }
      });

      inPlaceHistory.do('delta', 7);
      const ref = inPlaceHistory.peekUndo();
      expect(inPlaceState.value).toBe(17);
      expect(inPlaceHistory.undo()).toBe(true);
      expect(inPlaceState.value).toBe(10);
      expect(inPlaceHistory.peekRedo()).toBe(ref);
      expect(inPlaceHistory.peekRedo()?.delta).toBe(7);
      expect(inPlaceHistory.redo()).toBe(true);
      expect(inPlaceState.value).toBe(17);
    });
  });

  describe('adversarial resilience, exceptions & re-entrancy', () => {
    it('isolates internal strategy registry from external object mutation and prototype keys', () => {
      const target = { v: 0 };
      const strategies = {
        inc: (s: { v: number }) => {
          s.v += 1;
          return -1;
        }
      };

      const history = new UndoRedoHistory({
        target,
        strategies,
        applyDeltas: (s, d: number) => {
          s.v += d;
          return -d;
        }
      });

      const mutableRef = strategies as Record<string, unknown>;
      mutableRef.inc = () => 999;
      mutableRef.injected = () => 1;

      expect(history.do('inc')).toBe(true);
      expect(target.v).toBe(1);
      expect(() => history.do('injected' as 'inc')).toThrow(/Unknown undo\/redo strategy/);
      expect(() => history.do('toString' as 'inc')).toThrow(/Unknown undo\/redo strategy/);
      expect(() => history.do('constructor' as 'inc')).toThrow(/Unknown undo\/redo strategy/);
      expect(() => history.do('__proto__' as 'inc')).toThrow(/Unknown undo\/redo strategy/);

      // Explicit user strategy named 'toString' must still work safely
      const customProtoNamed = new UndoRedoHistory({
        target: { v: 0 },
        strategies: {
          toString: (s) => {
            s.v += 42;
            return -42;
          }
        },
        applyDeltas: (s, d: number) => {
          s.v += d;
          return -d;
        }
      });
      expect(customProtoNamed.do('toString')).toBe(true);
      expect(customProtoNamed.target.v).toBe(42);
    });

    it('keeps timeline intact if strategy or isEmptyGroup throws', () => {
      let shouldThrow = false;
      const { target, history } = createCounterHistory({
        onAdd: () => {
          if (shouldThrow) {
            throw new Error('strategy boom');
          }
        }
      });

      history.do('add', 10);
      history.do('add', 20);
      history.undo(); // cursor = 1, redoCount = 1

      shouldThrow = true;
      expect(() => history.do('add', 5)).toThrow('strategy boom');

      expect(history.isExecuting).toBe(false);
      expect(history.cursor).toBe(1);
      expect(history.size).toBe(2);
      expect(history.redoCount).toBe(1);
      expect(target.value).toBe(10);

      shouldThrow = false;
      expect(history.redo()).toBe(true);
      expect(target.value).toBe(30);

      // Exception inside isEmptyGroup
      const emptyGuardHistory = new UndoRedoHistory({
        target: { v: 0 },
        strategies: {
          inc: (s) => {
            s.v += 1;
            return [-1];
          }
        },
        applyDeltas: (s, d: number[]) => {
          s.v += d[0];
          return [-d[0]];
        },
        isEmptyGroup: () => {
          throw new Error('predicate boom');
        }
      });

      expect(() => emptyGuardHistory.do('inc')).toThrow('predicate boom');
      expect(emptyGuardHistory.isExecuting).toBe(false);
      expect(emptyGuardHistory.size).toBe(0);
    });

    it('commits prior steps and preserves failed slot when applyDeltas throws mid-sequence', () => {
      let failAtCall = 0;
      const { target, history } = createCounterHistory({
        onApply: (_state, _group, callIndex) => {
          if (callIndex === failAtCall) {
            throw new Error('apply boom');
          }
        }
      });

      history.do('add', 1);
      history.do('add', 2);
      history.do('add', 3);
      history.do('add', 4);
      history.do('add', 5); // value = 15

      // Fail on 3rd undo step (reverts 5, then 4, throws on 3)
      failAtCall = 3;
      expect(() => history.undoSteps(5)).toThrow('apply boom');

      expect(history.isExecuting).toBe(false);
      expect(history.cursor).toBe(3);
      expect(history.undoCount).toBe(3);
      expect(history.redoCount).toBe(2);
      expect(target.value).toBe(6);

      // Verify slot at index 2 was not overwritten and still works once healthy
      failAtCall = 0;
      expect(history.undo()).toBe(true);
      expect(target.value).toBe(3);
      expect(history.redoAll()).toBe(3);
      expect(target.value).toBe(15);
    });

    it('blocks re-entrant mutations inside strategy, isEmptyGroup, and applyDeltas', () => {
      let hook: (() => void) | undefined;

      const { history } = createCounterHistory({
        onAdd: () => {
          hook?.();
        },
        onApply: () => {
          hook?.();
        }
      });

      history.do('add', 1);
      history.do('add', 2);

      // Re-entrant calls from inside do-strategy
      hook = () => history.do('add', 99);
      expect(() => history.do('add', 3)).toThrow(/Cannot invoke do\(\)/);
      expect(history.isExecuting).toBe(false);

      hook = () => history.undo();
      expect(() => history.do('add', 3)).toThrow(/Cannot invoke undo\(\)/);
      expect(history.isExecuting).toBe(false);

      hook = () => history.clear();
      expect(() => history.do('add', 3)).toThrow(/Cannot invoke clear\(\)/);
      expect(history.isExecuting).toBe(false);

      // Re-entrant calls from inside applyDeltas
      hook = () => history.redo();
      expect(() => history.undo()).toThrow(/Cannot invoke redo\(\)/);
      expect(history.isExecuting).toBe(false);

      hook = () => history.goTo(0);
      expect(() => history.undo()).toThrow(/Cannot invoke goTo\(\)/);
      expect(history.isExecuting).toBe(false);

      hook = undefined;
      expect(history.undo()).toBe(true);

      // Re-entrant call from inside isEmptyGroup
      let reentrantHistory!: UndoRedoHistory<{ v: number }, number[], { inc: (s: { v: number }) => number[] }>;
      reentrantHistory = new UndoRedoHistory({
        target: { v: 0 },
        strategies: {
          inc: (s) => {
            s.v += 1;
            return [-1];
          }
        },
        applyDeltas: (s, d) => {
          s.v += d[0];
          return [-d[0]];
        },
        isEmptyGroup: () => {
          reentrantHistory.clearRedo();
          return false;
        }
      });

      expect(() => reentrantHistory.do('inc')).toThrow(/Cannot invoke clearRedo\(\)/);
      expect(reentrantHistory.isExecuting).toBe(false);
    });

    it('validates constructor options and navigation arguments strictly', () => {
      expect(() => new UndoRedoHistory(null as never)).toThrow(StdError);
      expect(
        () =>
          new UndoRedoHistory({
            target: {},
            strategies: null as never,
            applyDeltas: (_t, d: number) => d
          })
      ).toThrow(StdError);
      expect(
        () =>
          new UndoRedoHistory({
            target: {},
            strategies: { bad: 123 as never },
            applyDeltas: (_t, d: number) => d
          })
      ).toThrow(StdError);
      expect(
        () =>
          new UndoRedoHistory({
            target: {},
            strategies: {},
            applyDeltas: 'nope' as never
          })
      ).toThrow(StdError);
      expect(
        () =>
          new UndoRedoHistory({
            target: {},
            strategies: {},
            applyDeltas: (_t, d: number) => d,
            isEmptyGroup: 'nope' as never
          })
      ).toThrow(StdError);

      for (const badCap of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, (1 << 30) + 1]) {
        expect(() => createCounterHistory({ maxCapacity: badCap })).toThrow(StdError);
        expect(() => createCounterHistory({ initialCapacity: badCap })).toThrow(StdError);
      }

      const { history } = createCounterHistory();
      history.do('add', 1);

      for (const badCount of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() => history.undoSteps(badCount)).toThrow(StdError);
        expect(() => history.redoSteps(badCount)).toThrow(StdError);
      }

      for (const badCursor of [-1, 2, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() => history.goTo(badCursor)).toThrow(StdError);
      }
    });
  });

  describe('compile-time TypeScript contract', () => {
    it('enforces payload signatures, non-void strategies, and PositiveSize on create()', () => {
      const { history } = createCounterHistory();

      expectTypeOf(history.do('reset')).toEqualTypeOf<boolean>();
      expectTypeOf(history.do('add', 1)).toEqualTypeOf<boolean>();
      expectTypeOf(history.do('setLabel')).toEqualTypeOf<boolean>();
      expectTypeOf(history.do('setLabel', 'ok')).toEqualTypeOf<boolean>();
      expectTypeOf(history.undoAll()).toEqualTypeOf<number>();

      const _compileTimeNegativeChecks = () => {
        // @ts-expect-error missing required payload
        history.do('add');

        // @ts-expect-error unexpected payload on 0-arg strategy
        history.do('reset', 10);

        // @ts-expect-error invalid payload type
        history.do('add', 'wrong');

        new UndoRedoHistory({
          target: { v: 0 },
          strategies: {
            // @ts-expect-error void strategy must be rejected
            bad: (s) => {
              s.v += 1;
            }
          },
          applyDeltas: (s, d: number) => {
            s.v += d;
            return -d;
          }
        });


        new UndoRedoHistory({
          target: { v: 0 },
          strategies: {
            // @ts-expect-error potentially undefined strategy return must be rejected
            maybe: (s) => (s.v > 0 ? [-1] : undefined)
          },
          applyDeltas: (_s, d: number[]) => d
        });
      };

      expect(typeof _compileTimeNegativeChecks).toBe('function');
    });
  });
});