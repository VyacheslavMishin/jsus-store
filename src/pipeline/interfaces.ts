import type {
  IForwardIterator,
  IExtendable
} from '../core';
import type { PreserveIteratorRights } from './types';

/**
 * Internal pipeline iterator extension exposing the original source index
 * of the last successfully emitted element.
 */
export interface IPipelineIteratorWithLastIndex<T> extends IForwardIterator<T> {
  readonly lastIndex: number;
}

/**
 * Immutable, reusable blueprint for zero-allocation lazy evaluation pipelines.
 * Composes operations vertically in a single pass without intermediate array allocations.
 *
 * @template T Type of elements currently flowing through the pipeline.
 * @template ItType Capability tier of the iterator produced by this pipeline.
 */
export interface ILazyPipeline<T, ItType extends IForwardIterator<T> = IForwardIterator<T>> extends Iterable<T> {
  /**
   * Instantiates a fresh, resettable stateful iterator over the accumulated pipeline operators.
   */
  iterator(): ItType;

  /**
   * Lazily transforms each element. Preserves the current iterator capability tier (`ItType`).
   */
  map<U>(callback: (value: T, index: number) => U): ILazyPipeline<U, PreserveIteratorRights<T, U, ItType>>;

  /**
   * Lazily filters elements by a predicate or type guard.
   * @remarks Downgrades iterator capabilities to `IForwardIterator` since filtered offsets cannot be jumped in O(1).
   */
  filter<S extends T>(predicate: (value: T, index: number) => value is S): ILazyPipeline<S, IForwardIterator<S>>;
  filter(predicate: (value: T, index: number) => boolean): ILazyPipeline<T, IForwardIterator<T>>;

  /**
   * Lazily limits the stream to at most `n` elements. Preserves `ItType`.
   */
  take(n: number): ILazyPipeline<T, ItType>;

  /**
   * Lazily skips the first `n` elements. Preserves `ItType`.
   */
  skip(n: number): ILazyPipeline<T, ItType>;

  /**
   * Terminal operation: materializes the pipeline into a new instance of `containerCtor` via `extend()`.
   */
  collect<C extends IExtendable<T>>(containerCtor: new () => C): C;

  /**
   * Terminal operation: executes `callback` for each emitted element in a single pass.
   */
  forEach(callback: (value: T, index: number) => void): void;

  /**
   * Terminal operation: folds emitted elements into a single accumulated value.
   * @throws {TypeError} If called on an empty pipeline without an `initialValue`.
   */
  reduce(reducer: (acc: T, value: T, index: number) => T): T;
  reduce(reducer: (acc: T, value: T, index: number) => T, initialValue: T): T;
  reduce<Acc>(reducer: (acc: Acc, value: T, index: number) => Acc, initialValue: Acc): Acc;

  /**
   * Terminal operation: returns the first element matching `predicate`, short-circuiting immediately.
   */
  find<S extends T>(predicate: (value: T, index: number) => value is S): S | undefined;
  find(predicate: (value: T, index: number) => boolean): T | undefined;

  /**
   * Terminal operation: returns `true` if at least one element matches `predicate`, short-circuiting on match.
   */
  some(predicate: (value: T, index: number) => boolean): boolean;

  /**
   * Terminal operation: returns `true` if all elements match `predicate`, short-circuiting on first mismatch.
   */
  every(predicate: (value: T, index: number) => boolean): boolean;

  /**
   * Terminal operation: counts total emitted elements, or elements matching an optional `predicate`.
   */
  count(predicate?: (value: T, index: number) => boolean): number;
}
