import { IteratorKind } from '../core';
import type { IForwardIterator, IteratorStep } from '../core';
import { StdLazyPipeline } from '../pipeline';
import type { ILazyPipeline } from '../pipeline';
import type { CombinatorSource } from './types';
import { toLazyPipeline } from './source-adapter';

/**
 * Zero-allocation forward iterator lazily projecting each source element into a nested
 * `CombinatorSource<U>` and flattening the resulting streams sequentially.
 */
export class FlatMapIterator<T, U> implements IForwardIterator<U> {
  readonly kind = IteratorKind.Forward;
  private readonly _source: IForwardIterator<T>;
  private readonly _mapper: (value: T, index: number) => CombinatorSource<U>;
  private _innerIt: IForwardIterator<U> | null;
  private _outerIndex: number;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: U | undefined; done: boolean };

  constructor(
    source: IForwardIterator<T>,
    mapper: (value: T, index: number) => CombinatorSource<U>
  ) {
    this._source = source;
    this._mapper = mapper;
    this._innerIt = null;
    this._outerIndex = 0;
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
    this._innerIt = null;
    this._outerIndex = 0;
    this._index = 0;
    this._isDone = false;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<U> {
    if (this._isDone) {
      return this._returnDone();
    }

    while (true) {
      if (this._innerIt !== null) {
        const innerStep = this._innerIt.next();
        if (!innerStep.done) {
          this._index++;
          this._stepResult.value = innerStep.value;
          this._stepResult.done = false;
          return this._stepResult as IteratorStep<U>;
        }
        this._innerIt = null;
      }

      const outerStep = this._source.next();
      if (outerStep.done) {
        this._isDone = true;
        return this._returnDone();
      }

      const outerIdx = this._outerIndex;
      this._outerIndex++;

      const childSource = this._mapper(outerStep.value, outerIdx);
      this._innerIt = toLazyPipeline<U, CombinatorSource<U>>(childSource).iterator();
    }
  }

  [Symbol.iterator](): Iterator<U> {
    return this;
  }

  private _returnDone(): IteratorStep<U> {
    this._innerIt = null;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<U>;
  }
}

/**
 * Lazily maps each element of `source` into a nested `CombinatorSource<U>` and flattens
 * the resulting sequences into a single stream.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function flatMap<T, U>(
  source: CombinatorSource<T>,
  mapper: (value: T, index: number) => CombinatorSource<U>
): ILazyPipeline<U, IForwardIterator<U>> {
  const pipeline = toLazyPipeline<T, CombinatorSource<T>>(source);

  return new StdLazyPipeline<U, IForwardIterator<U>>(
    () => new FlatMapIterator<T, U>(pipeline.iterator(), mapper)
  );
}