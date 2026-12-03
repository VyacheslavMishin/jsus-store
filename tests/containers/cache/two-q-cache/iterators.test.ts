// tests/containers/cache/two-q-cache/iterators.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline
} from '../../../../src';
import type { IBidirectionalIterator } from '../../../../src';
import { TwoQCache } from '../../../../src';

function createTwoSegmentCache(): TwoQCache<string, number> {
  // capacity=4 -> inCapacity=1, outCapacity=2
  const cache = new TwoQCache<string, number>(4);
  cache.set('a', 1).set('b', 2).set('c', 3).set('d', 4);
  // Evict 'a', 'b' into A1out
  cache.set('e', 5).set('f', 6);
  // Promote 'a', 'b' from A1out into Am (evicting 'c', 'd' into A1out)
  cache.set('a', 10).set('b', 20);
  // Reorder Am to [a, b] and touch 'e' in A1in (FIFO: stays [f, e])
  cache.get('a');
  cache.get('e');
  // Order: Am = [a:10, b:20], A1in = [f:6, e:5], A1out ghosts = [d, c]
  return cache;
}

describe('TwoQCache Iterators', () => {
  describe('TwoQCacheEntryIterator - bidirIter(), iterator(), and [Symbol.iterator]()', () => {
    it('exposes Bidirectional kind and handles empty cache boundaries', () => {
      const cache = new TwoQCache<string, number>(4);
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

    it('traverses front -> back across Am and A1in reusing step and tuple while ignoring ghosts', () => {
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
        ['f', 6],
        ['e', 5]
      ]);

      // Traversal must not mutate Am/A1in order or A1out ghosts
      expect(cache.mainSize).toBe(2);
      expect(cache.inSize).toBe(2);
      expect(cache.ghostSize).toBe(2);
      expect(cache.hasGhost('c')).toBe(true);
      expect(cache.hasGhost('d')).toBe(true);
      expect(cache.toArray()).toEqual(observed);
    });

    it('supports pendulum next()/prev() across intra-segment and Am <-> A1in seam boundaries', () => {
      const cache = createTwoSegmentCache();
      const it = cache.bidirIter();

      // At head boundary: prev() returns done without moving cursor
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      // Step forward through all 4 elements: Am [a, b] -> A1in [f, e]
      expect(it.next().value).toEqual(['a', 10]); // index 1
      expect(it.next().value).toEqual(['b', 20]); // index 2 (seam Am -> A1in)
      expect(it.next().value).toEqual(['f', 6]);  // index 3
      expect(it.next().value).toEqual(['e', 5]);  // index 4
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Turn around from tail boundary
      const backE = it.prev();
      expect(backE.done).toBe(false);
      expect(backE.value).toEqual(['e', 5]);
      expect(it.index).toBe(3);

      // Intra-A1in prev: [e] -> [f]
      const backF = it.prev();
      expect(backF.value).toEqual(['f', 6]);
      expect(it.index).toBe(2);

      // Cross-segment prev: A1in head [f] -> Am tail [b]
      const backB = it.prev();
      expect(backB.value).toEqual(['b', 20]);
      expect(it.index).toBe(1);

      // Pendulum forward/backward across Am <-> A1in seam and head boundary
      expect(it.prev().value).toEqual(['a', 10]);
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      expect(it.next().value).toEqual(['a', 10]);
      expect(it.next().value).toEqual(['b', 20]);
      expect(it.next().value).toEqual(['f', 6]);
      expect(it.prev().value).toEqual(['f', 6]);
      expect(it.prev().value).toEqual(['b', 20]);
      expect(it.prev().value).toEqual(['a', 10]);
      expect(it.index).toBe(0);
    });

    it('handles single-segment (Am-only and A1in-only) pendulum and reset() after mutations', () => {
      // A1in-only single-element cache
      const inOnly = new TwoQCache<string, number>(3);
      inOnly.set('only', 7);
      const inIt = inOnly.bidirIter();

      expect(inIt.next().value).toEqual(['only', 7]);
      expect(inIt.next()).toEqual({ value: undefined, done: true });
      expect(inIt.prev().value).toEqual(['only', 7]);
      expect(inIt.prev()).toEqual({ value: undefined, done: true });
      expect(inIt.next().value).toEqual(['only', 7]);

      inOnly.set('extra', 8);
      inIt.reset();
      expect(inIt.index).toBe(0);
      expect(inIt.next().value).toEqual(['extra', 8]);
      expect(inIt.next().value).toEqual(['only', 7]);
      expect(inIt.next()).toEqual({ value: undefined, done: true });

      inOnly.clear();
      inIt.reset();
      expect(inIt.next()).toEqual({ value: undefined, done: true });

      // Am-only cache (A1in empty)
      const mainOnly = createTwoSegmentCache();
      mainOnly.delete('f');
      mainOnly.delete('e');
      expect(mainOnly.inSize).toBe(0);
      expect(mainOnly.mainSize).toBe(2);

      const mainIt = mainOnly.bidirIter();
      expect(mainIt.prev()).toEqual({ value: undefined, done: true });
      expect(mainIt.next().value).toEqual(['a', 10]);
      expect(mainIt.next().value).toEqual(['b', 20]);
      expect(mainIt.next()).toEqual({ value: undefined, done: true });
      expect(mainIt.prev().value).toEqual(['b', 20]);
      expect(mainIt.prev().value).toEqual(['a', 10]);
      expect(mainIt.prev()).toEqual({ value: undefined, done: true });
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
        ['f', 6],
        ['e', 5]
      ]);

      const asMap = new Map(cache);
      expect([...asMap.entries()]).toEqual(entries);

      const collected = toLazyPipeline(cache)
        .filter(([, v]) => v >= 6)
        .map(([k, v]) => `${k}:${v}`)
        .collect(StdArray<string>);
      expect(collected.toArray()).toEqual(['a:10', 'b:20', 'f:6']);
    });
  });

  describe('TwoQCacheReverseEntryIterator - reverseIter()', () => {
    it('handles empty cache and traverses back -> front with pendulum reversals', () => {
      const empty = new TwoQCache<string, number>(2);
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
      expect(step1.value).toEqual(['e', 5]);
      expect(it.index).toBe(2);
      const sharedPair = step1.value!;

      const step2 = it.next();
      expect(step2).toBe(step1);
      expect(step2.value).toBe(sharedPair);
      expect(step2.value).toEqual(['f', 6]);
      expect(it.index).toBe(1);

      // Crosses seam A1in -> Am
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
      expect(it.prev().value).toEqual(['f', 6]);
      expect(it.index).toBe(2);
      expect(it.prev().value).toEqual(['e', 5]);
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      // Resume forward from tail boundary
      expect(it.next().value).toEqual(['e', 5]);

      cache.delete('f');
      it.reset();
      expect(it.index).toBe(2);
      const afterDelete: string[] = [];
      for (const [k] of it) {
        afterDelete.push(k);
      }
      expect(afterDelete).toEqual(['e', 'b', 'a']);
    });

    it('handles single-segment reverse traversal (Am-only and A1in-only)', () => {
      const mainOnly = createTwoSegmentCache();
      mainOnly.delete('f');
      mainOnly.delete('e');

      const mainRev = mainOnly.reverseIter();
      expect(mainRev.prev()).toEqual({ value: undefined, done: true });
      expect(mainRev.next().value).toEqual(['b', 20]);
      expect(mainRev.next().value).toEqual(['a', 10]);
      expect(mainRev.next()).toEqual({ value: undefined, done: true });
      expect(mainRev.prev().value).toEqual(['a', 10]);
      expect(mainRev.prev().value).toEqual(['b', 20]);
      expect(mainRev.prev()).toEqual({ value: undefined, done: true });

      const inOnly = new TwoQCache<string, number>(3);
      inOnly.set('x', 1).set('y', 2);
      const inRev = inOnly.reverseIter();
      expect(inRev.next().value).toEqual(['x', 1]);
      expect(inRev.next().value).toEqual(['y', 2]);
      expect(inRev.next()).toEqual({ value: undefined, done: true });
      expect(inRev.prev().value).toEqual(['y', 2]);
      expect(inRev.prev().value).toEqual(['x', 1]);
      expect(inRev.prev()).toEqual({ value: undefined, done: true });
    });
  });

  describe('TwoQCacheKeyIterator & TwoQCacheReverseKeyIterator - keys() and reverseKeys()', () => {
    it('traverses keys in both directions with step reuse, pendulum, and reset()', () => {
      const empty = new TwoQCache<string, number>(2);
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
      expect(fwd.next().value).toBe('f');
      expect(fwd.next().value).toBe('e');
      expect(fwd.next()).toEqual({ value: undefined, done: true });
      expect(fwd.prev().value).toBe('e');
      expect(fwd.prev().value).toBe('f');
      expect(fwd.prev().value).toBe('b');
      expect(fwd.prev().value).toBe('a');
      expect(fwd.prev()).toEqual({ value: undefined, done: true });

      fwd.reset();
      expect([...fwd]).toEqual(['a', 'b', 'f', 'e']);

      const rev = cache.reverseKeys();
      const rs1 = rev.next();
      expect(rs1).toEqual({ value: 'e', done: false });
      const rs2 = rev.next();
      expect(rs2).toBe(rs1);
      expect(rs2).toEqual({ value: 'f', done: false });
      expect(rev.next().value).toBe('b');
      expect(rev.next().value).toBe('a');
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev().value).toBe('a');
      expect(rev.prev().value).toBe('b');

      // Touch 'b' in Am -> moves to Am head; touch 'e' in A1in -> stays FIFO
      cache.get('b');
      cache.get('e');
      rev.reset();
      expect([...rev]).toEqual(['e', 'f', 'a', 'b']);
    });
  });

  describe('TwoQCacheValueIterator & TwoQCacheReverseValueIterator - values() and reverseValues()', () => {
    it('traverses values in both directions with step reuse, pendulum, and reset()', () => {
      const empty = new TwoQCache<string, number>(2);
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
      expect(fwd.next().value).toBe(6);
      expect(fwd.next().value).toBe(5);
      expect(fwd.next()).toEqual({ value: undefined, done: true });
      expect(fwd.prev().value).toBe(5);
      expect(fwd.prev().value).toBe(6);
      expect(fwd.prev().value).toBe(20);
      expect(fwd.prev().value).toBe(10);
      expect(fwd.prev()).toEqual({ value: undefined, done: true });

      const rev = cache.reverseValues();
      const rs1 = rev.next();
      expect(rs1).toEqual({ value: 5, done: false });
      const rs2 = rev.next();
      expect(rs2).toBe(rs1);
      expect(rs2).toEqual({ value: 6, done: false });
      expect(rev.next().value).toBe(20);
      expect(rev.next().value).toBe(10);
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev().value).toBe(10);
      expect(rev.prev().value).toBe(20);
      expect(rev.prev().value).toBe(6);
      expect(rev.prev().value).toBe(5);
      expect(rev.prev()).toEqual({ value: undefined, done: true });

      // Update 'e' in A1in (stays FIFO in place) and 'b' in Am (moves to Am head)
      cache.set('e', 50);
      cache.set('b', 200);
      fwd.reset();
      expect([...fwd]).toEqual([200, 10, 6, 50]);
      rev.reset();
      expect([...rev]).toEqual([50, 6, 10, 200]);
    });
  });

  describe('Compile-time iterator type contracts', () => {
    it('exposes exact bidirectional iterator signatures', () => {
      const cache = new TwoQCache<string, number>(2);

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