// benchmarks/btree-map.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BTreeMap } from 'jsus-store/btree-map';
import { RedBlackTreeMap } from 'jsus-store/red-black-tree-map';
import { defineCase, runSuite } from './_shared/runner.js';

const TREE_SIZE = 4_096;
const READ_OPS = 5_000;
const NEIGHBOR_OPS = 2_000;
const RANGE_QUERIES = 200;
const CHURN_OPS = 2_000;

const OBJ_RED = 1;
const OBJ_BLACK = 0;

interface NaiveRbtNode<K, V> {
  key: K;
  value: V;
  left: NaiveRbtNode<K, V> | null;
  right: NaiveRbtNode<K, V> | null;
  parent: NaiveRbtNode<K, V> | null;
  color: number;
}

/**
 * Classic pointer-based JS/npm object-node Red-Black Tree baseline.
 */
class NaiveObjectRbtMap {
  private _root: NaiveRbtNode<number, number> | null = null;
  private _size = 0;

  get size(): number {
    return this._size;
  }

  set(key: number, value: number): void {
    if (this._root === null) {
      this._root = {
        key,
        value,
        left: null,
        right: null,
        parent: null,
        color: OBJ_BLACK
      };
      this._size = 1;
      return;
    }

    let cur: NaiveRbtNode<number, number> | null = this._root;
    let parent: NaiveRbtNode<number, number> | null = null;
    let order = 0;

    while (cur !== null) {
      parent = cur;
      order = key < cur.key ? -1 : key > cur.key ? 1 : 0;
      if (order === 0) {
        cur.value = value;
        return;
      }
      cur = order < 0 ? cur.left : cur.right;
    }

    const z: NaiveRbtNode<number, number> = {
      key,
      value,
      left: null,
      right: null,
      parent,
      color: OBJ_RED
    };

    if (order < 0) {
      parent!.left = z;
    } else {
      parent!.right = z;
    }

    this._size++;
    this._insertFixup(z);
  }

  get(key: number): number | undefined {
    let cur = this._root;
    while (cur !== null) {
      if (key === cur.key) {
        return cur.value;
      }
      cur = key < cur.key ? cur.left : cur.right;
    }
    return undefined;
  }

  delete(key: number): boolean {
    let cur = this._root;
    while (cur !== null) {
      if (key === cur.key) {
        this._deleteNode(cur);
        return true;
      }
      cur = key < cur.key ? cur.left : cur.right;
    }
    return false;
  }

  pollFirst(): [number, number] | undefined {
    let cur = this._root;
    if (cur === null) {
      return undefined;
    }
    while (cur.left !== null) {
      cur = cur.left;
    }
    const entry: [number, number] = [cur.key, cur.value];
    this._deleteNode(cur);
    return entry;
  }

  floorKey(key: number): number | undefined {
    let cur = this._root;
    let best: number | undefined;
    while (cur !== null) {
      if (cur.key === key) {
        return cur.key;
      }
      if (cur.key < key) {
        best = cur.key;
        cur = cur.right;
      } else {
        cur = cur.left;
      }
    }
    return best;
  }

  ceilingKey(key: number): number | undefined {
    let cur = this._root;
    let best: number | undefined;
    while (cur !== null) {
      if (cur.key === key) {
        return cur.key;
      }
      if (cur.key > key) {
        best = cur.key;
        cur = cur.left;
      } else {
        cur = cur.right;
      }
    }
    return best;
  }

  valuesRangeEager(from: number, to: number): number[] {
    const out: number[] = [];
    this._collectRange(this._root, from, to, out);
    return out;
  }

  sumAllValues(): number {
    return this._sumSubtree(this._root);
  }

  private _collectRange(
    node: NaiveRbtNode<number, number> | null,
    from: number,
    to: number,
    out: number[]
  ): void {
    if (node === null) {
      return;
    }
    if (node.key > from) {
      this._collectRange(node.left, from, to, out);
    }
    if (node.key >= from && node.key <= to) {
      out.push(node.value);
    }
    if (node.key < to) {
      this._collectRange(node.right, from, to, out);
    }
  }

  private _sumSubtree(node: NaiveRbtNode<number, number> | null): number {
    if (node === null) {
      return 0;
    }
    return (
      node.value +
      this._sumSubtree(node.left) +
      this._sumSubtree(node.right)
    );
  }

  private _rotateLeft(x: NaiveRbtNode<number, number>): void {
    const y = x.right!;
    const b = y.left;
    x.right = b;
    if (b !== null) {
      b.parent = x;
    }
    const p = x.parent;
    y.parent = p;
    if (p === null) {
      this._root = y;
    } else if (x === p.left) {
      p.left = y;
    } else {
      p.right = y;
    }
    y.left = x;
    x.parent = y;
  }

  private _rotateRight(y: NaiveRbtNode<number, number>): void {
    const x = y.left!;
    const b = x.right;
    y.left = b;
    if (b !== null) {
      b.parent = y;
    }
    const p = y.parent;
    x.parent = p;
    if (p === null) {
      this._root = x;
    } else if (y === p.right) {
      p.right = x;
    } else {
      p.left = x;
    }
    x.right = y;
    y.parent = x;
  }

  private _insertFixup(z: NaiveRbtNode<number, number>): void {
    let cur = z;
    while (cur !== this._root && cur.parent!.color === OBJ_RED) {
      const p = cur.parent!;
      const gp = p.parent!;
      if (p === gp.left) {
        const u = gp.right;
        if (u !== null && u.color === OBJ_RED) {
          p.color = OBJ_BLACK;
          u.color = OBJ_BLACK;
          gp.color = OBJ_RED;
          cur = gp;
        } else {
          if (cur === p.right) {
            cur = p;
            this._rotateLeft(cur);
          }
          const np = cur.parent!;
          const ngp = np.parent!;
          np.color = OBJ_BLACK;
          ngp.color = OBJ_RED;
          this._rotateRight(ngp);
          break;
        }
      } else {
        const u = gp.left;
        if (u !== null && u.color === OBJ_RED) {
          p.color = OBJ_BLACK;
          u.color = OBJ_BLACK;
          gp.color = OBJ_RED;
          cur = gp;
        } else {
          if (cur === p.left) {
            cur = p;
            this._rotateRight(cur);
          }
          const np = cur.parent!;
          const ngp = np.parent!;
          np.color = OBJ_BLACK;
          ngp.color = OBJ_RED;
          this._rotateLeft(ngp);
          break;
        }
      }
    }
    this._root!.color = OBJ_BLACK;
  }

  private _transplant(
    u: NaiveRbtNode<number, number>,
    v: NaiveRbtNode<number, number> | null
  ): void {
    const p = u.parent;
    if (p === null) {
      this._root = v;
    } else if (u === p.left) {
      p.left = v;
    } else {
      p.right = v;
    }
    if (v !== null) {
      v.parent = p;
    }
  }

  private _deleteNode(z: NaiveRbtNode<number, number>): void {
    let y = z;
    let yOriginalColor = y.color;
    let x: NaiveRbtNode<number, number> | null;
    let xParent: NaiveRbtNode<number, number> | null;

    if (z.left === null) {
      x = z.right;
      xParent = z.parent;
      this._transplant(z, z.right);
    } else if (z.right === null) {
      x = z.left;
      xParent = z.parent;
      this._transplant(z, z.left);
    } else {
      y = z.right;
      while (y.left !== null) {
        y = y.left;
      }
      yOriginalColor = y.color;
      x = y.right;
      if (y.parent === z) {
        xParent = y;
      } else {
        xParent = y.parent;
        this._transplant(y, x);
        y.right = z.right;
        y.right.parent = y;
      }
      this._transplant(z, y);
      y.left = z.left;
      y.left.parent = y;
      y.color = z.color;
    }

    this._size--;
    if (yOriginalColor === OBJ_BLACK) {
      this._deleteFixup(x, xParent);
    }
  }

  private _deleteFixup(
    xNode: NaiveRbtNode<number, number> | null,
    parentNode: NaiveRbtNode<number, number> | null
  ): void {
    let x = xNode;
    let xParent = parentNode;

    while (x !== this._root && (x === null || x.color === OBJ_BLACK)) {
      if (x === xParent!.left) {
        let w = xParent!.right!;
        if (w.color === OBJ_RED) {
          w.color = OBJ_BLACK;
          xParent!.color = OBJ_RED;
          this._rotateLeft(xParent!);
          w = xParent!.right!;
        }
        if (
          (w.left === null || w.left.color === OBJ_BLACK) &&
          (w.right === null || w.right.color === OBJ_BLACK)
        ) {
          w.color = OBJ_RED;
          x = xParent;
          xParent = x!.parent;
        } else {
          if (w.right === null || w.right.color === OBJ_BLACK) {
            if (w.left !== null) {
              w.left.color = OBJ_BLACK;
            }
            w.color = OBJ_RED;
            this._rotateRight(w);
            w = xParent!.right!;
          }
          w.color = xParent!.color;
          xParent!.color = OBJ_BLACK;
          if (w.right !== null) {
            w.right.color = OBJ_BLACK;
          }
          this._rotateLeft(xParent!);
          x = this._root;
          break;
        }
      } else {
        let w = xParent!.left!;
        if (w.color === OBJ_RED) {
          w.color = OBJ_BLACK;
          xParent!.color = OBJ_RED;
          this._rotateRight(xParent!);
          w = xParent!.left!;
        }
        if (
          (w.right === null || w.right.color === OBJ_BLACK) &&
          (w.left === null || w.left.color === OBJ_BLACK)
        ) {
          w.color = OBJ_RED;
          x = xParent;
          xParent = x!.parent;
        } else {
          if (w.left === null || w.left.color === OBJ_BLACK) {
            if (w.right !== null) {
              w.right.color = OBJ_BLACK;
            }
            w.color = OBJ_RED;
            this._rotateLeft(w);
            w = xParent!.left!;
          }
          w.color = xParent!.color;
          xParent!.color = OBJ_BLACK;
          if (w.left !== null) {
            w.left.color = OBJ_BLACK;
          }
          this._rotateRight(xParent!);
          x = this._root;
          break;
        }
      }
    }

    if (x !== null) {
      x.color = OBJ_BLACK;
    }
  }
}

/**
 * Sorted flat-array baseline using binary search + `Array.prototype.splice()`.
 */
class SortedArrayMapBaseline {
  private readonly _keys: number[] = [];
  private readonly _values: number[] = [];

  set(key: number, value: number): void {
    const keys = this._keys;
    let lo = 0;
    let hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (keys[mid] < key) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    if (lo < keys.length && keys[lo] === key) {
      this._values[lo] = value;
    } else {
      keys.splice(lo, 0, key);
      this._values.splice(lo, 0, value);
    }
  }

  delete(key: number): boolean {
    const keys = this._keys;
    let lo = 0;
    let hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (keys[mid] < key) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    if (lo < keys.length && keys[lo] === key) {
      keys.splice(lo, 1);
      this._values.splice(lo, 1);
      return true;
    }
    return false;
  }

  pollFirst(): number | undefined {
    if (this._keys.length === 0) {
      return undefined;
    }
    this._keys.shift();
    return this._values.shift();
  }

  floorKey(key: number): number | undefined {
    const keys = this._keys;
    let lo = 0;
    let hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (keys[mid] <= key) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo > 0 ? keys[lo - 1] : undefined;
  }
}

function createShuffledKeys(count: number): number[] {
  const keys = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    keys[i] = i * 4;
  }
  let seed = 0x9e3779b9;
  for (let i = count - 1; i > 0; i--) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const j = (seed >>> 0) % (i + 1);
    const tmp = keys[i];
    keys[i] = keys[j];
    keys[j] = tmp;
  }
  return keys;
}

function createSortedEntries(count: number): [number, number][] {
  const entries = new Array<[number, number]>(count);
  for (let i = 0; i < count; i++) {
    entries[i] = [i * 4, i + 1];
  }
  return entries;
}

function createProbeKeys(maxKey: number, count: number): number[] {
  const out = new Array<number>(count);
  let seed = 0x517cc1b7;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = (seed >>> 0) % maxKey;
  }
  return out;
}

function createRangeQueries(
  maxKey: number,
  count: number
): Array<{ from: number; to: number }> {
  const out = new Array<{ from: number; to: number }>(count);
  let seed = 0x85ebca6b;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const from = (seed >>> 0) % (maxKey - 512);
    out[i] = { from, to: from + 256 };
  }
  return out;
}

function fillBTree(keys: readonly number[]): BTreeMap<number, number> {
  const map = new BTreeMap<number, number>();
  for (let i = 0; i < keys.length; i++) {
    map.set(keys[i], i + 1);
  }
  return map;
}

function fillRbt(keys: readonly number[]): RedBlackTreeMap<number, number> {
  const map = new RedBlackTreeMap<number, number>();
  for (let i = 0; i < keys.length; i++) {
    map.set(keys[i], i + 1);
  }
  return map;
}

function fillNaiveRbt(keys: readonly number[]): NaiveObjectRbtMap {
  const map = new NaiveObjectRbtMap();
  for (let i = 0; i < keys.length; i++) {
    map.set(keys[i], i + 1);
  }
  return map;
}

function fillNativeMap(keys: readonly number[]): Map<number, number> {
  const map = new Map<number, number>();
  for (let i = 0; i < keys.length; i++) {
    map.set(keys[i], i + 1);
  }
  return map;
}

function fillSortedArray(keys: readonly number[]): SortedArrayMapBaseline {
  const arr = new SortedArrayMapBaseline();
  for (let i = 0; i < keys.length; i++) {
    arr.set(keys[i], i + 1);
  }
  return arr;
}

export async function runBTreeMapBenchmarks(): Promise<void> {
  await runSuite({
    name: `BTreeMap — Bulk Build / Insert (${TREE_SIZE} shuffled keys)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRbtMap (heap node objects): set()',
        baseline: true,
        allocIterations: 5,
        setup: () => createShuffledKeys(TREE_SIZE),
        fn(keys) {
          const map = fillNaiveRbt(keys);
          return map.size;
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap (AoSoA dynamic grow): set()',
        allocIterations: 10,
        setup: () => createShuffledKeys(TREE_SIZE),
        fn(keys) {
          const map = fillRbt(keys);
          return map.size;
        }
      }),
      defineCase({
        name: 'BTreeMap (t=16): set()',
        allocIterations: 20,
        setup: () => createShuffledKeys(TREE_SIZE),
        fn(keys) {
          const map = fillBTree(keys);
          return map.size;
        }
      })
    ]
  });

  await runSuite({
    name: `BTreeMap — Sorted Bulk Load via .from() (${TREE_SIZE} ascending pairs)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRbtMap: sorted set()',
        baseline: true,
        allocIterations: 5,
        setup: () => createSortedEntries(TREE_SIZE),
        fn(entries) {
          const map = new NaiveObjectRbtMap();
          for (let i = 0; i < entries.length; i++) {
            map.set(entries[i][0], entries[i][1]);
          }
          return map.size;
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap.from(sorted)',
        allocIterations: 10,
        setup: () => createSortedEntries(TREE_SIZE),
        fn(entries) {
          const map = RedBlackTreeMap.from(entries);
          return map.size;
        }
      }),
      defineCase({
        name: 'BTreeMap.from(sorted) [monotonic fast-path]',
        allocIterations: 20,
        setup: () => createSortedEntries(TREE_SIZE),
        fn(entries) {
          const map = BTreeMap.from(entries);
          return map.size;
        }
      })
    ]
  });

  await runSuite({
    name: `BTreeMap — Exact Lookup get() (${TREE_SIZE} keys, ${READ_OPS} hits)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRbtMap: get()',
        baseline: true,
        allocIterations: 100,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            keys,
            ops: createProbeKeys(TREE_SIZE, READ_OPS),
            map: fillNaiveRbt(keys)
          };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = map.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap (AoSoA): get() [0 B/op]',
        allocIterations: 100,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            keys,
            ops: createProbeKeys(TREE_SIZE, READ_OPS),
            map: fillRbt(keys)
          };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = map.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'BTreeMap (t=16): get() [0 B/op]',
        allocIterations: 100,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            keys,
            ops: createProbeKeys(TREE_SIZE, READ_OPS),
            map: fillBTree(keys)
          };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = map.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'Native Map<number, number>: get() [O(1) reference]',
        allocIterations: 200,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            keys,
            ops: createProbeKeys(TREE_SIZE, READ_OPS),
            map: fillNativeMap(keys)
          };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = map.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `BTreeMap — Neighbor Queries floorKey() + ceilingKey() (${TREE_SIZE} keys, ${NEIGHBOR_OPS} probes)`,
    cases: [
      defineCase({
        name: 'Native Map: linear scan for floor/ceiling',
        baseline: true,
        allocIterations: 3,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            probes: createProbeKeys(TREE_SIZE * 4, NEIGHBOR_OPS),
            map: fillNativeMap(keys)
          };
        },
        fn(s) {
          const { probes, map } = s;
          let sum = 0;
          for (let i = 0; i < probes.length; i++) {
            const target = probes[i];
            let floor = -1;
            let ceil = 0x7fffffff;
            for (const k of map.keys()) {
              if (k <= target && k > floor) floor = k;
              if (k >= target && k < ceil) ceil = k;
            }
            if (floor >= 0) sum += floor;
            if (ceil < 0x7fffffff) sum += ceil;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'NaiveObjectRbtMap: floorKey() + ceilingKey()',
        allocIterations: 50,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            probes: createProbeKeys(TREE_SIZE * 4, NEIGHBOR_OPS),
            map: fillNaiveRbt(keys)
          };
        },
        fn(s) {
          const { probes, map } = s;
          let sum = 0;
          for (let i = 0; i < probes.length; i++) {
            const f = map.floorKey(probes[i]);
            const c = map.ceilingKey(probes[i]);
            if (f !== undefined) sum += f;
            if (c !== undefined) sum += c;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap (AoSoA): floorKey() + ceilingKey() [0 B/op]',
        allocIterations: 100,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            probes: createProbeKeys(TREE_SIZE * 4, NEIGHBOR_OPS),
            map: fillRbt(keys)
          };
        },
        fn(s) {
          const { probes, map } = s;
          let sum = 0;
          for (let i = 0; i < probes.length; i++) {
            const f = map.floorKey(probes[i]);
            const c = map.ceilingKey(probes[i]);
            if (f !== undefined) sum += f;
            if (c !== undefined) sum += c;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'BTreeMap (t=16): floorKey() + ceilingKey() [0 B/op]',
        allocIterations: 100,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            probes: createProbeKeys(TREE_SIZE * 4, NEIGHBOR_OPS),
            map: fillBTree(keys)
          };
        },
        fn(s) {
          const { probes, map } = s;
          let sum = 0;
          for (let i = 0; i < probes.length; i++) {
            const f = map.floorKey(probes[i]);
            const c = map.ceilingKey(probes[i]);
            if (f !== undefined) sum += f;
            if (c !== undefined) sum += c;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `BTreeMap — Bounded Range Queries (${TREE_SIZE} keys, ${RANGE_QUERIES} ranges)`,
    cases: [
      defineCase({
        name: 'Native Map: filter + sort() per range query',
        baseline: true,
        allocIterations: 5,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            ranges: createRangeQueries(TREE_SIZE * 4, RANGE_QUERIES),
            map: fillNativeMap(keys)
          };
        },
        fn(s) {
          const { ranges, map } = s;
          let sum = 0;
          for (let i = 0; i < ranges.length; i++) {
            const { from, to } = ranges[i];
            const matches: [number, number][] = [];
            for (const [k, v] of map) {
              if (k >= from && k <= to) {
                matches.push([k, v]);
              }
            }
            matches.sort((a, b) => a[0] - b[0]);
            for (let j = 0; j < matches.length; j++) {
              sum += matches[j][1];
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'NaiveObjectRbtMap: eager valuesRangeEager()',
        allocIterations: 50,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            ranges: createRangeQueries(TREE_SIZE * 4, RANGE_QUERIES),
            map: fillNaiveRbt(keys)
          };
        },
        fn(s) {
          const { ranges, map } = s;
          let sum = 0;
          for (let i = 0; i < ranges.length; i++) {
            const { from, to } = ranges[i];
            const vals = map.valuesRangeEager(from, to);
            for (let j = 0; j < vals.length; j++) {
              sum += vals[j];
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap: valuesRange() [lazy full range]',
        allocIterations: 100,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            ranges: createRangeQueries(TREE_SIZE * 4, RANGE_QUERIES),
            map: fillRbt(keys)
          };
        },
        fn(s) {
          const { ranges, map } = s;
          let sum = 0;
          for (let i = 0; i < ranges.length; i++) {
            const it = map.valuesRange(ranges[i]);
            let step = it.next();
            while (!step.done) {
              sum += step.value;
              step = it.next();
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'BTreeMap: valuesRange() [lazy full range]',
        allocIterations: 100,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            ranges: createRangeQueries(TREE_SIZE * 4, RANGE_QUERIES),
            map: fillBTree(keys)
          };
        },
        fn(s) {
          const { ranges, map } = s;
          let sum = 0;
          for (let i = 0; i < ranges.length; i++) {
            const it = map.valuesRange(ranges[i]);
            let step = it.next();
            while (!step.done) {
              sum += step.value;
              step = it.next();
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap: valuesRange() [lazy take 5]',
        allocIterations: 200,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            ranges: createRangeQueries(TREE_SIZE * 4, RANGE_QUERIES),
            map: fillRbt(keys)
          };
        },
        fn(s) {
          const { ranges, map } = s;
          let sum = 0;
          for (let i = 0; i < ranges.length; i++) {
            const it = map.valuesRange(ranges[i]);
            for (let k = 0; k < 5; k++) {
              const step = it.next();
              if (step.done) break;
              sum += step.value;
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'BTreeMap: valuesRange() [lazy take 5]',
        allocIterations: 200,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            ranges: createRangeQueries(TREE_SIZE * 4, RANGE_QUERIES),
            map: fillBTree(keys)
          };
        },
        fn(s) {
          const { ranges, map } = s;
          let sum = 0;
          for (let i = 0; i < ranges.length; i++) {
            const it = map.valuesRange(ranges[i]);
            for (let k = 0; k < 5; k++) {
              const step = it.next();
              if (step.done) break;
              sum += step.value;
            }
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `BTreeMap — Mixed Online Churn (${TREE_SIZE} base, ${CHURN_OPS} insert/delete/pollFirst/floor ops)`,
    cases: [
      defineCase({
        name: 'SortedArrayMapBaseline (binary search + splice)',
        baseline: true,
        allocIterations: 5,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            probes: createProbeKeys(TREE_SIZE * 4, CHURN_OPS),
            arr: fillSortedArray(keys)
          };
        },
        fn(s) {
          const { probes, arr } = s;
          let sum = 0;
          for (let i = 0; i < probes.length; i++) {
            const k = probes[i];
            if ((i & 3) === 0) {
              arr.set(k, i);
            } else if ((i & 3) === 1) {
              arr.delete(k & ~3);
            } else if ((i & 3) === 2) {
              const first = arr.pollFirst();
              if (first !== undefined) {
                sum += first;
                arr.set(k, i);
              }
            } else {
              const f = arr.floorKey(k);
              if (f !== undefined) sum += f;
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'NaiveObjectRbtMap: mixed churn',
        allocIterations: 20,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            probes: createProbeKeys(TREE_SIZE * 4, CHURN_OPS),
            map: fillNaiveRbt(keys)
          };
        },
        fn(s) {
          const { probes, map } = s;
          let sum = 0;
          for (let i = 0; i < probes.length; i++) {
            const k = probes[i];
            if ((i & 3) === 0) {
              map.set(k, i);
            } else if ((i & 3) === 1) {
              map.delete(k & ~3);
            } else if ((i & 3) === 2) {
              const first = map.pollFirst();
              if (first !== undefined) {
                sum += first[1];
                map.set(k, i);
              }
            } else {
              const f = map.floorKey(k);
              if (f !== undefined) sum += f;
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap (AoSoA): mixed churn',
        allocIterations: 30,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            probes: createProbeKeys(TREE_SIZE * 4, CHURN_OPS),
            map: fillRbt(keys)
          };
        },
        fn(s) {
          const { probes, map } = s;
          let sum = 0;
          for (let i = 0; i < probes.length; i++) {
            const k = probes[i];
            if ((i & 3) === 0) {
              map.set(k, i);
            } else if ((i & 3) === 1) {
              map.delete(k & ~3);
            } else if ((i & 3) === 2) {
              const first = map.pollFirst();
              if (first !== undefined) {
                sum += first[1];
                map.set(k, i);
              }
            } else {
              const f = map.floorKey(k);
              if (f !== undefined) sum += f;
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'BTreeMap (t=16): mixed churn',
        allocIterations: 30,
        setup: () => {
          const keys = createShuffledKeys(TREE_SIZE);
          return {
            probes: createProbeKeys(TREE_SIZE * 4, CHURN_OPS),
            map: fillBTree(keys)
          };
        },
        fn(s) {
          const { probes, map } = s;
          let sum = 0;
          for (let i = 0; i < probes.length; i++) {
            const k = probes[i];
            if ((i & 3) === 0) {
              map.set(k, i);
            } else if ((i & 3) === 1) {
              map.delete(k & ~3);
            } else if ((i & 3) === 2) {
              const first = map.pollFirst();
              if (first !== undefined) {
                sum += first[1];
                map.set(k, i);
              }
            } else {
              const f = map.floorKey(k);
              if (f !== undefined) sum += f;
            }
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `BTreeMap — Read-Only Traversal (${TREE_SIZE} keys)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRbtMap: recursive sumAllValues()',
        baseline: true,
        allocIterations: 50,
        setup: () => fillNaiveRbt(createShuffledKeys(TREE_SIZE)),
        fn(map) {
          return map.sumAllValues();
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap: values() + reset() [0 B/op]',
        allocIterations: 200,
        setup: () => fillRbt(createShuffledKeys(TREE_SIZE)).values(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value;
            step = iter.next();
          }
          return sum;
        }
      }),
      defineCase({
        name: 'BTreeMap: values() + reset() [0 B/op]',
        allocIterations: 200,
        setup: () => fillBTree(createShuffledKeys(TREE_SIZE)).values(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value;
            step = iter.next();
          }
          return sum;
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap: reverseValues() + reset() [0 B/op]',
        allocIterations: 200,
        setup: () => fillRbt(createShuffledKeys(TREE_SIZE)).reverseValues(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value;
            step = iter.next();
          }
          return sum;
        }
      }),
      defineCase({
        name: 'BTreeMap: reverseValues() + reset() [0 B/op]',
        allocIterations: 200,
        setup: () => fillBTree(createShuffledKeys(TREE_SIZE)).reverseValues(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value;
            step = iter.next();
          }
          return sum;
        }
      }),
      defineCase({
        name: 'BTreeMap: for (const entry of map)',
        allocIterations: 50,
        setup: () => fillBTree(createShuffledKeys(TREE_SIZE)),
        fn(map) {
          let sum = 0;
          for (const entry of map) {
            sum += entry[1];
          }
          return sum;
        }
      })
    ]
  });

  const LARGE_SIZE = 65_536;
  const LARGE_READS = 10_000;
  const LARGE_RANGES = 200;

  await runSuite({
    name: `BTreeMap — Large Scale Lookup get() (${LARGE_SIZE} keys, ${LARGE_READS} hits, out-of-L2)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRbtMap: get()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createShuffledKeys(LARGE_SIZE);
          return {
            keys,
            ops: createProbeKeys(LARGE_SIZE, LARGE_READS),
            map: fillNaiveRbt(keys)
          };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = map.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap (AoSoA): get() [0 B/op]',
        allocIterations: 20,
        setup: () => {
          const keys = createShuffledKeys(LARGE_SIZE);
          return {
            keys,
            ops: createProbeKeys(LARGE_SIZE, LARGE_READS),
            map: fillRbt(keys)
          };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = map.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'BTreeMap (t=16): get() [0 B/op]',
        allocIterations: 20,
        setup: () => {
          const keys = createShuffledKeys(LARGE_SIZE);
          return {
            keys,
            ops: createProbeKeys(LARGE_SIZE, LARGE_READS),
            map: fillBTree(keys)
          };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = map.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `BTreeMap — Large Scale Bounded Range (${LARGE_SIZE} keys, ${LARGE_RANGES} ranges)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRbtMap: eager valuesRangeEager()',
        baseline: true,
        allocIterations: 15,
        setup: () => {
          const keys = createShuffledKeys(LARGE_SIZE);
          return {
            ranges: createRangeQueries(LARGE_SIZE * 4, LARGE_RANGES),
            map: fillNaiveRbt(keys)
          };
        },
        fn(s) {
          const { ranges, map } = s;
          let sum = 0;
          for (let i = 0; i < ranges.length; i++) {
            const { from, to } = ranges[i];
            const vals = map.valuesRangeEager(from, to);
            for (let j = 0; j < vals.length; j++) {
              sum += vals[j];
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'RedBlackTreeMap: valuesRange() [lazy full range]',
        allocIterations: 20,
        setup: () => {
          const keys = createShuffledKeys(LARGE_SIZE);
          return {
            ranges: createRangeQueries(LARGE_SIZE * 4, LARGE_RANGES),
            map: fillRbt(keys)
          };
        },
        fn(s) {
          const { ranges, map } = s;
          let sum = 0;
          for (let i = 0; i < ranges.length; i++) {
            const it = map.valuesRange(ranges[i]);
            let step = it.next();
            while (!step.done) {
              sum += step.value;
              step = it.next();
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'BTreeMap (t=16): valuesRange() [lazy full range]',
        allocIterations: 20,
        setup: () => {
          const keys = createShuffledKeys(LARGE_SIZE);
          return {
            ranges: createRangeQueries(LARGE_SIZE * 4, LARGE_RANGES),
            map: fillBTree(keys)
          };
        },
        fn(s) {
          const { ranges, map } = s;
          let sum = 0;
          for (let i = 0; i < ranges.length; i++) {
            const it = map.valuesRange(ranges[i]);
            let step = it.next();
            while (!step.done) {
              sum += step.value;
              step = it.next();
            }
          }
          return sum;
        }
      })
    ]
  });
}

const entryHref =
  process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runBTreeMapBenchmarks();
}