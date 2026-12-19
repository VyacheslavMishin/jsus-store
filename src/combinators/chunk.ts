import {IteratorKind, type PositiveSize} from '../core';
import type { IForwardIterator, IteratorStep } from '../core';
import { StdLazyPipeline } from '../pipeline';
import type { ILazyPipeline } from '../pipeline';
import { StdArray } from '../containers/array';
import type { CombinatorSource } from './types';
import { toLazyPipeline } from './source-adapter';
import {StdError} from "../errors";

/**
 * Zero-allocation forward iterator partitioning elements into fixed-size batches
 * backed by a single reusable `StdArray<T>`.
 * The final emitted batch may contain fewer than `chunkSize` elements.
 *
 * @warning Yields the same mutable `StdArray<T>` instance across steps for zero-allocation traversal.
 * Materialize snapshots (e.g., `.map(batch => batch.toArray())`) if retaining batches across iterations.
 */
export class ChunkIterator<T> implements IForwardIterator<StdArray<T>> {
  readonly kind = IteratorKind.Forward;
  private readonly _source: IForwardIterator<T>;
  private readonly _buffer: StdArray<T>;
  private readonly _chunkSize: number;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: StdArray<T> | undefined; done: boolean };

  constructor(source: IForwardIterator<T>, chunkSize: number) {
    this._source = source;
    this._chunkSize = chunkSize;
    this._buffer = new StdArray<T>();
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

  next(): IteratorStep<StdArray<T>> {
    if (this._isDone) {
      return this._returnDone();
    }

    const buf = this._buffer;
    const chunkSize = this._chunkSize;
    if (buf.length < chunkSize) {
      return this._nextFill();
    }

    const source = this._source;
    let count = 0;

    while (count < chunkSize) {
      const step = source.next();
      if (step.done) {
        this._isDone = true;
        break;
      }

      buf.unsafeSet(count, step.value);
      count++;
    }

    if (count < chunkSize) {
      if (count === 0) {
        return this._returnDone();
      }
      buf.truncate(count);
    }

    this._index++;
    this._stepResult.value = buf;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<StdArray<T>>;
  }

  [Symbol.iterator](): Iterator<StdArray<T>> {
    return this;
  }

  private _nextFill(): IteratorStep<StdArray<T>> {
    const buf = this._buffer;
    const chunkSize = this._chunkSize;
    const source = this._source;
    const prevLen = buf.length;
    let count = 0;

    while (count < chunkSize) {
      const step = source.next();
      if (step.done) {
        this._isDone = true;
        break;
      }

      if (count < prevLen) {
        buf.unsafeSet(count, step.value);
      } else {
        buf.push(step.value);
      }

      count++;
    }

    if (count === 0) {
      this._isDone = true;
      return this._returnDone();
    }

    if (count < prevLen) {
      buf.truncate(count);
    }

    this._index++;
    this._stepResult.value = buf;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<StdArray<T>>;
  }

  private _returnDone(): IteratorStep<StdArray<T>> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<StdArray<T>>;
  }
}

/**
 * Lazily partitions `source` into batches of up to `size` elements, yielding a reusable `StdArray<T>`.
 * Downgrades iterator capabilities to `IForwardIterator`.
 *
 * @throws {RangeError} If `size` is not a positive integer >= 1.
 */
export function chunk<T, Size extends number = number>(
  source: CombinatorSource<T>,
  size: PositiveSize<Size>
): ILazyPipeline<StdArray<T>, IForwardIterator<StdArray<T>>> {
  const numSize = size as number;

  if (!Number.isInteger(numSize) || numSize < 1) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly size: number }>(
      `Expected chunk size to be a positive integer >= 1, got ${numSize}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { size: numSize },
      }
    );
  }

  const pipeline = toLazyPipeline<T, CombinatorSource<T>>(source);

  return new StdLazyPipeline<StdArray<T>, IForwardIterator<StdArray<T>>>(
    () => new ChunkIterator<T>(pipeline.iterator(), numSize)
  );
}