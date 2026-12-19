import { describe, expect, expectTypeOf, it } from 'vitest';
import { StdError } from '../../../../src/errors';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline,
  BinaryHeap,
  QuadHeap,
  type IHeap,
  type IReadonlyHeap
} from '../../../../src';

function assertQuadMinHeapInvariant<T>(
  heap: QuadHeap<T>,
  cmp: (a: T, b: T) => number = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
): void {
  for (let i = 1; i < heap.size; i++) {
    const parent = (i - 1) >> 2;
    expect(cmp(heap.unsafeAt(parent), heap.unsafeAt(i))).toBeLessThanOrEqual(0);
  }
}

describe('QuadHeap', () => {
  describe('Construction, capacity validation, and static factories', () => {
    it('initializes lazily with zero capacity when no initialCapacity is given', () => {
      const heap = new QuadHeap<number>();

      expect(heap.size).toBe(0);
      expect(heap.capacity).toBe(0);
      expect(heap.isEmpty).toBe(true);
      expect(heap.peek()).toBeUndefined();
      expect(heap.pop()).toBeUndefined();
      expect(heap.toArray()).toEqual([]);
      expect(heap.toSortedArray()).toEqual([]);
      expect(heap.drain()).toEqual([]);
    });

    it('preallocates requested initialCapacity without adding elements', () => {
      const heap = new QuadHeap<string>(undefined, 12);

      expect(heap.size).toBe(0);
      expect(heap.capacity).toBe(12);
      expect(heap.isEmpty).toBe(true);
    });

    it('throws RangeError on invalid initialCapacity', () => {
      expect(() => new QuadHeap<number>(undefined, -1)).toThrow(StdError);
      expect(() => new QuadHeap<number>(undefined, 1.5)).toThrow(StdError);
      expect(() => new QuadHeap<number>(undefined, Number.NaN)).toThrow(StdError);
      expect(() => new QuadHeap<number>(undefined, Number.POSITIVE_INFINITY)).toThrow(StdError);
      expect(() => new QuadHeap<number>(undefined, 0x40000000)).toThrow(StdError);
    });

    it('creates min and max heaps via static factories with default and custom comparators', () => {
      const minNum = QuadHeap.min<number>();
      minNum.push(5).push(1).push(3).push(4).push(2);
      assertQuadMinHeapInvariant(minNum);
      expect(minNum.drain()).toEqual([1, 2, 3, 4, 5]);

      const maxNum = QuadHeap.max<number>();
      maxNum.push(5).push(1).push(3).push(4).push(2);
      expect(maxNum.drain()).toEqual([5, 4, 3, 2, 1]);

      interface Task {
        id: string;
        priority: number;
      }
      const ascByPriority = (a: Task, b: Task) => a.priority - b.priority;

      const minTasks = QuadHeap.min<Task>(ascByPriority, 4);
      expect(minTasks.capacity).toBe(4);
      minTasks.push({ id: 'low', priority: 10 }).push({ id: 'high', priority: 1 });
      expect(minTasks.unsafePeek().id).toBe('high');

      const maxTasks = QuadHeap.max<Task>(ascByPriority);
      maxTasks.push({ id: 'low', priority: 10 }).push({ id: 'high', priority: 1 });
      expect(maxTasks.unsafePeek().id).toBe('low');
    });

    it('materializes heaps via from() and fromMax() in O(N)', () => {
      const fromArray = QuadHeap.from([9, 4, 7, 1, 5, 3, 6, 8, 2, 0]);
      assertQuadMinHeapInvariant(fromArray);
      expect(fromArray.drain()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

      const fromSet = QuadHeap.from(new Set([9, 3, 6, 1, 4]));
      assertQuadMinHeapInvariant(fromSet);
      expect(fromSet.drain()).toEqual([1, 3, 4, 6, 9]);

      const fromMax = QuadHeap.fromMax([4, 2, 7, 1, 5, 6]);
      expect(fromMax.drain()).toEqual([7, 6, 5, 4, 2, 1]);

      const fromMaxCustom = QuadHeap.fromMax(
        [{ p: 2 }, { p: 9 }, { p: 4 }, { p: 7 }, { p: 1 }],
        (a, b) => a.p - b.p
      );
      expect(fromMaxCustom.drain().map((x) => x.p)).toEqual([9, 7, 4, 2, 1]);
    });

    it('clones fast-path when from() receives a QuadHeap with identical comparator', () => {
      const cmp = (a: number, b: number) => a - b;
      const original = QuadHeap.from([5, 2, 8, 1, 6, 3], cmp);
      const copied = QuadHeap.from(original, cmp);

      expect(copied).not.toBe(original);
      expect(copied.toArray()).toEqual(original.toArray());
      copied.pop();
      expect(original.size).toBe(6);

      const reordered = QuadHeap.from(original, (a, b) => b - a);
      expect(reordered.drain()).toEqual([8, 6, 5, 3, 2, 1]);
    });

    it('rebuilds valid 4-ary invariant when converting from BinaryHeap via from() or extend()', () => {
      // [1, 20, 2, 25, 30, 3, 4] is a valid 2-ary heap, but NOT a valid 4-ary heap
      // because index 5 (value 3) would have 4-ary parent index 1 (value 20 > 3).
      const bin = BinaryHeap.from([1, 20, 2, 25, 30, 3, 4]);
      const quadFrom = QuadHeap.from(bin);
      assertQuadMinHeapInvariant(quadFrom);
      expect(quadFrom.drain()).toEqual([1, 2, 3, 4, 20, 25, 30]);

      const quadExt = new QuadHeap<number>();
      quadExt.extend(bin);
      assertQuadMinHeapInvariant(quadExt);
      expect(quadExt.drain()).toEqual([1, 2, 3, 4, 20, 25, 30]);
    });

    it('identifies instances accurately via QuadHeap.isQuadHeap()', () => {
      const quad = new QuadHeap<number>();
      const bin = new BinaryHeap<number>();

      expect(QuadHeap.isQuadHeap(quad)).toBe(true);
      expect(QuadHeap.isQuadHeap(bin)).toBe(false);
      expect(QuadHeap.isQuadHeap(null)).toBe(false);
      expect(QuadHeap.isQuadHeap(undefined)).toBe(false);
      expect(QuadHeap.isQuadHeap([])).toBe(false);
      expect(QuadHeap.isQuadHeap({})).toBe(false);
      expect(QuadHeap.isQuadHeap({ _isQuadHeap: false })).toBe(false);
    });
  });

  describe('Core operations, 4-ary tail boundaries, and heap invariant', () => {
    it('maintains 4-ary invariant across all incomplete tail sizes (1..10, 21, 22)', () => {
      const sizes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 21, 22];

      for (const n of sizes) {
        const input = Array.from({ length: n }, (_, i) => n - i);
        const heap = QuadHeap.from(input);
        assertQuadMinHeapInvariant(heap);
        expect(heap.size).toBe(n);

        // Exercise replace and pop across exact tail-node boundary
        heap.replace(n + 10);
        assertQuadMinHeapInvariant(heap);

        const drained = heap.drain();
        expect(drained).toEqual(
          [...input.slice(0, n - 1), n + 10].sort((a, b) => a - b)
        );
      }
    });

    it('traverses both full-quad hot loop and incomplete tail block cleanly', () => {
      // Size 6: root 0 has 4 children [1..4], node 1 has 1 child [5]
      const heap = QuadHeap.from([1, 2, 10, 20, 30, 5]);
      assertQuadMinHeapInvariant(heap);

      // Force root sift down through node 1 into incomplete tail child [5]
      expect(heap.replace(50)).toBe(1);
      assertQuadMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([2, 5, 10, 20, 30, 50]);
    });

    it('maintains min-heap invariant across pushes and pops with duplicates and negatives', () => {
      const heap = new QuadHeap<number>();
      const values = [10, -3, 0, 10, 4, -10, 2, 0, 7, -3, 1, 8, -1, 15];

      for (const v of values) {
        expect(heap.push(v)).toBe(heap);
        assertQuadMinHeapInvariant(heap);
      }

      expect(heap.size).toBe(values.length);
      expect(heap.peek()).toBe(-10);
      expect(heap.unsafePeek()).toBe(-10);

      const popped: number[] = [];
      while (!heap.isEmpty) {
        popped.push(heap.pop() as number);
        assertQuadMinHeapInvariant(heap);
      }

      expect(popped).toEqual([...values].sort((a, b) => a - b));
      expect(heap.pop()).toBeUndefined();
      expect(heap.peek()).toBeUndefined();
    });

    it('handles single-element push/pop and unsafePop transitions cleanly', () => {
      const heap = new QuadHeap<number>();
      heap.push(42);
      expect(heap.size).toBe(1);
      expect(heap.unsafePeek()).toBe(42);
      expect(heap.unsafePop()).toBe(42);
      expect(heap.isEmpty).toBe(true);
      expect(heap.size).toBe(0);
    });

    it('preserves 4-ary heap invariant under deterministic pseudo-random stress workload', () => {
      const heap = new QuadHeap<number>();
      const reference: number[] = [];
      let seed = 0x9e3779b9;

      const nextRand = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return (seed % 500) - 250;
      };

      for (let step = 0; step < 300; step++) {
        if (heap.isEmpty || (seed & 3) !== 0) {
          const val = nextRand();
          heap.push(val);
          reference.push(val);
        } else {
          const minRef = Math.min(...reference);
          reference.splice(reference.indexOf(minRef), 1);
          expect(heap.unsafePop()).toBe(minRef);
        }
        assertQuadMinHeapInvariant(heap);
        expect(heap.size).toBe(reference.length);
      }

      expect(heap.drain()).toEqual(reference.sort((a, b) => a - b));
    });

    it('exposes consistent internal-order elements via unsafeAt()', () => {
      const heap = QuadHeap.from([9, 4, 7, 1, 3, 8, 2, 6, 5]);
      const raw = heap.toArray();

      for (let i = 0; i < heap.size; i++) {
        expect(heap.unsafeAt(i)).toBe(raw[i]);
      }
    });
  });

  describe('Atomic replace(), unsafeReplace(), and pushPop()', () => {
    it('replace() inserts when empty and replaces root in a single sift when non-empty', () => {
      const heap = new QuadHeap<number>();

      expect(heap.replace(10)).toBeUndefined();
      expect(heap.size).toBe(1);
      expect(heap.peek()).toBe(10);

      heap.push(20).push(30).push(40).push(50).push(60);
      expect(heap.replace(5)).toBe(10);
      assertQuadMinHeapInvariant(heap);
      expect(heap.peek()).toBe(5);

      expect(heap.unsafeReplace(35)).toBe(5);
      assertQuadMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([20, 30, 35, 40, 50, 60]);
    });

    it('pushPop() skips mutation when empty or when new value precedes root', () => {
      const empty = new QuadHeap<number>();
      expect(empty.pushPop(99)).toBe(99);
      expect(empty.isEmpty).toBe(true);

      const heap = QuadHeap.from([10, 20, 30, 40, 50]);
      const snapshotBefore = heap.toArray();

      expect(heap.pushPop(5)).toBe(5);
      expect(heap.toArray()).toEqual(snapshotBefore);

      expect(heap.pushPop(10)).toBe(10);
      expect(heap.toArray()).toEqual(snapshotBefore);

      expect(heap.pushPop(35)).toBe(10);
      assertQuadMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([20, 30, 35, 40, 50]);
    });
  });

  describe('Transactional extend() and adaptive heapify', () => {
    it('handles empty arrays and iterables as no-ops', () => {
      const heap = QuadHeap.from([3, 1, 2]);
      expect(heap.extend([])).toBe(heap);
      expect(heap.extend(new Set())).toBe(heap);
      expect(heap.size).toBe(3);
    });

    it('handles edge depth threshold when newSize is 2 or 3 cleanly', () => {
      const heap = QuadHeap.from([10]);
      heap.extend([5, 1]);
      assertQuadMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([1, 5, 10]);
    });

    it('supports array fast-path and general iterables with adaptive siftUp vs heapify', () => {
      const heap = QuadHeap.from(
        Array.from({ length: 120 }, (_, i) => 120 - i)
      );

      // Small batch -> incremental siftUp path
      heap.extend([0, -5]);
      assertQuadMinHeapInvariant(heap);
      expect(heap.peek()).toBe(-5);

      // Large batch -> O(N) 4-ary heapify path
      function* range(start: number, end: number): Generator<number> {
        for (let i = start; i < end; i++) {
          yield i;
        }
      }
      heap.extend(range(-50, 50));
      assertQuadMinHeapInvariant(heap);
      expect(heap.size).toBe(222);
      expect(heap.peek()).toBe(-50);
    });

    it('supports sequential extend().extend() chains and safe self-extend', () => {
      const heap = new QuadHeap<number>();
      heap.extend([5, 3]).extend(new Set([1, 4])).extend([2, 6]);
      assertQuadMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([1, 2, 3, 4, 5, 6]);

      heap.extend([3, 1, 2, 4, 5]);
      heap.extend(heap);
      assertQuadMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    });

    it('rolls back staged items completely when iterable throws mid-stream (even across growth)', () => {
      const heap = QuadHeap.from([10, 5, 20, 15, 25]);
      const originalRaw = heap.toArray();

      function* failingStream(): Generator<number> {
        for (let i = 0; i < 40; i++) {
          yield -i;
        }
        throw new Error('Upstream stream aborted');
      }

      expect(() => heap.extend(failingStream())).toThrow('Upstream stream aborted');

      expect(heap.size).toBe(5);
      expect(heap.toArray()).toEqual(originalRaw);
      assertQuadMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([5, 10, 15, 20, 25]);
    });
  });

  describe('Snapshots, memory management, clone(), and copyFrom()', () => {
    it('toSortedArray() sorts non-destructively via drain() and respects custom comparators with undefined', () => {
      const heap = QuadHeap.from([8, 2, 5, 1, 9, 3, 4]);
      expect(heap.toSortedArray()).toEqual([1, 2, 3, 4, 5, 8, 9]);
      expect(heap.size).toBe(7);
      assertQuadMinHeapInvariant(heap);

      expect(QuadHeap.from([42]).toSortedArray()).toEqual([42]);

      // Native Array.prototype.sort(cmp) skips undefined; drain-based toSortedArray() must honor cmp
      const undefFirstCmp = (a: number | undefined, b: number | undefined): number => {
        if (a === b) return 0;
        if (a === undefined) return -1;
        if (b === undefined) return 1;
        return a - b;
      };
      const withUndef = QuadHeap.from<number | undefined>([3, undefined, 1, undefined, 2], undefFirstCmp);
      expect(withUndef.toSortedArray()).toEqual([undefined, undefined, 1, 2, 3]);
      expect(withUndef.drain()).toEqual([undefined, undefined, 1, 2, 3]);
    });

    it('clear() resets size while retaining capacity and keeping heap reusable', () => {
      const heap = QuadHeap.from([1, 2, 3, 4, 5, 6]);
      const capBefore = heap.capacity;
      expect(capBefore).toBeGreaterThanOrEqual(6);

      expect(heap.clear()).toBe(heap);
      expect(heap.size).toBe(0);
      expect(heap.isEmpty).toBe(true);
      expect(heap.capacity).toBe(capBefore);
      expect(heap.peek()).toBeUndefined();

      heap.push(9).push(2).push(5);
      expect(heap.drain()).toEqual([2, 5, 9]);
    });

    it('manages buffer memory via ensureCapacity() and shrinkToFit()', () => {
      const heap = new QuadHeap<number>();

      expect(heap.ensureCapacity(64)).toBe(heap);
      expect(heap.capacity).toBe(64);
      expect(heap.ensureCapacity(16)).toBe(heap);
      expect(heap.capacity).toBe(64);

      heap.push(3).push(1).push(2);
      expect(heap.shrinkToFit()).toBe(heap);
      expect(heap.capacity).toBe(3);
      expect(heap.drain()).toEqual([1, 2, 3]);

      heap.shrinkToFit();
      expect(heap.capacity).toBe(0);

      expect(() => heap.ensureCapacity(-1)).toThrow(StdError);
      expect(() => heap.ensureCapacity(1.2)).toThrow(StdError);
      expect(() => heap.ensureCapacity(Number.NaN)).toThrow(StdError);
      expect(() => heap.ensureCapacity(0x40000000)).toThrow(StdError);
    });

    it('clone() creates an independent structural copy preserving capacity and comparator', () => {
      const empty = new QuadHeap<number>(undefined, 10);
      const emptyClone = empty.clone();
      expect(emptyClone).not.toBe(empty);
      expect(emptyClone.capacity).toBe(10);
      expect(emptyClone.isEmpty).toBe(true);

      const maxHeap = QuadHeap.fromMax([10, 4, 7, 1, 8]);
      const cloned = maxHeap.clone();

      expect(cloned).not.toBe(maxHeap);
      expect(cloned.toArray()).toEqual(maxHeap.toArray());
      expect(cloned.capacity).toBe(maxHeap.capacity);

      cloned.push(99);
      expect(maxHeap.size).toBe(5);
      expect(maxHeap.peek()).toBe(10);

      maxHeap.pop();
      expect(cloned.drain()).toEqual([99, 10, 8, 7, 4, 1]);
    });

    it('copyFrom() overwrites elements, size, and comparator structurally without heapify', () => {
      const srcMax = QuadHeap.fromMax([1, 5, 3, 9, 2, 7]);
      const dst = new QuadHeap<number>();

      expect(dst.copyFrom(srcMax)).toBe(dst);
      expect(dst).not.toBe(srcMax);
      expect(dst.toArray()).toEqual(srcMax.toArray());
      expect(dst.peek()).toBe(9);

      // Reusing preallocated larger buffer when copying a smaller heap
      const large = new QuadHeap<number>(undefined, 32);
      large.extend([100, 200, 300, 400, 500]);
      const small = QuadHeap.from([2, 1]);

      large.copyFrom(small);
      expect(large.capacity).toBe(32);
      expect(large.size).toBe(2);
      expect(large.drain()).toEqual([1, 2]);

      // Copying an empty heap clears target while adopting source comparator
      const emptyMax = QuadHeap.max<number>();
      large.push(10).push(20);
      large.copyFrom(emptyMax);
      expect(large.isEmpty).toBe(true);
      large.push(1).push(5);
      expect(large.peek()).toBe(5);

      // Self-copy is a safe no-op
      expect(large.copyFrom(large)).toBe(large);
      expect(large.drain()).toEqual([5, 1]);
    });

    it('copyFrom() throws TypeError at runtime if given a BinaryHeap or non-QuadHeap via upcast', () => {
      const quad = new QuadHeap<number>();
      const bin = BinaryHeap.from([1, 2, 3]);
      expect(() => quad.copyFrom(bin as unknown as QuadHeap<number>)).toThrow(StdError);
      expect(() => quad.copyFrom({} as QuadHeap<number>)).toThrow(StdError);
    });
  });

  describe('Iterable protocol and Lazy Pipeline integration', () => {
    it('supports for...of, spread, and non-destructive pipeline queries', () => {
      const heap = QuadHeap.from([5, 1, 4, 2, 3, 6]);

      expect([...heap]).toEqual(heap.toArray());
      expect(heap.size).toBe(6);

      const pipeline = toLazyPipeline(heap);
      expect(pipeline.iterator().kind).toBe(IteratorKind.Forward);

      const evenSum = pipeline
        .filter((v) => v % 2 === 0)
        .reduce((acc, v) => acc + v, 0);
      expect(evenSum).toBe(12);
      expect(heap.size).toBe(6);
    });

    it('supports partial Top-K extraction via drainIterator() and lazy pipeline', () => {
      const heap = QuadHeap.from([50, 10, 40, 20, 30, 5, 60]);

      const top3 = toLazyPipeline(heap.drainIterator())
        .take(3)
        .collect(StdArray<number>)
        .toArray();

      expect(top3).toEqual([5, 10, 20]);
      expect(heap.size).toBe(4);
      expect(heap.drain()).toEqual([30, 40, 50, 60]);
    });
  });

  describe('Type contracts', () => {
    it('satisfies IHeap and IReadonlyHeap contracts with fluent return types', () => {
      const heap = new QuadHeap<number>();

      expectTypeOf(heap).toExtend<IHeap<number>>();
      expectTypeOf(heap).toExtend<IReadonlyHeap<number>>();
      expectTypeOf(heap.push(1)).toEqualTypeOf<QuadHeap<number>>();
      expectTypeOf(heap.clear()).toEqualTypeOf<QuadHeap<number>>();
      expectTypeOf(heap.clone()).toEqualTypeOf<QuadHeap<number>>();
      expectTypeOf(heap.peek()).toEqualTypeOf<number | undefined>();
      expectTypeOf(heap.unsafePeek()).toEqualTypeOf<number>();
    });

    it('rejects invalid operations and heterogeneous copyFrom() at compile time', () => {
      const checkCompileTimeErrors = (): void => {
        const quad = new QuadHeap<number>();
        const bin = new BinaryHeap<number>();
        const ro: IReadonlyHeap<number> = quad;

        // @ts-expect-error Readonly view must not expose push
        ro.push(1);

        // @ts-expect-error Readonly view must not expose pop
        ro.pop();

        // @ts-expect-error Readonly view must not expose clear
        ro.clear();

        // @ts-expect-error Element type must match heap type
        quad.push('wrong');

        // @ts-expect-error QuadHeap.copyFrom rejects BinaryHeap<T>
        quad.copyFrom(bin);

        // @ts-expect-error BinaryHeap.copyFrom rejects QuadHeap<T>
        bin.copyFrom(quad);

        // @ts-expect-error copyFrom only accepts QuadHeap<T>
        quad.copyFrom([1, 2, 3]);

        const asIHeap: IHeap<number> = quad;
        // @ts-expect-error QuadHeap.copyFrom rejects arbitrary IHeap<T> to prevent heterogeneous copy
        quad.copyFrom(asIHeap);

        // @ts-expect-error QuadHeap intentionally omits has()
        void quad.has;

        // @ts-expect-error QuadHeap intentionally omits public comparator getter
        void quad.comparator;
      };

      expect(typeof checkCompileTimeErrors).toBe('function');
    });
  });
});