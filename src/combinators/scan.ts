import { IteratorKind } from '../core';
import type { IForwardIterator, IteratorStep } from '../core';
import { StdLazyPipeline } from '../pipeline';
import type { ILazyPipeline } from '../pipeline';
import type { CombinatorSource } from './types';
import { toLazyPipeline } from './source-adapter';

/**
 * Zero-allocation forward iterator emitting intermediate accumulated states
 * produced by `reducer` on each source element.
 */
export class ScanIterator<T, Acc> implements IForwardIterator<Acc> {
  readonly kind = IteratorKind.Forward;
  private readonly _source: IForwardIterator<T>;
  private readonly _reducer: (acc: Acc, value: T, index: number) => Acc;
  private readonly _seed: Acc;
  private readonly _hasSeed: boolean;
  private _acc: Acc;
  private _hasAcc: boolean;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: Acc | undefined; done: boolean };

  constructor(
    source: IForwardIterator<T>,
    reducer: (acc: Acc, value: T, index: number) => Acc,
    seed: Acc,
    hasSeed: boolean
  ) {
    this._source = source;
    this._reducer = reducer;
    this._seed = seed;
    this._hasSeed = hasSeed;
    this._acc = seed;
    this._hasAcc = hasSeed;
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
    this._acc = this._seed;
    this._hasAcc = this._hasSeed;
    this._index = 0;
    this._isDone = false;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<Acc> {
    if (this._isDone) {
      return this._returnDone();
    }

    const step = this._source.next();
    if (step.done) {
      this._isDone = true;
      return this._returnDone();
    }

    const currentIndex = this._index;

    if (!this._hasAcc) {
      this._acc = step.value as unknown as Acc;
      this._hasAcc = true;
    } else {
      this._acc = this._reducer(this._acc, step.value, currentIndex);
    }

    this._index++;
    this._stepResult.value = this._acc;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<Acc>;
  }

  [Symbol.iterator](): Iterator<Acc> {
    return this;
  }

  private _returnDone(): IteratorStep<Acc> {
    this._acc = undefined as unknown as Acc;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<Acc>;
  }
}

/**
 * Lazily folds `source` step-by-step, yielding each intermediate accumulated value.
 * Without `seed`, the first element acts as the initial accumulator (similar to Python `itertools.accumulate`).
 * With `seed`, accumulation starts immediately from `seed` on the first element.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function scan<T>(
  source: CombinatorSource<T>,
  reducer: (acc: T, value: T, index: number) => T
): ILazyPipeline<T, IForwardIterator<T>>;
export function scan<T, Acc>(
  source: CombinatorSource<T>,
  reducer: (acc: Acc, value: T, index: number) => Acc,
  seed: Acc
): ILazyPipeline<Acc, IForwardIterator<Acc>>;
export function scan<T, Acc>(
  source: CombinatorSource<T>,
  reducer: (acc: Acc, value: T, index: number) => Acc,
  seed?: Acc
): ILazyPipeline<Acc, IForwardIterator<Acc>> {
  const hasSeed = arguments.length >= 3;
  const pipeline = toLazyPipeline<T, CombinatorSource<T>>(source);

  return new StdLazyPipeline<Acc, IForwardIterator<Acc>>(
    () => new ScanIterator<T, Acc>(pipeline.iterator(), reducer, seed as Acc, hasSeed)
  );
}
