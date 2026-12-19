// tests/containers/sorted/btree-map/btree-map.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import { StdError } from '../../../../src/errors';
import type { Comparator, IExtendable } from '../../../../src';
import { reverseComparator } from '../../../../src';
import { BTreeMap } from '../../../../src';
import type { IBTreeMap } from '../../../../src';
import type {
  IReadonlySortedMap,
  ISortedMap
} from '../../../../src';

const MIN_DEGREE = 16;
const MIN_KEYS = MIN_DEGREE - 1;
const MAX_KEYS = 2 * MIN_DEGREE - 1;

interface InternalBTreeNode<K, V> {
  keys: K[];
  values: V[];
  children: InternalBTreeNode<K, V>[] | undefined;
}

interface InternalBTreeState<K, V> {
  _root: InternalBTreeNode<K, V> | undefined;
  _size: number;
  _height: number;
  _nodeCount: number;
  _pathNodes: (InternalBTreeNode<K, V> | undefined)[];
  _rangeFirstNode: unknown;
  _rangeLastNode: unknown;
}

function assertBTreeInvariants<K, V>(
  map: BTreeMap<K, V>,
  oracle: Map<K, V>,
  cmp: Comparator<K>
): void {
  expect(map.size).toBe(oracle.size);
  expect(map.isEmpty).toBe(oracle.size === 0);
  expect(map.minDegree).toBe(MIN_DEGREE);

  const internal = map as unknown as InternalBTreeState<K, V>;

  // No pinned node references leaked in internal path or range scratch
  for (let i = 0; i < internal._pathNodes.length; i++) {
    expect(internal._pathNodes[i]).toBeUndefined();
  }
  expect(internal._rangeFirstNode).toBeUndefined();
  expect(internal._rangeLastNode).toBeUndefined();

  if (oracle.size === 0) {
    expect(internal._root).toBeUndefined();
    expect(map.height).toBe(0);
    expect(map.nodeCount).toBe(0);
    expect(map.firstKey()).toBeUndefined();
    expect(map.lastKey()).toBeUndefined();
    expect(map.firstEntry()).toBeUndefined();
    expect(map.lastEntry()).toBeUndefined();
    expect(map.toArray()).toEqual([]);
    expect(map.toMap().size).toBe(0);
    return;
  }

  expect(internal._root).toBeDefined();
  expect(map.height).toBeGreaterThanOrEqual(1);
  expect(map.nodeCount).toBeGreaterThanOrEqual(1);

  let visitedNodes = 0;
  let totalKeys = 0;
  let leafDepth = -1;

  const checkNode = (
    node: InternalBTreeNode<K, V>,
    depth: number,
    isRoot: boolean,
    hasLower: boolean,
    lowerBound: K,
    hasUpper: boolean,
    upperBound: K
  ): void => {
    visitedNodes++;
    const len = node.keys.length;
    expect(node.values.length).toBe(len);
    totalKeys += len;

    if (isRoot) {
      expect(len).toBeGreaterThanOrEqual(1);
      expect(len).toBeLessThanOrEqual(MAX_KEYS);
    } else {
      expect(len).toBeGreaterThanOrEqual(MIN_KEYS);
      expect(len).toBeLessThanOrEqual(MAX_KEYS);
    }

    for (let i = 0; i < len; i++) {
      const k = node.keys[i] as K;
      if (hasLower && !(cmp(k, lowerBound) > 0)) {
        expect(cmp(k, lowerBound)).toBeGreaterThan(0);
      }
      if (hasUpper && !(cmp(k, upperBound) < 0)) {
        expect(cmp(k, upperBound)).toBeLessThan(0);
      }
      if (i > 0 && !(cmp(node.keys[i - 1] as K, k) < 0)) {
        expect(cmp(node.keys[i - 1] as K, k)).toBeLessThan(0);
      }
    }

    if (node.children === undefined) {
      if (leafDepth === -1) {
        leafDepth = depth;
      } else {
        expect(depth).toBe(leafDepth);
      }
      return;
    }

    expect(node.children.length).toBe(len + 1);
    for (let i = 0; i <= len; i++) {
      const child = node.children[i] as InternalBTreeNode<K, V>;
      const childHasLower = i > 0 ? true : hasLower;
      const childLower = i > 0 ? (node.keys[i - 1] as K) : lowerBound;
      const childHasUpper = i < len ? true : hasUpper;
      const childUpper = i < len ? (node.keys[i] as K) : upperBound;

      checkNode(
        child,
        depth + 1,
        false,
        childHasLower,
        childLower,
        childHasUpper,
        childUpper
      );
    }
  };

  const root = internal._root as InternalBTreeNode<K, V>;
  checkNode(
    root,
    1,
    true,
    false,
    undefined as unknown as K,
    false,
    undefined as unknown as K
  );

  expect(visitedNodes).toBe(map.nodeCount);
  expect(totalKeys).toBe(oracle.size);
  expect(leafDepth).toBe(map.height);

  const sortedExpected = [...oracle.entries()].sort((a, b) => cmp(a[0], b[0]));
  const snapshot = map.toArray();
  expect(snapshot).toEqual(sortedExpected);
  expect(map.firstKey()).toBe(sortedExpected[0][0]);
  expect(map.firstEntry()).toEqual(sortedExpected[0]);
  expect(map.lastKey()).toBe(sortedExpected[sortedExpected.length - 1][0]);
  expect(map.lastEntry()).toEqual(sortedExpected[sortedExpected.length - 1]);

  for (const [k, v] of sortedExpected) {
    if (!map.has(k)) {
      expect(map.has(k)).toBe(true);
    }
    const actualVal = map.get(k);
    if (actualVal !== v) {
      expect(actualVal).toBe(v);
    }
  }
}

describe('BTreeMap', () => {
  describe('Initialization, validation, factories, NaN guard, and type guards', () => {
    it('initializes an empty map with zero nodes and default behavior', () => {
      const map = new BTreeMap<number, string>();

      expect(map.size).toBe(0);
      expect(map.height).toBe(0);
      expect(map.nodeCount).toBe(0);
      expect(map.minDegree).toBe(16);
      expect(map.isEmpty).toBe(true);
      expect(typeof map.comparator).toBe('function');
      expect(map.has(10)).toBe(false);
      expect(map.get(10)).toBeUndefined();
      expect(map.firstKey()).toBeUndefined();
      expect(map.lastKey()).toBeUndefined();
      expect(map.firstEntry()).toBeUndefined();
      expect(map.lastEntry()).toBeUndefined();
      expect(map.floorKey(10)).toBeUndefined();
      expect(map.floorEntry(10)).toBeUndefined();
      expect(map.ceilingKey(10)).toBeUndefined();
      expect(map.ceilingEntry(10)).toBeUndefined();
      expect(map.lowerKey(10)).toBeUndefined();
      expect(map.lowerEntry(10)).toBeUndefined();
      expect(map.higherKey(10)).toBeUndefined();
      expect(map.higherEntry(10)).toBeUndefined();
      expect(map.delete(10)).toBe(false);
      expect(map.pollFirst()).toBeUndefined();
      expect(map.pollLast()).toBeUndefined();
      expect(map.toArray()).toEqual([]);
      expect(map.toMap().size).toBe(0);
      expect(map.toJSON()).toEqual([]);
      expect(map.valueOf()).toEqual([]);
      expect(map.toString()).toBe('BTreeMap(0) {}');
      expect(Object.prototype.toString.call(map)).toBe('[object BTreeMap]');
    });

    it('validates comparator strictly', () => {
      expect(
        () =>
          new BTreeMap<number, number>(123 as unknown as Comparator<number>)
      ).toThrow(StdError);
    });

    it('guards against NaN keys when using defaultComparator', () => {
      const map = new BTreeMap<number, string>();
      map.set(10, 'ten').set(20, 'twenty');

      expect(() => map.set(Number.NaN, 'bad')).toThrow(StdError);
      expect(() =>
        map.extend([
          [30, 'thirty'],
          [Number.NaN, 'bad']
        ])
      ).toThrow(StdError);
      expect(map.size).toBe(3);

      expect(map.has(Number.NaN)).toBe(false);
      expect(map.get(Number.NaN)).toBeUndefined();
      expect(map.delete(Number.NaN)).toBe(false);
      expect(map.floorKey(Number.NaN)).toBeUndefined();
      expect(map.floorEntry(Number.NaN)).toBeUndefined();
      expect(map.ceilingKey(Number.NaN)).toBeUndefined();
      expect(map.ceilingEntry(Number.NaN)).toBeUndefined();
      expect(map.lowerKey(Number.NaN)).toBeUndefined();
      expect(map.lowerEntry(Number.NaN)).toBeUndefined();
      expect(map.higherKey(Number.NaN)).toBeUndefined();
      expect(map.higherEntry(Number.NaN)).toBeUndefined();
      expect(map.toArray()).toEqual([
        [10, 'ten'],
        [20, 'twenty'],
        [30, 'thirty']
      ]);
    });

    it('supports BTreeMap.from() for numbers, strings, bigints, custom objects, and existing trees', () => {
      const fromNums = BTreeMap.from([
        [30, 'c'],
        [10, 'a'],
        [20, 'b']
      ]);
      expect(fromNums.toArray()).toEqual([
        [10, 'a'],
        [20, 'b'],
        [30, 'c']
      ]);

      // Cloning fast-path when source is BTreeMap with identical comparator
      const clonedFast = BTreeMap.from(fromNums);
      expect(clonedFast).not.toBe(fromNums);
      expect(clonedFast.toArray()).toEqual(fromNums.toArray());

      // Rebuild under a different comparator
      const reversed = BTreeMap.from(fromNums, reverseComparator);
      expect(reversed.toArray()).toEqual([
        [30, 'c'],
        [20, 'b'],
        [10, 'a']
      ]);

      const fromStrings = BTreeMap.from([
        ['b', 2],
        ['a', 1],
        ['c', 3]
      ]);
      expect(fromStrings.toArray()).toEqual([
        ['a', 1],
        ['b', 2],
        ['c', 3]
      ]);

      const fromBigInts = BTreeMap.from([
        [30n, 'thirty'],
        [10n, 'ten'],
        [20n, 'twenty']
      ]);
      expect(fromBigInts.toArray()).toEqual([
        [10n, 'ten'],
        [20n, 'twenty'],
        [30n, 'thirty']
      ]);

      interface Item {
        id: number;
      }
      const fromObjs = BTreeMap.from<Item, string>(
        [
          [{ id: 2 }, 'two'],
          [{ id: 1 }, 'one']
        ],
        (a, b) => a.id - b.id
      );
      expect(fromObjs.firstKey()).toEqual({ id: 1 });
      expect(fromObjs.lastKey()).toEqual({ id: 2 });
    });

    it('handles monotonic rightmost-append fast-path, duplicates, and out-of-order bailout in from()/extend()', () => {
      interface BoxKey {
        id: number;
        label: string;
      }
      const cmp: Comparator<BoxKey> = (a, b) => a.id - b.id;

      const k1: BoxKey = { id: 1, label: 'first' };
      const k1Dup: BoxKey = { id: 1, label: 'dup' };
      const k2: BoxKey = { id: 2, label: 'second' };

      // Monotonic prefix with consecutive duplicate followed by out-of-order element (custom comparator)
      const custom = BTreeMap.from<BoxKey, number>(
        [
          [k1, 10],
          [k1Dup, 11],
          [k2, 20],
          [{ id: 0, label: 'zero' }, 0]
        ],
        cmp
      );
      expect(custom.size).toBe(3);
      expect(custom.get(k1)).toBe(11);
      expect(custom.toArray()[1][0]).toBe(k1); // Original key reference preserved

      // Large monotonic load crossing multiple leaf splits + non-monotonic tail
      const entries: [number, number][] = [];
      for (let i = 0; i < 700; i++) {
        entries.push([i * 2, i]);
      }
      // Consecutive duplicate and out-of-order insertion at the end
      entries.push([1398, 9999]);
      entries.push([5, 555]);

      const map = BTreeMap.from(entries);
      const oracle = new Map<number, number>();
      for (const [k, v] of entries) {
        oracle.set(k, v);
      }
      expect(map.height).toBeGreaterThanOrEqual(3);
      assertBTreeInvariants(map, oracle, map.comparator);

      // Extend already non-empty map monotonically then out-of-order
      const more: [number, number][] = [
        [2000, 1],
        [2002, 2],
        [2002, 3],
        [3, 777]
      ];
      map.extend(more);
      for (const [k, v] of more) {
        oracle.set(k, v);
      }
      assertBTreeInvariants(map, oracle, map.comparator);
    });

    it('identifies instances via isBTreeMap() and formats strings/JSON/inspect', () => {
      const map = new BTreeMap<string, string | number>();
      expect(map.toString()).toBe('BTreeMap(0) {}');

      map.set('b', 42).set('a', 'hello');
      expect(map.toString()).toBe(
        "BTreeMap(2) { 'a' => 'hello', 'b' => 42 }"
      );

      // Multi-level toString order check
      const multi = new BTreeMap<number, number>();
      for (let i = 40; i >= 1; i--) {
        multi.set(i, i);
      }
      expect(multi.height).toBe(2);
      expect(multi.toString().startsWith('BTreeMap(40) { 1 => 1, 2 => 2,')).toBe(
        true
      );
      expect(multi.toString().endsWith(', 40 => 40 }')).toBe(true);

      const inspectFn = (map as unknown as Record<symbol, () => string>)[
        Symbol.for('nodejs.util.inspect.custom')
        ];
      expect(inspectFn.call(map)).toBe(map.toString());
      expect(map.toJSON()).toEqual(map.toArray());
      expect(map.valueOf()).toEqual(map.toArray());

      expect(BTreeMap.isBTreeMap(map)).toBe(true);
      expect(BTreeMap.isBTreeMap(null)).toBe(false);
      expect(BTreeMap.isBTreeMap(undefined)).toBe(false);
      expect(BTreeMap.isBTreeMap(123)).toBe(false);
      expect(BTreeMap.isBTreeMap('btree')).toBe(false);
      expect(BTreeMap.isBTreeMap([])).toBe(false);
      expect(BTreeMap.isBTreeMap(new Map())).toBe(false);
      expect(BTreeMap.isBTreeMap({})).toBe(false);
      expect(BTreeMap.isBTreeMap({ _isBTreeMap: false })).toBe(false);
    });
  });

  describe('Core CRUD, key preservation, multi-level B-Tree balancing, and poll operations', () => {
    it('preserves existing key instance on update, handles undefined values and -0/+0', () => {
      interface TagKey {
        id: number;
        tag: string;
      }
      const keyCmp: Comparator<TagKey> = (a, b) => a.id - b.id;
      const map = new BTreeMap<TagKey, number | undefined>(keyCmp);

      const originalKey: TagKey = { id: 1, tag: 'original' };
      const duplicateKey: TagKey = { id: 1, tag: 'new-tag' };

      expect(map.set(originalKey, 100)).toBe(map);
      expect(map.set(duplicateKey, undefined)).toBe(map);
      expect(map.size).toBe(1);
      expect(map.has({ id: 1, tag: 'probe' })).toBe(true);
      expect(map.get({ id: 1, tag: 'probe' })).toBeUndefined();
      expect(map.firstKey()).toBe(originalKey);
      expect(map.firstEntry()).toEqual([originalKey, undefined]);

      // -0 and +0 compare equal under defaultComparator
      const numMap = new BTreeMap<number, string>();
      numMap.set(-0, 'neg').set(0, 'pos');
      expect(numMap.size).toBe(1);
      expect(Object.is(numMap.firstKey(), -0)).toBe(true);
      expect(numMap.get(0)).toBe('pos');
    });

    it('maintains all B-Tree invariants across multi-level (height >= 3) ascending and descending workloads', () => {
      const asc = new BTreeMap<number, number>();
      const ascOracle = new Map<number, number>();
      for (let i = 0; i < 1000; i++) {
        asc.set(i, i * 10);
        ascOracle.set(i, i * 10);
        if (i % 100 === 0) {
          assertBTreeInvariants(asc, ascOracle, asc.comparator);
        }
      }
      expect(asc.height).toBeGreaterThanOrEqual(3);
      assertBTreeInvariants(asc, ascOracle, asc.comparator);

      // Delete every even key across internal and leaf nodes
      for (let i = 0; i < 1000; i += 2) {
        expect(asc.delete(i)).toBe(true);
        expect(asc.delete(i)).toBe(false);
        ascOracle.delete(i);
      }
      assertBTreeInvariants(asc, ascOracle, asc.comparator);

      // Delete remaining keys down to 0 (cascading merges and root collapses)
      for (let i = 1; i < 1000; i += 2) {
        expect(asc.delete(i)).toBe(true);
        ascOracle.delete(i);
        if (i % 99 === 0) {
          assertBTreeInvariants(asc, ascOracle, asc.comparator);
        }
      }
      assertBTreeInvariants(asc, ascOracle, asc.comparator);

      const desc = new BTreeMap<number, number>();
      const descOracle = new Map<number, number>();
      for (let i = 1000; i >= 1; i--) {
        desc.set(i, i);
        descOracle.set(i, i);
      }
      expect(desc.height).toBeGreaterThanOrEqual(3);
      assertBTreeInvariants(desc, descOracle, desc.comparator);

      for (let i = 1000; i >= 1; i--) {
        expect(desc.delete(i)).toBe(true);
        descOracle.delete(i);
        if (i % 100 === 0) {
          assertBTreeInvariants(desc, descOracle, desc.comparator);
        }
      }
      assertBTreeInvariants(desc, descOracle, desc.comparator);
    });

    it('supports pollFirst() and pollLast() across empty, single, and multi-level trees', () => {
      const map = new BTreeMap<number, string>();
      expect(map.pollFirst()).toBeUndefined();
      expect(map.pollLast()).toBeUndefined();

      map.set(30, 'thirty').set(10, 'ten').set(20, 'twenty').set(40, 'forty');
      expect(map.pollFirst()).toEqual([10, 'ten']);
      expect(map.size).toBe(3);
      expect(map.firstKey()).toBe(20);

      expect(map.pollLast()).toEqual([40, 'forty']);
      expect(map.size).toBe(2);
      expect(map.lastKey()).toBe(30);

      expect(map.pollFirst()).toEqual([20, 'twenty']);
      expect(map.size).toBe(1);
      expect(map.firstKey()).toBe(30);
      expect(map.lastKey()).toBe(30);

      expect(map.pollLast()).toEqual([30, 'thirty']);
      expect(map.size).toBe(0);
      expect(map.height).toBe(0);
      expect(map.nodeCount).toBe(0);
      expect(map.isEmpty).toBe(true);
      expect(map.pollFirst()).toBeUndefined();
      expect(map.pollLast()).toBeUndefined();

      // Multi-level pollFirst/pollLast drain
      const multi = new BTreeMap<number, number>();
      const oracle = new Map<number, number>();
      for (let i = 0; i < 600; i++) {
        multi.set(i, i * 3);
        oracle.set(i, i * 3);
      }
      expect(multi.height).toBeGreaterThanOrEqual(3);

      let lo = 0;
      let hi = 599;
      while (lo <= hi) {
        if ((lo + hi) % 2 === 0) {
          expect(multi.pollFirst()).toEqual([lo, lo * 3]);
          oracle.delete(lo);
          lo++;
        } else {
          expect(multi.pollLast()).toEqual([hi, hi * 3]);
          oracle.delete(hi);
          hi--;
        }
        if ((hi - lo) % 100 === 0) {
          assertBTreeInvariants(multi, oracle, multi.comparator);
        }
      }
      assertBTreeInvariants(multi, oracle, multi.comparator);
    });
  });

  describe('Neighbor queries: floor*, ceiling*, lower*, higher*', () => {
    it('returns exact neighbor keys and isolated fresh tuples on *Entry()', () => {
      const map = new BTreeMap<number, string>();
      map.set(10, 'a').set(20, 'b').set(30, 'c').set(40, 'd').set(50, 'e');

      expect(map.floorKey(5)).toBeUndefined();
      expect(map.floorEntry(5)).toBeUndefined();
      expect(map.lowerKey(5)).toBeUndefined();
      expect(map.lowerEntry(5)).toBeUndefined();
      expect(map.ceilingKey(5)).toBe(10);
      expect(map.ceilingEntry(5)).toEqual([10, 'a']);
      expect(map.higherKey(5)).toBe(10);
      expect(map.higherEntry(5)).toEqual([10, 'a']);

      expect(map.floorKey(10)).toBe(10);
      expect(map.floorEntry(10)).toEqual([10, 'a']);
      expect(map.lowerKey(10)).toBeUndefined();
      expect(map.lowerEntry(10)).toBeUndefined();
      expect(map.ceilingKey(10)).toBe(10);
      expect(map.ceilingEntry(10)).toEqual([10, 'a']);
      expect(map.higherKey(10)).toBe(20);
      expect(map.higherEntry(10)).toEqual([20, 'b']);

      expect(map.floorKey(25)).toBe(20);
      expect(map.floorEntry(25)).toEqual([20, 'b']);
      expect(map.lowerKey(25)).toBe(20);
      expect(map.lowerEntry(25)).toEqual([20, 'b']);
      expect(map.ceilingKey(25)).toBe(30);
      expect(map.ceilingEntry(25)).toEqual([30, 'c']);
      expect(map.higherKey(25)).toBe(30);
      expect(map.higherEntry(25)).toEqual([30, 'c']);

      expect(map.floorKey(30)).toBe(30);
      expect(map.lowerKey(30)).toBe(20);
      expect(map.ceilingKey(30)).toBe(30);
      expect(map.higherKey(30)).toBe(40);

      expect(map.floorKey(50)).toBe(50);
      expect(map.lowerKey(50)).toBe(40);
      expect(map.ceilingKey(50)).toBe(50);
      expect(map.higherKey(50)).toBeUndefined();
      expect(map.higherEntry(50)).toBeUndefined();

      expect(map.floorKey(55)).toBe(50);
      expect(map.floorEntry(55)).toEqual([50, 'e']);
      expect(map.lowerKey(55)).toBe(50);
      expect(map.lowerEntry(55)).toEqual([50, 'e']);
      expect(map.ceilingKey(55)).toBeUndefined();
      expect(map.ceilingEntry(55)).toBeUndefined();
      expect(map.higherKey(55)).toBeUndefined();
      expect(map.higherEntry(55)).toBeUndefined();

      const entry = map.floorEntry(30)!;
      entry[1] = 'mutated';
      expect(map.get(30)).toBe('c');
    });

    it('resolves neighbor queries accurately across multi-level internal and leaf nodes', () => {
      const map = new BTreeMap<number, number>();
      for (let i = 0; i < 600; i++) {
        map.set(i * 2, i); // even numbers 0 .. 1198
      }
      expect(map.height).toBeGreaterThanOrEqual(3);

      // Probe both exact keys (likely landing in internal nodes and leaves) and gaps (odd keys)
      for (let probe = -2; probe <= 1200; probe += 17) {
        const expectedFloor =
          probe < 0 ? undefined : Math.min(1198, probe - (probe % 2));
        const expectedCeil =
          probe > 1198
            ? undefined
            : Math.max(0, probe % 2 === 0 ? probe : probe + 1);
        const expectedLower =
          probe <= 0
            ? undefined
            : Math.min(1198, probe % 2 === 0 ? probe - 2 : probe - 1);
        const expectedHigher =
          probe >= 1198
            ? undefined
            : Math.max(0, probe % 2 === 0 ? probe + 2 : probe + 1);

        expect(map.floorKey(probe)).toBe(expectedFloor);
        expect(map.ceilingKey(probe)).toBe(expectedCeil);
        expect(map.lowerKey(probe)).toBe(expectedLower);
        expect(map.higherKey(probe)).toBe(expectedHigher);
      }
    });
  });

  describe('clear(), trim(), clone(), copyFrom(), extend(), toArray()', () => {
    it('compacts via trim() and clears cleanly without leaking', () => {
      const map = new BTreeMap<number, number>();
      const oracle = new Map<number, number>();

      for (let i = 0; i < 600; i++) {
        map.set(i, i * 2);
        oracle.set(i, i * 2);
      }
      expect(map.height).toBeGreaterThanOrEqual(3);

      for (let i = 0; i < 520; i++) {
        expect(map.delete(i)).toBe(true);
        oracle.delete(i);
      }
      expect(map.size).toBe(80);
      assertBTreeInvariants(map, oracle, map.comparator);

      expect(map.trim()).toBe(map);
      assertBTreeInvariants(map, oracle, map.comparator);

      expect(map.clear()).toBe(map);
      expect(map.size).toBe(0);
      expect(map.height).toBe(0);
      expect(map.nodeCount).toBe(0);
      expect(map.isEmpty).toBe(true);
      oracle.clear();
      assertBTreeInvariants(map, oracle, map.comparator);

      // Idempotent trim on empty map
      expect(map.trim()).toBe(map);
      expect(map.trim()).toBe(map);

      map.set(77, 777);
      oracle.set(77, 777);
      assertBTreeInvariants(map, oracle, map.comparator);
    });

    it('clone(), copyFrom(), extend(), and toArray() enforce strict structural isolation', () => {
      const origin = new BTreeMap<number, string>();
      for (let i = 0; i < 120; i++) {
        origin.set(i * 10, `v${i}`);
      }
      origin.delete(200);
      origin.delete(500);

      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      expect(cloned.height).toBe(origin.height);
      expect(cloned.nodeCount).toBe(origin.nodeCount);
      expect(cloned.toArray()).toEqual(origin.toArray());

      // Mutating clone leaves origin untouched
      cloned.set(9999, 'extra').delete(100);
      expect(origin.has(100)).toBe(true);
      expect(origin.has(9999)).toBe(false);
      expect(origin.size).toBe(118);

      // Self copyFrom
      expect(origin.copyFrom(origin)).toBe(origin);

      // copyFrom into map with different comparator
      const dst = new BTreeMap<number, string>(reverseComparator);
      dst.set(999, 'stale');
      expect(dst.copyFrom(origin)).toBe(dst);
      expect(dst.comparator).toBe(origin.comparator);
      expect(dst.has(999)).toBe(false);
      expect(dst.toArray()).toEqual(origin.toArray());
      assertBTreeInvariants(dst, origin.toMap(), dst.comparator);

      // Mutating dst does not affect origin
      dst.delete(0);
      expect(origin.has(0)).toBe(true);

      // copyFrom empty source
      const empty = new BTreeMap<number, string>();
      expect(dst.copyFrom(empty)).toBe(dst);
      expect(dst.size).toBe(0);
      expect(dst.height).toBe(0);
      expect(dst.nodeCount).toBe(0);
      expect(dst.isEmpty).toBe(true);

      // Invalid copyFrom source
      expect(() =>
        dst.copyFrom({} as unknown as BTreeMap<number, string>)
      ).toThrow(StdError);

      // toArray() tuple isolation
      const arr = origin.toArray();
      arr[0][1] = 'corrupted';
      expect(origin.get(0)).toBe('v0');
    });
  });

  describe('Randomized reference oracle churn', () => {
    it('matches reference oracle and preserves all B-Tree invariants across 3,000 operations', () => {
      const map = new BTreeMap<number, number>();
      const oracle = new Map<number, number>();

      let seed = 0x517cc1b7;
      const nextRand = (): number => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return seed >>> 0;
      };

      const oracleFloor = (target: number): number | undefined => {
        let best: number | undefined;
        for (const k of oracle.keys()) {
          if (k <= target && (best === undefined || k > best)) {
            best = k;
          }
        }
        return best;
      };

      const oracleCeiling = (target: number): number | undefined => {
        let best: number | undefined;
        for (const k of oracle.keys()) {
          if (k >= target && (best === undefined || k < best)) {
            best = k;
          }
        }
        return best;
      };

      const oracleLower = (target: number): number | undefined => {
        let best: number | undefined;
        for (const k of oracle.keys()) {
          if (k < target && (best === undefined || k > best)) {
            best = k;
          }
        }
        return best;
      };

      const oracleHigher = (target: number): number | undefined => {
        let best: number | undefined;
        for (const k of oracle.keys()) {
          if (k > target && (best === undefined || k < best)) {
            best = k;
          }
        }
        return best;
      };

      let maxObservedHeight = 0;

      for (let step = 0; step < 3000; step++) {
        const op = nextRand() % 16;
        const key = nextRand() % 6000;
        const drainPhase = step >= 2000 && step < 2800;

        if ((!drainPhase && op <= 11) || (drainPhase && op <= 2)) {
          const val = nextRand() % 50_000;
          map.set(key, val);
          oracle.set(key, val);
        } else if ((!drainPhase && op === 12) || (drainPhase && op <= 4)) {
          expect(map.has(key)).toBe(oracle.has(key));
          expect(map.get(key)).toBe(oracle.get(key));
        } else if ((!drainPhase && op === 13) || (drainPhase && op <= 10)) {
          const actual = map.delete(key);
          const expected = oracle.delete(key);
          expect(actual).toBe(expected);
        } else if (
          (!drainPhase && op === 14 && step % 2 === 0) ||
          (drainPhase && op <= 12)
        ) {
          const expectedFirst =
            oracle.size === 0 ? undefined : Math.min(...oracle.keys());
          const actual = map.pollFirst();
          if (expectedFirst === undefined) {
            expect(actual).toBeUndefined();
          } else {
            expect(actual).toEqual([expectedFirst, oracle.get(expectedFirst)!]);
            oracle.delete(expectedFirst);
          }
        } else if (drainPhase && op <= 14) {
          const expectedLast =
            oracle.size === 0 ? undefined : Math.max(...oracle.keys());
          const actual = map.pollLast();
          if (expectedLast === undefined) {
            expect(actual).toBeUndefined();
          } else {
            expect(actual).toEqual([expectedLast, oracle.get(expectedLast)!]);
            oracle.delete(expectedLast);
          }
        } else if (op === 14) {
          expect(map.floorKey(key)).toBe(oracleFloor(key));
          expect(map.ceilingKey(key)).toBe(oracleCeiling(key));
          expect(map.lowerKey(key)).toBe(oracleLower(key));
          expect(map.higherKey(key)).toBe(oracleHigher(key));
        } else if (op === 15 && step % 25 === 0) {
          map.trim();
        }

        if (map.height > maxObservedHeight) {
          maxObservedHeight = map.height;
        }

        if (step === 2800) {
          map.clear();
          oracle.clear();
        }

        if (step % 50 === 0) {
          assertBTreeInvariants(map, oracle, map.comparator);
        }
      }

      expect(maxObservedHeight).toBeGreaterThanOrEqual(3);
      assertBTreeInvariants(map, oracle, map.comparator);

      const cloned = map.clone();
      assertBTreeInvariants(cloned, oracle, cloned.comparator);

      const copied = new BTreeMap<number, number>(reverseComparator);
      copied.copyFrom(map);
      assertBTreeInvariants(copied, oracle, copied.comparator);
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlySortedMap<number, string> = new BTreeMap<
        number,
        string
      >();

      // @ts-expect-error set is absent on readonly sorted map view
      ro.set(1, 'a');
      // @ts-expect-error delete is absent on readonly sorted map view
      ro.delete(1);
      // @ts-expect-error pollFirst is absent on readonly sorted map view
      ro.pollFirst();
      // @ts-expect-error pollLast is absent on readonly sorted map view
      ro.pollLast();
      // @ts-expect-error clear is absent on readonly sorted map view
      ro.clear();
      // @ts-expect-error trim is absent on readonly sorted map view
      ro.trim();
      // @ts-expect-error extend is absent on readonly sorted map view
      ro.extend([[1, 'a']]);

      // @ts-expect-error comparator is required for object keys
      new BTreeMap<{ id: number }, string>();
      // @ts-expect-error comparator is required for mixed union keys
      new BTreeMap<number | string, string>();
      // @ts-expect-error BTreeMap.from requires comparator for object keys
      BTreeMap.from([[{ id: 1 }, 'a']]);
      // @ts-expect-error BTreeMap.from requires comparator for mixed union keys
      BTreeMap.from([
        [1, 'a'],
        ['x', 'b']
      ]);

      const map = new BTreeMap<number, string>();
      // @ts-expect-error key must be number
      map.set('wrong', 'a');
      // @ts-expect-error value must be string
      map.set(1, 123);
      // @ts-expect-error has key must be number
      map.has('wrong');
      // @ts-expect-error get key must be number
      map.get('wrong');
      // @ts-expect-error floorKey key must be number
      map.floorKey('wrong');
      // @ts-expect-error ceilingEntry key must be number
      map.ceilingEntry('wrong');
      // @ts-expect-error lowerKey key must be number
      map.lowerKey('wrong');
      // @ts-expect-error higherEntry key must be number
      map.higherEntry('wrong');
      // @ts-expect-error copyFrom requires matching key/value types
      map.copyFrom(new BTreeMap<string, string>());
      // @ts-expect-error copyFrom requires matching value type
      map.copyFrom(new BTreeMap<number, number>());
    };

    it('satisfies IReadonlySortedMap / ISortedMap / IBTreeMap / IExtendable hierarchy', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<BTreeMap<number, string>>().toExtend<
        IBTreeMap<number, string>
      >();
      expectTypeOf<BTreeMap<number, string>>().toExtend<
        ISortedMap<number, string>
      >();
      expectTypeOf<BTreeMap<number, string>>().toExtend<
        IReadonlySortedMap<number, string>
      >();
      expectTypeOf<BTreeMap<number, string>>().toExtend<
        IExtendable<readonly [number, string]>
      >();
    });
  });
});