// tests/containers/prefix/radix-tree/iterators.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline
} from '../../../../src';
import type { IForwardIterator } from '../../../../src';
import { RadixTree } from '../../../../src/containers/prefix/radix-tree';

function createPopulatedRadixTree(): RadixTree<number> {
  const tree = new RadixTree<number>();
  // Insert out of lexicographical order to verify deterministic sorted traversal
  tree.set('zebra', 7);
  tree.set('app', 3);
  tree.set('apple', 4);
  tree.set('a', 1);
  tree.set('apply', 5);
  tree.set('ab', 2);
  tree.set('banana', 6);
  return tree;
}

describe('RadixTree Iterators', () => {
  describe('RadixTreeEntryIterator - iterator(), [Symbol.iterator](), and entriesWithPrefix()', () => {
    it('exposes Forward kind and handles empty tree boundaries', () => {
      const tree = new RadixTree<number>();
      const it = tree.iterator();

      expect(it.kind).toBe(IteratorKind.Forward);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });

      const prefIt = tree.entriesWithPrefix('any');
      expect(prefIt.kind).toBe(IteratorKind.Forward);
      expect(prefIt.next()).toEqual({ value: undefined, done: true });
      expect(prefIt.index).toBe(0);
    });

    it('traverses entries in strict lexicographical UTF-16 order reusing step and tuple', () => {
      const tree = createPopulatedRadixTree();
      const it = tree.iterator();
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
      const tree = new RadixTree<number>();
      tree.set('🚀', 4);
      tree.set('', 0);
      tree.set('a\u0000b', 2);
      tree.set('a', 1);
      tree.set('я', 3);

      const observed: [string, number][] = [];
      for (const [k, v] of tree) {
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

    it('scopes entriesWithPrefix() across exact, mid-edge, split, leaf, and absent prefixes', () => {
      const tree = createPopulatedRadixTree();

      // Empty prefix iterates all entries
      const allObserved: [string, number][] = [];
      for (const [k, v] of tree.entriesWithPrefix('')) {
        allObserved.push([k, v]);
      }
      expect(allObserved).toHaveLength(7);

      // Terminal prefix ('app' itself is in the tree)
      const appObserved: [string, number][] = [];
      for (const [k, v] of tree.entriesWithPrefix('app')) {
        appObserved.push([k, v]);
      }
      expect(appObserved).toEqual([
        ['app', 3],
        ['apple', 4],
        ['apply', 5]
      ]);

      // Non-terminal internal node prefix ('ap' is not a key itself)
      const apObserved: [string, number][] = [];
      for (const [k, v] of tree.entriesWithPrefix('ap')) {
        apObserved.push([k, v]);
      }
      expect(apObserved).toEqual([
        ['app', 3],
        ['apple', 4],
        ['apply', 5]
      ]);

      // Mid-edge prefix landing inside a single compressed leaf edge ('ban' -> 'banana')
      const midLeafObserved: [string, number][] = [];
      for (const [k, v] of tree.entriesWithPrefix('ban')) {
        midLeafObserved.push([k, v]);
      }
      expect(midLeafObserved).toEqual([['banana', 6]]);

      // Mid-edge prefix landing inside a compressed shared internal edge ('http://ex' -> 'http://example.com/*')
      const urlTree = new RadixTree<number>();
      urlTree.set('http://example.com/users', 1);
      urlTree.set('http://example.com/posts', 2);
      urlTree.set('https://other.org', 3);

      const midInternalObserved: [string, number][] = [];
      for (const [k, v] of urlTree.entriesWithPrefix('http://ex')) {
        midInternalObserved.push([k, v]);
      }
      expect(midInternalObserved).toEqual([
        ['http://example.com/posts', 2],
        ['http://example.com/users', 1]
      ]);

      // Leaf exact prefix
      const leafObserved: [string, number][] = [];
      for (const [k, v] of tree.entriesWithPrefix('apple')) {
        leafObserved.push([k, v]);
      }
      expect(leafObserved).toEqual([['apple', 4]]);

      // Absent and mid-edge mismatching prefixes
      const missingIt = tree.entriesWithPrefix('apricot');
      expect(missingIt.next()).toEqual({ value: undefined, done: true });
      expect(missingIt.index).toBe(0);

      const midMismatchIt = urlTree.entriesWithPrefix('http://exX');
      expect(midMismatchIt.next()).toEqual({ value: undefined, done: true });
      expect(midMismatchIt.index).toBe(0);
    });

    it('handles unroll boundaries and long compressed keys (> 64 and > 10,000 chars) without overflow', () => {
      const tree = new RadixTree<number>();
      // Cover 0, 1, 7, 8, 9, 15, 16, 64, 65 and >10,000-char keys
      const boundaryKeys = [
        '',
        'a',
        'b'.repeat(7),
        'c'.repeat(8),
        'd'.repeat(9),
        'e'.repeat(15),
        'f'.repeat(16),
        'g'.repeat(64),
        'h'.repeat(65)
      ];
      for (let i = 0; i < boundaryKeys.length; i++) {
        tree.set(boundaryKeys[i], i);
      }

      const observedBoundary: [string, number][] = [];
      for (const [k, v] of tree) {
        observedBoundary.push([k, v]);
      }
      expect(observedBoundary).toEqual(boundaryKeys.map((k, i) => [k, i]));

      const longPrefix = 'p'.repeat(120);
      const deepKey = `${longPrefix}${'x'.repeat(10_000)}`;
      const deepTree = new RadixTree<number>();
      deepTree.set(longPrefix, 1);
      deepTree.set(deepKey, 2);
      deepTree.set('other', 3);

      const prefixed: [string, number][] = [];
      for (const [k, v] of deepTree.entriesWithPrefix(longPrefix.slice(0, 50))) {
        prefixed.push([k, v]);
      }
      expect(prefixed).toEqual([
        [longPrefix, 1],
        [deepKey, 2]
      ]);

      const all: [string, number][] = [];
      for (const [k, v] of deepTree) {
        all.push([k, v]);
      }
      expect(all).toEqual([
        ['other', 3],
        [longPrefix, 1],
        [deepKey, 2]
      ]);
    });

    it('reflects split, coalesce, deletePrefix, trim(), and clear() after reset()', () => {
      const tree = new RadixTree<number>();
      tree.set('foobar', 1);

      // Anchor lands mid-edge on 'foobar'
      const it = tree.entriesWithPrefix('foo');
      const firstRun: [string, number][] = [];
      for (const [k, v] of it) {
        firstRun.push([k, v]);
      }
      expect(firstRun).toEqual([['foobar', 1]]);
      expect(it.index).toBe(1);

      // Split compressed edge via 'foobaz' and 'foo'
      tree.set('foobaz', 2).set('foo', 3);
      it.reset();
      expect(it.index).toBe(0);
      const afterSplit: [string, number][] = [];
      for (const [k, v] of it) {
        afterSplit.push([k, v]);
      }
      expect(it.index).toBe(3);
      expect(afterSplit).toEqual([
        ['foo', 3],
        ['foobar', 1],
        ['foobaz', 2]
      ]);

      // Coalesce back by deleting 'foo' and 'foobaz', then compact via trim()
      expect(tree.delete('foo')).toBe(true);
      expect(tree.delete('foobaz')).toBe(true);
      tree.trim();

      it.reset();
      const afterCoalesceAndTrim: [string, number][] = [];
      for (const [k, v] of it) {
        afterCoalesceAndTrim.push([k, v]);
      }
      expect(afterCoalesceAndTrim).toEqual([['foobar', 1]]);

      // Delete entire prefix and verify reset yields empty
      tree.deletePrefix('foo');
      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Re-insert after iterator was empty and verify reset picks up new subtree
      tree.set('foox', 9);
      it.reset();
      const restored: [string, number][] = [];
      for (const [k, v] of it) {
        restored.push([k, v]);
      }
      expect(restored).toEqual([['foox', 9]]);

      tree.clear();
      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('interoperates with for..of, new Map(), and toLazyPipeline', () => {
      const tree = createPopulatedRadixTree();

      const mapFromSpread = new Map(tree);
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

      const collected = toLazyPipeline(tree.entriesWithPrefix('a'))
        .filter(([, v]) => v >= 3)
        .map(([k, v]) => `${k}:${v}`)
        .collect(StdArray<string>);
      expect(collected.toArray()).toEqual(['app:3', 'apple:4', 'apply:5']);
    });
  });

  describe('RadixTreeKeyIterator - keys() and keysWithPrefix()', () => {
    it('handles empty tree, step reuse, mid-edge prefix scoping, and reset()', () => {
      const empty = new RadixTree<number>();
      const emptyKeys = empty.keys();
      expect(emptyKeys.kind).toBe(IteratorKind.Forward);
      expect(emptyKeys.index).toBe(0);
      expect(emptyKeys.next()).toEqual({ value: undefined, done: true });
      expect(emptyKeys.index).toBe(0);

      const tree = createPopulatedRadixTree();
      const it = tree.keys();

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

      const prefKeys = tree.keysWithPrefix('ap');
      expect([...prefKeys]).toEqual(['app', 'apple', 'apply']);
      expect(prefKeys.index).toBe(3);

      // Mid-edge prefix over compressed leaf
      expect([...tree.keysWithPrefix('zeb')]).toEqual(['zebra']);

      tree.set('apex', 99);
      prefKeys.reset();
      expect([...prefKeys]).toEqual(['apex', 'app', 'apple', 'apply']);
      expect(prefKeys.index).toBe(4);
    });
  });

  describe('RadixTreeValueIterator - values() and valuesWithPrefix()', () => {
    it('handles empty tree, undefined values, step reuse, mid-edge prefix scoping, and reset()', () => {
      const empty = new RadixTree<number | undefined>();
      const emptyVals = empty.values();
      expect(emptyVals.kind).toBe(IteratorKind.Forward);
      expect(emptyVals.next()).toEqual({ value: undefined, done: true });

      const tree = new RadixTree<number | undefined>();
      tree.set('apricot', 10);
      tree.set('apple', undefined);
      tree.set('apply', 30);
      tree.set('banana', 40);

      // Sorted key order: 'apple' (undefined), 'apply' (30), 'apricot' (10), 'banana' (40)
      const it = tree.values();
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

      const prefVals = tree.valuesWithPrefix('app');
      expect([...prefVals]).toEqual([undefined, 30]);
      expect(prefVals.index).toBe(2);

      // Mid-edge prefix over compressed leaf
      expect([...tree.valuesWithPrefix('ban')]).toEqual([40]);

      tree.set('apple', 99);
      prefVals.reset();
      expect([...prefVals]).toEqual([99, 30]);
      expect(prefVals.index).toBe(2);
    });
  });

  describe('Compile-time iterator type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const tree = new RadixTree<number>();
      const it = tree.iterator();

      // @ts-expect-error RadixTree forward iterator does not expose prev()
      it.prev();
      // @ts-expect-error RadixTree forward iterator does not expose seek()
      it.seek(0);
      // @ts-expect-error RadixTree is forward-only and does not expose bidirIter()
      tree.bidirIter();
      // @ts-expect-error RadixTree is forward-only and does not expose reverseIter()
      tree.reverseIter();
      // @ts-expect-error RadixTree is forward-only and does not expose reverseKeys()
      tree.reverseKeys();
      // @ts-expect-error RadixTree is forward-only and does not expose reverseValues()
      tree.reverseValues();
    };

    it('exposes exact forward iterator signatures', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const tree = new RadixTree<number>();

      expectTypeOf(tree.iterator()).toExtend<
        IForwardIterator<[string, number]>
      >();
      expectTypeOf(tree.keys()).toExtend<IForwardIterator<string>>();
      expectTypeOf(tree.values()).toExtend<IForwardIterator<number>>();
      expectTypeOf(tree.keysWithPrefix('a')).toExtend<
        IForwardIterator<string>
      >();
      expectTypeOf(tree.valuesWithPrefix('a')).toExtend<
        IForwardIterator<number>
      >();
      expectTypeOf(tree.entriesWithPrefix('a')).toExtend<
        IForwardIterator<[string, number]>
      >();
      expectTypeOf(tree[Symbol.iterator]()).toExtend<
        Iterator<[string, number]>
      >();
    });
  });
});