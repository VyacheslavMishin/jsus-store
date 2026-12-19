// tests/async/ring-channel/ring-channel.test.ts

import { describe, expect, it, vi } from 'vitest';
import { StdError } from '../../../src/errors';
import {
  isChannelClosedError,
  isChannelFullError,
} from '../../../src/async/errors';
import {
  AsyncRingChannel,
  createAsyncRingChannel,
} from '../../../src';

describe('AsyncRingChannel & createAsyncRingChannel', () => {
  describe('Construction, defaults, and parameter validation', () => {
    it('initializes with default capacity=16 and overflowPolicy="block"', () => {
      const channel = new AsyncRingChannel<number>();

      expect(channel.capacity).toBe(16);
      expect(channel.overflowPolicy).toBe('block');
      expect(channel.size).toBe(0);
      expect(channel.isEmpty).toBe(true);
      expect(channel.isFull).toBe(false);
      expect(channel.isClosed).toBe(false);
      expect(channel.pendingSenders).toBe(0);
      expect(channel.pendingReceivers).toBe(0);
    });

    it('validates capacity and overflowPolicy options', () => {
      expect(() => new AsyncRingChannel({ capacity: -1 })).toThrow(StdError);
      expect(() => new AsyncRingChannel({ capacity: 1.5 })).toThrow(StdError);
      expect(() => new AsyncRingChannel({ capacity: Number.NaN })).toThrow(StdError);
      expect(() => new AsyncRingChannel({ capacity: (1 << 30) + 1 })).toThrow(StdError);
      expect(
        () => new AsyncRingChannel({ overflowPolicy: 'invalid' as 'block' }),
      ).toThrow(StdError);
    });
  });

  describe('Synchronous fast-paths, FIFO ordering, and undefined payloads', () => {
    it('delivers buffered items in strict FIFO order via trySend / tryReceive', () => {
      const channel = createAsyncRingChannel<string>({ capacity: 3 });

      expect(channel.trySend('a')).toBe(true);
      expect(channel.trySend('b')).toBe(true);
      expect(channel.trySend('c')).toBe(true);
      expect(channel.trySend('d')).toBe(false);

      expect(channel.size).toBe(3);
      expect(channel.isFull).toBe(true);
      expect(channel.isEmpty).toBe(false);

      expect(channel.tryReceive()).toEqual({ value: 'a', done: false });
      expect(channel.tryReceive()).toEqual({ value: 'b', done: false });
      expect(channel.tryReceive()).toEqual({ value: 'c', done: false });
      expect(channel.tryReceive()).toEqual({ value: undefined, done: true });

      expect(channel.size).toBe(0);
      expect(channel.isEmpty).toBe(true);
      expect(channel.isFull).toBe(false);
    });

    it('distinguishes undefined payloads from empty channel results', async () => {
      const channel = createAsyncRingChannel<undefined>({ capacity: 2 });

      expect(channel.trySend(undefined)).toBe(true);
      await channel.send(undefined);

      expect(channel.size).toBe(2);
      expect(channel.tryReceive()).toEqual({ value: undefined, done: false });
      await expect(channel.receive()).resolves.toEqual({ value: undefined, done: false });
      expect(channel.tryReceive()).toEqual({ value: undefined, done: true });
    });
  });

  describe('Backpressure ("block" policy), direct handoff, and rendezvous (capacity=0)', () => {
    it('suspends senders when full and unblocks them in FIFO order as receivers consume', async () => {
      const channel = createAsyncRingChannel<number>({ capacity: 2, overflowPolicy: 'block' });

      await channel.send(1);
      await channel.send(2);
      expect(channel.isFull).toBe(true);

      let s3Done = false;
      let s4Done = false;

      const pSend3 = channel.send(3).then(() => {
        s3Done = true;
      });
      const pSend4 = channel.send(4).then(() => {
        s4Done = true;
      });

      expect(channel.pendingSenders).toBe(2);
      expect(s3Done).toBe(false);
      expect(s4Done).toBe(false);

      // Consuming item 1 promotes sender 3 into the buffer
      await expect(channel.receive()).resolves.toEqual({ value: 1, done: false });
      await pSend3;
      expect(s3Done).toBe(true);
      expect(s4Done).toBe(false);
      expect(channel.pendingSenders).toBe(1);
      expect(channel.size).toBe(2);

      // Consuming item 2 promotes sender 4 into the buffer
      expect(channel.tryReceive()).toEqual({ value: 2, done: false });
      await pSend4;
      expect(s4Done).toBe(true);
      expect(channel.pendingSenders).toBe(0);

      expect(channel.tryReceive()).toEqual({ value: 3, done: false });
      expect(channel.tryReceive()).toEqual({ value: 4, done: false });
      expect(channel.isEmpty).toBe(true);
    });

    it('performs direct handoff to waiting receivers without touching the buffer', async () => {
      const channel = createAsyncRingChannel<string>({ capacity: 4 });

      const r1 = channel.receive();
      const r2 = channel.receive();
      expect(channel.pendingReceivers).toBe(2);

      expect(channel.trySend('first')).toBe(true);
      expect(channel.size).toBe(0);
      expect(channel.pendingReceivers).toBe(1);

      await channel.send('second');
      expect(channel.size).toBe(0);
      expect(channel.pendingReceivers).toBe(0);

      await expect(r1).resolves.toEqual({ value: 'first', done: false });
      await expect(r2).resolves.toEqual({ value: 'second', done: false });
    });

    it('supports unbuffered rendezvous channels (capacity=0)', async () => {
      const channel = createAsyncRingChannel<number>({ capacity: 0 });

      expect(channel.capacity).toBe(0);
      expect(channel.isEmpty).toBe(true);
      expect(channel.isFull).toBe(true);
      expect(channel.trySend(10)).toBe(false);

      let resolved = false;
      const sendPromise = channel.send(42).then(() => {
        resolved = true;
      });

      expect(channel.pendingSenders).toBe(1);
      expect(resolved).toBe(false);

      const res = await channel.receive();
      await sendPromise;

      expect(resolved).toBe(true);
      expect(res).toEqual({ value: 42, done: false });
      expect(channel.pendingSenders).toBe(0);
    });
  });
  describe('Overflow policies: dropOldest, dropNewest, and reject', () => {
    it('evicts the oldest buffered item under "dropOldest"', async () => {
      const channel = createAsyncRingChannel<number>({
        capacity: 3,
        overflowPolicy: 'dropOldest',
      });

      expect(channel.trySend(1)).toBe(true);
      expect(channel.trySend(2)).toBe(true);
      expect(channel.trySend(3)).toBe(true);
      expect(channel.trySend(4)).toBe(true);
      await channel.send(5);

      expect(channel.size).toBe(3);
      expect(channel.drain()).toEqual([3, 4, 5]);
    });

    it('discards incoming items under "dropNewest"', async () => {
      const channel = createAsyncRingChannel<number>({
        capacity: 2,
        overflowPolicy: 'dropNewest',
      });

      expect(channel.trySend(1)).toBe(true);
      expect(channel.trySend(2)).toBe(true);
      expect(channel.trySend(3)).toBe(false);
      await expect(channel.send(4)).resolves.toBeUndefined();

      expect(channel.size).toBe(2);
      expect(channel.drain()).toEqual([1, 2]);
    });

    it('rejects send() with ChannelFullError and returns false on trySend() under "reject"', async () => {
      const channel = createAsyncRingChannel<number>({
        capacity: 2,
        overflowPolicy: 'reject',
      });

      await channel.send(10);
      await channel.send(20);
      expect(channel.trySend(30)).toBe(false);

      let caught: unknown;
      try {
        await channel.send(30);
      } catch (err) {
        caught = err;
      }

      expect(isChannelFullError(caught)).toBe(true);
      if (isChannelFullError(caught)) {
        expect(caught.capacity).toBe(2);
      }
      expect(channel.drain()).toEqual([10, 20]);
    });
  });

  describe('drain(), clear(), half-close semantics, and AsyncIterable', () => {
    it('drains and clears buffered items while promoting parked senders', async () => {
      const channel = createAsyncRingChannel<number>({ capacity: 2 });

      await channel.send(1);
      await channel.send(2);
      const p3 = channel.send(3);
      const p4 = channel.send(4);
      const p5 = channel.send(5);

      expect(channel.pendingSenders).toBe(3);
      expect(channel.drain()).toEqual([1, 2]);

      await Promise.all([p3, p4]);
      expect(channel.size).toBe(2);
      expect(channel.pendingSenders).toBe(1);

      expect(channel.clear()).toBe(2);
      await p5;
      expect(channel.size).toBe(1);
      expect(channel.pendingSenders).toBe(0);
      expect(channel.tryReceive()).toEqual({ value: 5, done: false });
    });

    it('drains parked senders directly on unbuffered rendezvous channels (capacity=0)', async () => {
      const channel = createAsyncRingChannel<string>({ capacity: 0 });
      const p1 = channel.send('x');
      const p2 = channel.send('y');

      expect(channel.drain()).toEqual(['x', 'y']);
      await Promise.all([p1, p2]);
      expect(channel.pendingSenders).toBe(0);
    });

    it('implements half-close semantics: rejects senders, resolves empty receivers, and drains remaining buffer', async () => {
      const channel = createAsyncRingChannel<number>({ capacity: 2 });

      await channel.send(100);
      await channel.send(200);
      const pBlockedSend = channel.send(300);

      expect(channel.close()).toBe(true);
      expect(channel.close()).toBe(false);
      expect(channel.isClosed).toBe(true);

      await expect(pBlockedSend).rejects.toSatisfy(isChannelClosedError);
      await expect(channel.send(400)).rejects.toSatisfy(isChannelClosedError);
      expect(channel.trySend(400)).toBe(false);

      // Remaining buffered items are still consumable
      await expect(channel.receive()).resolves.toEqual({ value: 100, done: false });
      expect(channel.tryReceive()).toEqual({ value: 200, done: false });

      // Once drained, receive resolves gracefully with done: true
      await expect(channel.receive()).resolves.toEqual({ value: undefined, done: true });

      // Parked receivers on an empty channel resolve immediately with done: true upon close()
      const ch2 = createAsyncRingChannel<number>({ capacity: 2 });
      const rParked = ch2.receive();
      ch2.close();
      await expect(rParked).resolves.toEqual({ value: undefined, done: true });
    });

    it('supports for await...of iteration and early break without closing the channel', async () => {
      const channel = createAsyncRingChannel<number>({ capacity: 4 });
      await channel.send(1);
      await channel.send(2);
      await channel.send(3);

      const firstBatch: number[] = [];
      for await (const item of channel) {
        firstBatch.push(item);
        if (item === 2) {
          break;
        }
      }

      expect(firstBatch).toEqual([1, 2]);
      expect(channel.isClosed).toBe(false);

      await channel.send(4);
      channel.close();

      const secondBatch: number[] = [];
      for await (const item of channel) {
        secondBatch.push(item);
      }

      expect(secondBatch).toEqual([3, 4]);
    });

    it('distributes items across multiple concurrent for await...of consumers without loss or duplication', async () => {
      const channel = createAsyncRingChannel<number>({ capacity: 8 });
      const totalItems = 100;
      const workerCount = 4;
      const consumed: number[] = [];

      const workers = Array.from({ length: workerCount }, async () => {
        for await (const item of channel) {
          consumed.push(item);
        }
      });

      for (let i = 0; i < totalItems; i++) {
        await channel.send(i);
      }
      channel.close();

      await Promise.all(workers);

      expect(consumed).toHaveLength(totalItems);
      consumed.sort((a, b) => a - b);
      for (let i = 0; i < totalItems; i++) {
        expect(consumed[i]).toBe(i);
      }
    });

    it('handles overflow policies deterministically on unbuffered rendezvous channels (capacity=0)', async () => {
      const rejectCh = createAsyncRingChannel<number>({ capacity: 0, overflowPolicy: 'reject' });
      expect(rejectCh.trySend(1)).toBe(false);
      await expect(rejectCh.send(1)).rejects.toSatisfy(isChannelFullError);

      const dropNewestCh = createAsyncRingChannel<number>({ capacity: 0, overflowPolicy: 'dropNewest' });
      expect(dropNewestCh.trySend(1)).toBe(false);
      await expect(dropNewestCh.send(1)).resolves.toBeUndefined();
      expect(dropNewestCh.pendingSenders).toBe(0);

      const dropOldestCh = createAsyncRingChannel<number>({ capacity: 0, overflowPolicy: 'dropOldest' });
      expect(dropOldestCh.trySend(1)).toBe(false);
      const parked = dropOldestCh.send(42);
      expect(dropOldestCh.pendingSenders).toBe(1);
      await expect(dropOldestCh.receive()).resolves.toEqual({ value: 42, done: false });
      await parked;
    });
  });

  describe('AbortSignal cancellation', () => {
    it('rejects immediately on pre-aborted signals without mutating channel state', async () => {
      const channel = createAsyncRingChannel<number>({ capacity: 2 });
      const controller = new AbortController();
      const reason = new Error('Pre-aborted');
      controller.abort(reason);

      await expect(channel.send(1, { signal: controller.signal })).rejects.toBe(reason);
      await expect(channel.receive({ signal: controller.signal })).rejects.toBe(reason);
      expect(channel.isEmpty).toBe(true);
    });

    it('lazily cancels suspended senders and receivers in O(1) and detaches listeners on settlement', async () => {
      const channel = createAsyncRingChannel<number>({ capacity: 1 });
      await channel.send(1);

      const sendAbort = new AbortController();
      const sendReason = new Error('Send aborted');
      const pAbortedSend = channel.send(2, { signal: sendAbort.signal });
      const pValidSend = channel.send(3);

      expect(channel.pendingSenders).toBe(2);
      sendAbort.abort(sendReason);

      await expect(pAbortedSend).rejects.toBe(sendReason);
      expect(channel.pendingSenders).toBe(1);

      // Consuming item 1 skips the cancelled sender (2) and promotes valid sender (3)
      await expect(channel.receive()).resolves.toEqual({ value: 1, done: false });
      await pValidSend;
      expect(channel.tryReceive()).toEqual({ value: 3, done: false });

      // Receiver cancellation + listener cleanup check
      const recvAbort = new AbortController();
      const spyRemove = vi.spyOn(recvAbort.signal, 'removeEventListener');
      const pAbortedRecv = channel.receive({ signal: recvAbort.signal });

      const activeRecvAbort = new AbortController();
      const spyActiveRemove = vi.spyOn(activeRecvAbort.signal, 'removeEventListener');
      const pValidRecv = channel.receive({ signal: activeRecvAbort.signal });

      expect(channel.pendingReceivers).toBe(2);
      recvAbort.abort(new Error('Receive aborted'));
      await expect(pAbortedRecv).rejects.toThrow('Receive aborted');
      expect(channel.pendingReceivers).toBe(1);

      // Sending item skips cancelled receiver and delivers directly to pValidRecv
      expect(channel.trySend(99)).toBe(true);
      await expect(pValidRecv).resolves.toEqual({ value: 99, done: false });
      expect(spyRemove).toHaveBeenCalledTimes(0);
      expect(spyActiveRemove).toHaveBeenCalledTimes(1);
    });
  });
});


