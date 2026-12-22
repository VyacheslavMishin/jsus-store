// src/errors/std-error.ts

import type {
  DefaultStdErrorCode,
  ISerializedStdError,
  IStdError,
  IStdErrorFromOptions,
  IStdErrorOptions,
} from './interfaces';

/**
 * Global cross-realm symbol used to identify {@link StdError} instances
 * without relying on `instanceof` or prototype identity.
 */
const STD_ERROR_BRAND: unique symbol = Symbol.for('jsus-store.StdError');

/**
 * Maximum depth traversed when inspecting `.cause` chains to guard against
 * cyclic references with zero heap allocations.
 */
const MAX_CAUSE_DEPTH = 16;

/**
 * Default fallback error code when none is provided.
 */
const DEFAULT_ERROR_CODE: DefaultStdErrorCode = 'ERR_UNKNOWN';

const hasOwn = Object.prototype.hasOwnProperty;

interface ErrorConstructorWithStackLimit {
  stackTraceLimit?: number;
}

/**
 * Checks whether a value is a non-null object.
 */
function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/**
 * Extracts a safe string message from an arbitrary thrown value.
 */
function extractErrorMessage(error: unknown, fallbackMessage?: string): string {
  if (typeof error === 'string') {
    return error.length > 0 ? error : (fallbackMessage ?? 'Unknown error');
  }
  if (isObjectRecord(error) && typeof error.message === 'string' && error.message.length > 0) {
    return error.message;
  }
  if (fallbackMessage !== undefined) {
    return fallbackMessage;
  }
  if (error === null) {
    return 'Null error thrown';
  }
  if (error === undefined) {
    return 'Undefined error thrown';
  }
  return String(error);
}

/**
 * Produces a cycle-safe, JSON-friendly clone of an arbitrary value up to `MAX_CAUSE_DEPTH`.
 */
function sanitizeForJson(value: unknown, depth: number, seen: Set<object> | null): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'bigint') {
      return value.toString();
    }
    if (typeof value === 'function' || typeof value === 'symbol') {
      return undefined;
    }
    return value;
  }

  if (depth >= MAX_CAUSE_DEPTH) {
    return '[MaxDepthExceeded]';
  }

  if (isStdError(value)) {
    return value.toJSON();
  }

  const activeSeen = seen ?? new Set<object>();
  if (activeSeen.has(value)) {
    return '[Circular]';
  }
  activeSeen.add(value);

  const nextDepth = (depth + 1) | 0;

  if (Array.isArray(value)) {
    const len = value.length;
    const out = new Array<unknown>(len);
    for (let i = 0; i < len; i = (i + 1) | 0) {
      out[i] = sanitizeForJson(value[i], nextDepth, activeSeen);
    }
    activeSeen.delete(value);
    return out;
  }

  const record = value as Record<string, unknown>;

  if (
    (typeof record.name === 'string' && typeof record.message === 'string')
  ) {
    const serialized: Record<string, unknown> = {
      name: record.name,
      message: record.message,
    };

    if (typeof record.code === 'string') {
      serialized.code = record.code;
    }
    if (record.context !== undefined) {
      serialized.context = sanitizeForJson(record.context, nextDepth, activeSeen);
    }
    if (record.cause !== undefined) {
      serialized.cause = sanitizeForJson(record.cause, nextDepth, activeSeen);
    }
    if (Array.isArray(record.errors)) {
      serialized.errors = sanitizeForJson(record.errors, nextDepth, activeSeen);
    }
    if (record.suppressed !== undefined) {
      serialized.suppressed = sanitizeForJson(record.suppressed, nextDepth, activeSeen);
    }
    if (typeof record.stack === 'string') {
      serialized.stack = record.stack;
    }

    activeSeen.delete(value);
    return serialized;
  }

  if (typeof record.toJSON === 'function') {
    const customJson = (record.toJSON as () => unknown).call(value);
    const result = sanitizeForJson(customJson, nextDepth, activeSeen);
    activeSeen.delete(value);
    return result;
  }

  const keys = Object.keys(record);
  const plain: Record<string, unknown> = {};
  for (let i = 0; i < keys.length; i = (i + 1) | 0) {
    const key = keys[i]!;
    const propVal = record[key];
    const sanitizedProp = sanitizeForJson(propVal, nextDepth, activeSeen);
    if (sanitizedProp !== undefined) {
      plain[key] = sanitizedProp;
    }
  }

  activeSeen.delete(value);
  return plain;
}
/**
 * Standardized, monomorphic, cross-realm-safe base error class for `jsus-store`.
 *
 * Features:
 * - Fixed property layout (`name`, `code`, `context`, `cause`) for monomorphic V8 Hidden Classes.
 * - Cross-realm brand check via `Symbol.for('jsus-store.StdError')` on the prototype (0 bytes per instance).
 * - Optional stack trace suppression (`captureStack: false`) for hot paths.
 * - Cycle-safe `toJSON()` serialization for structured loggers.
 * - Go-inspired `.cause` chain inspection via {@link StdError.hasCode} and {@link StdError.findCause}.
 *
 * @template TCode Machine-readable error code type.
 * @template TContext Structured diagnostic metadata type.
 */
export class StdError<
  TCode extends string = DefaultStdErrorCode,
  TContext = undefined,
>
  extends Error
  implements IStdError<TCode, TContext>
{
  public override readonly name: string = 'StdError';
  public readonly code: TCode;
  public readonly context: TContext;
  public override readonly cause: unknown;

  constructor(message: string, options?: IStdErrorOptions<TCode, TContext>) {
    const captureStack = options?.captureStack !== false;

    if (captureStack) {
      super(message);
    } else {
      const errorCtor = Error as ErrorConstructorWithStackLimit;
      const prevLimit = errorCtor.stackTraceLimit;
      const hasNumericLimit = typeof prevLimit === 'number';
      if (hasNumericLimit) {
        errorCtor.stackTraceLimit = 0;
      }
      try {
        super(message);
      } finally {
        if (hasNumericLimit) {
          errorCtor.stackTraceLimit = prevLimit;
        }
      }
    }

    // Initialize all fields in a deterministic order to preserve a single V8 Hidden Class.
    this.code = (options?.code ?? DEFAULT_ERROR_CODE) as TCode;
    this.context = options?.context as TContext;
    this.cause = options?.cause;
  }

  /**
   * Idempotently normalizes an arbitrary thrown value into a {@link StdError}.
   *
   * @template TCode Fallback or override error code type. Defaults to `string`: an existing
   *   `StdError` (or a record with a `code` field) keeps its own code unless `overrideCode` is set,
   *   so without an explicit type argument the resulting code is not known statically.
   * @template TContext Structured diagnostic metadata type.
   */
  public static from<TCode extends string = string, TContext = undefined>(
    error: unknown,
    options?: IStdErrorFromOptions<TCode, TContext>
  ): StdError<TCode, TContext> {
    const hasCustomContext = options !== undefined && hasOwn.call(options, 'context');
    const overrideCode = options?.overrideCode === true;

    if (isStdError(error)) {
      const needsNewCode =
        overrideCode && options?.code !== undefined && error.code !== options.code;
      const needsNewContext =
        hasCustomContext && error.context === undefined && options.context !== undefined;

      if (!needsNewCode && !needsNewContext) {
        return error as unknown as StdError<TCode, TContext>;
      }

      const wrapped = new StdError<TCode, TContext>(error.message, {
        code: (needsNewCode ? options!.code : error.code) as TCode,
        context: (needsNewContext ? options!.context : error.context) as TContext,
        cause: error.cause !== undefined ? error.cause : error,
        captureStack: options?.captureStack,
      });
      if (typeof error.stack === 'string') {
        wrapped.stack = error.stack;
      }
      return wrapped;
    }

    const record = isObjectRecord(error) ? error : null;
    const existingCode =
      record !== null && typeof record.code === 'string' ? record.code : undefined;
    const resolvedCode = (
      overrideCode && options?.code !== undefined
        ? options.code
        : (existingCode ?? options?.code ?? DEFAULT_ERROR_CODE)
    ) as TCode;

    const resolvedContext = (
      hasCustomContext
        ? options!.context
        : record !== null && hasOwn.call(record, 'context')
          ? record.context
          : undefined
    ) as TContext;

    const resolvedCause =
      record !== null && hasOwn.call(record, 'cause') && record.cause !== undefined
        ? record.cause
        : error;

    const message = extractErrorMessage(error, options?.fallbackMessage);

    const normalized = new StdError<TCode, TContext>(message, {
      code: resolvedCode,
      context: resolvedContext,
      cause: resolvedCause,
      captureStack: options?.captureStack,
    });

    if (record !== null && typeof record.stack === 'string') {
      normalized.stack = record.stack;
    }

    return normalized;
  }

  /**
   * Checks whether `error` (or any error in its `.cause` chain when `deep` is `true`)
   * carries the specified machine-readable `code`.
   *
   * Traverses `.cause` using a bounded Smi depth counter (`maxDepth = 16`) with zero heap allocations.
   */
  public static hasCode(error: unknown, code: string, deep = true): boolean {
    if (!isObjectRecord(error)) {
      return false;
    }
    if (error.code === code) {
      return true;
    }
    if (!deep) {
      return false;
    }

    let current: unknown = error.cause;
    let depth = 1;

    while (isObjectRecord(current) && depth < MAX_CAUSE_DEPTH) {
      if (current.code === code) {
        return true;
      }
      current = current.cause;
      depth = (depth + 1) | 0;
    }

    return false;
  }

  /**
   * Walks `error` and its `.cause` chain to find the first value matching `predicate`.
   *
   * Uses a bounded Smi depth counter (`maxDepth = 16`) with zero heap allocations.
   */
  public static findCause<T>(
    error: unknown,
    predicate: (current: unknown) => current is T
  ): T | undefined;
  public static findCause(
    error: unknown,
    predicate: (current: unknown) => boolean
  ): unknown;
  public static findCause(
    error: unknown,
    predicate: (current: unknown) => boolean
  ): unknown {
    let current: unknown = error;
    let depth = 0;

    while (current !== undefined && current !== null && depth < MAX_CAUSE_DEPTH) {
      if (predicate(current)) {
        return current;
      }
      if (!isObjectRecord(current)) {
        break;
      }
      current = current.cause;
      depth = (depth + 1) | 0;
    }

    return undefined;
  }

  /**
   * Serializes the error into a cycle-safe plain object suitable for `JSON.stringify`
   * and structured logging pipelines.
   */
  public toJSON(): ISerializedStdError<TCode, TContext> {
    const result: {
      name: string;
      code: TCode;
      message: string;
      context?: TContext;
      cause?: unknown;
      stack?: string;
      errors?: readonly unknown[];
      suppressed?: unknown;
    } = {
      name: this.name,
      code: this.code,
      message: this.message,
    };

    if (this.context !== undefined) {
      result.context = sanitizeForJson(this.context, 1, null) as TContext;
    }

    if (this.cause !== undefined) {
      result.cause = sanitizeForJson(this.cause, 1, null);
    }

    const selfRecord = this as unknown as Record<string, unknown>;
    if (Array.isArray(selfRecord.errors)) {
      result.errors = sanitizeForJson(selfRecord.errors, 1, null) as readonly unknown[];
    }
    if (selfRecord.suppressed !== undefined) {
      result.suppressed = sanitizeForJson(selfRecord.suppressed, 1, null);
    }

    if (typeof this.stack === 'string') {
      result.stack = this.stack;
    }

    return result;
  }
}

// Attach cross-realm brand once on the prototype (zero per-instance memory overhead).
Object.defineProperty(StdError.prototype, STD_ERROR_BRAND, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});

/**
 * Cross-realm type guard that checks whether `value` is a {@link StdError} instance
 * (and optionally narrows its `code` to `TCode` when `code` is provided).
 */
export function isStdError<TCode extends string = string>(
  value: unknown,
  code?: TCode
): value is StdError<TCode, unknown> {
  if (
    value === null ||
    typeof value !== 'object' ||
    (value as Record<symbol, unknown>)[STD_ERROR_BRAND] !== true
  ) {
    return false;
  }
  return code === undefined || (value as { code?: unknown }).code === code;
}
