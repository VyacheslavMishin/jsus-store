// tests/containers/sorted/red-black-tree-map/red-black-tree-map.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import type { Comparator, IExtendable } from '../../../../src';
import { reverseComparator } from '../../../../src/algorithms/sorting';
import { RedBlackTreeMap } from '../../../../src/containers/sorted/red-black-tree-map';
import type {
  IReadonlySortedMap,
  IRedBlackTreeMap,
  ISortedMap
} from '../../../../src/containers/sorted/red-black-tree-map';

interface InternalRbtState<K, V> {
  _nodes: Int32Array;
  _keys: K[];
  _values: V[];
  _size: number;
  _root: number;
  _minNode: number;
  _maxNode: number;
  _comparator: Comparator<K>;
}

function assertRedBlackTreeInvariants<K, V>(
  map: RedBlackTreeMap<K, V>,
  oracle: Map<K, V>,
  cmp: Comparator<K>
): void {
  expect(map.size).toBe(oracle.size);
  expect(map.isEmpty).toBe(oracle.size === 0);
  expect(map.capacity).toBeGreaterThanOrEqual(map.size);

  const internal = map as unknown as InternalRbtState<K, V>;
  const nodes = internal._nodes;
  const keys = internal._keys;

  if (oracle.size === 0) {
    expect(internal._root).toBe(-1);
    expect(internal._minNode).toBe(-1);
    expect(internal._maxNode).toBe(-1);
    expect(map.firstKey()).toBeUndefined();
    expect(map.lastKey()).toBeUndefined();
    expect(map.firstEntry()).toBeUndefined();
    expect(map.lastEntry()).toBeUndefined();
    expect(map.toArray()).toEqual([]);
    expect(map.toMap().size).toBe(0);
    return;
  }

  // Property 2: Root is always BLACK (0) and has NIL (-1) parent
  expect(internal._root).not.toBe(-1);
  expect(nodes[(internal._root << 2) + 2]).toBe(-1);
  expect(nodes[(internal._root << 2) + 3]).toBe(0);

  let visited = 0;
  const checkSubtree = (node: number, expectedParent: number): number => {
    if (node === -1) {
      return 1;
    }

    visited++;
    const base = node << 2;
    const left = nodes[base];
    const right = nodes[base + 1];
    const parent = nodes[base + 2];
    const color = nodes[base + 3];

    expect(parent).toBe(expectedParent);
    expect(color === 0 || color === 1).toBe(true); // Property 1

    if (left !== -1) {
      expect(cmp(keys[left], keys[node])).toBeLessThan(0);
      if (color === 1) {
        expect(nodes[(left << 2) + 3]).toBe(0); // Property 4 (no red-red)
      }
    }

    if (right !== -1) {
      expect(cmp(keys[right], keys[node])).toBeGreaterThan(0);
      if (color === 1) {
        expect(nodes[(right << 2) + 3]).toBe(0); // Property 4 (no red-red)
      }
    }

    const leftBh = checkSubtree(left, node);
    const rightBh = checkSubtree(right, node);
    expect(leftBh).toBe(rightBh); // Property 5 (uniform black-height)

    return leftBh + (color === 0 ? 1 : 0);
  };

  checkSubtree(internal._root, -1);
  expect(visited).toBe(oracle.size);

  // Verify _minNode and _maxNode caches match leftmost/rightmost nodes
  let expectedMin = internal._root;
  while (nodes[expectedMin << 2] !== -1) {
    expectedMin = nodes[expectedMin << 2];
  }
  let expectedMax = internal._root;
  while (nodes[(expectedMax << 2) + 1] !== -1) {
    expectedMax = nodes[(expectedMax << 2) + 1];
  }
  expect(internal._minNode).toBe(expectedMin);
  expect(internal._maxNode).toBe(expectedMax);

  // Compare ordered snapshot and individual queries against sorted oracle
  const sortedExpected = [...oracle.entries()].sort((a, b) => cmp(a[0], b[0]));
  const snapshot = map.toArray();
  expect(snapshot).toEqual(sortedExpected);
  expect(map.firstKey()).toBe(sortedExpected[0][0]);
  expect(map.firstEntry()).toEqual(sortedExpected[0]);
  expect(map.lastKey()).toBe(sortedExpected[sortedExpected.length - 1][0]);
  expect(map.lastEntry()).toEqual(sortedExpected[sortedExpected.length - 1]);

  for (const [k, v] of sortedExpected) {
    expect(map.has(k)).toBe(true);
    expect(map.get(k)).toBe(v);
  }
}

describe('RedBlackTreeMap', () => {
  describe('Initialization, validation, factories, NaN guard, and type guards', () => {
    it('initializes an empty map with deferred allocation and default behavior', () => {
      const map = new RedBlackTreeMap<number, string>();

      expect(map.size).toBe(0);
      expect(map.capacity).toBe(0);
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
      expect(map.toString()).toBe('RedBlackTreeMap(0) {}');
      expect(Object.prototype.toString.call(map)).toBe(
        '[object RedBlackTreeMap]'
      );
    });

    it('validates initialCapacity, ensureCapacity, and comparator strictly', () => {
      expect(() => new RedBlackTreeMap<number, number>(undefined, -1)).toThrow(
        RangeError
      );
      expect(() => new RedBlackTreeMap<number, number>(undefined, 1.5)).toThrow(
        RangeError
      );
      expect(
        () => new RedBlackTreeMap<number, number>(undefined, Number.NaN)
      ).toThrow(RangeError);
      expect(
        () =>
          new RedBlackTreeMap<number, number>(
            undefined,
            Number.POSITIVE_INFINITY
          )
      ).toThrow(RangeError);
      expect(
        () => new RedBlackTreeMap<number, number>(undefined, 0x10000000)
      ).toThrow(RangeError);
      expect(
        () =>
          new RedBlackTreeMap<number, number>(
            undefined,
            '16' as unknown as number
          )
      ).toThrow(RangeError);
      expect(
        () =>
          new RedBlackTreeMap<number, number>(
            123 as unknown as Comparator<number>
          )
      ).toThrow(TypeError);

      const prealloc = new RedBlackTreeMap<number, string>(undefined, 32);
      expect(prealloc.size).toBe(0);
      expect(prealloc.capacity).toBe(32);

      expect(() => prealloc.ensureCapacity(-1)).toThrow(RangeError);
      expect(() => prealloc.ensureCapacity(0x10000000)).toThrow(RangeError);
      expect(prealloc.ensureCapacity(16)).toBe(prealloc);
      expect(prealloc.capacity).toBe(32);

      prealloc.set(5, 'five').set(2, 'two');
      expect(prealloc.ensureCapacity(64)).toBe(prealloc);
      expect(prealloc.capacity).toBe(64);
      expect(prealloc.toArray()).toEqual([
        [2, 'two'],
        [5, 'five']
      ]);
    });

    it('guards against NaN keys when using defaultComparator', () => {
      const map = new RedBlackTreeMap<number, string>();
      map.set(10, 'ten').set(20, 'twenty');

      expect(() => map.set(Number.NaN, 'bad')).toThrow(TypeError);
      expect(map.size).toBe(2);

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
        [20, 'twenty']
      ]);
    });

    it('supports RedBlackTreeMap.from() for numbers, strings, bigints, custom objects, and existing trees', () => {
      const fromNums = RedBlackTreeMap.from([
        [30, 'c'],
        [10, 'a'],
        [20, 'b']
      ]);
      expect(fromNums.toArray()).toEqual([
        [10, 'a'],
        [20, 'b'],
        [30, 'c']
      ]);

      // Cloning fast-path when source is RedBlackTreeMap with identical comparator
      const clonedFast = RedBlackTreeMap.from(fromNums);
      expect(clonedFast).not.toBe(fromNums);
      expect(clonedFast.toArray()).toEqual(fromNums.toArray());

      // Rebuild under a different comparator
      const reversed = RedBlackTreeMap.from(fromNums, reverseComparator);
      expect(reversed.toArray()).toEqual([
        [30, 'c'],
        [20, 'b'],
        [10, 'a']
      ]);

      const fromStrings = RedBlackTreeMap.from([
        ['b', 2],
        ['a', 1],
        ['c', 3]
      ]);
      expect(fromStrings.toArray()).toEqual([
        ['a', 1],
        ['b', 2],
        ['c', 3]
      ]);

      const fromBigInts = RedBlackTreeMap.from([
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
      const fromObjs = RedBlackTreeMap.from<Item, string>(
        [
          [{ id: 2 }, 'two'],
          [{ id: 1 }, 'one']
        ],
        (a, b) => a.id - b.id
      );
      expect(fromObjs.firstKey()).toEqual({ id: 1 });
      expect(fromObjs.lastKey()).toEqual({ id: 2 });
    });

    it('identifies instances via isRedBlackTreeMap() and formats strings/JSON/inspect', () => {
      const map = new RedBlackTreeMap<string, string | number>();
      expect(map.toString()).toBe('RedBlackTreeMap(0) {}');

      map.set('b', 42).set('a', 'hello');
      expect(map.toString()).toBe(
        "RedBlackTreeMap(2) { 'a' => 'hello', 'b' => 42 }"
      );

      const inspectFn = (map as unknown as Record<symbol, () => string>)[
        Symbol.for('nodejs.util.inspect.custom')
        ];
      expect(inspectFn.call(map)).toBe(map.toString());
      expect(map.toJSON()).toEqual(map.toArray());
      expect(map.valueOf()).toEqual(map.toArray());

      expect(RedBlackTreeMap.isRedBlackTreeMap(map)).toBe(true);
      expect(RedBlackTreeMap.isRedBlackTreeMap(null)).toBe(false);
      expect(RedBlackTreeMap.isRedBlackTreeMap(undefined)).toBe(false);
      expect(RedBlackTreeMap.isRedBlackTreeMap(123)).toBe(false);
      expect(RedBlackTreeMap.isRedBlackTreeMap('rbt')).toBe(false);
      expect(RedBlackTreeMap.isRedBlackTreeMap([])).toBe(false);
      expect(RedBlackTreeMap.isRedBlackTreeMap(new Map())).toBe(false);
      expect(RedBlackTreeMap.isRedBlackTreeMap({})).toBe(false);
      expect(
        RedBlackTreeMap.isRedBlackTreeMap({ _isRedBlackTreeMap: false })
      ).toBe(false);
    });
  });

  describe('Core CRUD, key preservation, Red-Black balancing, and poll operations', () => {
    it('preserves existing key instance on update, handles undefined values and -0/+0', () => {
      interface TagKey {
        id: number;
        tag: string;
      }
      const keyCmp: Comparator<TagKey> = (a, b) => a.id - b.id;
      const map = new RedBlackTreeMap<TagKey, number | undefined>(keyCmp);

      const originalKey: TagKey = { id: 1, tag: 'original' };
      const duplicateKey: TagKey = { id: 1, tag: 'new-tag' };

      expect(map.set(originalKey, 100)).toBe(map);
      expect(map.set(duplicateKey, undefined)).toBe(map);
      expect(map.size).toBe(1);
      expect(map.has({ id: 1, tag: 'probe' })).toBe(true);
      expect(map.get({ id: 1, tag: 'probe' })).toBeUndefined();
      // Key object reference remains originalKey, only value updated
      expect(map.firstKey()).toBe(originalKey);
      expect(map.firstEntry()).toEqual([originalKey, undefined]);

      // -0 and +0 compare equal under defaultComparator
      const numMap = new RedBlackTreeMap<number, string>();
      numMap.set(-0, 'neg').set(0, 'pos');
      expect(numMap.size).toBe(1);
      expect(Object.is(numMap.firstKey(), -0)).toBe(true);
      expect(numMap.get(0)).toBe('pos');
    });

    it('maintains all 5 RBT invariants under ascending and descending sequential workloads', () => {
      const asc = new RedBlackTreeMap<number, number>();
      const ascOracle = new Map<number, number>();
      for (let i = 0; i < 200; i++) {
        asc.set(i, i * 10);
        ascOracle.set(i, i * 10);
        if (i % 20 === 0) {
          assertRedBlackTreeInvariants(asc, ascOracle, asc.comparator);
        }
      }
      assertRedBlackTreeInvariants(asc, ascOracle, asc.comparator);

      // Delete from middle, left, right, and alternating ends
      for (let i = 0; i < 200; i += 2) {
        expect(asc.delete(i)).toBe(true);
        ascOracle.delete(i);
      }
      assertRedBlackTreeInvariants(asc, ascOracle, asc.comparator);

      const desc = new RedBlackTreeMap<number, number>();
      const descOracle = new Map<number, number>();
      for (let i = 200; i >= 1; i--) {
        desc.set(i, i);
        descOracle.set(i, i);
      }
      assertRedBlackTreeInvariants(desc, descOracle, desc.comparator);

      for (let i = 200; i >= 1; i--) {
        expect(desc.delete(i)).toBe(true);
        descOracle.delete(i);
        if (i % 25 === 0) {
          assertRedBlackTreeInvariants(desc, descOracle, desc.comparator);
        }
      }
      assertRedBlackTreeInvariants(desc, descOracle, desc.comparator);
    });

    it('supports pollFirst() and pollLast() across empty, single, and multi-node trees', () => {
      const map = new RedBlackTreeMap<number, string>();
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
      expect(map.isEmpty).toBe(true);
      expect(map.pollFirst()).toBeUndefined();
      expect(map.pollLast()).toBeUndefined();
    });
  });

  describe('Neighbor queries: floor*, ceiling*, lower*, higher*', () => {
    it('returns exact neighbor keys and isolated fresh tuples on *Entry()', () => {
      const map = new RedBlackTreeMap<number, string>();
      map.set(10, 'a').set(20, 'b').set(30, 'c').set(40, 'd').set(50, 'e');

      // Below minimum (5)
      expect(map.floorKey(5)).toBeUndefined();
      expect(map.floorEntry(5)).toBeUndefined();
      expect(map.lowerKey(5)).toBeUndefined();
      expect(map.lowerEntry(5)).toBeUndefined();
      expect(map.ceilingKey(5)).toBe(10);
      expect(map.ceilingEntry(5)).toEqual([10, 'a']);
      expect(map.higherKey(5)).toBe(10);
      expect(map.higherEntry(5)).toEqual([10, 'a']);

      // Exact hit at minimum (10)
      expect(map.floorKey(10)).toBe(10);
      expect(map.floorEntry(10)).toEqual([10, 'a']);
      expect(map.lowerKey(10)).toBeUndefined();
      expect(map.lowerEntry(10)).toBeUndefined();
      expect(map.ceilingKey(10)).toBe(10);
      expect(map.ceilingEntry(10)).toEqual([10, 'a']);
      expect(map.higherKey(10)).toBe(20);
      expect(map.higherEntry(10)).toEqual([20, 'b']);

      // Between keys (25)
      expect(map.floorKey(25)).toBe(20);
      expect(map.floorEntry(25)).toEqual([20, 'b']);
      expect(map.lowerKey(25)).toBe(20);
      expect(map.lowerEntry(25)).toEqual([20, 'b']);
      expect(map.ceilingKey(25)).toBe(30);
      expect(map.ceilingEntry(25)).toEqual([30, 'c']);
      expect(map.higherKey(25)).toBe(30);
      expect(map.higherEntry(25)).toEqual([30, 'c']);

      // Exact middle hit (30)
      expect(map.floorKey(30)).toBe(30);
      expect(map.lowerKey(30)).toBe(20);
      expect(map.ceilingKey(30)).toBe(30);
      expect(map.higherKey(30)).toBe(40);

      // Exact hit at maximum (50)
      expect(map.floorKey(50)).toBe(50);
      expect(map.lowerKey(50)).toBe(40);
      expect(map.ceilingKey(50)).toBe(50);
      expect(map.higherKey(50)).toBeUndefined();
      expect(map.higherEntry(50)).toBeUndefined();

      // Above maximum (55)
      expect(map.floorKey(55)).toBe(50);
      expect(map.floorEntry(55)).toEqual([50, 'e']);
      expect(map.lowerKey(55)).toBe(50);
      expect(map.lowerEntry(55)).toEqual([50, 'e']);
      expect(map.ceilingKey(55)).toBeUndefined();
      expect(map.ceilingEntry(55)).toBeUndefined();
      expect(map.higherKey(55)).toBeUndefined();
      expect(map.higherEntry(55)).toBeUndefined();

      // Returned entry tuples are fresh copies (mutating them does not mutate map)
      const entry = map.floorEntry(30)!;
      entry[1] = 'mutated';
      expect(map.get(30)).toBe('c');
    });
  });

  describe('Arena growth, freeList reuse, clear(), trim(), clone(), copyFrom(), extend()', () => {
    it('grows, reuses freeList slots, compacts via trim(), and clears without leaking', () => {
      const map = new RedBlackTreeMap<number, number>();
      const oracle = new Map<number, number>();

      // Insert 100 entries -> capacity grows 0 -> 16 -> 32 -> 64 -> 128
      for (let i = 0; i < 100; i++) {
        map.set(i, i * 2);
        oracle.set(i, i * 2);
      }
      expect(map.capacity).toBe(128);
      assertRedBlackTreeInvariants(map, oracle, map.comparator);

      // Delete 85 entries -> heavy freeList fragmentation
      for (let i = 0; i < 85; i++) {
        expect(map.delete(i)).toBe(true);
        oracle.delete(i);
      }
      expect(map.size).toBe(15);
      expect(map.capacity).toBe(128);

      // Reinsert 10 entries reusing freeList slots without growing capacity
      for (let i = 1000; i < 1010; i++) {
        map.set(i, i);
        oracle.set(i, i);
      }
      expect(map.size).toBe(25);
      expect(map.capacity).toBe(128);

      // trim() compacts buffers and shrinks capacity to exact size (25)
      expect(map.trim()).toBe(map);
      expect(map.capacity).toBe(25);
      assertRedBlackTreeInvariants(map, oracle, map.comparator);

      // Calling trim() again when already dense is a no-op
      expect(map.trim()).toBe(map);
      expect(map.capacity).toBe(25);

      // clear() retains capacity for reuse
      expect(map.clear()).toBe(map);
      expect(map.size).toBe(0);
      expect(map.isEmpty).toBe(true);
      expect(map.capacity).toBe(25);
      oracle.clear();
      assertRedBlackTreeInvariants(map, oracle, map.comparator);

      // trim() on empty map releases buffers back to 0 capacity (idempotent)
      expect(map.trim()).toBe(map);
      expect(map.capacity).toBe(0);
      expect(map.trim()).toBe(map);
      expect(map.capacity).toBe(0);

      // Re-grow cleanly after clear + trim
      map.set(77, 777);
      oracle.set(77, 777);
      expect(map.capacity).toBe(16);
      assertRedBlackTreeInvariants(map, oracle, map.comparator);
    });

    it('clone(), copyFrom(), extend(), and toArray() enforce strict structural isolation', () => {
      const origin = new RedBlackTreeMap<number, string>();
      origin.extend([
        [30, 'thirty'],
        [10, 'ten'],
        [20, 'twenty'],
        [40, 'forty'],
        [25, 'twenty-five']
      ]);
      // Fragment origin with deletion
      origin.delete(20);

      const cloned = origin.clone();
      expect(cloned).not.toBe(origin);
      expect(cloned.capacity).toBe(origin.size);
      expect(cloned.toArray()).toEqual(origin.toArray());

      // Mutating clone leaves origin untouched
      cloned.set(99, 'ninety-nine').delete(10);
      expect(origin.has(10)).toBe(true);
      expect(origin.has(99)).toBe(false);
      expect(origin.size).toBe(4);

      // Self copyFrom
      expect(origin.copyFrom(origin)).toBe(origin);

      // copyFrom into larger preallocated destination (reuses existing buffers, 0 alloc)
      const largeDst = new RedBlackTreeMap<number, string>(reverseComparator, 32);
      largeDst.set(999, 'stale');
      expect(largeDst.copyFrom(origin)).toBe(largeDst);
      expect(largeDst.capacity).toBe(32);
      expect(largeDst.comparator).toBe(origin.comparator);
      expect(largeDst.has(999)).toBe(false);
      expect(largeDst.toArray()).toEqual(origin.toArray());
      assertRedBlackTreeInvariants(
        largeDst,
        origin.toMap(),
        largeDst.comparator
      );

      // copyFrom into smaller destination (reallocates to source size)
      const smallDst = new RedBlackTreeMap<number, string>();
      expect(smallDst.copyFrom(origin)).toBe(smallDst);
      expect(smallDst.capacity).toBe(origin.size);
      expect(smallDst.toArray()).toEqual(origin.toArray());

      // copyFrom empty source
      const empty = new RedBlackTreeMap<number, string>();
      expect(smallDst.copyFrom(empty)).toBe(smallDst);
      expect(smallDst.size).toBe(0);
      expect(smallDst.isEmpty).toBe(true);

      // Invalid copyFrom source
      expect(() =>
        smallDst.copyFrom({} as unknown as RedBlackTreeMap<number, string>)
      ).toThrow(TypeError);

      // toArray() tuple isolation
      const arr = origin.toArray();
      arr[0][1] = 'corrupted';
      expect(origin.get(10)).toBe('ten');
    });
  });

  describe('Randomized reference oracle churn', () => {
    it('matches reference oracle and preserves all 5 RBT invariants across 1,500 operations', () => {
      const map = new RedBlackTreeMap<number, number>();
      const oracle = new Map<number, number>();

      let seed = 0x517cc1b7;
      const nextRand = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed;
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

      for (let step = 0; step < 1500; step++) {
        const op = nextRand() % 14;
        const key = nextRand() % 180;

        if (op <= 4) {
          const val = nextRand() % 50_000;
          map.set(key, val);
          oracle.set(key, val);
        } else if (op <= 6) {
          expect(map.has(key)).toBe(oracle.has(key));
          expect(map.get(key)).toBe(oracle.get(key));
        } else if (op <= 9) {
          const actual = map.delete(key);
          const expected = oracle.delete(key);
          expect(actual).toBe(expected);
        } else if (op === 10) {
          const expectedFirst =
            oracle.size === 0 ? undefined : Math.min(...oracle.keys());
          const actual = map.pollFirst();
          if (expectedFirst === undefined) {
            expect(actual).toBeUndefined();
          } else {
            expect(actual).toEqual([expectedFirst, oracle.get(expectedFirst)!]);
            oracle.delete(expectedFirst);
          }
        } else if (op === 11) {
          const expectedLast =
            oracle.size === 0 ? undefined : Math.max(...oracle.keys());
          const actual = map.pollLast();
          if (expectedLast === undefined) {
            expect(actual).toBeUndefined();
          } else {
            expect(actual).toEqual([expectedLast, oracle.get(expectedLast)!]);
            oracle.delete(expectedLast);
          }
        } else if (op === 12) {
          expect(map.floorKey(key)).toBe(oracleFloor(key));
          expect(map.ceilingKey(key)).toBe(oracleCeiling(key));
          expect(map.lowerKey(key)).toBe(oracleLower(key));
          expect(map.higherKey(key)).toBe(oracleHigher(key));
        } else if (op === 13 && step % 25 === 0) {
          map.trim();
        } else if (step % 350 === 0) {
          map.clear();
          oracle.clear();
        }

        if (step % 25 === 0) {
          assertRedBlackTreeInvariants(map, oracle, map.comparator);
        }
      }

      assertRedBlackTreeInvariants(map, oracle, map.comparator);

      const cloned = map.clone();
      assertRedBlackTreeInvariants(cloned, oracle, cloned.comparator);

      const copied = new RedBlackTreeMap<number, number>(undefined, 128);
      copied.copyFrom(map);
      assertRedBlackTreeInvariants(copied, oracle, copied.comparator);
    });
  });

  describe('TypeScript static type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const ro: IReadonlySortedMap<number, string> = new RedBlackTreeMap<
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
      new RedBlackTreeMap<{ id: number }, string>();
      // @ts-expect-error comparator is required for mixed union keys
      new RedBlackTreeMap<number | string, string>();
      // @ts-expect-error RedBlackTreeMap.from requires comparator for object keys
      RedBlackTreeMap.from([[{ id: 1 }, 'a']]);
      // @ts-expect-error RedBlackTreeMap.from requires comparator for mixed union keys
      RedBlackTreeMap.from([
        [1, 'a'],
        ['x', 'b']
      ]);

      const map = new RedBlackTreeMap<number, string>();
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
      map.copyFrom(new RedBlackTreeMap<string, string>());
      // @ts-expect-error copyFrom requires matching value type
      map.copyFrom(new RedBlackTreeMap<number, number>());
    };

    it('satisfies IReadonlySortedMap / ISortedMap / IRedBlackTreeMap / IExtendable hierarchy', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      expectTypeOf<RedBlackTreeMap<number, string>>().toExtend<
        IRedBlackTreeMap<number, string>
      >();
      expectTypeOf<RedBlackTreeMap<number, string>>().toExtend<
        ISortedMap<number, string>
      >();
      expectTypeOf<RedBlackTreeMap<number, string>>().toExtend<
        IReadonlySortedMap<number, string>
      >();
      expectTypeOf<RedBlackTreeMap<number, string>>().toExtend<
        IExtendable<readonly [number, string]>
      >();
    });
  });
});