import {IteratorKind, type PositiveSize} from '../core';
import type { IForwardIterator, IteratorStep } from '../core';
import { StdLazyPipeline } from '../pipeline';
import type { ILazyPipeline } from '../pipeline';
import { StdRingDeque } from '../containers/ring-queue';
import type { IStdRingDeque } from '../containers/ring-queue';
import type { CombinatorSource } from './types';
import { toLazyPipeline } from './source-adapter';
import {StdError} from "../errors";

/**
 * Zero-allocation forward iterator yielding fixed-size sliding windows backed by a single
 * reusable `StdRingDeque<T>`.
 *
 * @warning Yields the same mutable `IStdRingDeque<T>` view across steps for zero-allocation traversal.
 * Materialize snapshots (e.g., `.map(buf => buf.toArray())`) if retaining windows across iterations.
 */
export class SlidingWindowIterator<T> implements IForwardIterator<IStdRingDeque<T>> {
  readonly kind = IteratorKind.Forward;
  private readonly _source: IForwardIterator<T>;
  private readonly _buffer: StdRingDeque<T>;
  private readonly _windowSize: number;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: IStdRingDeque<T> | undefined; done: boolean };

  constructor(source: IForwardIterator<T>, windowSize: number) {
    this._source = source;
    this._windowSize = windowSize;
    this._buffer = new StdRingDeque<T>({
      initialCapacity: windowSize,
      maxCapacity: windowSize
    });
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
    this._buffer.clear();
    this._index = 0;
    this._isDone = false;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<IStdRingDeque<T>> {
    if (this._isDone) {
      return this._returnDone();
    }

    while (this._buffer.length < this._windowSize) {
      const step = this._source.next();
      if (step.done) {
        this._isDone = true;
        return this._returnDone();
      }
      this._buffer.pushBackOverwrite(step.value);
    }

    if (this._index > 0) {
      const step = this._source.next();
      if (step.done) {
        this._isDone = true;
        return this._returnDone();
      }
      this._buffer.pushBackOverwrite(step.value);
    }

    this._index++;
    this._stepResult.value = this._buffer;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<IStdRingDeque<T>>;
  }

  [Symbol.iterator](): Iterator<IStdRingDeque<T>> {
    return this;
  }

  private _returnDone(): IteratorStep<IStdRingDeque<T>> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<IStdRingDeque<T>>;
  }
}

/**
 * Lazily slides a fixed-size window over `source`, yielding a reusable `IStdRingDeque<T>`
 * shifted in O(1) time per step.
 * Yields nothing if `source` contains fewer than `size` elements.
 * Downgrades iterator capabilities to `IForwardIterator`.
 *
 * @throws {RangeError} If `size` is not a positive integer >= 1.
 */
export function slidingWindow<T, Size extends number = number>(
  source: CombinatorSource<T>,
  size: PositiveSize<Size>
): ILazyPipeline<IStdRingDeque<T>, IForwardIterator<IStdRingDeque<T>>> {
  const numSize = size as number;

  if (!Number.isInteger(numSize) || numSize < 1) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly size: number }>(
      `Expected window size to be a positive integer >= 1, got ${numSize}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { size: numSize },
      }
    );
  }

  const pipeline = toLazyPipeline<T, CombinatorSource<T>>(source);

  return new StdLazyPipeline<IStdRingDeque<T>, IForwardIterator<IStdRingDeque<T>>>(
    () => new SlidingWindowIterator<T>(pipeline.iterator(), numSize)
  );
}
