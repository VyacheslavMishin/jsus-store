import { describe, it, expect } from 'vitest';
import { StdArray } from '../../../src';

describe('StdArray', () => {
  describe('Init and static methods', () => {
    it('init empty array by default', () => {
      const arr = new StdArray<number>();

      expect(arr.length).toBe(0);
      expect(arr.isEmpty).toBe(true);
      expect(arr.front).toBeUndefined();
      expect(arr.back).toBeUndefined();
    });

    it('init with arbitrary Iterable (Set, generator)', () => {
      const fromSet = new StdArray(new Set([10, 20, 30]));
      expect(fromSet.length).toBe(3);
      expect(fromSet.isEmpty).toBe(false);
      expect(fromSet.toArray()).toEqual([10, 20, 30]);

      function* gen() {
        yield 'a';
        yield 'b';
      }

      const fromGen = new StdArray(gen());
      expect(fromGen.toArray()).toEqual(['a', 'b']);
    });

    it('create array using StdArray.of()', () => {
      const empty = StdArray.of<number>();
      expect(empty.isEmpty).toBe(true);

      const filled = StdArray.of(1, 2, 3);
      expect(filled.length).toBe(3);
      expect(filled.toArray()).toEqual([1, 2, 3]);
    });

    it('create array using StdArray.from() with mapping and indices', () => {
      const source = ['x', 'y', 'z'];
      const mapped = StdArray.from(source, (val, idx) => `${val}:${idx}`);

      expect(mapped.toArray()).toEqual(['x:0', 'y:1', 'z:2']);
    });

    it('valid type guards isStdArray and isNullOrEmpty', () => {
      const emptyArr = new StdArray<number>();
      const filledArr = StdArray.of(1);

      expect(StdArray.isStdArray(emptyArr)).toBe(true);
      expect(StdArray.isStdArray([1, 2])).toBe(false);
      expect(StdArray.isStdArray(null)).toBe(false);

      expect(StdArray.isNullOrEmpty(null)).toBe(true);
      expect(StdArray.isNullOrEmpty(undefined)).toBe(true);
      expect(StdArray.isNullOrEmpty(emptyArr)).toBe(true);
      expect(StdArray.isNullOrEmpty([])).toBe(true);
      expect(StdArray.isNullOrEmpty(filledArr)).toBe(false);
    });
  });

  describe('Element access and index resolution', () => {
    it('accesses elements via positive and negative indices in at()', () => {
      const arr = StdArray.of('a', 'b', 'c', 'd');

      expect(arr.at(0)).toBe('a');
      expect(arr.at(2)).toBe('c');
      expect(arr.at(-1)).toBe('d');
      expect(arr.at(-4)).toBe('a');
    });

    it('accesses elements directly via unsafeAt() across valid indices', () => {
      const expected = ['a', 'b', 'c', 'd'];
      const arr = StdArray.of('a', 'b', 'c', 'd');

      for (let i = 0; i < expected.length; i++) {
        expect(arr.unsafeAt(i)).toBe(expected[i]);
        expect(arr.unsafeAt(i)).toBe(arr.at(i));
      }
    });

    it('keeps unsafeAt() consistent after push, pop, and clear', () => {
      const arr = StdArray.of(10, 20, 30);

      arr.push(40);
      expect(arr.unsafeAt(3)).toBe(40);

      arr.pop();
      expect(arr.unsafeAt(2)).toBe(30);

      arr.clear();
      arr.push(99);
      arr.push(100);
      expect(arr.unsafeAt(0)).toBe(99);
      expect(arr.unsafeAt(1)).toBe(100);
    });

    it('exposes front and back getters accurately', () => {
      const single = StdArray.of(42);
      expect(single.front).toBe(42);
      expect(single.back).toBe(42);

      const multi = StdArray.of(10, 20, 30);
      expect(multi.front).toBe(10);
      expect(multi.back).toBe(30);
    });

    it('returns undefined for out-of-bounds indices', () => {
      const arr = StdArray.of(1, 2, 3);

      expect(arr.at(3)).toBeUndefined();
      expect(arr.at(100)).toBeUndefined();
      expect(arr.at(-4)).toBeUndefined();
      expect(arr.at(-100)).toBeUndefined();
      expect(arr.at(2 ** 32)).toBeUndefined();
      expect(arr.at(-(2 ** 32))).toBeUndefined();
    });

    it('truncates fractional indices and handles edge numeric values safely', () => {
      const arr = StdArray.of('first', 'second', 'third');

      expect(arr.at(0.9)).toBe('first');
      expect(arr.at(1.1)).toBe('second');
      expect(arr.at(-1.9)).toBe('third');
      expect(arr.at(-0.5)).toBe('first');
      expect(arr.at(-0)).toBe('first');

      expect(arr.at(Number.NaN)).toBeUndefined();
      expect(arr.at(Number.POSITIVE_INFINITY)).toBeUndefined();
      expect(arr.at(Number.NEGATIVE_INFINITY)).toBeUndefined();
    });
  });

  describe('Mutations and Fluent API', () => {
    it('supports chained push() calls and handles empty push()', () => {
      const arr = new StdArray<number>();
      const returned = arr.push(1, 2).push().push(3);

      expect(returned).toBe(arr);
      expect(arr.toArray()).toEqual([1, 2, 3]);
    });

    it('removes and returns the last element via pop()', () => {
      const arr = StdArray.of('a', 'b');

      expect(arr.pop()).toBe('b');
      expect(arr.length).toBe(1);
      expect(arr.pop()).toBe('a');
      expect(arr.isEmpty).toBe(true);
      expect(arr.pop()).toBeUndefined();
    });

    it('overwrites existing elements and appends sequentially via unsafeSet()', () => {
      const arr = StdArray.of(1, 2, 3);

      arr.unsafeSet(0, 10);
      arr.unsafeSet(2, 30);
      expect(arr.length).toBe(3);
      expect(arr.toArray()).toEqual([10, 2, 30]);

      // Appending at index === length without holes
      arr.unsafeSet(3, 40);
      expect(arr.length).toBe(4);
      expect(arr.unsafeAt(3)).toBe(40);
      expect(arr.toArray()).toEqual([10, 2, 30, 40]);
    });

    it('truncates length safely and ignores invalid or non-shrinking values', () => {
      const arr = StdArray.of('a', 'b', 'c', 'd', 'e');

      // Ignores non-shrinking and invalid values
      arr.truncate(5);
      arr.truncate(10);
      arr.truncate(-1);
      arr.truncate(-0.5);
      arr.truncate(Number.NaN);
      arr.truncate(Number.POSITIVE_INFINITY);
      arr.truncate(Number.NEGATIVE_INFINITY);
      expect(arr.toArray()).toEqual(['a', 'b', 'c', 'd', 'e']);

      // Truncates integer and fractional shrinking bounds
      arr.truncate(3);
      expect(arr.length).toBe(3);
      expect(arr.back).toBe('c');
      expect(arr.toArray()).toEqual(['a', 'b', 'c']);

      arr.truncate(1.9);
      expect(arr.length).toBe(1);
      expect(arr.toArray()).toEqual(['a']);

      arr.truncate(-0);
      expect(arr.length).toBe(0);
      expect(arr.isEmpty).toBe(true);
    });

    it('inserts elements at positive, negative, and clamped out-of-bounds indices', () => {
      const arr = StdArray.of('b', 'd');

      const returned = arr
        .insert(0, 'a')      // ['a', 'b', 'd']
        .insert(2, 'c')      // ['a', 'b', 'c', 'd']
        .insert(-1, 'x')     // ['a', 'b', 'c', 'x', 'd']
        .insert(-100, 'start') // ['start', 'a', 'b', 'c', 'x', 'd']
        .insert(100, 'end');   // ['start', 'a', 'b', 'c', 'x', 'd', 'end']

      expect(returned).toBe(arr);
      expect(arr.toArray()).toEqual(['start', 'a', 'b', 'c', 'x', 'd', 'end']);
    });

    it('ignores NaN index in insert() without mutating the array', () => {
      const arr = StdArray.of(1, 2);
      const returned = arr.insert(Number.NaN, 99);

      expect(returned).toBe(arr);
      expect(arr.toArray()).toEqual([1, 2]);
    });

    it('erases elements by index and returns removed values', () => {
      const arr = StdArray.of(10, 20, 30, 40);

      expect(arr.erase(-1)).toBe(40); // fast-path pop: [10, 20, 30]
      expect(arr.erase(1)).toBe(20);  // splice middle: [10, 30]
      expect(arr.erase(0)).toBe(10);  // splice head: [30]
      expect(arr.erase(5)).toBeUndefined();
      expect(arr.erase(Number.NaN)).toBeUndefined();
      expect(arr.toArray()).toEqual([30]);
    });

    it('resets state completely on clear()', () => {
      const arr = StdArray.of(1, 2, 3);
      arr.clear();

      expect(arr.length).toBe(0);
      expect(arr.isEmpty).toBe(true);
      expect(arr.front).toBeUndefined();
      expect(arr.back).toBeUndefined();
    });
  });

  describe('Transactional extend and representation', () => {
    it('appends items from an iterable via extend() and returns this', () => {
      const arr = StdArray.of(1, 2);
      const returned = arr.extend(new Set([3, 4]));

      expect(returned).toBe(arr);
      expect(arr.toArray()).toEqual([1, 2, 3, 4]);
    });

    it('rolls back buffer length atomically if source iterable throws mid-iteration', () => {
      const arr = StdArray.of('initial-1', 'initial-2');

      function* faultyGenerator(): Generator<string> {
        yield 'dirty-1';
        yield 'dirty-2';
        throw new Error('Stream interrupted');
      }

      expect(() => arr.extend(faultyGenerator())).toThrow('Stream interrupted');
      expect(arr.length).toBe(2);
      expect(arr.toArray()).toEqual(['initial-1', 'initial-2']);
    });

    it('returns an isolated shallow copy in toArray(), toJSON(), and valueOf()', () => {
      const arr = StdArray.of(10, 20);
      const copy = arr.toArray();
      copy.push(30);

      expect(arr.length).toBe(2);
      expect(arr.toJSON()).toEqual([10, 20]);
      expect(arr.valueOf()).toEqual([10, 20]);
      expect(JSON.stringify(arr)).toBe('[10,20]');
    });

    it('creates an independent clone preserving element order', () => {
      const emptyCopy = new StdArray<number>().clone();
      expect(emptyCopy.isEmpty).toBe(true);

      const arr = new StdArray<number>([10, 20, 30]);
      const copy = arr.clone();

      expect(copy).not.toBe(arr);
      expect(copy.toArray()).toEqual([10, 20, 30]);

      copy.push(40);
      copy.unsafeSet(0, 999);
      copy.pop();
      expect(arr.toArray()).toEqual([10, 20, 30]);
    });

    it('formats empty, numeric, and string elements properly in toString() and join()', () => {
      const empty = new StdArray<number>();
      expect(empty.toString()).toBe('StdArray(0) []');
      expect(Object.prototype.toString.call(empty)).toBe('[object StdArray]');

      const mixed = StdArray.of<string | number>(1, 'two', 3);
      expect(mixed.toString()).toBe("StdArray(3) [1, 'two', 3]");
      expect(mixed.join(' | ')).toBe('1 | two | 3');
    });
  });
});