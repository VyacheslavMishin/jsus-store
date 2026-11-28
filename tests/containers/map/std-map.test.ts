import { describe, expect, it } from 'vitest';
import { IteratorKind, StdMap } from '../../../src';

const pair = <K, V>(k: K, v: V): [K, V] => [k, v];

describe('StdMap', () => {
  describe('Construction and state getters', () => {
    it('initializes empty map with expected default getters', () => {
      const map = new StdMap<string, number>();

      expect(map.size).toBe(0);
      expect(map.isEmpty).toBe(true);
      expect(map.front).toBeUndefined();
      expect(map.back).toBeUndefined();
      expect(map.frontKey).toBeUndefined();
      expect(map.frontValue).toBeUndefined();
      expect(map.backKey).toBeUndefined();
      expect(map.backValue).toBeUndefined();
    });

    it('initializes from iterable and exposes boundary getters accurately', () => {
      const map = new StdMap(Array.of(pair('first', 10), pair('middle', 20), pair('last', 30)));

      expect(map.size).toBe(3);
      expect(map.isEmpty).toBe(false);
      expect(map.front).toEqual(pair('first', 10));
      expect(map.back).toEqual(pair('last', 30));
      expect(map.frontKey).toBe('first');
      expect(map.frontValue).toBe(10);
      expect(map.backKey).toBe('last');
      expect(map.backValue).toBe(30);
    });
  });

  describe('Core CRUD operations (get, has, set, delete, clear)', () => {
    it('inserts, updates in-place without changing list order, and handles undefined values', () => {
      const map = new StdMap<string, number | undefined>();

      expect(map.set('a', 1)).toBe(map);
      map.set('b', undefined);
      map.set('c', 3);

      expect(map.has('b')).toBe(true);
      expect(map.get('b')).toBeUndefined();
      expect(map.has('missing')).toBe(false);
      expect(map.get('missing')).toBeUndefined();

      // Updating existing key preserves insertion order
      map.set('a', 100);
      expect(map.size).toBe(3);
      expect(map.get('a')).toBe(100);
      expect(map.toArray()).toEqual(Array.of<[string, unknown]>(pair('a', 100), pair('b', undefined), pair('c', 3)));
    });

    it('deletes entries from head, middle, tail, and single-element map', () => {
      const map = StdMap.of(pair('a', 1), pair('b', 2), pair('c', 3), pair('d', 4));

      expect(map.delete('missing')).toBe(false);

      // Middle
      expect(map.delete('b')).toBe(true);
      expect(map.size).toBe(3);
      expect(map.toArray()).toEqual(Array.of(pair('a', 1), pair('c', 3), pair('d', 4)));

      // Head
      expect(map.delete('a')).toBe(true);
      expect(map.frontKey).toBe('c');

      // Tail
      expect(map.delete('d')).toBe(true);
      expect(map.frontKey).toBe('c');
      expect(map.backKey).toBe('c');

      // Last remaining
      expect(map.delete('c')).toBe(true);
      expect(map.isEmpty).toBe(true);
      expect(map.front).toBeUndefined();
      expect(map.back).toBeUndefined();
    });

    it('clears all nodes and remains reusable afterwards', () => {
      const map = StdMap.of(pair('x', 1), pair('y', 2));
      map.clear();

      expect(map.size).toBe(0);
      expect(map.isEmpty).toBe(true);
      expect(map.has('x')).toBe(false);

      map.set('z', 3);
      expect(map.size).toBe(1);
      expect(map.front).toEqual(pair('z', 3));
      expect(map.back).toEqual(pair('z', 3));
    });
  });

  describe('Boundary eviction & O(1) reordering (popFront, popBack, moveToFront, moveToBack)', () => {
    it('evicts entries from both ends via popFront() and popBack()', () => {
      const map = StdMap.of(pair(1, 'a'), pair(2, 'b'), pair(3, 'c'));

      expect(map.popFront()).toEqual(pair(1, 'a'));
      expect(map.size).toBe(2);
      expect(map.frontKey).toBe(2);

      expect(map.popBack()).toEqual(pair(3, 'c'));
      expect(map.size).toBe(1);
      expect(map.frontKey).toBe(2);
      expect(map.backKey).toBe(2);

      expect(map.popBack()).toEqual(pair(2, 'b'));
      expect(map.isEmpty).toBe(true);
      expect(map.popFront()).toBeUndefined();
      expect(map.popBack()).toBeUndefined();
    });

    it('reorders existing nodes in O(1) via moveToFront() and moveToBack()', () => {
      const map = StdMap.of(pair('a', 1), pair('b', 2), pair('c', 3));

      expect(map.moveToFront('missing')).toBe(false);
      expect(map.moveToBack('missing')).toBe(false);

      // No-op when already at boundary
      expect(map.moveToFront('a')).toBe(true);
      expect(map.moveToBack('c')).toBe(true);

      // Move middle to front
      expect(map.moveToFront('b')).toBe(true);
      expect(map.toArray()).toEqual(Array.of(pair('b', 2), pair('a', 1), pair('c', 3)));

      // Move head to back
      expect(map.moveToBack('b')).toBe(true);
      expect(map.toArray()).toEqual(Array.of(pair('a', 1), pair('c', 3), pair('b', 2)));

      // Move tail to front
      expect(map.moveToFront('b')).toBe(true);
      expect(map.toArray()).toEqual(Array.of(pair('b', 2), pair('a', 1), pair('c', 3)));
    });
  });
  describe('Transactional extend() and Lazy Pipeline integration', () => {
    it('extends map from iterable and rolls back both new and updated entries on error', () => {
      const map = StdMap.of(pair('a', 1), pair('b', 2));
      map.extend(Array.of(pair('b', 20), pair('c', 3)));
      expect(map.toArray()).toEqual(Array.of(pair('a', 1), pair('b', 20), pair('c', 3)));

      function* failingStream(): Generator<[string, number]> {
        yield pair('b', 999); // updates existing
        yield pair('d', 4);   // inserts new
        throw new Error('Abort extend');
      }

      expect(() => map.extend(failingStream())).toThrow('Abort extend');
      expect(map.size).toBe(3);
      expect(map.toArray()).toEqual(Array.of(pair('a', 1), pair('b', 20), pair('c', 3)));
    });

    it('integrates with map(), filter(), and slice() lazy pipelines', () => {
      const map = StdMap.of(pair('a', 1), pair('b', 2), pair('c', 3), pair('d', 4));

      const mapped = map.map(([k, v]) => pair(k.toUpperCase(), v * 10));
      expect(mapped.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(mapped.collect(StdMap).toArray()).toEqual(
        Array.of(pair('A', 10), pair('B', 20), pair('C', 30), pair('D', 40))
      );

      const filtered = map.filter(([, v]) => v % 2 === 0);
      expect(filtered.iterator().kind).toBe(IteratorKind.Forward);
      expect(filtered.collect(StdMap).toArray()).toEqual(
        Array.of(pair('b', 2), pair('d', 4))
      );

      const sliced = map.slice(1, 3);
      expect(sliced.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(sliced.collect(StdMap).toArray()).toEqual(
        Array.of(pair('b', 2), pair('c', 3))
      );
      expect(map.slice(-1).collect(StdMap).toArray()).toEqual(Array.of(pair('d', 4)));
    });
  });

  describe('Static factories, type guards, and JS/Node.js serialization', () => {
    it('creates instances via StdMap.from() and StdMap.of()', () => {
      const nativeMap = new Map(Array.of(pair('k1', 10), pair('k2', 20)));
      const fromMap = StdMap.from(nativeMap);
      expect(fromMap.toArray()).toEqual(Array.of(pair('k1', 10), pair('k2', 20)));

      const mapped = StdMap.from(Array.of('x', 'y'), (ch, idx) => pair(ch, idx + 1));
      expect(mapped.toArray()).toEqual(Array.of(pair('x', 1), pair('y', 2)));

      expect(StdMap.of().isEmpty).toBe(true);
    });

    it('creates an independent clone preserving entry order', () => {
      const emptyCopy = new StdMap<string, number>().clone();
      expect(emptyCopy.isEmpty).toBe(true);

      const map = new StdMap<string, number>([
        ['a', 1],
        ['b', 2],
        ['c', 3]
      ]);
      map.moveToFront('c'); // order: c, a, b

      const copy = map.clone();
      expect(copy).not.toBe(map);
      expect(copy.toArray()).toEqual([
        ['c', 3],
        ['a', 1],
        ['b', 2]
      ]);

      copy.set('d', 4);
      copy.set('a', 100);
      copy.delete('b');
      expect(map.has('d')).toBe(false);
      expect(map.get('a')).toBe(1);
      expect(map.get('b')).toBe(2);
      expect(map.size).toBe(3);
    });

    it('provides accurate type guards isStdMap and isNullOrEmpty', () => {
      const empty = new StdMap<string, number>();
      const filled = StdMap.of(pair('a', 1));

      expect(StdMap.isStdMap(empty)).toBe(true);
      expect(StdMap.isStdMap(new Map())).toBe(false);

      expect(StdMap.isNullOrEmpty(null)).toBe(true);
      expect(StdMap.isNullOrEmpty(undefined)).toBe(true);
      expect(StdMap.isNullOrEmpty(empty)).toBe(true);
      expect(StdMap.isNullOrEmpty(filled)).toBe(false);
    });

    it('supports toMap(), toString(), toJSON(), valueOf(), toStringTag, and Node.js inspect', () => {
      const empty = new StdMap<string, unknown>();
      expect(empty.toString()).toBe('StdMap(0) {}');
      expect(empty.toMap().size).toBe(0);

      const map = StdMap.of<string, unknown>(pair('name', 'jsus'), pair('ver', 1));
      expect(Object.prototype.toString.call(map)).toBe('[object StdMap]');
      expect(map.toString()).toBe("StdMap(2) { 'name' => 'jsus', 'ver' => 1 }");

      const inspectSymbol = Symbol.for('nodejs.util.inspect.custom');
      const inspectFn = Reflect.get(map, inspectSymbol) as () => string;
      expect(inspectFn.call(map)).toBe(map.toString());

      const nativeCopy = map.toMap();
      expect(nativeCopy).toBeInstanceOf(Map);
      expect(Array.from(nativeCopy.entries())).toEqual(Array.of<[string, string | number]>(pair('name', 'jsus'), pair('ver', 1)));

      expect(map.toJSON()).toEqual(Array.of<[string, string | number]>(pair('name', 'jsus'), pair('ver', 1)));
      expect(map.valueOf()).toEqual(Array.of<[string, string | number]>(pair('name', 'jsus'), pair('ver', 1)));
    });
  });
});
