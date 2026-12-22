// tests/async/singleflight/singleflight.test.ts

import { describe, expect, it, vi } from 'vitest';
import { createDeferred } from '../../../src';
import { createSingleflight, Singleflight } from '../../../src';

describe('Singleflight & createSingleflight', () => {
  describe('Core deduplication and error handling', () => {
    it('executes producer once for concurrent callers sharing the same key and cleans up afterwards', async () => {
      const sf = new Singleflight<string, number>();
      const gate = createDeferred<number>();
      const producer = vi.fn(() => gate.promise);

      expect(sf.size).toBe(0);
      expect(sf.isEmpty).toBe(true);
      expect(sf.has('user:1')).toBe(false);

      const p1 = sf.do('user:1', producer);
      const p2 = sf.do('user:1', producer);
      const p3 = sf.do('user:1', producer);

      expect(producer).toHaveBeenCalledTimes(1);
      expect(sf.size).toBe(1);
      expect(sf.isEmpty).toBe(false);
      expect(sf.has('user:1')).toBe(true);

      gate.resolve(42);

      const results = await Promise.all([p1, p2, p3]);
      expect(results).toEqual([42, 42, 42]);
      expect(sf.size).toBe(0);
      expect(sf.isEmpty).toBe(true);
      expect(sf.has('user:1')).toBe(false);
    });

    it('isolates concurrent flights with distinct keys', async () => {
      const sf = createSingleflight<string, string>();
      const dA = createDeferred<string>();
      const dB = createDeferred<string>();

      const pA = sf.do('a', () => dA.promise);
      const pB = sf.do('b', () => dB.promise);

      expect(sf.size).toBe(2);

      dB.resolve('res-b');
      await expect(pB).resolves.toBe('res-b');
      expect(sf.size).toBe(1);
      expect(sf.has('a')).toBe(true);
      expect(sf.has('b')).toBe(false);

      dA.resolve('res-a');
      await expect(pA).resolves.toBe('res-a');
      expect(sf.size).toBe(0);
    });

    it('propagates rejections to all joined callers and does not cache errors', async () => {
      const sf = createSingleflight<string, number>();
      const gate = createDeferred<number>();
      const boom = new Error('DB timeout');

      const p1 = sf.do('k', () => gate.promise);
      const p2 = sf.do('k', () => gate.promise);

      gate.reject(boom);

      await expect(p1).rejects.toBe(boom);
      await expect(p2).rejects.toBe(boom);
      expect(sf.size).toBe(0);

      // Next call must initiate a fresh execution
      await expect(sf.do('k', () => 99)).resolves.toBe(99);
    });

    it('handles synchronous throws from producer cleanly without leaking registry entries', async () => {
      const sf = createSingleflight<string, number>();
      const syncErr = new Error('Sync failure');

      await expect(
        sf.do('sync-fail', () => {
          throw syncErr;
        }),
      ).rejects.toBe(syncErr);

      expect(sf.size).toBe(0);
      expect(sf.has('sync-fail')).toBe(false);
    });

    it('tracks shared status accurately via doWithStats()', async () => {
      const sf = createSingleflight<string, string>();
      const gate = createDeferred<string>();

      const leader = sf.doWithStats('key', () => gate.promise);
      const follower1 = sf.doWithStats('key', () => gate.promise);
      const follower2 = sf.doWithStats('key', () => gate.promise);

      gate.resolve('payload');

      const [r0, r1, r2] = await Promise.all([leader, follower1, follower2]);
      expect(r0).toEqual({ value: 'payload', shared: false });
      expect(r1).toEqual({ value: 'payload', shared: true });
      expect(r2).toEqual({ value: 'payload', shared: true });
    });
  });

  describe('Cooperative per-caller AbortSignal cancellation', () => {
    it('rejects immediately on pre-aborted caller signal without starting a flight', async () => {
      const sf = createSingleflight<string, number>();
      const controller = new AbortController();
      const reason = new Error('Pre-aborted');
      controller.abort(reason);

      const producer = vi.fn(async () => 1);
      await expect(sf.do('k', producer, { signal: controller.signal })).rejects.toBe(reason);

      expect(producer).not.toHaveBeenCalled();
      expect(sf.size).toBe(0);
    });

    it('cancels only the aborting caller while keeping shared flight alive for remaining waiters', async () => {
      const sf = createSingleflight<string, string>();
      const gate = createDeferred<string>();
      let producerSignal: AbortSignal | undefined;

      const c1 = new AbortController();
      const c2 = new AbortController();

      const p1 = sf.do(
        'shared-key',
        (sig) => {
          producerSignal = sig;
          return gate.promise;
        },
        { signal: c1.signal },
      );
      const p2 = sf.do('shared-key', () => gate.promise, { signal: c2.signal });

      const cancelReason = new Error('Caller 1 gave up');
      c1.abort(cancelReason);

      await expect(p1).rejects.toBe(cancelReason);
      expect(producerSignal?.aborted).toBe(false);
      expect(sf.has('shared-key')).toBe(true);

      gate.resolve('final-data');
      await expect(p2).resolves.toBe('final-data');
      expect(sf.size).toBe(0);
    });

    it('aborts producer signal and evicts key when ALL waiters abort', async () => {
      const sf = createSingleflight<string, string>();
      const gate = createDeferred<string>();
      let producerSignal: AbortSignal | undefined;

      const c1 = new AbortController();
      const c2 = new AbortController();

      const p1 = sf.do(
        'all-cancel',
        (sig) => {
          producerSignal = sig;
          return gate.promise;
        },
        { signal: c1.signal },
      );
      const p2 = sf.do('all-cancel', () => gate.promise, { signal: c2.signal });

      c1.abort(new Error('Cancel 1'));
      expect(producerSignal?.aborted).toBe(false);

      const lastReason = new Error('Cancel 2');
      c2.abort(lastReason);

      await expect(p1).rejects.toThrow('Cancel 1');
      await expect(p2).rejects.toBe(lastReason);
      expect(producerSignal?.aborted).toBe(true);
      expect(producerSignal?.reason).toBe(lastReason);
      expect(sf.size).toBe(0);

      // Late rejection after producer abort must not cause unhandledRejection
      gate.reject(new Error('Late producer abort error'));
    });

    it('detaches caller abort listeners once the shared flight settles', async () => {
      const sf = createSingleflight<string, number>();
      const gate = createDeferred<number>();
      const controller = new AbortController();
      const spyRemove = vi.spyOn(controller.signal, 'removeEventListener');

      const p = sf.do('cleanup-test', () => gate.promise, { signal: controller.signal });
      gate.resolve(10);
      await expect(p).resolves.toBe(10);

      expect(spyRemove).toHaveBeenCalledTimes(1);
    });
  });

  describe('forget(), clear(), and freeList slot recycling', () => {
    it('detaches in-flight key via forget() without letting late completion evict newer flights', async () => {
      const sf = createSingleflight<string, string>();
      const staleGate = createDeferred<string>();
      const freshGate = createDeferred<string>();

      const pStale = sf.do('profile', () => staleGate.promise);
      expect(sf.forget('profile')).toBe(true);
      expect(sf.forget('profile')).toBe(false);
      expect(sf.has('profile')).toBe(false);
      expect(sf.size).toBe(0);

      // Start a fresh flight on the same key while stale is still running
      const pFresh = sf.do('profile', () => freshGate.promise);
      expect(sf.has('profile')).toBe(true);
      expect(sf.size).toBe(1);

      // Stale flight completes first — must NOT delete fresh flight from registry
      staleGate.resolve('stale-data');
      await expect(pStale).resolves.toBe('stale-data');
      expect(sf.has('profile')).toBe(true);

      // A new caller joins the fresh flight, not a third one
      const pFreshFollower = sf.doWithStats('profile', () => Promise.resolve('should-not-run'));

      freshGate.resolve('fresh-data');
      await expect(pFresh).resolves.toBe('fresh-data');
      await expect(pFreshFollower).resolves.toEqual({ value: 'fresh-data', shared: true });
      expect(sf.size).toBe(0);
    });

    it('clear() detaches all active flights safely without race conditions on late completion', async () => {
      const sf = createSingleflight<string, number>();
      const d1 = createDeferred<number>();
      const d2 = createDeferred<number>();

      const p1 = sf.do('k1', () => d1.promise);
      const p2 = sf.do('k2', () => d2.promise);
      expect(sf.size).toBe(2);

      sf.clear();
      expect(sf.size).toBe(0);
      expect(sf.isEmpty).toBe(true);

      // Re-register 'k1' immediately after clear()
      const d1New = createDeferred<number>();
      const p1New = sf.do('k1', () => d1New.promise);
      expect(sf.has('k1')).toBe(true);

      d1.resolve(1);
      d2.resolve(2);
      await expect(Promise.all([p1, p2])).resolves.toEqual([1, 2]);

      // Newly registered 'k1' must still be intact
      expect(sf.has('k1')).toBe(true);
      d1New.resolve(100);
      await expect(p1New).resolves.toBe(100);
      expect(sf.size).toBe(0);
    });

    it('recycles FlightEntry slots via freeList across repeated bursts including forget + abort', async () => {
      const sf = createSingleflight<number, number>({ maxPoolSize: 2 });

      for (let i = 0; i < 10; i++) {
        const res = await Promise.all([
          sf.do(i, () => Promise.resolve(i * 10)),
          sf.do(i, () => Promise.resolve(i * 10)),
        ]);
        expect(res).toEqual([i * 10, i * 10]);
      }

      // Exercise forget + caller abort path to verify freeList integrity
      const gate = createDeferred<number>();
      const c = new AbortController();
      const p = sf.do(999, () => gate.promise, { signal: c.signal });
      sf.forget(999);
      c.abort(new Error('Abort after forget'));
      await expect(p).rejects.toThrow('Abort after forget');
      gate.resolve(0);
      await expect(sf.do(1000, () => 1000)).resolves.toBe(1000);
      expect(sf.size).toBe(0);
    });
  });

  describe('Late settlement of abandoned flights after FlightEntry recycling', () => {
    // Scenario: the sole waiter aborts, but the producer ignores its signal and keeps running.
    // The pooled entry is recycled for another key before the abandoned producer settles.
    const abandonFlight = (sf: Singleflight<string, string>) => {
      const gate = createDeferred<string>();
      const ac = new AbortController();
      const p = sf.do('A', () => gate.promise, { signal: ac.signal });
      ac.abort();
      return { gate, p };
    };

    it('late resolution does not reset the entry now owned by another key', async () => {
      const sf = new Singleflight<string, string>();
      const a = abandonFlight(sf);
      await expect(a.p).rejects.toBeDefined();

      const gateB = createDeferred<string>();
      const producerB = vi.fn(() => gateB.promise);
      const b1 = sf.do('B', producerB);

      a.gate.resolve('late-a');
      await Promise.resolve();
      await Promise.resolve();

      expect(sf.has('B')).toBe(true);
      const b2 = sf.do('B', producerB);
      expect(producerB).toHaveBeenCalledTimes(1);

      gateB.resolve('b');
      await expect(b1).resolves.toBe('b');
      await expect(b2).resolves.toBe('b');
      expect(sf.size).toBe(0);
    });

    it('late rejection does not break a signal-bearing joiner of the recycled flight', async () => {
      const sf = new Singleflight<string, string>();
      const a = abandonFlight(sf);
      await expect(a.p).rejects.toBeDefined();

      const gateB = createDeferred<string>();
      const b1 = sf.do('B', () => gateB.promise);

      a.gate.reject(new Error('late-a'));
      await Promise.resolve();
      await Promise.resolve();

      const joiner = sf.doWithStats('B', () => 'unused', { signal: new AbortController().signal });
      gateB.resolve('b');
      await expect(b1).resolves.toBe('b');
      await expect(joiner).resolves.toEqual({ value: 'b', shared: true });
    });

    it('late settlement does not evict a newer flight registered under the same key', async () => {
      const sf = new Singleflight<string, string>();
      const a = abandonFlight(sf);
      await expect(a.p).rejects.toBeDefined();

      const gateA2 = createDeferred<string>();
      const producerA2 = vi.fn(() => gateA2.promise);
      const first = sf.do('A', producerA2);

      a.gate.resolve('stale');
      await Promise.resolve();
      await Promise.resolve();

      const second = sf.do('A', producerA2);
      expect(producerA2).toHaveBeenCalledTimes(1);
      gateA2.resolve('fresh');
      await expect(first).resolves.toBe('fresh');
      await expect(second).resolves.toBe('fresh');
    });

    it('does not double-release a slot, so later concurrent flights never share an entry', async () => {
      const sf = new Singleflight<string, string>();
      const a = abandonFlight(sf);
      await expect(a.p).rejects.toBeDefined();

      const gateB = createDeferred<string>();
      const b = sf.do('B', () => gateB.promise);
      a.gate.resolve('late-a');
      await Promise.resolve();
      await Promise.resolve();
      gateB.resolve('b');
      await expect(b).resolves.toBe('b');

      const gateC = createDeferred<string>();
      const gateD = createDeferred<string>();
      const c = sf.do('C', () => gateC.promise);
      const d = sf.do('D', () => gateD.promise);
      expect(sf.size).toBe(2);

      gateC.resolve('c');
      await expect(c).resolves.toBe('c');
      expect(sf.has('D')).toBe(true);
      const d2 = sf.do('D', () => 'duplicate');
      gateD.resolve('d');
      await expect(d).resolves.toBe('d');
      await expect(d2).resolves.toBe('d');
      expect(sf.size).toBe(0);
    });
  });
});
