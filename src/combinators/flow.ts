import { IteratorKind } from '../core';
import type { IForwardIterator, IteratorStep } from '../core';
import { StdLazyPipeline } from '../pipeline';
import type { ILazyPipeline } from '../pipeline';
import type { CombinatorSource, ResolveIteratorType } from './types';
import type { SourceElement } from './zip';
import { toLazyPipeline } from './source-adapter';

/**
 * Zero-allocation forward iterator yielding elements while `predicate` returns `true`,
 * immediately terminating on the first element where `predicate` returns `false`.
 */
export class TakeWhileIterator<T> implements IForwardIterator<T> {
  readonly kind = IteratorKind.Forward;
  private readonly _source: IForwardIterator<T>;
  private readonly _predicate: (value: T, index: number) => boolean;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(
    source: IForwardIterator<T>,
    predicate: (value: T, index: number) => boolean
  ) {
    this._source = source;
    this._predicate = predicate;
    this._index = 0;
    this._isDone = false;

    this._stepResult = {
      value: undefined,
      done: false
    };

    this._source.reset();
  }

  get index(): number {
    return this._index;
  }

  reset(): void {
    this._source.reset();
    this._index = 0;
    this._isDone = false;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    if (this._isDone) {
      return this._returnDone();
    }

    const step = this._source.next();
    if (step.done) {
      this._isDone = true;
      return this._returnDone();
    }

    const value = step.value;
    if (!this._predicate(value, this._index)) {
      this._isDone = true;
      return this._returnDone();
    }

    this._index++;
    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }

  private _returnDone(): IteratorStep<T> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }
}

/**
 * Zero-allocation forward iterator skipping initial elements while `predicate` returns `true`,
 * then yielding all remaining elements unconditionally.
 */
export class DropWhileIterator<T> implements IForwardIterator<T> {
  readonly kind = IteratorKind.Forward;
  private readonly _source: IForwardIterator<T>;
  private readonly _predicate: (value: T, index: number) => boolean;
  private _isDropping: boolean;
  private _sourceIndex: number;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(
    source: IForwardIterator<T>,
    predicate: (value: T, index: number) => boolean
  ) {
    this._source = source;
    this._predicate = predicate;
    this._isDropping = true;
    this._sourceIndex = 0;
    this._index = 0;
    this._isDone = false;

    this._stepResult = {
      value: undefined,
      done: false
    };

    this._source.reset();
  }

  get index(): number {
    return this._index;
  }

  reset(): void {
    this._source.reset();
    this._isDropping = true;
    this._sourceIndex = 0;
    this._index = 0;
    this._isDone = false;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    if (this._isDone) {
      return this._returnDone();
    }

    while (true) {
      const step = this._source.next();
      if (step.done) {
        this._isDone = true;
        return this._returnDone();
      }

      const value = step.value;
      if (this._isDropping) {
        const idx = this._sourceIndex;
        this._sourceIndex++;
        if (this._predicate(value, idx)) {
          continue;
        }
        this._isDropping = false;
      }

      this._index++;
      this._stepResult.value = value;
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<T>;
    }
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }

  private _returnDone(): IteratorStep<T> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }
}

/**
 * Zero-allocation forward iterator sequentially concatenating multiple iterators
 * into a single continuous stream without copying elements.
 */
export class ChainIterator<T> implements IForwardIterator<T> {
  readonly kind = IteratorKind.Forward;
  private readonly _iterators: readonly IForwardIterator<T>[];
  private readonly _count: number;
  private _cursor: number;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(iterators: readonly IForwardIterator<T>[]) {
    this._iterators = iterators;
    this._count = iterators.length;
    this._cursor = 0;
    this._index = 0;
    this._isDone = this._count === 0;

    this._stepResult = {
      value: undefined,
      done: false
    };

    for (let i = 0; i < this._count; i++) {
      this._iterators[i].reset();
    }
  }

  get index(): number {
    return this._index;
  }

  reset(): void {
    for (let i = 0; i < this._count; i++) {
      this._iterators[i].reset();
    }
    this._cursor = 0;
    this._index = 0;
    this._isDone = this._count === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    if (this._isDone) {
      return this._returnDone();
    }

    while (this._cursor < this._count) {
      const step = this._iterators[this._cursor].next();
      if (!step.done) {
        this._index++;
        this._stepResult.value = step.value;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<T>;
      }
      this._cursor++;
    }

    this._isDone = true;
    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }

  private _returnDone(): IteratorStep<T> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }
}

/**
 * Lazily yields elements from `source` while `predicate` returns `true`, stopping at the first
 * element that fails the test. Supports TypeScript type predicates for prefix narrowing.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function takeWhile<T, S extends T>(
  source: CombinatorSource<T>,
  predicate: (value: T, index: number) => value is S
): ILazyPipeline<S, IForwardIterator<S>>;
export function takeWhile<T>(
  source: CombinatorSource<T>,
  predicate: (value: T, index: number) => boolean
): ILazyPipeline<T, IForwardIterator<T>>;
export function takeWhile<T>(
  source: CombinatorSource<T>,
  predicate: (value: T, index: number) => boolean
): ILazyPipeline<T, IForwardIterator<T>> {
  const pipeline = toLazyPipeline<T, CombinatorSource<T>>(source);

  return new StdLazyPipeline<T, IForwardIterator<T>>(
    () => new TakeWhileIterator<T>(pipeline.iterator(), predicate)
  );
}

/**
 * Lazily skips leading elements from `source` while `predicate` returns `true`,
 * then yields all subsequent elements.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function dropWhile<T>(
  source: CombinatorSource<T>,
  predicate: (value: T, index: number) => boolean
): ILazyPipeline<T, IForwardIterator<T>> {
  const pipeline = toLazyPipeline<T, CombinatorSource<T>>(source);

  return new StdLazyPipeline<T, IForwardIterator<T>>(
    () => new DropWhileIterator<T>(pipeline.iterator(), predicate)
  );
}

/**
 * Lazily concatenates multiple `CombinatorSource` streams into a single sequential pipeline
 * without allocating intermediate arrays.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function chain<const S extends readonly CombinatorSource<unknown>[]>(
  ...sources: S
): ILazyPipeline<SourceElement<S[number]>, IForwardIterator<SourceElement<S[number]>>> {
  type Out = SourceElement<S[number]>;
  const pipelines = sources.map((src) => toLazyPipeline<Out, CombinatorSource<Out>>(src as CombinatorSource<Out>));

  return new StdLazyPipeline<Out, IForwardIterator<Out>>(() => {
    const iterators = pipelines.map((p) => p.iterator());
    return new ChainIterator<Out>(iterators);
  });
}

/**
 * Executes a side-effect callback (`effect`) for each element passing through the pipeline
 * without mutating the element or breaking laziness.
 * Preserves the source's iterator capability tier (`RandomAccess`, `Bidirectional`, or `Forward`).
 */
export function tap<T, S extends CombinatorSource<T>>(
  source: S,
  effect: (value: T, index: number) => void
): ILazyPipeline<T, ResolveIteratorType<T, S>> {
  return toLazyPipeline<T, S>(source).map((value, index) => {
    effect(value, index);
    return value;
  }) as unknown as ILazyPipeline<T, ResolveIteratorType<T, S>>;
}


/**
 * Alias for `tap` (Rust `Iterator::inspect` convention).
 */
export const inspect = tap;
