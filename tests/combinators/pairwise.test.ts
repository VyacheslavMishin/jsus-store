import { describe, expect, it } from 'vitest';
import {
  IteratorKind,
  StdArray,
  StdArrayRandomAccessIterator,
  PairwiseIterator,
  pairwise
} from '../../src';

describe('PairwiseIterator', () => {
  it('reuses both IteratorStep and the backing [T, T] tuple across steps (zero-allocation)', () => {
    const src = new StdArrayRandomAccessIterator(Array.of('a', 'b', 'c'));
    const it = new PairwiseIterator<string>(src);

    expect(it.kind).toBe(IteratorKind.Forward);
    expect(it.index).toBe(0);

    const step1 = it.next();
    expect(step1.done).toBe(false);
    const sharedPairRef = step1.value!;
    expect(sharedPairRef).toEqual(Array.of('a', 'b'));
    expect(it.index).toBe(1);

    const step2 = it.next();
    expect(step2).toBe(step1);
    expect(step2.value).toBe(sharedPairRef);
    expect(sharedPairRef).toEqual(Array.of('b', 'c'));
    expect(it.index).toBe(2);

    const doneStep = it.next();
    expect(doneStep).toBe(step1);
    expect(doneStep).toEqual({ value: undefined, done: true });
    expect(it.next().done).toBe(true);

    // Reset allows clean repeated traversal
    it.reset();
    expect(it.index).toBe(0);
    expect(it.next().value).toEqual(Array.of('a', 'b'));
  });
});

describe('pairwise', () => {
  it('computes deltas between adjacent elements without intermediate array allocations', () => {
    const checkpoints = Array.of(10, 14, 21, 20, 35);

    const deltas = pairwise(checkpoints)
      .map((pair) => pair.at(1)! - pair.at(0)!)
      .collect(StdArray)
      .toArray();

    expect(deltas).toEqual(Array.of(4, 7, -1, 15));
  });

  it('materializes isolated pair snapshots when copied', () => {
    const input = Array.of(1, 2, 3, 4);

    const pairs = pairwise(input)
      .map(([prev, curr]) => Array.of(prev, curr))
      .collect(StdArray)
      .toArray();

    expect(pairs).toEqual(
      Array.of(
        Array.of(1, 2),
        Array.of(2, 3),
        Array.of(3, 4)
      )
    );
  });

  it('yields nothing for empty or single-element sources', () => {
    expect(pairwise(Array.of<number>()).collect(StdArray).toArray()).toEqual(Array.of());
    expect(pairwise(Array.of(42)).collect(StdArray).toArray()).toEqual(Array.of());
  });
});
