// src/combinators/to-lazy-pipeline.ts
import { IteratorKind } from '../core';
import type {
  IBidirectionalIterator,
  IForwardIterator,
  IRandomAccessIterator,
  IteratorStep
} from '../core';
import { StdLazyPipeline } from '../pipeline';
import type { ILazyPipeline } from '../pipeline';
import { StdArrayRandomAccessIterator } from '../containers/array';
import type {
  CombinatorSource,
  IRandomAccessSource,
  IBidirectionalSource,
  ResolveIteratorType
} from './types';

/**
 * Zero-allocation forward iterator adapter over any standard JS `Iterable<T>`
 * (native `Set`, `Map`, generators, strings, etc.).
 */
export class NativeIterableForwardIterator<T> implements IForwardIterator<T> {
  readonly kind = IteratorKind.Forward;
  private readonly _iterable: Iterable<T>;
  private _iterator: Iterator<T>;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(iterable: Iterable<T>) {
    this._iterable = iterable;
    this._iterator = iterable[Symbol.iterator]();
    this._index = 0;
    this._isDone = false;

    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._index;
  }

  reset(): void {
    this._iterator = this._iterable[Symbol.iterator]();
    this._index = 0;
    this._isDone = false;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    if (this._isDone) {
      this._stepResult.value = undefined;
      this._stepResult.done = true;
      return this._stepResult as IteratorStep<T>;
    }

    const res = this._iterator.next();

    if (res.done) {
      this._isDone = true;
      this._stepResult.value = undefined;
      this._stepResult.done = true;
      return this._stepResult as IteratorStep<T>;
    }

    this._index++;
    this._stepResult.value = res.value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }
}

function isRawIterator<T>(source: unknown): source is IForwardIterator<T> {
  return (
    typeof source === 'object' &&
    source !== null &&
    typeof (source as IForwardIterator<T>).next === 'function' &&
    typeof (source as IForwardIterator<T>).reset === 'function' &&
    typeof (source as IForwardIterator<T>).kind === 'number'
  );
}

function isLazyPipeline<T>(source: unknown): source is ILazyPipeline<T, IForwardIterator<T>> {
  return (
    typeof source === 'object' &&
    source !== null &&
    typeof (source as ILazyPipeline<T, IForwardIterator<T>>).iterator === 'function' &&
    typeof (source as ILazyPipeline<T, IForwardIterator<T>>).map === 'function' &&
    typeof (source as ILazyPipeline<T, IForwardIterator<T>>).filter === 'function'
  );
}

/**
 * Normalizes any supported `CombinatorSource<T>` into an `ILazyPipeline` in O(1) time
 * without copying elements, preserving the strongest available iterator capability tier.
 */
export function toLazyPipeline<T, It extends IForwardIterator<T>>(
  source: ILazyPipeline<T, It>
): ILazyPipeline<T, It>;
export function toLazyPipeline<T>(
  source: IRandomAccessIterator<T>
): ILazyPipeline<T, IRandomAccessIterator<T>>;
export function toLazyPipeline<T>(
  source: IBidirectionalIterator<T>
): ILazyPipeline<T, IBidirectionalIterator<T>>;
export function toLazyPipeline<T>(
  source: IForwardIterator<T>
): ILazyPipeline<T, IForwardIterator<T>>;
export function toLazyPipeline<T>(
  source: IRandomAccessSource<T>
): ILazyPipeline<T, IRandomAccessIterator<T>>;
export function toLazyPipeline<T>(
  source: IBidirectionalSource<T>
): ILazyPipeline<T, IBidirectionalIterator<T>>;
export function toLazyPipeline<T>(
  source: readonly T[]
): ILazyPipeline<T, IRandomAccessIterator<T>>;
export function toLazyPipeline<T>(
  source: Iterable<T>
): ILazyPipeline<T, IForwardIterator<T>>;
export function toLazyPipeline<T, S extends CombinatorSource<T>>(
  source: S
): ILazyPipeline<T, ResolveIteratorType<T, S> & IForwardIterator<T>>;
export function toLazyPipeline<T>(
  source: CombinatorSource<T>
): ILazyPipeline<T, IForwardIterator<T>> {
  if (source instanceof StdLazyPipeline) {
    return source as unknown as ILazyPipeline<T, IForwardIterator<T>>;
  }

  if (Array.isArray(source)) {
    return new StdLazyPipeline<T, IForwardIterator<T>>(
      () => new StdArrayRandomAccessIterator<T>(source)
    );
  }

  if (isRawIterator<T>(source)) {
    return new StdLazyPipeline<T, IForwardIterator<T>>(source);
  }

  if (isLazyPipeline<T>(source)) {
    return source as unknown as ILazyPipeline<T, IForwardIterator<T>>;
  }

  if (typeof source === 'object' && source !== null) {
    if (typeof (source as IRandomAccessSource<T>).randomAccess === 'function') {
      const raSource = source as IRandomAccessSource<T>;
      return new StdLazyPipeline<T, IForwardIterator<T>>(() => raSource.randomAccess());
    }

    if (typeof (source as IBidirectionalSource<T>).bidirIter === 'function') {
      const bidirSource = source as IBidirectionalSource<T>;
      return new StdLazyPipeline<T, IForwardIterator<T>>(() => bidirSource.bidirIter());
    }
  }

  const iterable = source as Iterable<T>;
  return new StdLazyPipeline<T, IForwardIterator<T>>(
    () => new NativeIterableForwardIterator<T>(iterable)
  );
}