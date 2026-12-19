// src/async/ring-channel/async-ring-channel.ts

import { StdRingDeque } from '../../containers/ring-queue';
import { StdError } from '../../errors';
import { type AbortSignalLike, getAbortReason, isAbortSignalLike } from '../_internal';
import { ChannelClosedError, ChannelFullError } from '../errors';
import type {
  ChannelOverflowPolicy,
  ChannelResult,
  IAsyncRingChannel,
  IAsyncRingChannelOptions,
  IChannelReceiveOptions,
  IChannelSendOptions,
} from './interfaces';

const DEFAULT_CAPACITY = 16;
const MAX_CHANNEL_CAPACITY = 1 << 30;
const DEFAULT_MAX_POOL_SIZE = 128;

const DONE_RESULT: ChannelResult<never> = Object.freeze({
  value: undefined,
  done: true,
});

/**
 * Monomorphic pooled waiter record shared by both sender and receiver wait queues.
 * Deterministic field initialization guarantees a single V8 Hidden Class.
 */
class ChannelWaiterSlot {
  public value: unknown;
  public resolve: ((result: unknown) => void) | undefined;
  public reject: ((reason?: unknown) => void) | undefined;
  public signal: AbortSignalLike | undefined;
  public onAbort: (() => void) | undefined;
  public cancelled: boolean;

  constructor() {
    this.value = undefined;
    this.resolve = undefined;
    this.reject = undefined;
    this.signal = undefined;
    this.onAbort = undefined;
    this.cancelled = false;
  }

  public reset(): void {
    this.value = undefined;
    this.resolve = undefined;
    this.reject = undefined;
    this.signal = undefined;
    this.onAbort = undefined;
    this.cancelled = false;
  }
}

/**
 * Bounded circular-buffer producer-consumer channel implementing {@link IAsyncRingChannel}.
 *
 * @template T Type of values transmitted through the channel.
 * @see {@link IAsyncRingChannel}
 */
export class AsyncRingChannel<T> implements IAsyncRingChannel<T> {
  private readonly _buffer: StdRingDeque<T> | null;
  private readonly _capacity: number;
  private readonly _overflowPolicy: ChannelOverflowPolicy;
  private readonly _sendWaiters: StdRingDeque<ChannelWaiterSlot>;
  private readonly _receiveWaiters: StdRingDeque<ChannelWaiterSlot>;
  private readonly _freeList: ChannelWaiterSlot[];
  private readonly _maxPoolSize: number;

  private _closed: boolean;
  private _pendingSenders: number;
  private _pendingReceivers: number;

  constructor(options?: IAsyncRingChannelOptions) {
    const rawCapacity = options?.capacity ?? DEFAULT_CAPACITY;
    this._capacity = validateCapacity(rawCapacity);

    const policy = options?.overflowPolicy ?? 'block';
    this._overflowPolicy = validateOverflowPolicy(policy);

    this._buffer =
      this._capacity > 0
        ? new StdRingDeque<T>({
          initialCapacity: this._capacity,
          maxCapacity: this._capacity,
        })
        : null;

    this._sendWaiters = new StdRingDeque<ChannelWaiterSlot>({ initialCapacity: 8 });
    this._receiveWaiters = new StdRingDeque<ChannelWaiterSlot>({ initialCapacity: 8 });
    this._freeList = [];

    const rawPoolSize = options?.maxPoolSize ?? DEFAULT_MAX_POOL_SIZE;
    this._maxPoolSize = rawPoolSize > 0 ? rawPoolSize | 0 : 0;

    this._closed = false;
    this._pendingSenders = 0;
    this._pendingReceivers = 0;
  }

  public get size(): number {
    return this._buffer !== null ? this._buffer.length : 0;
  }

  public get capacity(): number {
    return this._capacity;
  }

  public get isEmpty(): boolean {
    return this._buffer === null || this._buffer.isEmpty;
  }

  public get isFull(): boolean {
    return this._buffer === null || this._buffer.isFull;
  }

  public get isClosed(): boolean {
    return this._closed;
  }

  public get pendingSenders(): number {
    return this._pendingSenders;
  }

  public get pendingReceivers(): number {
    return this._pendingReceivers;
  }

  public get overflowPolicy(): ChannelOverflowPolicy {
    return this._overflowPolicy;
  }

  public trySend(item: T): boolean {
    if (this._closed) {
      return false;
    }

    // Fast-path 1: direct handoff to a waiting receiver when buffer has no queued items
    if (this._pendingReceivers > 0 && (this._buffer === null || this._buffer.isEmpty)) {
      const receiver = this._popActiveReceiver();
      if (receiver !== undefined) {
        const resolveFn = receiver.resolve!;
        this._releaseSlot(receiver);
        resolveFn({ value: item, done: false });
        return true;
      }
    }

    // Fast-path 2: unbuffered rendezvous channel with no active receiver
    if (this._buffer === null) {
      return false;
    }

    // Fast-path 3: buffered channel with policy handling
    if (this._overflowPolicy === 'dropOldest') {
      this._buffer.pushBackOverwrite(item);
      return true;
    }

    return this._buffer.tryPushBack(item);
  }

  public send(item: T, options?: IChannelSendOptions): Promise<void> {
    const signal = options?.signal;
    const hasSignal = isAbortSignalLike(signal);

    if (hasSignal && signal.aborted) {
      return Promise.reject(getAbortReason(signal));
    }

    if (this._closed) {
      return Promise.reject(new ChannelClosedError());
    }

    // Fast-path 1: direct handoff to an active waiting receiver
    if (this._pendingReceivers > 0 && (this._buffer === null || this._buffer.isEmpty)) {
      const receiver = this._popActiveReceiver();
      if (receiver !== undefined) {
        const resolveFn = receiver.resolve!;
        this._releaseSlot(receiver);
        resolveFn({ value: item, done: false });
        return Promise.resolve();
      }
    }

    // Fast-path 2: buffer has available space
    if (this._buffer !== null && this._buffer.tryPushBack(item)) {
      return Promise.resolve();
    }

    // Overflow / unbuffered rendezvous handling
    const policy = this._overflowPolicy;
    if (policy === 'dropOldest' && this._buffer !== null) {
      this._buffer.pushBackOverwrite(item);
      return Promise.resolve();
    }

    if (policy === 'dropNewest') {
      return Promise.resolve();
    }

    if (policy === 'reject') {
      return Promise.reject(new ChannelFullError(this._capacity));
    }

    // 'block' (or 'dropOldest' on capacity === 0): suspend sender until consumed or closed
    return this._parkSender(item, hasSignal ? signal : undefined);
  }
  public tryReceive(): ChannelResult<T> {
    const buf = this._buffer;

    // Fast-path 1: extract from non-empty circular buffer
    if (buf !== null && !buf.isEmpty) {
      const value = buf.popFront() as T;
      this._promoteNextSenderToBuffer();
      return { value, done: false };
    }

    // Fast-path 2: direct handoff from a parked sender (e.g., capacity === 0)
    if (this._pendingSenders > 0) {
      const sender = this._popActiveSender();
      if (sender !== undefined) {
        const value = sender.value as T;
        const resolveFn = sender.resolve!;
        this._releaseSlot(sender);
        resolveFn(undefined);
        return { value, done: false };
      }
    }

    return DONE_RESULT;
  }

  public receive(options?: IChannelReceiveOptions): Promise<ChannelResult<T>> {
    const signal = options?.signal;
    const hasSignal = isAbortSignalLike(signal);

    if (hasSignal && signal.aborted) {
      return Promise.reject(getAbortReason(signal));
    }

    const buf = this._buffer;

    // Fast-path 1: buffered item is already available (works both when open and half-closed)
    if (buf !== null && !buf.isEmpty) {
      const value = buf.popFront() as T;
      this._promoteNextSenderToBuffer();
      return Promise.resolve({ value, done: false });
    }

    // Fast-path 2: direct handoff from a parked sender (e.g., capacity === 0)
    if (this._pendingSenders > 0) {
      const sender = this._popActiveSender();
      if (sender !== undefined) {
        const value = sender.value as T;
        const resolveFn = sender.resolve!;
        this._releaseSlot(sender);
        resolveFn(undefined);
        return Promise.resolve({ value, done: false });
      }
    }

    // Fast-path 3: channel is closed and completely drained
    if (this._closed) {
      return Promise.resolve(DONE_RESULT);
    }

    // Slow-path: park receiver in FIFO wait queue
    return this._parkReceiver(hasSignal ? signal : undefined);
  }

  public drain(): T[] {
    const buf = this._buffer;

    // Unbuffered rendezvous channel: pull directly from any parked senders
    if (buf === null) {
      if (this._pendingSenders === 0) {
        return [];
      }
      const items: T[] = [];
      while (this._pendingSenders > 0) {
        const sender = this._popActiveSender();
        if (sender === undefined) {
          break;
        }
        items.push(sender.value as T);
        const resolveFn = sender.resolve!;
        this._releaseSlot(sender);
        resolveFn(undefined);
      }
      return items;
    }

    if (buf.isEmpty) {
      return [];
    }

    const items = buf.toArray();
    buf.clear();
    this._fillBufferFromSenders();
    return items;
  }

  public clear(): number {
    const buf = this._buffer;
    if (buf === null || buf.isEmpty) {
      return 0;
    }

    const clearedCount = buf.length;
    buf.clear();
    this._fillBufferFromSenders();
    return clearedCount;
  }

  public close(): boolean {
    if (this._closed) {
      return false;
    }

    this._closed = true;

    // Reject all parked senders with ChannelClosedError
    while (!this._sendWaiters.isEmpty) {
      const slot = this._sendWaiters.popFront()!;
      if (!slot.cancelled) {
        slot.cancelled = true;
        if (slot.signal !== undefined && slot.onAbort !== undefined) {
          slot.signal.removeEventListener('abort', slot.onAbort);
        }
        const rejectFn = slot.reject;
        this._releaseSlot(slot);
        rejectFn?.(new ChannelClosedError());
      } else {
        this._releaseSlot(slot);
      }
    }
    this._pendingSenders = 0;

    // Resolve all parked receivers with DONE_RESULT (buffer is guaranteed empty if receivers were parked)
    while (!this._receiveWaiters.isEmpty) {
      const slot = this._receiveWaiters.popFront()!;
      if (!slot.cancelled) {
        slot.cancelled = true;
        if (slot.signal !== undefined && slot.onAbort !== undefined) {
          slot.signal.removeEventListener('abort', slot.onAbort);
        }
        const resolveFn = slot.resolve;
        this._releaseSlot(slot);
        resolveFn?.(DONE_RESULT);
      } else {
        this._releaseSlot(slot);
      }
    }
    this._pendingReceivers = 0;

    return true;
  }

  public next(): Promise<IteratorResult<T, undefined>> {
    return this.receive();
  }

  public return(): Promise<IteratorResult<T, undefined>> {
    // Do not close the channel on early consumer exit (`break` in `for await...of`)
    // so other concurrent consumers can continue reading.
    return Promise.resolve(DONE_RESULT);
  }

  public [Symbol.asyncIterator](): AsyncIterableIterator<T> {
    return this;
  }
  private _parkSender(item: T, signal: AbortSignalLike | undefined): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const slot = this._acquireSlot();
      slot.value = item;
      slot.resolve = resolve as (result: unknown) => void;
      slot.reject = reject;
      slot.cancelled = false;

      if (signal !== undefined) {
        slot.signal = signal;
        const onAbort = (): void => {
          if (slot.cancelled) {
            return;
          }
          slot.cancelled = true;
          slot.value = undefined;
          slot.resolve = undefined;
          slot.reject = undefined;
          slot.signal = undefined;
          slot.onAbort = undefined;

          this._pendingSenders = (this._pendingSenders - 1) | 0;
          reject(getAbortReason(signal));
        };
        slot.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this._sendWaiters.pushBack(slot);
      this._pendingSenders = (this._pendingSenders + 1) | 0;
    });
  }

  private _parkReceiver(signal: AbortSignalLike | undefined): Promise<ChannelResult<T>> {
    return new Promise<ChannelResult<T>>((resolve, reject) => {
      const slot = this._acquireSlot();
      slot.resolve = resolve as (result: unknown) => void;
      slot.reject = reject;
      slot.cancelled = false;

      if (signal !== undefined) {
        slot.signal = signal;
        const onAbort = (): void => {
          if (slot.cancelled) {
            return;
          }
          slot.cancelled = true;
          slot.value = undefined;
          slot.resolve = undefined;
          slot.reject = undefined;
          slot.signal = undefined;
          slot.onAbort = undefined;

          this._pendingReceivers = (this._pendingReceivers - 1) | 0;
          reject(getAbortReason(signal));
        };
        slot.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this._receiveWaiters.pushBack(slot);
      this._pendingReceivers = (this._pendingReceivers + 1) | 0;
    });
  }

  private _acquireSlot(): ChannelWaiterSlot {
    const recycled = this._freeList.pop();
    return recycled !== undefined ? recycled : new ChannelWaiterSlot();
  }

  private _releaseSlot(slot: ChannelWaiterSlot): void {
    slot.reset();
    if (this._freeList.length < this._maxPoolSize) {
      this._freeList.push(slot);
    }
  }

  private _popActiveReceiver(): ChannelWaiterSlot | undefined {
    while (!this._receiveWaiters.isEmpty) {
      const slot = this._receiveWaiters.popFront()!;
      if (slot.cancelled) {
        this._releaseSlot(slot);
        continue;
      }

      slot.cancelled = true;
      if (slot.signal !== undefined && slot.onAbort !== undefined) {
        slot.signal.removeEventListener('abort', slot.onAbort);
      }
      this._pendingReceivers = (this._pendingReceivers - 1) | 0;
      return slot;
    }

    this._pendingReceivers = 0;
    return undefined;
  }

  private _popActiveSender(): ChannelWaiterSlot | undefined {
    while (!this._sendWaiters.isEmpty) {
      const slot = this._sendWaiters.popFront()!;
      if (slot.cancelled) {
        this._releaseSlot(slot);
        continue;
      }

      slot.cancelled = true;
      if (slot.signal !== undefined && slot.onAbort !== undefined) {
        slot.signal.removeEventListener('abort', slot.onAbort);
      }
      this._pendingSenders = (this._pendingSenders - 1) | 0;
      return slot;
    }

    this._pendingSenders = 0;
    return undefined;
  }

  private _promoteNextSenderToBuffer(): void {
    const buf = this._buffer;
    if (buf === null || buf.isFull || this._pendingSenders === 0) {
      return;
    }

    const sender = this._popActiveSender();
    if (sender !== undefined) {
      const value = sender.value as T;
      const resolveFn = sender.resolve!;
      this._releaseSlot(sender);
      buf.pushBack(value);
      resolveFn(undefined);
    }
  }

  private _fillBufferFromSenders(): void {
    const buf = this._buffer;
    if (buf === null || this._pendingSenders === 0) {
      return;
    }

    while (!buf.isFull && this._pendingSenders > 0) {
      const sender = this._popActiveSender();
      if (sender === undefined) {
        break;
      }
      const value = sender.value as T;
      const resolveFn = sender.resolve!;
      this._releaseSlot(sender);
      buf.pushBack(value);
      resolveFn(undefined);
    }
  }
}

function validateCapacity(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > MAX_CHANNEL_CAPACITY) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly capacity: number }>(
      `Expected capacity to be an integer between 0 and ${MAX_CHANNEL_CAPACITY}, got ${value}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { capacity: value },
      }
    );
  }
  return value;
}

function validateOverflowPolicy(value: ChannelOverflowPolicy): ChannelOverflowPolicy {
  if (value !== 'block' && value !== 'dropOldest' && value !== 'dropNewest' && value !== 'reject') {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly overflowPolicy: unknown }>(
      `Expected overflowPolicy to be 'block', 'dropOldest', 'dropNewest', or 'reject', got ${String(value)}`,
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { overflowPolicy: value },
      }
    );
  }
  return value;
}

/**
 * Factory helper that instantiates a new {@link AsyncRingChannel}.
 *
 * @template T Type of values transmitted through the channel.
 */
export function createAsyncRingChannel<T>(options?: IAsyncRingChannelOptions): AsyncRingChannel<T> {
  return new AsyncRingChannel<T>(options);
}
