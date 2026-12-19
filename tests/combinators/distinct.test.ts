import { describe, expect, it } from 'vitest';
import { StdError } from '../../src/errors';
import {
  IteratorKind,
  StdArray,
  StdArrayRandomAccessIterator,
  DistinctIterator,
  distinct,
  distinctBy
} from '../../src';

describe('DistinctIterator', () => {
  it('reuses a single IteratorStep object and supports full state reset()', () => {
    const src = new StdArrayRandomAccessIterator(Array.of(1, 2, 1, 3, 2));
    const it = new DistinctIterator<number>(src);

    expect(it.kind).toBe(IteratorKind.Forward);
    expect(it.index).toBe(0);

    const step1 = it.next();
    expect(step1).toEqual({ value: 1, done: false });
    expect(it.index).toBe(1);

    const step2 = it.next();
    expect(step2).toBe(step1);
    expect(step2).toEqual({ value: 2, done: false });
    expect(it.index).toBe(2);

    const step3 = it.next();
    expect(step3).toBe(step1);
    expect(step3).toEqual({ value: 3, done: false });
    expect(it.index).toBe(3);

    const doneStep = it.next();
    expect(doneStep).toBe(step1);
    expect(doneStep).toEqual({ value: undefined, done: true });
    expect(it.next().done).toBe(true);

    // Reset clears internal StdSet and rewinds source
    it.reset();
    expect(it.index).toBe(0);
    expect(Array.from(it)).toEqual(Array.of(1, 2, 3));
  });
});

describe('distinct', () => {
  it('yields unique elements preserving first-seen order', () => {
    const input = Array.of('a', 'b', 'a', 'c', 'b', 'd', 'a');
    const pipeline = distinct(input);

    expect(pipeline.iterator().kind).toBe(IteratorKind.Forward);
    expect(pipeline.collect(StdArray).toArray()).toEqual(Array.of('a', 'b', 'c', 'd'));
  });

  it('short-circuits lazily when combined with take()', () => {
    let reads = 0;
    function* infiniteStream(): Generator<number> {
      const values = Array.of(1, 1, 2, 2, 3, 4, 5);
      for (const v of values) {
        reads++;
        yield v;
      }
    }

    const firstThreeUnique = distinct(infiniteStream())
      .take(3)
      .collect(StdArray)
      .toArray();

    expect(firstThreeUnique).toEqual(Array.of(1, 2, 3));
    // Stops exactly after reading the 5th source item (value 3), never touching 4 and 5
    expect(reads).toBe(5);
  });

  it('evicts oldest seen keys in FIFO order when maxSize is reached', () => {
    // Window of 2 unique keys:
    // 1 -> seen: {1} -> emit 1
    // 2 -> seen: {1, 2} -> emit 2
    // 1 -> already in {1, 2} -> skip
    // 3 -> evicts 1, seen: {2, 3} -> emit 3
    // 1 -> no longer in {2, 3}, evicts 2, seen: {3, 1} -> emit 1
    const stream = Array.of(1, 2, 1, 3, 1);
    const result = distinct(stream, 2).collect(StdArray).toArray();

    expect(result).toEqual(Array.of(1, 2, 3, 1));
  });

  it('throws RangeError for invalid maxSize values', () => {
    const data = Array.of(1, 2, 3);

    // @ts-expect-error compile-time guard rejects 0
    expect(() => distinct(data, 0)).toThrow(StdError);
    // @ts-expect-error compile-time guard rejects negative numbers
    expect(() => distinct(data, -3)).toThrow(StdError);

    expect(() => distinct(data, Number.NaN)).toThrow(StdError);
  });
});

describe('distinctBy', () => {
  it('deduplicates complex objects by a scalar projection key', () => {
    interface Vec3 {
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }

    const vectors = Array.of<Vec3>(
      { x: 1, y: 2, z: -3 },  // sum = 0 (kept)
      { x: 5, y: -2, z: -3 }, // sum = 0 (duplicate key)
      { x: 1, y: 1, z: 1 },   // sum = 3 (kept)
      { x: 0, y: 0, z: 3 },   // sum = 3 (duplicate key)
      { x: -1, y: 0, z: 0 }   // sum = -1 (kept)
    );

    const unique = distinctBy(vectors, (v) => v.x + v.y + v.z)
      .collect(StdArray)
      .toArray();

    expect(unique).toEqual(
      Array.of<Vec3>(
        { x: 1, y: 2, z: -3 },
        { x: 1, y: 1, z: 1 },
        { x: -1, y: 0, z: 0 }
      )
    );
  });

  it('supports bounded maxSize eviction with keyFn', () => {
    const users = Array.of(
      { id: 1, name: 'Alice' },
      { id: 2, name: 'Bob' },
      { id: 3, name: 'Charlie' },
      { id: 1, name: 'Alice v2' }
    );

    const result = distinctBy(users, (u) => u.id, 2)
      .map((u) => u.name)
      .collect(StdArray)
      .toArray();

    expect(result).toEqual(Array.of('Alice', 'Bob', 'Charlie', 'Alice v2'));
  });
});
