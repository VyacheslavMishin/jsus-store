// src/async/ring-channel/interfaces.ts

import type { AbortSignalLike } from '../_internal';

/**
 * Buffer overflow strategy applied by {@link IAsyncRingChannel} when `send()` or `trySend()`
 * is invoked while the channel buffer has reached its configured `capacity`
 * (or when `capacity === 0` and no receiver is actively waiting).
 *
 * - `'block'`: suspends `send()` until a receiver consumes an item or frees buffer space (`trySend()` returns `false`).
 * - `'dropOldest'`: evicts the oldest buffered item in `O(1)` time to make room for the new item (for `capacity === 0`, falls back to `'block'` on `send()` and `false` on `trySend()`).
 * - `'dropNewest'`: silently discards the incoming item and resolves immediately (`trySend()` returns `false`).
 * - `'reject'`: immediately rejects `send()` with {@link ChannelFullError} (`trySend()` returns `false`).
 */
export type ChannelOverflowPolicy = 'block' | 'dropOldest' | 'dropNewest' | 'reject';

/**
 * Discriminated result returned by {@link IAsyncRingChannel.receive} and {@link IAsyncRingChannel.tryReceive}.
 * Conforms directly to `IteratorResult<T, undefined>` so `receive()` doubles as `AsyncIterator.next()`
 * without wrapper allocations or `try/catch` overhead on graceful channel closure.
 *
 * @template T Type of values transmitted through the channel.
 */
export type ChannelResult<T> =
  | { readonly value: T; readonly done: false }
  | { readonly value: undefined; readonly done: true };

/**
 * Construction options for {@link IAsyncRingChannel}.
 */
export interface IAsyncRingChannelOptions {
  /**
   * Maximum number of items the circular buffer can hold before applying {@link overflowPolicy}.
   * Must be an integer in `[0, 2^30]`. When `0`, operates as an unbuffered rendezvous channel
   * performing direct handoffs between senders and receivers.
   *
   * @default 16
   */
  readonly capacity?: number;

  /**
   * Strategy applied when attempting to send into a full channel.
   *
   * @default 'block'
   */
  readonly overflowPolicy?: ChannelOverflowPolicy;

  /**
   * Maximum number of recycled internal waiter slots retained in the `freeList` pool
   * to avoid allocations under burst producer/consumer contention.
   *
   * @default 128
   */
  readonly maxPoolSize?: number;
}

/**
 * Per-operation options passed to {@link IAsyncRingChannel.send}.
 */
export interface IChannelSendOptions {
  /**
   * Optional cancellation signal for a suspended send operation.
   *
   * - If aborted before invocation: rejects immediately without touching the channel.
   * - If aborted while parked in `'block'` mode: marks the waiter slot cancelled in `O(1)` time,
   *   decrements `pendingSenders`, and rejects immediately with `signal.reason`.
   */
  readonly signal?: AbortSignalLike;
}

/**
 * Per-operation options passed to {@link IAsyncRingChannel.receive}.
 */
export interface IChannelReceiveOptions {
  /**
   * Optional cancellation signal for a suspended receive operation.
   *
   * - If aborted before invocation: rejects immediately without consuming an item.
   * - If aborted while parked waiting for data: marks the waiter slot cancelled in `O(1)` time,
   *   decrements `pendingReceivers`, and rejects immediately with `signal.reason`.
   */
  readonly signal?: AbortSignalLike;
}

/**
 * Bounded circular-buffer producer-consumer channel supporting backpressure,
 * overflow policies, direct handoff, batch draining, and `for await...of` iteration.
 *
 * @template T Type of values transmitted through the channel.
 */
export interface IAsyncRingChannel<T> extends AsyncIterableIterator<T> {
  /**
   * Current number of items buffered in the channel (`0` for unbuffered rendezvous channels).
   */
  readonly size: number;

  /**
   * Configured logical buffer capacity (`0 <= capacity <= 2^30`).
   */
  readonly capacity: number;

  /**
   * Indicates whether the channel buffer currently holds zero items (`size === 0`).
   */
  readonly isEmpty: boolean;

  /**
   * Indicates whether the channel buffer has reached its configured `capacity`
   * (`true` at all times when `capacity === 0`).
   */
  readonly isFull: boolean;

  /**
   * Indicates whether {@link close} has been called on this channel.
   */
  readonly isClosed: boolean;

  /**
   * Number of active (non-cancelled) senders currently suspended waiting for buffer space or a receiver.
   */
  readonly pendingSenders: number;

  /**
   * Number of active (non-cancelled) receivers currently suspended waiting for an incoming item.
   */
  readonly pendingReceivers: number;

  /**
   * Configured overflow policy for this channel.
   */
  readonly overflowPolicy: ChannelOverflowPolicy;

  /**
   * Attempts to synchronously deliver `item` without suspending or throwing exceptions.
   *
   * - Returns `false` if the channel is closed.
   * - Performs a direct handoff and returns `true` if a live receiver is waiting.
   * - Otherwise enqueues into the circular buffer according to {@link overflowPolicy}
   *   (returns `true` if accepted or evicted an older item under `'dropOldest'`, `false` otherwise).
   */
  trySend(item: T): boolean;

  /**
   * Sends `item` into the channel, resolving once the item has been handed off directly
   * to a waiting receiver, buffered, or handled by {@link overflowPolicy}.
   *
   * @throws {ChannelClosedError} If the channel is already closed or closed while the sender is suspended.
   * @throws {ChannelFullError} If {@link overflowPolicy} is `'reject'` and no capacity is available.
   */
  send(item: T, options?: IChannelSendOptions): Promise<void>;

  /**
   * Attempts to synchronously extract the oldest item without suspending or throwing exceptions.
   *
   * - Returns `{ value: item, done: false }` if an item was available in the buffer or from a waiting sender.
   * - Returns `{ value: undefined, done: true }` if no item is currently available (whether open or closed).
   */
  tryReceive(): ChannelResult<T>;

  /**
   * Consumes and resolves with the next item from the channel, suspending if none is currently available.
   *
   * - Resolves with `{ value: item, done: false }` when an item is received.
   * - Resolves with `{ value: undefined, done: true }` once the channel is closed and completely drained.
   */
  receive(options?: IChannelReceiveOptions): Promise<ChannelResult<T>>;

  /**
   * Synchronously extracts and clears all currently buffered items (and pulls from parked senders
   * if `capacity === 0` or buffer space allows) in FIFO order as a flat JS array.
   */
  drain(): T[];

  /**
   * Removes all currently buffered items and releases internal references in `O(N)` time.
   * If senders are suspended in `'block'` mode, promotes them into the newly freed buffer space.
   *
   * @returns Number of buffered items evicted.
   */
  clear(): number;

  /**
   * Closes the channel idempotently (half-close semantics).
   *
   * - Rejects all currently suspended senders and any future `send()` calls with {@link ChannelClosedError}.
   * - Resolves all currently suspended receivers with `{ value: undefined, done: true }`.
   * - Preserves already buffered items so receivers can drain remaining data before observing `{ done: true }`.
   *
   * @returns `true` if this call transitioned the channel from open to closed; `false` if already closed.
   */
  close(): boolean;

  /**
   * Advances the async iterator by calling {@link receive}.
   */
  next(): Promise<IteratorResult<T, undefined>>;

  /**
   * Called automatically when a consumer exits `for await...of` early (via `break`, `return`, or `throw`).
   * Does not close the underlying channel so other concurrent consumers can keep reading.
   */
  return(value?: unknown): Promise<IteratorResult<T, undefined>>;

  /**
   * Returns `this`, making the channel directly usable in `for await...of` loops.
   */
  [Symbol.asyncIterator](): AsyncIterableIterator<T>;
}

