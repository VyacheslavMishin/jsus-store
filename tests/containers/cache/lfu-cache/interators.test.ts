import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline
} from '../../../../src';
import type { IBidirectionalIterator } from '../../../../src';
import { LFUCache } from '../../../../src';

function createMultiBucketCache(): LFUCache<string, number> {
  const cache = new LFUCache<string, number>(5);
  cache.set('d', 40).set('c', 30).set('b', 20).set('a', 10);
  // Frequencies & intra-bucket MRU->LRU order:
  // freq=3: [a]
  // freq=2: [c, b]
  // freq=1: [d]
  cache.get('a');
  cache.get('a');
  cache.get('b');
  cache.get('c');
  return cache;
}

describe('LFUCache Iterators', () => {
  describe('LFUCacheEntryIterator - bidirIter(), iterator(), and [Symbol.iterator]()', () => {
    it('exposes Bidirectional kind and handles empty cache boundaries', () => {
      const cache = new LFUCache<string, number>(4);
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

    it('traverses front -> back across frequency buckets reusing step and tuple', () => {
      const cache = createMultiBucketCache();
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
        ['c', 30],
        ['b', 20],
        ['d', 40]
      ]);
      // Traversal must not mutate frequencies
      expect(cache.peekFrequency('a')).toBe(3);
      expect(cache.peekFrequency('c')).toBe(2);
      expect(cache.peekFrequency('b')).toBe(2);
      expect(cache.peekFrequency('d')).toBe(1);
    });

    it('supports pendulum next()/prev() across intra-bucket and cross-bucket boundaries', () => {
      const cache = createMultiBucketCache();
      const it = cache.bidirIter();

      // At head boundary: prev() returns done without moving cursor
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      // Step forward through all 4 elements across 3 buckets: [a] -> [c, b] -> [d]
      expect(it.next().value).toEqual(['a', 10]); // index 1
      expect(it.next().value).toEqual(['c', 30]); // index 2 (bucket 3 -> bucket 2)
      expect(it.next().value).toEqual(['b', 20]); // index 3 (intra-bucket 2)
      expect(it.next().value).toEqual(['d', 40]); // index 4 (bucket 2 -> bucket 1)
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Turn around from tail boundary
      const backD = it.prev();
      expect(backD.done).toBe(false);
      expect(backD.value).toEqual(['d', 40]);
      expect(it.index).toBe(3);

      // Cross-bucket prev: bucket 1 [d] -> bucket 2 tail [b]
      const backB = it.prev();
      expect(backB.value).toEqual(['b', 20]);
      expect(it.index).toBe(2);

      // Intra-bucket prev: [b] -> [c]
      const backC = it.prev();
      expect(backC.value).toEqual(['c', 30]);
      expect(it.index).toBe(1);

      // Pendulum forward/backward across bucket 3 <-> bucket 2 boundary
      expect(it.prev().value).toEqual(['a', 10]);
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      expect(it.next().value).toEqual(['a', 10]);
      expect(it.next().value).toEqual(['c', 30]);
      expect(it.prev().value).toEqual(['c', 30]);
      expect(it.prev().value).toEqual(['a', 10]);
      expect(it.index).toBe(0);
    });

    it('handles single-element cache pendulum and reset() after mutations', () => {
      const cache = new LFUCache<string, number>(3);
      cache.set('only', 7);
      const it = cache.bidirIter();

      expect(it.next().value).toEqual(['only', 7]);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev().value).toEqual(['only', 7]);
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.next().value).toEqual(['only', 7]);

      cache.set('extra', 8).get('extra');
      it.reset();
      expect(it.index).toBe(0);
      expect(it.next().value).toEqual(['extra', 8]);
      expect(it.next().value).toEqual(['only', 7]);
      expect(it.next()).toEqual({ value: undefined, done: true });

      cache.clear();
      it.reset();
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('interoperates with for..of, new Map(), and toLazyPipeline', () => {
      const cache = createMultiBucketCache();

      const entries: [string, number][] = [];
      for (const [k, v] of cache) {
        entries.push([k, v]);
      }
      expect(entries).toEqual([
        ['a', 10],
        ['c', 30],
        ['b', 20],
        ['d', 40]
      ]);

      const asMap = new Map(cache);
      expect([...asMap.entries()]).toEqual(entries);

      const collected = toLazyPipeline(cache)
        .filter(([, v]) => v >= 20)
        .map(([k, v]) => `${k}:${v}`)
        .collect(StdArray<string>);
      expect(collected.toArray()).toEqual(['c:30', 'b:20', 'd:40']);
    });
  });

  describe('LFUCacheReverseEntryIterator - reverseIter()', () => {
    it('handles empty cache and traverses back -> front with pendulum reversals', () => {
      const empty = new LFUCache<string, number>(2);
      const emptyIt = empty.reverseIter();
      expect(emptyIt.kind).toBe(IteratorKind.Bidirectional);
      expect(emptyIt.index).toBe(-1);
      expect(emptyIt.next()).toEqual({ value: undefined, done: true });
      expect(emptyIt.prev()).toEqual({ value: undefined, done: true });

      const cache = createMultiBucketCache();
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
      expect(step2.value).toEqual(['b', 20]);
      expect(it.index).toBe(1);

      expect(it.next().value).toEqual(['c', 30]);
      expect(it.index).toBe(0);
      expect(it.next().value).toEqual(['a', 10]);
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Turn around from head boundary back toward tail
      expect(it.prev().value).toEqual(['a', 10]);
      expect(it.index).toBe(0);
      expect(it.prev().value).toEqual(['c', 30]);
      expect(it.index).toBe(1);
      expect(it.prev().value).toEqual(['b', 20]);
      expect(it.index).toBe(2);
      expect(it.prev().value).toEqual(['d', 40]);
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      // Resume forward from tail boundary
      expect(it.next().value).toEqual(['d', 40]);

      cache.delete('b');
      it.reset();
      expect(it.index).toBe(2);
      cache.delete('b');
      it.reset();
      expect(it.index).toBe(2);
      const afterDelete: string[] = [];
      for (const [k] of it) {
        afterDelete.push(k);
      }
      expect(afterDelete).toEqual(['d', 'c', 'a']);
    });
  });

  describe('LFUCacheKeyIterator & LFUCacheReverseKeyIterator - keys() and reverseKeys()', () => {
    it('traverses keys in both directions with step reuse, pendulum, and reset()', () => {
      const empty = new LFUCache<string, number>(2);
      expect(empty.keys().next()).toEqual({ value: undefined, done: true });
      expect(empty.keys().prev()).toEqual({ value: undefined, done: true });
      expect(empty.reverseKeys().next()).toEqual({ value: undefined, done: true });
      expect(empty.reverseKeys().prev()).toEqual({ value: undefined, done: true });

      const cache = createMultiBucketCache();
      const fwd = cache.keys();
      const s1 = fwd.next();
      expect(s1).toEqual({ value: 'a', done: false });
      const s2 = fwd.next();
      expect(s2).toBe(s1);
      expect(s2).toEqual({ value: 'c', done: false });
      expect(fwd.next().value).toBe('b');
      expect(fwd.next().value).toBe('d');
      expect(fwd.next()).toEqual({ value: undefined, done: true });
      expect(fwd.prev().value).toBe('d');
      expect(fwd.prev().value).toBe('b');
      expect(fwd.prev().value).toBe('c');
      expect(fwd.prev().value).toBe('a');
      expect(fwd.prev()).toEqual({ value: undefined, done: true });

      fwd.reset();
      expect([...fwd]).toEqual(['a', 'c', 'b', 'd']);

      const rev = cache.reverseKeys();
      const rs1 = rev.next();
      expect(rs1).toEqual({ value: 'd', done: false });
      const rs2 = rev.next();
      expect(rs2).toBe(rs1);
      expect(rs2).toEqual({ value: 'b', done: false });
      expect(rev.next().value).toBe('c');
      expect(rev.next().value).toBe('a');
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev().value).toBe('a');
      expect(rev.prev().value).toBe('c');

      cache.get('d'); // d moves from freq=1 to freq=2 (head of bucket 2)
      rev.reset();
      expect([...rev]).toEqual(['b', 'c', 'd', 'a']);
    });
  });

  describe('LFUCacheValueIterator & LFUCacheReverseValueIterator - values() and reverseValues()', () => {
    it('traverses values in both directions with step reuse, pendulum, and reset()', () => {
      const empty = new LFUCache<string, number>(2);
      expect(empty.values().next()).toEqual({ value: undefined, done: true });
      expect(empty.values().prev()).toEqual({ value: undefined, done: true });
      expect(empty.reverseValues().next()).toEqual({ value: undefined, done: true });
      expect(empty.reverseValues().prev()).toEqual({ value: undefined, done: true });

      const cache = createMultiBucketCache();
      const fwd = cache.values();
      const s1 = fwd.next();
      expect(s1).toEqual({ value: 10, done: false });
      const s2 = fwd.next();
      expect(s2).toBe(s1);
      expect(s2).toEqual({ value: 30, done: false });
      expect(fwd.next().value).toBe(20);
      expect(fwd.next().value).toBe(40);
      expect(fwd.next()).toEqual({ value: undefined, done: true });
      expect(fwd.prev().value).toBe(40);
      expect(fwd.prev().value).toBe(20);
      expect(fwd.prev().value).toBe(30);
      expect(fwd.prev().value).toBe(10);
      expect(fwd.prev()).toEqual({ value: undefined, done: true });

      const rev = cache.reverseValues();
      const rs1 = rev.next();
      expect(rs1).toEqual({ value: 40, done: false });
      const rs2 = rev.next();
      expect(rs2).toBe(rs1);
      expect(rs2).toEqual({ value: 20, done: false });
      expect(rev.next().value).toBe(30);
      expect(rev.next().value).toBe(10);
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev().value).toBe(10);
      expect(rev.prev().value).toBe(30);
      expect(rev.prev().value).toBe(20);
      expect(rev.prev().value).toBe(40);
      expect(rev.prev()).toEqual({ value: undefined, done: true });

      cache.set('d', 400); // moves 'd' to freq=2 MRU
      fwd.reset();
      expect([...fwd]).toEqual([10, 400, 30, 20]);
      rev.reset();
      expect([...rev]).toEqual([20, 30, 400, 10]);
    });
  });

  describe('Compile-time iterator type contracts', () => {
    it('exposes exact bidirectional iterator signatures', () => {
      const cache = new LFUCache<string, number>(2);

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