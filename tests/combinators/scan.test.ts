import { describe, expect, it } from 'vitest';
import {
  IteratorKind,
  StdArray,
  StdArrayRandomAccessIterator,
  ScanIterator,
  scan
} from '../../src';

describe('ScanIterator', () => {
  it('reuses a single IteratorStep object and restores initial seed on reset()', () => {
    const src = new StdArrayRandomAccessIterator(Array.of(2, 3, 4));
    const it = new ScanIterator<number, number>(src, (acc, val) => acc * val, 10, true);

    expect(it.kind).toBe(IteratorKind.Forward);
    expect(it.index).toBe(0);

    const step1 = it.next();
    expect(step1).toEqual({ value: 20, done: false });
    expect(it.index).toBe(1);

    const step2 = it.next();
    expect(step2).toBe(step1);
    expect(step2).toEqual({ value: 60, done: false });
    expect(it.index).toBe(2);

    const step3 = it.next();
    expect(step3).toBe(step1);
    expect(step3).toEqual({ value: 240, done: false });
    expect(it.index).toBe(3);

    const doneStep = it.next();
    expect(doneStep).toBe(step1);
    expect(doneStep).toEqual({ value: undefined, done: true });
    expect(it.next().done).toBe(true);

    // Reset restores seed = 10 and rewinds source
    it.reset();
    expect(it.index).toBe(0);
    expect(Array.from(it)).toEqual(Array.of(20, 60, 240));
  });
});

describe('scan', () => {
  it('computes running totals without seed (first element acts as initial accumulator)', () => {
    const nums = Array.of(1, 2, 3, 4, 5);
    const pipeline = scan(nums, (acc, val) => acc + val);

    expect(pipeline.iterator().kind).toBe(IteratorKind.Forward);
    expect(pipeline.collect(StdArray).toArray()).toEqual(Array.of(1, 3, 6, 10, 15));
  });

  it('accumulates with an explicit seed and supports type transformation', () => {
    const letters = Array.of('a', 'b', 'c');

    const trace = scan(
      letters,
      (acc, char, idx) => `${acc}->${idx}:${char}`,
      'start'
    )
      .collect(StdArray)
      .toArray();

    expect(trace).toEqual(
      Array.of(
        'start->0:a',
        'start->0:a->1:b',
        'start->0:a->1:b->2:c'
      )
    );
  });

  it('yields nothing on empty sources (both with and without seed) and supports take()', () => {
    expect(scan(Array.of<number>(), (a, b) => a + b).collect(StdArray).toArray()).toEqual(Array.of());
    expect(scan(Array.of<number>(), (a, b) => a + b, 100).collect(StdArray).toArray()).toEqual(Array.of());

    const partial = scan(Array.of(10, 20, 30, 40), (acc, v) => acc + v)
      .take(2)
      .collect(StdArray)
      .toArray();

    expect(partial).toEqual(Array.of(10, 30));
  });
});
