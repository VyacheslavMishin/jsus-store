// benchmarks/async-ring-channel.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AsyncRingChannel } from 'jsus-store/async-ring-channel';
import { defineCase, runSuite } from './_shared/runner.js';

function noop(): void {}

interface NaiveSender<T> {
  readonly value: T;
  readonly resolve: () => void;
  readonly reject: (reason?: unknown) => void;
}

interface NaiveReceiver<T> {
  readonly resolve: (result: { value: T | undefined; done: boolean }) => void;
}

/**
 * Classic DIY JS bounded channel backed by native `Array.push` / `Array.shift`.
 * Suffers from O(N) array shifts on dequeue/eviction and per-waiter object allocations.
 */
class NaiveArrayShiftChannel<T> {
  private readonly _capacity: number;
  private readonly _policy: 'block' | 'dropOldest';
  private readonly _buffer: T[] = [];
  private readonly _senders: NaiveSender<T>[] = [];
  private readonly _receivers: NaiveReceiver<T>[] = [];
  private _closed = false;

  constructor(capacity: number, policy: 'block' | 'dropOldest' = 'block') {
    this._capacity = capacity;
    this._policy = policy;
  }

  trySend(item: T): boolean {
    if (this._closed) {
      return false;
    }
    if (this._receivers.length > 0 && this._buffer.length === 0) {
      const r = this._receivers.shift()!;
      r.resolve({ value: item, done: false });
      return true;
    }
    if (this._buffer.length >= this._capacity) {
      if (this._policy === 'dropOldest') {
        this._buffer.shift();
        this._buffer.push(item);
        return true;
      }
      return false;
    }
    this._buffer.push(item);
    return true;
  }

  send(item: T): Promise<void> {
    if (this.trySend(item)) {
      return Promise.resolve();
    }
    if (this._closed) {
      return Promise.reject(new Error('Closed'));
    }
    return new Promise<void>((resolve, reject) => {
      this._senders.push({ value: item, resolve, reject });
    });
  }

  tryReceive(): { value: T | undefined; done: boolean } {
    if (this._buffer.length > 0) {
      const value = this._buffer.shift()!;
      if (this._senders.length > 0 && this._buffer.length < this._capacity) {
        const s = this._senders.shift()!;
        this._buffer.push(s.value);
        s.resolve();
      }
      return { value, done: false };
    }
    if (this._senders.length > 0) {
      const s = this._senders.shift()!;
      s.resolve();
      return { value: s.value, done: false };
    }
    return { value: undefined, done: true };
  }

  receive(): Promise<{ value: T | undefined; done: boolean }> {
    if (this._buffer.length > 0 || this._senders.length > 0) {
      return Promise.resolve(this.tryReceive());
    }
    if (this._closed) {
      return Promise.resolve({ value: undefined, done: true });
    }
    return new Promise((resolve) => {
      this._receivers.push({ resolve });
    });
  }

  close(): void {
    this._closed = true;
    while (this._senders.length > 0) {
      this._senders.shift()!.reject(new Error('Closed'));
    }
    while (this._receivers.length > 0) {
      this._receivers.shift()!.resolve({ value: undefined, done: true });
    }
  }

  reopenForBench(): void {
    this._closed = false;
  }
}

const BURST_CAPACITY = 512;
const OVERWRITE_OPS = 2048;
const CONTENTION_BATCH = 512;

export async function runAsyncRingChannelBenchmarks(): Promise<void> {
  await runSuite({
    name: `AsyncRingChannel — Sync Burst Fill + Drain (${BURST_CAPACITY} items)`,
    cases: [
      defineCase({
        name: 'NaiveArrayShiftChannel: trySend() + tryReceive() [O(N^2) shift]',
        baseline: true,
        allocIterations: 100,
        setup: () => new NaiveArrayShiftChannel<number>(BURST_CAPACITY, 'block'),
        fn(ch) {
          for (let i = 0; i < BURST_CAPACITY; i++) {
            ch.trySend(i);
          }
          let sum = 0;
          for (let i = 0; i < BURST_CAPACITY; i++) {
            sum += ch.tryReceive().value!;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'AsyncRingChannel (jsus-store): trySend() + tryReceive() [O(1) ring]',
        allocIterations: 100,
        setup: () => new AsyncRingChannel<number>({ capacity: BURST_CAPACITY }),
        fn(ch) {
          for (let i = 0; i < BURST_CAPACITY; i++) {
            ch.trySend(i);
          }
          let sum = 0;
          for (let i = 0; i < BURST_CAPACITY; i++) {
            sum += ch.tryReceive().value!;
          }
          return sum;
        },
      }),
      defineCase({
        name: 'AsyncRingChannel (jsus-store): trySend() + drain() [batch array copy]',
        allocIterations: 100,
        setup: () => new AsyncRingChannel<number>({ capacity: BURST_CAPACITY }),
        fn(ch) {
          for (let i = 0; i < BURST_CAPACITY; i++) {
            ch.trySend(i);
          }
          const items = ch.drain();
          return items.length;
        },
      }),
    ],
  });
  await runSuite({
    name: `AsyncRingChannel — Sliding Window Overwrite (${OVERWRITE_OPS} msgs, cap=256)`,
    cases: [
      defineCase({
        name: 'NaiveArrayShiftChannel (dropOldest): shift() + push() [O(N) per eviction]',
        baseline: true,
        allocIterations: 50,
        setup: () => new NaiveArrayShiftChannel<number>(256, 'dropOldest'),
        fn(ch) {
          for (let i = 0; i < OVERWRITE_OPS; i++) {
            ch.trySend(i);
          }
          return OVERWRITE_OPS;
        },
      }),
      defineCase({
        name: 'AsyncRingChannel (jsus-store, dropOldest): pushBackOverwrite() [O(1), 0 alloc]',
        allocIterations: 50,
        setup: () =>
          new AsyncRingChannel<number>({
            capacity: 256,
            overflowPolicy: 'dropOldest',
          }),
        fn(ch) {
          for (let i = 0; i < OVERWRITE_OPS; i++) {
            ch.trySend(i);
          }
          return OVERWRITE_OPS;
        },
      }),
    ],
  });

  await runSuite({
    name: `AsyncRingChannel — Backpressure Contention (${CONTENTION_BATCH} parked senders + drain)`,
    cases: [
      defineCase({
        name: 'NaiveArrayShiftChannel: parked send() + tryReceive() [new waiter obj/op]',
        baseline: true,
        allocIterations: 40,
        setup: () => {
          const ch = new NaiveArrayShiftChannel<number>(16, 'block');
          for (let i = 0; i < 16; i++) {
            ch.trySend(i);
          }
          return ch;
        },
        fn(ch) {
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            ch.send(i).catch(noop);
          }
          let count = 0;
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            if (!ch.tryReceive().done) {
              count++;
            }
          }
          return count;
        },
      }),
      defineCase({
        name: 'AsyncRingChannel (jsus-store): parked send() + tryReceive() [freeList pool]',
        allocIterations: 40,
        setup: () => {
          const ch = new AsyncRingChannel<number>({
            capacity: 16,
            overflowPolicy: 'block',
            maxPoolSize: CONTENTION_BATCH,
          });
          for (let i = 0; i < 16; i++) {
            ch.trySend(i);
          }
          return ch;
        },
        fn(ch) {
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            ch.send(i).catch(noop);
          }
          let count = 0;
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            if (!ch.tryReceive().done) {
              count++;
            }
          }
          return count;
        },
      }),
    ],
  });

  await runSuite({
    name: `AsyncRingChannel — Direct Handoff (${CONTENTION_BATCH} waiting receivers -> trySend)`,
    cases: [
      defineCase({
        name: 'NaiveArrayShiftChannel: receive() park + trySend() handoff [O(N^2) shift]',
        baseline: true,
        allocIterations: 40,
        setup: () => new NaiveArrayShiftChannel<number>(16, 'block'),
        fn(ch) {
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            ch.receive().then(noop);
          }
          let delivered = 0;
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            if (ch.trySend(i)) {
              delivered++;
            }
          }
          return delivered;
        },
      }),
      defineCase({
        name: 'AsyncRingChannel (jsus-store): receive() park + trySend() handoff [O(1) + freeList]',
        allocIterations: 40,
        setup: () =>
          new AsyncRingChannel<number>({
            capacity: 16,
            maxPoolSize: CONTENTION_BATCH,
          }),
        fn(ch) {
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            ch.receive().then(noop);
          }
          let delivered = 0;
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            if (ch.trySend(i)) {
              delivered++;
            }
          }
          return delivered;
        },
      }),
    ],
  });

  await runSuite({
    name: `AsyncRingChannel — Unbuffered Rendezvous (capacity=0, ${CONTENTION_BATCH} pairs)`,
    cases: [
      defineCase({
        name: 'NaiveArrayShiftChannel (cap=0): send() park + tryReceive() direct',
        baseline: true,
        allocIterations: 40,
        setup: () => new NaiveArrayShiftChannel<number>(0, 'block'),
        fn(ch) {
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            ch.send(i).catch(noop);
          }
          let count = 0;
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            if (!ch.tryReceive().done) {
              count++;
            }
          }
          return count;
        },
      }),
      defineCase({
        name: 'AsyncRingChannel (jsus-store, cap=0): send() park + tryReceive() direct',
        allocIterations: 40,
        setup: () =>
          new AsyncRingChannel<number>({
            capacity: 0,
            maxPoolSize: CONTENTION_BATCH,
          }),
        fn(ch) {
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            ch.send(i).catch(noop);
          }
          let count = 0;
          for (let i = 0; i < CONTENTION_BATCH; i++) {
            if (!ch.tryReceive().done) {
              count++;
            }
          }
          return count;
        },
      }),
    ],
  });

  const STREAM_ITEMS = 256;

  await runSuite({
    name: `AsyncRingChannel — Stream Throughput vs Web TransformStream (${STREAM_ITEMS} items)`,
    cases: [
      defineCase({
        name: 'Native Web TransformStream: writer.write() + reader.read() [cap=16]',
        baseline: true,
        allocIterations: 30,
        setup: noop,
        fn() {
          const ts = new TransformStream<number, number>(
            undefined,
            { highWaterMark: 16 },
            { highWaterMark: 16 },
          );
          const writer = ts.writable.getWriter();
          const reader = ts.readable.getReader();

          for (let i = 0; i < STREAM_ITEMS; i++) {
            writer.write(i).catch(noop);
            reader.read().then(noop);
          }
          writer.close().catch(noop);
          return STREAM_ITEMS;
        },
      }),
      defineCase({
        name: 'AsyncRingChannel (jsus-store): send() + receive() [cap=16]',
        allocIterations: 30,
        setup: noop,
        fn() {
          const ch = new AsyncRingChannel<number>({ capacity: 16 });

          for (let i = 0; i < STREAM_ITEMS; i++) {
            ch.send(i).catch(noop);
            ch.receive().then(noop);
          }
          ch.close();
          return STREAM_ITEMS;
        },
      }),
    ],
  });
}

const entryHref =
  process.argv[1] !== undefined
    ? pathToFileURL(resolve(process.argv[1])).href
    : '';
if (import.meta.url === entryHref) {
  await runAsyncRingChannelBenchmarks();
}


