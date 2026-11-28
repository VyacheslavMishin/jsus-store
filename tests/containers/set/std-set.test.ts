import { describe, expect, it } from 'vitest';
import { IteratorKind, StdSet } from '../../../src';

describe('StdSet', () => {
  describe('Construction, state getters, and CRUD operations', () => {
    it('initializes empty set with expected default getters', () => {
      const set = new StdSet<number>();

      expect(set.size).toBe(0);
      expect(set.isEmpty).toBe(true);
      expect(set.front).toBeUndefined();
      expect(set.back).toBeUndefined();
    });

    it('initializes from iterable with deduplication and insertion order', () => {
      const set = new StdSet(Array.of(10, 20, 10, 30, 20));

      expect(set.size).toBe(3);
      expect(set.isEmpty).toBe(false);
      expect(set.front).toBe(10);
      expect(set.back).toBe(30);
      expect(set.toArray()).toEqual(Array.of(10, 20, 30));
    });

    it('adds unique values, preserves order on duplicate add(), and handles undefined', () => {
      const set = new StdSet<string | undefined>();

      expect(set.add('a')).toBe(set);
      set.add(undefined);
      set.add('b');
      set.add('a'); // duplicate does not move 'a' to tail

      expect(set.size).toBe(3);
      expect(set.has('a')).toBe(true);
      expect(set.has(undefined)).toBe(true);
      expect(set.has('missing')).toBe(false);
      expect(set.toArray()).toEqual(Array.of<string | undefined>('a', undefined, 'b'));
    });

    it('deletes values from head, middle, tail, and clears cleanly', () => {
      const set = StdSet.of(1, 2, 3, 4);

      expect(set.delete(99)).toBe(false);
      expect(set.delete(2)).toBe(true);
      expect(set.delete(1)).toBe(true);
      expect(set.delete(4)).toBe(true);
      expect(set.toArray()).toEqual(Array.of(3));

      expect(set.delete(3)).toBe(true);
      expect(set.isEmpty).toBe(true);

      set.add(10);
      set.add(20);
      set.clear();
      expect(set.size).toBe(0);
      expect(set.has(10)).toBe(false);

      set.add(30);
      expect(set.front).toBe(30);
      expect(set.back).toBe(30);
    });
  });

  describe('Boundary eviction & O(1) reordering (popFront, popBack, moveToFront, moveToBack)', () => {
    it('evicts elements from both ends via popFront() and popBack()', () => {
      const set = StdSet.of('first', 'middle', 'last');

      expect(set.popFront()).toBe('first');
      expect(set.size).toBe(2);
      expect(set.front).toBe('middle');

      expect(set.popBack()).toBe('last');
      expect(set.size).toBe(1);
      expect(set.front).toBe('middle');
      expect(set.back).toBe('middle');

      expect(set.popFront()).toBe('middle');
      expect(set.isEmpty).toBe(true);
      expect(set.popFront()).toBeUndefined();
      expect(set.popBack()).toBeUndefined();
    });

    it('reorders existing elements in O(1) via moveToFront() and moveToBack()', () => {
      const set = StdSet.of(1, 2, 3);

      expect(set.moveToFront(99)).toBe(false);
      expect(set.moveToBack(99)).toBe(false);

      // No-op at boundaries
      expect(set.moveToFront(1)).toBe(true);
      expect(set.moveToBack(3)).toBe(true);

      // Middle to front
      expect(set.moveToFront(2)).toBe(true);
      expect(set.toArray()).toEqual(Array.of(2, 1, 3));

      // Head to back
      expect(set.moveToBack(2)).toBe(true);
      expect(set.toArray()).toEqual(Array.of(1, 3, 2));

      // Tail to front
      expect(set.moveToFront(2)).toBe(true);
      expect(set.toArray()).toEqual(Array.of(2, 1, 3));
    });
  });
  describe('Set-theoretic operations (union, intersection, difference, symmetricDifference, relations)', () => {
    it('computes union, intersection, difference, and symmetricDifference across StdSet, Set, and arrays', () => {
      const a = StdSet.of(1, 2, 3);
      const b = StdSet.of(3, 4, 5);

      expect(a.union(b).toArray()).toEqual(Array.of(1, 2, 3, 4, 5));
      expect(a.intersection(b).toArray()).toEqual(Array.of(3));
      expect(a.intersection(Array.of(4, 2, 2, 3)).toArray()).toEqual(Array.of(2, 3));
      expect(a.difference(b).toArray()).toEqual(Array.of(1, 2));
      expect(a.difference(Array.of(1, 3)).toArray()).toEqual(Array.of(2));

      expect(a.symmetricDifference(b).toArray()).toEqual(Array.of(1, 2, 4, 5));
      // Duplicate items in an arbitrary Iterable must not toggle membership twice
      expect(a.symmetricDifference(Array.of(3, 3, 4, 4)).toArray()).toEqual(Array.of(1, 2, 4));
    });

    it('evaluates isSubsetOf, isSupersetOf, and isDisjointFrom accurately', () => {
      const sub = StdSet.of(2, 3);
      const sup = StdSet.of(1, 2, 3, 4);
      const disjoint = StdSet.of(8, 9);

      expect(sub.isSubsetOf(sup)).toBe(true);
      expect(sub.isSubsetOf(new Set(Array.of(1, 2, 3)))).toBe(true);
      expect(sub.isSubsetOf(Array.of(1, 2, 3, 2))).toBe(true);
      expect(sup.isSubsetOf(sub)).toBe(false);
      expect(new StdSet<number>().isSubsetOf(sub)).toBe(true);

      expect(sup.isSupersetOf(sub)).toBe(true);
      expect(sup.isSupersetOf(Array.of(1, 4))).toBe(true);
      expect(sub.isSupersetOf(sup)).toBe(false);

      expect(sub.isDisjointFrom(disjoint)).toBe(true);
      expect(sub.isDisjointFrom(Array.of(7, 8))).toBe(true);
      expect(sub.isDisjointFrom(sup)).toBe(false);
      expect(sub.isDisjointFrom(Array.of(3, 9))).toBe(false);
    });
  });

  describe('Transactional extend() and Lazy Pipeline integration', () => {
    it('extends set from iterable and rolls back only newly added items on error', () => {
      const set = StdSet.of(1, 2);
      set.extend(Array.of(2, 3, 4));
      expect(set.toArray()).toEqual(Array.of(1, 2, 3, 4));

      function* failingStream(): Generator<number> {
        yield 2; // already existed before extend
        yield 5; // newly added
        yield 6; // newly added
        throw new Error('Stream interrupted');
      }

      expect(() => set.extend(failingStream())).toThrow('Stream interrupted');
      expect(set.size).toBe(4);
      expect(set.toArray()).toEqual(Array.of(1, 2, 3, 4));
    });

    it('integrates with map(), filter(), and slice() lazy pipelines', () => {
      const set = StdSet.of(10, 20, 30, 40);

      const mapped = set.map((v) => v + 5);
      expect(mapped.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(mapped.collect(StdSet).toArray()).toEqual(Array.of(15, 25, 35, 45));

      const filtered = set.filter((v) => v >= 25);
      expect(filtered.iterator().kind).toBe(IteratorKind.Forward);
      expect(filtered.collect(StdSet).toArray()).toEqual(Array.of(30, 40));

      const sliced = set.slice(1, 3);
      expect(sliced.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(sliced.collect(StdSet).toArray()).toEqual(Array.of(20, 30));
      expect(set.slice(-1).collect(StdSet).toArray()).toEqual(Array.of(40));
    });
  });

  describe('Static factories, type guards, and JS/Node.js serialization', () => {
    it('creates instances via StdSet.from() and StdSet.of()', () => {
      const fromNative = StdSet.from(new Set(Array.of('x', 'y')));
      expect(fromNative.toArray()).toEqual(Array.of('x', 'y'));

      const mapped = StdSet.from(Array.of(1, 2, 2, 3), (n) => n * 10);
      expect(mapped.toArray()).toEqual(Array.of(10, 20, 30));

      expect(StdSet.of().isEmpty).toBe(true);
    });

    it('creates an independent clone preserving element order', () => {
      const emptyCopy = new StdSet<number>().clone();
      expect(emptyCopy.isEmpty).toBe(true);

      const set = new StdSet<string>(['a', 'b', 'c']);
      set.moveToFront('c'); // order: c, a, b

      const copy = set.clone();
      expect(copy).not.toBe(set);
      expect(copy.toArray()).toEqual(['c', 'a', 'b']);

      copy.add('d');
      copy.delete('a');
      expect(set.has('d')).toBe(false);
      expect(set.toArray()).toEqual(['c', 'a', 'b']);
    });

    it('provides accurate type guards isStdSet and isNullOrEmpty', () => {
      const empty = new StdSet<number>();
      const filled = StdSet.of(1);

      expect(StdSet.isStdSet(empty)).toBe(true);
      expect(StdSet.isStdSet(new Set())).toBe(false);

      expect(StdSet.isNullOrEmpty(null)).toBe(true);
      expect(StdSet.isNullOrEmpty(undefined)).toBe(true);
      expect(StdSet.isNullOrEmpty(empty)).toBe(true);
      expect(StdSet.isNullOrEmpty(filled)).toBe(false);
    });

    it('supports toSet(), toString(), toJSON(), valueOf(), toStringTag, and Node.js inspect', () => {
      const empty = new StdSet<unknown>();
      expect(empty.toString()).toBe('StdSet(0) {}');
      expect(empty.toSet().size).toBe(0);

      const set = StdSet.of<unknown>('jsus', 42);
      expect(Object.prototype.toString.call(set)).toBe('[object StdSet]');
      expect(set.toString()).toBe("StdSet(2) { 'jsus', 42 }");

      const inspectSymbol = Symbol.for('nodejs.util.inspect.custom');
      const inspectFn = Reflect.get(set, inspectSymbol) as () => string;
      expect(inspectFn.call(set)).toBe(set.toString());

      const nativeCopy = set.toSet();
      expect(nativeCopy).toBeInstanceOf(Set);
      expect(Array.from(nativeCopy)).toEqual(Array.of<unknown>('jsus', 42));

      const expectedArr = Array.of<unknown>('jsus', 42);
      expect(set.toJSON()).toEqual(expectedArr);
      expect(set.valueOf()).toEqual(expectedArr);
    });
  });
});
