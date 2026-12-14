// tests/async/with-timeout/with-timeout.test.ts

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '../../../src/async/deferred';
import { isTimeoutError } from '../../../src/async/errors';
import { sleep } from '../../../src/async/sleep';
import { withTimeout } from '../../../src/async/with-timeout';

describe('withTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('Core resolution, rejection, and timeout expiration', () => {
    it('resolves with the operation result when settled before timeout and clears timer', async () => {
      const spyClearTimeout = vi.spyOn(globalThis, 'clearTimeout');
      const deferred = createDeferred<string>();

      const p = withTimeout(deferred.promise, 1000);
      await vi.advanceTimersByTimeAsync(200);
      deferred.resolve('fast-result');

      await expect(p).resolves.toBe('fast-result');
      expect(spyClearTimeout).toHaveBeenCalledTimes(1);
    });

    it('propagates original operation rejection if rejected before timeout', async () => {
      const spyClearTimeout = vi.spyOn(globalThis, 'clearTimeout');
      const deferred = createDeferred<number>();
      const opError = new Error('Database connection failed');

      const p = withTimeout(deferred.promise, 1000);
      await vi.advanceTimersByTimeAsync(100);
      deferred.reject(opError);

      await expect(p).rejects.toBe(opError);
      expect(spyClearTimeout).toHaveBeenCalledTimes(1);
    });

    it('rejects with TimeoutError when ms elapses before operation completes', async () => {
      const deferred = createDeferred<number>();
      const p = withTimeout(deferred.promise, 500, { message: 'Custom timeout' }).catch((err: unknown) => err);

      await vi.advanceTimersByTimeAsync(500);
      const caught = await p;

      expect(isTimeoutError(caught)).toBe(true);
      if (isTimeoutError(caught)) {
        expect(caught.timeoutMs).toBe(500);
        expect(caught.message).toBe('Custom timeout');
      }

      // Late rejection of underlying promise must not trigger unhandledRejection
      deferred.reject(new Error('Late failure'));
    });

    it('passes an internal AbortSignal to factory input and aborts it on timeout', async () => {
      let capturedSignal: AbortSignal | undefined;

      const p = withTimeout(
        (signal) => {
          capturedSignal = signal;
          return sleep(2000, { signal, value: 'never' });
        },
        300,
      ).catch((err: unknown) => err);

      expect(capturedSignal).toBeDefined();
      expect(capturedSignal?.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(300);
      const caught = await p;

      expect(isTimeoutError(caught)).toBe(true);
      expect(capturedSignal?.aborted).toBe(true);
      expect(isTimeoutError(capturedSignal?.reason)).toBe(true);
    });
  });

  describe('Fallback handling on timeout', () => {
    it('resolves with static fallback value (including explicit undefined) when timed out', async () => {
      const never = createDeferred<string>();
      const p1 = withTimeout(never.promise, 100, { fallback: 'cached-value' });

      await vi.advanceTimersByTimeAsync(100);
      await expect(p1).resolves.toBe('cached-value');

      const p2 = withTimeout(never.promise, 100, { fallback: undefined });
      await vi.advanceTimersByTimeAsync(100);
      await expect(p2).resolves.toBeUndefined();
    });

    it('invokes fallback factory (sync or async) only upon timeout expiration', async () => {
      const fast = createDeferred<number>();
      const unusedFallback = vi.fn(() => -1);

      const pFast = withTimeout(fast.promise, 500, { fallback: unusedFallback });
      fast.resolve(10);
      await expect(pFast).resolves.toBe(10);
      expect(unusedFallback).not.toHaveBeenCalled();

      const slow = createDeferred<number>();
      const asyncFallback = vi.fn(async () => 99);
      const pSlow = withTimeout(slow.promise, 200, { fallback: asyncFallback });

      await vi.advanceTimersByTimeAsync(200);
      await expect(pSlow).resolves.toBe(99);
      expect(asyncFallback).toHaveBeenCalledTimes(1);
    });
  });

  describe('External AbortSignal, edge-case durations, and cleanup', () => {
    it('rejects immediately on pre-aborted external signal without invoking factory or timers', async () => {
      const spySetTimeout = vi.spyOn(globalThis, 'setTimeout');
      const controller = new AbortController();
      const reason = new Error('External pre-abort');
      controller.abort(reason);

      const factory = vi.fn(async () => 'should-not-run');
      await expect(withTimeout(factory, 1000, { signal: controller.signal })).rejects.toBe(reason);

      expect(factory).not.toHaveBeenCalled();
      expect(spySetTimeout).not.toHaveBeenCalled();
    });

    it('cancels timer, internal signal, and bypasses fallback when external signal aborts mid-flight', async () => {
      const spyClearTimeout = vi.spyOn(globalThis, 'clearTimeout');
      const controller = new AbortController();
      const reason = new Error('User cancelled');
      let innerSignal: AbortSignal | undefined;

      const p = withTimeout(
        (signal) => {
          innerSignal = signal;
          return createDeferred<string>().promise;
        },
        1000,
        { signal: controller.signal, fallback: 'should-not-use-fallback' },
      );

      await vi.advanceTimersByTimeAsync(250);
      controller.abort(reason);

      await expect(p).rejects.toBe(reason);
      expect(spyClearTimeout).toHaveBeenCalledTimes(1);
      expect(innerSignal?.aborted).toBe(true);
      expect(innerSignal?.reason).toBe(reason);
    });

    it('detaches external signal listener upon normal completion', async () => {
      const controller = new AbortController();
      const spyRemove = vi.spyOn(controller.signal, 'removeEventListener');
      const deferred = createDeferred<number>();

      const p = withTimeout(deferred.promise, 500, { signal: controller.signal });
      deferred.resolve(1);
      await p;

      expect(spyRemove).toHaveBeenCalledTimes(1);
    });

    it('handles ms <= 0 and NaN immediately without invoking factory or timers', async () => {
      const spySetTimeout = vi.spyOn(globalThis, 'setTimeout');
      const factory = vi.fn(async () => 'ok');

      await expect(withTimeout(factory, 0)).rejects.toSatisfy((err: unknown) => isTimeoutError(err));
      await expect(withTimeout(factory, -50, { fallback: 'instant-fallback' })).resolves.toBe('instant-fallback');
      await expect(withTimeout(factory, Number.NaN)).rejects.toSatisfy((err: unknown) => isTimeoutError(err));

      expect(factory).not.toHaveBeenCalled();
      expect(spySetTimeout).not.toHaveBeenCalled();
    });

    it('supports ms === Infinity without allocating a timer while still honoring external signal', async () => {
      const spySetTimeout = vi.spyOn(globalThis, 'setTimeout');
      const controller = new AbortController();
      const deferred = createDeferred<string>();

      const p = withTimeout(deferred.promise, Number.POSITIVE_INFINITY, { signal: controller.signal });
      expect(spySetTimeout).not.toHaveBeenCalled();

      const abortErr = new Error('Aborted infinite timeout');
      controller.abort(abortErr);
      await expect(p).rejects.toBe(abortErr);
    });
  });
});
