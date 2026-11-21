import { IteratorKind } from '../core';
import type { IForwardIterator, IteratorStep } from '../core';
import { StdLazyPipeline } from '../pipeline';
import type { ILazyPipeline } from '../pipeline';
import type { CombinatorSource } from './types';
import { toLazyPipeline } from './source-adapter';

/**
 * Zero-allocation forward iterator yielding overlapping adjacent pairs `[prev, curr]`
 * backed by a single reusable 2-element tuple.
 *
 * @warning Yields the same mutable `[T, T]` tuple reference across steps for zero-allocation traversal.
 * Destructure or copy (`[a, b] => [a, b]`) if retaining pairs across iterations.
 */
export class PairwiseIterator<T> implements IForwardIterator<readonly [T, T]> {
  readonly kind = IteratorKind.Forward;
  private readonly _source: IForwardIterator<T>;
  private readonly _pair: [T, T];
  private _prev: T;
  private _hasPrev: boolean;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: readonly [T, T] | undefined; done: boolean };

  constructor(source: IForwardIterator<T>) {
    this._source = source;
    this._pair = [undefined as unknown as T, undefined as unknown as T];
    this._prev = undefined as unknown as T;
    this._hasPrev = false;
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
    this._pair[0] = undefined as unknown as T;
    this._pair[1] = undefined as unknown as T;
    this._prev = undefined as unknown as T;
    this._hasPrev = false;
    this._index = 0;
    this._isDone = false;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<readonly [T, T]> {
    if (this._isDone) {
      return this._returnDone();
    }

    if (!this._hasPrev) {
      const firstStep = this._source.next();
      if (firstStep.done) {
        this._isDone = true;
        return this._returnDone();
      }
      this._prev = firstStep.value;
      this._hasPrev = true;
    }

    const nextStep = this._source.next();
    if (nextStep.done) {
      this._isDone = true;
      return this._returnDone();
    }

    const curr = nextStep.value;
    this._pair[0] = this._prev;
    this._pair[1] = curr;
    this._prev = curr;

    this._index++;
    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<readonly [T, T]>;
  }

  [Symbol.iterator](): Iterator<readonly [T, T]> {
    return this;
  }

  private _returnDone(): IteratorStep<readonly [T, T]> {
    this._pair[0] = undefined as unknown as T;
    this._pair[1] = undefined as unknown as T;
    this._prev = undefined as unknown as T;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<readonly [T, T]>;
  }
}

/**
 * Lazily yields overlapping adjacent pairs `[prev, curr]` from `source` in O(1) time per step.
 * Yields nothing if `source` contains fewer than 2 elements.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function pairwise<T>(
  source: CombinatorSource<T>
): ILazyPipeline<readonly [T, T], IForwardIterator<readonly [T, T]>> {
  const pipeline = toLazyPipeline<T, CombinatorSource<T>>(source);

  return new StdLazyPipeline<readonly [T, T], IForwardIterator<readonly [T, T]>>(
    () => new PairwiseIterator<T>(pipeline.iterator())
  );
}
