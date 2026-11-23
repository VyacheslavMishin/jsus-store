import { IteratorKind } from '../core';
import type { IForwardIterator, IteratorStep } from '../core';
import { StdLazyPipeline } from '../pipeline';
import type { ILazyPipeline } from '../pipeline';
import { StdMap } from '../containers/map';
import type { CombinatorSource } from './types';
import { toLazyPipeline } from './source-adapter';

/**
 * Zero-allocation forward iterator performing a 1-to-many hash join (`inner` or `left`)
 * between a lazy left stream and an indexed `StdMap<K, R[]>` built from the right source.
 */
export class HashJoinIterator<L, R, K, Out> implements IForwardIterator<Out> {
  readonly kind = IteratorKind.Forward;
  private readonly _leftSource: IForwardIterator<L>;
  private readonly _rightSource: IForwardIterator<R>;
  private readonly _leftKeyFn: (left: L) => K;
  private readonly _rightKeyFn: (right: R) => K;
  private readonly _resultFn: (left: L, right: R) => Out;
  private readonly _isLeftJoin: boolean;
  private readonly _indexMap: StdMap<K, R[]>;
  private _isIndexed: boolean;
  private _currentLeft: L;
  private _currentBucket: R[] | null;
  private _bucketCursor: number;
  private _index: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: Out | undefined; done: boolean };

  constructor(
    leftSource: IForwardIterator<L>,
    rightSource: IForwardIterator<R>,
    leftKeyFn: (left: L) => K,
    rightKeyFn: (right: R) => K,
    resultFn: (left: L, right: R) => Out,
    isLeftJoin: boolean
  ) {
    this._leftSource = leftSource;
    this._rightSource = rightSource;
    this._leftKeyFn = leftKeyFn;
    this._rightKeyFn = rightKeyFn;
    this._resultFn = resultFn;
    this._isLeftJoin = isLeftJoin;
    this._indexMap = new StdMap<K, R[]>();
    this._isIndexed = false;
    this._currentLeft = undefined as unknown as L;
    this._currentBucket = null;
    this._bucketCursor = 0;
    this._index = 0;
    this._isDone = false;

    this._stepResult = {
      value: undefined,
      done: false
    };

    this._leftSource.reset();
    this._rightSource.reset();
  }

  get index(): number {
    return this._index;
  }

  reset(): void {
    this._leftSource.reset();
    this._rightSource.reset();
    this._indexMap.clear();
    this._isIndexed = false;
    this._currentLeft = undefined as unknown as L;
    this._currentBucket = null;
    this._bucketCursor = 0;
    this._index = 0;
    this._isDone = false;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<Out> {
    if (this._isDone) {
      return this._returnDone();
    }

    if (!this._isIndexed) {
      this._buildIndex();
    }

    const currentBucket = this._currentBucket;
    if (currentBucket !== null) {
      const currentLeft = this._currentLeft;
      const cursor = this._bucketCursor;
      const rightItem = currentBucket[cursor];
      const nextCursor = cursor + 1;

      if (nextCursor < currentBucket.length) {
        this._bucketCursor = nextCursor;
      } else {
        this._currentBucket = null;
        this._currentLeft = undefined as unknown as L;
        this._bucketCursor = 0;
      }

      this._index++;
      this._stepResult.value = this._resultFn(currentLeft, rightItem);
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<Out>;
    }

    const leftSource = this._leftSource;
    const leftKeyFn = this._leftKeyFn;
    const indexMap = this._indexMap;
    const isLeftJoin = this._isLeftJoin;

    while (true) {
      const leftStep = leftSource.next();
      if (leftStep.done) {
        this._isDone = true;
        return this._returnDone();
      }

      const leftItem = leftStep.value;
      const key = leftKeyFn(leftItem);
      const bucket = indexMap.get(key);

      if (bucket !== undefined) {
        if (bucket.length > 1) {
          this._currentLeft = leftItem;
          this._currentBucket = bucket;
          this._bucketCursor = 1;
        }

        this._index++;
        this._stepResult.value = this._resultFn(leftItem, bucket[0]);
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<Out>;
      }

      if (isLeftJoin) {
        this._index++;
        this._stepResult.value = this._resultFn(leftItem, undefined as unknown as R);
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<Out>;
      }
    }
  }

  [Symbol.iterator](): Iterator<Out> {
    return this;
  }

  private _buildIndex(): void {
    const rightSource = this._rightSource;
    const rightKeyFn = this._rightKeyFn;
    const indexMap = this._indexMap;

    while (true) {
      const step = rightSource.next();
      if (step.done) {
        break;
      }

      const rightItem = step.value;
      const key = rightKeyFn(rightItem);
      const bucket = indexMap.get(key);

      if (bucket === undefined) {
        indexMap.set(key, [rightItem]);
      } else {
        bucket.push(rightItem);
      }
    }

    this._isIndexed = true;
  }

  private _returnDone(): IteratorStep<Out> {
    this._currentLeft = undefined as unknown as L;
    this._currentBucket = null;
    this._bucketCursor = 0;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<Out>;
  }
}

/**
 * Lazily performs a 1-to-many relational inner join between `left` and `right` sources
 * using a `StdMap<K, R[]>` hash index built on first iteration.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function innerJoin<L, R, K, Out>(
  left: CombinatorSource<L>,
  right: CombinatorSource<R>,
  leftKeyFn: (left: L) => K,
  rightKeyFn: (right: R) => K,
  resultFn: (left: L, right: R) => Out
): ILazyPipeline<Out, IForwardIterator<Out>> {
  const leftPipeline = toLazyPipeline<L, CombinatorSource<L>>(left);
  const rightPipeline = toLazyPipeline<R, CombinatorSource<R>>(right);

  return new StdLazyPipeline<Out, IForwardIterator<Out>>(
    () =>
      new HashJoinIterator<L, R, K, Out>(
        leftPipeline.iterator(),
        rightPipeline.iterator(),
        leftKeyFn,
        rightKeyFn,
        resultFn,
        false
      )
  );
}

/**
 * Lazily performs a 1-to-many relational left outer join between `left` and `right` sources,
 * passing `undefined` as the right argument when no matching key exists in `right`.
 * Downgrades iterator capabilities to `IForwardIterator`.
 */
export function leftJoin<L, R, K, Out>(
  left: CombinatorSource<L>,
  right: CombinatorSource<R>,
  leftKeyFn: (left: L) => K,
  rightKeyFn: (right: R) => K,
  resultFn: (left: L, right: R | undefined) => Out
): ILazyPipeline<Out, IForwardIterator<Out>> {
  const leftPipeline = toLazyPipeline<L, CombinatorSource<L>>(left);
  const rightPipeline = toLazyPipeline<R, CombinatorSource<R>>(right);

  return new StdLazyPipeline<Out, IForwardIterator<Out>>(
    () =>
      new HashJoinIterator<L, R, K, Out>(
        leftPipeline.iterator(),
        rightPipeline.iterator(),
        leftKeyFn,
        rightKeyFn,
        resultFn as (left: L, right: R) => Out,
        true
      )
  );
}