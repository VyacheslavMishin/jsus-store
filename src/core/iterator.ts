/**
 * Capability level of an iterator.
 * Used at runtime by pipelines to select the fastest monomorphic execution strategy.
 */
export const enum IteratorKind {
  Forward = 1,
  Bidirectional = 2,
  RandomAccess = 3
}

/**
 * Result of a single iterator step.
 * @remarks
 * Built-in iterators reuse a single mutable step object across calls for zero-allocation traversal.
 * Do not retain references to `IteratorStep` objects across multiple `next()` or `prev()` calls.
 */
export type IteratorStep<T> =
  | { value: T; done: false }
  | { value: undefined; done: true };

/**
 * Base single-pass forward iterator contract.
 * Supports sequential forward traversal and full state reset.
 */
export interface IForwardIterator<T> extends Iterable<T> {
  readonly kind: IteratorKind;
  readonly index: number;
  /**
   * Advances the iterator and returns the next element.
   * @warning Returns a shared mutable object reference; consume immediately before the next step.
   */
  next(): IteratorStep<T>;
  /**
   * Rewinds the iterator back to its initial starting boundary.
   */
  reset(): void;
}

/**
 * Bidirectional iterator contract.
 * Extends forward traversal with lazy backward stepping.
 */
export interface IBidirectionalIterator<T> extends IForwardIterator<T> {
  /**
   * Moves the iterator backward and returns the previous element.
   * @warning Returns a shared mutable object reference; consume immediately before the next step.
   */
  prev(): IteratorStep<T>;
}

/**
 * Random-access iterator contract.
 * Guarantees constant-time O(1) index jumping alongside bidirectional traversal.
 */
export interface IRandomAccessIterator<T> extends IBidirectionalIterator<T> {
  readonly direction: 1 | -1;
  /**
   * Jumps directly to the specified logical index in O(1) time.
   * Supports negative indices resolved from the end of the sequence.
   * Out-of-bounds or `NaN` indices mark the iterator as exhausted (`done: true`).
   * @returns `this` for fluent chaining.
   */
  seek(index: number): this;
}

/**
 * Data source accepted by lazy pipelines: either a raw iterator instance or a resettable factory.
 */
export type IteratorSource = IForwardIterator<unknown> | (() => IForwardIterator<unknown>);
