import { IteratorKind } from '../core';
import type { IBidirectionalIterator, IteratorStep } from '../core';
import type { OperatorNode, PipelineFn } from './types';


/**
 * Bidirectional pipeline iterator for filter-free chains over bidirectional sources.
 * Folds consecutive `skip` and `take` operators into a single virtual `[start, end)` window at construction time.
 */
export class PipelineBidirectionalIterator<T> implements IBidirectionalIterator<T> {
  readonly kind: IteratorKind = IteratorKind.Bidirectional;
  protected readonly _source: IBidirectionalIterator<unknown>;
  private readonly _mappers: readonly PipelineFn[];
  private readonly _mappersCount: number;
  protected readonly _start: number;
  protected readonly _end: number;
  private readonly _stepResult: { value: T | undefined; done: boolean };
  protected _isDone: boolean;

  protected _cursor: number;
  protected _lastIndex: number = -1;

  constructor(source: IBidirectionalIterator<unknown>, operators: readonly OperatorNode[]) {
    this._source = source;
    let offset = 0;
    let length = Infinity;
    const mappers: PipelineFn[] = [];

    for (let i = 0; i < operators.length; i++) {
      const op = operators[i];

      switch (op.type) {
        case 'skip': {
          offset += op.n;
          if (length !== Infinity) {
            length = Math.max(0, length - op.n);
          } else if (op.n === Infinity) {
            length = 0;
          }
          break;
        }

        case 'take': {
          length = Math.min(length, op.n);
          break;
        }

        case 'map': {
          if (op.fn !== null) {
            mappers.push(op.fn as PipelineFn);
          }
          break;
        }
      }
    }

    this._start = offset;
    this._end = length === Infinity ? Infinity : offset + length;
    this._mappers = mappers;
    this._mappersCount = mappers.length;

    this._stepResult = {
      value: undefined,
      done: false
    };

    this._cursor = 0;
    this._isDone = this._start >= this._end;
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
    this._cursor = 0;
    this._isDone = this._start >= this._end;
    this._lastIndex = -1;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    if (this._isDone) {
      return this._returnDone();
    }

    if (this._cursor < this._start) {
      if (!this._fastForwardToStart()) {
        return this._returnDone();
      }
    }

    if (this._cursor >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const srcIndex = this._source.index;
    const step = this._source.next();
    if (step.done) {
      this._isDone = true;
      return this._returnDone();
    }

    this._cursor++;

    let val: unknown = step.value;
    for (let i = 0; i < this._mappersCount; i++) {
      val = this._mappers[i](val, srcIndex);
    }

    this._lastIndex = srcIndex;
    this._stepResult.value = val as T;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  prev(): IteratorStep<T> {
    if (this._cursor <= this._start) {
      return this._returnDone();
    }

    const step = this._source.prev();
    if (step.done) {
      return this._returnDone();
    }

    this._cursor--;
    this._isDone = false;

    let val: unknown = step.value;
    const srcIndex = this._source.index;

    for (let i = 0; i < this._mappersCount; i++) {
      val = this._mappers[i](val, srcIndex);
    }

    this._lastIndex = srcIndex;
    this._stepResult.value = val as T;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<T>;
  }

  protected _fastForwardToStart(): boolean {
    while (this._cursor < this._start) {
      const step = this._source.next();
      if (step.done) {
        this._isDone = true;
        return false;
      }
      this._cursor++;
    }
    return true;
  }

  protected _returnDone(): IteratorStep<T> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }
}