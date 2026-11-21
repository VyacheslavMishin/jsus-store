import type { IForwardIterator } from '../core';
import type { ILazyPipeline } from '../pipeline';
import type { CombinatorSource, Truthy } from './types';
import { toLazyPipeline } from './source-adapter';

function isDefined<T>(value: T): value is NonNullable<T> {
  return value !== null && value !== undefined;
}

function isTruthy<T>(value: T): value is Truthy<T> {
  return !!value;
}

/**
 * Lazily filters out `null` and `undefined` values, narrowing the stream type to `NonNullable<T>`.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function defined<T>(
  source: CombinatorSource<T>
): ILazyPipeline<NonNullable<T>, IForwardIterator<NonNullable<T>>> {
  return toLazyPipeline<T, CombinatorSource<T>>(source).filter(isDefined);
}

/**
 * Lazily filters out all falsy values (`false`, `0`, `0n`, `""`, `null`, `undefined`, `NaN`),
 * narrowing the stream type to `Truthy<T>`.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function compact<T>(
  source: CombinatorSource<T>
): ILazyPipeline<Truthy<T>, IForwardIterator<Truthy<T>>> {
  return toLazyPipeline<T, CombinatorSource<T>>(source).filter(isTruthy);
}
