// tests/containers/prefix/radix-tree/radix-tree.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../../src/errors';
import type { IExtendable } from '../../../../src';
import { RadixTree } from '../../../../src/containers/prefix/radix-tree';
import type {
  IPrefixMap,
  IRadixTree,
  IRadixTreeOptions,
  IReadonlyPrefixMap
} from '../../../../src/containers/prefix/radix-tree';

const NIL = -1;
const FLAG_ALLOCATED = 0x10000;
const FLAG_TERMINAL = 0x20000;
const FIRST_CHAR_MASK = 0xffff;

interface RadixTreeInternalView<V> {
  readonly _topo: Int32Array;
  readonly _edges: Int32Array;
  readonly _subtreeCount: Int32Array;
  readonly _values: (V | undefined)[];
  readonly _charPool: Uint16Array;
  readonly _root: number;
  readonly _size: number;
  readonly _bumpEnd: number;
  readonly _freeHead: number;
  readonly _freeCount: number;
  readonly _bufferCapacity: number;
  readonly _charBumpEnd: number;
  readonly _liveChars: number;
  readonly _charCapacity: number;
}

function failCheck(message: string): never {
  expect.fail(message);
}

function assertRadixTreeInvariants(
  tree: RadixTree<number>,
  oracle: Map<string, number>
): void {
  const internal = tree as unknown as RadixTreeInternalView<number>;

  if (tree.size !== oracle.size) {
    expect(tree.size).toBe(oracle.size);
  }
  if (tree.isEmpty !== (oracle.size === 0)) {
    expect(tree.isEmpty).toBe(oracle.size === 0);
  }

  if (oracle.size === 0) {
    if (tree.nodeCount !== 0) {
      expect(tree.nodeCount).toBe(0);
    }
    if (internal._root !== NIL) {
      expect(internal._root).toBe(NIL);
    }
    if (internal._liveChars !== 0) {
      expect(internal._liveChars).toBe(0);
    }
    if (tree.hasPrefix('')) {
      expect(tree.hasPrefix('')).toBe(false);
    }
    if (tree.countWithPrefix('') !== 0) {
      expect(tree.countWithPrefix('')).toBe(0);
    }
    for (let i = 0; i < internal._bumpEnd; i++) {
      if (internal._values[i] !== undefined) {
        failCheck(`Empty tree retains value at slot ${i}`);
      }
    }
    return;
  }

  if (internal._root === NIL) {
    failCheck('Non-empty tree has NIL root');
  }
  if (tree.nodeCount < 1 || tree.nodeCount > 2 * oracle.size) {
    failCheck(
      `PATRICIA bound violated: nodeCount=${tree.nodeCount}, size=${oracle.size}`
    );
  }

  // White-box structural, PATRICIA minimality, freeList, and GC-safety checks
  const topo = internal._topo;
  const edges = internal._edges;
  const subtreeCount = internal._subtreeCount;
  const values = internal._values;
  const charPool = internal._charPool;
  const root = internal._root;

  const visited = new Set<number>();
  let computedLiveChars = 0;

  const verifySubtree = (node: number, expectedParent: number): number => {
    if (visited.has(node)) {
      failCheck(`Cycle or duplicate reference to node ${node}`);
    }
    visited.add(node);

    const base = node << 2;
    const meta = topo[base + 3];
    if ((meta & FLAG_ALLOCATED) === 0) {
      failCheck(`Reachable node ${node} is not marked Allocated`);
    }
    if (topo[base + 2] !== expectedParent) {
      failCheck(
        `Node ${node} parent mismatch: ${topo[base + 2]} !== ${expectedParent}`
      );
    }

    const ebase = node << 1;
    const eStart = edges[ebase];
    const eLen = edges[ebase + 1];
    if (node === root) {
      if (eStart !== 0 || eLen !== 0) {
        failCheck(`Root edge must be (0, 0), got (${eStart}, ${eLen})`);
      }
    } else {
      if (eLen < 1) {
        failCheck(`Non-root node ${node} has edgeLen ${eLen}`);
      }
      if (eStart < 0 || eStart + eLen > internal._charBumpEnd) {
        failCheck(
          `Node ${node} edge [${eStart}, ${eStart + eLen}) out of charBumpEnd=${internal._charBumpEnd}`
        );
      }
      if (charPool[eStart] !== (meta & FIRST_CHAR_MASK)) {
        failCheck(`Node ${node} cached firstChar mismatch`);
      }
      computedLiveChars += eLen;
    }

    const isTerminal = (meta & FLAG_TERMINAL) !== 0;
    if (!isTerminal && values[node] !== undefined) {
      failCheck(`Non-terminal node ${node} retains non-undefined value`);
    }

    let childCount = 0;
    let totalSubtree = isTerminal ? 1 : 0;
    let prevFirstChar = -1;
    let child = topo[base];

    while (child !== NIL) {
      const cFirstChar = topo[(child << 2) + 3] & FIRST_CHAR_MASK;
      if (cFirstChar <= prevFirstChar) {
        failCheck(
          `Node ${node} children out of strictly ascending order: ${prevFirstChar} >= ${cFirstChar}`
        );
      }
      prevFirstChar = cFirstChar;
      totalSubtree += verifySubtree(child, node);
      childCount++;
      child = topo[(child << 2) + 1];
    }

    if (node !== root && !isTerminal && childCount < 2) {
      failCheck(
        `PATRICIA minimality violated at non-terminal non-root node ${node}: childCount=${childCount}`
      );
    }
    if (subtreeCount[node] !== totalSubtree) {
      failCheck(
        `Node ${node} subtreeCount=${subtreeCount[node]} !== actual=${totalSubtree}`
      );
    }

    return totalSubtree;
  };

  const rootTotal = verifySubtree(root, NIL);
  if (rootTotal !== oracle.size) {
    failCheck(`Root subtree total ${rootTotal} !== oracle.size ${oracle.size}`);
  }
  if (visited.size !== tree.nodeCount) {
    failCheck(
      `Leaked nodes: visited=${visited.size} !== nodeCount=${tree.nodeCount}`
    );
  }
  if (computedLiveChars !== internal._liveChars) {
    failCheck(
      `computedLiveChars=${computedLiveChars} !== _liveChars=${internal._liveChars}`
    );
  }
  if (
    internal._liveChars > internal._charBumpEnd ||
    internal._charBumpEnd > internal._charCapacity
  ) {
    failCheck(
      `Char pool bounds broken: live=${internal._liveChars}, bump=${internal._charBumpEnd}, cap=${internal._charCapacity}`
    );
  }

  // Verify freeList integrity
  const freeVisited = new Set<number>();
  let freeCur = internal._freeHead;
  while (freeCur !== NIL) {
    if (freeVisited.has(freeCur) || visited.has(freeCur)) {
      failCheck(`Corrupted freeList node ${freeCur}`);
    }
    freeVisited.add(freeCur);
    const fBase = freeCur << 2;
    if (
      topo[fBase] !== NIL ||
      topo[fBase + 2] !== NIL ||
      topo[fBase + 3] !== 0 ||
      edges[freeCur << 1] !== 0 ||
      edges[(freeCur << 1) + 1] !== 0 ||
      subtreeCount[freeCur] !== 0 ||
      values[freeCur] !== undefined
    ) {
      failCheck(`Pooled node ${freeCur} was not properly cleared`);
    }
    freeCur = topo[fBase + 1];
  }
  if (freeVisited.size !== internal._freeCount) {
    failCheck(
      `freeList length ${freeVisited.size} !== _freeCount ${internal._freeCount}`
    );
  }
  if (visited.size + freeVisited.size !== internal._bumpEnd) {
    failCheck(
      `Slot accounting mismatch: live=${visited.size} + free=${freeVisited.size} !== bumpEnd=${internal._bumpEnd}`
    );
  }

  // Black-box traversal and prefix queries against oracle
  const snapshot = tree.toArray();
  if (snapshot.length !== oracle.size) {
    expect(snapshot.length).toBe(oracle.size);
  }

  for (let i = 0; i < snapshot.length; i++) {
    const [k, v] = snapshot[i];
    if (i > 0 && !(snapshot[i - 1][0] < k)) {
      failCheck(`Snapshot order broken at ${i}: '${snapshot[i - 1][0]}' >= '${k}'`);
    }
    if (!oracle.has(k) || oracle.get(k) !== v) {
      failCheck(`Snapshot entry ['${k}', ${v}] diverges from oracle`);
    }
    if (!tree.has(k) || tree.get(k) !== v) {
      failCheck(`Lookup mismatch for key '${k}'`);
    }
  }

  if (!tree.hasPrefix('') || tree.countWithPrefix('') !== oracle.size) {
    failCheck('Empty prefix query mismatch on non-empty tree');
  }

  const probePrefixes = new Set<string>(['', 'a', 'ab', 'b', 'c', 'z']);
  for (const [k] of oracle) {
    if (k.length > 0) {
      probePrefixes.add(k.slice(0, 1));
      probePrefixes.add(k.slice(0, Math.min(2, k.length)));
      probePrefixes.add(k.slice(0, Math.min(3, k.length)));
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

    if (tree.hasPrefix(prefix) !== (expectedKeys.length > 0)) {
      expect(tree.hasPrefix(prefix)).toBe(expectedKeys.length > 0);
    }
    if (tree.countWithPrefix(prefix) !== expectedKeys.length) {
      expect(tree.countWithPrefix(prefix)).toBe(expectedKeys.length);
    }
    const actualPrefKeys = [...tree.keysWithPrefix(prefix)];
    if (actualPrefKeys.length !== expectedKeys.length) {
      expect(actualPrefKeys).toEqual(expectedKeys);
    } else {
      for (let i = 0; i < expectedKeys.length; i++) {
        if (actualPrefKeys[i] !== expectedKeys[i]) {
          expect(actualPrefKeys).toEqual(expectedKeys);
          break;
        }
      }
    }
  }
}

describe('RadixTree', () => {
  describe('Initialization, option validation, factories, and type guards', () => {
    it('initializes empty radix tree with default options', () => {
      const tree = new RadixTree<number>();

      expect(tree.size).toBe(0);
      expect(tree.isEmpty).toBe(true);
      expect(tree.nodeCount).toBe(0);
      expect(tree.has('missing')).toBe(false);
      expect(tree.has('')).toBe(false);
      expect(tree.get('missing')).toBeUndefined();
      expect(tree.hasPrefix('')).toBe(false);
      expect(tree.hasPrefix('a')).toBe(false);
      expect(tree.countWithPrefix('')).toBe(0);
      expect(tree.countWithPrefix('a')).toBe(0);
      expect(tree.longestPrefixOf('abc')).toBeUndefined();
      expect(tree.longestPrefixValueOf('abc')).toBeUndefined();
      expect(tree.longestPrefixEntryOf('abc')).toBeUndefined();
      expect(tree.shortestPrefixOf('abc')).toBeUndefined();
      expect(tree.delete('missing')).toBe(false);
      expect(tree.deletePrefix('a')).toBe(0);
      expect(tree.deletePrefix('')).toBe(0);
      expect(tree.toArray()).toEqual([]);
      expect(tree.toMap().size).toBe(0);
      expect(tree.toJSON()).toEqual([]);
      expect(tree.valueOf()).toEqual([]);
      expect(tree.toString()).toBe('RadixTree(0) {}');
      expect(Object.prototype.toString.call(tree)).toBe('[object RadixTree]');
    });

    it('validates initialCapacity strictly within [0, 0x0fffffff]', () => {
      expect(() => new RadixTree({ initialCapacity: -1 })).toThrow(StdError);
      expect(() => new RadixTree({ initialCapacity: 1.5 })).toThrow(StdError);
      expect(() => new RadixTree({ initialCapacity: Number.NaN })).toThrow(StdError);
      expect(
        () => new RadixTree({ initialCapacity: Number.POSITIVE_INFINITY })
      ).toThrow(StdError);
      expect(() => new RadixTree({ initialCapacity: 0x10000000 })).toThrow(StdError);
      expect(
        () => new RadixTree({ initialCapacity: '16' as unknown as number })
      ).toThrow(StdError);

      const zeroCap = new RadixTree<number>({ initialCapacity: 0 });
      expect(zeroCap.size).toBe(0);
      expect(zeroCap.nodeCount).toBe(0);

      const prealloc = new RadixTree<number>({ initialCapacity: 32 });
      expect(prealloc.size).toBe(0);
      expect(prealloc.nodeCount).toBe(0);
      prealloc.set('abcdef', 1);
      // Path-compressed: root + 1 compressed leaf node = 2 (unlike Trie's 7)
      expect(prealloc.nodeCount).toBe(2);
    });

    it('accepts initial entries in constructor and RadixTree.from()', () => {
      const opts: IRadixTreeOptions = { initialCapacity: 16 };
      const source: [string, number][] = [
        ['beta', 2],
        ['alpha', 1],
        ['beta', 20]
      ];

      const fromCtor = new RadixTree<number>(opts, source);
      expect(fromCtor.size).toBe(2);
      expect(fromCtor.toArray()).toEqual([
        ['alpha', 1],
        ['beta', 20]
      ]);

      // RadixTree.from(existing) without options clones cleanly
      const clonedViaFrom = RadixTree.from(fromCtor);
      expect(clonedViaFrom).not.toBe(fromCtor);
      expect(clonedViaFrom.toArray()).toEqual(fromCtor.toArray());

      // RadixTree.from(existing, options) constructs with new options
      const rebuilt = RadixTree.from(fromCtor, { initialCapacity: 64 });
      expect(rebuilt).not.toBe(fromCtor);
      expect(rebuilt.toArray()).toEqual(fromCtor.toArray());

      // RadixTree.from(iterable)
      const fromIterable = RadixTree.from([
        ['z', 9],
        ['a', 1]
      ]);
      expect(fromIterable.toArray()).toEqual([
        ['a', 1],
        ['z', 9]
      ]);
    });

    it('identifies instances via isRadixTree() and formats strings/JSON/inspect', () => {
      const tree = new RadixTree<string | number>();
      expect(tree.toString()).toBe('RadixTree(0) {}');

      tree.set('b', 42).set('a', 'hello');
      expect(tree.toString()).toBe(
        "RadixTree(2) { 'a' => 'hello', 'b' => 42 }"
      );

      const inspectFn = (tree as unknown as Record<symbol, () => string>)[
        Symbol.for('nodejs.util.inspect.custom')
        ];
      expect(inspectFn.call(tree)).toBe(tree.toString());
      expect(tree.toJSON()).toEqual(tree.toArray());
      expect(tree.valueOf()).toEqual(tree.toArray());

      expect(RadixTree.isRadixTree(tree)).toBe(true);
      expect(RadixTree.isRadixTree(null)).toBe(false);
      expect(RadixTree.isRadixTree(undefined)).toBe(false);
      expect(RadixTree.isRadixTree(123)).toBe(false);
      expect(RadixTree.isRadixTree('radix')).toBe(false);
      expect(RadixTree.isRadixTree([])).toBe(false);
      expect(RadixTree.isRadixTree(new Map())).toBe(false);
      expect(RadixTree.isRadixTree({})).toBe(false);
      expect(RadixTree.isRadixTree({ _isRadixTree: false })).toBe(false);
    });
  });

  describe('Path compression, edge splitting, coalescing, empty key "", and Unicode', () => {
    it('compresses long chains into single nodes and splits accurately on all boundaries', () => {
      const tree = new RadixTree<number | undefined>();

      // Single 50-char key occupies only 2 nodes (root + 1 compressed leaf)
      const longKey = 'https://api.example.com/v1/users/profile/settings';
      expect(tree.set(longKey, 1)).toBe(tree);
      expect(tree.size).toBe(1);
      expect(tree.nodeCount).toBe(2);

      // Overwriting existing compressed key does not allocate nodes
      tree.set(longKey, 10);
      expect(tree.nodeCount).toBe(2);
      expect(tree.get(longKey)).toBe(10);

      // Strict prefix insert splits edge without adding extra child leaf
      tree.set('https://api.example.com/v1', undefined);
      expect(tree.size).toBe(2);
      expect(tree.nodeCount).toBe(3); // root -> v1 (terminal) -> /users/...
      expect(tree.has('https://api.example.com/v1')).toBe(true);
      expect(tree.get('https://api.example.com/v1')).toBeUndefined();

      // Mid-edge divergence creates 1 split node + 1 leaf
      tree.set('https://api.example.com/v2/orders', 2);
      expect(tree.size).toBe(3);
      expect(tree.nodeCount).toBe(5); // root -> .../v -> [1 (terminal) -> /users..., 2/orders]

      // 1-char split at root child boundary
      tree.set('http://legacy', 3);
      expect(tree.size).toBe(4);
      expect(tree.nodeCount).toBe(7); // root -> http -> [://legacy, s://api...]

      expect(tree.get(longKey)).toBe(10);
      expect(tree.get('https://api.example.com/v2/orders')).toBe(2);
      expect(tree.get('http://legacy')).toBe(3);
      expect(tree.has('https://api.example.com/v')).toBe(false);
      expect(tree.has('http')).toBe(false);
    });

    it('coalesces single-child non-terminal non-root nodes on delete() across contiguous and non-contiguous slices', () => {
      const tree = new RadixTree<number>();

      // Case 1: leaf delete triggers coalescing of non-terminal parent with surviving sibling
      tree.set('foobar', 1).set('foobaz', 2);
      expect(tree.nodeCount).toBe(4); // root -> fooba -> [r, z]

      expect(tree.delete('foobaz')).toBe(true);
      expect(tree.delete('foobaz')).toBe(false);
      expect(tree.size).toBe(1);
      expect(tree.nodeCount).toBe(2); // root -> foobar (coalesced!)
      expect(tree.get('foobar')).toBe(1);

      // Case 2: deleting terminal parent with 1 child coalesces parent + child
      tree.set('foo', 3);
      expect(tree.nodeCount).toBe(3); // root -> foo (terminal) -> bar
      expect(tree.delete('foo')).toBe(true);
      expect(tree.size).toBe(1);
      expect(tree.nodeCount).toBe(2); // coalesced back to root -> foobar!
      expect(tree.get('foobar')).toBe(1);

      // Case 3: terminal parent with 2 children loses 1 -> stays terminal (NO coalesce)
      tree.set('foo', 3).set('fooxxx', 2);
      expect(tree.nodeCount).toBe(4); // root -> foo(T) -> [bar, xxx]
      expect(tree.delete('fooxxx')).toBe(true);
      expect(tree.nodeCount).toBe(3); // root -> foo(T) -> bar

      // Case 4: non-contiguous charPool slice coalescing (unrelated key allocated between split and tail)
      const nonContig = new RadixTree<number>();
      nonContig.set('alpha_beta_gamma', 1);
      nonContig.set('unrelated_middle_key', 2);
      nonContig.set('alpha_beta_delta', 3); // appends delta AFTER unrelated_middle_key
      nonContig.set('alpha_zeta', 4); // forces split on alpha_
      expect(nonContig.delete('alpha_zeta')).toBe(true);
      expect(nonContig.delete('alpha_beta_delta')).toBe(true);
      expect(nonContig.nodeCount).toBe(3); // root -> [alpha_beta_gamma, unrelated_middle_key]
      expect(nonContig.get('alpha_beta_gamma')).toBe(1);
      expect(nonContig.get('unrelated_middle_key')).toBe(2);

      // Root never coalesces with single child
      expect(nonContig.delete('unrelated_middle_key')).toBe(true);
      expect(nonContig.nodeCount).toBe(2);
      expect(nonContig.delete('alpha_beta_gamma')).toBe(true);
      expect(nonContig.nodeCount).toBe(0);
    });

    it('handles empty string key "" independently from compressed descendant keys', () => {
      const tree = new RadixTree<number>();
      tree.set('', 100);

      expect(tree.size).toBe(1);
      expect(tree.nodeCount).toBe(1);
      expect(tree.has('')).toBe(true);
      expect(tree.get('')).toBe(100);
      expect(tree.hasPrefix('')).toBe(true);
      expect(tree.countWithPrefix('')).toBe(1);
      expect(tree.longestPrefixOf('')).toBe('');
      expect(tree.longestPrefixOf('xyz')).toBe('');
      expect(tree.longestPrefixValueOf('xyz')).toBe(100);
      expect(tree.longestPrefixEntryOf('xyz')).toEqual(['', 100]);
      expect(tree.shortestPrefixOf('xyz')).toBe('');

      // Add compressed child while "" exists
      tree.set('abcdef', 200);
      expect(tree.size).toBe(2);
      expect(tree.nodeCount).toBe(2);

      // Delete "" preserves 'abcdef' under non-terminal root
      expect(tree.delete('')).toBe(true);
      expect(tree.has('')).toBe(false);
      expect(tree.get('')).toBeUndefined();
      expect(tree.size).toBe(1);
      expect(tree.nodeCount).toBe(2);
      expect(tree.get('abcdef')).toBe(200);

      // Re-insert "" then delete 'abcdef' preserves root as terminal
      tree.set('', 300);
      expect(tree.delete('abcdef')).toBe(true);
      expect(tree.size).toBe(1);
      expect(tree.nodeCount).toBe(1);
      expect(tree.get('')).toBe(300);

      // Delete "" when it is the last key releases root
      expect(tree.delete('')).toBe(true);
      expect(tree.size).toBe(0);
      expect(tree.nodeCount).toBe(0);
    });

    it('maintains sorted sibling chains across head/middle/tail inserts and deletes', () => {
      const tree = new RadixTree<number>();

      tree.set('m-tail', 1);
      tree.set('z-tail', 2);
      tree.set('a-tail', 3);
      tree.set('f-tail', 4);
      tree.set('t-tail', 5);

      expect([...tree.keys()]).toEqual([
        'a-tail',
        'f-tail',
        'm-tail',
        't-tail',
        'z-tail'
      ]);

      expect(tree.delete('m-tail')).toBe(true);
      expect(tree.delete('a-tail')).toBe(true);
      expect(tree.delete('z-tail')).toBe(true);
      expect([...tree.keys()]).toEqual(['f-tail', 't-tail']);
      expect(tree.nodeCount).toBe(3);

      expect(tree.delete('f-tail')).toBe(true);
      expect(tree.delete('t-tail')).toBe(true);
      expect(tree.nodeCount).toBe(0);
    });

    it('handles null characters, surrogate pairs, prototype-named keys, and 10k+ char splits', () => {
      const tree = new RadixTree<number>();
      tree.set('__proto__', 1);
      tree.set('constructor', 2);
      tree.set('toString', 3);
      tree.set('a\u0000b', 4);
      tree.set('a\u0000', 5);
      tree.set('🚀', 6);
      tree.set('👨‍👩‍👧‍👦', 7);
      tree.set('привет', 8);

      expect(tree.size).toBe(8);
      expect(tree.get('__proto__')).toBe(1);
      expect(tree.get('constructor')).toBe(2);
      expect(tree.get('toString')).toBe(3);
      expect(tree.get('a\u0000b')).toBe(4);
      expect(tree.get('a\u0000')).toBe(5);
      expect(tree.get('🚀')).toBe(6);
      expect(tree.get('👨‍👩‍👧‍👦')).toBe(7);
      expect(tree.get('привет')).toBe(8);

      // Split and delete inside 10,000+ char keys without stack overflow
      const deepA = `deep-${'x'.repeat(10_000)}-a`;
      const deepB = `deep-${'x'.repeat(10_000)}-b`;
      tree.set(deepA, 100).set(deepB, 200);
      expect(tree.get(deepA)).toBe(100);
      expect(tree.get(deepB)).toBe(200);
      expect(tree.longestPrefixOf(`${deepA}-suffix`)).toBe(deepA);
      expect(tree.deletePrefix('deep-xxx')).toBe(2);
      expect(tree.has(deepA)).toBe(false);
      expect(tree.has(deepB)).toBe(false);
      expect(tree.size).toBe(8);
    });
  });

  describe('Prefix queries: hasPrefix, countWithPrefix, deletePrefix, longestPrefix*, shortestPrefixOf', () => {
    it('evaluates longestPrefix* and shortestPrefixOf accurately across compressed edges', () => {
      const tree = new RadixTree<string>();
      tree.set('a', 'val-a');
      tree.set('abcdef', 'val-abcdef');
      tree.set('abcdefghi', 'val-abcdefghi');

      expect(tree.longestPrefixOf('')).toBeUndefined();
      expect(tree.longestPrefixOf('z')).toBeUndefined();
      expect(tree.longestPrefixValueOf('z')).toBeUndefined();
      expect(tree.longestPrefixEntryOf('z')).toBeUndefined();
      expect(tree.shortestPrefixOf('z')).toBeUndefined();

      // Input stops mid-edge inside 'bcdef' -> falls back to 'a'
      expect(tree.longestPrefixOf('abcd')).toBe('a');
      expect(tree.longestPrefixValueOf('abcd')).toBe('val-a');
      expect(tree.longestPrefixEntryOf('abcd')).toEqual(['a', 'val-a']);
      expect(tree.shortestPrefixOf('abcd')).toBe('a');

      // Input diverges mid-edge inside 'bcdef' -> falls back to 'a'
      expect(tree.longestPrefixOf('abXdef')).toBe('a');
      expect(tree.longestPrefixValueOf('abXdef')).toBe('val-a');

      // Exact mid-chain terminal match
      expect(tree.longestPrefixOf('abcdef')).toBe('abcdef');
      expect(tree.longestPrefixValueOf('abcdef')).toBe('val-abcdef');
      expect(tree.longestPrefixEntryOf('abcdef')).toEqual([
        'abcdef',
        'val-abcdef'
      ]);
      expect(tree.shortestPrefixOf('abcdef')).toBe('a');

      // Input falls short of 'abcdefghi' -> returns 'abcdef'
      expect(tree.longestPrefixOf('abcdefgh')).toBe('abcdef');
      expect(tree.longestPrefixOf('abcdefghijkl')).toBe('abcdefghi');

      // Adding "" changes shortestPrefixOf and serves as fallback for longestPrefix*
      tree.set('', 'val-root');
      expect(tree.shortestPrefixOf('abcdef')).toBe('');
      expect(tree.shortestPrefixOf('zzz')).toBe('');
      expect(tree.longestPrefixOf('zzz')).toBe('');
      expect(tree.longestPrefixValueOf('zzz')).toBe('val-root');
      expect(tree.longestPrefixEntryOf('zzz')).toEqual(['', 'val-root']);
    });

    it('supports mid-edge hasPrefix/countWithPrefix/deletePrefix and coalesces parent on deletePrefix', () => {
      const tree = new RadixTree<number>();
      tree.set('ab1', 1);
      tree.set('abfoobar', 2);
      tree.set('abfoobaz', 3);
      tree.set('xyz123', 4);
      tree.set('xyz456', 5);

      // Mid-edge prefix queries on compressed edge 'fooba'
      expect(tree.hasPrefix('abfoo')).toBe(true);
      expect(tree.countWithPrefix('abfoo')).toBe(2);
      expect(tree.hasPrefix('abfox')).toBe(false);
      expect(tree.countWithPrefix('abfox')).toBe(0);
      expect(tree.deletePrefix('abfox')).toBe(0);

      // deletePrefix('abfoo') hits mid-edge of 'fooba', deletes subtree, and coalesces 'ab' + '1' -> 'ab1'
      expect(tree.deletePrefix('abfoo')).toBe(2);
      expect(tree.size).toBe(3);
      expect(tree.has('ab1')).toBe(true);
      expect(tree.has('abfoobar')).toBe(false);
      expect(tree.has('abfoobaz')).toBe(false);
      expect(tree.nodeCount).toBe(5); // root -> [ab1, xyz -> [123, 456]]

      // Mid-edge deletePrefix on 'xy' wipes 'xyz*' completely and leaves only root -> ab1
      expect(tree.deletePrefix('xy')).toBe(2);
      expect(tree.size).toBe(1);
      expect(tree.nodeCount).toBe(2);
      expect(tree.hasPrefix('x')).toBe(false);

      // deletePrefix('a') clears last key and releases root
      expect(tree.deletePrefix('a')).toBe(1);
      expect(tree.size).toBe(0);
      expect(tree.nodeCount).toBe(0);

      // deletePrefix('') clears non-empty tree
      tree.set('k1', 1).set('k2', 2);
      expect(tree.deletePrefix('')).toBe(2);
      expect(tree.size).toBe(0);
      expect(tree.nodeCount).toBe(0);
    });
  });

  describe('CharPool compaction, freeList reuse, clear(), trim(), clone(), copyFrom(), extend()', () => {
    it('compacts _charPool under heavy churn without unbounded growth', () => {
      const tree = new RadixTree<number>();
      const internal = tree as unknown as RadixTreeInternalView<number>;

      // Keep 20 live keys while churning 3,000 medium keys to generate dead chars & coalesces
      for (let i = 0; i < 20; i++) {
        tree.set(`anchor_${i}_suffix`, i);
      }

      for (let round = 0; round < 300; round++) {
        for (let k = 0; k < 10; k++) {
          tree.set(`temp_round_${round}_item_${k}_payload_padding`, round + k);
        }
        for (let k = 0; k < 10; k++) {
          tree.delete(`temp_round_${round}_item_${k}_payload_padding`);
        }
      }

      expect(tree.size).toBe(20);
      // Without compaction on 50% dead chars, _charCapacity would exceed ~130KB+ chars;
      // with compaction it stays tightly bounded to O(liveChars).
      expect(internal._charCapacity).toBeLessThan(8192);
      for (let i = 0; i < 20; i++) {
        expect(tree.get(`anchor_${i}_suffix`)).toBe(i);
      }
    });

    it('grows dynamically, reuses freeList slots, and compacts fragmented arena and charPool on trim()', () => {
      const tree = new RadixTree<number>();
      const internal = tree as unknown as RadixTreeInternalView<number>;

      for (let i = 0; i < 100; i++) {
        tree.set(`prefix_group_${String(i).padStart(3, '0')}_tail`, i);
      }
      expect(tree.size).toBe(100);

      for (let i = 0; i < 85; i++) {
        expect(
          tree.delete(`prefix_group_${String(i).padStart(3, '0')}_tail`)
        ).toBe(true);
      }
      expect(tree.size).toBe(15);

      for (let i = 0; i < 10; i++) {
        tree.set(`new_item_${i}`, i * 10);
      }
      expect(tree.size).toBe(25);

      const beforeTrimNodes = tree.nodeCount;
      const beforeTrimArr = tree.toArray();

      // Compact both node arena and charPool via trim()
      expect(tree.trim()).toBe(tree);
      expect(tree.size).toBe(25);
      expect(tree.nodeCount).toBe(beforeTrimNodes);
      expect(internal._freeCount).toBe(0);
      expect(internal._bumpEnd).toBe(beforeTrimNodes);
      expect(internal._bufferCapacity).toBe(beforeTrimNodes);
      expect(internal._charBumpEnd).toBe(internal._liveChars);
      expect(internal._charCapacity).toBe(internal._liveChars);
      expect(tree.toArray()).toEqual(beforeTrimArr);

      expect(tree.countWithPrefix('prefix_group_')).toBe(15);
      expect(tree.countWithPrefix('new_item_')).toBe(10);
      expect(tree.get('prefix_group_099_tail')).toBe(99);
      expect(tree.get('new_item_9')).toBe(90);

      // Trim when freeCount === 0 and liveChars === charBumpEnd (shrinks excess capacity)
      const prealloc = new RadixTree<number>({ initialCapacity: 128 });
      prealloc.set('hi', 1);
      expect(prealloc.trim()).toBe(prealloc);
      expect(prealloc.get('hi')).toBe(1);
      expect(prealloc.nodeCount).toBe(2);
      expect(
        (prealloc as unknown as RadixTreeInternalView<number>)._bufferCapacity
      ).toBe(2);
      expect(
        (prealloc as unknown as RadixTreeInternalView<number>)._charCapacity
      ).toBe(2);

      // Clear + trim to empty, then re-grow cleanly
      expect(tree.clear()).toBe(tree);
      expect(tree.size).toBe(0);
      expect(tree.nodeCount).toBe(0);
      expect(tree.trim()).toBe(tree);
      expect(internal._bufferCapacity).toBe(0);
      expect(internal._charCapacity).toBe(0);
      expect(tree.trim()).toBe(tree);

      tree.set('reborn', 777);
      expect(tree.size).toBe(1);
      expect(tree.get('reborn')).toBe(777);
    });

    it('clone(), copyFrom(), extend(), and toArray() maintain strict structural isolation', () => {
      const origin = new RadixTree<number>();
      origin.extend([
        ['alpha_one', 1],
        ['beta_two', 2],
        ['gamma_three', 3],
        ['delta_four', 4]
      ]);

      // Create holes in both node arena and charPool
      origin.delete('beta_two');

      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      expect(cloned.size).toBe(3);
      expect(cloned.nodeCount).toBe(origin.nodeCount);
      expect(cloned.toArray()).toEqual(origin.toArray());

      // Mutating clone does not affect origin
      cloned.set('epsilon_five', 5).delete('alpha_one');
      expect(origin.has('alpha_one')).toBe(true);
      expect(origin.has('epsilon_five')).toBe(false);
      expect(origin.size).toBe(3);

      // Self copyFrom returns this
      expect(origin.copyFrom(origin)).toBe(origin);

      // copyFrom fragmented source into preallocated larger dst without mutating source
      const dstLarge = new RadixTree<number>({ initialCapacity: 64 });
      dstLarge.set('stale_long_prefix', 999);
      expect(dstLarge.copyFrom(origin)).toBe(dstLarge);
      expect(dstLarge.has('stale_long_prefix')).toBe(false);
      expect(dstLarge.toArray()).toEqual(origin.toArray());
      expect(origin.toArray()).toEqual([
        ['alpha_one', 1],
        ['delta_four', 4],
        ['gamma_three', 3]
      ]);

      // copyFrom dense source (freeCount === 0 and charPool unfragmented fast path)
      const dense = new RadixTree<number>();
      dense.set('one', 1).set('two', 2);
      expect(dstLarge.copyFrom(dense)).toBe(dstLarge);
      expect(dstLarge.toArray()).toEqual([
        ['one', 1],
        ['two', 2]
      ]);

      // copyFrom empty source
      const empty = new RadixTree<number>();
      expect(dstLarge.copyFrom(empty)).toBe(dstLarge);
      expect(dstLarge.size).toBe(0);
      expect(dstLarge.nodeCount).toBe(0);

      // Invalid copyFrom source
      expect(() =>
        dstLarge.copyFrom({} as unknown as RadixTree<number>)
      ).toThrow(StdError);

      // toArray() tuple isolation
      const arr = dense.toArray();
      arr[0][1] = 9999;
      expect(dense.get('one')).toBe(1);
    });
  });

  describe('Randomized reference oracle churn (xorshift32)', () => {
    it('maintains all PATRICIA, arena, and prefix invariants across 2,000 mixed operations', () => {
      const tree = new RadixTree<number>();
      const oracle = new Map<string, number>();

      const segments = ['a', 'bb', 'ccc', 'ab', 'ba', 'xy'];
      let state = 0x12345678;
      const nextRand = (): number => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
      };

      const genKey = (maxSegs = 4): string => {
        const count = nextRand() % (maxSegs + 1);
        let s = '';
        for (let i = 0; i < count; i++) {
          s += segments[nextRand() % segments.length];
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

      for (let step = 0; step < 2000; step++) {
        const op = nextRand() % 14;
        const key = genKey(4);

        if (op <= 4) {
          const val = nextRand() % 100_000;
          tree.set(key, val);
          oracle.set(key, val);
        } else if (op <= 7) {
          const actualHas = tree.has(key);
          const expectedHas = oracle.has(key);
          if (actualHas !== expectedHas) {
            expect(actualHas).toBe(expectedHas);
          }
          const actualGet = tree.get(key);
          const expectedGet = oracle.get(key);
          if (actualGet !== expectedGet) {
            expect(actualGet).toBe(expectedGet);
          }
        } else if (op <= 10) {
          const actual = tree.delete(key);
          const expected = oracle.delete(key);
          if (actual !== expected) {
            expect(actual).toBe(expected);
          }
        } else if (op === 11) {
          const input = genKey(5);
          const expLongest = oracleLongestPrefix(input);
          const expShortest = oracleShortestPrefix(input);
          if (tree.longestPrefixOf(input) !== expLongest) {
            expect(tree.longestPrefixOf(input)).toBe(expLongest);
          }
          const expVal =
            expLongest === undefined ? undefined : oracle.get(expLongest);
          if (tree.longestPrefixValueOf(input) !== expVal) {
            expect(tree.longestPrefixValueOf(input)).toBe(expVal);
          }
          const actualEntry = tree.longestPrefixEntryOf(input);
          const expEntry =
            expLongest === undefined ? undefined : [expLongest, expVal!];
          if (
            (actualEntry === undefined) !== (expEntry === undefined) ||
            (actualEntry !== undefined &&
              (actualEntry[0] !== expEntry![0] ||
                actualEntry[1] !== expEntry![1]))
          ) {
            expect(actualEntry).toEqual(expEntry);
          }
          if (tree.shortestPrefixOf(input) !== expShortest) {
            expect(tree.shortestPrefixOf(input)).toBe(expShortest);
          }
        } else if (op === 12 && step % 12 === 0) {
          // Include mid-edge slices as prefixes
          const raw = genKey(3);
          const cut = raw.length > 0 ? (nextRand() % raw.length) + 1 : 0;
          const prefix = raw.slice(0, cut);
          const actualRemoved = tree.deletePrefix(prefix);
          let expectedRemoved = 0;
          for (const k of [...oracle.keys()]) {
            if (k.startsWith(prefix)) {
              oracle.delete(k);
              expectedRemoved++;
            }
          }
          if (actualRemoved !== expectedRemoved) {
            expect(actualRemoved).toBe(expectedRemoved);
          }
        } else if (op === 13 && step % 25 === 0) {
          tree.trim();
        } else if (step % 350 === 0) {
          tree.clear();
          oracle.clear();
        }

        if (step % 25 === 0) {
          assertRadixTreeInvariants(tree, oracle);
        }
      }

      assertRadixTreeInvariants(tree, oracle);
      const cloned = tree.clone();
      assertRadixTreeInvariants(cloned, oracle);

      const copied = new RadixTree<number>();
      copied.copyFrom(tree);
      assertRadixTreeInvariants(copied, oracle);
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlyPrefixMap<number> = new RadixTree<number>();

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

      const tree = new RadixTree<number>();
      // @ts-expect-error key must be string
      tree.set(123, 1);
      // @ts-expect-error value must be number
      tree.set('a', 'invalid');
      // @ts-expect-error has key must be string
      tree.has(123);
      // @ts-expect-error get key must be string
      tree.get(123);
      // @ts-expect-error hasPrefix requires string
      tree.hasPrefix(123);
      // @ts-expect-error countWithPrefix requires string
      tree.countWithPrefix(123);
      // @ts-expect-error deletePrefix requires string
      tree.deletePrefix(123);
      // @ts-expect-error longestPrefixOf requires string
      tree.longestPrefixOf(123);
      // @ts-expect-error copyFrom requires matching value type
      tree.copyFrom(new RadixTree<string>());
      // @ts-expect-error RadixTree is forward-only and has no bidirIter
      tree.bidirIter();
    };

    it('satisfies IReadonlyPrefixMap / IPrefixMap / IRadixTree / IExtendable hierarchy', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<RadixTree<number>>().toExtend<IRadixTree<number>>();
      expectTypeOf<RadixTree<number>>().toExtend<IPrefixMap<number>>();
      expectTypeOf<RadixTree<number>>().toExtend<IReadonlyPrefixMap<number>>();
      expectTypeOf<RadixTree<number>>().toExtend<
        IExtendable<readonly [string, number]>
      >();
    });
  });
});