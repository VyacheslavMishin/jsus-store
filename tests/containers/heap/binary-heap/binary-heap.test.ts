import { describe, expect, expectTypeOf, it } from 'vitest';
import { StdError } from '../../../../src/errors';
import {IteratorKind, StdArray, toLazyPipeline} from '../../../../src';
import {
  BinaryHeap,
  type IHeap,
  type IReadonlyHeap
} from '../../../../src';

function assertMinHeapInvariant<T>(
  heap: BinaryHeap<T>,
  cmp: (a: T, b: T) => number = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
): void {
  for (let i = 1; i < heap.size; i++) {
    const parent = (i - 1) >> 1;
    expect(cmp(heap.unsafeAt(parent), heap.unsafeAt(i))).toBeLessThanOrEqual(0);
  }
}

describe('BinaryHeap', () => {
  describe('Construction, capacity validation, and static factories', () => {
    it('initializes lazily with zero capacity when no initialCapacity is given', () => {
      const heap = new BinaryHeap<number>();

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
      const heap = new BinaryHeap<string>(undefined, 12);

      expect(heap.size).toBe(0);
      expect(heap.capacity).toBe(12);
      expect(heap.isEmpty).toBe(true);
    });

    it('throws RangeError on invalid initialCapacity', () => {
      expect(() => new BinaryHeap<number>(undefined, -1)).toThrow(StdError);
      expect(() => new BinaryHeap<number>(undefined, 1.5)).toThrow(StdError);
      expect(() => new BinaryHeap<number>(undefined, Number.NaN)).toThrow(StdError);
      expect(() => new BinaryHeap<number>(undefined, Number.POSITIVE_INFINITY)).toThrow(StdError);
      expect(() => new BinaryHeap<number>(undefined, 0x40000000)).toThrow(StdError);
    });

    it('creates min and max heaps via static factories with default and custom comparators', () => {
      const minNum = BinaryHeap.min<number>();
      minNum.push(5).push(1).push(3);
      expect(minNum.drain()).toEqual([1, 3, 5]);

      const maxNum = BinaryHeap.max<number>();
      maxNum.push(5).push(1).push(3);
      expect(maxNum.drain()).toEqual([5, 3, 1]);

      interface Task {
        id: string;
        priority: number;
      }
      const ascByPriority = (a: Task, b: Task) => a.priority - b.priority;

      const minTasks = BinaryHeap.min<Task>(ascByPriority, 4);
      expect(minTasks.capacity).toBe(4);
      minTasks.push({ id: 'low', priority: 10 }).push({ id: 'high', priority: 1 });
      expect(minTasks.unsafePeek().id).toBe('high');

      const maxTasks = BinaryHeap.max<Task>(ascByPriority);
      maxTasks.push({ id: 'low', priority: 10 }).push({ id: 'high', priority: 1 });
      expect(maxTasks.unsafePeek().id).toBe('low');
    });

    it('materializes heaps via from() and fromMax() in O(N)', () => {
      const fromArray = BinaryHeap.from([4, 2, 7, 1, 5, 3, 6]);
      assertMinHeapInvariant(fromArray);
      expect(fromArray.drain()).toEqual([1, 2, 3, 4, 5, 6, 7]);

      const fromSet = BinaryHeap.from(new Set([9, 3, 6]));
      expect(fromSet.drain()).toEqual([3, 6, 9]);

      const fromMax = BinaryHeap.fromMax([4, 2, 7, 1, 5]);
      expect(fromMax.drain()).toEqual([7, 5, 4, 2, 1]);

      const fromMaxCustom = BinaryHeap.fromMax(
        [{ p: 2 }, { p: 9 }, { p: 4 }],
        (a, b) => a.p - b.p
      );
      expect(fromMaxCustom.drain().map((x) => x.p)).toEqual([9, 4, 2]);
    });

    it('clones fast-path when from() receives a BinaryHeap with identical comparator', () => {
      const cmp = (a: number, b: number) => a - b;
      const original = BinaryHeap.from([5, 2, 8, 1], cmp);
      const copied = BinaryHeap.from(original, cmp);

      expect(copied).not.toBe(original);
      expect(copied.toArray()).toEqual(original.toArray());
      copied.pop();
      expect(original.size).toBe(4);

      const reordered = BinaryHeap.from(original, (a, b) => b - a);
      expect(reordered.drain()).toEqual([8, 5, 2, 1]);
    });

    it('identifies instances accurately via BinaryHeap.isBinaryHeap()', () => {
      const heap = new BinaryHeap<number>();
      expect(BinaryHeap.isBinaryHeap(heap)).toBe(true);
      expect(BinaryHeap.isBinaryHeap(null)).toBe(false);
      expect(BinaryHeap.isBinaryHeap(undefined)).toBe(false);
      expect(BinaryHeap.isBinaryHeap([])).toBe(false);
      expect(BinaryHeap.isBinaryHeap({})).toBe(false);
      expect(BinaryHeap.isBinaryHeap({ _isBinaryHeap: false })).toBe(false);
    });
  });

  describe('Core operations and heap invariant (push, pop, peek, unsafe*)', () => {
    it('maintains min-heap invariant across pushes and pops with duplicates and negatives', () => {
      const heap = new BinaryHeap<number>();
      const values = [10, -3, 0, 10, 4, -10, 2, 0, 7, -3, 1];

      for (const v of values) {
        expect(heap.push(v)).toBe(heap);
        assertMinHeapInvariant(heap);
      }

      expect(heap.size).toBe(values.length);
      expect(heap.peek()).toBe(-10);
      expect(heap.unsafePeek()).toBe(-10);

      const popped: number[] = [];
      while (!heap.isEmpty) {
        popped.push(heap.pop() as number);
        assertMinHeapInvariant(heap);
      }

      expect(popped).toEqual([...values].sort((a, b) => a - b));
      expect(heap.pop()).toBeUndefined();
      expect(heap.peek()).toBeUndefined();
    });

    it('handles single-element push/pop and unsafePop transitions cleanly', () => {
      const heap = new BinaryHeap<number>();
      heap.push(42);
      expect(heap.size).toBe(1);
      expect(heap.unsafePeek()).toBe(42);
      expect(heap.unsafePop()).toBe(42);
      expect(heap.isEmpty).toBe(true);
      expect(heap.size).toBe(0);
    });

    it('preserves heap invariant under deterministic pseudo-random stress workload', () => {
      const heap = new BinaryHeap<number>();
      const reference: number[] = [];
      let seed = 0x12345678;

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
        assertMinHeapInvariant(heap);
        expect(heap.size).toBe(reference.length);
      }

      expect(heap.drain()).toEqual(reference.sort((a, b) => a - b));
    });

    it('exposes consistent internal-order elements via unsafeAt()', () => {
      const heap = BinaryHeap.from([9, 4, 7, 1, 3, 8, 2]);
      const raw = heap.toArray();

      for (let i = 0; i < heap.size; i++) {
        expect(heap.unsafeAt(i)).toBe(raw[i]);
      }
    });
  });

  describe('Atomic replace(), unsafeReplace(), and pushPop()', () => {
    it('replace() inserts when empty and replaces root in a single sift when non-empty', () => {
      const heap = new BinaryHeap<number>();

      expect(heap.replace(10)).toBeUndefined();
      expect(heap.size).toBe(1);
      expect(heap.peek()).toBe(10);

      heap.push(20).push(30).push(40);
      expect(heap.replace(5)).toBe(10);
      assertMinHeapInvariant(heap);
      expect(heap.peek()).toBe(5);

      expect(heap.unsafeReplace(25)).toBe(5);
      assertMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([20, 25, 30, 40]);
    });

    it('pushPop() skips mutation when empty or when new value precedes root', () => {
      const empty = new BinaryHeap<number>();
      expect(empty.pushPop(99)).toBe(99);
      expect(empty.isEmpty).toBe(true);

      const heap = BinaryHeap.from([10, 20, 30]);
      const snapshotBefore = heap.toArray();

      expect(heap.pushPop(5)).toBe(5);
      expect(heap.toArray()).toEqual(snapshotBefore);

      expect(heap.pushPop(10)).toBe(10);
      expect(heap.toArray()).toEqual(snapshotBefore);

      expect(heap.pushPop(25)).toBe(10);
      assertMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([20, 25, 30]);
    });
  });

  describe('Transactional extend() and adaptive heapify', () => {
    it('handles empty arrays and iterables as no-ops', () => {
      const heap = BinaryHeap.from([3, 1, 2]);
      expect(heap.extend([])).toBe(heap);
      expect(heap.extend(new Set())).toBe(heap);
      expect(heap.size).toBe(3);
    });

    it('supports array fast-path and general iterables with adaptive siftUp vs heapify', () => {
      const heap = BinaryHeap.from(
        Array.from({ length: 100 }, (_, i) => 100 - i)
      );

      // Small batch -> incremental siftUp path
      heap.extend([0, -5]);
      assertMinHeapInvariant(heap);
      expect(heap.peek()).toBe(-5);

      // Large batch -> O(N) heapify path
      function* range(start: number, end: number): Generator<number> {
        for (let i = start; i < end; i++) {
          yield i;
        }
      }
      heap.extend(range(-50, 50));
      assertMinHeapInvariant(heap);
      expect(heap.size).toBe(202);
      expect(heap.peek()).toBe(-50);
    });

    it('supports sequential extend().extend() chains and safe self-extend', () => {
      const heap = new BinaryHeap<number>();
      heap.extend([5, 3]).extend(new Set([1, 4])).extend([2]);
      assertMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([1, 2, 3, 4, 5]);

      heap.extend([3, 1, 2]);
      heap.extend(heap);
      assertMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([1, 1, 2, 2, 3, 3]);
    });

    it('rolls back staged items completely when iterable throws mid-stream (even across growth)', () => {
      const heap = BinaryHeap.from([10, 5, 20]);
      const originalRaw = heap.toArray();

      function* failingStream(): Generator<number> {
        for (let i = 0; i < 40; i++) {
          yield -i;
        }
        throw new Error('Upstream stream aborted');
      }

      expect(() => heap.extend(failingStream())).toThrow('Upstream stream aborted');

      expect(heap.size).toBe(3);
      expect(heap.toArray()).toEqual(originalRaw);
      assertMinHeapInvariant(heap);
      expect(heap.drain()).toEqual([5, 10, 20]);
    });
  });

  describe('Snapshots, memory management, clone(), and copyFrom()', () => {
    it('toSortedArray() produces sorted output without mutating the heap', () => {
      const heap = BinaryHeap.from([8, 2, 5, 1, 9, 3]);
      const sorted = heap.toSortedArray();

      expect(sorted).toEqual([1, 2, 3, 5, 8, 9]);
      expect(heap.size).toBe(6);
      assertMinHeapInvariant(heap);
    });

    it('clear() resets size while retaining capacity and keeping heap reusable', () => {
      const heap = BinaryHeap.from([1, 2, 3, 4, 5]);
      const capBefore = heap.capacity;
      expect(capBefore).toBeGreaterThanOrEqual(5);

      expect(heap.clear()).toBe(heap);
      expect(heap.size).toBe(0);
      expect(heap.isEmpty).toBe(true);
      expect(heap.capacity).toBe(capBefore);
      expect(heap.peek()).toBeUndefined();

      heap.push(9).push(2);
      expect(heap.drain()).toEqual([2, 9]);
    });

    it('manages buffer memory via ensureCapacity() and shrinkToFit()', () => {
      const heap = new BinaryHeap<number>();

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
      const empty = new BinaryHeap<number>(undefined, 10);
      const emptyClone = empty.clone();
      expect(emptyClone).not.toBe(empty);
      expect(emptyClone.capacity).toBe(10);
      expect(emptyClone.isEmpty).toBe(true);

      const maxHeap = BinaryHeap.fromMax([10, 4, 7, 1]);
      const cloned = maxHeap.clone();

      expect(cloned).not.toBe(maxHeap);
      expect(cloned.toArray()).toEqual(maxHeap.toArray());
      expect(cloned.capacity).toBe(maxHeap.capacity);

      cloned.push(99);
      expect(maxHeap.size).toBe(4);
      expect(maxHeap.peek()).toBe(10);

      maxHeap.pop();
      expect(cloned.drain()).toEqual([99, 10, 7, 4, 1]);
    });

    it('copyFrom() overwrites elements, size, and comparator structurally without heapify', () => {
      const srcMax = BinaryHeap.fromMax([1, 5, 3, 9, 2]);
      const dst = new BinaryHeap<number>();

      expect(dst.copyFrom(srcMax)).toBe(dst);
      expect(dst).not.toBe(srcMax);
      expect(dst.toArray()).toEqual(srcMax.toArray());
      expect(dst.peek()).toBe(9);

      // Reusing preallocated larger buffer when copying a smaller heap
      const large = new BinaryHeap<number>(undefined, 32);
      large.extend([100, 200, 300, 400]);
      const small = BinaryHeap.from([2, 1]);

      large.copyFrom(small);
      expect(large.capacity).toBe(32);
      expect(large.size).toBe(2);
      expect(large.drain()).toEqual([1, 2]);

      // Copying an empty heap clears target while adopting source comparator
      const emptyMax = BinaryHeap.max<number>();
      large.push(10).push(20);
      large.copyFrom(emptyMax);
      expect(large.isEmpty).toBe(true);
      large.push(1).push(5);
      expect(large.peek()).toBe(5);

      // Self-copy is a safe no-op
      expect(large.copyFrom(large)).toBe(large);
      expect(large.drain()).toEqual([5, 1]);
    });

    it('copyFrom() throws TypeError at runtime if given a non-BinaryHeap via upcast', () => {
      const heap = new BinaryHeap<number>();
      const fakeHeap = {} as BinaryHeap<number>;
      expect(() => heap.copyFrom(fakeHeap)).toThrow(StdError);
    });
  });

  describe('Iterable protocol and Lazy Pipeline integration', () => {
    it('supports for...of, spread, and non-destructive pipeline queries', () => {
      const heap = BinaryHeap.from([5, 1, 4, 2, 3]);

      expect([...heap]).toEqual(heap.toArray());
      expect(heap.size).toBe(5);

      const pipeline = toLazyPipeline(heap);
      expect(pipeline.iterator().kind).toBe(IteratorKind.Forward);

      const evenSum = pipeline
        .filter((v) => v % 2 === 0)
        .reduce((acc, v) => acc + v, 0);
      expect(evenSum).toBe(6);
      expect(heap.size).toBe(5);
    });

    it('supports partial Top-K extraction via drainIterator() and lazy pipeline', () => {
      const heap = BinaryHeap.from([50, 10, 40, 20, 30, 5, 60]);

      const top3 = toLazyPipeline(heap.drainIterator())
        .take(3)
        .collect(StdArray)
        .toArray();

      expect(top3).toEqual([5, 10, 20]);
      // Remaining 4 elements stay intact in the heap
      expect(heap.size).toBe(4);
      expect(heap.drain()).toEqual([30, 40, 50, 60]);
    });
  });

  describe('Type contracts', () => {
    it('satisfies IHeap and IReadonlyHeap contracts with fluent return types', () => {
      const heap = new BinaryHeap<number>();

      expectTypeOf(heap).toExtend<IHeap<number>>();
      expectTypeOf(heap).toExtend<IReadonlyHeap<number>>();
      expectTypeOf(heap.push(1)).toEqualTypeOf<BinaryHeap<number>>();
      expectTypeOf(heap.clear()).toEqualTypeOf<BinaryHeap<number>>();
      expectTypeOf(heap.clone()).toEqualTypeOf<BinaryHeap<number>>();
      expectTypeOf(heap.peek()).toEqualTypeOf<number | undefined>();
      expectTypeOf(heap.unsafePeek()).toEqualTypeOf<number>();
    });

    it('rejects invalid operations at compile time', () => {
      const checkCompileTimeErrors = (): void => {
        const heap = new BinaryHeap<number>();
        const ro: IReadonlyHeap<number> = heap;

        // @ts-expect-error Readonly view must not expose push
        ro.push(1);

        // @ts-expect-error Readonly view must not expose pop
        ro.pop();

        // @ts-expect-error Readonly view must not expose clear
        ro.clear();

        // @ts-expect-error Element type must match heap type
        heap.push('wrong');

        // @ts-expect-error copyFrom only accepts BinaryHeap<T>
        heap.copyFrom([1, 2, 3]);

        const asIHeap: IHeap<number> = heap;
        // @ts-expect-error BinaryHeap.copyFrom rejects arbitrary IHeap<T> to prevent heterogeneous copy
        heap.copyFrom(asIHeap);

        // @ts-expect-error BinaryHeap intentionally omits has()
        void heap.has;

        // @ts-expect-error BinaryHeap intentionally omits public comparator getter
        void heap.comparator;
      };

      expect(typeof checkCompileTimeErrors).toBe('function');
    });
  });
});