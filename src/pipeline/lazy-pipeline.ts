import { IteratorKind } from '../core';
import type {
  IForwardIterator,
  IBidirectionalIterator,
  IRandomAccessIterator,
  IteratorSource,
  IExtendable
} from '../core';
import type {
  OperatorNode,
  PipelineFn,
  PipelinePredicate,
  PreserveIteratorRights
} from './types';
import type { ILazyPipeline, IPipelineIteratorWithLastIndex } from './interfaces';
import { PipelineForwardIterator } from './forward-iterator';
import { PipelineBidirectionalIterator } from './bidir-iterator';
import { PipelineRandomAccessIterator } from './ra-iterator';
import {StdError} from "../errors";

/**
 * Concrete immutable implementation of `ILazyPipeline`.
 * Appending operators shallow-clones the operator pointer array in O(K) without touching underlying data.
 */
export class StdLazyPipeline<T, CurrentIt extends IForwardIterator<T>> implements ILazyPipeline<T, CurrentIt> {
  private readonly _source: IteratorSource;
  private readonly _operators: readonly OperatorNode[];
  private readonly _hasFilter: boolean;

  constructor(
    source: IteratorSource,
    operators: readonly OperatorNode[] = [],
    hasFilter: boolean = false
  ) {
    this._source = source;
    this._operators = operators;
    this._hasFilter = hasFilter;
  }

  map<U>(callback: (value: T, index: number) => U): ILazyPipeline<U, PreserveIteratorRights<T, U, CurrentIt>> {
    type TargetIt = PreserveIteratorRights<T, U, CurrentIt>;

    const newOperator: OperatorNode = {
      type: 'map',
      fn: callback as PipelineFn,
      n: 0
    };

    return new StdLazyPipeline<U, TargetIt>(
      this._source,
      [...this._operators, newOperator],
      this._hasFilter
    );
  }

  filter<S extends T>(predicate: (value: T, index: number) => value is S): ILazyPipeline<S, IForwardIterator<S>>;
  filter(predicate: (value: T, index: number) => boolean): ILazyPipeline<T, IForwardIterator<T>>;
  filter<S extends T = T>(predicate: (value: T, index: number) => boolean): ILazyPipeline<S, IForwardIterator<S>> {
    const newOperator: OperatorNode = {
      type: 'filter',
      fn: predicate as PipelinePredicate,
      n: 0
    };

    return new StdLazyPipeline<S, IForwardIterator<S>>(
      this._source,
      [...this._operators, newOperator],
      true
    );
  }

  take(n: number): ILazyPipeline<T, CurrentIt> {
    const safeN = Number.isNaN(n) ? 0 : Math.max(0, Math.floor(n));

    const newOperator: OperatorNode = {
      type: 'take',
      fn: null,
      n: safeN
    };

    return new StdLazyPipeline<T, CurrentIt>(
      this._source,
      [...this._operators, newOperator],
      this._hasFilter
    );
  }

  skip(n: number): ILazyPipeline<T, CurrentIt> {
    const safeN = Number.isNaN(n) ? 0 : Math.max(0, Math.floor(n));

    const newOperator: OperatorNode = {
      type: 'skip',
      fn: null,
      n: safeN
    };

    return new StdLazyPipeline<T, CurrentIt>(
      this._source,
      [...this._operators, newOperator],
      this._hasFilter
    );
  }

  forEach(callback: (value: T, index: number) => void): void {
    const it = this.iterator() as unknown as IPipelineIteratorWithLastIndex<T>;

    while (true) {
      const step = it.next();
      if (step.done) {
        break;
      }
      callback(step.value, it.lastIndex);
    }
  }

  reduce(reducer: (acc: T, value: T, index: number) => T): T;
  reduce(reducer: (acc: T, value: T, index: number) => T, initialValue: T): T;
  reduce<Acc>(reducer: (acc: Acc, value: T, index: number) => Acc, initialValue: Acc): Acc;
  reduce<Acc>(
    reducer: (acc: Acc, value: T, index: number) => Acc,
    initialValue?: Acc
  ): Acc {
    const it = this.iterator() as unknown as IPipelineIteratorWithLastIndex<T>;
    let acc: Acc;

    if (arguments.length < 2) {
      const firstStep = it.next();
      if (firstStep.done) {
        throw new StdError<'ERR_EMPTY_CONTAINER'>(
          'Reduce of empty pipeline with no initial value',
          { code: 'ERR_EMPTY_CONTAINER' }
        );
      }
      acc = firstStep.value as unknown as Acc;
    } else {
      acc = initialValue as Acc;
    }

    while (true) {
      const step = it.next();
      if (step.done) {
        break;
      }
      acc = reducer(acc, step.value, it.lastIndex);
    }

    return acc;
  }

  find<S extends T>(predicate: (value: T, index: number) => value is S): S | undefined;
  find(predicate: (value: T, index: number) => boolean): T | undefined;
  find<S extends T = T>(predicate: (value: T, index: number) => boolean): S | undefined {
    const it = this.iterator() as unknown as IPipelineIteratorWithLastIndex<T>;

    while (true) {
      const step = it.next();
      if (step.done) {
        return undefined;
      }

      if (predicate(step.value, it.lastIndex)) {
        return step.value as S;
      }
    }
  }

  some(predicate: (value: T, index: number) => boolean): boolean {
    const it = this.iterator() as unknown as IPipelineIteratorWithLastIndex<T>;

    while (true) {
      const step = it.next();
      if (step.done) {
        return false;
      }

      if (predicate(step.value, it.lastIndex)) {
        return true;
      }
    }
  }

  every(predicate: (value: T, index: number) => boolean): boolean {
    const it = this.iterator() as unknown as IPipelineIteratorWithLastIndex<T>;

    while (true) {
      const step = it.next();
      if (step.done) {
        return true;
      }

      if (!predicate(step.value, it.lastIndex)) {
        return false;
      }
    }
  }

  count(predicate?: (value: T, index: number) => boolean): number {
    let total = 0;

    if (predicate === undefined) {
      const it = this.iterator();
      while (!it.next().done) {
        total++;
      }
      return total;
    }

    const it = this.iterator() as unknown as IPipelineIteratorWithLastIndex<T>;
    while (true) {
      const step = it.next();
      if (step.done) {
        return total;
      }
      if (predicate(step.value, it.lastIndex)) {
        total++;
      }
    }
  }

  iterator(): CurrentIt {

    const sourceIterator = typeof this._source === 'function' ? this._source() : this._source;

    if (this._hasFilter) {
      return new PipelineForwardIterator<T>(sourceIterator, this._operators) as unknown as CurrentIt;
    }

    const sourceKind = sourceIterator.kind;

    if (sourceKind === IteratorKind.RandomAccess) {
      return new PipelineRandomAccessIterator<T>(
        sourceIterator as IRandomAccessIterator<unknown>,
        this._operators
      ) as unknown as CurrentIt;
    }

    if (sourceKind === IteratorKind.Bidirectional) {
      return new PipelineBidirectionalIterator<T>(
        sourceIterator as IBidirectionalIterator<unknown>,
        this._operators
      ) as unknown as CurrentIt;
    }

    return new PipelineForwardIterator<T>(sourceIterator, this._operators) as unknown as CurrentIt;
  }

  collect<C extends IExtendable<T>>(containerCtor: new () => C): C {
    const container = new containerCtor();
    container.extend(this.iterator());
    return container;
  }

  [Symbol.iterator](): Iterator<T> {
    return this.iterator();
  }
}