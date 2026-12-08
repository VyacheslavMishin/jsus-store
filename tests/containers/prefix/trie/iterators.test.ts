// tests/containers/prefix/trie/iterators.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline
} from '../../../../src';
import type { IForwardIterator } from '../../../../src';
import { Trie } from '../../../../src';

function createPopulatedTrie(): Trie<number> {
  const trie = new Trie<number>();
  // Insert out of lexicographical order to verify deterministic sorted traversal
  trie.set('zebra', 7);
  trie.set('app', 3);
  trie.set('apple', 4);
  trie.set('a', 1);
  trie.set('apply', 5);
  trie.set('ab', 2);
  trie.set('banana', 6);
  return trie;
}

describe('Trie Iterators', () => {
  describe('TrieEntryIterator - iterator(), [Symbol.iterator](), and entriesWithPrefix()', () => {
    it('exposes Forward kind and handles empty trie boundaries', () => {
      const trie = new Trie<number>();
      const it = trie.iterator();

      expect(it.kind).toBe(IteratorKind.Forward);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });

      const prefIt = trie.entriesWithPrefix('any');
      expect(prefIt.kind).toBe(IteratorKind.Forward);
      expect(prefIt.next()).toEqual({ value: undefined, done: true });
      expect(prefIt.index).toBe(0);
    });

    it('traverses entries in strict lexicographical UTF-16 order reusing step and tuple', () => {
      const trie = createPopulatedTrie();
      const it = trie.iterator();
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

      expect(it.index).toBe(7);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(7);

      expect(observed).toEqual([
        ['a', 1],
        ['ab', 2],
        ['app', 3],
        ['apple', 4],
        ['apply', 5],
        ['banana', 6],
        ['zebra', 7]
      ]);
    });

    it('handles empty string key "", null chars, and surrogate pairs cleanly', () => {
      const trie = new Trie<number>();
      trie.set('🚀', 4);
      trie.set('', 0);
      trie.set('a\u0000b', 2);
      trie.set('a', 1);
      trie.set('я', 3);

      const observed: [string, number][] = [];
      for (const [k, v] of trie) {
        observed.push([k, v]);
      }

      expect(observed).toEqual([
        ['', 0],
        ['a', 1],
        ['a\u0000b', 2],
        ['я', 3],
        ['🚀', 4]
      ]);
    });

    it('scopes entriesWithPrefix() for empty, terminal, non-terminal, leaf, and absent prefixes', () => {
      const trie = createPopulatedTrie();

      // Empty prefix iterates all entries
      const allObserved: [string, number][] = [];
      for (const [k, v] of trie.entriesWithPrefix('')) {
        allObserved.push([k, v]);
      }
      expect(allObserved).toHaveLength(7);

      // Terminal prefix ('app' itself is in the trie)
      const appObserved: [string, number][] = [];
      for (const [k, v] of trie.entriesWithPrefix('app')) {
        appObserved.push([k, v]);
      }
      expect(appObserved).toEqual([
        ['app', 3],
        ['apple', 4],
        ['apply', 5]
      ]);

      // Non-terminal internal node prefix ('ap' is not a key itself)
      const apObserved: [string, number][] = [];
      for (const [k, v] of trie.entriesWithPrefix('ap')) {
        apObserved.push([k, v]);
      }
      expect(apObserved).toEqual([
        ['app', 3],
        ['apple', 4],
        ['apply', 5]
      ]);

      // Leaf prefix
      const leafObserved: [string, number][] = [];
      for (const [k, v] of trie.entriesWithPrefix('apple')) {
        leafObserved.push([k, v]);
      }
      expect(leafObserved).toEqual([['apple', 4]]);

      // Absent prefix
      const missingIt = trie.entriesWithPrefix('apricot');
      expect(missingIt.next()).toEqual({ value: undefined, done: true });
      expect(missingIt.index).toBe(0);
    });

    it('handles long keys (> 64 and > 4096 chars) without buffer overflow or call-stack issues', () => {
      const longPrefix = 'p'.repeat(120);
      const deepKey = `${longPrefix}${'x'.repeat(10_000)}`;
      const trie = new Trie<number>();
      trie.set(longPrefix, 1);
      trie.set(deepKey, 2);
      trie.set('other', 3);

      const prefixed: [string, number][] = [];
      for (const [k, v] of trie.entriesWithPrefix(longPrefix)) {
        prefixed.push([k, v]);
      }
      expect(prefixed).toEqual([
        [longPrefix, 1],
        [deepKey, 2]
      ]);

      const all: [string, number][] = [];
      for (const [k, v] of trie) {
        all.push([k, v]);
      }
      expect(all).toEqual([
        ['other', 3],
        [longPrefix, 1],
        [deepKey, 2]
      ]);
    });

    it('reflects set(), delete(), deletePrefix(), and clear() after reset()', () => {
      const trie = new Trie<number>();
      trie.set('x', 1).set('xy', 2);

      const it = trie.entriesWithPrefix('x');
      expect(it.next().done).toBe(false);
      expect(it.next().done).toBe(false);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(2);

      // Mutate trie: delete 'x', add 'xz'
      trie.delete('x');
      trie.set('xz', 3);

      it.reset();
      expect(it.index).toBe(0);
      const afterMutate: [string, number][] = [];
      for (const [k, v] of it) {
        afterMutate.push([k, v]);
      }
      expect(it.index).toBe(2);
      expect(afterMutate).toEqual([
        ['xy', 2],
        ['xz', 3]
      ]);

      // Delete entire prefix and verify reset yields empty
      trie.deletePrefix('x');
      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Re-insert after iterator was empty and verify reset picks up new subtree
      trie.set('xyz', 9);
      it.reset();
      const restored: [string, number][] = [];
      for (const [k, v] of it) {
        restored.push([k, v]);
      }
      expect(restored).toEqual([['xyz', 9]]);

      trie.clear();
      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('interoperates with for..of, new Map(), and toLazyPipeline', () => {
      const trie = createPopulatedTrie();

      const mapFromSpread = new Map(trie);
      expect(mapFromSpread).toEqual(
        new Map([
          ['a', 1],
          ['ab', 2],
          ['app', 3],
          ['apple', 4],
          ['apply', 5],
          ['banana', 6],
          ['zebra', 7]
        ])
      );

      const collected = toLazyPipeline(trie.entriesWithPrefix('a'))
        .filter(([, v]) => v >= 3)
        .map(([k, v]) => `${k}:${v}`)
        .collect(StdArray<string>);
      expect(collected.toArray()).toEqual(['app:3', 'apple:4', 'apply:5']);
    });
  });

  describe('TrieKeyIterator - keys() and keysWithPrefix()', () => {
    it('handles empty trie, step reuse, prefix scoping, and reset()', () => {
      const empty = new Trie<number>();
      const emptyKeys = empty.keys();
      expect(emptyKeys.kind).toBe(IteratorKind.Forward);
      expect(emptyKeys.index).toBe(0);
      expect(emptyKeys.next()).toEqual({ value: undefined, done: true });
      expect(emptyKeys.index).toBe(0);

      const trie = createPopulatedTrie();
      const it = trie.keys();

      const s1 = it.next();
      expect(s1.done).toBe(false);
      expect(s1.value).toBe('a');
      expect(it.index).toBe(1);

      const s2 = it.next();
      expect(s2.done).toBe(false);
      expect(s2).toBe(s1);
      expect(s2.value).toBe('ab');
      expect(it.index).toBe(2);

      it.reset();
      expect(it.index).toBe(0);
      expect([...it]).toEqual([
        'a',
        'ab',
        'app',
        'apple',
        'apply',
        'banana',
        'zebra'
      ]);
      expect(it.index).toBe(7);

      const prefKeys = trie.keysWithPrefix('ap');
      expect([...prefKeys]).toEqual(['app', 'apple', 'apply']);
      expect(prefKeys.index).toBe(3);

      trie.set('apex', 99);
      prefKeys.reset();
      expect([...prefKeys]).toEqual(['apex', 'app', 'apple', 'apply']);
      expect(prefKeys.index).toBe(4);
    });
  });

  describe('TrieValueIterator - values() and valuesWithPrefix()', () => {
    it('handles empty trie, undefined values, step reuse, prefix scoping, and reset()', () => {
      const empty = new Trie<number | undefined>();
      const emptyVals = empty.values();
      expect(emptyVals.kind).toBe(IteratorKind.Forward);
      expect(emptyVals.next()).toEqual({ value: undefined, done: true });

      const trie = new Trie<number | undefined>();
      trie.set('apricot', 10);
      trie.set('apple', undefined);
      trie.set('apply', 30);
      trie.set('banana', 40);

      // Sorted key order: 'apple' (undefined), 'apply' (30), 'apricot' (10), 'banana' (40)
      const it = trie.values();
      const s1 = it.next();
      expect(s1.done).toBe(false);
      expect(s1.value).toBeUndefined();

      const s2 = it.next();
      expect(s2).toBe(s1);
      expect(s2.value).toBe(30);

      const s3 = it.next();
      expect(s3).toBe(s1);
      expect(s3.value).toBe(10);

      const s4 = it.next();
      expect(s4).toBe(s1);
      expect(s4.value).toBe(40);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(4);

      const prefVals = trie.valuesWithPrefix('app');
      expect([...prefVals]).toEqual([undefined, 30]);
      expect(prefVals.index).toBe(2);

      trie.set('apple', 99);
      prefVals.reset();
      expect([...prefVals]).toEqual([99, 30]);
      expect(prefVals.index).toBe(2);
    });
  });

  describe('Compile-time iterator type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const trie = new Trie<number>();
      const it = trie.iterator();

      // @ts-expect-error Trie forward iterator does not expose prev()
      it.prev();
      // @ts-expect-error Trie forward iterator does not expose seek()
      it.seek(0);
      // @ts-expect-error Trie is forward-only and does not expose bidirIter()
      trie.bidirIter();
      // @ts-expect-error Trie is forward-only and does not expose reverseIter()
      trie.reverseIter();
      // @ts-expect-error Trie is forward-only and does not expose reverseKeys()
      trie.reverseKeys();
      // @ts-expect-error Trie is forward-only and does not expose reverseValues()
      trie.reverseValues();
    };

    it('exposes exact forward iterator signatures', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const trie = new Trie<number>();

      expectTypeOf(trie.iterator()).toExtend<IForwardIterator<[string, number]>>();
      expectTypeOf(trie.keys()).toExtend<IForwardIterator<string>>();
      expectTypeOf(trie.values()).toExtend<IForwardIterator<number>>();
      expectTypeOf(trie.keysWithPrefix('a')).toExtend<IForwardIterator<string>>();
      expectTypeOf(trie.valuesWithPrefix('a')).toExtend<IForwardIterator<number>>();
      expectTypeOf(trie.entriesWithPrefix('a')).toExtend<
        IForwardIterator<[string, number]>
      >();
      expectTypeOf(trie[Symbol.iterator]()).toExtend<Iterator<[string, number]>>();
    });
  });
});