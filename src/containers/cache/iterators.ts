import { IteratorKind } from '../../core';
import type { IBidirectionalIterator, IteratorStep } from '../../core';
import type { IMutableCacheNode } from './interfaces';

/**
 * Internal read-only view of the doubly-linked list state shared with cache iterators.
 * Prevents circular imports between concrete cache classes and `iterators.ts`.
 *
 * @internal
 */
export interface ICacheListView<K, V> {
  readonly _head: IMutableCacheNode<K, V> | null;
  readonly _tail: IMutableCacheNode<K, V> | null;
  readonly _size: number;
}

/**
 * Zero-allocation forward bidirectional iterator (`head` MRU -> `tail` LRU) yielding `[K, V]` entries.
 * Reuses a single mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class CacheEntryIterator<K, V> implements IBidirectionalIterator<[K, V]> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _list: ICacheListView<K, V>;
  private _cursor: IMutableCacheNode<K, V> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(list: ICacheListView<K, V>) {
    this._list = list;
    this._cursor = list._head;
    this._currentIndex = 0;
    this._atTailBoundary = list._size === 0;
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
    this._cursor = this._list._head;
    this._currentIndex = 0;
    this._atTailBoundary = this._list._size === 0;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, V]> {
    const node = this._cursor;
    if (node === null) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    this._pair[0] = node.key;
    this._pair[1] = node.value;
    this._cursor = node.next;
    this._currentIndex++;
    this._atTailBoundary = this._cursor === null;

    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, V]>;
  }

  prev(): IteratorStep<[K, V]> {
    const list = this._list;
    if (list._size === 0) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let target: IMutableCacheNode<K, V> | null;
    if (this._cursor === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      target = list._tail;
    } else {
      target = this._cursor.prev;
    }

    if (target === null) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex--;
    this._atTailBoundary = false;

    this._pair[0] = target.key;
    this._pair[1] = target.value;
    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, V]>;
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return this;
  }

  private _returnDone(): IteratorStep<[K, V]> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<[K, V]>;
  }
}

/**
 * Zero-allocation reverse bidirectional iterator (`tail` LRU -> `head` MRU) yielding `[K, V]` entries.
 * Reuses a single mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class CacheReverseEntryIterator<K, V> implements IBidirectionalIterator<[K, V]> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _list: ICacheListView<K, V>;
  private _cursor: IMutableCacheNode<K, V> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(list: ICacheListView<K, V>) {
    this._list = list;
    this._cursor = list._tail;
    this._currentIndex = list._size - 1;
    this._atHeadBoundary = list._size === 0;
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
    const list = this._list;
    this._cursor = list._tail;
    this._currentIndex = list._size - 1;
    this._atHeadBoundary = list._size === 0;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, V]> {
    const node = this._cursor;
    if (node === null) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    this._pair[0] = node.key;
    this._pair[1] = node.value;
    this._cursor = node.prev;
    this._currentIndex--;
    this._atHeadBoundary = this._cursor === null;

    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, V]>;
  }

  prev(): IteratorStep<[K, V]> {
    const list = this._list;
    if (list._size === 0) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let target: IMutableCacheNode<K, V> | null;
    if (this._cursor === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      target = list._head;
    } else {
      target = this._cursor.next;
    }

    if (target === null) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex++;
    this._atHeadBoundary = false;

    this._pair[0] = target.key;
    this._pair[1] = target.value;
    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, V]>;
  }

  [Symbol.iterator](): Iterator<[K, V]> {
    return this;
  }

  private _returnDone(): IteratorStep<[K, V]> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<[K, V]>;
  }
}


/**
 * Zero-allocation forward bidirectional iterator (`head` MRU -> `tail` LRU) over cache keys.
 */
export class CacheKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _list: ICacheListView<K, V>;
  private _cursor: IMutableCacheNode<K, V> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(list: ICacheListView<K, V>) {
    this._list = list;
    this._cursor = list._head;
    this._currentIndex = 0;
    this._atTailBoundary = list._size === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._cursor = this._list._head;
    this._currentIndex = 0;
    this._atTailBoundary = this._list._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    const node = this._cursor;
    if (node === null) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    const key = node.key;
    this._cursor = node.next;
    this._currentIndex++;
    this._atTailBoundary = this._cursor === null;

    this._stepResult.value = key;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
  }

  prev(): IteratorStep<K> {
    const list = this._list;
    if (list._size === 0) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let target: IMutableCacheNode<K, V> | null;
    if (this._cursor === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      target = list._tail;
    } else {
      target = this._cursor.prev;
    }

    if (target === null) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex--;
    this._atTailBoundary = false;

    this._stepResult.value = target.key;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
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
 * Zero-allocation reverse bidirectional iterator (`tail` LRU -> `head` MRU) over cache keys.
 */
export class CacheReverseKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _list: ICacheListView<K, V>;
  private _cursor: IMutableCacheNode<K, V> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(list: ICacheListView<K, V>) {
    this._list = list;
    this._cursor = list._tail;
    this._currentIndex = list._size - 1;
    this._atHeadBoundary = list._size === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const list = this._list;
    this._cursor = list._tail;
    this._currentIndex = list._size - 1;
    this._atHeadBoundary = list._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    const node = this._cursor;
    if (node === null) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    const key = node.key;
    this._cursor = node.prev;
    this._currentIndex--;
    this._atHeadBoundary = this._cursor === null;

    this._stepResult.value = key;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
  }

  prev(): IteratorStep<K> {
    const list = this._list;
    if (list._size === 0) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let target: IMutableCacheNode<K, V> | null;
    if (this._cursor === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      target = list._head;
    } else {
      target = this._cursor.next;
    }

    if (target === null) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex++;
    this._atHeadBoundary = false;

    this._stepResult.value = target.key;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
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
 * Zero-allocation forward bidirectional iterator (`head` MRU -> `tail` LRU) over cache values.
 */
export class CacheValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _list: ICacheListView<K, V>;
  private _cursor: IMutableCacheNode<K, V> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(list: ICacheListView<K, V>) {
    this._list = list;
    this._cursor = list._head;
    this._currentIndex = 0;
    this._atTailBoundary = list._size === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._cursor = this._list._head;
    this._currentIndex = 0;
    this._atTailBoundary = this._list._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const node = this._cursor;
    if (node === null) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    const value = node.value;
    this._cursor = node.next;
    this._currentIndex++;
    this._atTailBoundary = this._cursor === null;

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<V>;
  }

  prev(): IteratorStep<V> {
    const list = this._list;
    if (list._size === 0) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let target: IMutableCacheNode<K, V> | null;
    if (this._cursor === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      target = list._tail;
    } else {
      target = this._cursor.prev;
    }

    if (target === null) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex--;
    this._atTailBoundary = false;

    this._stepResult.value = target.value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<V>;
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

/**
 * Zero-allocation reverse bidirectional iterator (`tail` LRU -> `head` MRU) over cache values.
 */
export class CacheReverseValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _list: ICacheListView<K, V>;
  private _cursor: IMutableCacheNode<K, V> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(list: ICacheListView<K, V>) {
    this._list = list;
    this._cursor = list._tail;
    this._currentIndex = list._size - 1;
    this._atHeadBoundary = list._size === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const list = this._list;
    this._cursor = list._tail;
    this._currentIndex = list._size - 1;
    this._atHeadBoundary = list._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const node = this._cursor;
    if (node === null) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    const value = node.value;
    this._cursor = node.prev;
    this._currentIndex--;
    this._atHeadBoundary = this._cursor === null;

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<V>;
  }

  prev(): IteratorStep<V> {
    const list = this._list;
    if (list._size === 0) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let target: IMutableCacheNode<K, V> | null;
    if (this._cursor === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      target = list._head;
    } else {
      target = this._cursor.next;
    }

    if (target === null) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex++;
    this._atHeadBoundary = false;

    this._stepResult.value = target.value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<V>;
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
