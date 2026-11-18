import { IteratorKind } from '../core';
import type { IForwardIterator, IteratorStep } from '../core';
import type { OperatorNode, PipelineFn, PipelinePredicate } from './types';

/**
 * Single-pass forward pipeline iterator used when at least one `filter` operator is present
 * or when the underlying source only supports forward traversal.
 */
export class PipelineForwardIterator<T> implements IForwardIterator<T> {
  readonly kind: IteratorKind = IteratorKind.Forward;
  private readonly _source: IForwardIterator<unknown>;
  private readonly _operators: readonly OperatorNode[];
  private readonly _opCount: number;
  private readonly _counters: Uint32Array;
  private readonly _stepResult: { value: T | undefined; done: boolean };
  protected _isDone: boolean;
  private _lastIndex: number = -1;

  constructor(source: IForwardIterator<unknown>, operators: readonly OperatorNode[]) {
    this._source = source;
    this._operators = operators;
    this._opCount = operators.length;
    this._counters = new Uint32Array(this._opCount);

    this._stepResult = {
      value: undefined,
      done: false
    };

    this._isDone = false;
    this._source.reset();
  }

  get index(): number {
    return this._source.index;
  }

  get lastIndex(): number {
    return this._lastIndex;
  }

  reset(): void {
    this._source.reset();
    this._counters.fill(0);
    this._isDone = false;
    this._lastIndex = -1;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    if (this._isDone) {
      this._stepResult.value = undefined;
      this._stepResult.done = true;
      return this._stepResult as IteratorStep<T>;
    }

    if (this._hasReachedTakeLimit()) {
      this._isDone = true;
      this._stepResult.value = undefined;
      this._stepResult.done = true;
      return this._stepResult as IteratorStep<T>;
    }

    while (true) {
      const srcIndex = this._source.index;
      const step = this._source.next();

      if (step.done) {
        break;
      }

      let val: unknown = step.value;
      let pass = true;

      for (let i = 0; i < this._opCount; i++) {
        const op = this._operators[i];

        switch (op.type) {
          case 'skip': {
            if (this._counters[i] < op.n) {
              this._counters[i]++;
              pass = false;
            }
            break;
          }

          case 'take': {
            if (this._counters[i] >= op.n) {
              this._isDone = true;
              this._stepResult.value = undefined;
              this._stepResult.done = true;
              return this._stepResult as IteratorStep<T>;
            }
            this._counters[i]++;
            break;
          }

          case 'filter': {
            const predicate = op.fn as PipelinePredicate;
            if (!predicate(val, srcIndex)) {
              pass = false;
            }
            break;
          }

          case 'map': {
            const mapper = op.fn as PipelineFn;
            val = mapper(val, srcIndex);
            break;
          }
        }

        if (!pass) {
          break;
        }
      }

      if (pass) {
        this._lastIndex = srcIndex;
        this._stepResult.value = val as T;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<T>;
      }
    }

    this._isDone = true;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }

  private _hasReachedTakeLimit(): boolean {
    for (let i = 0; i < this._opCount; i++) {
      const op = this._operators[i];
      if (op.type === 'take' && this._counters[i] >= op.n) {
        return true;
      }
    }
    return false;
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }

}