// src/containers/cache/ttl-cache/iterators.ts

import { IteratorKind } from '../../../core';
import type { IForwardIterator, IteratorStep } from '../../../core';

/**
 * Internal read-only SoA view of a `TTLCache` shared with forward iterators.
 * Keeps `iterators.ts` decoupled from concrete `TTLCache` implementation details.
 *
 * @internal
 */
export interface ITTLCacheView<K, V> {
  readonly _keys: (K | undefined)[];
  readonly _values: (V | undefined)[];
  readonly _expiresAt: Float64Array;
  readonly _size: number;
  readonly _now: () => number;
}

/**
 * Zero-allocation forward iterator yielding live `[K, V]` pairs in internal 4-ary heap order.
 * Skips entries already expired relative to the clock snapshot captured on construction/`reset()`
 * without mutating the underlying cache.
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class TTLCacheEntryIterator<K, V> implements IForwardIterator<[K, V]> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: ITTLCacheView<K, V>;
  private _cursor: number;
  private _currentIndex: number;
  private _snapshotNow: number;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: ITTLCacheView<K, V>) {
    this._view = view;
    this._cursor = 0;
    this._currentIndex = 0;
    this._snapshotNow = view._now();
    this._pair = [undefined as unknown as K, undefined as unknown as V];
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._cursor = 0;
    this._currentIndex = 0;
    this._snapshotNow = this._view._now();
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, V]> {
    const view = this._view;
    const size = view._size;
    const expiresAt = view._expiresAt;
    const snapshotNow = this._snapshotNow;
    let cursor = this._cursor;

    while (cursor < size) {
      if (expiresAt[cursor] > snapshotNow) {
        this._pair[0] = view._keys[cursor] as K;
        this._pair[1] = view._values[cursor] as V;
        this._cursor = cursor + 1;
        this._currentIndex++;
        this._stepResult.value = this._pair;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<[K, V]>;
      }
      cursor++;
    }

    this._cursor = cursor;
    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return this;
  }

  private _returnDone(): IteratorStep<[K, V]> {
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<[K, V]>;
  }
}

/**
 * Zero-allocation forward iterator over live cache keys in internal 4-ary heap order (`0 B/op`).
 * Skips entries already expired relative to the clock snapshot captured on construction/`reset()`.
 */
export class TTLCacheKeyIterator<K, V> implements IForwardIterator<K> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: ITTLCacheView<K, V>;
  private _cursor: number;
  private _currentIndex: number;
  private _snapshotNow: number;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: ITTLCacheView<K, V>) {
    this._view = view;
    this._cursor = 0;
    this._currentIndex = 0;
    this._snapshotNow = view._now();
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._cursor = 0;
    this._currentIndex = 0;
    this._snapshotNow = this._view._now();
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    const view = this._view;
    const size = view._size;
    const expiresAt = view._expiresAt;
    const snapshotNow = this._snapshotNow;
    let cursor = this._cursor;

    while (cursor < size) {
      if (expiresAt[cursor] > snapshotNow) {
        this._cursor = cursor + 1;
        this._currentIndex++;
        this._stepResult.value = view._keys[cursor] as K;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<K>;
      }
      cursor++;
    }

    this._cursor = cursor;
    return this._returnDone();
  }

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
 * Zero-allocation forward iterator over live cache values in internal 4-ary heap order (`0 B/op`).
 * Skips entries already expired relative to the clock snapshot captured on construction/`reset()`.
 */
export class TTLCacheValueIterator<K, V> implements IForwardIterator<V> {
  readonly kind = IteratorKind.Forward;
  private readonly _view: ITTLCacheView<K, V>;
  private _cursor: number;
  private _currentIndex: number;
  private _snapshotNow: number;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: ITTLCacheView<K, V>) {
    this._view = view;
    this._cursor = 0;
    this._currentIndex = 0;
    this._snapshotNow = view._now();
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._cursor = 0;
    this._currentIndex = 0;
    this._snapshotNow = this._view._now();
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const view = this._view;
    const size = view._size;
    const expiresAt = view._expiresAt;
    const snapshotNow = this._snapshotNow;
    let cursor = this._cursor;

    while (cursor < size) {
      if (expiresAt[cursor] > snapshotNow) {
        this._cursor = cursor + 1;
        this._currentIndex++;
        this._stepResult.value = view._values[cursor] as V;
        this._stepResult.done = false;
        return this._stepResult as IteratorStep<V>;
      }
      cursor++;
    }

    this._cursor = cursor;
    return this._returnDone();
  }

  [Symbol.iterator](): Iterator<V> {
    return this;
  }

  private _returnDone(): IteratorStep<V> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<V>;
  }
}