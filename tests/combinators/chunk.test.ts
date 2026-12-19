import { describe, expect, it } from 'vitest';
import { StdError } from '../../src/errors';
import {
  IteratorKind,
  StdArray,
  StdArrayRandomAccessIterator,
  ChunkIterator,
  chunk
} from '../../src';

describe('ChunkIterator', () => {
  it('reuses both IteratorStep and the backing StdArray across batches (zero-allocation)', () => {
    const src = new StdArrayRandomAccessIterator(Array.of(1, 2, 3, 4, 5));
    const it = new ChunkIterator<number>(src, 2);

    expect(it.kind).toBe(IteratorKind.Forward);
    expect(it.index).toBe(0);

    const step1 = it.next();
    expect(step1.done).toBe(false);
    const sharedBatchRef = step1.value!;
    expect(sharedBatchRef.toArray()).toEqual(Array.of(1, 2));
    expect(it.index).toBe(1);

    const step2 = it.next();
    expect(step2).toBe(step1);
    expect(step2.value).toBe(sharedBatchRef);
    expect(sharedBatchRef.toArray()).toEqual(Array.of(3, 4));
    expect(it.index).toBe(2);

    // Partial final batch
    const step3 = it.next();
    expect(step3).toBe(step1);
    expect(step3.value).toBe(sharedBatchRef);
    expect(sharedBatchRef.toArray()).toEqual(Array.of(5));
    expect(it.index).toBe(3);

    const doneStep = it.next();
    expect(doneStep).toBe(step1);
    expect(doneStep).toEqual({ value: undefined, done: true });
    expect(it.next().done).toBe(true);

    // Reset allows a clean second pass
    it.reset();
    expect(it.index).toBe(0);
    expect(it.next().value?.toArray()).toEqual(Array.of(1, 2));
  });
});

describe('chunk', () => {
  it('partitions elements into fixed-size batches with a partial trailing batch', () => {
    const items = Array.of('a', 'b', 'c', 'd', 'e', 'f', 'g');

    const batches = chunk(items, 3)
      .map((batch) => batch.toArray())
      .collect(StdArray)
      .toArray();

    expect(batches).toEqual(
      Array.of(
        Array.of('a', 'b', 'c'),
        Array.of('d', 'e', 'f'),
        Array.of('g')
      )
    );
  });

  it('handles exact multiples of chunk size and streaming aggregation without snapshots', () => {
    const nums = Array.of(1, 2, 3, 4, 5, 6);

    const batchSums = chunk(nums, 2)
      .map((batch) => batch.at(0)! + batch.at(1)!)
      .collect(StdArray)
      .toArray();

    expect(batchSums).toEqual(Array.of(3, 7, 11));
  });

  it('handles empty sources and chunk size of 1', () => {
    expect(chunk(Array.of<number>(), 3).collect(StdArray).toArray()).toEqual(Array.of());

    const singletons = chunk(Array.of(10, 20), 1)
      .map((batch) => batch.toArray())
      .collect(StdArray)
      .toArray();

    expect(singletons).toEqual(Array.of(Array.of(10), Array.of(20)));
  });

  it('throws RangeError for invalid chunk sizes', () => {
    const data = Array.of(1, 2, 3);

    // @ts-expect-error compile-time guard rejects 0
    expect(() => chunk(data, 0)).toThrow(StdError);
    // @ts-expect-error compile-time guard rejects negative numbers
    expect(() => chunk(data, -1)).toThrow(StdError);
    // @ts-expect-error compile-time guard rejects non-integers
    expect(() => chunk(data, 1.5)).toThrow(StdError);

    expect(() => chunk(data, Number.NaN)).toThrow(StdError);
  });
});
