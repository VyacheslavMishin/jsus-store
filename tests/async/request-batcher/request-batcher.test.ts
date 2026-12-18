// tests/async/request-batcher/request-batcher.test.ts

import { describe, expect, it, vi } from 'vitest';
import { createDeferred, type Deferred } from '../../../src';
import { isBatcherClosedError, isQueueFullError } from '../../../src/async/errors';
import {
  RequestBatcher,
  createKeyedBatcher,
  createRequestBatcher
} from '../../../src';


describe('RequestBatcher & createRequestBatcher', () => {
  describe('Batch coalescing, windowing, loadMany, and loadManySettled', () => {
    it('coalesces synchronous calls in the same microtask tick by default (maxWaitMs = 0)', async () => {
      const batches: number[][] = [];
      const batcher = new RequestBatcher<number, number>(async (items) => {
        batches.push([...items]);
        return items.map((x) => x * 10);
      });

      const p1 = batcher.load(1);
      const p2 = batcher.load(2);
      const p3 = batcher.load(3);

      expect(batcher.size).toBe(3);
      expect(batcher.isEmpty).toBe(false);
      expect(batches).toHaveLength(0);

      const results = await Promise.all([p1, p2, p3]);

      expect(results).toEqual([10, 20, 30]);
      expect(batches).toEqual([[1, 2, 3]]);
      expect(batcher.size).toBe(0);
      expect(batcher.activeBatches).toBe(0);
      expect(batcher.isEmpty).toBe(true);
    });

    it('dispatches immediately when maxBatchSize is reached before maxWaitMs expires', async () => {
      vi.useFakeTimers();
      try {
        const batches: string[][] = [];
        const batcher = createRequestBatcher<string, string>(
          async (items) => {
            batches.push([...items]);
            return items.map((s) => s.toUpperCase());
          },
          { maxBatchSize: 3, maxWaitMs: 50 }
        );

        const p1 = batcher.load('a');
        const p2 = batcher.load('b');
        expect(batches).toHaveLength(0);
        expect(batcher.size).toBe(2);

        // 3rd item reaches maxBatchSize -> immediate dispatch without advancing timers
        const p3 = batcher.load('c');
        expect(batches).toEqual([['a', 'b', 'c']]);
        expect(batcher.size).toBe(0);

        // 4th item starts a new timer window
        const p4 = batcher.load('d');
        expect(batches).toHaveLength(1);
        expect(batcher.size).toBe(1);

        await vi.advanceTimersByTimeAsync(50);
        expect(batches).toEqual([['a', 'b', 'c'], ['d']]);

        await expect(Promise.all([p1, p2, p3, p4])).resolves.toEqual(['A', 'B', 'C', 'D']);
      } finally {
        vi.useRealTimers();
      }
    });

    it('waits until maxWaitMs === Infinity is explicitly flushed or reaches maxBatchSize', async () => {
      const batches: number[][] = [];
      const batcher = createRequestBatcher<number, number>(
        async (items) => {
          batches.push([...items]);
          return items.map((n) => n + 1);
        },
        { maxBatchSize: 3, maxWaitMs: Infinity }
      );

      const p1 = batcher.load(10);
      const p2 = batcher.load(20);

      await Promise.resolve();
      await Promise.resolve();
      expect(batches).toHaveLength(0);
      expect(batcher.size).toBe(2);

      await batcher.flush();
      expect(batches).toEqual([[10, 20]]);
      await expect(Promise.all([p1, p2])).resolves.toEqual([11, 21]);
    });

    it('supports loadMany() with fail-fast semantics and loadManySettled() with full outcomes', async () => {
      const itemError = new Error('Item 2 failed');
      const batcher = createRequestBatcher<number, string>(async (items) =>
        items.map((id) => (id === 2 ? itemError : `user-${id}`))
      );

      await expect(batcher.loadMany([1, 2, 3])).rejects.toBe(itemError);

      const settled = await batcher.loadManySettled([1, 2, 3]);
      expect(settled).toEqual([
        { status: 'fulfilled', value: 'user-1' },
        { status: 'rejected', reason: itemError },
        { status: 'fulfilled', value: 'user-3' }
      ]);
    });
  });

  describe('Error handling, custom isItemError, and executor contract validation', () => {
    it('isolates per-item Error instances without failing sibling items in the same batch', async () => {
      const notFound = new Error('Not found');
      const batcher = createRequestBatcher<number, string>(async (items) =>
        items.map((x) => (x === 404 ? notFound : `ok:${x}`))
      );

      const p1 = batcher.load(1);
      const p2 = batcher.load(404);
      const p3 = batcher.load(2);

      await expect(p1).resolves.toBe('ok:1');
      await expect(p2).rejects.toBe(notFound);
      await expect(p3).resolves.toBe('ok:2');
    });

    it('supports custom isItemError predicate when resolved values R look like Error objects', async () => {
      interface ApiPayload {
        name: string;
        message: string;
        isFailure?: boolean;
      }

      const batcher = createRequestBatcher<number, ApiPayload>(
        async (items) =>
          items.map((id) =>
            id < 0
              ? { name: 'DomainErr', message: 'Negative ID', isFailure: true }
              : { name: 'ValidRecord', message: `Record #${id}` }
          ),
        {
          isItemError: (val) =>
            typeof val === 'object' &&
            val !== null &&
            (val as { isFailure?: boolean }).isFailure === true
        }
      );

      const pOk = batcher.load(7);
      const pFail = batcher.load(-1);

      await expect(pOk).resolves.toEqual({ name: 'ValidRecord', message: 'Record #7' });
      await expect(pFail).rejects.toEqual({
        name: 'DomainErr',
        message: 'Negative ID',
        isFailure: true
      });
    });

    it('rejects all items in the batch with RangeError when executor returns mismatched array length', async () => {
      const batcher = createRequestBatcher<number, number>(async () => [100]);

      const p1 = batcher.load(1);
      const p2 = batcher.load(2);

      await expect(p1).rejects.toBeInstanceOf(RangeError);
      await expect(p2).rejects.toBeInstanceOf(RangeError);
      expect(batcher.isEmpty).toBe(true);
    });

    it('rejects all items when executor throws synchronously or returns a rejected promise', async () => {
      const syncCrash = new Error('Sync executor crash');
      const asyncCrash = new Error('Async executor crash');
      let shouldThrowSync = true;

      const batcher = createRequestBatcher<number, number>(async (items) => {
        if (shouldThrowSync) {
          throw syncCrash;
        }
        if (items[0] === 99) {
          return Promise.reject(asyncCrash);
        }
        return items.map((x) => x * 2);
      });

      const pSync = batcher.load(1);
      await expect(pSync).rejects.toBe(syncCrash);

      shouldThrowSync = false;
      const pAsync = batcher.load(99);
      await expect(pAsync).rejects.toBe(asyncCrash);

      const pRecovered = batcher.load(5);
      await expect(pRecovered).resolves.toBe(10);
      expect(batcher.isEmpty).toBe(true);
    });
  });
  describe('Concurrency limits (maxConcurrency) and queue backpressure (QueueFullError)', () => {
    it('enforces maxConcurrency and coalesces waiting items into larger batches while workers are busy', async () => {
      const gates: Deferred<number[]>[] = [
        createDeferred<number[]>(),
        createDeferred<number[]>(),
        createDeferred<number[]>()
      ];
      const executedBatches: number[][] = [];
      let callIdx = 0;

      const batcher = createRequestBatcher<number, number>(
        async (items) => {
          executedBatches.push([...items]);
          const gate = gates[callIdx++]!;
          return gate.promise;
        },
        { maxBatchSize: 2, maxConcurrency: 1, maxWaitMs: 0 }
      );

      // First 2 items hit maxBatchSize and start batch #0 immediately
      const p1 = batcher.load(1);
      const p2 = batcher.load(2);
      expect(batcher.activeBatches).toBe(1);
      expect(executedBatches).toEqual([[1, 2]]);

      // Next 3 items arrive while batch #0 is in flight
      const p3 = batcher.load(3);
      const p4 = batcher.load(4);
      const p5 = batcher.load(5);
      expect(batcher.size).toBe(3);
      expect(batcher.activeBatches).toBe(1);

      // Finish batch #0 -> batch #1 takes maxBatchSize (2 items:)
      gates[0]!.resolve([10, 20]);
      await expect(Promise.all([p1, p2])).resolves.toEqual([10, 20]);

      expect(batcher.activeBatches).toBe(1);
      expect(batcher.size).toBe(1);
      expect(executedBatches).toEqual([[1, 2],
        [3, 4]
      ]);
      // Finish batch #1 -> remaining item [5] is flushed on next microtask
      gates[1]!.resolve([30, 40]);
      await expect(Promise.all([p3, p4])).resolves.toEqual([30, 40]);

      // Wait for microtask flush of item 5
      gates.push(createDeferred<number[]>());
      await Promise.resolve();
      expect(executedBatches).toEqual([[1, 2], [3, 4], [5]]);
      gates[2]!.resolve([50]);

      await expect(p5).resolves.toBe(50);
      expect(batcher.isEmpty).toBe(true);
    });

    it('rejects immediately with QueueFullError when active pending items reach maxQueueSize', async () => {
      const batcher = createRequestBatcher<number, number>(
        async (items) => items.map((x) => x),
        { maxBatchSize: 10, maxQueueSize: 2, maxWaitMs: Infinity }
      );

      const p1 = batcher.load(1);
      const p2 = batcher.load(2);
      expect(batcher.size).toBe(2);

      let overflowErr: unknown;
      try {
        await batcher.load(3);
      } catch (err) {
        overflowErr = err;
      }

      expect(isQueueFullError(overflowErr)).toBe(true);
      if (isQueueFullError(overflowErr)) {
        expect(overflowErr.maxQueueSize).toBe(2);
      }

      await batcher.flush();
      await expect(Promise.all([p1, p2])).resolves.toEqual([1, 2]);
    });
  });

  describe('Per-item AbortSignal cancellation and listener cleanup', () => {
    it('rejects immediately when passed an already-aborted signal without enqueuing', async () => {
      const executor = vi.fn(async (items: readonly number[]) => items.map((x) => x));
      const batcher = createRequestBatcher(executor);

      const controller = new AbortController();
      const reason = new Error('Pre-aborted');
      controller.abort(reason);

      await expect(batcher.load(1, { signal: controller.signal })).rejects.toBe(reason);
      expect(batcher.size).toBe(0);
      expect(executor).not.toHaveBeenCalled();
    });

    it('cancels queued items lazily in O(1), frees capacity, and skips executor if all items abort', async () => {
      const executedBatches: number[][] = [];
      const batcher = createRequestBatcher<number, number>(
        async (items) => {
          executedBatches.push([...items]);
          return items.map((x) => x * 2);
        },
        { maxBatchSize: 3, maxQueueSize: 2, maxWaitMs: 25 }
      );

      const c1 = new AbortController();
      const c2 = new AbortController();

      const p1 = batcher.load(1, { signal: c1.signal });
      const p2 = batcher.load(2, { signal: c2.signal });
      expect(batcher.size).toBe(2);

      // Abort item 1 -> frees 1 slot in queue
      const reason1 = new Error('Abort #1');
      c1.abort(reason1);
      await expect(p1).rejects.toBe(reason1);
      expect(batcher.size).toBe(1);

      // Enqueue replacement item within maxQueueSize: 2 (exercises _compactDeadSlots)
      const p3 = batcher.load(3);
      expect(batcher.size).toBe(2);

      // Abort item 2 as well -> only item 3 remains for executor
      const reason2 = new Error('Abort #2');
      c2.abort(reason2);
      await expect(p2).rejects.toBe(reason2);
      expect(batcher.size).toBe(1);

      await expect(p3).resolves.toBe(6);
      expect(executedBatches).toEqual([[3]]);

      // Scenario where ALL items in queue abort before microtask runs -> executor is never called
      const cAll = new AbortController();
      const pDead = batcher.load(99, { signal: cAll.signal });
      cAll.abort(new Error('All dead'));
      await expect(pDead).rejects.toThrow('All dead');

      await Promise.resolve();
      await Promise.resolve();
      expect(executedBatches).toEqual([[3]]);
      expect(batcher.isEmpty).toBe(true);
    });

    it('aborts in-flight batch signal only when all items in the batch abort, and detaches listeners', async () => {
      const c1 = new AbortController();
      const c2 = new AbortController();
      const spyRemove1 = vi.spyOn(c1.signal, 'removeEventListener');
      const spyRemove2 = vi.spyOn(c2.signal, 'removeEventListener');

      const gate = createDeferred<number[]>();
      let batchSignal: AbortSignal | undefined;

      const batcher = createRequestBatcher<number, number>(async (_items, signal) => {
        batchSignal = signal;
        return gate.promise;
      });

      const p1 = batcher.load(1, { signal: c1.signal });
      const p2 = batcher.load(2, { signal: c2.signal });

      await Promise.resolve();
      expect(batchSignal?.aborted).toBe(false);

      // Abort first item -> second item still alive, so batch signal stays active
      c1.abort(new Error('First aborted in flight'));
      await expect(p1).rejects.toThrow('First aborted in flight');
      expect(batchSignal?.aborted).toBe(false);

      // Abort second item -> all items in batch aborted -> batchSignal triggers
      c2.abort(new Error('Second aborted in flight'));
      await expect(p2).rejects.toThrow('Second aborted in flight');
      expect(batchSignal?.aborted).toBe(true);

      gate.resolve([10, 20]);
      await Promise.resolve();
      await Promise.resolve();

      expect(spyRemove1).toHaveBeenCalledTimes(1);
      expect(spyRemove2).toHaveBeenCalledTimes(1);
      expect(batcher.isEmpty).toBe(true);

      const cNormal = new AbortController();
      const spyNormalRemove = vi.spyOn(cNormal.signal, 'removeEventListener');
      const normalBatcher = createRequestBatcher<number, number>(async (items) => [...items]);
      await expect(normalBatcher.load(42, { signal: cNormal.signal })).resolves.toBe(42);
      expect(spyNormalRemove).toHaveBeenCalledTimes(1);
    });
  });

  describe('Lifecycle management: clear(), flush(), close(), asyncDispose, and option validation', () => {
    it('clear() rejects queued items without interrupting currently executing batches', async () => {
      const gate = createDeferred<string[]>();
      const executor = vi.fn(async () => gate.promise);

      const batcher = createRequestBatcher<number, string>(executor, {
        maxBatchSize: 1,
        maxConcurrency: 1
      });

      const pInFlight = batcher.load(1);
      const pQueued1 = batcher.load(2);
      const pQueued2 = batcher.load(3);

      expect(batcher.activeBatches).toBe(1);
      expect(batcher.size).toBe(2);

      const clearReason = new Error('Cleared queue');
      const cancelledCount = batcher.clear(clearReason);

      expect(cancelledCount).toBe(2);
      expect(batcher.size).toBe(0);
      expect(batcher.activeBatches).toBe(1);

      await expect(pQueued1).rejects.toBe(clearReason);
      await expect(pQueued2).rejects.toBe(clearReason);

      gate.resolve(['done-1']);
      await expect(pInFlight).resolves.toBe('done-1');
      expect(executor).toHaveBeenCalledTimes(1);
      expect(batcher.isEmpty).toBe(true);
    });

    it('close() and [Symbol.asyncDispose]() reject new loads with BatcherClosedError and flush remaining items', async () => {
      const gate = createDeferred<number[]>();
      const batcher = createRequestBatcher<number, number>(
        async (items) => {
          const multiplier = await gate.promise;
          return items.map((x) => x * multiplier[0]!);
        },
        { maxBatchSize: 5, maxWaitMs: 10_000 }
      );

      const p1 = batcher.load(2);
      const p2 = batcher.load(3);

      const closePromise = batcher.close();
      expect(batcher.isClosed).toBe(true);

      let closedErr: unknown;
      try {
        await batcher.load(4);
      } catch (err) {
        closedErr = err;
      }
      expect(isBatcherClosedError(closedErr)).toBe(true);

      gate.resolve([10]);
      await closePromise;

      await expect(Promise.all([p1, p2])).resolves.toEqual([20, 30]);
      expect(batcher.isEmpty).toBe(true);

      // Verify [Symbol.asyncDispose] delegates to close()
      const disposableBatcher = createRequestBatcher<number, number>(async (items) => [...items]);
      await disposableBatcher[Symbol.asyncDispose]();
      expect(disposableBatcher.isClosed).toBe(true);
    });

    it('validates constructor arguments and throws TypeError / RangeError on invalid options', () => {
      // @ts-expect-error testing invalid executor
      expect(() => new RequestBatcher(null)).toThrow(TypeError);
      expect(() => createRequestBatcher(async (x) => [...x], { maxBatchSize: 0 })).toThrow(
        RangeError
      );
      expect(() => createRequestBatcher(async (x) => [...x], { maxWaitMs: -1 })).toThrow(
        RangeError
      );
      expect(() => createRequestBatcher(async (x) => [...x], { maxConcurrency: 0 })).toThrow(
        RangeError
      );
      expect(() => createRequestBatcher(async (x) => [...x], { maxQueueSize: 0 })).toThrow(
        RangeError
      );
      expect(() => createRequestBatcher(async (x) => [...x], { maxPoolSize: -5 })).toThrow(
        RangeError
      );
    });

    it('processes 15,000 items across hundreds of batches cleanly using slot pooling', async () => {
      let batchCalls = 0;
      const batcher = createRequestBatcher<number, number>(
        async (items) => {
          batchCalls++;
          return items.map((n) => n + 1);
        },
        { maxBatchSize: 64, maxConcurrency: 4 }
      );
      const total = 15_000;
      const inputs = Array.from({ length: total }, (_, i) => i);
      const outputs = await batcher.loadMany(inputs);
      expect(outputs).toHaveLength(total);
      expect(outputs[0]).toBe(1);
      expect(outputs[total - 1]).toBe(total);
      expect(batchCalls).toBe(Math.ceil(total / 64));
      expect(batcher.isEmpty).toBe(true);
    });
  });

  describe('createKeyedBatcher', () => {
    interface UserRecord {
      readonly slug: string;
      readonly name: string;
    }

    it('aligns unordered responses by keySelector and rejects missing keys by default', async () => {
      const batcher = createKeyedBatcher<string, UserRecord>({
        fetch: async (slugs) =>
          slugs
            .filter((s) => s !== 'missing')
            .reverse()
            .map((slug) => ({ slug, name: `User:${slug}` })),
        keySelector: (u) => u.slug
      });

      const pAlice = batcher.load('alice');
      const pMissing = batcher.load('missing');
      const pBob = batcher.load('bob');

      await expect(pAlice).resolves.toEqual({ slug: 'alice', name: 'User:alice' });
      await expect(pBob).resolves.toEqual({ slug: 'bob', name: 'User:bob' });
      await expect(pMissing).rejects.toThrow('No item found for key: missing');
    });

    it('supports custom onMissing fallback values and domain errors', async () => {
      const batcher = createKeyedBatcher<number, UserRecord | null>({
        fetch: async () => [{ slug: '1', name: 'One' }],
        keySelector: (u) => Number(u!.slug),
        onMissing: () => null
      });

      await expect(batcher.loadMany([1, 2])).resolves.toEqual([
        { slug: '1', name: 'One' },
        null
      ]);
    });
  });
});
