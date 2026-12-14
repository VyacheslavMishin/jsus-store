// src/async/with-timeout/interfaces.ts

/**
 * Input accepted by {@link withTimeout}: either an existing `PromiseLike<T>`
 * or a factory receiving an internal `AbortSignal` that triggers upon timeout
 * or external cancellation.
 *
 * @template T Type of the resolved operation value.
 */
export type TimeoutInput<T> =
  | PromiseLike<T>
  | ((signal: AbortSignal) => PromiseLike<T>);

/**
 * Configuration options for {@link withTimeout}.
 *
 * @template F Type of the optional fallback value returned on timeout.
 */
export interface ITimeoutOptions<F = never> {
  /**
   * Optional external cancellation signal.
   * If aborted before completion or timeout, cancels the internal signal (if any),
   * clears the timer, and rejects with `signal.reason` (bypassing {@link fallback}).
   */
  readonly signal?: AbortSignal;

  /**
   * Custom error message passed to {@link TimeoutError} when the operation times out.
   */
  readonly message?: string;

  /**
   * Optional fallback value or factory invoked when the operation times out,
   * resolving the returned promise instead of rejecting with {@link TimeoutError}.
   * Not invoked when aborted via {@link signal}.
   */
  readonly fallback?: F | (() => F | PromiseLike<F>);

  /**
   * When `true`, calls `timer.unref()` in runtimes that support it (e.g., Node.js, Bun, Deno)
   * so the timeout timer does not keep the event loop alive on its own.
   */
  readonly unref?: boolean;
}
