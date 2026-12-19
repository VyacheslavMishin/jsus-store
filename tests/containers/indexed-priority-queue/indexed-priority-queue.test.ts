import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../src/errors';
import {
  IndexedPriorityQueue,
  defaultComparator
} from '../../../src';
import type {
  Comparator,
  IExtendable,
  IIndexedPriorityQueue,
  IReadonlyIndexedPriorityQueue
} from '../../../src';

interface ITaskPriority {
  priority: number;
  tag: string;
}

function assertHeapInvariants<K, P>(
  pq: IndexedPriorityQueue<K, P>,
  expectedSize: number,
  cmp: Comparator<P> = defaultComparator as Comparator<P>
): void {
  expect(pq.size).toBe(expectedSize);
  expect(pq.isEmpty).toBe(expectedSize === 0);
  expect(pq.capacity).toBeGreaterThanOrEqual(expectedSize);

  const snapshot = pq.toArray();
  expect(snapshot.length).toBe(expectedSize);

  for (let i = 0; i < expectedSize; i++) {
    const [k, v] = snapshot[i];
    expect(pq.unsafeKeyAt(i)).toBe(k);
    expect(pq.unsafeValueAt(i)).toBe(v);
    expect(pq.has(k)).toBe(true);
    expect(pq.get(k)).toBe(v);
    expect(pq.unsafeGet(k)).toBe(v);

    if (i > 0) {
      const parentIdx = (i - 1) >> 2;
      const parentVal = pq.unsafeValueAt(parentIdx);
      expect(cmp(parentVal, v)).toBeLessThanOrEqual(0);
    }
  }
}

describe('IndexedPriorityQueue', () => {
  describe('Initialization, factories, and type guards', () => {
    it('initializes empty queue lazily with zero capacity', () => {
      const pq = new IndexedPriorityQueue<string>();

      expect(pq.size).toBe(0);
      expect(pq.capacity).toBe(0);
      expect(pq.isEmpty).toBe(true);
      expect(pq.has('a')).toBe(false);
      expect(pq.get('a')).toBeUndefined();
      expect(pq.peek()).toBeUndefined();
      expect(pq.peekKey()).toBeUndefined();
      expect(pq.peekValue()).toBeUndefined();
      expect(pq.pop()).toBeUndefined();
      expect(pq.popKey()).toBeUndefined();
      expect(pq.toArray()).toEqual([]);
      expect(pq.toSortedArray()).toEqual([]);
      expect(pq.drain()).toEqual([]);
      expect(pq.drainKeys()).toEqual([]);
      expect(Object.prototype.toString.call(pq)).toBe('[object IndexedPriorityQueue]');
    });

    it('allocates requested initialCapacity and validates capacity bounds', () => {
      const pq = new IndexedPriorityQueue<string>(defaultComparator, 32);
      expect(pq.size).toBe(0);
      expect(pq.capacity).toBe(32);

      expect(() => new IndexedPriorityQueue<string>(defaultComparator, -1)).toThrow(StdError);
      expect(() => new IndexedPriorityQueue<string>(defaultComparator, 1.5)).toThrow(StdError);
      expect(() => new IndexedPriorityQueue<string>(defaultComparator, Number.NaN)).toThrow(StdError);
      expect(() => new IndexedPriorityQueue<string>(defaultComparator, 0x40000000)).toThrow(StdError);
    });

    it('creates min and max queues via static factories', () => {
      const minPq = IndexedPriorityQueue.min<string>();
      minPq.extend([
        ['a', 30],
        ['b', 10],
        ['c', 20]
      ]);
      expect(minPq.drain()).toEqual([
        ['b', 10],
        ['c', 20],
        ['a', 30]
      ]);

      const maxPq = IndexedPriorityQueue.max<string>();
      maxPq.extend([
        ['a', 30],
        ['b', 10],
        ['c', 20]
      ]);
      expect(maxPq.drain()).toEqual([
        ['a', 30],
        ['c', 20],
        ['b', 10]
      ]);

      const customMax = IndexedPriorityQueue.max<string, ITaskPriority>(
        (a, b) => a.priority - b.priority
      );
      customMax.push('low', { priority: 1, tag: 'l' });
      customMax.push('high', { priority: 9, tag: 'h' });
      expect(customMax.popKey()).toBe('high');
      expect(customMax.popKey()).toBe('low');
    });

    it('materializes via from() and fromMax() with last-write-wins on duplicates', () => {
      const source: [string, number][] = [
        ['k1', 50],
        ['k2', 10],
        ['k1', 5],
        ['k3', 30],
        ['k2', 40]
      ];

      const minPq = IndexedPriorityQueue.from(source);
      assertHeapInvariants(minPq, 3);
      expect(minPq.drain()).toEqual([
        ['k1', 5],
        ['k3', 30],
        ['k2', 40]
      ]);

      const maxPq = IndexedPriorityQueue.fromMax(source);
      expect(maxPq.drain()).toEqual([
        ['k2', 40],
        ['k3', 30],
        ['k1', 5]
      ]);
    });

    it('optimizes IndexedPriorityQueue.from() when source matches comparator', () => {
      const origin = IndexedPriorityQueue.from<string, number>([
        ['a', 3],
        ['b', 1],
        ['c', 2]
      ]);

      const cloned = IndexedPriorityQueue.from(origin);
      expect(cloned).not.toBe(origin);
      expect(cloned.toSortedArray()).toEqual([
        ['b', 1],
        ['c', 2],
        ['a', 3]
      ]);

      const reversed = IndexedPriorityQueue.from(origin, (a, b) => b - a);
      expect(reversed.toSortedArray()).toEqual([
        ['a', 3],
        ['c', 2],
        ['b', 1]
      ]);
    });

    it('identifies instances accurately via isIndexedPriorityQueue()', () => {
      const pq = new IndexedPriorityQueue<string>();

      expect(IndexedPriorityQueue.isIndexedPriorityQueue(pq)).toBe(true);
      expect(IndexedPriorityQueue.isIndexedPriorityQueue(null)).toBe(false);
      expect(IndexedPriorityQueue.isIndexedPriorityQueue(undefined)).toBe(false);
      expect(IndexedPriorityQueue.isIndexedPriorityQueue(42)).toBe(false);
      expect(IndexedPriorityQueue.isIndexedPriorityQueue([])).toBe(false);
      expect(IndexedPriorityQueue.isIndexedPriorityQueue(new Map())).toBe(false);
      expect(IndexedPriorityQueue.isIndexedPriorityQueue({})).toBe(false);
    });
  });

  describe('4-ary heap ordering, incomplete tails, and key/value types', () => {
    it('maintains 4-ary invariants across all incomplete tail shapes (sizes 1..25)', () => {
      for (let n = 1; n <= 25; n++) {
        const pq = new IndexedPriorityQueue<number, number>();
        for (let i = 0; i < n; i++) {
          const prio = ((i * 17 + 7) % n) - (i % 3);
          expect(pq.push(i, prio)).toBe(true);
        }
        assertHeapInvariants(pq, n);

        const sorted = pq.toSortedArray();
        const drained = pq.drain();
        expect(drained).toEqual(sorted);
        for (let i = 1; i < drained.length; i++) {
          expect(drained[i - 1][1]).toBeLessThanOrEqual(drained[i][1]);
        }
        expect(pq.isEmpty).toBe(true);
      }
    });

    it('supports arbitrary key types including objects, symbols, undefined, and SameValueZero numbers', () => {
      const objA = { id: 'a' };
      const objB = { id: 'b' };
      const sym = Symbol('task');
      const pq = new IndexedPriorityQueue<unknown, number>();

      expect(pq.push(objA, 20)).toBe(true);
      expect(pq.push(objB, 10)).toBe(true);
      expect(pq.push(sym, 5)).toBe(true);
      expect(pq.push(undefined, 15)).toBe(true);
      expect(pq.push(Number.NaN, 1)).toBe(true);
      expect(pq.push(+0, 30)).toBe(true);

      // SameValueZero checks for NaN and -0
      expect(pq.push(Number.NaN, 99)).toBe(false);
      expect(pq.push(-0, 99)).toBe(false);
      expect(pq.has(undefined)).toBe(true);
      expect(pq.get(undefined)).toBe(15);
      expect(pq.unsafeGet(Number.NaN)).toBe(1);
      expect(pq.get(-0)).toBe(30);

      expect(pq.popKey()).toBeNaN();
      expect(pq.popKey()).toBe(sym);
      expect(pq.popKey()).toBe(objB);
      expect(pq.delete(undefined)).toBe(true);
      expect(pq.has(undefined)).toBe(false);
      expect(pq.popKey()).toBe(objA);
      expect(pq.popKey()).toBe(0);
      expect(pq.isEmpty).toBe(true);
    });

    it('handles composite priority objects with custom comparator', () => {
      const cmp: Comparator<ITaskPriority> = (a, b) => a.priority - b.priority;
      const pq = new IndexedPriorityQueue<string, ITaskPriority>(cmp);

      pq.push('t1', { priority: 10, tag: 'v1' });
      pq.push('t2', { priority: 5, tag: 'v1' });
      assertHeapInvariants(pq, 2, cmp);

      // Equal priority (cmp === 0) with a distinct object reference updates payload in place
      const updated = pq.set('t1', { priority: 10, tag: 'v2' });
      expect(updated).toBe(true);
      expect(pq.get('t1')?.tag).toBe('v2');
      assertHeapInvariants(pq, 2, cmp);
    });
  });

  describe('Point mutations and hybrid reactivity', () => {
    it('push() inserts only new keys and ignores existing keys', () => {
      const pq = new IndexedPriorityQueue<string>();

      expect(pq.push('a', 10)).toBe(true);
      expect(pq.push('a', 1)).toBe(false);
      expect(pq.get('a')).toBe(10);
      expect(pq.size).toBe(1);
    });

    it('update() updates existing keys in both directions and returns false for absent keys', () => {
      const cmp: Comparator<ITaskPriority> = (a, b) => a.priority - b.priority;
      const pq = new IndexedPriorityQueue<string, ITaskPriority>(cmp);
      const t1 = { priority: 20, tag: 'init' };

      expect(pq.update('missing', t1)).toBe(false);

      pq.push('a', t1);
      pq.push('b', { priority: 10, tag: 'b' });
      pq.push('c', { priority: 30, tag: 'c' });

      // SameValueZero identical reference -> O(1) no-op, still returns true (key existed)
      expect(pq.update('a', t1)).toBe(true);
      expect(pq.get('a')).toBe(t1);

      // Distinct object with cmp === 0 -> updates reference in place
      const t1SamePrio = { priority: 20, tag: 'edited' };
      expect(pq.update('a', t1SamePrio)).toBe(true);
      expect(pq.get('a')).toBe(t1SamePrio);

      // Sift up to root
      expect(pq.update('a', { priority: 1, tag: 'top' })).toBe(true);
      expect(pq.unsafePeekKey()).toBe('a');
      assertHeapInvariants(pq, 3, cmp);

      // Updating root to even higher priority (idx === 0 fast-path)
      expect(pq.update('a', { priority: 0, tag: 'top2' })).toBe(true);
      expect(pq.unsafePeekValue().tag).toBe('top2');

      // Sift down from root
      expect(pq.update('a', { priority: 50, tag: 'bottom' })).toBe(true);
      expect(pq.unsafePeekKey()).toBe('b');
      assertHeapInvariants(pq, 3, cmp);
    });

    it('set() reports state changes accurately under SameValueZero', () => {
      const pq = new IndexedPriorityQueue<string, number>();

      expect(pq.set('a', 10)).toBe(true);
      expect(pq.set('a', 10)).toBe(false); // unchanged
      expect(pq.set('a', -0)).toBe(true);
      expect(pq.set('a', +0)).toBe(false); // -0 and +0 are SameValueZero equal
      expect(pq.set('a', Number.NaN)).toBe(true);
      expect(pq.set('a', Number.NaN)).toBe(false); // NaN is SameValueZero equal
      expect(pq.size).toBe(1);
    });

    it('set() reorders finite priorities accurately in both directions', () => {
      const pq = new IndexedPriorityQueue<string>();
      expect(pq.set('a', 20)).toBe(true);
      expect(pq.set('b', 10)).toBe(true);
      expect(pq.set('c', 30)).toBe(true);
      expect(pq.unsafePeekKey()).toBe('b');

      expect(pq.set('c', 5)).toBe(true);
      expect(pq.unsafePeekKey()).toBe('c');
      expect(pq.set('c', 5)).toBe(false);

      expect(pq.set('c', 40)).toBe(true);
      expect(pq.unsafePeekKey()).toBe('b');
      assertHeapInvariants(pq, 3);
    });

    it('promote() and pushOrPromote() only move keys strictly closer to the root', () => {
      const pq = new IndexedPriorityQueue<string>();

      expect(pq.promote('missing', 1)).toBe(false);
      expect(pq.has('missing')).toBe(false);

      expect(pq.pushOrPromote('a', 20)).toBe(true);
      expect(pq.pushOrPromote('b', 10)).toBe(true);
      expect(pq.pushOrPromote('c', 30)).toBe(true);

      // Equal or worse values do not mutate or return true
      expect(pq.promote('a', 20)).toBe(false);
      expect(pq.promote('a', 25)).toBe(false);
      expect(pq.pushOrPromote('a', 20)).toBe(false);
      expect(pq.pushOrPromote('a', 99)).toBe(false);
      expect(pq.get('a')).toBe(20);

      // Strictly better value promotes toward root
      expect(pq.promote('a', 5)).toBe(true);
      expect(pq.unsafePeekKey()).toBe('a');
      expect(pq.unsafePeekValue()).toBe(5);

      // Promoting existing root (idx === 0)
      expect(pq.pushOrPromote('a', 2)).toBe(true);
      expect(pq.unsafePeekValue()).toBe(2);

      // Also works properly under max-heap
      const maxPq = IndexedPriorityQueue.max<string>();
      expect(maxPq.pushOrPromote('x', 10)).toBe(true);
      expect(maxPq.pushOrPromote('x', 5)).toBe(false);
      expect(maxPq.promote('x', 50)).toBe(true);
      expect(maxPq.unsafePeekValue()).toBe(50);
    });

    it('updateTopValue() and unsafeUpdateTopValue() update root with zero map lookups on entry', () => {
      const pq = new IndexedPriorityQueue<string>();
      expect(pq.updateTopValue(10)).toBe(false);

      pq.extend([
        ['a', 10],
        ['b', 20],
        ['c', 30],
        ['d', 40],
        ['e', 50],
        ['f', 25]
      ]);

      // Same value -> no-op
      expect(pq.updateTopValue(10)).toBe(true);
      expect(pq.unsafePeekKey()).toBe('a');

      // Improved value at root -> O(1) overwrite without siftDown
      expect(pq.updateTopValue(4)).toBe(true);
      expect(pq.unsafePeekKey()).toBe('a');
      expect(pq.unsafePeekValue()).toBe(4);
      assertHeapInvariants(pq, 6);

      // Worsened value -> sifts down properly
      pq.unsafeUpdateTopValue(35);
      expect(pq.unsafePeekKey()).toBe('b');
      expect(pq.unsafePeekValue()).toBe(20);
      assertHeapInvariants(pq, 6);
    });
  });

  describe('Deletion, popping, and randomized oracle churn', () => {
    it('delete() handles absent keys, sole element, tail element, and middle replacement sifting up or down', () => {
      const pq = new IndexedPriorityQueue<string>();
      expect(pq.delete('none')).toBe(false);

      // Sole element
      pq.push('only', 1);
      expect(pq.delete('only')).toBe(true);
      expect(pq.isEmpty).toBe(true);

      // Build tree where deleting a middle-right node causes last element to sift UP past its new parent:
      // 0: 10
      // 1..4: 50, 100, 100, 100
      // 5..8 (children of 1): 60, 70, 80, 90
      // 9 (child of 2): 110 -> wait: put 15 under node 2? No, 15 < 100 already invalid.
      // Let node 1 = 90, children of 1 = [95, 96, 97, 98]; node 2 = 20, child of 2 (idx 9) = 25.
      // Deleting idx 5 (95) replaces idx 5 with idx 9 (25), and 25 < parent(5)=1 (90) -> MUST sift UP!
      pq.extend([
        ['r', 10],
        ['n1', 90],
        ['n2', 20],
        ['n3', 100],
        ['n4', 100],
        ['c1', 95],
        ['c2', 96],
        ['c3', 97],
        ['c4', 98],
        ['d1', 25]
      ]);
      assertHeapInvariants(pq, 10);

      expect(pq.delete('c1')).toBe(true);
      assertHeapInvariants(pq, 9);
      expect(pq.has('c1')).toBe(false);

      // Deleting tail element
      const tailKey = pq.unsafeKeyAt(pq.size - 1);
      expect(pq.delete(tailKey)).toBe(true);
      assertHeapInvariants(pq, 8);

      // Deleting root
      const rootKey = pq.unsafePeekKey();
      expect(pq.delete(rootKey)).toBe(true);
      assertHeapInvariants(pq, 7);
    });

    it('peek*, pop*, and unsafePopKey preserve exact priority order', () => {
      const pq = IndexedPriorityQueue.from<string, number>([
        ['x', 30],
        ['y', 10],
        ['z', 20]
      ]);

      expect(pq.peekKey()).toBe('y');
      expect(pq.peekValue()).toBe(10);
      expect(pq.peek()).toEqual(['y', 10]);
      expect(pq.unsafePeekKey()).toBe('y');
      expect(pq.unsafePeekValue()).toBe(10);

      expect(pq.pop()).toEqual(['y', 10]);
      expect(pq.popKey()).toBe('z');
      expect(pq.unsafePopKey()).toBe('x');
      expect(pq.isEmpty).toBe(true);
    });

    it('matches a reference Map oracle under 1,000 mixed push/set/update/promote/delete/pop operations', () => {
      const pq = new IndexedPriorityQueue<number, number>();
      const oracle = new Map<number, number>();
      let seed = 1337;
      const nextRand = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed;
      };

      for (let step = 0; step < 1000; step++) {
        const op = nextRand() % 7;
        const key = nextRand() % 60;
        const val = nextRand() % 500;

        if (op === 0) {
          const r = pq.push(key, val);
          const expected = !oracle.has(key);
          if (expected) oracle.set(key, val);
          expect(r).toBe(expected);
        } else if (op === 1) {
          const r = pq.set(key, val);
          const expected = !oracle.has(key) || oracle.get(key) !== val;
          oracle.set(key, val);
          expect(r).toBe(expected);
        } else if (op === 2) {
          const r = pq.update(key, val);
          const expected = oracle.has(key);
          if (expected) oracle.set(key, val);
          expect(r).toBe(expected);
        } else if (op === 3) {
          const r = pq.promote(key, val);
          const prev = oracle.get(key);
          const expected = prev !== undefined && val < prev;
          if (expected) oracle.set(key, val);
          expect(r).toBe(expected);
        } else if (op === 4) {
          const r = pq.pushOrPromote(key, val);
          const prev = oracle.get(key);
          const expected = prev === undefined || val < prev;
          if (expected) oracle.set(key, val);
          expect(r).toBe(expected);
        } else if (op === 5) {
          const r = pq.delete(key);
          expect(r).toBe(oracle.delete(key));
        } else {
          if (oracle.size === 0) {
            expect(pq.pop()).toBeUndefined();
          } else {
            const popped = pq.pop()!;
            let minVal = Infinity;
            for (const v of oracle.values()) {
              if (v < minVal) minVal = v;
            }
            expect(popped[1]).toBe(minVal);
            expect(oracle.get(popped[0])).toBe(minVal);
            oracle.delete(popped[0]);
          }
        }

        if (step % 25 === 0) {
          assertHeapInvariants(pq, oracle.size);
        }
      }

      assertHeapInvariants(pq, oracle.size);
      const drained = pq.drain();
      expect(drained.length).toBe(oracle.size);
      for (const [k, v] of drained) {
        expect(oracle.get(k)).toBe(v);
        oracle.delete(k);
      }
      expect(oracle.size).toBe(0);
    });
  });

  describe('Transactional extend, snapshots, and capacity management', () => {
    it('extend() handles incremental updates + additions without corrupting partial heap', () => {
      // Builds a large enough queue so small batch uses incremental path,
      // and tests simultaneous parent + child updates (a -> 250, b -> 300 while c stays 200)
      const entries: [string, number][] = [];
      for (let i = 0; i < 64; i++) {
        entries.push([`k${i}`, 1000 + i]);
      }
      const pq = IndexedPriorityQueue.from(entries);
      pq.set('a', 10);
      pq.set('b', 20);
      pq.set('c', 200);

      pq.extend([
        ['a', 250],
        ['b', 300],
        ['new1', 5],
        ['new2', 150],
        ['new1', 3] // duplicate within source (last-write-wins)
      ]);

      assertHeapInvariants(pq, 69);
      expect(pq.unsafePeekKey()).toBe('new1');
      expect(pq.unsafePeekValue()).toBe(3);
      expect(pq.get('a')).toBe(250);
      expect(pq.get('b')).toBe(300);
    });

    it('extend() triggers O(N) heapify for large batches over non-empty queue', () => {
      const pq = IndexedPriorityQueue.from<number, number>([
        [0, 100],
        [1, 200],
        [2, 50]
      ]);

      const batch: [number, number][] = [];
      for (let i = 0; i < 30; i++) {
        batch.push([i, 30 - i]);
      }
      pq.extend(batch);

      assertHeapInvariants(pq, 30);
      expect(pq.unsafePeekKey()).toBe(29);
      expect(pq.unsafePeekValue()).toBe(1);
    });

    it('extend() rolls back cleanly when source iterable throws mid-iteration', () => {
      const emptyPq = new IndexedPriorityQueue<string>();
      function* faultyGen(): Generator<[string, number]> {
        yield ['x', 1];
        yield ['y', 2];
        throw new Error('boom');
      }

      expect(() => emptyPq.extend(faultyGen())).toThrow('boom');
      expect(emptyPq.size).toBe(0);
      expect(emptyPq.has('x')).toBe(false);
      expect(emptyPq.has('y')).toBe(false);

      const nonEmpty = IndexedPriorityQueue.from<string, number>([
        ['a', 10],
        ['b', 20]
      ]);
      function* faultyMixedGen(): Generator<[string, number]> {
        yield ['a', 999];
        yield ['c', 1];
        yield ['d', 2];
        throw new Error('aborted');
      }

      expect(() => nonEmpty.extend(faultyMixedGen())).toThrow('aborted');
      assertHeapInvariants(nonEmpty, 2);
      expect(nonEmpty.get('a')).toBe(10);
      expect(nonEmpty.get('b')).toBe(20);
      expect(nonEmpty.has('c')).toBe(false);
      expect(nonEmpty.has('d')).toBe(false);
    });

    it('manages clear(), ensureCapacity(), shrinkToFit(), drainKeys(), and non-destructive snapshots', () => {
      const pq = IndexedPriorityQueue.from<string, number>([
        ['c', 30],
        ['a', 10],
        ['b', 20]
      ]);

      expect(pq.toSortedArray()).toEqual([
        ['a', 10],
        ['b', 20],
        ['c', 30]
      ]);
      expect(pq.size).toBe(3);

      const capBefore = pq.capacity;
      expect(pq.ensureCapacity(64)).toBe(pq);
      expect(pq.capacity).toBe(64);
      expect(pq.ensureCapacity(10)).toBe(pq);
      expect(pq.capacity).toBe(64);
      expect(capBefore).toBeLessThanOrEqual(64);

      expect(pq.shrinkToFit()).toBe(pq);
      expect(pq.capacity).toBe(3);

      expect(pq.drainKeys()).toEqual(['a', 'b', 'c']);
      expect(pq.isEmpty).toBe(true);
      expect(pq.capacity).toBe(3);

      pq.push('x', 1);
      expect(pq.clear()).toBe(pq);
      expect(pq.isEmpty).toBe(true);
      expect(pq.capacity).toBe(3);

      expect(pq.shrinkToFit()).toBe(pq);
      expect(pq.capacity).toBe(0);
    });

    it('clone() and copyFrom() produce isolated structural copies', () => {
      const emptyClone = new IndexedPriorityQueue<string>().clone();
      expect(emptyClone.isEmpty).toBe(true);
      expect(emptyClone.capacity).toBe(0);

      const origin = IndexedPriorityQueue.from<string, number>([
        ['a', 3],
        ['b', 1],
        ['c', 2]
      ]);
      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      assertHeapInvariants(cloned, 3);

      cloned.set('d', 0);
      cloned.delete('b');
      expect(origin.has('d')).toBe(false);
      expect(origin.has('b')).toBe(true);
      expect(origin.size).toBe(3);

      // copyFrom self, smaller, larger, empty, and invalid source
      expect(origin.copyFrom(origin)).toBe(origin);

      const target = IndexedPriorityQueue.max<string>();
      target.extend([
        ['x', 1],
        ['y', 2],
        ['z', 3],
        ['w', 4],
        ['q', 5]
      ]);
      expect(target.copyFrom(origin)).toBe(target);
      assertHeapInvariants(target, 3);
      expect(target.has('q')).toBe(false);
      expect(target.drain()).toEqual([
        ['b', 1],
        ['c', 2],
        ['a', 3]
      ]);

      // Grow buffer on copyFrom larger source
      const small = new IndexedPriorityQueue<string>();
      expect(small.copyFrom(origin)).toBe(small);
      assertHeapInvariants(small, 3);

      // Copy from empty clears target
      expect(small.copyFrom(emptyClone)).toBe(small);
      expect(small.isEmpty).toBe(true);

      // Invalid source throws TypeError
      expect(() =>
        small.copyFrom({} as unknown as IndexedPriorityQueue<string, number>)
      ).toThrow(StdError);
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlyIndexedPriorityQueue<string, number> =
        new IndexedPriorityQueue<string, number>();

      // @ts-expect-error push is absent on readonly view
      ro.push('a', 1);
      // @ts-expect-error set is absent on readonly view
      ro.set('a', 1);
      // @ts-expect-error update is absent on readonly view
      ro.update('a', 1);
      // @ts-expect-error delete is absent on readonly view
      ro.delete('a');
      // @ts-expect-error pop is absent on readonly view
      ro.pop();
      // @ts-expect-error clear is absent on readonly view
      ro.clear();

      const pq = new IndexedPriorityQueue<string, number>();
      // @ts-expect-error key must be string
      pq.push(123, 1);
      // @ts-expect-error priority must be number
      pq.push('a', 'invalid');
      // @ts-expect-error copyFrom requires matching type arguments
      pq.copyFrom(new IndexedPriorityQueue<string, string>());
    };

    it('satisfies readonly, mutable, and extendable type contracts', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<IndexedPriorityQueue<string>>().toExtend<
        IndexedPriorityQueue<string, number>
      >();
      expectTypeOf<IndexedPriorityQueue<string, number>>().toExtend<
        IIndexedPriorityQueue<string, number>
      >();
      expectTypeOf<IndexedPriorityQueue<string, number>>().toExtend<
        IReadonlyIndexedPriorityQueue<string, number>
      >();
      expectTypeOf<IndexedPriorityQueue<string, number>>().toExtend<
        IExtendable<readonly [string, number]>
      >();
    });
  });
});