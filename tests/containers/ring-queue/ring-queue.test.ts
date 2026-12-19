import { describe, expect, it } from 'vitest';
import { StdError } from '../../../src';
import { IteratorKind, StdRingDeque, type IStdRingQueue } from '../../../src';

describe('StdRingDeque', () => {
  describe('Construction and state getters', () => {
    it('initializes with default capacity and empty state', () => {
      const deque = new StdRingDeque<number>();

      expect(deque.length).toBe(0);
      expect(deque.capacity).toBe(8);
      expect(deque.maxCapacity).toBe(1 << 30);
      expect(deque.isEmpty).toBe(true);
      expect(deque.isFull).toBe(false);
      expect(deque.front).toBeUndefined();
      expect(deque.back).toBeUndefined();
    });

    it('rounds initialCapacity up to the nearest power of two', () => {
      expect(new StdRingDeque({ initialCapacity: 1 }).capacity).toBe(1);
      expect(new StdRingDeque({ initialCapacity: 5 }).capacity).toBe(8);
      expect(new StdRingDeque({ initialCapacity: 17 }).capacity).toBe(32);
    });

    it('respects maxCapacity option and adjusts initialCapacity when needed', () => {
      const deque = new StdRingDeque<number>({ maxCapacity: 3 });

      expect(deque.maxCapacity).toBe(3);
      expect(deque.capacity).toBe(4);
      expect(deque.isFull).toBe(false);
    });

    it('throws RangeError on invalid initialCapacity or maxCapacity', () => {
      expect(() => new StdRingDeque({ initialCapacity: 0 })).toThrow(StdError);
      expect(() => new StdRingDeque({ initialCapacity: -4 })).toThrow(StdError);
      expect(() => new StdRingDeque({ initialCapacity: Number.NaN })).toThrow(StdError);
      expect(() => new StdRingDeque({ initialCapacity: Number.POSITIVE_INFINITY })).toThrow(StdError);

      expect(() => new StdRingDeque({ maxCapacity: 0 })).toThrow(StdError);
      expect(() => new StdRingDeque({ maxCapacity: -1 })).toThrow(StdError);
      expect(() => new StdRingDeque({ maxCapacity: Number.NaN })).toThrow(StdError);
      expect(() => new StdRingDeque({ maxCapacity: (1 << 30) + 1 })).toThrow(StdError);
    });
  });

  describe('FIFO & Deque operations (pushBack, pushFront, popFront, popBack, unsafeSet, at, unsafeAt)', () => {
    it('supports pushBack and popFront in FIFO order', () => {
      const queue: IStdRingQueue<string> = new StdRingDeque<string>();

      expect(queue.pushBack()).toBe(queue);
      expect(queue.pushBack('a', 'b', 'c')).toBe(queue);

      expect(queue.length).toBe(3);
      expect(queue.front).toBe('a');
      expect(queue.back).toBe('c');

      expect(queue.popFront()).toBe('a');
      expect(queue.popFront()).toBe('b');
      expect(queue.popFront()).toBe('c');
      expect(queue.popFront()).toBeUndefined();
      expect(queue.isEmpty).toBe(true);
    });

    it('supports pushFront and popBack preserving argument order', () => {
      const deque = new StdRingDeque<number>();

      expect(deque.pushFront()).toBe(deque);
      deque.pushFront(1, 2, 3); // 1 becomes new front

      expect(deque.toArray()).toEqual([1, 2, 3]);
      expect(deque.front).toBe(1);
      expect(deque.back).toBe(3);

      expect(deque.popBack()).toBe(3);
      expect(deque.popBack()).toBe(2);
      expect(deque.popBack()).toBe(1);
      expect(deque.popBack()).toBeUndefined();
    });

    it('overwrites elements in-place via unsafeSet() across linear and wrapped states', () => {
      const deque = new StdRingDeque<string>({ initialCapacity: 4 });
      deque.pushBack('a', 'b', 'c');

      deque.unsafeSet(1, 'B');
      expect(deque.length).toBe(3);
      expect(deque.toArray()).toEqual(['a', 'B', 'c']);
      expect(deque.unsafeAt(1)).toBe('B');

      deque.popFront();
      deque.popFront();
      deque.pushBack('d', 'e', 'f'); // Wrapped logical: ['c', 'd', 'e', 'f'], _head = 2

      deque.unsafeSet(0, 'C');
      deque.unsafeSet(2, 'E');
      deque.unsafeSet(3, 'F');

      const expected = ['C', 'd', 'E', 'F'];
      expect(deque.length).toBe(4);
      expect(deque.front).toBe('C');
      expect(deque.back).toBe('F');
      expect(deque.toArray()).toEqual(expected);

      for (let i = 0; i < expected.length; i++) {
        expect(deque.unsafeAt(i)).toBe(expected[i]);
        expect(deque.at(i)).toBe(expected[i]);
      }
    });

    it('keeps unsafeSet() consistent via IStdRingQueue and after dynamic resize', () => {
      const queue: IStdRingQueue<number> = new StdRingDeque<number>({ initialCapacity: 4 });
      queue.pushBack(10, 20, 30, 40);
      queue.popFront(); // [20, 30, 40], _head = 1
      queue.pushBack(50, 60); // Triggers resize to 8: [20, 30, 40, 50, 60]

      expect(queue.capacity).toBe(8);

      queue.unsafeSet(0, 200);
      queue.unsafeSet(2, 400);
      queue.unsafeSet(4, 600);

      expect(queue.length).toBe(5);
      expect(queue.front).toBe(200);
      expect(queue.back).toBe(600);
      expect(queue.toArray()).toEqual([200, 30, 400, 50, 600]);
    });

    it('resolves elements via at() with positive, negative, fractional, and invalid indices', () => {
      const deque = new StdRingDeque<string>({ initialCapacity: 4 });
      deque.pushBack('x', 'a', 'b');
      deque.popFront();
      deque.pushBack('c', 'd'); // Wrapped logical: ['a', 'b', 'c', 'd']

      expect(deque.at(0)).toBe('a');
      expect(deque.at(3)).toBe('d');
      expect(deque.at(-1)).toBe('d');
      expect(deque.at(-4)).toBe('a');
      expect(deque.at(1.9)).toBe('b');
      expect(deque.at(-1.9)).toBe('d');
      expect(deque.at(-0.5)).toBe('a');
      expect(deque.at(-0)).toBe('a');

      expect(deque.at(4)).toBeUndefined();
      expect(deque.at(-5)).toBeUndefined();
      expect(deque.at(Number.NaN)).toBeUndefined();
      expect(deque.at(Number.POSITIVE_INFINITY)).toBeUndefined();
      expect(deque.at(Number.NEGATIVE_INFINITY)).toBeUndefined();
    });

    it('accesses elements directly via unsafeAt() across linear and wrapped states', () => {
      const deque = new StdRingDeque<string>({ initialCapacity: 4 });
      deque.pushBack('a', 'b', 'c');

      for (let i = 0; i < deque.length; i++) {
        expect(deque.unsafeAt(i)).toBe(deque.at(i));
      }

      deque.popFront();
      deque.popFront();
      deque.pushBack('d', 'e', 'f'); // Wrapped logical: ['c', 'd', 'e', 'f']

      const expected = ['c', 'd', 'e', 'f'];
      for (let i = 0; i < expected.length; i++) {
        expect(deque.unsafeAt(i)).toBe(expected[i]);
        expect(deque.unsafeAt(i)).toBe(deque.at(i));
      }
    });

    it('keeps unsafeAt() consistent after pushFront, popBack, and dynamic resize', () => {
      const deque = new StdRingDeque<number>({ initialCapacity: 4 });
      deque.pushBack(10, 20, 30, 40);
      deque.popFront(); // [20, 30, 40], _head = 1
      deque.pushFront(5); // [5, 20, 30, 40], _head = 0
      deque.pushFront(1); // Triggers resize to 8 with wrap-around

      expect(deque.capacity).toBe(8);
      const expected = [1, 5, 20, 30, 40];
      for (let i = 0; i < expected.length; i++) {
        expect(deque.unsafeAt(i)).toBe(expected[i]);
      }

      deque.popFront();
      deque.popBack();
      expect(deque.unsafeAt(0)).toBe(5);
      expect(deque.unsafeAt(1)).toBe(20);
      expect(deque.unsafeAt(2)).toBe(30);
    });

    it('grows dynamically without losing element order across wrapped segments', () => {
      const deque = new StdRingDeque<number>({ initialCapacity: 4 });
      deque.pushBack(1, 2, 3, 4);
      deque.popFront();
      deque.popFront();
      deque.pushBack(5, 6); // Full wrapped buffer: [3, 4, 5, 6]

      deque.pushBack(7, 8); // Triggers resize to 8
      expect(deque.capacity).toBe(8);
      expect(deque.toArray()).toEqual([3, 4, 5, 6, 7, 8]);

      deque.pushFront(2);
      expect(deque.toArray()).toEqual([2, 3, 4, 5, 6, 7, 8]);
    });
  });

  describe('Bounded capacity policies (RangeError, tryPush, pushOverwrite)', () => {
    it('throws RangeError in pushBack and pushFront when exceeding maxCapacity', () => {
      const deque = new StdRingDeque<number>({ maxCapacity: 3 });
      deque.pushBack(1, 2);

      expect(() => deque.pushBack(3, 4)).toThrow(StdError);
      expect(deque.toArray()).toEqual([1, 2]); // Atomic check before write

      expect(() => deque.pushFront(0, -1)).toThrow(StdError);
      expect(deque.toArray()).toEqual([1, 2]);
    });

    it('handles tryPushBack and tryPushFront gracefully at maxCapacity', () => {
      const deque = new StdRingDeque<number>({ maxCapacity: 2 });

      expect(deque.tryPushBack(10)).toBe(true);
      expect(deque.tryPushFront(5)).toBe(true);
      expect(deque.isFull).toBe(true);

      expect(deque.tryPushBack(20)).toBe(false);
      expect(deque.tryPushFront(1)).toBe(false);
      expect(deque.toArray()).toEqual([5, 10]);
    });

    it('overwrites oldest elements in pushBackOverwrite and pushFrontOverwrite', () => {
      const deque = new StdRingDeque<number>({ maxCapacity: 3 });
      deque.pushBackOverwrite(1);
      deque.pushBackOverwrite(2);
      deque.pushBackOverwrite(3);
      expect(deque.isFull).toBe(true);

      // Evicts 1
      deque.pushBackOverwrite(4);
      expect(deque.toArray()).toEqual([2, 3, 4]);

      // Evicts 4 from back, inserts 0 at front
      deque.pushFrontOverwrite(0);
      expect(deque.toArray()).toEqual([0, 2, 3]);
    });
  });
  describe('Memory management, contiguity, and cyclic rotations', () => {
    it('clears both contiguous and wrapped buffers properly', () => {
      const deque = new StdRingDeque<number>({ initialCapacity: 4 });
      deque.pushBack(1, 2, 3);
      deque.popFront();
      deque.pushBack(4, 5); // Wrapped

      deque.clear();
      expect(deque.length).toBe(0);
      expect(deque.isEmpty).toBe(true);
      expect(deque.front).toBeUndefined();
      expect(deque.back).toBeUndefined();

      // Still usable after clear
      deque.pushBack(99);
      expect(deque.toArray()).toEqual([99]);
    });

    it('reserves additional capacity and shrinks to fit', () => {
      const deque = new StdRingDeque<number>({ initialCapacity: 2, maxCapacity: 20 });
      deque.pushBack(1, 2);

      deque.reserve(10);
      expect(deque.capacity).toBe(16);
      expect(deque.toArray()).toEqual([1, 2]);

      expect(() => deque.reserve(-1)).toThrow(StdError);
      expect(() => deque.reserve(25)).toThrow(StdError);

      deque.shrinkToFit();
      expect(deque.capacity).toBe(2);
      expect(deque.toArray()).toEqual([1, 2]);
    });

    it('realigns buffer via makeContiguous()', () => {
      const deque = new StdRingDeque<number>({ initialCapacity: 4 });
      deque.pushBack(10, 20, 30);
      deque.popFront(); // _head = 1, contiguous segment
      deque.makeContiguous();
      expect(deque._head).toBe(0);
      expect(deque.toArray()).toEqual([20, 30]);

      deque.pushBack(40, 50);
      deque.popFront();
      deque.pushBack(60); // Wrapped across boundary
      deque.makeContiguous();
      expect(deque._head).toBe(0);
      expect(deque.toArray()).toEqual([30, 40, 50, 60]);
    });

    it('rotates left and right for both partially filled and full buffers', () => {
      const partial = StdRingDeque.of(1, 2, 3, 4, 5); // capacity 8, size 5
      partial.rotateLeft(2);
      expect(partial.toArray()).toEqual([3, 4, 5, 1, 2]);

      partial.rotateRight(3);
      expect(partial.toArray()).toEqual([5, 1, 2, 3, 4]);

      // Large k and negative k
      partial.rotateLeft(12); // 12 % 5 = 2
      expect(partial.toArray()).toEqual([2, 3, 4, 5, 1]);
      partial.rotateLeft(-2);
      expect(partial.toArray()).toEqual([5, 1, 2, 3, 4]);

      // Full buffer O(1) pointer rotation
      const full = StdRingDeque.of(10, 20, 30, 40); // capacity 4, size 4
      expect(full.capacity).toBe(4);
      full.rotateLeft(1);
      expect(full.toArray()).toEqual([20, 30, 40, 10]);
      full.rotateRight(2);
      expect(full.toArray()).toEqual([40, 10, 20, 30]);
    });
  });

  describe('Transactional extend() and Lazy Pipeline integration', () => {
    it('extends from iterable and rolls back cleanly on error or maxCapacity overflow', () => {
      const deque = StdRingDeque.of(1, 2);
      deque.extend(Array.of(3, 4));
      expect(deque.toArray()).toEqual(Array.of(1, 2, 3, 4));

      function* failingGenerator(): Generator<number> {
        yield 5;
        yield 6;
        throw new Error('Stream failure');
      }

      expect(() => deque.extend(failingGenerator())).toThrow('Stream failure');
      expect(deque.length).toBe(4);
      expect(deque.toArray()).toEqual(Array.of(1, 2, 3, 4));

      const bounded = new StdRingDeque<number>({ maxCapacity: 3 });
      bounded.pushBack(1);
      expect(() => bounded.extend(Array.of(2, 3, 4))).toThrow(StdError);
      expect(bounded.length).toBe(1);
      expect(bounded.toArray()).toEqual(Array.of(1));
    });

    it('integrates with map(), filter(), and slice() lazy pipelines', () => {
      const deque = new StdRingDeque<number>({ initialCapacity: 4 });
      deque.pushBack(0, 10, 20);
      deque.popFront();
      deque.pushBack(30, 40, 50);

      const mapped = deque.map((v) => v * 2);
      expect(mapped.iterator().kind).toBe(IteratorKind.RandomAccess);
      expect(mapped.collect(StdRingDeque).toArray()).toEqual(Array.of(20, 40, 60, 80, 100));

      const filtered = deque.filter((v) => v > 20);
      expect(filtered.iterator().kind).toBe(IteratorKind.Forward);
      expect(filtered.collect(StdRingDeque).toArray()).toEqual(Array.of(30, 40, 50));

      const sliced = deque.slice(1, 4);
      expect(sliced.iterator().kind).toBe(IteratorKind.RandomAccess);
      expect(sliced.collect(StdRingDeque).toArray()).toEqual(Array.of(20, 30, 40));
      expect(deque.slice(-2).collect(StdRingDeque).toArray()).toEqual(Array.of(40, 50));
    });

    it('creates an independent clone preserving wrapped order, capacity, and maxCapacity', () => {
      const emptyCopy = new StdRingDeque<number>({ initialCapacity: 8, maxCapacity: 10 }).clone();
      expect(emptyCopy.isEmpty).toBe(true);
      expect(emptyCopy.capacity).toBe(8);
      expect(emptyCopy.maxCapacity).toBe(10);

      // Force wrap-around: head near end of capacity-4 ring
      const dq = new StdRingDeque<number>({ initialCapacity: 4, maxCapacity: 4 });
      dq.pushBack(1, 2, 3);
      dq.popFront();
      dq.popFront(); // _head = 2, _size = 1 -> [3]
      dq.pushBack(4, 5, 6); // wrapped: logical [3, 4, 5, 6]

      const copy = dq.clone();
      expect(copy).not.toBe(dq);
      expect(copy.capacity).toBe(4);
      expect(copy.maxCapacity).toBe(4);
      expect(copy.isFull).toBe(true);
      expect(copy.toArray()).toEqual([3, 4, 5, 6]);

      // Mutating clone (including overwrite eviction) must not affect original
      copy.pushBackOverwrite(99);
      expect(copy.toArray()).toEqual([4, 5, 6, 99]);
      expect(dq.toArray()).toEqual([3, 4, 5, 6]);
    });
  });


  describe('Static factories, type guards, and JS/Node.js serialization', () => {
    it('creates instances via StdRingDeque.from() and StdRingDeque.of()', () => {
      const fromSet = StdRingDeque.from(new Set([10, 20, 30]));
      expect(fromSet.toArray()).toEqual([10, 20, 30]);

      const mapped = StdRingDeque.from([1, 2, 3], (v, i) => v + i, { maxCapacity: 5 });
      expect(mapped.toArray()).toEqual([1, 3, 5]);
      expect(mapped.maxCapacity).toBe(5);

      expect(StdRingDeque.of().isEmpty).toBe(true);
      expect(StdRingDeque.of('a', 'b').toArray()).toEqual(['a', 'b']);
    });

    it('provides accurate type guards isStdRingDeque and isNullOrEmpty', () => {
      const empty = new StdRingDeque<number>();
      const filled = StdRingDeque.of(1);

      expect(StdRingDeque.isStdRingDeque(empty)).toBe(true);
      expect(StdRingDeque.isStdRingDeque([1, 2])).toBe(false);

      expect(StdRingDeque.isNullOrEmpty(null)).toBe(true);
      expect(StdRingDeque.isNullOrEmpty(undefined)).toBe(true);
      expect(StdRingDeque.isNullOrEmpty(empty)).toBe(true);
      expect(StdRingDeque.isNullOrEmpty(filled)).toBe(false);
    });

    it('supports join(), toString(), toJSON(), valueOf(), toStringTag, and Node.js inspect', () => {
      const empty = new StdRingDeque<unknown>();
      expect(empty.toString()).toBe('StdRingDeque(0) []');
      expect(empty.join()).toBe('');

      const deque = StdRingDeque.of<unknown>(1, 'two', null, undefined, 5);

      const inspectSymbol = Symbol.for('nodejs.util.inspect.custom');
      const inspectFn = Reflect.get(deque, inspectSymbol) as () => string;

      expect(inspectFn.call(deque)).toBe(deque.toString());
      expect(Object.prototype.toString.call(deque)).toBe('[object StdRingDeque]');
      expect(deque.join('-')).toBe('1-two---5');
      expect(deque.toString()).toBe("StdRingDeque(5) [1, 'two', null, undefined, 5]");
      expect(deque.toJSON()).toEqual([1, 'two', null, undefined, 5]);
      expect(deque.valueOf()).toEqual([1, 'two', null, undefined, 5]);
    });
  });
});
