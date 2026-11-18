import { IteratorKind } from '../core';
import type { IRandomAccessIterator } from '../core';
import type { OperatorNode } from './types';
import { PipelineBidirectionalIterator } from './bidir-iterator';

/**
 * Constant-time O(1) random-access pipeline iterator for filter-free chains over random-access sources.
 * Translates logical window indices into physical source offsets, accounting for `direction` (`1` or `-1`).
 */
export class PipelineRandomAccessIterator<T>
  extends PipelineBidirectionalIterator<T>
  implements IRandomAccessIterator<T>
{
  override readonly kind: IteratorKind = IteratorKind.RandomAccess;
  private readonly _raSource: IRandomAccessIterator<unknown>;
  private _sourceStartIndex: number;
  readonly direction = 1;

  constructor(source: IRandomAccessIterator<unknown>, operators: readonly OperatorNode[]) {
    super(source, operators);
    this._raSource = source;
    this._sourceStartIndex = this._raSource.index;

    if (this._start > 0 && !this._isDone) {
      this._seekToStep(this._start);
    }
  }

  override reset(): void {
    super.reset();
    this._sourceStartIndex = this._raSource.index;

    if (this._start > 0 && !this._isDone) {
      this._seekToStep(this._start);
    }
  }

  seek(index: number): this {
    if (Number.isNaN(index)) {
      this._seekToStep(this._start);
      this._isDone = true;
      return this;
    }

    const windowLength = this._end === Infinity ? Infinity : this._end - this._start;
    let targetLogical = Math.trunc(index) + 0;

    if (targetLogical < 0) {
      if (windowLength === Infinity) {
        this._isDone = true;
        return this;
      }
      targetLogical = windowLength + targetLogical;
    }

    if (Number.isNaN(targetLogical) || targetLogical < 0) {
      this._seekToStep(this._start);
      this._isDone = true;
      return this;
    }

    if (targetLogical >= windowLength) {
      if (this._end !== Infinity) {
        this._seekToStep(this._end);
      }
      this._isDone = true;
      return this;
    }

    this._seekToStep(this._start + targetLogical);
    this._isDone = false;

    return this;
  }

  protected override _fastForwardToStart(): boolean {
    this._seekToStep(this._start);
    return true;
  }

  private _seekToStep(step: number): void {
    if (this._raSource.direction === 1) {
      this._raSource.seek(step);
      this._cursor = this._raSource.index;
    } else {
      const physical = this._sourceStartIndex - step;
      if (physical >= 0) {
        this._raSource.seek(physical);
        this._cursor = step;
      } else {
        this._raSource.seek(-Infinity);
        this._cursor = this._sourceStartIndex + 1;
      }
    }
  }
}