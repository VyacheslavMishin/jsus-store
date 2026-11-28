// tests/containers/disjoint-set/disjoint-set.test.ts
import { describe, it, expect, expectTypeOf } from 'vitest';
import { DisjointSet } from '../../../src';
import type { IDisjointSet, IReadonlyDisjointSet } from '../../../src';

function createExternalReadonlyView(source: DisjointSet): IReadonlyDisjointSet {
  return {
    get size() { return source.size; },
    get components() { return source.components; },
    get capacity() { return source.capacity; },
    get isEmpty() { return source.isEmpty; },
    find: (element) => source.find(element),
    connected: (a, b) => source.connected(a, b),
    isRoot: (element) => source.isRoot(element),
    setSize: (element) => source.setSize(element),
    unsafeFind: (element) => source.unsafeFind(element),
    unsafeConnected: (a, b) => source.unsafeConnected(a, b),
    unsafeIsRoot: (element) => source.unsafeIsRoot(element),
    unsafeSetSize: (element) => source.unsafeSetSize(element),
    equals: (other) => source.equals(other),
    clone: () => source.clone(),
    toArray: () => source.toArray(),
    toGroups: () => source.toGroups(),
    toComponent: (element) => source.toComponent(element),
    toInt32Array: () => source.toInt32Array(),
    roots: () => source.roots(),
    reverseRoots: () => source.reverseRoots(),
    members: (element) => source.members(element),
    reverseMembers: (element) => source.reverseMembers(element),
    [Symbol.iterator]: () => source[Symbol.iterator]()
  };
}

describe('DisjointSet', () => {
  describe('construction, capacity, and static factories', () => {
    it('starts empty with zero-allocation buffer by default', () => {
      const ds = new DisjointSet();

      expect(ds.size).toBe(0);
      expect(ds.components).toBe(0);
      expect(ds.capacity).toBe(0);
      expect(ds.isEmpty).toBe(true);
      expect(ds.toArray()).toEqual([]);
      expect(ds.toGroups()).toEqual([]);
      expect(ds.toInt32Array().length).toBe(0);
    });

    it('initializes exact singleton components when initialSize > 0', () => {
      const ds = new DisjointSet(5);

      expect(ds.size).toBe(5);
      expect(ds.components).toBe(5);
      expect(ds.capacity).toBe(5);
      expect(ds.isEmpty).toBe(false);
      expect(ds.toArray()).toEqual([0, 1, 2, 3, 4]);
      expect(ds.toGroups()).toEqual([[0], [1], [2], [3], [4]]);

      for (let i = 0; i < 5; i++) {
        expect(ds.find(i)).toBe(i);
        expect(ds.isRoot(i)).toBe(true);
        expect(ds.setSize(i)).toBe(1);
      }
    });

    it('constructs instances via DisjointSet.fromEdges()', () => {
      const empty = DisjointSet.fromEdges(0, []);
      expect(empty.isEmpty).toBe(true);
      expect(empty.capacity).toBe(0);

      const ds = DisjointSet.fromEdges(6, [
        [0, 1],
        [1, 2],
        [3, 4]
      ]);

      expect(ds.size).toBe(6);
      expect(ds.components).toBe(3);
      expect(ds.connected(0, 2)).toBe(true);
      expect(ds.connected(0, 3)).toBe(false);
      expect(ds.setSize(1)).toBe(3);
      expect(ds.setSize(4)).toBe(2);
      expect(ds.setSize(5)).toBe(1);
    });

    it('identifies DisjointSet instances via DisjointSet.isDisjointSet without instanceof', () => {
      const ds = new DisjointSet(3);

      expect(DisjointSet.isDisjointSet(ds)).toBe(true);
      expect(DisjointSet.isDisjointSet(null)).toBe(false);
      expect(DisjointSet.isDisjointSet(undefined)).toBe(false);
      expect(DisjointSet.isDisjointSet(42)).toBe(false);
      expect(DisjointSet.isDisjointSet(new Set([0, 1]))).toBe(false);
      expect(DisjointSet.isDisjointSet(createExternalReadonlyView(ds))).toBe(false);
    });
  });

  describe('bounds validation and MAX_SIZE safety', () => {
    it('throws RangeError for negative, fractional, NaN, Infinity, and out-of-bounds indices', () => {
      const empty = new DisjointSet();
      expect(() => empty.find(0)).toThrow(RangeError);
      expect(() => empty.connected(0, 0)).toThrow(RangeError);
      expect(() => empty.union(0, 0)).toThrow(RangeError);
      expect(() => empty.isRoot(0)).toThrow(RangeError);
      expect(() => empty.setSize(0)).toThrow(RangeError);
      expect(() => empty.toComponent(0)).toThrow(RangeError);
      expect(() => empty.members(0)).toThrow(RangeError);
      expect(() => empty.reverseMembers(0)).toThrow(RangeError);

      const ds = new DisjointSet(4);
      const badIndices = [-1, 4, 1.5, Number.NaN, Infinity, -Infinity, 0x40000000];

      for (const bad of badIndices) {
        expect(() => ds.find(bad)).toThrow(RangeError);
        expect(() => ds.connected(bad, 0)).toThrow(RangeError);
        expect(() => ds.connected(0, bad)).toThrow(RangeError);
        expect(() => ds.isRoot(bad)).toThrow(RangeError);
        expect(() => ds.setSize(bad)).toThrow(RangeError);
        expect(() => ds.union(bad, 0)).toThrow(RangeError);
        expect(() => ds.union(0, bad)).toThrow(RangeError);
        expect(() => ds.toComponent(bad)).toThrow(RangeError);
        expect(() => ds.members(bad)).toThrow(RangeError);
        expect(() => ds.reverseMembers(bad)).toThrow(RangeError);
      }

      const maxSize = 0x3fffffff;
      expect(() => new DisjointSet(-1)).toThrow(RangeError);
      expect(() => new DisjointSet(1.5)).toThrow(RangeError);
      expect(() => new DisjointSet(Number.NaN)).toThrow(RangeError);
      expect(() => new DisjointSet(maxSize + 1)).toThrow(RangeError);

      expect(() => ds.ensureCapacity(-1)).toThrow(RangeError);
      expect(() => ds.ensureCapacity(1.5)).toThrow(RangeError);
      expect(() => ds.ensureCapacity(maxSize + 1)).toThrow(RangeError);

      expect(() => ds.grow(-1)).toThrow(RangeError);
      expect(() => ds.grow(1.5)).toThrow(RangeError);
      expect(() => ds.grow(maxSize)).toThrow(RangeError); // 4 + 0x3fffffff > MAX_SIZE
    });
  });

  describe('union-by-size, iterative path halving, and reactivity', () => {
    it('tracks boolean reactivity on union(), self-union, and *Chain wrappers', () => {
      const ds = new DisjointSet(5);

      expect(ds.union(0, 0)).toBe(false);
      expect(ds.components).toBe(5);

      expect(ds.union(0, 1)).toBe(true);
      expect(ds.components).toBe(4);
      expect(ds.union(0, 1)).toBe(false);
      expect(ds.union(1, 0)).toBe(false);
      expect(ds.connected(0, 1)).toBe(true);
      expect(ds.setSize(0)).toBe(2);
      expect(ds.setSize(1)).toBe(2);

      // Union by size attaches smaller tree (2) under larger tree (0, 1)
      expect(ds.union(2, 1)).toBe(true);
      expect(ds.find(2)).toBe(ds.find(0));
      expect(ds.setSize(2)).toBe(3);
      expect(ds.components).toBe(3);

      const chained = ds.unionChain(3, 4).unionChain(0, 4);
      expect(chained).toBe(ds);
      expect(ds.components).toBe(1);
      expect(ds.setSize(3)).toBe(5);
    });

    it('handles deep sequential chains without stack overflow via iterative path halving', () => {
      const n = 20_000;
      const ds = new DisjointSet(n);

      for (let i = 1; i < n; i++) {
        expect(ds.unsafeUnion(i - 1, i)).toBe(true);
      }

      expect(ds.components).toBe(1);
      const root = ds.find(n - 1);
      expect(ds.setSize(0)).toBe(n);

      for (let i = 0; i < n; i++) {
        expect(ds.unsafeFind(i)).toBe(root);
      }
    });

    it('supports unchecked unsafe* hot-path methods', () => {
      const ds = new DisjointSet(6);

      expect(ds.unsafeUnion(0, 0)).toBe(false);
      expect(ds.unsafeUnion(0, 1)).toBe(true);
      expect(ds.unsafeUnion(1, 2)).toBe(true);
      expect(ds.unsafeUnion(0, 2)).toBe(false);

      expect(ds.unsafeConnected(0, 2)).toBe(true);
      expect(ds.unsafeConnected(2, 2)).toBe(true);
      expect(ds.unsafeConnected(0, 3)).toBe(false);
      expect(ds.unsafeSetSize(1)).toBe(3);
      expect(ds.unsafeIsRoot(ds.unsafeFind(2))).toBe(true);
      expect(ds.unsafeIsRoot(3)).toBe(true);
    });
  });

  describe('dynamic growth, reset(), clear(), and memory management', () => {
    it('appends singletons via makeSet() and grow() with geometric buffer expansion', () => {
      const ds = new DisjointSet();

      expect(ds.makeSet()).toBe(0);
      expect(ds.size).toBe(1);
      expect(ds.components).toBe(1);
      expect(ds.capacity).toBe(16); // MIN_GROW_CAPACITY

      for (let i = 1; i < 17; i++) {
        expect(ds.makeSet()).toBe(i);
      }
      expect(ds.size).toBe(17);
      expect(ds.components).toBe(17);
      expect(ds.capacity).toBe(32);

      ds.union(0, 16);
      expect(ds.components).toBe(16);

      ds.grow(0).grow(5);
      expect(ds.size).toBe(22);
      expect(ds.components).toBe(21);
      expect(ds.connected(0, 16)).toBe(true);
      expect(ds.setSize(21)).toBe(1);
    });

    it('separates reset() (unlinks components) from clear() (empties universe) while retaining capacity', () => {
      const ds = new DisjointSet(4);
      expect(ds.reset()).toBe(false); // already all singletons

      ds.union(0, 1);
      ds.union(2, 3);
      expect(ds.components).toBe(2);

      expect(ds.reset()).toBe(true);
      expect(ds.reset()).toBe(false);
      expect(ds.size).toBe(4);
      expect(ds.components).toBe(4);
      expect(ds.capacity).toBe(4);
      expect(ds.connected(0, 1)).toBe(false);
      expect(ds.toGroups()).toEqual([[0], [1], [2], [3]]);

      expect(ds.resetChain()).toBe(ds);

      expect(ds.clear()).toBe(true);
      expect(ds.clear()).toBe(false);
      expect(ds.size).toBe(0);
      expect(ds.components).toBe(0);
      expect(ds.isEmpty).toBe(true);
      expect(ds.capacity).toBe(4); // retained buffer

      // Reuse retained capacity
      expect(ds.makeSet()).toBe(0);
      expect(ds.makeSet()).toBe(1);
      expect(ds.capacity).toBe(4);

      expect(ds.clearChain()).toBe(ds);
      expect(ds.isEmpty).toBe(true);
    });

    it('manages buffer capacity via ensureCapacity() and shrinkToFit()', () => {
      const ds = new DisjointSet();
      ds.ensureCapacity(10);
      expect(ds.capacity).toBe(10);
      expect(ds.size).toBe(0);

      // Smaller ensureCapacity is a no-op
      ds.ensureCapacity(4);
      expect(ds.capacity).toBe(10);

      ds.grow(3).unionChain(0, 2);
      ds.shrinkToFit();
      expect(ds.capacity).toBe(3);
      expect(ds.size).toBe(3);
      expect(ds.connected(0, 2)).toBe(true);
      expect(ds.setSize(0)).toBe(2);

      // No-op when already tight
      expect(ds.shrinkToFit()).toBe(ds);
      expect(ds.capacity).toBe(3);

      ds.clearChain().shrinkToFit();
      expect(ds.capacity).toBe(0);
    });
  });

  describe('materialization: toArray, toGroups, toComponent, toInt32Array', () => {
    it('materializes roots, component groups, single component, and Int32Array snapshot', () => {
      const ds = DisjointSet.fromEdges(7, [
        [0, 4],
        [4, 2],
        [3, 5]
      ]);

      const roots = ds.toArray();
      expect(roots.length).toBe(4);
      for (const r of roots) {
        expect(ds.isRoot(r)).toBe(true);
      }

      expect(ds.toGroups()).toEqual([
        [0, 2, 4],
        [1],
        [3, 5],
        [6]
      ]);

      expect(ds.toComponent(4)).toEqual([0, 2, 4]);
      expect(ds.toComponent(5)).toEqual([3, 5]);
      expect(ds.toComponent(6)).toEqual([6]);

      const raw = ds.toInt32Array();
      expect(raw).toBeInstanceOf(Int32Array);
      expect(raw.length).toBe(7);
      // Mutating returned snapshot does not mutate DisjointSet
      raw.fill(-99);
      expect(ds.components).toBe(4);
    });
  });

  describe('equals(), clone(), copyFrom(), self-aliasing, and IReadonlyDisjointSet fallback', () => {
    it('compares partitions independently of internal root choices', () => {
      const a = new DisjointSet(5);
      // Merge 1 into {0} -> root 0, then 2 into {0, 1}
      a.union(0, 1);
      a.union(0, 2);
      a.union(3, 4);

      const b = new DisjointSet(5);
      // Force different root choices by building {1, 2} first, then attaching {0}
      b.union(1, 2);
      b.union(2, 0);
      b.union(4, 3);

      expect(a.find(0)).not.toBe(b.find(0));
      expect(a.equals(b)).toBe(true);
      expect(b.equals(a)).toBe(true);
      expect(a.equals(a)).toBe(true);

      const c = new DisjointSet(5);
      c.union(0, 1);
      c.union(2, 3);
      expect(a.equals(c)).toBe(false); // same components count (3 vs 2 -> false)

      const d = new DisjointSet(5);
      d.union(0, 1);
      d.union(2, 3);
      d.union(3, 4); // components = 2: {0, 1}, {2, 3, 4}
      expect(a.equals(d)).toBe(false);

      expect(a.equals(new DisjointSet(4))).toBe(false);
      expect(new DisjointSet().equals(new DisjointSet())).toBe(true);
    });

    it('creates deeply independent clones via clone()', () => {
      const original = DisjointSet.fromEdges(4, [
        [0, 1],
        [2, 3]
      ]);
      const copy = original.clone();

      expect(copy).not.toBe(original);
      expect(copy.equals(original)).toBe(true);

      copy.union(1, 2);
      expect(copy.components).toBe(1);
      expect(original.components).toBe(2);
      expect(original.connected(1, 2)).toBe(false);

      copy.makeSet();
      expect(copy.size).toBe(5);
      expect(original.size).toBe(4);

      expect(new DisjointSet().clone().isEmpty).toBe(true);
    });

    it('overwrites cleanly via copyFrom(), handles self-aliasing, and interoperates with external views', () => {
      const source = DisjointSet.fromEdges(5, [
        [0, 2],
        [2, 4],
        [1, 3]
      ]);
      const target = new DisjointSet(2);

      expect(target.copyFrom(target)).toBe(target);
      expect(target.size).toBe(2);

      target.copyFrom(source);
      expect(target.equals(source)).toBe(true);
      target.union(0, 1);
      expect(source.connected(0, 1)).toBe(false);

      // Copy from empty resets target size to 0
      target.copyFrom(new DisjointSet());
      expect(target.isEmpty).toBe(true);
      expect(target.components).toBe(0);

      // External IReadonlyDisjointSet fallback path
      const view = createExternalReadonlyView(source);
      expect(source.equals(view)).toBe(true);
      expect(new DisjointSet(1).copyFrom(view).equals(source)).toBe(true);
    });
  });

  describe('transactional extend() and unionAll()', () => {
    it('atomically applies extend() and rolls back all path halving & merges on failure', () => {
      const ds = new DisjointSet(6);
      ds.union(0, 1);
      ds.union(2, 3);
      ds.union(1, 2); // tree of 4 elements so path halving can trigger on deep nodes
      const beforeComponents = ds.components;

      // Invalid index mid-stream
      expect(() =>
        ds.extend([
          [0, 4],
          [3, 5],
          [1, 99]
        ])
      ).toThrow(RangeError);
      let snapshot = ds.toInt32Array();
      expect(ds.components).toBe(beforeComponents);
      expect(ds.toInt32Array()).toEqual(snapshot);
      expect(ds.connected(0, 4)).toBe(false);
      expect(ds.connected(3, 5)).toBe(false);


      snapshot = ds.toInt32Array();
      // Invalid null pair mid-stream
      expect(() =>
        ds.extend([[0, 4], null as unknown as [number, number]])
      ).toThrow(TypeError);
      expect(ds.components).toBe(beforeComponents);
      expect(ds.toInt32Array()).toEqual(snapshot);

      // Generator throws user error mid-stream
      function* abortingEdges(): Generator<readonly [number, number]> {
        yield [0, 4];
        yield [3, 5];
        throw new Error('edge stream failed');
      }

      snapshot = ds.toInt32Array();
      expect(() => ds.extend(abortingEdges())).toThrow('edge stream failed');
      expect(ds.components).toBe(beforeComponents);
      expect(ds.toInt32Array()).toEqual(snapshot);

      // Valid extend commits cleanly
      ds.extend([
        [0, 4],
        [4, 5]
      ]);
      expect(ds.components).toBe(1);
      expect(ds.setSize(0)).toBe(6);
    });

    it('atomically merges elements via unionAll() and unionAllChain()', () => {
      const ds = new DisjointSet(5);

      expect(ds.unionAll([])).toBe(false);
      expect(ds.unionAll([2])).toBe(false);
      expect(ds.components).toBe(5);

      // Invalid element on singleton list throws
      expect(() => ds.unionAll([10])).toThrow(RangeError);

      // Rollback mid-stream preserves snapshot
      ds.union(0, 1);
      const beforeSnapshot = ds.toInt32Array();
      function* badGroup(): Generator<number> {
        yield 1;
        yield 2;
        yield 3;
        yield -1;
      }
      expect(() => ds.unionAll(badGroup())).toThrow(RangeError);
      expect(ds.components).toBe(4);
      expect(ds.toInt32Array()).toEqual(beforeSnapshot);
      expect(ds.connected(1, 2)).toBe(false);

      expect(ds.unionAll([1, 2, 3])).toBe(true);
      expect(ds.unionAll([0, 2, 3])).toBe(false); // already connected
      expect(ds.components).toBe(2);
      expect(ds.setSize(0)).toBe(4);

      expect(ds.unionAllChain([3, 4])).toBe(ds);
      expect(ds.components).toBe(1);
    });
  });

  describe('type-level contracts', () => {
    it('enforces IReadonlyDisjointSet immutability, chaining types, and type-guard narrowing', () => {
      const ds = new DisjointSet(3);
      const readonlyView: IReadonlyDisjointSet = ds;

      expectTypeOf(ds.union(0, 1)).toEqualTypeOf<boolean>();
      expectTypeOf(ds.unionChain(0, 1)).toEqualTypeOf<DisjointSet>();
      expectTypeOf(ds.reset()).toEqualTypeOf<boolean>();
      expectTypeOf(ds.resetChain()).toEqualTypeOf<DisjointSet>();
      expectTypeOf(ds.clear()).toEqualTypeOf<boolean>();
      expectTypeOf(ds.clearChain()).toEqualTypeOf<DisjointSet>();
      expectTypeOf(ds.clone()).toEqualTypeOf<DisjointSet>();
      expectTypeOf(ds.equals(readonlyView)).toEqualTypeOf<boolean>();

      const unknownVal: unknown = ds;
      if (DisjointSet.isDisjointSet(unknownVal)) {
        expectTypeOf(unknownVal).toEqualTypeOf<DisjointSet>();
      }

      const idView: IDisjointSet = ds;
      expectTypeOf(idView.clone()).toEqualTypeOf<IDisjointSet>();

      const _typeChecks = () => {
        // @ts-expect-error IReadonlyDisjointSet must not allow union
        readonlyView.union(0, 1);
        // @ts-expect-error IReadonlyDisjointSet must not allow makeSet
        readonlyView.makeSet();
        // @ts-expect-error IReadonlyDisjointSet must not allow reset
        readonlyView.reset();
        // @ts-expect-error IReadonlyDisjointSet must not allow clear
        readonlyView.clear();
        // @ts-expect-error IReadonlyDisjointSet must not allow extend
        readonlyView.extend([[0, 1]]);
      };
      void _typeChecks;
    });
  });
});