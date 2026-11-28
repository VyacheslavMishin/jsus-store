import { describe, expect, it } from 'vitest';
import { BiMap, IteratorKind } from '../../../src';

const pair = <K, V>(k: K, v: V): [K, V] => [k, v];

describe('BiMap', () => {
  describe('Construction, state getters, and inverse caching', () => {
    it('initializes empty bi-map with expected default getters', () => {
      const biMap = new BiMap<string, number>();

      expect(biMap.size).toBe(0);
      expect(biMap.isEmpty).toBe(true);
      expect(biMap.front).toBeUndefined();
      expect(biMap.back).toBeUndefined();
      expect(biMap.frontKey).toBeUndefined();
      expect(biMap.frontValue).toBeUndefined();
      expect(biMap.backKey).toBeUndefined();
      expect(biMap.backValue).toBeUndefined();
    });

    it('initializes from iterable, enforces 1:1 bijection, and exposes boundary getters', () => {
      const biMap = new BiMap(
        Array.of(pair('first', 10), pair('middle', 20), pair('evicted_dup', 20), pair('last', 30))
      );

      expect(biMap.size).toBe(3);
      expect(biMap.isEmpty).toBe(false);
      expect(biMap.has('middle')).toBe(false);
      expect(biMap.getKey(20)).toBe('evicted_dup');

      expect(biMap.front).toEqual(pair('first', 10));
      expect(biMap.back).toEqual(pair('last', 30));
      expect(biMap.frontKey).toBe('first');
      expect(biMap.frontValue).toBe(10);
      expect(biMap.backKey).toBe('last');
      expect(biMap.backValue).toBe(30);
    });

    it('lazily caches inverse view and maintains reciprocal identity', () => {
      const biMap = new BiMap<string, number>();
      const inv1 = biMap.inverse;
      const inv2 = biMap.inverse;

      expect(inv1).toBe(inv2);
      expect(inv1.inverse).toBe(biMap);
    });
  });

  describe('Core CRUD, bijection collisions, trySet, and SameValueZero', () => {
    it('inserts, looks up in both directions, and distinguishes undefined keys/values', () => {
      const biMap = new BiMap<string | undefined, number | undefined>();

      expect(biMap.set('a', 1)).toBe(biMap);
      biMap.set('b', undefined);
      biMap.set(undefined, 2);

      expect(biMap.size).toBe(3);
      expect(biMap.has('b')).toBe(true);
      expect(biMap.get('b')).toBeUndefined();
      expect(biMap.hasValue(undefined)).toBe(true);
      expect(biMap.getKey(undefined)).toBe('b');

      expect(biMap.has(undefined)).toBe(true);
      expect(biMap.get(undefined)).toBe(2);
      expect(biMap.hasValue(2)).toBe(true);
      expect(biMap.getKey(2)).toBeUndefined();

      expect(biMap.has('missing')).toBe(false);
      expect(biMap.get('missing')).toBeUndefined();
      expect(biMap.hasValue(999)).toBe(false);
      expect(biMap.getKey(999)).toBeUndefined();
    });

    it('handles SameValueZero semantics for NaN and -0/+0 on both sides', () => {
      const biMap = new BiMap<number, number>();

      biMap.set(Number.NaN, 1);
      biMap.set(2, Number.NaN);
      expect(biMap.has(Number.NaN)).toBe(true);
      expect(biMap.get(Number.NaN)).toBe(1);
      expect(biMap.hasValue(Number.NaN)).toBe(true);
      expect(biMap.getKey(Number.NaN)).toBe(2);

      // Same pair with NaN is a no-op
      biMap.set(Number.NaN, 1);
      expect(biMap.size).toBe(2);

      biMap.set(-0, 3);
      expect(biMap.get(+0)).toBe(3);
      expect(biMap.getKey(3)).toBe(-0);

      // Same pair with +0/-0 is a no-op
      biMap.set(+0, 3);
      expect(biMap.size).toBe(3);
    });

    it('creates isolated clones from both BiMap and its inverse view preserving order', () => {
      const emptyClone = new BiMap<string, number>().clone();
      expect(emptyClone.isEmpty).toBe(true);

      const bm = new BiMap<string, number>([
        ['a', 1],
        ['b', 2],
        ['c', 3]
      ]);
      bm.moveToFront('c'); // order: c, a, b

      const copy = bm.clone();
      expect(copy).not.toBe(bm);
      expect(copy.toArray()).toEqual([
        ['c', 3],
        ['a', 1],
        ['b', 2]
      ]);
      expect(copy.inverse).not.toBe(bm.inverse);
      expect(copy.inverse.inverse).toBe(copy);

      copy.set('d', 4);
      copy.delete('a');
      expect(bm.has('d')).toBe(false);
      expect(bm.get('a')).toBe(1);
      expect(bm.size).toBe(3);

      const invCopy = bm.inverse.clone();
      expect(invCopy).toBeInstanceOf(BiMap);
      expect(invCopy.toArray()).toEqual([
        [3, 'c'],
        [1, 'a'],
        [2, 'b']
      ]);
      invCopy.set(99, 'z');
      expect(bm.hasValue(99)).toBe(false);
      expect(bm.inverse.has(99)).toBe(false);
    });

    it('handles single-side and double-side collisions in set() while preserving key position', () => {
      const biMap = BiMap.of(pair('a', 1), pair('b', 2), pair('c', 3));

      // Identical pair -> no-op
      biMap.set('a', 1);
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 1), pair('b', 2), pair('c', 3)));

      // Existing key, fresh value -> preserves position and cleans old value
      biMap.set('a', 10);
      expect(biMap.hasValue(1)).toBe(false);
      expect(biMap.getKey(1)).toBeUndefined();
      expect(biMap.getKey(10)).toBe('a');
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 10), pair('b', 2), pair('c', 3)));

      // Fresh key, existing value -> evicts old key and appends new pair at tail
      biMap.set('d', 2);
      expect(biMap.has('b')).toBe(false);
      expect(biMap.get('b')).toBeUndefined();
      expect(biMap.getKey(2)).toBe('d');
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 10), pair('c', 3), pair('d', 2)));

      // Double collision: existing key 'a' paired with existing value 3 (held by 'c')
      biMap.set('a', 3);
      expect(biMap.size).toBe(2);
      expect(biMap.has('c')).toBe(false);
      expect(biMap.hasValue(10)).toBe(false);
      expect(biMap.getKey(3)).toBe('a');
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 3), pair('d', 2)));
    });

    it('supports non-overwriting insertion via trySet()', () => {
      const biMap = BiMap.of(pair('a', 1));

      expect(biMap.trySet('b', 2)).toBe(true);
      expect(biMap.trySet('a', 3)).toBe(false); // key collision
      expect(biMap.trySet('c', 2)).toBe(false); // value collision
      expect(biMap.trySet('a', 1)).toBe(false); // identical pair

      expect(biMap.size).toBe(2);
      expect(biMap.has('c')).toBe(false);
      expect(biMap.hasValue(3)).toBe(false);
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 1), pair('b', 2)));
    });

    it('deletes entries by key and by value across head, middle, tail, and single-element states', () => {
      const biMap = BiMap.of(pair('a', 1), pair('b', 2), pair('c', 3), pair('d', 4));

      expect(biMap.delete('missing')).toBe(false);
      expect(biMap.deleteByValue(999)).toBe(false);

      // Middle by key
      expect(biMap.delete('b')).toBe(true);
      expect(biMap.hasValue(2)).toBe(false);
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 1), pair('c', 3), pair('d', 4)));

      // Head by value
      expect(biMap.deleteByValue(1)).toBe(true);
      expect(biMap.has('a')).toBe(false);
      expect(biMap.frontKey).toBe('c');

      // Tail by value
      expect(biMap.deleteByValue(4)).toBe(true);
      expect(biMap.has('d')).toBe(false);
      expect(biMap.frontKey).toBe('c');
      expect(biMap.backKey).toBe('c');

      // Last remaining by key
      expect(biMap.delete('c')).toBe(true);
      expect(biMap.isEmpty).toBe(true);
      expect(biMap.hasValue(3)).toBe(false);
      expect(biMap.front).toBeUndefined();
      expect(biMap.back).toBeUndefined();
    });

    it('clears all nodes and indices and remains reusable afterwards', () => {
      const biMap = BiMap.of(pair('x', 1), pair('y', 2));
      const inv = biMap.inverse;

      biMap.clear();

      expect(biMap.size).toBe(0);
      expect(biMap.isEmpty).toBe(true);
      expect(biMap.has('x')).toBe(false);
      expect(biMap.hasValue(1)).toBe(false);
      expect(inv.isEmpty).toBe(true);
      expect(inv.has(1)).toBe(false);

      biMap.set('z', 3);
      expect(biMap.size).toBe(1);
      expect(biMap.front).toEqual(pair('z', 3));
      expect(inv.front).toEqual(pair(3, 'z'));
    });
  });

  describe('Inverse view symmetry and live mutations', () => {
    it('mirrors state getters, lookups, set() position preservation, trySet(), and deletes', () => {
      const biMap = BiMap.of(pair('a', 1), pair('b', 2), pair('c', 3));
      const inv = biMap.inverse;

      expect(inv.size).toBe(3);
      expect(inv.isEmpty).toBe(false);
      expect(inv.front).toEqual(pair(1, 'a'));
      expect(inv.back).toEqual(pair(3, 'c'));
      expect(inv.frontKey).toBe(1);
      expect(inv.frontValue).toBe('a');
      expect(inv.backKey).toBe(3);
      expect(inv.backValue).toBe('c');

      expect(inv.get(2)).toBe('b');
      expect(inv.has(2)).toBe(true);
      expect(inv.getKey('b')).toBe(2);
      expect(inv.hasValue('b')).toBe(true);

      // Existing inverse key (2) keeps its position in the list when its key-side ('b') changes
      expect(inv.set(2, 'z')).toBe(inv);
      expect(biMap.has('b')).toBe(false);
      expect(biMap.get('z')).toBe(2);
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 1), pair('z', 2), pair('c', 3)));
      expect(inv.toArray()).toEqual(Array.of(pair(1, 'a'), pair(2, 'z'), pair(3, 'c')));

      // Double collision via inverse.set: existing inverse key 2 replaces value with 'a' (which had 1)
      inv.set(2, 'a');
      expect(biMap.hasValue(1)).toBe(false);
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 2), pair('c', 3)));

      expect(inv.trySet(2, 'new')).toBe(false);
      expect(inv.trySet(4, 'a')).toBe(false);
      expect(inv.trySet(4, 'd')).toBe(true);
      expect(biMap.get('d')).toBe(4);

      expect(inv.delete(2)).toBe(true);
      expect(biMap.has('a')).toBe(false);
      expect(inv.deleteByValue('c')).toBe(true);
      expect(biMap.size).toBe(1);

      inv.clear();
      expect(biMap.isEmpty).toBe(true);
      expect(inv.isEmpty).toBe(true);
    });
  });

  describe('Boundary eviction & O(1) reordering (popFront, popBack, moveToFront, moveToBack)', () => {
    it('evicts entries from both ends on both direct and inverse views', () => {
      const biMap = BiMap.of(pair(1, 'a'), pair(2, 'b'), pair(3, 'c'), pair(4, 'd'));

      expect(biMap.popFront()).toEqual(pair(1, 'a'));
      expect(biMap.hasValue('a')).toBe(false);
      expect(biMap.frontKey).toBe(2);

      expect(biMap.inverse.popFront()).toEqual(pair('b', 2));
      expect(biMap.has(2)).toBe(false);
      expect(biMap.frontKey).toBe(3);

      expect(biMap.popBack()).toEqual(pair(4, 'd'));
      expect(biMap.hasValue('d')).toBe(false);

      expect(biMap.inverse.popBack()).toEqual(pair('c', 3));
      expect(biMap.isEmpty).toBe(true);

      expect(biMap.popFront()).toBeUndefined();
      expect(biMap.popBack()).toBeUndefined();
      expect(biMap.inverse.popFront()).toBeUndefined();
      expect(biMap.inverse.popBack()).toBeUndefined();
    });

    it('reorders existing nodes in O(1) via moveToFront() and moveToBack() on both views', () => {
      const biMap = BiMap.of(pair('a', 1), pair('b', 2), pair('c', 3));

      expect(biMap.moveToFront('missing')).toBe(false);
      expect(biMap.moveToBack('missing')).toBe(false);
      expect(biMap.inverse.moveToFront(999)).toBe(false);
      expect(biMap.inverse.moveToBack(999)).toBe(false);

      // No-op when already at boundary
      expect(biMap.moveToFront('a')).toBe(true);
      expect(biMap.moveToBack('c')).toBe(true);

      // Move middle to front via direct view
      expect(biMap.moveToFront('b')).toBe(true);
      expect(biMap.toArray()).toEqual(Array.of(pair('b', 2), pair('a', 1), pair('c', 3)));

      // Move head to back via inverse view
      expect(biMap.inverse.moveToBack(2)).toBe(true);
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 1), pair('c', 3), pair('b', 2)));

      // Move tail to front via inverse view
      expect(biMap.inverse.moveToFront(2)).toBe(true);
      expect(biMap.toArray()).toEqual(Array.of(pair('b', 2), pair('a', 1), pair('c', 3)));

      // Move head to back via direct view
      expect(biMap.moveToBack('b')).toBe(true);
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 1), pair('c', 3), pair('b', 2)));
    });
  });

  describe('Transactional extend() and Lazy Pipeline integration', () => {
    it('rolls back additions, in-place updates, and evicted middle/head pairs with exact order on error', () => {
      const biMap = BiMap.of(pair('a', 1), pair('b', 2), pair('c', 3));

      biMap.extend(Array.of(pair('b', 20), pair('d', 4)));
      expect(biMap.toArray()).toEqual(
        Array.of(pair('a', 1), pair('b', 20), pair('c', 3), pair('d', 4))
      );

      function* failingDirectStream(): Generator<[string, number]> {
        yield pair('b', 200); // updates existing 'b' value
        yield pair('x', 1);   // evicts head ('a', 1) and adds ('x', 1) at tail
        yield pair('y', 3);   // evicts middle ('c', 3) and adds ('y', 3) at tail
        yield pair('z', 99);  // fresh entry
        throw new Error('Abort direct extend');
      }

      expect(() => biMap.extend(failingDirectStream())).toThrow('Abort direct extend');
      expect(biMap.size).toBe(4);
      expect(biMap.has('x')).toBe(false);
      expect(biMap.has('y')).toBe(false);
      expect(biMap.has('z')).toBe(false);
      expect(biMap.hasValue(200)).toBe(false);
      expect(biMap.hasValue(99)).toBe(false);
      expect(biMap.get('a')).toBe(1);
      expect(biMap.get('b')).toBe(20);
      expect(biMap.get('c')).toBe(3);
      expect(biMap.getKey(1)).toBe('a');
      expect(biMap.getKey(20)).toBe('b');
      expect(biMap.getKey(3)).toBe('c');
      expect(biMap.toArray()).toEqual(
        Array.of(pair('a', 1), pair('b', 20), pair('c', 3), pair('d', 4))
      );
    });

    it('rolls back inverse.extend() mutations including key-side updates and evictions on error', () => {
      const biMap = BiMap.of(pair('a', 1), pair('b', 2), pair('c', 3));

      function* failingInverseStream(): Generator<[number, string]> {
        yield pair(2, 'b_new'); // updates key at middle node (2)
        yield pair(4, 'a');     // evicts head ('a', 1) and appends ('a', 4)
        yield pair(5, 'e');     // appends ('e', 5)
        throw new Error('Abort inverse extend');
      }

      expect(() => biMap.inverse.extend(failingInverseStream())).toThrow('Abort inverse extend');
      expect(biMap.size).toBe(3);
      expect(biMap.has('b_new')).toBe(false);
      expect(biMap.has('e')).toBe(false);
      expect(biMap.hasValue(4)).toBe(false);
      expect(biMap.hasValue(5)).toBe(false);
      expect(biMap.get('a')).toBe(1);
      expect(biMap.getKey(2)).toBe('b');
      expect(biMap.toArray()).toEqual(Array.of(pair('a', 1), pair('b', 2), pair('c', 3)));
    });

    it('integrates with map(), filter(), and slice() lazy pipelines on direct and inverse views', () => {
      const biMap = BiMap.of(pair('a', 1), pair('b', 2), pair('c', 3), pair('d', 4));

      const mapped = biMap.map(([k, v]) => pair(k.toUpperCase(), v * 10));
      expect(mapped.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(mapped.collect(BiMap).toArray()).toEqual(
        Array.of(pair('A', 10), pair('B', 20), pair('C', 30), pair('D', 40))
      );

      const filtered = biMap.filter(([, v]) => v % 2 === 0);
      expect(filtered.iterator().kind).toBe(IteratorKind.Forward);
      expect(filtered.collect(BiMap).toArray()).toEqual(
        Array.of(pair('b', 2), pair('d', 4))
      );

      const sliced = biMap.slice(1, 3);
      expect(sliced.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(sliced.collect(BiMap).toArray()).toEqual(
        Array.of(pair('b', 2), pair('c', 3))
      );
      expect(biMap.slice(-1).collect(BiMap).toArray()).toEqual(Array.of(pair('d', 4)));

      // Inverse view pipeline integration
      const invMapped = biMap.inverse.map(([v, k]) => pair(v * 2, k.toUpperCase()));
      expect(invMapped.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(invMapped.collect(BiMap).toArray()).toEqual(
        Array.of(pair(2, 'A'), pair(4, 'B'), pair(6, 'C'), pair(8, 'D'))
      );

      const invFiltered = biMap.inverse.filter(([v]) => v > 2);
      expect(invFiltered.iterator().kind).toBe(IteratorKind.Forward);
      expect(invFiltered.collect(BiMap).toArray()).toEqual(
        Array.of(pair(3, 'c'), pair(4, 'd'))
      );

      expect(biMap.inverse.slice(0, 2).collect(BiMap).toArray()).toEqual(
        Array.of(pair(1, 'a'), pair(2, 'b'))
      );
    });
  });

  describe('Static factories, type guards, and JS/Node.js serialization', () => {
    it('creates instances via BiMap.from() and BiMap.of()', () => {
      const nativeMap = new Map(Array.of(pair('k1', 10), pair('k2', 20)));
      const fromMap = BiMap.from(nativeMap);
      expect(fromMap.toArray()).toEqual(Array.of(pair('k1', 10), pair('k2', 20)));

      const mapped = BiMap.from(Array.of('x', 'y'), (ch, idx) => pair(ch, idx + 1));
      expect(mapped.toArray()).toEqual(Array.of(pair('x', 1), pair('y', 2)));

      expect(BiMap.of().isEmpty).toBe(true);
    });

    it('provides accurate type guards isBiMap and isNullOrEmpty', () => {
      const empty = new BiMap<string, number>();
      const filled = BiMap.of(pair('a', 1));

      expect(BiMap.isBiMap(empty)).toBe(true);
      expect(BiMap.isBiMap(empty.inverse)).toBe(true);
      expect(BiMap.isBiMap(new Map())).toBe(false);

      expect(BiMap.isNullOrEmpty(null)).toBe(true);
      expect(BiMap.isNullOrEmpty(undefined)).toBe(true);
      expect(BiMap.isNullOrEmpty(empty)).toBe(true);
      expect(BiMap.isNullOrEmpty(empty.inverse)).toBe(true);
      expect(BiMap.isNullOrEmpty(filled)).toBe(false);
      expect(BiMap.isNullOrEmpty(filled.inverse)).toBe(false);
    });

    it('supports toMap(), toString(), toJSON(), valueOf(), toStringTag, and Node.js inspect on both views', () => {
      const empty = new BiMap<string, unknown>();
      expect(empty.toString()).toBe('BiMap(0) {}');
      expect(empty.toMap().size).toBe(0);
      expect(empty.inverse.toString()).toBe('BiMapInverse(0) {}');
      expect(empty.inverse.toMap().size).toBe(0);

      const biMap = BiMap.of<string, unknown>(pair('name', 'jsus'), pair('ver', 1));
      expect(Object.prototype.toString.call(biMap)).toBe('[object BiMap]');
      expect(biMap.toString()).toBe("BiMap(2) { 'name' <=> 'jsus', 'ver' <=> 1 }");

      const inv = biMap.inverse;
      expect(Object.prototype.toString.call(inv)).toBe('[object BiMapInverse]');
      expect(inv.toString()).toBe("BiMapInverse(2) { 'jsus' <=> 'name', 1 <=> 'ver' }");

      const inspectSymbol = Symbol.for('nodejs.util.inspect.custom');
      const inspectFn = Reflect.get(biMap, inspectSymbol) as () => string;
      expect(inspectFn.call(biMap)).toBe(biMap.toString());
      const invInspectFn = Reflect.get(inv, inspectSymbol) as () => string;
      expect(invInspectFn.call(inv)).toBe(inv.toString());

      const nativeCopy = biMap.toMap();
      expect(nativeCopy).toBeInstanceOf(Map);
      expect(Array.from(nativeCopy.entries())).toEqual(
        Array.of<[string, string | number]>(pair('name', 'jsus'), pair('ver', 1))
      );

      const invNativeCopy = inv.toMap();
      expect(invNativeCopy).toBeInstanceOf(Map);
      expect(Array.from(invNativeCopy.entries())).toEqual(
        Array.of<[string | number, string]>(pair('jsus', 'name'), pair(1, 'ver'))
      );

      expect(biMap.toJSON()).toEqual(
        Array.of<[string, string | number]>(pair('name', 'jsus'), pair('ver', 1))
      );
      expect(biMap.valueOf()).toEqual(
        Array.of<[string, string | number]>(pair('name', 'jsus'), pair('ver', 1))
      );

      expect(inv.toJSON()).toEqual(
        Array.of<[string | number, string]>(pair('jsus', 'name'), pair(1, 'ver'))
      );
      expect(inv.valueOf()).toEqual(
        Array.of<[string | number, string]>(pair('jsus', 'name'), pair(1, 'ver'))
      );
    });
  });
});