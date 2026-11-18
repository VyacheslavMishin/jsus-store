import type {
  IForwardIterator,
  IBidirectionalIterator,
  IRandomAccessIterator
} from '../core';

/**
 * Discriminant tag for lazy pipeline instructions.
 * Enables monomorphic `switch` jump tables in V8.
 */
export type OperatorType = 'map' | 'filter' | 'take' | 'skip';

export type PipelineFn = (value: unknown, index: number) => unknown;
export type PipelinePredicate = (value: unknown, index: number) => boolean;

/**
 * Monomorphic instruction descriptor stored inside a lazy pipeline blueprint.
 * Uses explicit `null` and `0` defaults to maintain a single V8 hidden class.
 */
export type OperatorNode = {
  readonly type: OperatorType;
  readonly fn: PipelineFn | PipelinePredicate | null;
  readonly n: number;
};

/**
 * Type-level helper that preserves the source iterator's capability tier (`RandomAccess`, `Bidirectional`, or `Forward`)
 * across non-filtering transformations such as `map`, `take`, and `skip`.
 */
export type PreserveIteratorRights<T, U, It extends IForwardIterator<T>> =
  It extends IRandomAccessIterator<T> ? IRandomAccessIterator<U> :
    It extends IBidirectionalIterator<T> ? IBidirectionalIterator<U> :
      IForwardIterator<U>;
