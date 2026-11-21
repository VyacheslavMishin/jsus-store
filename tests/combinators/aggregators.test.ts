import { describe, expect, it } from 'vitest';
import {
  StdArray,
  groupBy,
  indexBy,
  countBy,
  partition
} from '../../src';

interface Task {
  readonly id: number;
  readonly status: 'todo' | 'doing' | 'done';
  readonly title: string;
}

describe('groupBy', () => {
  it('groups elements into StdArray buckets inside a StdMap preserving insertion order', () => {
    const tasks = Array.of<Task>(
      { id: 1, status: 'todo', title: 'Spec' },
      { id: 2, status: 'done', title: 'Core' },
      { id: 3, status: 'todo', title: 'Tests' },
      { id: 4, status: 'doing', title: 'Docs' },
      { id: 5, status: 'todo', title: 'Bench' }
    );

    const grouped = groupBy(tasks, (t) => t.status);

    expect(grouped.size).toBe(3);
    expect(Array.from(grouped.keys())).toEqual(Array.of('todo', 'done', 'doing'));
    expect(grouped.get('todo')?.map((t) => t.id).collect(StdArray).toArray()).toEqual(
      Array.of(1, 3, 5)
    );
    expect(grouped.get('done')?.map((t) => t.id).collect(StdArray).toArray()).toEqual(
      Array.of(2)
    );
    expect(grouped.get('doing')?.map((t) => t.id).collect(StdArray).toArray()).toEqual(
      Array.of(4)
    );
  });

  it('returns an empty StdMap on empty sources', () => {
    const empty = groupBy(Array.of<number>(), (x) => x);
    expect(empty.isEmpty).toBe(true);
  });
});

describe('indexBy', () => {
  it('indexes elements by key into a StdMap and overwrites duplicates with the latest item', () => {
    const records = new StdArray<{ readonly code: string; readonly version: number }>();
    records.push(
      { code: 'A', version: 1 },
      { code: 'B', version: 1 },
      { code: 'A', version: 2 }
    );

    const byCode = indexBy(records, (r) => r.code);

    expect(byCode.size).toBe(2);
    expect(Array.from(byCode.keys())).toEqual(Array.of('A', 'B'));
    expect(byCode.get('A')).toEqual({ code: 'A', version: 2 });
    expect(byCode.get('B')).toEqual({ code: 'B', version: 1 });
  });
});

describe('countBy', () => {
  it('counts occurrences per key in a single pass (including native strings)', () => {
    const frequencies = countBy('abracadabra', (ch) => ch);

    expect(frequencies.size).toBe(5);
    expect(frequencies.get('a')).toBe(5);
    expect(frequencies.get('b')).toBe(2);
    expect(frequencies.get('r')).toBe(2);
    expect(frequencies.get('c')).toBe(1);
    expect(frequencies.get('d')).toBe(1);
  });
});

describe('partition', () => {
  it('splits a stream into [matched, unmatched] StdArrays in a single pass', () => {
    const nums = Array.of(1, 2, 3, 4, 5, 6);
    const [evens, odds] = partition(nums, (n) => n % 2 === 0);

    expect(evens.toArray()).toEqual(Array.of(2, 4, 6));
    expect(odds.toArray()).toEqual(Array.of(1, 3, 5));
  });

  it('narrows types for both partitions when given a TypeScript type predicate', () => {
    const mixed = Array.of<number | string>(10, 'hello', 20, 'world', 30);

    const [numbers, strings] = partition(
      mixed,
      (item): item is number => typeof item === 'number'
    );

    const sum = numbers.map((n) => n + 1).collect(StdArray).toArray();
    const upper = strings.map((s) => s.toUpperCase()).collect(StdArray).toArray();

    expect(sum).toEqual(Array.of(11, 21, 31));
    expect(upper).toEqual(Array.of('HELLO', 'WORLD'));
  });
});
