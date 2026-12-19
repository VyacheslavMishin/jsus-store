// tests/async/task-queue/task-queue.test.ts

import { describe, expect, it, vi } from 'vitest';
import { StdError } from '../../../src/errors';
import { createDeferred, type Deferred } from '../../../src';
import { isQueueFullError } from '../../../src/async/errors';
import { AsyncTaskQueue, createAsyncTaskQueue } from '../../../src';

describe('AsyncTaskQueue & createAsyncTaskQueue', () => {
  describe('Concurrency control, FIFO ordering, and priority scheduling', () => {
    it('enforces max concurrency invariant and processes normal tasks in FIFO order', async () => {
      const queue = new AsyncTaskQueue({ concurrency: 2 });
      const gates: Deferred<number>[] = [
        createDeferred<number>(),
        createDeferred<number>(),
        createDeferred<number>(),
        createDeferred<number>(),
      ];
      const executionOrder: number[] = [];

      const promises = gates.map((gate, idx) =>
        queue.add(async () => {
          executionOrder.push(idx);
          return gate.promise;
        }),
      );

      expect(queue.concurrency).toBe(2);
      expect(queue.activeCount).toBe(2);
      expect(queue.pendingCount).toBe(2);
      expect(queue.size).toBe(4);
      expect(queue.isEmpty).toBe(false);
      expect(executionOrder).toEqual([0, 1]);

      gates[0]!.resolve(10);
      await expect(promises[0]).resolves.toBe(10);
      expect(queue.activeCount).toBe(2);
      expect(queue.pendingCount).toBe(1);
      expect(executionOrder).toEqual([0, 1, 2]);

      gates[1]!.resolve(20);
      gates[2]!.resolve(30);
      gates[3]!.resolve(40);

      const results = await Promise.all(promises);
      expect(results).toEqual([10, 20, 30, 40]);
      expect(executionOrder).toEqual([0, 1, 2, 3]);
      expect(queue.activeCount).toBe(0);
      expect(queue.pendingCount).toBe(0);
      expect(queue.isEmpty).toBe(true);
    });

    it('prepends high-priority tasks to the front of the waiting queue', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 1, autoStart: false });
      const order: string[] = [];

      const p1 = queue.add(() => {
        order.push('normal-1');
      });
      const p2 = queue.add(() => {
        order.push('normal-2');
      });
      const p3 = queue.add(
        () => {
          order.push('high-1');
        },
        { priority: 'high' },
      );
      const p4 = queue.add(
        () => {
          order.push('high-2');
        },
        { priority: 'high' },
      );

      expect(queue.isPaused).toBe(true);
      expect(queue.pendingCount).toBe(4);

      queue.resume();
      await Promise.all([p1, p2, p3, p4]);

      expect(order).toEqual(['high-2', 'high-1', 'normal-1', 'normal-2']);
    });

    it('supports batch submission via addAll() and preserves input result ordering', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 2 });
      const d0 = createDeferred<string>();
      const d1 = createDeferred<string>();
      const d2 = createDeferred<string>();

      const batchPromise = queue.addAll([
        () => d0.promise,
        () => d1.promise,
        () => d2.promise,
      ]);

      // Settle out of order
      d1.resolve('second');
      d0.resolve('first');
      d2.resolve('third');

      await expect(batchPromise).resolves.toEqual(['first', 'second', 'third']);
    });

    it('propagates synchronous and asynchronous task errors without stalling the queue', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 1 });
      const syncErr = new Error('Sync task crash');
      const asyncErr = new Error('Async task crash');

      const p1 = queue.add(() => {
        throw syncErr;
      });
      const p2 = queue.add(async () => {
        throw asyncErr;
      });
      const p3 = queue.add(() => 'recovered');

      await expect(p1).rejects.toBe(syncErr);
      await expect(p2).rejects.toBe(asyncErr);
      await expect(p3).resolves.toBe('recovered');
      expect(queue.isEmpty).toBe(true);
    });
  });

  describe('Dynamic concurrency, pause/resume, clear(), drain(), and onEmpty()', () => {
    it('dynamically adjusts concurrency at runtime and immediately dispatches waiting tasks', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 1 });
      const gates = [createDeferred<number>(), createDeferred<number>(), createDeferred<number>()];
      const started: number[] = [];

      const promises = gates.map((g, idx) =>
        queue.add(() => {
          started.push(idx);
          return g.promise;
        }),
      );

      expect(started).toEqual([0]);
      expect(queue.activeCount).toBe(1);
      expect(queue.pendingCount).toBe(2);

      queue.concurrency = 3;
      expect(queue.concurrency).toBe(3);
      expect(started).toEqual([0, 1, 2]);
      expect(queue.activeCount).toBe(3);
      expect(queue.pendingCount).toBe(0);

      expect(() => {
        queue.concurrency = 0;
      }).toThrow(StdError);
      expect(() => {
        queue.concurrency = 1.5;
      }).toThrow(StdError);

      gates.forEach((g, idx) => g.resolve(idx));
      await expect(Promise.all(promises)).resolves.toEqual([0, 1, 2]);
    });

    it('pauses new dispatches without interrupting active tasks and resumes cleanly', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 1 });
      const gate1 = createDeferred<string>();
      const gate2 = createDeferred<string>();
      let secondStarted = false;

      const p1 = queue.add(() => gate1.promise);
      const p2 = queue.add(() => {
        secondStarted = true;
        return gate2.promise;
      });

      queue.pause();
      expect(queue.isPaused).toBe(true);

      gate1.resolve('done-1');
      await expect(p1).resolves.toBe('done-1');
      expect(secondStarted).toBe(false);
      expect(queue.activeCount).toBe(0);
      expect(queue.pendingCount).toBe(1);

      queue.resume();
      expect(queue.isPaused).toBe(false);
      expect(secondStarted).toBe(true);

      gate2.resolve('done-2');
      await expect(p2).resolves.toBe('done-2');
    });

    it('clear() rejects all queued tasks while letting active tasks finish', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 1 });
      const activeGate = createDeferred<string>();
      const neverFn = vi.fn(async () => 'never');

      const pActive = queue.add(() => activeGate.promise);
      const pQueued1 = queue.add(neverFn);
      const pQueued2 = queue.add(neverFn);

      const clearErr = new Error('Queue flushed');
      queue.clear(clearErr);

      expect(queue.pendingCount).toBe(0);
      expect(queue.activeCount).toBe(1);
      await expect(pQueued1).rejects.toBe(clearErr);
      await expect(pQueued2).rejects.toBe(clearErr);
      expect(neverFn).not.toHaveBeenCalled();

      activeGate.resolve('active-finished');
      await expect(pActive).resolves.toBe('active-finished');
      expect(queue.isEmpty).toBe(true);
    });

    it('resolves onEmpty() when queue empties and drain() when all active workers finish', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 1 });
      const g1 = createDeferred<void>();
      const g2 = createDeferred<void>();

      let emptyResolved = false;
      let drainResolved = false;

      const p1 = queue.add(() => g1.promise);
      const p2 = queue.add(() => g2.promise);

      const emptyPromise = queue.onEmpty().then(() => {
        emptyResolved = true;
      });
      const drainPromise = queue.drain().then(() => {
        drainResolved = true;
      });

      await Promise.resolve();
      expect(emptyResolved).toBe(false);
      expect(drainResolved).toBe(false);

      // Completing task 1 pops task 2 from queue -> pendingCount becomes 0, activeCount is still 1
      g1.resolve();
      await p1;
      await emptyPromise;

      expect(emptyResolved).toBe(true);
      expect(drainResolved).toBe(false);

      // Completing task 2 leaves activeCount === 0 && pendingCount === 0
      g2.resolve();
      await p2;
      await drainPromise;

      expect(drainResolved).toBe(true);
    });
  });

  describe('Capacity limits (QueueFullError) and AbortSignal cancellation', () => {
    it('rejects with QueueFullError when maxQueueSize is reached', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 1, maxQueueSize: 2 });
      const blocker = createDeferred<void>();

      const pActive = queue.add(() => blocker.promise);
      const pQ1 = queue.add(() => 'q1');
      const pQ2 = queue.add(() => 'q2');

      let overflowErr: unknown;
      try {
        await queue.add(() => 'overflow');
      } catch (err) {
        overflowErr = err;
      }

      expect(isQueueFullError(overflowErr)).toBe(true);
      if (isQueueFullError(overflowErr)) {
        expect(overflowErr.maxQueueSize).toBe(2);
      }

      blocker.resolve();
      await Promise.all([pActive, pQ1, pQ2]);
    });

    it('cancels queued tasks lazily in O(1) without executing fn and frees queue capacity', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 1, maxQueueSize: 1 });
      const blocker = createDeferred<string>();
      const controller = new AbortController();
      const skippedFn = vi.fn(async () => 'skipped');

      const pActive = queue.add(() => blocker.promise);
      const pCancelled = queue.add(skippedFn, { signal: controller.signal });

      expect(queue.pendingCount).toBe(1);

      const abortReason = new Error('Cancelled while waiting');
      controller.abort(abortReason);

      await expect(pCancelled).rejects.toBe(abortReason);
      expect(queue.pendingCount).toBe(0);
      expect(skippedFn).not.toHaveBeenCalled();

      // Freed slot allows new task within maxQueueSize: 1
      const pReplacement = queue.add(async () => 'replacement');
      expect(queue.pendingCount).toBe(1);

      blocker.resolve('done');
      await expect(pActive).resolves.toBe('done');
      await expect(pReplacement).resolves.toBe('replacement');
    });

    it('propagates AbortSignal to currently executing task and detaches listener upon completion', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 1 });
      const controller = new AbortController();
      const spyRemove = vi.spyOn(controller.signal, 'removeEventListener');
      const gate = createDeferred();
      let innerSignal: AbortSignal | undefined;
      const pRunning = queue.add(
        (sig) => {
          innerSignal = sig;
          return gate.promise;
        },
        { signal: controller.signal },
      );
      expect(innerSignal?.aborted).toBe(false);
      const reason = new Error('Abort active worker');
      controller.abort(reason);
      expect(innerSignal?.aborted).toBe(true);
      expect(innerSignal?.reason).toBe(reason);
      gate.resolve('finished-despite-signal');
      await expect(pRunning).resolves.toBe('finished-despite-signal');
      expect(spyRemove).toHaveBeenCalledTimes(1);
    });
    it('drains large synchronous batches iteratively without call stack overflow', async () => {
      const queue = createAsyncTaskQueue({ concurrency: 1 });
      const total = 15_000;
      let sum = 0;
      const tasks = Array.from({ length: total }, (_, i) => () => {
        sum += i;
      });
      await queue.addAll(tasks);
      expect(sum).toBe((total * (total - 1)) / 2);
      expect(queue.isEmpty).toBe(true);
    });
  });
});