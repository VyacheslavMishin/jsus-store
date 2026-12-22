import type { IBidirectionalIterator } from '../../core';

/**
 * Delta-application callback used by `undo()` and `redo()`.
 * Mutates `target` according to `group` and returns the inverse delta group
 * ready to reverse those mutations on a subsequent pass in the opposite direction.
 */
export type DeltaApplier<TTarget, TDeltaGroup> = (
  target: TTarget,
  group: TDeltaGroup
) => TDeltaGroup;

/**
 * Optional runtime predicate used by `do()` to detect no-op delta groups.
 * When it returns `true`, the step is not recorded and the redo tail is preserved.
 */
export type EmptyDeltaGroupPredicate<TDeltaGroup> = (group: TDeltaGroup) => boolean;

/**
 * Base constraint for a single `do`-strategy function.
 * Accepts `target` and at most one typed `payload` argument, returning an undo delta group.
 */
export type UndoStrategyFn<TTarget, TDeltaGroup> = (
  target: TTarget,
  payload: never
) => TDeltaGroup;

/**
 * Compile-time validator forbidding strategies that return `void` or potentially `undefined`
 * while rejecting more than one payload argument.
 */
export type ValidatedStrategyMap<
  TTarget,
  TDeltaGroup,
  TStrategies extends Record<string, UndoStrategyFn<TTarget, TDeltaGroup>>
> = {
  [K in keyof TStrategies]: TStrategies[K] extends (
      target: TTarget,
      ...args: infer TArgs
    ) => infer TReturn
    ? [TReturn] extends [void]
      ? never
      : undefined extends TReturn
        ? unknown extends TReturn
          ? (target: TTarget, ...args: TArgs) => TReturn
          : never
        : TArgs extends [] | [payload?: unknown]
          ? (target: TTarget, ...args: TArgs) => TReturn
          : never
    : never;
};

/**
 * Extracts the exact `do(actionKey, ...)` payload parameter tuple for a given strategy.
 * - 1-arg strategy `(target) => ...` -> `[]` (no payload allowed)
 * - Optional 2nd arg `(target, payload?) => ...` -> `[payload?: TPayload]`
 * - Required 2nd arg `(target, payload) => ...` -> `[payload: TPayload]`
 */
export type StrategyPayloadArgs<TStrategy> = TStrategy extends (
    target: never,
    ...args: infer TArgs
  ) => unknown
  ? TArgs extends []
    ? []
    : [] extends TArgs
      ? TArgs
      : TArgs extends [payload: infer TPayload]
        ? undefined extends TPayload
          ? [payload?: TPayload]
          : [payload: TPayload]
        : never
  : never;

/**
 * Configuration options for constructing an `UndoRedoHistory` instance.
 */
export interface UndoRedoHistoryOptions<
  TTarget,
  TDeltaGroup,
  TStrategies extends Record<string, UndoStrategyFn<TTarget, TDeltaGroup>>
> {
  /**
   * Tracked target data structure or domain context passed to every strategy and `applyDeltas`.
   */
  readonly target: TTarget;

  /**
   * Static registry of `do`-strategies mutating `target` directly and returning undo delta groups.
   */
  readonly strategies: TStrategies & ValidatedStrategyMap<TTarget, TDeltaGroup, TStrategies>;

  /**
   * Unified delta applier invoked by `undo()` and `redo()` to mutate `target` and produce inverse deltas.
   */
  readonly applyDeltas: DeltaApplier<TTarget, TDeltaGroup>;

  /**
   * Maximum number of history entries retained in the circular buffer.
   * Defaults to the largest safe 32-bit ring capacity (`1 << 30`).
   */
  readonly maxCapacity?: number;

  /**
   * Optional initial backing capacity (rounded up to a power of two, lazily grown up to `maxCapacity`).
   */
  readonly initialCapacity?: number;

  /**
   * Optional predicate for skipping empty undo delta groups returned by `do`-strategies.
   *
   * @remarks TypeScript infers `TDeltaGroup` from `strategies` / `applyDeltas` in property order:
   * declare `isEmptyGroup` after them (or pass the generics explicitly), otherwise its parameter
   * is typed as `unknown`.
   */
  readonly isEmptyGroup?: EmptyDeltaGroupPredicate<TDeltaGroup>;
}

/**
 * Behavioral undo/redo state machine backed by a bounded circular buffer (`StdRingDeque`)
 * with cursor tracking, `do`-strategy dispatch, and unified patch inversion.
 */
export interface IUndoRedoHistory<
  TTarget,
  TDeltaGroup,
  TStrategies extends Record<string, UndoStrategyFn<TTarget, TDeltaGroup>>
> {
  /**
   * Tracked target instance passed to strategies and `applyDeltas`.
   */
  readonly target: TTarget;

  /**
   * Total number of stored history entries (`undoCount + redoCount`).
   */
  readonly size: number;

  /**
   * Number of available undo steps (`cursor`).
   */
  readonly undoCount: number;

  /**
   * Number of available redo steps (`size - cursor`).
   */
  readonly redoCount: number;

  /**
   * Current timeline cursor position in `[0 .. size]`.
   */
  readonly cursor: number;

  /**
   * Maximum number of entries the history buffer can hold before evicting the oldest undo step.
   */
  readonly maxCapacity: number;

  /**
   * Indicates whether the history contains zero entries (`size === 0`).
   */
  readonly isEmpty: boolean;

  /**
   * Indicates whether at least one undo step is available (`cursor > 0`).
   */
  readonly canUndo: boolean;

  /**
   * Indicates whether at least one redo step is available (`cursor < size`).
   */
  readonly canRedo: boolean;

  /**
   * Indicates whether a `do`, `undo`, or `redo` transition is currently executing.
   */
  readonly isExecuting: boolean;

  /**
   * Executes the registered `do`-strategy for `actionKey`, recording its undo delta group.
   * Truncates any pending redo entries on success (unless skipped by `isEmptyGroup`).
   * @returns `true` if a step was recorded; `false` if skipped as empty by `isEmptyGroup`.
   */
  do<K extends keyof TStrategies>(
    actionKey: K,
    ...args: StrategyPayloadArgs<TStrategies[K]>
  ): boolean;

  /**
   * Reverts the most recent undo entry via `applyDeltas` and stores the returned redo group in-place.
   * @returns `true` if a step was undone; `false` if `canUndo` is `false`.
   */
  undo(): boolean;

  /**
   * Re-applies the next redo entry via `applyDeltas` and stores the returned undo group in-place.
   * @returns `true` if a step was redone; `false` if `canRedo` is `false`.
   */
  redo(): boolean;

  /**
   * Reverts up to `count` undo steps sequentially.
   * @returns Number of steps actually undone.
   */
  undoSteps(count: number): number;

  /**
   * Re-applies up to `count` redo steps sequentially.
   * @returns Number of steps actually redone.
   */
  redoSteps(count: number): number;

  /**
   * Reverts all currently available undo entries (`cursor -> 0`).
   * @returns Number of steps undone.
   */
  undoAll(): number;

  /**
   * Re-applies all currently available redo entries (`cursor -> size`).
   * @returns Number of steps redone.
   */
  redoAll(): number;

  /**
   * Moves the timeline cursor to `targetCursor` (`0 .. size`), running `undo` or `redo` steps as needed.
   * @returns Number of steps executed.
   */
  goTo(targetCursor: number): number;

  /**
   * Returns the next undo delta group that would be passed to `applyDeltas` on `undo()`, or `undefined`.
   */
  peekUndo(): TDeltaGroup | undefined;

  /**
   * Returns the next redo delta group that would be passed to `applyDeltas` on `redo()`, or `undefined`.
   */
  peekRedo(): TDeltaGroup | undefined;

  /**
   * Clears all stored undo and redo entries and resets `cursor` to `0`.
   */
  clear(): void;

  /**
   * Discards all pending redo entries beyond `cursor` while keeping the undo branch intact.
   */
  clearRedo(): void;

  /**
   * Creates a reusable bidirectional iterator over undo groups in undo execution order (`cursor - 1 -> 0`).
   */
  undoIterator(): IBidirectionalIterator<TDeltaGroup>;

  /**
   * Creates a reusable bidirectional iterator over undo groups in chronological order (`0 -> cursor - 1`).
   */
  reverseUndoIterator(): IBidirectionalIterator<TDeltaGroup>;

  /**
   * Creates a reusable bidirectional iterator over redo groups in redo execution order (`cursor -> size - 1`).
   */
  redoIterator(): IBidirectionalIterator<TDeltaGroup>;

  /**
   * Creates a reusable bidirectional iterator over redo groups in reverse order (`size - 1 -> cursor`).
   */
  reverseRedoIterator(): IBidirectionalIterator<TDeltaGroup>;
}