import { describe, expect, it } from 'vitest';
import {
  IteratorKind,
  StdArray,
  defined,
  compact
} from '../../src';

describe('defined', () => {
  it('filters out null and undefined while preserving falsy values (0, false, empty string, NaN)', () => {
    const input = Array.of<number | string | boolean | null | undefined>(
      0,
      null,
      false,
      undefined,
      '',
      NaN,
      42
    );

    const pipeline = defined(input);
    expect(pipeline.iterator().kind).toBe(IteratorKind.Forward);

    const result = pipeline.collect(StdArray).toArray();
    expect(result).toHaveLength(5);
    expect(result.at(0)).toBe(0);
    expect(result.at(1)).toBe(false);
    expect(result.at(2)).toBe('');
    expect(Number.isNaN(result.at(3) as number)).toBe(true);
    expect(result.at(4)).toBe(42);
  });

  it('narrows TypeScript type to NonNullable<T> and works with StdArray', () => {
    const arr = new StdArray<string | null | undefined>();
    arr.push('alpha', null, 'beta', undefined, 'gamma');

    const upper = defined(arr)
      .map((str) => str.toUpperCase())
      .collect(StdArray)
      .toArray();

    expect(upper).toEqual(Array.of('ALPHA', 'BETA', 'GAMMA'));
  });

  it('supports short-circuiting with take() and repeatable iteration', () => {
    const input = Array.of<number | null>(null, 10, null, 20, 30);
    const pipeline = defined(input).take(2);

    expect(pipeline.collect(StdArray).toArray()).toEqual(Array.of(10, 20));
    expect(pipeline.collect(StdArray).toArray()).toEqual(Array.of(10, 20));
  });
});

describe('compact', () => {
  it('removes all JavaScript falsy values (false, 0, -0, 0n, "", null, undefined, NaN)', () => {
    const input = Array.of<unknown>(
      false,
      0,
      -0,
      0n,
      '',
      null,
      undefined,
      NaN,
      'valid',
      1,
      true
    );

    const pipeline = compact(input);
    expect(pipeline.iterator().kind).toBe(IteratorKind.Forward);

    const result = pipeline.collect(StdArray).toArray();
    expect(result).toEqual(Array.of<unknown>('valid', 1, true));
  });

  it('returns an empty sequence when all elements are falsy', () => {
    const input = Array.of<number | null | undefined | false | ''>(0, null, undefined, false, '');
    const result = compact(input).collect(StdArray).toArray();

    expect(result).toEqual(Array.of());
  });

  it('narrows type to Truthy<T> for downstream transformations', () => {
    const words = Array.of('  ts  ', '', null, '  v8  ', undefined);
    const trimmed = compact(words)
      .map((s) => s.trim())
      .collect(StdArray)
      .toArray();

    expect(trimmed).toEqual(Array.of('ts', 'v8'));
  });
});
