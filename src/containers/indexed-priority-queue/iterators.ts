import { IteratorKind } from '../../core';
import type { IForwardIterator, IteratorStep } from '../../core';
import type { IIndexedPriorityQueue } from './interfaces';

/**
 * Internal read-only view over an `IndexedPriorityQueue`'s contiguous backing arrays.
 * Keeps `iterators.ts` decoupled from concrete queue implementations.
 *
 * @template K Type of unique keys stored in the queue.
 * @template P Type of priority values stored in the queue.
 */
export interface IIndexedHeapView<K, P> {
  /** Current number of active entries in the prefix `[0 .. size)`. */
  readonly size: number;

  /**
   * Unchecked O(1) read of the key at `index` in internal 4-ary heap (level) order.
   * Caller must ensure `0 <= index < size`.
   */
  unsafeKeyAt(index: number): K;

  /**
   * Unchecked O(1) read of the priority value at `index` in internal 4-ary heap (level) order.
   * Caller must ensure `0 <= index < size`.
   */
  unsafeValueAt(index: number): P;
}

/**
 * Zero-allocation reusable forward iterator yielding `[key, value]` pairs
 * in internal 4-ary heap (level) order.
 *
 * @warning Reuses a shared mutable `[K, P]` tuple inside a shared `IteratorStep` object.
 * @template K Type of keys yielded by the iterator.
 * @template P Type of priority values yielded by the iterator.
 */
export class IndexedHeapEntryIterator<K, P> implements IForwardIterator<[K, P]> {
  readonly kind = IteratorKind.Forward;

  private readonly _view: IIndexedHeapView<K, P>;
  private _end: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _pair: [K, P];
  private readonly _stepResult: { value: [K, P] | undefined; done: boolean };

  /**
   * @param view Read-only view over the queue's backing buffers.
   */
  constructor(view: IIndexedHeapView<K, P>) {
    this._view = view;
    this._end = view.size;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._pair = [undefined as unknown as K, undefined as unknown as P];
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  /**
   * Current zero-based cursor position in the backing heap arrays.
   */
  get index(): number {
    return this._currentIndex;
  }

  /**
   * Rewinds the iterator back to the root (`index = 0`)
   * and refreshes the end boundary from the current queue size.
   */
  reset(): void {
    this._end = this._view.size;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as P;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  /**
   * Advances to the next `[key, value]` entry in internal heap order.
   * Reuses both the internal `[K, P]` tuple and `IteratorStep` object (`0 B/op`).
   */
  next(): IteratorStep<[K, P]> {
    if (this._isDone || this._currentIndex >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const idx = this._currentIndex;
    this._pair[0] = this._view.unsafeKeyAt(idx);
    this._pair[1] = this._view.unsafeValueAt(idx);
    this._currentIndex = idx + 1;

    if (this._currentIndex >= this._end) {
      this._isDone = true;
    }

    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, P]>;
  }

  /** Returns this iterator for `for..of` and `Iterable<[K, P]>` compatibility. */
  [Symbol.iterator](): Iterator<[K, P]> {
    return this;
  }

  private _returnDone(): IteratorStep<[K, P]> {
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as P;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<[K, P]>;
  }
}

/**
 * Zero-allocation reusable forward iterator yielding keys (`K`)
 * in internal 4-ary heap (level) order.
 *
 * @template K Type of keys yielded by the iterator.
 * @template P Type of priority values stored in the queue.
 */
export class IndexedHeapKeyIterator<K, P> implements IForwardIterator<K> {
  readonly kind = IteratorKind.Forward;

  private readonly _view: IIndexedHeapView<K, P>;
  private _end: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  /**
   * @param view Read-only view over the queue's backing buffers.
   */
  constructor(view: IIndexedHeapView<K, P>) {
    this._view = view;
    this._end = view.size;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  /**
   * Current zero-based cursor position in the backing heap arrays.
   */
  get index(): number {
    return this._currentIndex;
  }

  /**
   * Rewinds the iterator back to the root (`index = 0`)
   * and refreshes the end boundary from the current queue size.
   */
  reset(): void {
    this._end = this._view.size;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  /**
   * Advances to the next key in internal heap order.
   * Reuses the internal `IteratorStep` object (`0 B/op`).
   */
  next(): IteratorStep<K> {
    if (this._isDone || this._currentIndex >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const key = this._view.unsafeKeyAt(this._currentIndex);
    this._currentIndex++;

    if (this._currentIndex >= this._end) {
      this._isDone = true;
    }

    this._stepResult.value = key;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
  }

  /** Returns this iterator for `for..of` and `Iterable<K>` compatibility. */
  [Symbol.iterator](): Iterator<K> {
    return this;
  }

  private _returnDone(): IteratorStep<K> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<K>;
  }
}

/**
 * Zero-allocation reusable forward iterator yielding priority values (`P`)
 * in internal 4-ary heap (level) order.
 *
 * @template K Type of keys stored in the queue.
 * @template P Type of priority values yielded by the iterator.
 */
export class IndexedHeapValueIterator<K, P> implements IForwardIterator<P> {
  readonly kind = IteratorKind.Forward;

  private readonly _view: IIndexedHeapView<K, P>;
  private _end: number;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: P | undefined; done: boolean };

  /**
   * @param view Read-only view over the queue's backing buffers.
   */
  constructor(view: IIndexedHeapView<K, P>) {
    this._view = view;
    this._end = view.size;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  /**
   * Current zero-based cursor position in the backing heap arrays.
   */
  get index(): number {
    return this._currentIndex;
  }

  /**
   * Rewinds the iterator back to the root (`index = 0`)
   * and refreshes the end boundary from the current queue size.
   */
  reset(): void {
    this._end = this._view.size;
    this._currentIndex = 0;
    this._isDone = this._end === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  /**
   * Advances to the next priority value in internal heap order.
   * Reuses the internal `IteratorStep` object (`0 B/op`).
   */
  next(): IteratorStep<P> {
    if (this._isDone || this._currentIndex >= this._end) {
      this._isDone = true;
      return this._returnDone();
    }

    const value = this._view.unsafeValueAt(this._currentIndex);
    this._currentIndex++;

    if (this._currentIndex >= this._end) {
      this._isDone = true;
    }

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<P>;
  }

  /** Returns this iterator for `for..of` and `Iterable<P>` compatibility. */
  [Symbol.iterator](): Iterator<P> {
    return this;
  }

  private _returnDone(): IteratorStep<P> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<P>;
  }
}

/**
 * Zero-allocation reusable forward iterator that destructively pops `[key, value]` entries
 * from an `IndexedPriorityQueue` in sorted priority order.
 *
 * @warning Reuses a shared mutable `[K, P]` tuple inside a shared `IteratorStep` object.
 * @template K Type of keys yielded by the iterator.
 * @template P Type of priority values yielded by the iterator.
 */
export class IndexedHeapDrainIterator<K, P> implements IForwardIterator<[K, P]> {
  readonly kind = IteratorKind.Forward;

  private readonly _queue: IIndexedPriorityQueue<K, P>;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _pair: [K, P];
  private readonly _stepResult: { value: [K, P] | undefined; done: boolean };

  /**
   * @param queue Target indexed priority queue to drain in priority order.
   */
  constructor(queue: IIndexedPriorityQueue<K, P>) {
    this._queue = queue;
    this._currentIndex = 0;
    this._isDone = queue.isEmpty;
    this._pair = [undefined as unknown as K, undefined as unknown as P];
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  /**
   * Number of entries popped since the start of the current pass.
   */
  get index(): number {
    return this._currentIndex;
  }

  /**
   * Resets the iterator state so it can drain entries currently in the queue.
   */
  reset(): void {
    this._currentIndex = 0;
    this._isDone = this._queue.isEmpty;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as P;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  /**
   * Pops and yields the next highest-priority `[key, value]` pair.
   * Reuses both the internal `[K, P]` tuple and `IteratorStep` object (`0 B/op`).
   */
  next(): IteratorStep<[K, P]> {
    const queue = this._queue;
    if (this._isDone || queue.isEmpty) {
      this._isDone = true;
      return this._returnDone();
    }

    this._pair[0] = queue.unsafePeekKey();
    this._pair[1] = queue.unsafePeekValue();
    queue.unsafePopKey();
    this._currentIndex++;

    if (queue.isEmpty) {
      this._isDone = true;
    }

    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, P]>;
  }

  /** Returns this iterator for `for..of` and `Iterable<[K, P]>` compatibility. */
  [Symbol.iterator](): Iterator<[K, P]> {
    return this;
  }

  private _returnDone(): IteratorStep<[K, P]> {
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as P;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<[K, P]>;
  }
}

/**
 * Zero-allocation reusable forward iterator that destructively pops keys (`K`)
 * from an `IndexedPriorityQueue` in sorted priority order.
 *
 * @template K Type of keys yielded by the iterator.
 * @template P Type of priority values stored in the queue.
 */
export class IndexedHeapDrainKeyIterator<K, P> implements IForwardIterator<K> {
  readonly kind = IteratorKind.Forward;

  private readonly _queue: IIndexedPriorityQueue<K, P>;
  private _currentIndex: number;
  private _isDone: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  /**
   * @param queue Target indexed priority queue to drain in priority order.
   */
  constructor(queue: IIndexedPriorityQueue<K, P>) {
    this._queue = queue;
    this._currentIndex = 0;
    this._isDone = queue.isEmpty;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  /**
   * Number of keys popped since the start of the current pass.
   */
  get index(): number {
    return this._currentIndex;
  }

  /**
   * Resets the iterator state so it can drain keys currently in the queue.
   */
  reset(): void {
    this._currentIndex = 0;
    this._isDone = this._queue.isEmpty;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  /**
   * Pops and yields the next highest-priority key (`K`).
   * Reuses the internal `IteratorStep` object (`0 B/op`).
   */
  next(): IteratorStep<K> {
    const queue = this._queue;
    if (this._isDone || queue.isEmpty) {
      this._isDone = true;
      return this._returnDone();
    }

    const key = queue.unsafePopKey();
    this._currentIndex++;

    if (queue.isEmpty) {
      this._isDone = true;
    }

    this._stepResult.value = key;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
  }

  /** Returns this iterator for `for..of` and `Iterable<K>` compatibility. */
  [Symbol.iterator](): Iterator<K> {
    return this;
  }

  private _returnDone(): IteratorStep<K> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<K>;
  }
}