// tests/containers/disjoint-set/iterators.test.ts
import { describe, it, expect } from 'vitest';
import { StdError } from '../../../src';
import {
  IteratorKind,
  DisjointSet,
  DisjointSetRootsIterator,
  DisjointSetReverseRootsIterator,
  DisjointSetMembersIterator,
  DisjointSetReverseMembersIterator
} from '../../../src';
import type { IReadonlyDisjointSet } from '../../../src';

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

describe('DisjointSet Iterators', () => {
  describe('DisjointSetRootsIterator - forward traversal, pendulum prev, and reset', () => {
    it('exposes Bidirectional kind and handles empty DisjointSet immediately as done', () => {
      const ds = new DisjointSet();
      const it = ds.roots();

      expect(it).toBeInstanceOf(DisjointSetRootsIterator);
      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
    });

    it('iterates component roots ascending and reuses a single IteratorStep object', () => {
      const ds = DisjointSet.fromEdges(6, [
        [0, 1],
        [3, 4],
        [4, 5]
      ]);
      const expectedRoots = ds.toArray();
      const it = ds.roots();

      const s0 = it.next();
      expect(s0).toEqual({ value: expectedRoots[0], done: false });
      expect(it.index).toBe(1);

      const s1 = it.next();
      expect(s1).toBe(s0); // zero-allocation step reuse
      expect(s1).toEqual({ value: expectedRoots[1], done: false });
      expect(it.index).toBe(2);

      expect(it.next()).toEqual({ value: expectedRoots[2], done: false });
      expect(it.index).toBe(3);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(3);
    });

    it('handles single-component early exit and pendulum prev() recovery', () => {
      const ds = new DisjointSet(100);
      for (let i = 1; i < 100; i++) {
        ds.unsafeUnion(0, i);
      }
      const root = ds.find(0);
      const it = ds.roots();

      expect(it.next()).toEqual({ value: root, done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: undefined, done: true });

      expect(it.prev()).toEqual({ value: root, done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
    });

    it('supports pendulum prev() recovery from tail and left boundary clamping', () => {
      const ds = DisjointSet.fromEdges(5, [
        [0, 1],
        [2, 3]
      ]);
      const roots = ds.toArray();
      const it = ds.roots();

      // At head: prev() cannot move before first root
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      expect(it.next()).toEqual({ value: roots[0], done: false });
      expect(it.next()).toEqual({ value: roots[1], done: false });
      expect(it.next()).toEqual({ value: roots[2], done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum recovery from exhausted tail
      expect(it.prev()).toEqual({ value: roots[2], done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: roots[1], done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: roots[0], done: false });
      expect(it.index).toBe(0);

      // Left boundary again, then forward recovery via next()
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: roots[0], done: false });
      expect(it.index).toBe(1);
    });

    it('resets cursor dynamically after mutations and works with for..of and IReadonlyDisjointSet', () => {
      const ds = new DisjointSet(3);
      const it = ds.roots();

      expect(Array.from(it)).toEqual([0, 1, 2]);
      expect(it.next().done).toBe(true);

      ds.union(0, 2);
      ds.makeSet();
      it.reset();
      expect(it.index).toBe(0);
      expect(Array.from(it)).toEqual(ds.toArray());
      expect(Array.from(ds)).toEqual(ds.toArray());

      // DIP interoperability against external IReadonlyDisjointSet view
      const externalIt = new DisjointSetRootsIterator(createExternalReadonlyView(ds));
      expect(Array.from(externalIt)).toEqual(ds.toArray());
    });
  });

  describe('DisjointSetReverseRootsIterator - reverse traversal, index tracking, and pendulum prev', () => {
    it('exposes Bidirectional kind and handles empty DisjointSet', () => {
      const ds = new DisjointSet();
      const it = ds.reverseRoots();

      expect(it).toBeInstanceOf(DisjointSetReverseRootsIterator);
      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('traverses roots descending with accurate index and step reuse', () => {
      const ds = DisjointSet.fromEdges(6, [
        [0, 2],
        [3, 5]
      ]);
      const expectedDesc = ds.toArray().reverse();
      const it = ds.reverseRoots();

      expect(it.index).toBe(expectedDesc.length - 1);
      const s0 = it.next();
      expect(s0).toEqual({ value: expectedDesc[0], done: false });
      expect(it.index).toBe(2);

      const s1 = it.next();
      expect(s1).toBe(s0);
      expect(s1).toEqual({ value: expectedDesc[1], done: false });
      expect(it.next()).toEqual({ value: expectedDesc[2], done: false });
      expect(it.next()).toEqual({ value: expectedDesc[3], done: false });
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });

    it('supports pendulum prev() recovery from exhausted left boundary and reset()', () => {
      const ds = DisjointSet.fromEdges(5, [[1, 2]]);
      const expectedAsc = ds.toArray();
      const it = ds.reverseRoots();

      // At tail (first element of reverse): prev() cannot move past highest root
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(3);

      expect(it.next()).toEqual({ value: expectedAsc[3], done: false });
      expect(it.next()).toEqual({ value: expectedAsc[2], done: false });
      expect(it.next()).toEqual({ value: expectedAsc[1], done: false });
      expect(it.next()).toEqual({ value: expectedAsc[0], done: false });
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum back from exhausted left boundary
      expect(it.prev()).toEqual({ value: expectedAsc[0], done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: expectedAsc[1], done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: expectedAsc[2], done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: expectedAsc[3], done: false });
      expect(it.index).toBe(3);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      ds.union(0, 4);
      it.reset();
      expect(it.index).toBe(ds.components - 1);
      expect(Array.from(it)).toEqual(ds.toArray().reverse());
    });
  });

  describe('DisjointSetMembersIterator - component member traversal, early exit, and pendulum prev', () => {
    it('validates element bounds on creation', () => {
      const empty = new DisjointSet();
      expect(() => empty.members(0)).toThrow(StdError);

      const ds = new DisjointSet(3);
      expect(() => ds.members(-1)).toThrow(StdError);
      expect(() => ds.members(3)).toThrow(StdError);
      expect(() => ds.members(1.5)).toThrow(StdError);
    });

    it('iterates singleton component and supports pendulum prev()', () => {
      const ds = DisjointSet.fromEdges(5, [
        [0, 1],
        [3, 4]
      ]);
      const it = ds.members(2);

      expect(it).toBeInstanceOf(DisjointSetMembersIterator);
      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      expect(it.next()).toEqual({ value: 2, done: false });
      expect(it.index).toBe(1);
      expect(it.next()).toEqual({ value: undefined, done: true });

      expect(it.prev()).toEqual({ value: 2, done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('traverses interleaved component members ascending with step reuse and pendulum prev()', () => {
      const ds = DisjointSet.fromEdges(10, [
        [1, 3],
        [3, 6],
        [0, 2],
        [4, 5],
        [5, 7]
      ]);
      const it = ds.members(3);

      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      const s0 = it.next();
      expect(s0).toEqual({ value: 1, done: false });
      expect(it.index).toBe(1);

      const s1 = it.next();
      expect(s1).toBe(s0); // zero-allocation step reuse
      expect(s1).toEqual({ value: 3, done: false });
      expect(it.index).toBe(2);

      expect(it.next()).toEqual({ value: 6, done: false });
      expect(it.index).toBe(3);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(3);

      // Pendulum back from exhausted tail
      expect(it.prev()).toEqual({ value: 6, done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: 3, done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 1, done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      // Forward recovery after hitting left boundary
      expect(it.next()).toEqual({ value: 1, done: false });
      expect(it.index).toBe(1);
    });

    it('updates resolved component dynamically on reset() after union() and handles clear()', () => {
      const ds = DisjointSet.fromEdges(6, [
        [1, 3],
        [0, 4]
      ]);
      const it = ds.members(3);

      expect(Array.from(it)).toEqual([1, 3]);

      ds.union(3, 4);
      it.reset();
      expect(it.index).toBe(0);
      expect(Array.from(it)).toEqual([0, 1, 3, 4]);

      ds.clear();
      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });
  });

  describe('DisjointSetReverseMembersIterator - reverse component member traversal and pendulum prev', () => {
    it('validates element bounds on creation', () => {
      const empty = new DisjointSet();
      expect(() => empty.reverseMembers(0)).toThrow(StdError);

      const ds = new DisjointSet(3);
      expect(() => ds.reverseMembers(-1)).toThrow(StdError);
      expect(() => ds.reverseMembers(3)).toThrow(StdError);
    });

    it('traverses interleaved component members descending with exact index, step reuse, and pendulum prev()', () => {
      const ds = DisjointSet.fromEdges(10, [
        [1, 3],
        [3, 6],
        [0, 2],
        [4, 5]
      ]);
      const it = ds.reverseMembers(1);

      expect(it).toBeInstanceOf(DisjointSetReverseMembersIterator);
      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      const s0 = it.next();
      expect(s0).toEqual({ value: 6, done: false });
      expect(it.index).toBe(1);

      const s1 = it.next();
      expect(s1).toBe(s0);
      expect(s1).toEqual({ value: 3, done: false });
      expect(it.index).toBe(0);

      expect(it.next()).toEqual({ value: 1, done: false });
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });

      // Pendulum back from exhausted left boundary
      expect(it.prev()).toEqual({ value: 1, done: false });
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: 3, done: false });
      expect(it.index).toBe(1);
      expect(it.prev()).toEqual({ value: 6, done: false });
      expect(it.index).toBe(2);
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });

    it('updates resolved component dynamically on reset() after union() and handles clear()', () => {
      const ds = DisjointSet.fromEdges(6, [
        [1, 3],
        [2, 5]
      ]);
      const it = ds.reverseMembers(3);

      expect(Array.from(it)).toEqual([3, 1]);

      ds.union(1, 5);
      it.reset();
      expect(it.index).toBe(3);
      expect(Array.from(it)).toEqual([5, 3, 2, 1]);

      ds.clear();
      it.reset();
      expect(it.index).toBe(-1);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
    });
  });
});