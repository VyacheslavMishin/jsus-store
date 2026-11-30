import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  IndexedPriorityQueue,
  IteratorKind,
  StdArray,
  toLazyPipeline
} from '../../../src';
import type { IForwardIterator } from '../../../src';

describe('IndexedPriorityQueue Iterators', () => {
  describe('IndexedHeapEntryIterator - iterator() and [Symbol.iterator]()', () => {
    it('exposes Forward kind and handles empty queue immediately as done', () => {
      const pq = new IndexedPriorityQueue<string>();
      const it = pq.iterator();

      expect(it.kind).toBe(IteratorKind.Forward);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
    });

    it('traverses [key, value] pairs in internal 4-ary heap order reusing step and tuple', () => {
      const pq = IndexedPriorityQueue.from<string, number>([
        ['d', 40],
        ['b', 20],
        ['a', 10],
        ['e', 50],
        ['c', 30]
      ]);

      const it = pq.iterator();
      const observed: [string, number][] = [];

      const step1 = it.next();
      expect(step1.done).toBe(false);
      expect(it.index).toBe(1);
      const sharedPair = step1.value!;
      observed.push([sharedPair[0], sharedPair[1]]);

      while (true) {
        const step = it.next();
        if (step.done) {
          break;
        }
        // Zero-allocation contract: same step object and same mutable tuple reference
        expect(step).toBe(step1);
        expect(step.value).toBe(sharedPair);
        observed.push([step.value[0], step.value[1]]);
      }

      expect(it.index).toBe(5);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(observed).toEqual(pq.toArray());
      expect(pq.size).toBe(5);
    });

    it('supports reset() and refreshes boundary after queue mutations', () => {
      const pq = IndexedPriorityQueue.from<string, number>([
        ['a', 10],
        ['b', 20]
      ]);
      const it = pq.iterator();

      expect(it.next().done).toBe(false);
      expect(it.next().done).toBe(false);
      expect(it.next().done).toBe(true);

      pq.push('c', 5);
      it.reset();
      expect(it.index).toBe(0);

      const snapshot: [string, number][] = [];
      for (const [k, v] of it) {
        snapshot.push([k, v]);
      }
      expect(snapshot).toEqual(pq.toArray());
      expect(it.index).toBe(3);

      pq.clear();
      it.reset();
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('interoperates with for..of, new Map(), and StdLazyPipeline', () => {
      const pq = IndexedPriorityQueue.from<string, number>([
        ['x', 3],
        ['y', 1],
        ['z', 2]
      ]);

      const viaForOf: [string, number][] = [];
      for (const [k, v] of pq) {
        viaForOf.push([k, v]);
      }
      expect(viaForOf).toEqual(pq.toArray());

      const asMap = new Map(pq);
      expect(asMap.size).toBe(3);
      expect(asMap.get('x')).toBe(3);
      expect(asMap.get('y')).toBe(1);
      expect(asMap.get('z')).toBe(2);

      const mapped = toLazyPipeline(pq)
        .filter(([, v]) => v <= 2)
        .map(([k, v]) => `${k}:${v}`)
        .collect(StdArray<string>);
      expect(mapped.toArray().sort()).toEqual(['y:1', 'z:2']);
    });
  });

  describe('IndexedHeapKeyIterator - keys()', () => {
    it('handles empty queue and traverses keys without tuple allocation', () => {
      const empty = new IndexedPriorityQueue<string>();
      const emptyIt = empty.keys();
      expect(emptyIt.kind).toBe(IteratorKind.Forward);
      expect(emptyIt.next()).toEqual({ value: undefined, done: true });

      const pq = IndexedPriorityQueue.from<string, number>([
        ['k1', 30],
        ['k2', 10],
        ['k3', 20],
        ['k4', 40]
      ]);

      const it = pq.keys();
      const firstStep = it.next();
      expect(firstStep.done).toBe(false);
      const firstKey = firstStep.value!;
      expect(firstKey).toBe(pq.unsafeKeyAt(0));

      const rest = [...it];
      const allKeys = [firstKey, ...rest];
      expect(allKeys).toEqual(pq.toArray().map(([k]) => k));
      expect(it.next()).toEqual({ value: undefined, done: true });

      pq.delete('k3');
      it.reset();
      expect([...it]).toEqual(pq.toArray().map(([k]) => k));
    });
  });

  describe('IndexedHeapValueIterator - values()', () => {
    it('handles empty queue and traverses priority values without tuple allocation', () => {
      const empty = new IndexedPriorityQueue<string>();
      const emptyIt = empty.values();
      expect(emptyIt.kind).toBe(IteratorKind.Forward);
      expect(emptyIt.next()).toEqual({ value: undefined, done: true });

      const pq = IndexedPriorityQueue.from<string, number>([
        ['k1', 30],
        ['k2', 10],
        ['k3', 20],
        ['k4', 40]
      ]);

      const it = pq.values();
      const step1 = it.next();
      expect(step1.done).toBe(false);
      expect(step1.value).toBe(pq.unsafeValueAt(0));

      const step2 = it.next();
      expect(step2).toBe(step1);

      it.reset();
      expect([...it]).toEqual(pq.toArray().map(([, v]) => v));

      pq.update('k1', 1);
      it.reset();
      expect([...it]).toEqual(pq.toArray().map(([, v]) => v));
    });
  });

  describe('IndexedHeapDrainIterator - drainIterator()', () => {
    it('handles empty queue immediately as done', () => {
      const pq = new IndexedPriorityQueue<string>();
      const it = pq.drainIterator();

      expect(it.kind).toBe(IteratorKind.Forward);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('destructively pops entries in sorted priority order reusing step and tuple', () => {
      const pq = IndexedPriorityQueue.from<string, number>([
        ['d', 40],
        ['a', 10],
        ['e', 50],
        ['b', 20],
        ['c', 30]
      ]);

      const it = pq.drainIterator();
      const sorted: [string, number][] = [];

      const step1 = it.next();
      expect(step1.done).toBe(false);
      expect(it.index).toBe(1);
      expect(pq.size).toBe(4);
      const sharedPair = step1.value!;
      sorted.push([sharedPair[0], sharedPair[1]]);

      while (true) {
        const step = it.next();
        if (step.done) {
          break;
        }
        expect(step).toBe(step1);
        expect(step.value).toBe(sharedPair);
        sorted.push([step.value[0], step.value[1]]);
      }

      expect(it.index).toBe(5);
      expect(pq.isEmpty).toBe(true);
      expect(sorted).toEqual([
        ['a', 10],
        ['b', 20],
        ['c', 30],
        ['d', 40],
        ['e', 50]
      ]);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('supports early break, external clear(), and reset() after refilling', () => {
      const pq = IndexedPriorityQueue.from<string, number>([
        ['p5', 50],
        ['p1', 10],
        ['p4', 40],
        ['p2', 20],
        ['p3', 30]
      ]);

      const it = pq.drainIterator();
      const top2: [string, number][] = [];
      for (const [k, v] of it) {
        top2.push([k, v]);
        if (top2.length === 2) {
          break;
        }
      }

      expect(top2).toEqual([
        ['p1', 10],
        ['p2', 20]
      ]);
      expect(pq.size).toBe(3);

      // Refill and reset
      pq.push('p0', 5);
      it.reset();
      expect(it.index).toBe(0);

      const rest: [string, number][] = [];
      for (const [k, v] of it) {
        rest.push([k, v]);
      }
      expect(rest).toEqual([
        ['p0', 5],
        ['p3', 30],
        ['p4', 40],
        ['p5', 50]
      ]);
      expect(pq.isEmpty).toBe(true);

      // External clear mid-drain
      pq.extend([
        ['x', 1],
        ['y', 2]
      ]);
      it.reset();
      expect(it.next().value).toEqual(['x', 1]);
      pq.clear();
      expect(it.next()).toEqual({ value: undefined, done: true });
    });
  });

  describe('IndexedHeapDrainKeyIterator - drainKeysIterator()', () => {
    it('destructively pops keys in sorted priority order without tuple allocation', () => {
      const empty = new IndexedPriorityQueue<string>();
      expect(empty.drainKeysIterator().next()).toEqual({ value: undefined, done: true });

      const pq = IndexedPriorityQueue.from<string, number>([
        ['e', 50],
        ['b', 20],
        ['a', 10],
        ['d', 40],
        ['c', 30]
      ]);

      const it = pq.drainKeysIterator();
      expect(it.kind).toBe(IteratorKind.Forward);

      const first = it.next();
      expect(first).toEqual({ value: 'a', done: false });
      expect(it.index).toBe(1);
      expect(pq.size).toBe(4);

      const second = it.next();
      expect(second).toBe(first);
      expect(second).toEqual({ value: 'b', done: false });

      // Early break leaves remaining 3 keys intact
      expect(pq.size).toBe(3);

      // Refill, reset, and drain to completion
      pq.push('urgent', 1);
      it.reset();
      expect(it.index).toBe(0);
      expect([...it]).toEqual(['urgent', 'c', 'd', 'e']);
      expect(pq.isEmpty).toBe(true);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });
  });

  describe('Compile-time iterator type contracts', () => {
    it('exposes exact iterator signatures', () => {
      const pq = new IndexedPriorityQueue<string, number>();

      expectTypeOf(pq.iterator()).toExtend<IForwardIterator<[string, number]>>();
      expectTypeOf(pq.keys()).toExtend<IForwardIterator<string>>();
      expectTypeOf(pq.values()).toExtend<IForwardIterator<number>>();
      expectTypeOf(pq.drainIterator()).toExtend<IForwardIterator<[string, number]>>();
      expectTypeOf(pq.drainKeysIterator()).toExtend<IForwardIterator<string>>();
      expectTypeOf(pq[Symbol.iterator]()).toExtend<Iterator<[string, number]>>();
    });
  });
});