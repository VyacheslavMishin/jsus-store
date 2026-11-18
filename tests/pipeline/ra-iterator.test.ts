import {describe, expect, it, vi} from 'vitest';
import type {IRandomAccessIterator, IteratorStep, OperatorNode, PipelineFn} from '../../src';
import {IteratorKind, PipelineRandomAccessIterator} from '../../src';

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

function fromRandomAccessArray<T>(
  items: readonly T[],
  direction: 1 | -1 = 1
): IRandomAccessIterator<T> {
  let cursor = direction === 1 ? 0 : items.length - 1;
  let exhausted = items.length === 0;

  return {
    kind: IteratorKind.RandomAccess,
    direction,
    get index() {
      return cursor;
    },
    next(): IteratorStep<T> {
      if (exhausted) {
        return { value: undefined, done: true };
      }
      if (direction === 1) {
        if (cursor >= items.length) {
          exhausted = true;
          return { value: undefined, done: true };
        }
        const value = items[cursor++];
        if (cursor >= items.length) {
          exhausted = true;
        }
        return { value, done: false };
      } else {
        if (cursor < 0) {
          exhausted = true;
          return { value: undefined, done: true };
        }
        const value = items[cursor--];
        if (cursor < 0) {
          exhausted = true;
        }
        return { value, done: false };
      }
    },
    prev(): IteratorStep<T> {
      if (direction === 1) {
        if (cursor <= 0) {
          return { value: undefined, done: true };
        }
        exhausted = false;
        return { value: items[--cursor], done: false };
      } else {
        if (cursor >= items.length - 1) {
          return { value: undefined, done: true };
        }
        exhausted = false;
        return { value: items[++cursor], done: false };
      }
    },
    seek(index: number): IRandomAccessIterator<T> {
      if (Number.isNaN(index) || index < 0 || index >= items.length) {
        cursor = direction === 1 ? items.length : -1;
        exhausted = true;
        return this;
      }
      cursor = Math.trunc(index) + 0;
      exhausted = false;
      return this;
    },
    reset(): void {
      cursor = direction === 1 ? 0 : items.length - 1;
      exhausted = items.length === 0;
    },
    [Symbol.iterator](): Iterator<T> {
      return this;
    }
  };
}

describe('PipelineRandomAccessIterator', () => {
  describe('Initialization, O(1) window start seek, and reset()', () => {
    it('exposes RandomAccess kind and direction 1', () => {
      const input = Array.of('a', 'b', 'c');
      const source = fromRandomAccessArray(input);
      const it = new PipelineRandomAccessIterator<string>(source, NO_OPS);

      expect(it.kind).toBe(IteratorKind.RandomAccess);
      expect(it.direction).toBe(1);
      expect(it.index).toBe(0);
      expect(it.lastIndex).toBe(-1);
    });

    it('jumps to skip offset in O(1) via seek() on construction without calling next()', () => {
      const input = Array.of(10, 20, 30, 40, 50);
      const source = fromRandomAccessArray(input);
      const seekSpy = vi.spyOn(source, 'seek');
      const nextSpy = vi.spyOn(source, 'next');

      const it = new PipelineRandomAccessIterator<number>(source, [opSkip(3)]);

      expect(seekSpy).toHaveBeenCalledTimes(1);
      expect(seekSpy).toHaveBeenCalledWith(3);
      expect(nextSpy).not.toHaveBeenCalled();
      expect(it.index).toBe(3);

      expect(it.next()).toEqual({ value: 40, done: false });
      expect(it.lastIndex).toBe(3);
      expect(nextSpy).toHaveBeenCalledTimes(1);
    });

    it('does not call seek() when window is empty (e.g. take(0) after skip)', () => {
      const input = Array.of(10, 20, 30);
      const source = fromRandomAccessArray(input);
      const seekSpy = vi.spyOn(source, 'seek');

      const it = new PipelineRandomAccessIterator<number>(source, [opSkip(2), opTake(0)]);

      expect(seekSpy).not.toHaveBeenCalled();
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('re-positions to window start in O(1) on reset()', () => {
      const input = Array.of(10, 20, 30, 40, 50);
      const source = fromRandomAccessArray(input);
      const seekSpy = vi.spyOn(source, 'seek');

      const it = new PipelineRandomAccessIterator<number>(
        source,
        [opSkip(2), opMap((val) => (val as number) * 10), opTake(2)]
      );

      expect(seekSpy).toHaveBeenCalledTimes(1);
      expect([...it]).toEqual(Array.of(300, 400));
      expect(it.next().done).toBe(true);

      it.reset();

      expect(seekSpy).toHaveBeenCalledTimes(2);
      expect(seekSpy).toHaveBeenLastCalledWith(2);
      expect(it.index).toBe(2);
      expect(it.lastIndex).toBe(-1);

      expect(it.next()).toEqual({ value: 300, done: false });
      expect(it.next()).toEqual({ value: 400, done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });
    });
  });
  describe('Random access seek(index) within virtual window', () => {
    it('seeks to logical indices within [start, end), truncates floats, and returns this', () => {
      const input = Array.of('a', 'b', 'c', 'd', 'e', 'f');
      // Window covers ['b', 'c', 'd', 'e'] (physical indices 1..4)
      const it = new PipelineRandomAccessIterator<string>(
        fromRandomAccessArray(input),
        [
          opSkip(1),
          opTake(4),
          opMap((val, idx) => `${String(val)}@${idx}`)
        ]
      );

      expect(it.seek(2)).toBe(it);
      expect(it.next()).toEqual({ value: 'd@3', done: false });
      expect(it.lastIndex).toBe(3);

      // Fractional and -0 indices are truncated to integer offsets
      expect(it.seek(1.9).next()).toEqual({ value: 'c@2', done: false });
      expect(it.seek(-0).next()).toEqual({ value: 'b@1', done: false });
    });

    it('revives an exhausted iterator when seeking to a valid logical index', () => {
      const input = Array.of(10, 20, 30, 40);
      const it = new PipelineRandomAccessIterator<number>(
        fromRandomAccessArray(input),
        [opSkip(1), opTake(2)]
      );

      expect([...it]).toEqual(Array.of(20, 30));
      expect(it.next().done).toBe(true);

      it.seek(0);
      expect(it.next()).toEqual({ value: 20, done: false });
      expect(it.lastIndex).toBe(1);
    });

    it('resolves negative indices relative to the end of bounded windows', () => {
      const input = Array.of(10, 20, 30, 40, 50);
      // Window covers [20, 30, 40] (length = 3)
      const it = new PipelineRandomAccessIterator<number>(
        fromRandomAccessArray(input),
        [opSkip(1), opTake(3)]
      );

      expect(it.seek(-1).next()).toEqual({ value: 40, done: false });
      expect(it.lastIndex).toBe(3);

      expect(it.seek(-3).next()).toEqual({ value: 20, done: false });
      expect(it.lastIndex).toBe(1);
    });

    it('marks iterator as done on negative index when window has infinite length (no take)', () => {
      const input = Array.of(10, 20, 30);
      const it = new PipelineRandomAccessIterator<number>(
        fromRandomAccessArray(input),
        [opSkip(1)]
      );

      expect(it.seek(-1).next()).toEqual({ value: undefined, done: true });
    });

    it('marks iterator as done and resets to start on NaN or out-of-bounds negative index', () => {
      const input = Array.of(10, 20, 30, 40);
      const source = fromRandomAccessArray(input);
      const seekSpy = vi.spyOn(source, 'seek');

      // Window covers [20, 30] (start = 1, length = 2)
      const it = new PipelineRandomAccessIterator<number>(source, [opSkip(1), opTake(2)]);
      seekSpy.mockClear();

      expect(it.seek(Number.NaN).next()).toEqual({ value: undefined, done: true });
      expect(seekSpy).toHaveBeenCalledWith(1);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      seekSpy.mockClear();
      expect(it.seek(-3).next()).toEqual({ value: undefined, done: true });
      expect(seekSpy).toHaveBeenCalledWith(1);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('marks iterator as done and seeks to end when index >= windowLength, allowing prev()', () => {
      const input = Array.of(10, 20, 30, 40, 50);
      const source = fromRandomAccessArray(input);
      const seekSpy = vi.spyOn(source, 'seek');

      // Window covers [20, 30, 40] (start = 1, end = 4, length = 3)
      const it = new PipelineRandomAccessIterator<number>(source, [opSkip(1), opTake(3)]);
      seekSpy.mockClear();

      expect(it.seek(3).next()).toEqual({ value: undefined, done: true });
      expect(seekSpy).toHaveBeenCalledWith(4);

      // Stepping backward from _end yields the last element of the window
      expect(it.prev()).toEqual({ value: 40, done: false });
      expect(it.lastIndex).toBe(3);
    });
  });
  describe('Reverse random-access source support (direction: -1)', () => {
    it('translates logical window skip offset into physical reverse index on construction and reset()', () => {
      const input = Array.of('a', 'b', 'c', 'd', 'e');
      // Reverse traversal order: 'e' (4), 'd' (3), 'c' (2), 'b' (1), 'a' (0)
      const source = fromRandomAccessArray(input, -1);
      const seekSpy = vi.spyOn(source, 'seek');

      // skip(1) skips 'e' (idx 4) -> jumps to physical index 4 - 1 = 3 ('d')
      const it = new PipelineRandomAccessIterator<string>(source, [opSkip(1), opTake(2)]);

      expect(it.direction).toBe(1);
      expect(seekSpy).toHaveBeenCalledTimes(1);
      expect(seekSpy).toHaveBeenCalledWith(3);

      expect(it.next()).toEqual({ value: 'd', done: false });
      expect(it.lastIndex).toBe(3);

      expect(it.next()).toEqual({ value: 'c', done: false });
      expect(it.lastIndex).toBe(2);

      expect(it.next()).toEqual({ value: undefined, done: true });

      it.reset();
      expect(seekSpy).toHaveBeenCalledTimes(2);
      expect(seekSpy).toHaveBeenLastCalledWith(3);
      expect(it.next()).toEqual({ value: 'd', done: false });
    });

    it('supports logical seek(), negative indices, map(), and prev() over reverse source', () => {
      const input = Array.of(10, 20, 30, 40, 50);
      // Reverse order: 50@4, 40@3, 30@2, 20@1, 10@0
      // Window skip(1) + take(3) covers logical [0..2] -> 40@3, 30@2, 20@1
      const source = fromRandomAccessArray(input, -1);
      const it = new PipelineRandomAccessIterator<string>(
        source,
        [
          opSkip(1),
          opTake(3),
          opMap((val, srcIdx) => `${String(val)}@${srcIdx}`)
        ]
      );

      expect(it.seek(2).next()).toEqual({ value: '20@1', done: false });
      expect(it.lastIndex).toBe(1);

      expect(it.seek(-1).next()).toEqual({ value: '20@1', done: false });
      expect(it.prev()).toEqual({ value: '20@1', done: false });
      expect(it.prev()).toEqual({ value: '30@2', done: false });
      expect(it.lastIndex).toBe(2);
    });

    it('seeks source to -Infinity when step exceeds reverse source bounds (physical < 0)', () => {
      const input = Array.of(10, 20, 30);
      // _sourceStartIndex = 2; window covers logical [0..3] (length 4 > 3 items)
      const source = fromRandomAccessArray(input, -1);
      const seekSpy = vi.spyOn(source, 'seek');

      const it = new PipelineRandomAccessIterator<number>(source, [opTake(4)]);
      seekSpy.mockClear();

      // Logical index 3 -> physical = 2 - 3 = -1 (< 0)
      expect(it.seek(3).next()).toEqual({ value: undefined, done: true });
      expect(seekSpy).toHaveBeenCalledWith(-Infinity);
    });
  });
});
