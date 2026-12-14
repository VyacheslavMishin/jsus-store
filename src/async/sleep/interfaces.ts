// src/async/sleep/interfaces.ts

/**
 * Configuration options for {@link sleep}.
 *
 * @template T Type of the value resolved upon timer completion.
 */
export interface ISleepOptions<T = void> {
  /**
   * Optional cancellation signal to abort the delay early.
   * Always cleans up the underlying timer and event listener upon settlement.
   */
  readonly signal?: AbortSignal;

  /**
   * Optional value to resolve the returned promise with after `ms` elapses
   * (or upon abort when {@link rejectOnAbort} is `false`).
   */
  readonly value?: T;

  /**
   * Determines how `sleep` settles when aborted via {@link signal}:
   * - `true` (default): rejects with `signal.reason`.
   * - `false`: resolves silently with {@link value} instead of throwing.
   */
  readonly rejectOnAbort?: boolean;

  /**
   * When `true`, calls `timer.unref()` in runtimes that support it (e.g., Node.js, Bun, Deno)
   * so the pending timer does not keep the event loop alive on its own.
   * Safely ignored in browser and worker environments.
   */
  readonly unref?: boolean;
}
