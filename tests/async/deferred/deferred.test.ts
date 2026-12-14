// tests/async/deferred/deferred.test.ts

import { describe, expect, it, vi } from 'vitest';
import { createDeferred, Deferred } from '../../../src';

describe('Deferred & createDeferred', () => {
  describe('Core lifecycle and settlement semantics', () => {
    it('starts in pending state and transitions to fulfilled on resolve()', async () => {
      const deferred = new Deferred<number>();

      expect(deferred.status).toBe('pending');
      expect(deferred.isSettled).toBe(false);

      deferred.resolve(42);

      expect(deferred.status).toBe('fulfilled');
      expect(deferred.isSettled).toBe(true);
      await expect(deferred.promise).resolves.toBe(42);
    });

    it('transitions to rejected on reject()', async () => {
      const deferred = createDeferred<string>();
      const boom = new Error('Failure');

      deferred.reject(boom);

      expect(deferred.status).toBe('rejected');
      expect(deferred.isSettled).toBe(true);
      await expect(deferred.promise).rejects.toBe(boom);
    });

    it('enforces idempotency (first settlement wins, subsequent calls are safe no-ops)', async () => {
      const d1 = createDeferred<number>();
      d1.resolve(1);
      d1.resolve(2);
      d1.reject(new Error('Late error'));

      expect(d1.status).toBe('fulfilled');
      expect(d1.isSettled).toBe(true);
      await expect(d1.promise).resolves.toBe(1);

      const d2 = createDeferred<number>();
      const firstErr = new Error('First error');
      d2.reject(firstErr);
      d2.resolve(99);
      d2.reject(new Error('Second error'));

      expect(d2.status).toBe('rejected');
      expect(d2.isSettled).toBe(true);
      await expect(d2.promise).rejects.toBe(firstErr);
    });

    it('supports safe destructuring of resolve and reject without losing context', async () => {
      const { promise, resolve } = createDeferred<string>();
      const detachedResolve = resolve;

      detachedResolve('detached-ok');
      await expect(promise).resolves.toBe('detached-ok');
    });

    it('unwraps PromiseLike values passed to resolve()', async () => {
      const inner = createDeferred<number>();
      const outer = createDeferred<number>();

      outer.resolve(inner.promise);
      expect(outer.status).toBe('fulfilled');

      inner.resolve(777);
      await expect(outer.promise).resolves.toBe(777);
    });
  });

  describe('AbortSignal integration and listener cleanup', () => {
    it('immediately rejects if passed a pre-aborted AbortSignal and keeps resolve/reject as safe no-ops', async () => {
      const controller = new AbortController();
      const customReason = new Error('Already aborted');
      controller.abort(customReason);

      const spyAdd = vi.spyOn(controller.signal, 'addEventListener');
      const deferred = createDeferred<number>({ signal: controller.signal });

      expect(deferred.status).toBe('rejected');
      expect(deferred.isSettled).toBe(true);
      expect(spyAdd).not.toHaveBeenCalled();

      // Subsequent calls must not throw
      expect(() => deferred.resolve(10)).not.toThrow();
      expect(() => deferred.reject(new Error('Ignored'))).not.toThrow();

      await expect(deferred.promise).rejects.toBe(customReason);
    });

    it('rejects with signal.reason when signal aborts while pending', async () => {
      const controller = new AbortController();
      const deferred = createDeferred<void>({ signal: controller.signal });
      const abortReason = { code: 'USER_CANCELLED' };

      controller.abort(abortReason);

      expect(deferred.status).toBe('rejected');
      expect(deferred.isSettled).toBe(true);
      await expect(deferred.promise).rejects.toBe(abortReason);
    });

    it('detaches abort listener upon manual resolve() or reject() to prevent memory leaks', async () => {
      const controller = new AbortController();
      const spyRemove = vi.spyOn(controller.signal, 'removeEventListener');

      const d1 = createDeferred<number>({ signal: controller.signal });
      d1.resolve(123);
      expect(spyRemove).toHaveBeenCalledTimes(1);

      const d2 = createDeferred<number>({ signal: controller.signal });
      d2.reject(new Error('Manual reject'));
      expect(spyRemove).toHaveBeenCalledTimes(2);

      await expect(d1.promise).resolves.toBe(123);
      await expect(d2.promise).rejects.toThrow('Manual reject');
    });

    it('falls back to cross-platform AbortError if signal.reason is undefined', async () => {
      let listener: (() => void) | undefined;
      const customSignal = {
        aborted: false,
        reason: undefined as unknown,
        addEventListener: (_type: 'abort', cb: () => void) => {
          listener = cb;
        },
        removeEventListener: vi.fn()
      } as unknown as AbortSignal;

      const deferred = createDeferred<void>({ signal: customSignal });
      (customSignal as { aborted: boolean }).aborted = true;
      listener?.();

      await expect(deferred.promise).rejects.toMatchObject({
        name: 'AbortError',
        message: 'The operation was aborted'
      });
    });
  });
});
