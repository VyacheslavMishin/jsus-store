import { IteratorKind } from '../../../core';
import type { IBidirectionalIterator, IteratorStep } from '../../../core';

/**
 * Internal read-only view of an LFU cache node shared with iterators.
 *
 * @internal
 */
export interface ILFUNodeView<K, V> {
  readonly key: K;
  readonly value: V;
  readonly next: ILFUNodeView<K, V> | null;
  readonly prev: ILFUNodeView<K, V> | null;
}

/**
 * Internal read-only view of an LFU frequency bucket shared with iterators.
 *
 * @internal
 */
export interface ILFUBucketView<K, V> {
  readonly head: ILFUNodeView<K, V> | null;
  readonly tail: ILFUNodeView<K, V> | null;
  readonly next: ILFUBucketView<K, V> | null;
  readonly prev: ILFUBucketView<K, V> | null;
}

/**
 * Internal read-only view of the two-level LFU bucket list shared with iterators.
 * Keeps `iterators.ts` decoupled from concrete `LFUCache` implementation details.
 *
 * @internal
 */
export interface ILFUCacheView<K, V> {
  readonly _frontBucket: ILFUBucketView<K, V> | null;
  readonly _backBucket: ILFUBucketView<K, V> | null;
  readonly _size: number;
}

/**
 * Zero-allocation forward bidirectional iterator (`front` maxFreq/MRU -> `back` minFreq/LRU)
 * yielding `[K, V]` entries.
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class LFUCacheEntryIterator<K, V> implements IBidirectionalIterator<[K, V]> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ILFUCacheView<K, V>;
  private _bucket: ILFUBucketView<K, V> | null;
  private _node: ILFUNodeView<K, V> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: ILFUCacheView<K, V>) {
    const bucket = view._frontBucket;
    this._view = view;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.head : null;
    this._currentIndex = 0;
    this._atTailBoundary = view._size === 0;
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
    const bucket = view._frontBucket;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.head : null;
    this._currentIndex = 0;
    this._atTailBoundary = view._size === 0;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, V]> {
    const node = this._node;
    if (node === null) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    this._pair[0] = node.key;
    this._pair[1] = node.value;

    const nextNode = node.next;
    if (nextNode !== null) {
      this._node = nextNode;
    } else {
      const nextBucket = this._bucket!.next;
      this._bucket = nextBucket;
      this._node = nextBucket !== null ? nextBucket.head : null;
    }

    this._currentIndex++;
    this._atTailBoundary = this._node === null;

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

    let targetBucket: ILFUBucketView<K, V> | null;
    let targetNode: ILFUNodeView<K, V> | null;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      targetBucket = view._backBucket;
      targetNode = targetBucket !== null ? targetBucket.tail : null;
    } else if (currNode.prev !== null) {
      targetBucket = this._bucket;
      targetNode = currNode.prev;
    } else {
      targetBucket = this._bucket!.prev;
      targetNode = targetBucket !== null ? targetBucket.tail : null;
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._bucket = targetBucket;
    this._node = targetNode;
    this._currentIndex--;
    this._atTailBoundary = false;

    this._pair[0] = targetNode.key;
    this._pair[1] = targetNode.value;
    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, V]>;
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
 * Zero-allocation reverse bidirectional iterator (`back` minFreq/LRU -> `front` maxFreq/MRU)
 * yielding `[K, V]` entries.
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class LFUCacheReverseEntryIterator<K, V> implements IBidirectionalIterator<[K, V]> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ILFUCacheView<K, V>;
  private _bucket: ILFUBucketView<K, V> | null;
  private _node: ILFUNodeView<K, V> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: ILFUCacheView<K, V>) {
    const bucket = view._backBucket;
    this._view = view;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.tail : null;
    this._currentIndex = view._size - 1;
    this._atHeadBoundary = view._size === 0;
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
    const bucket = view._backBucket;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.tail : null;
    this._currentIndex = view._size - 1;
    this._atHeadBoundary = view._size === 0;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, V]> {
    const node = this._node;
    if (node === null) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    this._pair[0] = node.key;
    this._pair[1] = node.value;

    const prevNode = node.prev;
    if (prevNode !== null) {
      this._node = prevNode;
    } else {
      const prevBucket = this._bucket!.prev;
      this._bucket = prevBucket;
      this._node = prevBucket !== null ? prevBucket.tail : null;
    }

    this._currentIndex--;
    this._atHeadBoundary = this._node === null;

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

    let targetBucket: ILFUBucketView<K, V> | null;
    let targetNode: ILFUNodeView<K, V> | null;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      targetBucket = view._frontBucket;
      targetNode = targetBucket !== null ? targetBucket.head : null;
    } else if (currNode.next !== null) {
      targetBucket = this._bucket;
      targetNode = currNode.next;
    } else {
      targetBucket = this._bucket!.next;
      targetNode = targetBucket !== null ? targetBucket.head : null;
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._bucket = targetBucket;
    this._node = targetNode;
    this._currentIndex++;
    this._atHeadBoundary = false;

    this._pair[0] = targetNode.key;
    this._pair[1] = targetNode.value;
    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, V]>;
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
 * Zero-allocation forward bidirectional iterator (`front` maxFreq/MRU -> `back` minFreq/LRU)
 * over cache keys (`0 B/op`).
 */
export class LFUCacheKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ILFUCacheView<K, V>;
  private _bucket: ILFUBucketView<K, V> | null;
  private _node: ILFUNodeView<K, V> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: ILFUCacheView<K, V>) {
    const bucket = view._frontBucket;
    this._view = view;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.head : null;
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
    const bucket = view._frontBucket;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.head : null;
    this._currentIndex = 0;
    this._atTailBoundary = view._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    const node = this._node;
    if (node === null) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    const key = node.key;

    const nextNode = node.next;
    if (nextNode !== null) {
      this._node = nextNode;
    } else {
      const nextBucket = this._bucket!.next;
      this._bucket = nextBucket;
      this._node = nextBucket !== null ? nextBucket.head : null;
    }

    this._currentIndex++;
    this._atTailBoundary = this._node === null;

    this._stepResult.value = key;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
  }

  prev(): IteratorStep<K> {
    const view = this._view;
    if (view._size === 0) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let targetBucket: ILFUBucketView<K, V> | null;
    let targetNode: ILFUNodeView<K, V> | null;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      targetBucket = view._backBucket;
      targetNode = targetBucket !== null ? targetBucket.tail : null;
    } else if (currNode.prev !== null) {
      targetBucket = this._bucket;
      targetNode = currNode.prev;
    } else {
      targetBucket = this._bucket!.prev;
      targetNode = targetBucket !== null ? targetBucket.tail : null;
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._bucket = targetBucket;
    this._node = targetNode;
    this._currentIndex--;
    this._atTailBoundary = false;

    this._stepResult.value = targetNode.key;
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
 * Zero-allocation reverse bidirectional iterator (`back` minFreq/LRU -> `front` maxFreq/MRU)
 * over cache keys (`0 B/op`).
 */
export class LFUCacheReverseKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ILFUCacheView<K, V>;
  private _bucket: ILFUBucketView<K, V> | null;
  private _node: ILFUNodeView<K, V> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: ILFUCacheView<K, V>) {
    const bucket = view._backBucket;
    this._view = view;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.tail : null;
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
    const bucket = view._backBucket;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.tail : null;
    this._currentIndex = view._size - 1;
    this._atHeadBoundary = view._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    const node = this._node;
    if (node === null) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    const key = node.key;

    const prevNode = node.prev;
    if (prevNode !== null) {
      this._node = prevNode;
    } else {
      const prevBucket = this._bucket!.prev;
      this._bucket = prevBucket;
      this._node = prevBucket !== null ? prevBucket.tail : null;
    }

    this._currentIndex--;
    this._atHeadBoundary = this._node === null;

    this._stepResult.value = key;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
  }

  prev(): IteratorStep<K> {
    const view = this._view;
    if (view._size === 0) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let targetBucket: ILFUBucketView<K, V> | null;
    let targetNode: ILFUNodeView<K, V> | null;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      targetBucket = view._frontBucket;
      targetNode = targetBucket !== null ? targetBucket.head : null;
    } else if (currNode.next !== null) {
      targetBucket = this._bucket;
      targetNode = currNode.next;
    } else {
      targetBucket = this._bucket!.next;
      targetNode = targetBucket !== null ? targetBucket.head : null;
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._bucket = targetBucket;
    this._node = targetNode;
    this._currentIndex++;
    this._atHeadBoundary = false;

    this._stepResult.value = targetNode.key;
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
 * Zero-allocation forward bidirectional iterator (`front` maxFreq/MRU -> `back` minFreq/LRU)
 * over cache values (`0 B/op`).
 */
export class LFUCacheValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ILFUCacheView<K, V>;
  private _bucket: ILFUBucketView<K, V> | null;
  private _node: ILFUNodeView<K, V> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: ILFUCacheView<K, V>) {
    const bucket = view._frontBucket;
    this._view = view;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.head : null;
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
    const bucket = view._frontBucket;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.head : null;
    this._currentIndex = 0;
    this._atTailBoundary = view._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const node = this._node;
    if (node === null) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    const value = node.value;

    const nextNode = node.next;
    if (nextNode !== null) {
      this._node = nextNode;
    } else {
      const nextBucket = this._bucket!.next;
      this._bucket = nextBucket;
      this._node = nextBucket !== null ? nextBucket.head : null;
    }

    this._currentIndex++;
    this._atTailBoundary = this._node === null;

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<V>;
  }

  prev(): IteratorStep<V> {
    const view = this._view;
    if (view._size === 0) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let targetBucket: ILFUBucketView<K, V> | null;
    let targetNode: ILFUNodeView<K, V> | null;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      targetBucket = view._backBucket;
      targetNode = targetBucket !== null ? targetBucket.tail : null;
    } else if (currNode.prev !== null) {
      targetBucket = this._bucket;
      targetNode = currNode.prev;
    } else {
      targetBucket = this._bucket!.prev;
      targetNode = targetBucket !== null ? targetBucket.tail : null;
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._bucket = targetBucket;
    this._node = targetNode;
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
 * Zero-allocation reverse bidirectional iterator (`back` minFreq/LRU -> `front` maxFreq/MRU)
 * over cache values (`0 B/op`).
 */
export class LFUCacheReverseValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ILFUCacheView<K, V>;
  private _bucket: ILFUBucketView<K, V> | null;
  private _node: ILFUNodeView<K, V> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: ILFUCacheView<K, V>) {
    const bucket = view._backBucket;
    this._view = view;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.tail : null;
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
    const bucket = view._backBucket;
    this._bucket = bucket;
    this._node = bucket !== null ? bucket.tail : null;
    this._currentIndex = view._size - 1;
    this._atHeadBoundary = view._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const node = this._node;
    if (node === null) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    const value = node.value;

    const prevNode = node.prev;
    if (prevNode !== null) {
      this._node = prevNode;
    } else {
      const prevBucket = this._bucket!.prev;
      this._bucket = prevBucket;
      this._node = prevBucket !== null ? prevBucket.tail : null;
    }

    this._currentIndex--;
    this._atHeadBoundary = this._node === null;

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<V>;
  }

  prev(): IteratorStep<V> {
    const view = this._view;
    if (view._size === 0) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let targetBucket: ILFUBucketView<K, V> | null;
    let targetNode: ILFUNodeView<K, V> | null;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      targetBucket = view._frontBucket;
      targetNode = targetBucket !== null ? targetBucket.head : null;
    } else if (currNode.next !== null) {
      targetBucket = this._bucket;
      targetNode = currNode.next;
    } else {
      targetBucket = this._bucket!.next;
      targetNode = targetBucket !== null ? targetBucket.head : null;
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._bucket = targetBucket;
    this._node = targetNode;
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