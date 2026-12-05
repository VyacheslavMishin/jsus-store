// tests/containers/cache/slru-cache/iterators.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline
} from '../../../../src';
import type { IBidirectionalIterator } from '../../../../src';
import { SLRUCache } from '../../../../src';

function createTwoSegmentCache(): SLRUCache<string, number> {
  // capacity = 4, default protectedRatio = 0.8 -> protectedCapacity = 3
  const cache = new SLRUCache<string, number>(4);
  cache.set('d', 40).set('c', 30).set('b', 20).set('a', 10);
  // Promote 'b', then 'a' -> protected = [a:10, b:20], probationary = [c:30, d:40]
  cache.get('b');
  cache.get('a');
  return cache;
}

describe('SLRUCache Iterators', () => {
  describe('SLRUCacheEntryIterator - bidirIter(), iterator(), and [Symbol.iterator]()', () => {
    it('exposes Bidirectional kind and handles empty cache boundaries', () => {
      const cache = new SLRUCache<string, number>(4);
      const it = cache.bidirIter();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('traverses front -> back across protected and probationary reusing step and tuple without mutating metadata', () => {
      const cache = createTwoSegmentCache();
      const it = cache.iterator();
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
        expect(step).toBe(step1);
        expect(step.value).toBe(sharedPair);
        observed.push([step.value[0], step.value[1]]);
      }

      expect(it.index).toBe(4);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(observed).toEqual([
        ['a', 10],
        ['b', 20],
        ['c', 30],
        ['d', 40]
      ]);

      // Traversal must not promote or reorder segments
      expect(cache.protectedSize).toBe(2);
      expect(cache.probationarySize).toBe(2);
      expect(cache.isProtected('a')).toBe(true);
      expect(cache.isProtected('b')).toBe(true);
      expect(cache.isProtected('c')).toBe(false);
      expect(cache.isProtected('d')).toBe(false);
      expect(cache.toArray()).toEqual(observed);
    });

    it('supports pendulum next()/prev() across intra-segment and protected <-> probationary seam boundaries', () => {
      const cache = createTwoSegmentCache();
      const it = cache.bidirIter();

      // At head boundary: prev() returns done without moving cursor
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      // Step forward through all 4 elements: protected [a, b] -> probationary [c, d]
      expect(it.next().value).toEqual(['a', 10]); // index 1
      expect(it.next().value).toEqual(['b', 20]); // index 2 (seam protected -> probationary)
      expect(it.next().value).toEqual(['c', 30]); // index 3
      expect(it.next().value).toEqual(['d', 40]); // index 4
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Turn around from tail boundary
      const backD = it.prev();
      expect(backD.done).toBe(false);
      expect(backD.value).toEqual(['d', 40]);
      expect(it.index).toBe(3);

      // Intra-probationary prev: [d] -> [c]
      const backC = it.prev();
      expect(backC.value).toEqual(['c', 30]);
      expect(it.index).toBe(2);

      // Cross-segment prev: probationary head [c] -> protected tail [b]
      const backB = it.prev();
      expect(backB.value).toEqual(['b', 20]);
      expect(it.index).toBe(1);

      // Pendulum forward/backward across protected <-> probationary seam and head boundary
      expect(it.prev().value).toEqual(['a', 10]);
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      expect(it.next().value).toEqual(['a', 10]);
      expect(it.next().value).toEqual(['b', 20]);
      expect(it.next().value).toEqual(['c', 30]);
      expect(it.prev().value).toEqual(['c', 30]);
      expect(it.prev().value).toEqual(['b', 20]);
      expect(it.prev().value).toEqual(['a', 10]);
      expect(it.index).toBe(0);
    });

    it('handles single-segment (protected-only and probationary-only) pendulum and reset() after mutations', () => {
      // Probationary-only single-element cache
      const probOnly = new SLRUCache<string, number>(3);
      probOnly.set('only', 7);
      const probIt = probOnly.bidirIter();

      expect(probIt.next().value).toEqual(['only', 7]);
      expect(probIt.next()).toEqual({ value: undefined, done: true });
      expect(probIt.prev().value).toEqual(['only', 7]);
      expect(probIt.prev()).toEqual({ value: undefined, done: true });
      expect(probIt.next().value).toEqual(['only', 7]);

      probOnly.set('extra', 8);
      probIt.reset();
      expect(probIt.index).toBe(0);
      expect(probIt.next().value).toEqual(['extra', 8]);
      expect(probIt.next().value).toEqual(['only', 7]);
      expect(probIt.next()).toEqual({ value: undefined, done: true });

      probOnly.clear();
      probIt.reset();
      expect(probIt.next()).toEqual({ value: undefined, done: true });

      // Protected-only cache (probationary empty)
      const protOnly = createTwoSegmentCache();
      protOnly.delete('c');
      protOnly.delete('d');
      expect(protOnly.probationarySize).toBe(0);
      expect(protOnly.protectedSize).toBe(2);

      const protIt = protOnly.bidirIter();
      expect(protIt.prev()).toEqual({ value: undefined, done: true });
      expect(protIt.next().value).toEqual(['a', 10]);
      expect(protIt.next().value).toEqual(['b', 20]);
      expect(protIt.next()).toEqual({ value: undefined, done: true });
      expect(protIt.prev().value).toEqual(['b', 20]);
      expect(protIt.prev().value).toEqual(['a', 10]);
      expect(protIt.prev()).toEqual({ value: undefined, done: true });
    });

    it('interoperates with for..of, new Map(), and toLazyPipeline', () => {
      const cache = createTwoSegmentCache();

      const entries: [string, number][] = [];
      for (const [k, v] of cache) {
        entries.push([k, v]);
      }
      expect(entries).toEqual([
        ['a', 10],
        ['b', 20],
        ['c', 30],
        ['d', 40]
      ]);

      const asMap = new Map(cache);
      expect([...asMap.entries()]).toEqual(entries);

      const collected = toLazyPipeline(cache)
        .filter(([, v]) => v >= 20)
        .map(([k, v]) => `${k}:${v}`)
        .collect(StdArray<string>);
      expect(collected.toArray()).toEqual(['b:20', 'c:30', 'd:40']);
    });
  });

  describe('SLRUCacheReverseEntryIterator - reverseIter()', () => {
    it('handles empty cache and traverses back -> front with pendulum reversals', () => {
      const empty = new SLRUCache<string, number>(2);
      const emptyIt = empty.reverseIter();
      expect(emptyIt.kind).toBe(IteratorKind.Bidirectional);
      expect(emptyIt.index).toBe(-1);
      expect(emptyIt.next()).toEqual({ value: undefined, done: true });
      expect(emptyIt.prev()).toEqual({ value: undefined, done: true });

      const cache = createTwoSegmentCache();
      const it = cache.reverseIter();
      expect(it.index).toBe(3);

      const step1 = it.next();
      expect(step1.done).toBe(false);
      expect(step1.value).toEqual(['d', 40]);
      expect(it.index).toBe(2);
      const sharedPair = step1.value!;

      const step2 = it.next();
      expect(step2).toBe(step1);
      expect(step2.value).toBe(sharedPair);
      expect(step2.value).toEqual(['c', 30]);
      expect(it.index).toBe(1);

      // Crosses seam probationary -> protected
      expect(it.next().value).toEqual(['b', 20]);
      expect(it.index).toBe(0);
      expect(it.next().value).toEqual(['a', 10]);
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Turn around from head boundary back toward tail
      expect(it.prev().value).toEqual(['a', 10]);
      expect(it.index).toBe(0);
      expect(it.prev().value).toEqual(['b', 20]);
      expect(it.index).toBe(1);
      expect(it.prev().value).toEqual(['c', 30]);
      expect(it.index).toBe(2);
      expect(it.prev().value).toEqual(['d', 40]);
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      // Resume forward from tail boundary
      expect(it.next().value).toEqual(['d', 40]);

      cache.delete('c');
      it.reset();
      expect(it.index).toBe(2);
      const afterDelete: string[] = [];
      for (const [k] of it) {
        afterDelete.push(k);
      }
      expect(afterDelete).toEqual(['d', 'b', 'a']);
    });

    it('handles single-segment reverse traversal (protected-only and probationary-only)', () => {
      const protOnly = createTwoSegmentCache();
      protOnly.delete('c');
      protOnly.delete('d');

      const protRev = protOnly.reverseIter();
      expect(protRev.prev()).toEqual({ value: undefined, done: true });
      expect(protRev.next().value).toEqual(['b', 20]);
      expect(protRev.next().value).toEqual(['a', 10]);
      expect(protRev.next()).toEqual({ value: undefined, done: true });
      expect(protRev.prev().value).toEqual(['a', 10]);
      expect(protRev.prev().value).toEqual(['b', 20]);
      expect(protRev.prev()).toEqual({ value: undefined, done: true });

      const probOnly = new SLRUCache<string, number>(3);
      probOnly.set('x', 1).set('y', 2);
      const probRev = probOnly.reverseIter();
      expect(probRev.next().value).toEqual(['x', 1]);
      expect(probRev.next().value).toEqual(['y', 2]);
      expect(probRev.next()).toEqual({ value: undefined, done: true });
      expect(probRev.prev().value).toEqual(['y', 2]);
      expect(probRev.prev().value).toEqual(['x', 1]);
      expect(probRev.prev()).toEqual({ value: undefined, done: true });
    });
  });

  describe('SLRUCacheKeyIterator & SLRUCacheReverseKeyIterator - keys() and reverseKeys()', () => {
    it('traverses keys in both directions with step reuse, pendulum, and reset()', () => {
      const empty = new SLRUCache<string, number>(2);
      expect(empty.keys().next()).toEqual({ value: undefined, done: true });
      expect(empty.keys().prev()).toEqual({ value: undefined, done: true });
      expect(empty.reverseKeys().next()).toEqual({ value: undefined, done: true });
      expect(empty.reverseKeys().prev()).toEqual({ value: undefined, done: true });

      const cache = createTwoSegmentCache();
      const fwd = cache.keys();
      const s1 = fwd.next();
      expect(s1).toEqual({ value: 'a', done: false });
      const s2 = fwd.next();
      expect(s2).toBe(s1);
      expect(s2).toEqual({ value: 'b', done: false });
      expect(fwd.next().value).toBe('c');
      expect(fwd.next().value).toBe('d');
      expect(fwd.next()).toEqual({ value: undefined, done: true });
      expect(fwd.prev().value).toBe('d');
      expect(fwd.prev().value).toBe('c');
      expect(fwd.prev().value).toBe('b');
      expect(fwd.prev().value).toBe('a');
      expect(fwd.prev()).toEqual({ value: undefined, done: true });

      fwd.reset();
      expect([...fwd]).toEqual(['a', 'b', 'c', 'd']);

      const rev = cache.reverseKeys();
      const rs1 = rev.next();
      expect(rs1).toEqual({ value: 'd', done: false });
      const rs2 = rev.next();
      expect(rs2).toBe(rs1);
      expect(rs2).toEqual({ value: 'c', done: false });
      expect(rev.next().value).toBe('b');
      expect(rev.next().value).toBe('a');
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev().value).toBe('a');
      expect(rev.prev().value).toBe('b');

      // Promote 'd' from probationary into protected MRU head
      cache.get('d');
      rev.reset();
      expect([...rev]).toEqual(['c', 'b', 'a', 'd']);
    });
  });

  describe('SLRUCacheValueIterator & SLRUCacheReverseValueIterator - values() and reverseValues()', () => {
    it('traverses values in both directions with step reuse, pendulum, and reset()', () => {
      const empty = new SLRUCache<string, number>(2);
      expect(empty.values().next()).toEqual({ value: undefined, done: true });
      expect(empty.values().prev()).toEqual({ value: undefined, done: true });
      expect(empty.reverseValues().next()).toEqual({ value: undefined, done: true });
      expect(empty.reverseValues().prev()).toEqual({ value: undefined, done: true });

      const cache = createTwoSegmentCache();
      const fwd = cache.values();
      const s1 = fwd.next();
      expect(s1).toEqual({ value: 10, done: false });
      const s2 = fwd.next();
      expect(s2).toBe(s1);
      expect(s2).toEqual({ value: 20, done: false });
      expect(fwd.next().value).toBe(30);
      expect(fwd.next().value).toBe(40);
      expect(fwd.next()).toEqual({ value: undefined, done: true });
      expect(fwd.prev().value).toBe(40);
      expect(fwd.prev().value).toBe(30);
      expect(fwd.prev().value).toBe(20);
      expect(fwd.prev().value).toBe(10);
      expect(fwd.prev()).toEqual({ value: undefined, done: true });

      const rev = cache.reverseValues();
      const rs1 = rev.next();
      expect(rs1).toEqual({ value: 40, done: false });
      const rs2 = rev.next();
      expect(rs2).toBe(rs1);
      expect(rs2).toEqual({ value: 30, done: false });
      expect(rev.next().value).toBe(20);
      expect(rev.next().value).toBe(10);
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev().value).toBe(10);
      expect(rev.prev().value).toBe(20);
      expect(rev.prev().value).toBe(30);
      expect(rev.prev().value).toBe(40);
      expect(rev.prev()).toEqual({ value: undefined, done: true });

      // Update 'c' in probationary (promotes to protected MRU) and 'b' in protected (moves to MRU)
      cache.set('c', 300);
      cache.set('b', 200);
      fwd.reset();
      expect([...fwd]).toEqual([200, 300, 10, 40]);
      rev.reset();
      expect([...rev]).toEqual([40, 10, 300, 200]);
    });
  });

  describe('Compile-time iterator type contracts', () => {
    it('exposes exact bidirectional iterator signatures', () => {
      const cache = new SLRUCache<string, number>(2);

      expectTypeOf(cache.iterator()).toExtend<IBidirectionalIterator<[string, number]>>();
      expectTypeOf(cache.bidirIter()).toExtend<IBidirectionalIterator<[string, number]>>();
      expectTypeOf(cache.reverseIter()).toExtend<IBidirectionalIterator<[string, number]>>();
      expectTypeOf(cache.keys()).toExtend<IBidirectionalIterator<string>>();
      expectTypeOf(cache.reverseKeys()).toExtend<IBidirectionalIterator<string>>();
      expectTypeOf(cache.values()).toExtend<IBidirectionalIterator<number>>();
      expectTypeOf(cache.reverseValues()).toExtend<IBidirectionalIterator<number>>();
      expectTypeOf(cache[Symbol.iterator]()).toExtend<Iterator<[string, number]>>();
    });
  });
});