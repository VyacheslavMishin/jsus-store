import { describe, expect, it } from 'vitest';
import { StdError } from '../../src/errors';
import {
  IteratorKind,
  StdArray,
  StdArrayRandomAccessIterator,
  SlidingWindowIterator,
  slidingWindow
} from '../../src';

describe('SlidingWindowIterator', () => {
  it('reuses both IteratorStep and the backing StdRingDeque across steps (zero-allocation)', () => {
    const src = new StdArrayRandomAccessIterator(Array.of(10, 20, 30, 40));
    const it = new SlidingWindowIterator<number>(src, 3);

    expect(it.kind).toBe(IteratorKind.Forward);
    expect(it.index).toBe(0);

    const step1 = it.next();
    expect(step1.done).toBe(false);
    const sharedBufferRef = step1.value!;
    expect(sharedBufferRef.toArray()).toEqual(Array.of(10, 20, 30));
    expect(it.index).toBe(1);

    const step2 = it.next();
    expect(step2).toBe(step1);
    expect(step2.value).toBe(sharedBufferRef);
    expect(sharedBufferRef.toArray()).toEqual(Array.of(20, 30, 40));
    expect(it.index).toBe(2);

    const doneStep = it.next();
    expect(doneStep).toBe(step1);
    expect(doneStep).toEqual({ value: undefined, done: true });
    expect(it.next().done).toBe(true);

    // Reset clears buffer and allows a clean second pass
    it.reset();
    expect(it.index).toBe(0);
    expect(it.next().value?.toArray()).toEqual(Array.of(10, 20, 30));
  });
});

describe('slidingWindow', () => {
  it('computes streaming moving averages without intermediate array snapshots', () => {
    const readings = Array.of(10, 20, 30, 40, 50);

    const averages = slidingWindow(readings, 3)
      .map((buf) => (buf.at(0)! + buf.at(1)! + buf.at(2)!) / 3)
      .collect(StdArray)
      .toArray();

    expect(averages).toEqual(Array.of(20, 30, 40));
  });

  it('materializes isolated snapshots when mapped with toArray()', () => {
    const input = Array.of('a', 'b', 'c', 'd');

    const windows = slidingWindow(input, 2)
      .map((buf) => buf.toArray())
      .collect(StdArray)
      .toArray();

    expect(windows).toEqual(
      Array.of(
        Array.of('a', 'b'),
        Array.of('b', 'c'),
        Array.of('c', 'd')
      )
    );
  });

  it('yields nothing when source has fewer elements than window size', () => {
    const shortInput = Array.of(1, 2);
    const result = slidingWindow(shortInput, 3).collect(StdArray).toArray();

    expect(result).toEqual(Array.of());
  });

  it('handles window size of 1 and supports short-circuiting via find()', () => {
    const tokens = Array.of('v8', 'inline', 'cache', 'hit');

    const singletons = slidingWindow(tokens, 1)
      .map((buf) => buf.at(0)!)
      .collect(StdArray)
      .toArray();
    expect(singletons).toEqual(Array.of('v8', 'inline', 'cache', 'hit'));

    const match = slidingWindow(tokens, 2)
      .find((buf) => buf.at(0) === 'inline' && buf.at(1) === 'cache');
    expect(match?.toArray()).toEqual(Array.of('inline', 'cache'));
  });

  it('throws RangeError for invalid window sizes', () => {
    const data = Array.of(1, 2, 3);

    // @ts-expect-error compile-time guard rejects 0
    expect(() => slidingWindow(data, 0)).toThrow(StdError);
    // @ts-expect-error compile-time guard rejects negative numbers
    expect(() => slidingWindow(data, -2)).toThrow(StdError);
    // @ts-expect-error compile-time guard rejects non-integers
    expect(() => slidingWindow(data, 2.5)).toThrow(StdError);

    expect(() => slidingWindow(data, Number.NaN)).toThrow(StdError);
  });
});
