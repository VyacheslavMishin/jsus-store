import type { IBidirectionalIterator } from '../../core';
import { StdError } from '../../errors';
import {
  RedoIterator,
  ReverseRedoIterator,
  ReverseUndoIterator,
  UndoIterator
} from './iterators';
import type { IUndoRedoHistoryView } from './iterators';
import type {
  DeltaApplier,
  EmptyDeltaGroupPredicate,
  IUndoRedoHistory,
  StrategyPayloadArgs,
  UndoRedoHistoryOptions,
  UndoStrategyFn
} from './types';
import {StdRingDeque} from "../../containers/ring-queue";

const DEFAULT_INITIAL_CAPACITY = 16;
const MAX_SAFE_CAPACITY = 1 << 30;

function createReentrancyError(method: string): StdError<'ERR_INVALID_STATE', { readonly method: string }> {
  return new StdError<'ERR_INVALID_STATE', { readonly method: string }>(
    `Cannot invoke ${method}() while another history operation is executing`,
    {
      code: 'ERR_INVALID_STATE',
      context: { method },
    }
  );
}

/**
 * Behavioral undo/redo state machine backed by a bounded `StdRingDeque`.
 * Dispatches domain `do`-strategies against `target` and runs `undo`/`redo`
 * through a single symmetric `applyDeltas` patch-inversion callback.
 */
const UNDO_REDO_HISTORY_BRAND: unique symbol = /*#__PURE__*/ Symbol.for(
  'jsus-store.UndoRedoHistory'
);

export class UndoRedoHistory<
  TTarget,
  TDeltaGroup,
  TStrategies extends Record<string, UndoStrategyFn<TTarget, TDeltaGroup>>
> implements IUndoRedoHistory<TTarget, TDeltaGroup, TStrategies>, IUndoRedoHistoryView<TDeltaGroup> {
  /** @internal */
  readonly _ring: StdRingDeque<TDeltaGroup>;
  /** @internal */
  _cursor: number;

  private readonly _target: TTarget;
  private readonly _strategies: Map<keyof TStrategies, (target: TTarget, payload?: unknown) => TDeltaGroup>;
  private readonly _applyDeltas: DeltaApplier<TTarget, TDeltaGroup>;
  private readonly _isEmptyGroup: EmptyDeltaGroupPredicate<TDeltaGroup> | undefined;
  private readonly _maxCapacity: number;
  private _isExecuting: boolean;

  constructor(options: UndoRedoHistoryOptions<TTarget, TDeltaGroup, TStrategies>) {
    if (options === null || typeof options !== 'object') {
      throw new StdError<'ERR_INVALID_TYPE'>('UndoRedoHistory options must be a non-null object', {
        code: 'ERR_INVALID_TYPE',
      });
    }

    if (options.strategies === null || typeof options.strategies !== 'object') {
      throw new StdError<'ERR_INVALID_TYPE'>('UndoRedoHistory strategies must be a non-null object', {
        code: 'ERR_INVALID_TYPE',
      });
    }

    if (typeof options.applyDeltas !== 'function') {
      throw new StdError<'ERR_INVALID_TYPE'>('UndoRedoHistory applyDeltas must be a function', {
        code: 'ERR_INVALID_TYPE',
      });
    }

    if (options.isEmptyGroup !== undefined && typeof options.isEmptyGroup !== 'function') {
      throw new StdError<'ERR_INVALID_TYPE'>(
        'UndoRedoHistory isEmptyGroup must be a function if provided',
        { code: 'ERR_INVALID_TYPE' }
      );
    }

    let maxCap = MAX_SAFE_CAPACITY;
    if (options.maxCapacity !== undefined) {
      const rawMax = options.maxCapacity;
      if (
        !Number.isInteger(rawMax) || rawMax < 1 ||
        rawMax > MAX_SAFE_CAPACITY
      ) {
        throw new StdError<'ERR_INVALID_ARGUMENT', { readonly maxCapacity: unknown }>(
          `maxCapacity must be an integer between 1 and ${MAX_SAFE_CAPACITY}, got ${String(rawMax)}`,
          {
            code: 'ERR_INVALID_ARGUMENT',
            context: { maxCapacity: rawMax },
          }
        );
      }
      maxCap = rawMax;
    }

    let initialCap = maxCap < DEFAULT_INITIAL_CAPACITY ? maxCap : DEFAULT_INITIAL_CAPACITY;
    if (options.initialCapacity !== undefined) {
      const rawInit = options.initialCapacity;
      if (
        !Number.isInteger(rawInit) || rawInit < 1 ||
        rawInit > MAX_SAFE_CAPACITY
      ) {
        throw new StdError<'ERR_INVALID_ARGUMENT', { readonly initialCapacity: unknown }>(
          `initialCapacity must be an integer between 1 and ${MAX_SAFE_CAPACITY}, got ${String(rawInit)}`,
          {
            code: 'ERR_INVALID_ARGUMENT',
            context: { initialCapacity: rawInit },
          }
        );
      }
      initialCap = rawInit < maxCap ? rawInit : maxCap;
    }

    const strategyMap = new Map<keyof TStrategies, (target: TTarget, payload?: unknown) => TDeltaGroup>();
    const keys = Object.keys(options.strategies) as Array<keyof TStrategies>;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const fn = options.strategies[key];
      if (typeof fn !== 'function') {
        throw new StdError<'ERR_INVALID_TYPE', { readonly actionKey: PropertyKey }>(
          `Strategy "${String(key)}" must be a function`,
          {
            code: 'ERR_INVALID_TYPE',
            context: { actionKey: key },
          }
        );
      }
      strategyMap.set(key, fn as unknown as (target: TTarget, payload?: unknown) => TDeltaGroup);
    }

    this._target = options.target;
    this._strategies = strategyMap;
    this._applyDeltas = options.applyDeltas;
    this._isEmptyGroup = options.isEmptyGroup;
    this._maxCapacity = maxCap;
    this._ring = new StdRingDeque<TDeltaGroup>({
      initialCapacity: initialCap,
      maxCapacity: maxCap
    });
    this._cursor = 0;
    this._isExecuting = false;
  }

  get target(): TTarget {
    return this._target;
  }

  get size(): number {
    return this._ring._size;
  }

  get undoCount(): number {
    return this._cursor;
  }

  get redoCount(): number {
    return this._ring._size - this._cursor;
  }

  get cursor(): number {
    return this._cursor;
  }

  get maxCapacity(): number {
    return this._maxCapacity;
  }

  get isEmpty(): boolean {
    return this._ring._size === 0;
  }

  get canUndo(): boolean {
    return this._cursor > 0;
  }

  get canRedo(): boolean {
    return this._cursor < this._ring._size;
  }

  get isExecuting(): boolean {
    return this._isExecuting;
  }

  do<K extends keyof TStrategies>(
    actionKey: K,
    ...args: StrategyPayloadArgs<TStrategies[K]>
  ): boolean;
  do(actionKey: keyof TStrategies, payload?: unknown): boolean {
    if (this._isExecuting) {
      throw createReentrancyError('do');
    }

    const strategy = this._strategies.get(actionKey);
    if (strategy === undefined) {
      throw new StdError<'ERR_NOT_FOUND', { readonly actionKey: PropertyKey }>(
        `Unknown undo/redo strategy: "${String(actionKey)}"`,
        {
          code: 'ERR_NOT_FOUND',
          context: { actionKey },
        }
      );
    }

    let undoGroup: TDeltaGroup;
    let isEmpty = false;

    this._isExecuting = true;
    try {
      undoGroup = strategy(this._target, payload);
      if (this._isEmptyGroup !== undefined) {
        isEmpty = this._isEmptyGroup(undoGroup);
      }
    } finally {
      this._isExecuting = false;
    }

    if (isEmpty) {
      return false;
    }

    const ring = this._ring;
    const cursor = this._cursor;

    while (ring._size > cursor) {
      ring.popBack();
    }

    ring.pushBackOverwrite(undoGroup);
    this._cursor = ring._size;
    return true;
  }

  undo(): boolean {
    if (this._isExecuting) {
      throw createReentrancyError('undo');
    }

    const cursor = this._cursor;
    if (cursor === 0) {
      return false;
    }

    const targetIndex = cursor - 1;
    const ring = this._ring;
    const undoGroup = ring.unsafeAt(targetIndex);
    let redoGroup: TDeltaGroup;

    this._isExecuting = true;
    try {
      redoGroup = this._applyDeltas(this._target, undoGroup);
    } finally {
      this._isExecuting = false;
    }

    ring.unsafeSet(targetIndex, redoGroup);
    this._cursor = targetIndex;
    return true;
  }

  redo(): boolean {
    if (this._isExecuting) {
      throw createReentrancyError('redo');
    }

    const cursor = this._cursor;
    const ring = this._ring;
    if (cursor >= ring._size) {
      return false;
    }

    const redoGroup = ring.unsafeAt(cursor);
    let undoGroup: TDeltaGroup;

    this._isExecuting = true;
    try {
      undoGroup = this._applyDeltas(this._target, redoGroup);
    } finally {
      this._isExecuting = false;
    }

    ring.unsafeSet(cursor, undoGroup);
    this._cursor = cursor + 1;
    return true;
  }

  undoSteps(count: number): number {
    if (this._isExecuting) {
      throw createReentrancyError('undoSteps');
    }

    if (!Number.isInteger(count) || count < 0) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly count: unknown }>(
        `undoSteps count must be a non-negative integer, got ${String(count)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { count },
        }
      );
    }

    const steps = count < this._cursor ? count : this._cursor;
    for (let i = 0; i < steps; i++) {
      this.undo();
    }
    return steps;
  }

  redoSteps(count: number): number {
    if (this._isExecuting) {
      throw createReentrancyError('redoSteps');
    }

    if (!Number.isInteger(count) || count < 0) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly count: unknown }>(
        `redoSteps count must be a non-negative integer, got ${String(count)}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { count },
        }
      );
    }

    const available = this._ring._size - this._cursor;
    const steps = count < available ? count : available;
    for (let i = 0; i < steps; i++) {
      this.redo();
    }
    return steps;
  }

  undoAll(): number {
    return this.undoSteps(this._cursor);
  }

  redoAll(): number {
    return this.redoSteps(this._ring._size - this._cursor);
  }

  goTo(targetCursor: number): number {
    if (this._isExecuting) {
      throw createReentrancyError('goTo');
    }

    const size = this._ring._size;
    if (
      !Number.isInteger(targetCursor) || targetCursor < 0 ||
      targetCursor > size
    ) {
      throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly targetCursor: unknown; readonly size: number }>(
        `targetCursor must be an integer between 0 and ${size}, got ${String(targetCursor)}`,
        {
          code: 'ERR_OUT_OF_BOUNDS',
          context: { targetCursor, size },
        }
      );
    }

    const current = this._cursor;
    if (targetCursor < current) {
      return this.undoSteps(current - targetCursor);
    }
    if (targetCursor > current) {
      return this.redoSteps(targetCursor - current);
    }
    return 0;
  }

  peekUndo(): TDeltaGroup | undefined {
    const cursor = this._cursor;
    return cursor > 0 ? this._ring.unsafeAt(cursor - 1) : undefined;
  }

  peekRedo(): TDeltaGroup | undefined {
    const cursor = this._cursor;
    return cursor < this._ring._size ? this._ring.unsafeAt(cursor) : undefined;
  }

  clear(): void {
    if (this._isExecuting) {
      throw createReentrancyError('clear');
    }

    this._ring.clear();
    this._cursor = 0;
  }

  clearRedo(): void {
    if (this._isExecuting) {
      throw createReentrancyError('clearRedo');
    }

    const ring = this._ring;
    const cursor = this._cursor;
    while (ring._size > cursor) {
      ring.popBack();
    }
  }

  undoIterator(): IBidirectionalIterator<TDeltaGroup> {
    return new UndoIterator<TDeltaGroup>(this);
  }

  reverseUndoIterator(): IBidirectionalIterator<TDeltaGroup> {
    return new ReverseUndoIterator<TDeltaGroup>(this);
  }

  redoIterator(): IBidirectionalIterator<TDeltaGroup> {
    return new RedoIterator<TDeltaGroup>(this);
  }

  reverseRedoIterator(): IBidirectionalIterator<TDeltaGroup> {
    return new ReverseRedoIterator<TDeltaGroup>(this);
  }

  get [Symbol.toStringTag](): string {
    return 'UndoRedoHistory';
  }

  toString(): string {
    return `UndoRedoHistory(undo=${this._cursor}, redo=${this._ring._size - this._cursor}, maxCapacity=${this._maxCapacity})`;
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return this.toString();
  }

  /**
   * Tree-shakable type guard checking whether `value` is an `UndoRedoHistory` instance
   * without using `instanceof` or the `in` operator.
   */
  static isUndoRedoHistory<
    TTarget = unknown,
    TDeltaGroup = unknown,
    TStrategies extends Record<string, UndoStrategyFn<TTarget, TDeltaGroup>> = Record<
      string,
      UndoStrategyFn<TTarget, TDeltaGroup>
    >
  >(value: unknown): value is UndoRedoHistory<TTarget, TDeltaGroup, TStrategies> {
    return (
      typeof value === 'object' &&
      value !== null &&
      (value as { readonly [UNDO_REDO_HISTORY_BRAND]?: unknown })[UNDO_REDO_HISTORY_BRAND] === true
    );
  }

}

/*#__PURE__*/ Object.defineProperty(UndoRedoHistory.prototype, UNDO_REDO_HISTORY_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});


/**
 * Standalone tree-shakable type guard checking whether `value` is an `UndoRedoHistory` instance.
 */
export function isUndoRedoHistory<
  TTarget = unknown,
  TDeltaGroup = unknown,
  TStrategies extends Record<string, UndoStrategyFn<TTarget, TDeltaGroup>> = Record<
    string,
    UndoStrategyFn<TTarget, TDeltaGroup>
  >
>(value: unknown): value is UndoRedoHistory<TTarget, TDeltaGroup, TStrategies> {
  return UndoRedoHistory.isUndoRedoHistory<TTarget, TDeltaGroup, TStrategies>(value);
}