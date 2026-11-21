import { IteratorKind } from '../core';
import type { IForwardIterator, IteratorStep } from '../core';
import { StdLazyPipeline } from '../pipeline';
import type { ILazyPipeline } from '../pipeline';
import type { CombinatorSource } from './types';
import { toLazyPipeline } from './source-adapter';

/**
 * Extracts the element type `T` from a `CombinatorSource<T>`.
 */
export type SourceElement<S> = S extends CombinatorSource<infer T> ? T : never;

/**
 * Maps a tuple of `CombinatorSource` types into a readonly tuple of their element types.
 */
export type ZipValues<S extends readonly CombinatorSource<unknown>[]> = {
  readonly [K in keyof S]: SourceElement<S[K]>;
};

/**
 * Maps a tuple of `CombinatorSource` types into a readonly tuple where exhausted streams
 * are padded with `Fill`.
 */
export type ZipLongestValues<
  S extends readonly CombinatorSource<unknown>[],
  Fill = undefined
> = {
  readonly [K in keyof S]: SourceElement<S[K]> | Fill;
};

/**
 * Zero-allocation forward iterator synchronously combining multiple iterators into a single
 * reusable tuple. Terminates as soon as the shortest source is exhausted.
 *
 * @warning Yields the same mutable tuple reference across steps for zero-allocation traversal.
 * Copy or destructure (`[a, b] => [a, b]`) if retaining tuples across iterations.
 */
export class ZipIterator<T extends readonly unknown[]> implements IForwardIterator<T> {
  readonly kind = IteratorKind.Forward;
  private readonly _iterators: readonly IForwardIterator<unknown>[];
  private readonly _count: number;
  private readonly _tuple: unknown[];
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(iterators: readonly IForwardIterator<unknown>[]) {
    this._iterators = iterators;
    this._count = iterators.length;
    this._tuple = new Array<unknown>(this._count);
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
      this._tuple[i] = undefined;
    }
    this._index = 0;
    this._isDone = this._count === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    if (this._isDone) {
      return this._returnDone();
    }

    for (let i = 0; i < this._count; i++) {
      const step = this._iterators[i].next();
      if (step.done) {
        this._isDone = true;
        return this._returnDone();
      }
      this._tuple[i] = step.value;
    }

    this._index++;
    this._stepResult.value = this._tuple as unknown as T;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }

  private _returnDone(): IteratorStep<T> {
    for (let i = 0; i < this._count; i++) {
      this._tuple[i] = undefined;
    }
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }
}

/**
 * Zero-allocation forward iterator synchronously combining multiple iterators until the longest
 * source is exhausted, padding shorter sources with `fillValue`.
 *
 * @warning Yields the same mutable tuple reference across steps for zero-allocation traversal.
 */
export class ZipLongestIterator<T extends readonly unknown[], Fill = undefined>
  implements IForwardIterator<T> {
  readonly kind = IteratorKind.Forward;
  private readonly _iterators: readonly IForwardIterator<unknown>[];
  private readonly _exhausted: Uint8Array;
  private readonly _count: number;
  private readonly _fillValue: Fill;
  private readonly _tuple: unknown[];
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(iterators: readonly IForwardIterator<unknown>[], fillValue: Fill) {
    this._iterators = iterators;
    this._count = iterators.length;
    this._exhausted = new Uint8Array(this._count);
    this._fillValue = fillValue;
    this._tuple = new Array<unknown>(this._count);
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
    this._exhausted.fill(0);
    for (let i = 0; i < this._count; i++) {
      this._iterators[i].reset();
      this._tuple[i] = undefined;
    }
    this._index = 0;
    this._isDone = this._count === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    if (this._isDone) {
      return this._returnDone();
    }

    let anyActive = false;

    for (let i = 0; i < this._count; i++) {
      if (this._exhausted[i] === 1) {
        this._tuple[i] = this._fillValue;
        continue;
      }

      const step = this._iterators[i].next();
      if (step.done) {
        this._exhausted[i] = 1;
        this._tuple[i] = this._fillValue;
      } else {
        anyActive = true;
        this._tuple[i] = step.value;
      }
    }

    if (!anyActive) {
      this._isDone = true;
      return this._returnDone();
    }

    this._index++;
    this._stepResult.value = this._tuple as unknown as T;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }

  private _returnDone(): IteratorStep<T> {
    for (let i = 0; i < this._count; i++) {
      this._tuple[i] = undefined;
    }
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }
}

/**
 * Lazily aggregates elements from each of the input sources into a reusable tuple,
 * stopping when the shortest input source is exhausted.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function zip<const S extends readonly CombinatorSource<unknown>[]>(
  ...sources: S
): ILazyPipeline<ZipValues<S>, IForwardIterator<ZipValues<S>>> {
  const pipelines = sources.map((src) => toLazyPipeline<unknown, CombinatorSource<unknown>>(src));

  return new StdLazyPipeline<ZipValues<S>, IForwardIterator<ZipValues<S>>>(() => {
    const iterators = pipelines.map((p) => p.iterator());
    return new ZipIterator<ZipValues<S>>(iterators);
  });
}

/**
 * Lazily aggregates elements from all input sources into a reusable tuple until the longest
 * source is exhausted, padding shorter sources with `fillValue` (defaults to `undefined`).
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function zipLongest<
  const S extends readonly CombinatorSource<unknown>[],
  Fill = undefined
>(
  sources: S,
  fillValue?: Fill
): ILazyPipeline<ZipLongestValues<S, Fill>, IForwardIterator<ZipLongestValues<S, Fill>>> {
  const pipelines = sources.map((src) => toLazyPipeline<unknown, CombinatorSource<unknown>>(src));
  const resolvedFill = fillValue as Fill;

  return new StdLazyPipeline<
    ZipLongestValues<S, Fill>,
    IForwardIterator<ZipLongestValues<S, Fill>>
  >(() => {
    const iterators = pipelines.map((p) => p.iterator());
    return new ZipLongestIterator<ZipLongestValues<S, Fill>, Fill>(iterators, resolvedFill);
  });
}
