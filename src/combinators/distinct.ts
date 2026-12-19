import {IteratorKind, type PositiveSize} from '../core';
import type { IForwardIterator, IteratorStep } from '../core';
import { StdLazyPipeline } from '../pipeline';
import type { ILazyPipeline } from '../pipeline';
import { StdSet } from '../containers/set';
import type { CombinatorSource } from './types';
import { toLazyPipeline } from './source-adapter';
import {StdError} from "../errors";

function validateMaxSize(maxSize: number | undefined): number {
  if (maxSize === undefined) {
    return 0;
  }

  if (!Number.isInteger(maxSize) || maxSize < 1) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly maxSize: number }>(
      `Expected maxSize to be a positive integer >= 1, got ${maxSize}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { maxSize },
      }
    );
  }

  return maxSize;
}

/**
 * Zero-allocation forward iterator yielding unique elements using `StdSet` for O(1) lookup
 * and optional bounded FIFO eviction via `popFront()`.
 */
export class DistinctIterator<T, K = T> implements IForwardIterator<T> {
  readonly kind = IteratorKind.Forward;
  private readonly _source: IForwardIterator<T>;
  private readonly _keyFn: ((value: T) => K) | null;
  private readonly _seen: StdSet<K>;
  private readonly _maxSize: number;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(
    source: IForwardIterator<T>,
    keyFn: ((value: T) => K) | null = null,
    maxSize: number = 0
  ) {
    this._source = source;
    this._keyFn = keyFn;
    this._seen = new StdSet<K>();
    this._maxSize = maxSize;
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
    this._seen.clear();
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
      const key = this._keyFn !== null ? this._keyFn(value) : (value as unknown as K);

      if (!this._seen.has(key)) {
        if (this._maxSize > 0 && this._seen.size >= this._maxSize) {
          this._seen.popFront();
        }

        this._seen.add(key);
        this._index++;
        this._stepResult.value = value;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<T>;
      }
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

function createDistinctPipeline<T, K>(
  source: CombinatorSource<T>,
  keyFn: ((value: T) => K) | null,
  maxSize: number | undefined
): ILazyPipeline<T, IForwardIterator<T>> {
  const safeMaxSize = validateMaxSize(maxSize);
  const pipeline = toLazyPipeline<T, CombinatorSource<T>>(source);

  return new StdLazyPipeline<T, IForwardIterator<T>>(
    () => new DistinctIterator<T, K>(pipeline.iterator(), keyFn, safeMaxSize)
  );
}

/**
 * Lazily filters out duplicate elements, preserving first-seen order.
 * Uses `StdSet` for O(1) membership checks and optional bounded eviction (`maxSize`).
 * Downgrades iterator capabilities to `IForwardIterator`.
 *
 * @throws {RangeError} If `maxSize` is provided and is not a positive integer >= 1.
 */
export function distinct<T, MaxSize extends number = number>(
  source: CombinatorSource<T>,
  maxSize?: PositiveSize<MaxSize>
): ILazyPipeline<T, IForwardIterator<T>> {
  return createDistinctPipeline<T, T>(source, null, maxSize as number | undefined);
}

/**
 * Lazily filters out elements with duplicate keys computed by `keyFn`, preserving first-seen order.
 * Uses `StdSet` for O(1) key lookup and optional bounded eviction (`maxSize`).
 * Downgrades iterator capabilities to `IForwardIterator`.
 *
 * @throws {RangeError} If `maxSize` is provided and is not a positive integer >= 1.
 */
export function distinctBy<T, K, MaxSize extends number = number>(
  source: CombinatorSource<T>,
  keyFn: (value: T) => K,
  maxSize?: PositiveSize<MaxSize>
): ILazyPipeline<T, IForwardIterator<T>> {
  return createDistinctPipeline<T, K>(source, keyFn, maxSize as number | undefined);
}
