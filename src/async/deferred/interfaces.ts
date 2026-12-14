// src/async/deferred/interfaces.ts

/**
 * Lifecycle state of an {@link IDeferred} instance.
 */
export type DeferredStatus = 'pending' | 'fulfilled' | 'rejected';

/**
 * Construction options for {@link IDeferred}.
 */
export interface IDeferredOptions {
  /**
   * Optional cancellation signal. If aborted before settlement,
   * automatically rejects the deferred with `signal.reason` and detaches
   * its abort listener once settled.
   */
  readonly signal?: AbortSignal;
}

/**
 * Monomorphic external handle for settling a `Promise<T>` outside its executor.
 *
 * Guarantees idempotent settlement (first call wins; subsequent `resolve` or `reject`
 * calls are safe no-ops) and automatic listener cleanup when bound to an `AbortSignal`.
 *
 * @template T Type of the resolved value.
 */
export interface IDeferred<T> {
  /**
   * Underlying native promise controlled by this deferred instance.
   */
  readonly promise: Promise<T>;

  /**
   * Resolves {@link promise} with `value` if still `'pending'`; otherwise no-op.
   * Pre-bound so it can be safely destructured or passed as a bare callback.
   */
  readonly resolve: (value: T | PromiseLike<T>) => void;

  /**
   * Rejects {@link promise} with `reason` if still `'pending'`; otherwise no-op.
   * Pre-bound so it can be safely destructured or passed as a bare callback.
   */
  readonly reject: (reason?: unknown) => void;

  /**
   * Current settlement state (`'pending'`, `'fulfilled'`, or `'rejected'`).
   */
  readonly status: DeferredStatus;

  /**
   * Indicates whether the deferred has transitioned out of `'pending'` (`status !== 'pending'`).
   */
  readonly isSettled: boolean;
}
