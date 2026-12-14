// tests/async/sleep/sleep.test.ts

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sleep } from '../../../src';

describe('sleep', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('Core timing and resolved values', () => {
    it('resolves with undefined after the specified delay', async () => {
      let settled = false;
      const p = sleep(500).then((val) => {
        settled = true;
        return val;
      });

      await vi.advanceTimersByTimeAsync(499);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
      await expect(p).resolves.toBeUndefined();
    });

    it('resolves with custom options.value upon timer completion', async () => {
      const payload = { ok: true };
      const p = sleep(200, { value: payload });

      await vi.advanceTimersByTimeAsync(200);
      await expect(p).resolves.toBe(payload);
    });

    it('settles immediately via microtask without scheduling timers for ms <= 0 or NaN', async () => {
      const spySetTimeout = vi.spyOn(globalThis, 'setTimeout');

      await expect(sleep(0)).resolves.toBeUndefined();
      await expect(sleep(-150, { value: 'fast' })).resolves.toBe('fast');
      await expect(sleep(Number.NaN, { value: 42 })).resolves.toBe(42);

      expect(spySetTimeout).not.toHaveBeenCalled();
    });

    it('supports delays exceeding 32-bit signed int limit (> 2_147_483_647 ms)', async () => {
      const thirtyDaysMs = 30 * 86_400_000; // 2,592,000,000 ms > 2^31 - 1
      let settled = false;

      const p = sleep(thirtyDaysMs, { value: 'month-later' }).then((val) => {
        settled = true;
        return val;
      });

      // Must NOT fire prematurely at 1ms (classic 32-bit overflow bug)
      await vi.advanceTimersByTimeAsync(10);
      expect(settled).toBe(false);

      // Must NOT fire after first 24.8-day chunk
      await vi.advanceTimersByTimeAsync(2_147_483_647);
      expect(settled).toBe(false);

      // Fires at the exact 30-day mark
      await vi.advanceTimersByTimeAsync(thirtyDaysMs - 2_147_483_647 - 10);
      expect(settled).toBe(true);
      await expect(p).resolves.toBe('month-later');
    });

    it('does not overflow on ms === Infinity and waits until AbortSignal triggers', async () => {
      const spySetTimeout = vi.spyOn(globalThis, 'setTimeout');
      const controller = new AbortController();
      let settled = false;

      const p = sleep(Number.POSITIVE_INFINITY, { signal: controller.signal }).catch((err) => {
        settled = true;
        throw err;
      });

      await vi.advanceTimersByTimeAsync(100_000);
      expect(settled).toBe(false);
      expect(spySetTimeout).not.toHaveBeenCalled();

      const reason = new Error('Stop infinite sleep');
      controller.abort(reason);
      await expect(p).rejects.toBe(reason);
    });
  });

  describe('AbortSignal cancellation, rejectOnAbort, and resource cleanup', () => {
    it('immediately settles if passed a pre-aborted signal without allocating timers', async () => {
      const spySetTimeout = vi.spyOn(globalThis, 'setTimeout');
      const c1 = new AbortController();
      const reason = new Error('Pre-aborted');
      c1.abort(reason);

      await expect(sleep(1000, { signal: c1.signal })).rejects.toBe(reason);

      const c2 = new AbortController();
      c2.abort();
      await expect(
        sleep(1000, { signal: c2.signal, rejectOnAbort: false, value: 'silent' }),
      ).resolves.toBe('silent');

      expect(spySetTimeout).not.toHaveBeenCalled();
    });

    it('clears the active timer and rejects with signal.reason when aborted mid-flight', async () => {
      const spyClearTimeout = vi.spyOn(globalThis, 'clearTimeout');
      const controller = new AbortController();
      const reason = new Error('Aborted mid-sleep');

      const p = sleep(1000, { signal: controller.signal });
      await vi.advanceTimersByTimeAsync(300);

      controller.abort(reason);
      expect(spyClearTimeout).toHaveBeenCalledTimes(1);
      await expect(p).rejects.toBe(reason);
    });

    it('resolves silently with options.value when aborted with rejectOnAbort: false', async () => {
      const controller = new AbortController();
      const p = sleep(1000, {
        signal: controller.signal,
        rejectOnAbort: false,
        value: 'graceful-stop',
      });

      await vi.advanceTimersByTimeAsync(250);
      controller.abort(new Error('Shutdown'));

      await expect(p).resolves.toBe('graceful-stop');
    });

    it('detaches abort listener upon normal timer completion to prevent leaks', async () => {
      const controller = new AbortController();
      const spyRemove = vi.spyOn(controller.signal, 'removeEventListener');

      const p = sleep(100, { signal: controller.signal });
      await vi.advanceTimersByTimeAsync(100);
      await p;

      expect(spyRemove).toHaveBeenCalledTimes(1);
    });

    it('invokes timer.unref() when unref: true is passed in runtimes supporting it', async () => {
      const unrefMock = vi.fn();
      const origSetTimeout = globalThis.setTimeout;
      vi.spyOn(globalThis, 'setTimeout').mockImplementation(((cb: () => void, delay?: number) => {
        const handle = origSetTimeout(cb, delay);
        return Object.assign(handle, {unref: unrefMock});
      }) as unknown as typeof globalThis.setTimeout);

      const p = sleep(50, { unref: true });
      expect(unrefMock).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(50);
      await p;
    });
  });
});

