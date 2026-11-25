// src/containers/multi-map/iterators.ts
import { IteratorKind } from '../../core';
import type { IBidirectionalIterator, IteratorStep } from '../../core';

/**
 * Monomorphic doubly-linked node holding a single value inside a `MultiMap` key bucket.
 */
export interface IMultiMapValueNode<V> {
  value: V;
  next: IMultiMapValueNode<V> | null;
  prev: IMultiMapValueNode<V> | null;
}

/**
 * Monomorphic key bucket maintaining insertion-ordered values for a single key `K`.
 * Lazily allocates an internal `Map<V, IMultiMapValueNode<V>>` only when `size >= 2`.
 */
export interface IMultiMapBucket<K, V> {
  key: K;
  size: number;
  head: IMultiMapValueNode<V> | null;
  tail: IMultiMapValueNode<V> | null;
  map: Map<V, IMultiMapValueNode<V>> | null;
  nextBucket: IMultiMapBucket<K, V> | null;
  prevBucket: IMultiMapBucket<K, V> | null;
}

/**
 * Internal read-only view of `MultiMap` buckets shared with iterators.
 * Prevents circular imports between `multi-map.ts` and `iterators.ts`.
 */
export interface IMultiMapView<K, V> {
  readonly _buckets: Map<K, IMultiMapBucket<K, V>>;
  readonly _headBucket: IMultiMapBucket<K, V> | null;
  readonly _tailBucket: IMultiMapBucket<K, V> | null;
  readonly _size: number;
}

/**
 * Zero-allocation forward bidirectional iterator yielding `[K, V]` entries
 * grouped by key insertion order, with values within each key in insertion order.
 * Reuses a single mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class MultiMapEntryIterator<K, V> implements IBidirectionalIterator<[K, V]> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IMultiMapView<K, V>;
  private _bucketCursor: IMultiMapBucket<K, V> | null;
  private _nodeCursor: IMultiMapValueNode<V> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private _bucketChanged: boolean;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: IMultiMapView<K, V>) {
    this._view = view;
    const headBucket = view._headBucket;
    this._bucketCursor = headBucket;
    this._nodeCursor = headBucket !== null ? headBucket.head : null;
    this._currentIndex = 0;
    this._atTailBoundary = view._size === 0;
    this._bucketChanged = true;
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
    const view = this._view;
    const headBucket = view._headBucket;
    this._bucketCursor = headBucket;
    this._nodeCursor = headBucket !== null ? headBucket.head : null;
    this._currentIndex = 0;
    this._atTailBoundary = view._size === 0;
    this._bucketChanged = true;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, V]> {
    const node = this._nodeCursor;
    if (node === null) {
      this._atTailBoundary = true;
      this._bucketChanged = true;
      this._pair[0] = undefined as unknown as K;
      this._pair[1] = undefined as unknown as V;
      return this._returnDone();
    }

    const bucket = this._bucketCursor as IMultiMapBucket<K, V>;
    if (this._bucketChanged) {
      this._pair[0] = bucket.key;
      this._bucketChanged = false;
    }
    this._pair[1] = node.value;

    const nextNode = node.next;
    if (nextNode !== null) {
      this._nodeCursor = nextNode;
    } else {
      const nextBucket = bucket.nextBucket;
      this._bucketCursor = nextBucket;
      this._nodeCursor = nextBucket !== null ? nextBucket.head : null;
      this._bucketChanged = true;
    }

    this._currentIndex++;
    this._atTailBoundary = this._nodeCursor === null;

    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, V]>;
  }

  prev(): IteratorStep<[K, V]> {
    const view = this._view;
    if (view._size === 0) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let targetBucket: IMultiMapBucket<K, V> | null;
    let targetNode: IMultiMapValueNode<V> | null;

    if (this._nodeCursor === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      targetBucket = view._tailBucket;
      targetNode = targetBucket !== null ? targetBucket.tail : null;
    } else {
      const bucket = this._bucketCursor as IMultiMapBucket<K, V>;
      const prevNode = this._nodeCursor.prev;
      if (prevNode !== null) {
        targetBucket = bucket;
        targetNode = prevNode;
      } else {
        targetBucket = bucket.prevBucket;
        targetNode = targetBucket !== null ? targetBucket.tail : null;
      }
    }

    if (targetNode === null || targetBucket === null) {
      return this._returnDone();
    }

    if (this._bucketChanged || targetBucket !== this._bucketCursor) {
      this._pair[0] = targetBucket.key;
      this._bucketChanged = false;
    }
    this._pair[1] = targetNode.value;

    this._bucketCursor = targetBucket;
    this._nodeCursor = targetNode;
    this._currentIndex--;
    this._atTailBoundary = false;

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
 * Zero-allocation reverse bidirectional iterator yielding `[K, V]` entries
 * in reverse grouped insertion order.
 * Reuses a single mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class MultiMapReverseEntryIterator<K, V> implements IBidirectionalIterator<[K, V]> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IMultiMapView<K, V>;
  private _bucketCursor: IMultiMapBucket<K, V> | null;
  private _nodeCursor: IMultiMapValueNode<V> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private _bucketChanged: boolean;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: IMultiMapView<K, V>) {
    this._view = view;
    const tailBucket = view._tailBucket;
    this._bucketCursor = tailBucket;
    this._nodeCursor = tailBucket !== null ? tailBucket.tail : null;
    this._currentIndex = view._size - 1;
    this._atHeadBoundary = view._size === 0;
    this._bucketChanged = true;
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
    const view = this._view;
    const tailBucket = view._tailBucket;
    this._bucketCursor = tailBucket;
    this._nodeCursor = tailBucket !== null ? tailBucket.tail : null;
    this._currentIndex = view._size - 1;
    this._atHeadBoundary = view._size === 0;
    this._bucketChanged = true;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, V]> {
    const node = this._nodeCursor;
    if (node === null) {
      this._atHeadBoundary = true;
      this._bucketChanged = true;
      this._pair[0] = undefined as unknown as K;
      this._pair[1] = undefined as unknown as V;
      return this._returnDone();
    }

    const bucket = this._bucketCursor as IMultiMapBucket<K, V>;
    if (this._bucketChanged) {
      this._pair[0] = bucket.key;
      this._bucketChanged = false;
    }
    this._pair[1] = node.value;

    const prevNode = node.prev;
    if (prevNode !== null) {
      this._nodeCursor = prevNode;
    } else {
      const prevBucket = bucket.prevBucket;
      this._bucketCursor = prevBucket;
      this._nodeCursor = prevBucket !== null ? prevBucket.tail : null;
      this._bucketChanged = true;
    }

    this._currentIndex--;
    this._atHeadBoundary = this._nodeCursor === null;

    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, V]>;
  }

  prev(): IteratorStep<[K, V]> {
    const view = this._view;
    if (view._size === 0) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let targetBucket: IMultiMapBucket<K, V> | null;
    let targetNode: IMultiMapValueNode<V> | null;

    if (this._nodeCursor === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      targetBucket = view._headBucket;
      targetNode = targetBucket !== null ? targetBucket.head : null;
    } else {
      const bucket = this._bucketCursor as IMultiMapBucket<K, V>;
      const nextNode = this._nodeCursor.next;
      if (nextNode !== null) {
        targetBucket = bucket;
        targetNode = nextNode;
      } else {
        targetBucket = bucket.nextBucket;
        targetNode = targetBucket !== null ? targetBucket.head : null;
      }
    }

    if (targetNode === null || targetBucket === null) {
      return this._returnDone();
    }

    if (this._bucketChanged || targetBucket !== this._bucketCursor) {
      this._pair[0] = targetBucket.key;
      this._bucketChanged = false;
    }
    this._pair[1] = targetNode.value;

    this._bucketCursor = targetBucket;
    this._nodeCursor = targetNode;
    this._currentIndex++;
    this._atHeadBoundary = false;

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
 * Zero-allocation forward bidirectional iterator yielding distinct keys (`K`) in insertion order.
 */
export class MultiMapKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IMultiMapView<K, V>;
  private _cursor: IMultiMapBucket<K, V> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IMultiMapView<K, V>) {
    this._view = view;
    this._cursor = view._headBucket;
    this._currentIndex = 0;
    this._atTailBoundary = view._buckets.size === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    this._cursor = view._headBucket;
    this._currentIndex = 0;
    this._atTailBoundary = view._buckets.size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    const bucket = this._cursor;
    if (bucket === null) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    this._stepResult.value = bucket.key;
    this._stepResult.done = false;
    this._cursor = bucket.nextBucket;
    this._currentIndex++;
    this._atTailBoundary = this._cursor === null;

    return this._stepResult as IteratorStep<K>;
  }

  prev(): IteratorStep<K> {
    const view = this._view;
    if (view._buckets.size === 0) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let target: IMultiMapBucket<K, V> | null;
    if (this._cursor === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      target = view._tailBucket;
    } else {
      target = this._cursor.prevBucket;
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
 * Zero-allocation reverse bidirectional iterator yielding distinct keys (`K`) in reverse insertion order.
 */
export class MultiMapReverseKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IMultiMapView<K, V>;
  private _cursor: IMultiMapBucket<K, V> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IMultiMapView<K, V>) {
    this._view = view;
    const keyCount = view._buckets.size;
    this._cursor = view._tailBucket;
    this._currentIndex = keyCount - 1;
    this._atHeadBoundary = keyCount === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    const keyCount = view._buckets.size;
    this._cursor = view._tailBucket;
    this._currentIndex = keyCount - 1;
    this._atHeadBoundary = keyCount === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    const bucket = this._cursor;
    if (bucket === null) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    this._stepResult.value = bucket.key;
    this._stepResult.done = false;
    this._cursor = bucket.prevBucket;
    this._currentIndex--;
    this._atHeadBoundary = this._cursor === null;

    return this._stepResult as IteratorStep<K>;
  }

  prev(): IteratorStep<K> {
    const view = this._view;
    if (view._buckets.size === 0) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let target: IMultiMapBucket<K, V> | null;
    if (this._cursor === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      target = view._headBucket;
    } else {
      target = this._cursor.nextBucket;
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
 * Zero-allocation forward bidirectional iterator yielding values (`V`) associated with a single key `K`.
 * Re-binds to the live bucket on `reset()` for safe pooling interoperability.
 */
export class MultiMapValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IMultiMapView<K, V>;
  private readonly _key: K;
  private _bucket: IMultiMapBucket<K, V> | null;
  private _cursor: IMultiMapValueNode<V> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: IMultiMapView<K, V>, key: K) {
    this._view = view;
    this._key = key;
    const bucket = view._buckets.get(key);
    this._bucket = bucket !== undefined ? bucket : null;
    this._cursor = this._bucket !== null ? this._bucket.head : null;
    this._currentIndex = 0;
    this._atTailBoundary = this._bucket === null || this._bucket.size === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const bucket = this._view._buckets.get(this._key);
    this._bucket = bucket !== undefined ? bucket : null;
    this._cursor = this._bucket !== null ? this._bucket.head : null;
    this._currentIndex = 0;
    this._atTailBoundary = this._bucket === null || this._bucket.size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const node = this._cursor;
    if (node === null) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    this._stepResult.value = node.value;
    this._stepResult.done = false;
    this._cursor = node.next;
    this._currentIndex++;
    this._atTailBoundary = this._cursor === null;

    return this._stepResult as IteratorStep<V>;
  }

  prev(): IteratorStep<V> {
    const bucket = this._bucket;
    if (bucket === null || bucket.size === 0) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let target: IMultiMapValueNode<V> | null;
    if (this._cursor === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      target = bucket.tail;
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
 * Zero-allocation reverse bidirectional iterator yielding values (`V`) associated with a single key `K`.
 * Re-binds to the live bucket on `reset()` for safe pooling interoperability.
 */
export class MultiMapReverseValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IMultiMapView<K, V>;
  private readonly _key: K;
  private _bucket: IMultiMapBucket<K, V> | null;
  private _cursor: IMultiMapValueNode<V> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: IMultiMapView<K, V>, key: K) {
    this._view = view;
    this._key = key;
    const bucket = view._buckets.get(key);
    this._bucket = bucket !== undefined ? bucket : null;
    this._cursor = this._bucket !== null ? this._bucket.tail : null;
    this._currentIndex = this._bucket !== null ? this._bucket.size - 1 : -1;
    this._atHeadBoundary = this._bucket === null || this._bucket.size === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const bucket = this._view._buckets.get(this._key);
    this._bucket = bucket !== undefined ? bucket : null;
    this._cursor = this._bucket !== null ? this._bucket.tail : null;
    this._currentIndex = this._bucket !== null ? this._bucket.size - 1 : -1;
    this._atHeadBoundary = this._bucket === null || this._bucket.size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const node = this._cursor;
    if (node === null) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    this._stepResult.value = node.value;
    this._stepResult.done = false;
    this._cursor = node.prev;
    this._currentIndex--;
    this._atHeadBoundary = this._cursor === null;

    return this._stepResult as IteratorStep<V>;
  }

  prev(): IteratorStep<V> {
    const bucket = this._bucket;
    if (bucket === null || bucket.size === 0) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let target: IMultiMapValueNode<V> | null;
    if (this._cursor === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      target = bucket.head;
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

/**
 * Zero-allocation flat forward bidirectional iterator yielding all values (`V`) across all keys
 * in grouped insertion order without allocating `[K, V]` entry tuples.
 */
export class MultiMapAllValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IMultiMapView<K, V>;
  private _bucketCursor: IMultiMapBucket<K, V> | null;
  private _nodeCursor: IMultiMapValueNode<V> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: IMultiMapView<K, V>) {
    this._view = view;
    const headBucket = view._headBucket;
    this._bucketCursor = headBucket;
    this._nodeCursor = headBucket !== null ? headBucket.head : null;
    this._currentIndex = 0;
    this._atTailBoundary = view._size === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    const headBucket = view._headBucket;
    this._bucketCursor = headBucket;
    this._nodeCursor = headBucket !== null ? headBucket.head : null;
    this._currentIndex = 0;
    this._atTailBoundary = view._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const node = this._nodeCursor;
    if (node === null) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    this._stepResult.value = node.value;
    this._stepResult.done = false;

    const nextNode = node.next;
    if (nextNode !== null) {
      this._nodeCursor = nextNode;
    } else {
      const nextBucket = (this._bucketCursor as IMultiMapBucket<K, V>).nextBucket;
      this._bucketCursor = nextBucket;
      this._nodeCursor = nextBucket !== null ? nextBucket.head : null;
    }

    this._currentIndex++;
    this._atTailBoundary = this._nodeCursor === null;

    return this._stepResult as IteratorStep<V>;
  }

  prev(): IteratorStep<V> {
    const view = this._view;
    if (view._size === 0) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let targetBucket: IMultiMapBucket<K, V> | null;
    let targetNode: IMultiMapValueNode<V> | null;

    if (this._nodeCursor === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      targetBucket = view._tailBucket;
      targetNode = targetBucket !== null ? targetBucket.tail : null;
    } else {
      const bucket = this._bucketCursor as IMultiMapBucket<K, V>;
      const prevNode = this._nodeCursor.prev;
      if (prevNode !== null) {
        targetBucket = bucket;
        targetNode = prevNode;
      } else {
        targetBucket = bucket.prevBucket;
        targetNode = targetBucket !== null ? targetBucket.tail : null;
      }
    }

    if (targetNode === null || targetBucket === null) {
      return this._returnDone();
    }

    this._bucketCursor = targetBucket;
    this._nodeCursor = targetNode;
    this._currentIndex--;
    this._atTailBoundary = false;

    this._stepResult.value = targetNode.value;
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
 * Zero-allocation flat reverse bidirectional iterator yielding all values (`V`) across all keys
 * in reverse grouped insertion order without allocating `[K, V]` entry tuples.
 */
export class MultiMapReverseAllValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IMultiMapView<K, V>;
  private _bucketCursor: IMultiMapBucket<K, V> | null;
  private _nodeCursor: IMultiMapValueNode<V> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: IMultiMapView<K, V>) {
    this._view = view;
    const tailBucket = view._tailBucket;
    this._bucketCursor = tailBucket;
    this._nodeCursor = tailBucket !== null ? tailBucket.tail : null;
    this._currentIndex = view._size - 1;
    this._atHeadBoundary = view._size === 0;
    this._stepResult = {
      value: undefined,
      done: false
    };
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    const tailBucket = view._tailBucket;
    this._bucketCursor = tailBucket;
    this._nodeCursor = tailBucket !== null ? tailBucket.tail : null;
    this._currentIndex = view._size - 1;
    this._atHeadBoundary = view._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const node = this._nodeCursor;
    if (node === null) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    this._stepResult.value = node.value;
    this._stepResult.done = false;

    const prevNode = node.prev;
    if (prevNode !== null) {
      this._nodeCursor = prevNode;
    } else {
      const prevBucket = (this._bucketCursor as IMultiMapBucket<K, V>).prevBucket;
      this._bucketCursor = prevBucket;
      this._nodeCursor = prevBucket !== null ? prevBucket.tail : null;
    }

    this._currentIndex--;
    this._atHeadBoundary = this._nodeCursor === null;

    return this._stepResult as IteratorStep<V>;
  }

  prev(): IteratorStep<V> {
    const view = this._view;
    if (view._size === 0) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let targetBucket: IMultiMapBucket<K, V> | null;
    let targetNode: IMultiMapValueNode<V> | null;

    if (this._nodeCursor === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      targetBucket = view._headBucket;
      targetNode = targetBucket !== null ? targetBucket.head : null;
    } else {
      const bucket = this._bucketCursor as IMultiMapBucket<K, V>;
      const nextNode = this._nodeCursor.next;
      if (nextNode !== null) {
        targetBucket = bucket;
        targetNode = nextNode;
      } else {
        targetBucket = bucket.nextBucket;
        targetNode = targetBucket !== null ? targetBucket.head : null;
      }
    }

    if (targetNode === null || targetBucket === null) {
      return this._returnDone();
    }

    this._bucketCursor = targetBucket;
    this._nodeCursor = targetNode;
    this._currentIndex++;
    this._atHeadBoundary = false;

    this._stepResult.value = targetNode.value;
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