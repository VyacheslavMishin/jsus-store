// src/errors/interfaces.ts

/**
 * Default machine-readable error code assigned when none is specified.
 */
export type DefaultStdErrorCode = 'ERR_UNKNOWN';

/**
 * Construction options for {@link IStdError}.
 *
 * @template TCode String literal or string union representing the machine-readable error code.
 * @template TContext Structured diagnostic metadata attached to the error instance.
 */
export interface IStdErrorOptions<TCode extends string = string, TContext = undefined> {
  /**
   * Machine-readable error code used for programmatic branching (recommended format: `'ERR_*'`).
   *
   * @default 'ERR_UNKNOWN'
   */
  readonly code?: TCode;

  /**
   * Structured diagnostic metadata associated with the error occurrence.
   *
   * @default undefined
   */
  readonly context?: TContext;

  /**
   * Underlying error or value that caused this error to be thrown.
   *
   * @default undefined
   */
  readonly cause?: unknown;

  /**
   * Controls whether a V8/runtime call stack trace is captured during construction.
   * Setting this to `false` avoids stack capture overhead on hot error paths.
   *
   * @default true
   */
  readonly captureStack?: boolean;
}

/**
 * Options for normalizing an arbitrary caught value via {@link IStdErrorConstructor.from}.
 *
 * @template TCode String literal or string union representing the fallback or override error code.
 * @template TContext Structured diagnostic metadata attached when wrapping or enriching the error.
 */
export interface IStdErrorFromOptions<TCode extends string = string, TContext = undefined> {
  /**
   * Fallback error code used when the source value does not already carry a string `code`,
   * or override code when `overrideCode` is `true`.
   *
   * @default 'ERR_UNKNOWN'
   */
  readonly code?: TCode;

  /**
   * When `true`, replaces an existing `StdError` code with {@link code} instead of preserving it.
   *
   * @default false
   */
  readonly overrideCode?: boolean;

  /**
   * Optional diagnostic context to attach when wrapping a non-`StdError` value
   * (or when enriching an existing `StdError` that has `context === undefined`).
   */
  readonly context?: TContext;

  /**
   * Optional fallback message used when the source value is not an `Error` instance
   * and lacks a non-empty string `message` property.
   */
  readonly fallbackMessage?: string;

  /**
   * Controls stack trace capture if a new `StdError` instance must be allocated.
   *
   * @default true
   */
  readonly captureStack?: boolean;
}

/**
 * JSON-safe plain object representation produced by {@link IStdError.toJSON}.
 *
 * @template TCode Machine-readable error code type.
 * @template TContext Structured diagnostic metadata type.
 */
export interface ISerializedStdError<TCode extends string = string, TContext = unknown> {
  /**
   * Error class name (e.g., `'StdError'`, `'TimeoutError'`).
   */
  readonly name: string;

  /**
   * Machine-readable error code.
   */
  readonly code: TCode;

  /**
   * Human-readable error description.
   */
  readonly message: string;

  /**
   * Structured diagnostic metadata, if present.
   */
  readonly context?: TContext;

  /**
   * Serialized underlying cause, if present.
   */
  readonly cause?: unknown;

  /**
   * Captured call stack string, if available.
   */
  readonly stack?: string;

  /**
   * Serialized nested errors when wrapping an `AggregateError`-like object.
   */
  readonly errors?: readonly unknown[];

  /**
   * Serialized suppressed error when wrapping a `SuppressedError`-like object.
   */
  readonly suppressed?: unknown;
}

/**
 * Standardized, monomorphic, cross-realm-safe base error contract for `jsus-store`.
 *
 * Designed for zero-overhead V8 Hidden Classes, `Symbol.for`-based cross-realm type guards
 * without `instanceof`, structured context preservation, and safe JSON serialization.
 *
 * @template TCode Machine-readable error code type.
 * @template TContext Structured diagnostic metadata type.
 */
export interface IStdError<TCode extends string = string, TContext = unknown> extends Error {
  /**
   * Specific error class name.
   */
  readonly name: string;

  /**
   * Machine-readable error code used for discriminated union narrowing and programmatic handling.
   */
  readonly code: TCode;

  /**
   * Structured diagnostic metadata attached at error creation time.
   * Always initialized on the instance to preserve a monomorphic V8 Hidden Class.
   */
  readonly context: TContext;

  /**
   * Underlying error or value that triggered this error.
   * Always initialized on the instance to preserve a monomorphic V8 Hidden Class.
   */
  readonly cause: unknown;

  /**
   * Serializes the error (including non-enumerable `name`, `message`, `stack`, and nested `cause`)
   * into a cycle-safe plain object suitable for `JSON.stringify` and structured logging.
   */
  toJSON(): ISerializedStdError<TCode, TContext>;
}

/**
 * Static constructor and Go-inspired cause-chain inspection helpers for `StdError`.
 */
export interface IStdErrorConstructor {
  /**
   * Creates a new {@link IStdError} instance with a monomorphic V8 property layout.
   *
   * @template TCode Machine-readable error code type.
   * @template TContext Structured diagnostic metadata type.
   * @param message Human-readable error message.
   * @param options Optional code, structured context, underlying cause, and stack capture flag.
   */
  new <TCode extends string = DefaultStdErrorCode, TContext = undefined>(
    message: string,
    options?: IStdErrorOptions<TCode, TContext>
  ): IStdError<TCode, TContext>;

  /**
   * Idempotently normalizes an unknown thrown value into an {@link IStdError}.
   *
   * - If `error` is already a `StdError` and neither `overrideCode` nor a new `context` is needed,
   *   returns `error` directly without allocating a new instance.
   * - Reconstructs `StdError` from `structuredClone` / `postMessage` error payloads preserving `code` and `cause`.
   *
   * @template TCode Fallback or override error code type.
   * @template TContext Structured diagnostic metadata type.
   */
  from<TCode extends string = DefaultStdErrorCode, TContext = undefined>(
    error: unknown,
    options?: IStdErrorFromOptions<TCode, TContext>
  ): IStdError<TCode, TContext>;

  /**
   * Checks whether `error` (or any error in its `.cause` chain when `deep` is `true`)
   * carries the specified machine-readable `code`.
   *
   * Traverses `.cause` using a bounded Smi depth counter (`maxDepth = 16`) with zero heap allocations.
   *
   * @param error Value caught in a `try/catch` block or rejection handler.
   * @param code Expected error code (e.g., `'ERR_TIMEOUT'`).
   * @param deep Whether to inspect nested `.cause` entries recursively.
   * @default deep true
   */
  hasCode(error: unknown, code: string, deep?: boolean): boolean;

  /**
   * Walks `error` and its `.cause` chain to find the first value matching `predicate`.
   *
   * Uses a bounded Smi depth counter (`maxDepth = 16`) with zero heap allocations.
   *
   * @template T Narrowed target error type.
   */
  findCause<T>(
    error: unknown,
    predicate: (current: unknown) => current is T
  ): T | undefined;

  /**
   * Walks `error` and its `.cause` chain to find the first value matching `predicate`.
   *
   * Uses a bounded Smi depth counter (`maxDepth = 16`) with zero heap allocations.
   */
  findCause(
    error: unknown,
    predicate: (current: unknown) => boolean
  ): unknown;
}
