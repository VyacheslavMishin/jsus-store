import type {
  IForwardIterator,
  IBidirectionalIterator,
  IRandomAccessIterator
} from '../core';
import type { ILazyPipeline } from '../pipeline';

/**
 * Container contract exposing an O(1) random-access iterator factory.
 */
export interface IRandomAccessSource<T> {
  randomAccess(): IRandomAccessIterator<T>;
}

/**
 * Container contract exposing a bidirectional iterator factory.
 */
export interface IBidirectionalSource<T> {
  bidirIter(): IBidirectionalIterator<T>;
}

/**
 * Universal input accepted by stream combinators without eager materialization.
 */
export type CombinatorSource<T> =
  | ILazyPipeline<T, IForwardIterator<T>>
  | IForwardIterator<T>
  | IRandomAccessSource<T>
  | IBidirectionalSource<T>
  | readonly T[]
  | Iterable<T>;

/**
 * Resolves the highest iterator capability tier preserved for a given input source.
 */
export type ResolveIteratorType<T, S> =
  S extends ILazyPipeline<T, infer It> ? It :
    S extends IRandomAccessIterator<T> ? IRandomAccessIterator<T> :
      S extends IBidirectionalIterator<T> ? IBidirectionalIterator<T> :
        S extends IForwardIterator<T> ? IForwardIterator<T> :
          S extends IRandomAccessSource<T> ? IRandomAccessIterator<T> :
            S extends IBidirectionalSource<T> ? IBidirectionalIterator<T> :
              S extends readonly T[] ? IRandomAccessIterator<T> :
                IForwardIterator<T>;

/**
 * Excludes all JavaScript falsy values (`false`, `0`, `0n`, `""`, `null`, `undefined`, `NaN`).
 */
export type Truthy<T> = Exclude<T, false | 0 | 0n | '' | null | undefined>;

/**
 * Compile-time guard rejecting literal `0`, negative numbers, and non-integer numeric literals.
 */
export type PositiveSize<N extends number> =
  number extends N
    ? number
    : `${N}` extends `-${string}` | '0' | `${string}.${string}`
      ? never
      : N;
