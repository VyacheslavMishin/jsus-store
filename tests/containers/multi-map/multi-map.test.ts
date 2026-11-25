// tests/containers/multi-map/multi-map.test.ts
import { describe, expect, it } from 'vitest';
import { BiMap, IteratorKind, MultiMap, toLazyPipeline } from '../../../src';

const pair = <K, V>(k: K, v: V): [K, V] => [k, v];

describe('MultiMap', () => {
  describe('Construction and state getters', () => {
    it('initializes empty multi-map with expected default getters', () => {
      const mm = new MultiMap<string, number>();

      expect(mm.size).toBe(0);
      expect(mm.keyCount).toBe(0);
      expect(mm.isEmpty).toBe(true);
      expect(mm.hasKey('missing')).toBe(false);
      expect(mm.hasEntry('missing', 1)).toBe(false);
      expect(mm.count('missing')).toBe(0);
      expect(mm.first('missing')).toBeUndefined();
      expect(mm.last('missing')).toBeUndefined();
    });

    it('initializes from iterable, deduplicates (k, v) pairs, and groups in hierarchical order', () => {
      const mm = new MultiMap(
        Array.of(
          pair('a', 1),
          pair('b', 10),
          pair('a', 2),
          pair('a', 1), // duplicate entry
          pair('c', 100),
          pair('b', 20)
        )
      );

      expect(mm.size).toBe(5);
      expect(mm.keyCount).toBe(3);
      expect(mm.isEmpty).toBe(false);

      expect(mm.count('a')).toBe(2);
      expect(mm.count('b')).toBe(2);
      expect(mm.count('c')).toBe(1);

      expect(mm.first('a')).toBe(1);
      expect(mm.last('a')).toBe(2);
      expect(mm.first('c')).toBe(100);
      expect(mm.last('c')).toBe(100);

      expect(mm.toArray()).toEqual(
        Array.of(pair('a', 1), pair('a', 2), pair('b', 10), pair('b', 20), pair('c', 100))
      );
    });

    it('initializes safely from zero-alloc bidirIter() with reusable tuples', () => {
      const source = MultiMap.of(pair('x', 1), pair('y', 2), pair('x', 3));
      const copy = new MultiMap(source.bidirIter());

      expect(copy.size).toBe(3);
      expect(copy.keyCount).toBe(2);
      expect(copy.toArray()).toEqual(Array.of(pair('x', 1), pair('x', 3), pair('y', 2)));
    });
  });

  describe('Core CRUD, lazy bucket promotion, trySet, setAll, and SameValueZero', () => {
    it('supports set(), trySet(), hasKey(), hasEntry(), and distinguishes undefined keys/values', () => {
      const mm = new MultiMap<string | undefined, number | undefined>();

      expect(mm.set('a', 1)).toBe(mm);
      expect(mm.trySet('a', 1)).toBe(false); // duplicate in 1-value bucket
      expect(mm.trySet('a', 2)).toBe(true);  // promotes bucket 1 -> 2
      expect(mm.trySet('a', 2)).toBe(false); // duplicate in multi-value bucket

      mm.set('b', undefined);
      mm.set(undefined, 99);
      mm.set(undefined, undefined);

      expect(mm.size).toBe(5);
      expect(mm.keyCount).toBe(3);

      expect(mm.hasKey('b')).toBe(true);
      expect(mm.hasEntry('b', undefined)).toBe(true);
      expect(mm.hasEntry('b', 0)).toBe(false);
      expect(mm.first('b')).toBeUndefined();
      expect(mm.last('b')).toBeUndefined();
      expect(mm.count('b')).toBe(1);

      expect(mm.hasKey(undefined)).toBe(true);
      expect(mm.hasEntry(undefined, 99)).toBe(true);
      expect(mm.hasEntry(undefined, undefined)).toBe(true);
      expect(mm.first(undefined)).toBe(99);
      expect(mm.last(undefined)).toBeUndefined();
    });

    it('enforces SameValueZero for NaN and -0/+0 on both single-value and multi-value buckets', () => {
      const mm = new MultiMap<number, number>();

      // Single-value bucket fast-path (bucket.map === null)
      mm.set(Number.NaN, Number.NaN);
      expect(mm.hasKey(Number.NaN)).toBe(true);
      expect(mm.hasEntry(Number.NaN, Number.NaN)).toBe(true);
      expect(mm.trySet(Number.NaN, Number.NaN)).toBe(false);
      expect(mm.size).toBe(1);

      mm.set(-0, -0);
      expect(mm.hasKey(+0)).toBe(true);
      expect(mm.hasEntry(+0, +0)).toBe(true);
      expect(mm.trySet(+0, +0)).toBe(false);
      expect(mm.size).toBe(2);

      // Promote to multi-value bucket (bucket.map !== null)
      mm.set(Number.NaN, 1);
      expect(mm.count(Number.NaN)).toBe(2);
      expect(mm.hasEntry(Number.NaN, Number.NaN)).toBe(true);
      expect(mm.trySet(Number.NaN, Number.NaN)).toBe(false);

      mm.set(+0, 2);
      expect(mm.count(-0)).toBe(2);
      expect(mm.hasEntry(-0, +0)).toBe(true);
      expect(mm.trySet(-0, +0)).toBe(false);

      expect(mm.delete(Number.NaN, Number.NaN)).toBe(true);
      expect(mm.hasEntry(Number.NaN, Number.NaN)).toBe(false);
      expect(mm.hasEntry(Number.NaN, 1)).toBe(true);

      expect(mm.delete(+0, +0)).toBe(true);
      expect(mm.hasEntry(-0, -0)).toBe(false);
      expect(mm.hasEntry(-0, 2)).toBe(true);
    });

    it('bulk inserts deduplicated values via setAll() without creating empty buckets', () => {
      const mm = new MultiMap<string, number>();

      // Empty iterable on missing key must NOT create a bucket
      expect(mm.setAll('empty', [])).toBe(mm);
      expect(mm.hasKey('empty')).toBe(false);
      expect(mm.keyCount).toBe(0);

      mm.setAll('nums', Array.of(1, 2, 1, 3, 2));
      expect(mm.size).toBe(3);
      expect(mm.keyCount).toBe(1);
      expect(Array.from(mm.values('nums'))).toEqual(Array.of(1, 2, 3));

      // Append from another iterable / iterator ignoring existing entries
      const extra = MultiMap.of(pair('k', 3), pair('k', 4), pair('k', 1), pair('k', 5));
      mm.setAll('nums', extra.values('k'));
      expect(Array.from(mm.values('nums'))).toEqual(Array.of(1, 2, 3, 4, 5));
    });
  });

  describe('Atomic replace() semantics', () => {
    it('inserts new keys, replaces existing keys in-place, and deletes key when replaced with empty iterable', () => {
      const mm = MultiMap.of(pair('a', 1), pair('b', 2), pair('b', 3), pair('c', 4));

      // Missing key + empty iterable -> no-op
      mm.replace('missing', []);
      expect(mm.hasKey('missing')).toBe(false);

      // Missing key + non-empty -> appends at tail (single-value fast-path)
      mm.replace('d', Array.of(10, 10));
      expect(Array.from(mm.keys())).toEqual(Array.of('a', 'b', 'c', 'd'));
      expect(mm.count('d')).toBe(1);
      expect(mm.first('d')).toBe(10);

      // Existing middle key ('b': many -> many) preserves position in keys()
      mm.replace('b', Array.of(20, 30, 20, 40));
      expect(Array.from(mm.keys())).toEqual(Array.of('a', 'b', 'c', 'd'));
      expect(Array.from(mm.values('b'))).toEqual(Array.of(20, 30, 40));
      expect(mm.size).toBe(6);

      // Existing middle key ('b': many -> 1) preserves position and stays valid
      mm.replace('b', Array.of(99));
      expect(Array.from(mm.keys())).toEqual(Array.of('a', 'b', 'c', 'd'));
      expect(mm.count('b')).toBe(1);
      expect(mm.first('b')).toBe(99);
      expect(mm.last('b')).toBe(99);
      expect(mm.size).toBe(4);

      // Existing head key ('a': 1 -> many) preserves position
      mm.replace('a', Array.of(7, 8));
      expect(Array.from(mm.keys())).toEqual(Array.of('a', 'b', 'c', 'd'));
      expect(Array.from(mm.values('a'))).toEqual(Array.of(7, 8));

      // Existing key + empty iterable -> removes key completely
      mm.replace('b', []);
      expect(mm.hasKey('b')).toBe(false);
      expect(Array.from(mm.keys())).toEqual(Array.of('a', 'c', 'd'));
      expect(mm.size).toBe(4);
    });

    it('handles self-referential lazy pipelines over this.values(key) safely', () => {
      const mm = MultiMap.of(
        pair('a', 1),
        pair('b', 1),
        pair('b', 2),
        pair('b', 3),
        pair('b', 4),
        pair('c', 9)
      );

      const transformed = toLazyPipeline(mm.values('b'))
        .filter((v) => v % 2 === 0)
        .map((v) => v * 10);

      mm.replace('b', transformed);

      expect(Array.from(mm.keys())).toEqual(Array.of('a', 'b', 'c'));
      expect(Array.from(mm.values('b'))).toEqual(Array.of(20, 40));
      expect(mm.size).toBe(4);
    });

    it('rolls back cleanly without mutating existing bucket when values iterable throws', () => {
      const mm = MultiMap.of(pair('a', 1), pair('b', 10), pair('b', 20), pair('c', 30));

      function* failingValues(): Generator<number> {
        yield 100;
        yield 200;
        throw new Error('Abort replace');
      }

      expect(() => mm.replace('b', failingValues())).toThrow('Abort replace');
      expect(mm.size).toBe(4);
      expect(mm.keyCount).toBe(3);
      expect(Array.from(mm.keys())).toEqual(Array.of('a', 'b', 'c'));
      expect(Array.from(mm.values('b'))).toEqual(Array.of(10, 20));
      expect(mm.hasEntry('b', 100)).toBe(false);

      expect(() => mm.replace('absent', failingValues())).toThrow('Abort replace');
      expect(mm.hasKey('absent')).toBe(false);
      expect(mm.size).toBe(4);
    });
  });

  describe('Deletion (delete, deleteKey, deleteAll), clear, and pool hysteresis', () => {
    it('deletes individual entries across 1-value and multi-value buckets and enforces empty-bucket invariant', () => {
      const mm = MultiMap.of(
        pair('single', 1),
        pair('multi', 10),
        pair('multi', 20),
        pair('multi', 30),
        pair('multi', 40)
      );

      expect(mm.delete('missing', 1)).toBe(false);
      expect(mm.delete('single', 999)).toBe(false);
      expect(mm.delete('multi', 999)).toBe(false);

      // Delete single-value key -> bucket removed immediately
      expect(mm.delete('single', 1)).toBe(true);
      expect(mm.hasKey('single')).toBe(false);
      expect(mm.keyCount).toBe(1);
      expect(mm.size).toBe(4);

      // Delete middle, head, tail in multi-value bucket
      expect(mm.delete('multi', 20)).toBe(true);
      expect(mm.delete('multi', 10)).toBe(true);
      expect(mm.delete('multi', 40)).toBe(true);

      // Hysteresis check: shrunk to 1 element while keeping internal map
      expect(mm.count('multi')).toBe(1);
      expect(mm.first('multi')).toBe(30);
      expect(mm.last('multi')).toBe(30);
      expect(mm.hasEntry('multi', 30)).toBe(true);

      // Grow back from 1 -> 2 after hysteresis, then drain to 0
      expect(mm.trySet('multi', 50)).toBe(true);
      expect(Array.from(mm.values('multi'))).toEqual(Array.of(30, 50));
      expect(mm.delete('multi', 30)).toBe(true);
      expect(mm.delete('multi', 50)).toBe(true);

      expect(mm.isEmpty).toBe(true);
      expect(mm.keyCount).toBe(0);
      expect(mm.hasKey('multi')).toBe(false);
    });

    it('deletes entire keys via deleteKey() and deleteAll() across head, middle, and tail', () => {
      const mm = MultiMap.of(
        pair('a', 1),
        pair('b', 10),
        pair('b', 20),
        pair('b', 30),
        pair('c', 100),
        pair('c', 200)
      );

      expect(mm.deleteKey('missing')).toBe(false);
      expect(mm.deleteAll('missing')).toBe(0);

      expect(mm.deleteAll('b')).toBe(3);
      expect(mm.hasKey('b')).toBe(false);
      expect(mm.hasEntry('b', 10)).toBe(false);
      expect(mm.size).toBe(3);
      expect(mm.keyCount).toBe(2);

      expect(mm.deleteKey('a')).toBe(true);
      expect(Array.from(mm.keys())).toEqual(Array.of('c'));
      expect(mm.size).toBe(2);

      expect(mm.deleteAll('c')).toBe(2);
      expect(mm.isEmpty).toBe(true);
      expect(mm.keyCount).toBe(0);
    });

    it('clears cleanly and handles repeated churn cycles reusing internal pools', () => {
      const mm = new MultiMap<string, number>();

      for (let round = 0; round < 50; round++) {
        mm.set('k1', round);
        mm.set('k2', round);
        mm.set('k2', round + 1000);
        mm.set('k3', round);

        expect(mm.size).toBe(4);
        expect(mm.keyCount).toBe(3);

        expect(mm.deleteKey('k1')).toBe(true);
        expect(mm.delete('k2', round)).toBe(true);
        expect(mm.delete('k2', round + 1000)).toBe(true);
        expect(mm.hasKey('k2')).toBe(false);

        mm.clear();
        expect(mm.isEmpty).toBe(true);
        expect(mm.keyCount).toBe(0);
      }

      mm.set('final', 777);
      expect(mm.toArray()).toEqual(Array.of(pair('final', 777)));
    });
  });

  describe('Transactional extend() and Lazy Pipeline integration', () => {
    it('rolls back newly added pairs and newly created buckets atomically on error', () => {
      const mm = MultiMap.of(pair('a', 1), pair('b', 10));

      function* failingStream(): Generator<[string, number]> {
        yield pair('a', 1);   // existing duplicate -> no-op
        yield pair('a', 2);   // promotes existing 1-value bucket 'a' -> 2
        yield pair('a', 3);   // appends to 'a'
        yield pair('c', 100); // new 1-value bucket
        yield pair('d', 200); // new multi-value bucket
        yield pair('d', 300);
        throw new Error('Abort extend');
      }

      expect(() => mm.extend(failingStream())).toThrow('Abort extend');

      expect(mm.size).toBe(2);
      expect(mm.keyCount).toBe(2);
      expect(Array.from(mm.keys())).toEqual(Array.of('a', 'b'));
      expect(Array.from(mm.values('a'))).toEqual(Array.of(1));
      expect(Array.from(mm.values('b'))).toEqual(Array.of(10));
      expect(mm.hasKey('c')).toBe(false);
      expect(mm.hasKey('d')).toBe(false);
      expect(mm.hasEntry('a', 2)).toBe(false);
      expect(mm.hasEntry('a', 3)).toBe(false);

      // Remains fully usable after rollback (including promoted 'a' hysteresis bucket)
      mm.set('a', 5);
      expect(Array.from(mm.values('a'))).toEqual(Array.of(1, 5));
    });

    it('integrates with toLazyPipeline(), map(), filter(), slice(), and collect(MultiMap)', () => {
      const mm = MultiMap.of(pair('a', 1), pair('b', 2), pair('a', 3), pair('c', 4));

      const viaCombinator = toLazyPipeline(mm)
        .filter(([, v]) => v >= 2)
        .collect(MultiMap);
      expect(viaCombinator.toArray()).toEqual(Array.of(pair('a', 3), pair('b', 2), pair('c', 4)));

      const mapped = mm.map(([k, v]) => pair(k.toUpperCase(), v * 10));
      expect(mapped.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(mapped.collect(MultiMap).toArray()).toEqual(
        Array.of(pair('A', 10), pair('A', 30), pair('B', 20), pair('C', 40))
      );

      const filtered = mm.filter(([, v]) => v % 2 === 0);
      expect(filtered.iterator().kind).toBe(IteratorKind.Forward);
      expect(filtered.collect(MultiMap).toArray()).toEqual(Array.of(pair('b', 2), pair('c', 4)));

      // Type-guard filter overload
      const mixed = MultiMap.of<string, string | number>(
        pair('k', 'str'),
        pair('k', 42),
        pair('m', 'ok')
      );
      const onlyStrings = mixed.filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string'
      );
      expect(onlyStrings.collect(MultiMap).toArray()).toEqual(
        Array.of(pair('k', 'str'), pair('m', 'ok'))
      );

      const sliced = mm.slice(1, 3);
      expect(sliced.iterator().kind).toBe(IteratorKind.Bidirectional);
      expect(sliced.collect(MultiMap).toArray()).toEqual(Array.of(pair('a', 3), pair('b', 2)));
      expect(mm.slice(-1).collect(MultiMap).toArray()).toEqual(Array.of(pair('c', 4)));
      expect(mm.slice(0, Number.NaN).collect(MultiMap).isEmpty).toBe(true);
    });
  });

  describe('clone(), static factories, type guards, and JS/Node.js serialization', () => {
    it('creates isolated shallow clones preserving exact order and lazy bucket structure', () => {
      const original = MultiMap.of(pair('single', 1), pair('multi', 10), pair('multi', 20));
      const cloned = original.clone();

      expect(cloned).not.toBe(original);
      expect(cloned.toArray()).toEqual(original.toArray());

      cloned.set('single', 2);
      cloned.deleteKey('multi');
      original.set('extra', 99);

      expect(original.count('single')).toBe(1);
      expect(original.count('multi')).toBe(2);
      expect(original.hasKey('extra')).toBe(true);
      expect(cloned.count('single')).toBe(2);
      expect(cloned.hasKey('multi')).toBe(false);
      expect(cloned.hasKey('extra')).toBe(false);
    });

    it('creates instances via MultiMap.from() and MultiMap.of()', () => {
      const nativeMap = new Map(Array.of(pair('k1', 10), pair('k2', 20)));
      const fromMap = MultiMap.from(nativeMap);
      expect(fromMap.toArray()).toEqual(Array.of(pair('k1', 10), pair('k2', 20)));

      const mapped = MultiMap.from(Array.of('a', 'b', 'a'), (ch, idx) => pair(ch, idx + 1));
      expect(mapped.toArray()).toEqual(Array.of(pair('a', 1), pair('a', 3), pair('b', 2)));

      expect(MultiMap.of().isEmpty).toBe(true);
    });

    it('provides accurate type guards isMultiMap and isNullOrEmpty', () => {
      const empty = new MultiMap<string, number>();
      const filled = MultiMap.of(pair('a', 1));

      expect(MultiMap.isMultiMap(empty)).toBe(true);
      expect(MultiMap.isMultiMap(filled)).toBe(true);
      expect(MultiMap.isMultiMap(new Map())).toBe(false);
      expect(MultiMap.isMultiMap(new BiMap())).toBe(false);
      expect(MultiMap.isMultiMap(null)).toBe(false);

      expect(MultiMap.isNullOrEmpty(null)).toBe(true);
      expect(MultiMap.isNullOrEmpty(undefined)).toBe(true);
      expect(MultiMap.isNullOrEmpty(empty)).toBe(true);
      expect(MultiMap.isNullOrEmpty(filled)).toBe(false);
    });

    it('supports toMap(), toString(), toJSON(), valueOf(), toStringTag, and Node.js inspect', () => {
      const empty = new MultiMap<string, unknown>();
      expect(empty.toString()).toBe('MultiMap(0) {}');
      expect(empty.toMap().size).toBe(0);

      const mm = MultiMap.of<string, unknown>(
        pair('tags', 'ts'),
        pair('tags', 'v8'),
        pair('ver', 1)
      );
      expect(Object.prototype.toString.call(mm)).toBe('[object MultiMap]');
      expect(mm.toString()).toBe("MultiMap(3) { 'tags' => ['ts', 'v8'], 'ver' => [1] }");

      const inspectSymbol = Symbol.for('nodejs.util.inspect.custom');
      const inspectFn = Reflect.get(mm, inspectSymbol) as () => string;
      expect(inspectFn.call(mm)).toBe(mm.toString());

      const grouped = mm.toMap();
      expect(grouped).toBeInstanceOf(Map);
      expect(grouped.size).toBe(2);
      expect(grouped.get('tags')).toEqual(Array.of('ts', 'v8'));
      expect(grouped.get('ver')).toEqual(Array.of(1));

      // Mutating toMap() arrays must not mutate MultiMap
      grouped.get('tags')?.push('mutated');
      expect(mm.count('tags')).toBe(2);

      const expectedPairs = Array.of<[string, string | number]>(
        pair('tags', 'ts'),
        pair('tags', 'v8'),
        pair('ver', 1)
      );
      expect(mm.toJSON()).toEqual(expectedPairs);
      expect(mm.valueOf()).toEqual(expectedPairs);

      // Direct for..of protocol support
      const collected: [string, unknown][] = [];
      for (const [k, v] of mm) {
        collected.push(pair(k, v));
      }
      expect(collected).toEqual(expectedPairs);
    });
  });
});