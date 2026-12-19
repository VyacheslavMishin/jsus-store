// tests/containers/prefix/trie/trie.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../../src/errors';
import type { IExtendable } from '../../../../src';
import { Trie } from '../../../../src/containers/prefix/trie';
import type {
  IPrefixMap,
  IReadonlyPrefixMap,
  ITrie,
  ITrieOptions
} from '../../../../src/containers/prefix/trie';

function assertTrieInvariants(
  trie: Trie<number>,
  oracle: Map<string, number>
): void {
  expect(trie.size).toBe(oracle.size);
  expect(trie.isEmpty).toBe(oracle.size === 0);

  if (oracle.size === 0) {
    expect(trie.nodeCount).toBe(0);
    expect(trie.hasPrefix('')).toBe(false);
    expect(trie.countWithPrefix('')).toBe(0);
    expect(trie.toArray()).toEqual([]);
    expect(trie.toMap().size).toBe(0);
    return;
  }

  let maxPossibleNodes = 1;
  for (const [k] of oracle) {
    maxPossibleNodes += k.length;
  }
  expect(trie.nodeCount).toBeGreaterThanOrEqual(1);
  expect(trie.nodeCount).toBeLessThanOrEqual(maxPossibleNodes);

  const snapshot = trie.toArray();
  expect(snapshot.length).toBe(oracle.size);

  for (let i = 0; i < snapshot.length; i++) {
    const [k, v] = snapshot[i];
    if (i > 0) {
      expect(snapshot[i - 1][0] < k).toBe(true);
    }
    expect(oracle.has(k)).toBe(true);
    expect(v).toBe(oracle.get(k));
    expect(trie.has(k)).toBe(true);
    expect(trie.get(k)).toBe(v);
  }

  expect(trie.toMap()).toEqual(oracle);
  expect(trie.hasPrefix('')).toBe(true);
  expect(trie.countWithPrefix('')).toBe(oracle.size);

  const probePrefixes = new Set<string>(['', 'a', 'ab', 'b', 'c', 'z']);
  for (const [k] of oracle) {
    if (k.length > 0) {
      probePrefixes.add(k.slice(0, 1));
      probePrefixes.add(k.slice(0, Math.min(2, k.length)));
      probePrefixes.add(k);
    }
  }

  for (const prefix of probePrefixes) {
    const expectedKeys: string[] = [];
    for (const [k] of oracle) {
      if (k.startsWith(prefix)) {
        expectedKeys.push(k);
      }
    }
    expectedKeys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    expect(trie.hasPrefix(prefix)).toBe(expectedKeys.length > 0);
    expect(trie.countWithPrefix(prefix)).toBe(expectedKeys.length);
    expect([...trie.keysWithPrefix(prefix)]).toEqual(expectedKeys);
  }
}

describe('Trie', () => {
  describe('Initialization, option validation, factories, and type guards', () => {
    it('initializes empty trie with default options', () => {
      const trie = new Trie<number>();

      expect(trie.size).toBe(0);
      expect(trie.isEmpty).toBe(true);
      expect(trie.nodeCount).toBe(0);
      expect(trie.has('missing')).toBe(false);
      expect(trie.has('')).toBe(false);
      expect(trie.get('missing')).toBeUndefined();
      expect(trie.hasPrefix('')).toBe(false);
      expect(trie.hasPrefix('a')).toBe(false);
      expect(trie.countWithPrefix('')).toBe(0);
      expect(trie.countWithPrefix('a')).toBe(0);
      expect(trie.longestPrefixOf('abc')).toBeUndefined();
      expect(trie.longestPrefixValueOf('abc')).toBeUndefined();
      expect(trie.longestPrefixEntryOf('abc')).toBeUndefined();
      expect(trie.shortestPrefixOf('abc')).toBeUndefined();
      expect(trie.delete('missing')).toBe(false);
      expect(trie.deletePrefix('a')).toBe(0);
      expect(trie.deletePrefix('')).toBe(0);
      expect(trie.toArray()).toEqual([]);
      expect(trie.toMap().size).toBe(0);
      expect(trie.toJSON()).toEqual([]);
      expect(trie.valueOf()).toEqual([]);
      expect(trie.toString()).toBe('Trie(0) {}');
      expect(Object.prototype.toString.call(trie)).toBe('[object Trie]');
    });

    it('validates initialCapacity strictly', () => {
      expect(() => new Trie({ initialCapacity: -1 })).toThrow(StdError);
      expect(() => new Trie({ initialCapacity: 1.5 })).toThrow(StdError);
      expect(() => new Trie({ initialCapacity: Number.NaN })).toThrow(StdError);
      expect(
        () => new Trie({ initialCapacity: Number.POSITIVE_INFINITY })
      ).toThrow(StdError);
      expect(() => new Trie({ initialCapacity: 0x40000000 })).toThrow(StdError);
      expect(
        () => new Trie({ initialCapacity: '16' as unknown as number })
      ).toThrow(StdError);

      const zeroCap = new Trie<number>({ initialCapacity: 0 });
      expect(zeroCap.size).toBe(0);
      expect(zeroCap.nodeCount).toBe(0);

      const prealloc = new Trie<number>({ initialCapacity: 32 });
      expect(prealloc.size).toBe(0);
      expect(prealloc.nodeCount).toBe(0);
      prealloc.set('abc', 1);
      expect(prealloc.nodeCount).toBe(4);
    });

    it('accepts initial entries in constructor and Trie.from()', () => {
      const opts: ITrieOptions = { initialCapacity: 16 };
      const source: [string, number][] = [
        ['beta', 2],
        ['alpha', 1],
        ['beta', 20]
      ];

      const fromCtor = new Trie<number>(opts, source);
      expect(fromCtor.size).toBe(2);
      expect(fromCtor.toArray()).toEqual([
        ['alpha', 1],
        ['beta', 20]
      ]);

      // Trie.from(existing) without options clones cleanly
      const clonedViaFrom = Trie.from(fromCtor);
      expect(clonedViaFrom).not.toBe(fromCtor);
      expect(clonedViaFrom.toArray()).toEqual(fromCtor.toArray());

      // Trie.from(existing, options) constructs with new options
      const rebuilt = Trie.from(fromCtor, { initialCapacity: 64 });
      expect(rebuilt).not.toBe(fromCtor);
      expect(rebuilt.toArray()).toEqual(fromCtor.toArray());

      // Trie.from(iterable)
      const fromIterable = Trie.from([
        ['z', 9],
        ['a', 1]
      ]);
      expect(fromIterable.toArray()).toEqual([
        ['a', 1],
        ['z', 9]
      ]);
    });

    it('identifies instances via isTrie() and formats strings/JSON/inspect', () => {
      const trie = new Trie<string | number>();
      expect(trie.toString()).toBe('Trie(0) {}');

      trie.set('b', 42).set('a', 'hello');
      expect(trie.toString()).toBe("Trie(2) { 'a' => 'hello', 'b' => 42 }");

      const inspectFn = (trie as unknown as Record<symbol, () => string>)[
        Symbol.for('nodejs.util.inspect.custom')
        ];
      expect(inspectFn.call(trie)).toBe(trie.toString());
      expect(trie.toJSON()).toEqual(trie.toArray());
      expect(trie.valueOf()).toEqual(trie.toArray());

      expect(Trie.isTrie(trie)).toBe(true);
      expect(Trie.isTrie(null)).toBe(false);
      expect(Trie.isTrie(undefined)).toBe(false);
      expect(Trie.isTrie(123)).toBe(false);
      expect(Trie.isTrie('trie')).toBe(false);
      expect(Trie.isTrie([])).toBe(false);
      expect(Trie.isTrie(new Map())).toBe(false);
      expect(Trie.isTrie({})).toBe(false);
      expect(Trie.isTrie({ _isTrie: false })).toBe(false);
    });
  });

  describe('Core CRUD, empty key "", Unicode, prototype-safe keys, and eager pruning', () => {
    it('supports fluent set(), overwrites without growing nodes, and distinguishes undefined values', () => {
      const trie = new Trie<number | undefined>();
      expect(trie.set('apple', 1).set('app', undefined)).toBe(trie);

      expect(trie.size).toBe(2);
      expect(trie.nodeCount).toBe(6); // root + a + p + p + l + e

      expect(trie.has('app')).toBe(true);
      expect(trie.get('app')).toBeUndefined();
      expect(trie.longestPrefixOf('applex')).toBe('apple');
      expect(trie.longestPrefixOf('appx')).toBe('app');
      expect(trie.longestPrefixValueOf('appx')).toBeUndefined();
      expect(trie.longestPrefixEntryOf('appx')).toEqual(['app', undefined]);

      // Overwrite existing key does not allocate extra nodes
      trie.set('apple', 100);
      expect(trie.size).toBe(2);
      expect(trie.nodeCount).toBe(6);
      expect(trie.get('apple')).toBe(100);

      expect(trie.delete('app')).toBe(true);
      expect(trie.delete('app')).toBe(false);
      expect(trie.has('app')).toBe(false);
      expect(trie.size).toBe(1);
      expect(trie.nodeCount).toBe(6);
    });

    it('handles empty string key "" independently from descendant keys', () => {
      const trie = new Trie<number>();
      trie.set('', 100);

      expect(trie.size).toBe(1);
      expect(trie.nodeCount).toBe(1);
      expect(trie.has('')).toBe(true);
      expect(trie.get('')).toBe(100);
      expect(trie.hasPrefix('')).toBe(true);
      expect(trie.countWithPrefix('')).toBe(1);
      expect(trie.longestPrefixOf('')).toBe('');
      expect(trie.longestPrefixOf('xyz')).toBe('');
      expect(trie.longestPrefixValueOf('xyz')).toBe(100);
      expect(trie.longestPrefixEntryOf('xyz')).toEqual(['', 100]);
      expect(trie.shortestPrefixOf('xyz')).toBe('');

      // Add child while "" exists
      trie.set('ab', 200);
      expect(trie.size).toBe(2);
      expect(trie.nodeCount).toBe(3);

      // Delete "" preserves 'ab'
      expect(trie.delete('')).toBe(true);
      expect(trie.has('')).toBe(false);
      expect(trie.get('')).toBeUndefined();
      expect(trie.size).toBe(1);
      expect(trie.nodeCount).toBe(3);
      expect(trie.get('ab')).toBe(200);

      // Re-insert "" then delete 'ab' preserves root as terminal
      trie.set('', 300);
      expect(trie.delete('ab')).toBe(true);
      expect(trie.size).toBe(1);
      expect(trie.nodeCount).toBe(1);
      expect(trie.get('')).toBe(300);

      // Delete "" when it is the last key releases root
      expect(trie.delete('')).toBe(true);
      expect(trie.size).toBe(0);
      expect(trie.nodeCount).toBe(0);
    });

    it('maintains sorted sibling chains across head/middle/tail inserts and deletes', () => {
      const trie = new Trie<number>();

      // Insert middle, head, tail, and between-middle siblings at root level
      trie.set('m', 1);
      trie.set('z', 2);
      trie.set('a', 3);
      trie.set('f', 4);
      trie.set('t', 5);

      expect([...trie.keys()]).toEqual(['a', 'f', 'm', 't', 'z']);

      // Unlink middle ('m'), head ('a'), tail ('z')
      expect(trie.delete('m')).toBe(true);
      expect(trie.delete('a')).toBe(true);
      expect(trie.delete('z')).toBe(true);
      expect([...trie.keys()]).toEqual(['f', 't']);
      expect(trie.nodeCount).toBe(3); // root + 'f' + 't'

      expect(trie.delete('f')).toBe(true);
      expect(trie.delete('t')).toBe(true);
      expect(trie.nodeCount).toBe(0);
    });

    it('eagerly prunes orphaned chains on delete() and keeps shared prefixes intact', () => {
      const trie = new Trie<number>();
      trie.set('a', 1).set('ab', 2).set('abcd', 3);
      expect(trie.nodeCount).toBe(5); // root + a + b + c + d

      // Delete middle terminal 'ab': no nodes pruned because 'abcd' depends on 'b'
      expect(trie.delete('ab')).toBe(true);
      expect(trie.size).toBe(2);
      expect(trie.nodeCount).toBe(5);

      // Delete leaf 'abcd': prunes 'd', 'c', and now-nonterminal 'b' back to 'a'
      expect(trie.delete('abcd')).toBe(true);
      expect(trie.size).toBe(1);
      expect(trie.nodeCount).toBe(2); // root + a
      expect(trie.get('a')).toBe(1);

      // Delete 'a': prunes 'a' and root
      expect(trie.delete('a')).toBe(true);
      expect(trie.size).toBe(0);
      expect(trie.nodeCount).toBe(0);
    });

    it('handles null characters, surrogate pairs, prototype-named keys, and deep keys', () => {
      const trie = new Trie<number>();
      trie.set('__proto__', 1);
      trie.set('constructor', 2);
      trie.set('toString', 3);
      trie.set('a\u0000b', 4);
      trie.set('a\u0000', 5);
      trie.set('🚀', 6);
      trie.set('👨‍👩‍👧‍👦', 7);
      trie.set('привет', 8);

      expect(trie.size).toBe(8);
      expect(trie.get('__proto__')).toBe(1);
      expect(trie.get('constructor')).toBe(2);
      expect(trie.get('toString')).toBe(3);
      expect(trie.get('a\u0000b')).toBe(4);
      expect(trie.get('a\u0000')).toBe(5);
      expect(trie.get('🚀')).toBe(6);
      expect(trie.get('👨‍👩‍👧‍👦')).toBe(7);
      expect(trie.get('привет')).toBe(8);

      // Verify very deep keys (10,000 chars) do not overflow JS call stack on set/get/delete/deletePrefix
      const deepA = `deep-${'x'.repeat(10_000)}-a`;
      const deepB = `deep-${'x'.repeat(10_000)}-b`;
      trie.set(deepA, 100).set(deepB, 200);
      expect(trie.get(deepA)).toBe(100);
      expect(trie.get(deepB)).toBe(200);
      expect(trie.deletePrefix('deep-')).toBe(2);
      expect(trie.has(deepA)).toBe(false);
      expect(trie.has(deepB)).toBe(false);
      expect(trie.size).toBe(8);
    });
  });

  describe('Prefix queries: hasPrefix, countWithPrefix, deletePrefix, longestPrefix*, shortestPrefixOf', () => {
    it('evaluates longestPrefix* and shortestPrefixOf accurately', () => {
      const trie = new Trie<string>();
      trie.set('a', 'val-a');
      trie.set('abc', 'val-abc');
      trie.set('abcdef', 'val-abcdef');

      expect(trie.longestPrefixOf('')).toBeUndefined();
      expect(trie.longestPrefixOf('z')).toBeUndefined();
      expect(trie.longestPrefixValueOf('z')).toBeUndefined();
      expect(trie.longestPrefixEntryOf('z')).toBeUndefined();
      expect(trie.shortestPrefixOf('z')).toBeUndefined();

      expect(trie.longestPrefixOf('ab')).toBe('a');
      expect(trie.longestPrefixValueOf('ab')).toBe('val-a');
      expect(trie.longestPrefixEntryOf('ab')).toEqual(['a', 'val-a']);
      expect(trie.shortestPrefixOf('ab')).toBe('a');

      expect(trie.longestPrefixOf('abcde')).toBe('abc');
      expect(trie.longestPrefixValueOf('abcde')).toBe('val-abc');
      expect(trie.longestPrefixEntryOf('abcde')).toEqual(['abc', 'val-abc']);
      expect(trie.shortestPrefixOf('abcde')).toBe('a');

      // Exact full match returns input without extra slicing
      expect(trie.longestPrefixOf('abcdef')).toBe('abcdef');
      expect(trie.longestPrefixValueOf('abcdef')).toBe('val-abcdef');
      expect(trie.longestPrefixEntryOf('abcdef')).toEqual([
        'abcdef',
        'val-abcdef'
      ]);
      expect(trie.shortestPrefixOf('abcdef')).toBe('a');

      expect(trie.longestPrefixOf('abcdefghi')).toBe('abcdef');

      // Adding "" changes shortestPrefixOf for any input and acts as fallback for longestPrefix*
      trie.set('', 'val-root');
      expect(trie.shortestPrefixOf('abcdef')).toBe('');
      expect(trie.shortestPrefixOf('zzz')).toBe('');
      expect(trie.longestPrefixOf('zzz')).toBe('');
      expect(trie.longestPrefixValueOf('zzz')).toBe('val-root');
      expect(trie.longestPrefixEntryOf('zzz')).toEqual(['', 'val-root']);
    });

    it('deletes subtrees cleanly via deletePrefix() and prunes orphaned ancestors', () => {
      const trie = new Trie<number>();
      trie.set('a', 1);
      trie.set('app', 2);
      trie.set('apple', 3);
      trie.set('apply', 4);
      trie.set('xyz1', 5);
      trie.set('xyz2', 6);

      expect(trie.deletePrefix('missing')).toBe(0);
      expect(trie.countWithPrefix('ap')).toBe(3);

      // Delete non-terminal prefix 'ap': preserves 'a' and 'xyz*'
      expect(trie.deletePrefix('ap')).toBe(3);
      expect(trie.size).toBe(3);
      expect(trie.has('a')).toBe(true);
      expect(trie.has('app')).toBe(false);
      expect(trie.has('apple')).toBe(false);
      expect(trie.has('apply')).toBe(false);
      expect(trie.countWithPrefix('a')).toBe(1);
      expect(trie.countWithPrefix('ap')).toBe(0);

      // Delete prefix 'xyz' whose ancestors 'x' -> 'y' become empty and must be pruned!
      expect(trie.deletePrefix('xyz')).toBe(2);
      expect(trie.size).toBe(1);
      expect(trie.nodeCount).toBe(2); // only root + 'a' remain!
      expect(trie.hasPrefix('x')).toBe(false);

      // deletePrefix('') clears entire trie
      trie.set('b', 7).set('c', 8);
      expect(trie.deletePrefix('')).toBe(3);
      expect(trie.size).toBe(0);
      expect(trie.nodeCount).toBe(0);
    });
  });

  describe('Arena growth, freeList reuse, clear(), trim(), clone(), copyFrom(), extend()', () => {
    it('grows dynamically, reuses freeList slots, and compacts fragmented arena on trim()', () => {
      const trie = new Trie<number>();

      // Insert 100 distinct keys to force multiple buffer doublings (16 -> 32 -> 64 -> 128+)
      for (let i = 0; i < 100; i++) {
        trie.set(`key-${String(i).padStart(3, '0')}`, i);
      }
      expect(trie.size).toBe(100);

      // Delete 85 keys to fragment arena with freeList slots
      for (let i = 0; i < 85; i++) {
        expect(trie.delete(`key-${String(i).padStart(3, '0')}`)).toBe(true);
      }
      expect(trie.size).toBe(15);

      // Insert 10 new keys reusing freeList slots
      for (let i = 0; i < 10; i++) {
        trie.set(`new-${i}`, i * 10);
      }
      expect(trie.size).toBe(25);

      const beforeTrimNodes = trie.nodeCount;
      const beforeTrimArr = trie.toArray();

      // Compact arena via trim() (freeCount > 0 path)
      expect(trie.trim()).toBe(trie);
      expect(trie.size).toBe(25);
      expect(trie.nodeCount).toBe(beforeTrimNodes);
      expect(trie.toArray()).toEqual(beforeTrimArr);

      // Verify prefix counts and lookups still work identically after compaction
      expect(trie.countWithPrefix('key-')).toBe(15);
      expect(trie.countWithPrefix('new-')).toBe(10);
      expect(trie.get('key-099')).toBe(99);
      expect(trie.get('new-9')).toBe(90);

      // Trim when freeCount === 0 and bumpEnd < bufferCapacity (preallocated excess)
      const prealloc = new Trie<number>({ initialCapacity: 128 });
      prealloc.set('hi', 1);
      expect(prealloc.trim()).toBe(prealloc);
      expect(prealloc.get('hi')).toBe(1);
      expect(prealloc.nodeCount).toBe(3);

      // Clear + trim to empty, then re-grow cleanly
      expect(trie.clear()).toBe(trie);
      expect(trie.size).toBe(0);
      expect(trie.nodeCount).toBe(0);
      expect(trie.trim()).toBe(trie);
      expect(trie.trim()).toBe(trie); // idempotent when already at 0 capacity

      trie.set('reborn', 777);
      expect(trie.size).toBe(1);
      expect(trie.get('reborn')).toBe(777);
    });

    it('clone(), copyFrom(), extend(), and toArray() maintain strict structural isolation', () => {
      const origin = new Trie<number>();
      origin.extend([
        ['alpha', 1],
        ['beta', 2],
        ['gamma', 3],
        ['delta', 4]
      ]);

      // Create holes in origin to test fragmented clone() and copyFrom()
      origin.delete('beta');

      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      expect(cloned.size).toBe(3);
      expect(cloned.nodeCount).toBe(origin.nodeCount);
      expect(cloned.toArray()).toEqual(origin.toArray());

      // Mutating clone does not affect origin
      cloned.set('epsilon', 5).delete('alpha');
      expect(origin.has('alpha')).toBe(true);
      expect(origin.has('epsilon')).toBe(false);
      expect(origin.size).toBe(3);

      // Self copyFrom returns this
      expect(origin.copyFrom(origin)).toBe(origin);

      // copyFrom fragmented source into preallocated larger dst (0-alloc path) without mutating source
      const dstLarge = new Trie<number>({ initialCapacity: 64 });
      dstLarge.set('stale', 999);
      expect(dstLarge.copyFrom(origin)).toBe(dstLarge);
      expect(dstLarge.has('stale')).toBe(false);
      expect(dstLarge.toArray()).toEqual(origin.toArray());
      expect(origin.toArray()).toEqual([
        ['alpha', 1],
        ['delta', 4],
        ['gamma', 3]
      ]);

      // copyFrom dense source (freeCount === 0 fast path)
      const dense = new Trie<number>();
      dense.set('one', 1).set('two', 2);
      expect(dstLarge.copyFrom(dense)).toBe(dstLarge);
      expect(dstLarge.toArray()).toEqual([
        ['one', 1],
        ['two', 2]
      ]);

      // copyFrom empty source
      const empty = new Trie<number>();
      expect(dstLarge.copyFrom(empty)).toBe(dstLarge);
      expect(dstLarge.size).toBe(0);
      expect(dstLarge.nodeCount).toBe(0);

      // Invalid copyFrom source
      expect(() =>
        dstLarge.copyFrom({} as unknown as Trie<number>)
      ).toThrow(StdError);

      // toArray() tuple isolation
      const arr = dense.toArray();
      arr[0][1] = 9999;
      expect(dense.get('one')).toBe(1);
    });
  });

  describe('Randomized reference oracle churn', () => {
    it('matches reference Map oracle across 1,200 mixed operations including trim and clone/copyFrom', () => {
      const trie = new Trie<number>();
      const oracle = new Map<string, number>();

      const alphabet = ['a', 'b', 'c', 'd', 'e'];
      let seed = 0x9e3779b9;
      const nextRand = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed;
      };

      const genKey = (maxLen = 5): string => {
        const len = nextRand() % (maxLen + 1);
        let s = '';
        for (let i = 0; i < len; i++) {
          s += alphabet[nextRand() % alphabet.length];
        }
        return s;
      };

      const oracleLongestPrefix = (input: string): string | undefined => {
        for (let len = input.length; len >= 0; len--) {
          const candidate = len === input.length ? input : input.slice(0, len);
          if (oracle.has(candidate)) {
            return candidate;
          }
        }
        return undefined;
      };

      const oracleShortestPrefix = (input: string): string | undefined => {
        for (let len = 0; len <= input.length; len++) {
          const candidate = len === input.length ? input : input.slice(0, len);
          if (oracle.has(candidate)) {
            return candidate;
          }
        }
        return undefined;
      };

      for (let step = 0; step < 1200; step++) {
        const op = nextRand() % 12;
        const key = genKey(5);

        if (op <= 3) {
          // set
          const val = nextRand() % 10_000;
          trie.set(key, val);
          oracle.set(key, val);
        } else if (op <= 5) {
          // get & has
          expect(trie.has(key)).toBe(oracle.has(key));
          expect(trie.get(key)).toBe(oracle.get(key));
        } else if (op <= 7) {
          // delete
          const actual = trie.delete(key);
          const expected = oracle.delete(key);
          expect(actual).toBe(expected);
        } else if (op === 8) {
          // prefix matching
          const input = genKey(7);
          const expLongest = oracleLongestPrefix(input);
          const expShortest = oracleShortestPrefix(input);
          expect(trie.longestPrefixOf(input)).toBe(expLongest);
          expect(trie.longestPrefixValueOf(input)).toBe(
            expLongest === undefined ? undefined : oracle.get(expLongest)
          );
          expect(trie.longestPrefixEntryOf(input)).toEqual(
            expLongest === undefined
              ? undefined
              : [expLongest, oracle.get(expLongest)!]
          );
          expect(trie.shortestPrefixOf(input)).toBe(expShortest);
        } else if (op === 9 && step % 15 === 0) {
          // deletePrefix
          const prefix = genKey(3);
          const actualRemoved = trie.deletePrefix(prefix);
          let expectedRemoved = 0;
          for (const k of [...oracle.keys()]) {
            if (k.startsWith(prefix)) {
              oracle.delete(k);
              expectedRemoved++;
            }
          }
          expect(actualRemoved).toBe(expectedRemoved);
        } else if (op === 10 && step % 30 === 0) {
          // trim() compaction under churn
          trie.trim();
        } else if (op === 11 && step % 180 === 0) {
          // clear
          trie.clear();
          oracle.clear();
        }

        if (step % 25 === 0) {
          assertTrieInvariants(trie, oracle);
        }
      }

      assertTrieInvariants(trie, oracle);
      const cloned = trie.clone();
      assertTrieInvariants(cloned, oracle);
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlyPrefixMap<number> = new Trie<number>();

      // @ts-expect-error set is absent on readonly prefix map view
      ro.set('a', 1);
      // @ts-expect-error delete is absent on readonly prefix map view
      ro.delete('a');
      // @ts-expect-error deletePrefix is absent on readonly prefix map view
      ro.deletePrefix('a');
      // @ts-expect-error clear is absent on readonly prefix map view
      ro.clear();
      // @ts-expect-error trim is absent on readonly prefix map view
      ro.trim();

      const trie = new Trie<number>();
      // @ts-expect-error key must be string
      trie.set(123, 1);
      // @ts-expect-error value must be number
      trie.set('a', 'invalid');
      // @ts-expect-error has key must be string
      trie.has(123);
      // @ts-expect-error get key must be string
      trie.get(123);
      // @ts-expect-error hasPrefix requires string
      trie.hasPrefix(123);
      // @ts-expect-error countWithPrefix requires string
      trie.countWithPrefix(123);
      // @ts-expect-error deletePrefix requires string
      trie.deletePrefix(123);
      // @ts-expect-error longestPrefixOf requires string
      trie.longestPrefixOf(123);
      // @ts-expect-error copyFrom requires matching value type
      trie.copyFrom(new Trie<string>());
      // @ts-expect-error Trie is forward-only and has no bidirIter
      trie.bidirIter();
    };

    it('satisfies IReadonlyPrefixMap / IPrefixMap / ITrie / IExtendable hierarchy', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<Trie<number>>().toExtend<ITrie<number>>();
      expectTypeOf<Trie<number>>().toExtend<IPrefixMap<number>>();
      expectTypeOf<Trie<number>>().toExtend<IReadonlyPrefixMap<number>>();
      expectTypeOf<Trie<number>>().toExtend<
        IExtendable<readonly [string, number]>
      >();
    });
  });
});