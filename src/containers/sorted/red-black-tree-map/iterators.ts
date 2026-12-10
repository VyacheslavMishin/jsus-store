// src/containers/sorted/red-black-tree-map/iterators.ts

import { IteratorKind } from '../../../core';
import type { IBidirectionalIterator, IteratorStep } from '../../../core';
import type { ISortedRangeOptions } from '../interfaces';

const NIL = -1;

/**
 * Internal read-only view of `RedBlackTreeMap` shared with iterators.
 * Keeps all tree traversal, boundary resolution, and AoSoA indexing inside `RedBlackTreeMap`.
 *
 * @internal
 */
export interface IRedBlackTreeMapView<K, V> {
  readonly _keys: K[];
  readonly _values: V[];
  readonly _size: number;
  _successorNode(node: number): number;
  _predecessorNode(node: number): number;
  _findRangeStart(
    hasFrom: boolean,
    fromKey: K,
    fromInclusive: boolean,
    hasTo: boolean,
    toKey: K,
    toInclusive: boolean
  ): number;
  _findRangeEnd(
    lowNode: number,
    hasTo: boolean,
    toKey: K,
    toInclusive: boolean
  ): number;
}

/**
 * Zero-allocation bidirectional iterator over `RedBlackTreeMap` `[K, V]` entries
 * supporting full ascending/descending traversal and bounded key ranges.
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class RedBlackTreeMapEntryIterator<K, V>
  implements IBidirectionalIterator<[K, V]>
{
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IRedBlackTreeMapView<K, V>;
  private readonly _hasFrom: boolean;
  private readonly _fromKey: K;
  private readonly _fromInclusive: boolean;
  private readonly _hasTo: boolean;
  private readonly _toKey: K;
  private readonly _toInclusive: boolean;
  private readonly _reverse: boolean;
  private readonly _unboundedReverse: boolean;
  private readonly _indexStep: 1 | -1;
  private _firstNode: number;
  private _lastNode: number;
  private _prevNode: number;
  private _nextNode: number;
  private _currentIndex: number;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: IRedBlackTreeMapView<K, V>, options?: ISortedRangeOptions<K>) {
    const fromOpt = options !== undefined ? options.from : undefined;
    const toOpt = options !== undefined ? options.to : undefined;
    const hasFrom = fromOpt !== undefined;
    const hasTo = toOpt !== undefined;
    const reverse = options !== undefined && options.reverse === true;
    const unboundedReverse = reverse && !hasFrom && !hasTo;

    this._view = view;
    this._hasFrom = hasFrom;
    this._fromKey = hasFrom ? (fromOpt as K) : (undefined as unknown as K);
    this._fromInclusive =
      options === undefined || options.fromInclusive !== false;
    this._hasTo = hasTo;
    this._toKey = hasTo ? (toOpt as K) : (undefined as unknown as K);
    this._toInclusive =
      options === undefined || options.toInclusive !== false;
    this._reverse = reverse;
    this._unboundedReverse = unboundedReverse;
    this._indexStep = unboundedReverse ? -1 : 1;
    this._firstNode = NIL;
    this._lastNode = NIL;
    this._prevNode = NIL;
    this._nextNode = NIL;
    this._currentIndex = 0;
    this._pair = [undefined as unknown as K, undefined as unknown as V];
    this._stepResult = {
      value: undefined,
      done: false
    };

    this.reset();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    const low = view._findRangeStart(
      this._hasFrom,
      this._fromKey,
      this._fromInclusive,
      this._hasTo,
      this._toKey,
      this._toInclusive
    );
    const high =
      low === NIL
        ? NIL
        : view._findRangeEnd(low, this._hasTo, this._toKey, this._toInclusive);

    if (high === NIL) {
      this._firstNode = NIL;
      this._lastNode = NIL;
    } else if (this._reverse) {
      this._firstNode = high;
      this._lastNode = low;
    } else {
      this._firstNode = low;
      this._lastNode = high;
    }

    this._prevNode = NIL;
    this._nextNode = this._firstNode;
    this._currentIndex = this._unboundedReverse ? view._size - 1 : 0;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, V]> {
    const node = this._nextNode;
    if (node === NIL) {
      return this._returnDone();
    }

    const view = this._view;
    this._pair[0] = view._keys[node] as K;
    this._pair[1] = view._values[node] as V;

    this._prevNode = node;
    this._nextNode =
      node === this._lastNode
        ? NIL
        : this._reverse
          ? view._predecessorNode(node)
          : view._successorNode(node);
    this._currentIndex += this._indexStep;

    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, V]>;
  }

  prev(): IteratorStep<[K, V]> {
    const node = this._prevNode;
    if (node === NIL) {
      return this._returnDone();
    }

    const view = this._view;
    this._pair[0] = view._keys[node] as K;
    this._pair[1] = view._values[node] as V;

    this._nextNode = node;
    this._prevNode =
      node === this._firstNode
        ? NIL
        : this._reverse
          ? view._successorNode(node)
          : view._predecessorNode(node);
    this._currentIndex -= this._indexStep;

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
 * Zero-allocation bidirectional iterator over `RedBlackTreeMap` keys (`0 B/op`)
 * supporting full ascending/descending traversal and bounded key ranges.
 */
export class RedBlackTreeMapKeyIterator<K, V>
  implements IBidirectionalIterator<K>
{
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IRedBlackTreeMapView<K, V>;
  private readonly _hasFrom: boolean;
  private readonly _fromKey: K;
  private readonly _fromInclusive: boolean;
  private readonly _hasTo: boolean;
  private readonly _toKey: K;
  private readonly _toInclusive: boolean;
  private readonly _reverse: boolean;
  private readonly _unboundedReverse: boolean;
  private readonly _indexStep: 1 | -1;
  private _firstNode: number;
  private _lastNode: number;
  private _prevNode: number;
  private _nextNode: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IRedBlackTreeMapView<K, V>, options?: ISortedRangeOptions<K>) {
    const fromOpt = options !== undefined ? options.from : undefined;
    const toOpt = options !== undefined ? options.to : undefined;
    const hasFrom = fromOpt !== undefined;
    const hasTo = toOpt !== undefined;
    const reverse = options !== undefined && options.reverse === true;
    const unboundedReverse = reverse && !hasFrom && !hasTo;

    this._view = view;
    this._hasFrom = hasFrom;
    this._fromKey = hasFrom ? (fromOpt as K) : (undefined as unknown as K);
    this._fromInclusive =
      options === undefined || options.fromInclusive !== false;
    this._hasTo = hasTo;
    this._toKey = hasTo ? (toOpt as K) : (undefined as unknown as K);
    this._toInclusive =
      options === undefined || options.toInclusive !== false;
    this._reverse = reverse;
    this._unboundedReverse = unboundedReverse;
    this._indexStep = unboundedReverse ? -1 : 1;
    this._firstNode = NIL;
    this._lastNode = NIL;
    this._prevNode = NIL;
    this._nextNode = NIL;
    this._currentIndex = 0;
    this._stepResult = {
      value: undefined,
      done: false
    };

    this.reset();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    const low = view._findRangeStart(
      this._hasFrom,
      this._fromKey,
      this._fromInclusive,
      this._hasTo,
      this._toKey,
      this._toInclusive
    );
    const high =
      low === NIL
        ? NIL
        : view._findRangeEnd(low, this._hasTo, this._toKey, this._toInclusive);

    if (high === NIL) {
      this._firstNode = NIL;
      this._lastNode = NIL;
    } else if (this._reverse) {
      this._firstNode = high;
      this._lastNode = low;
    } else {
      this._firstNode = low;
      this._lastNode = high;
    }

    this._prevNode = NIL;
    this._nextNode = this._firstNode;
    this._currentIndex = this._unboundedReverse ? view._size - 1 : 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    const node = this._nextNode;
    if (node === NIL) {
      return this._returnDone();
    }

    const view = this._view;
    const key = view._keys[node] as K;

    this._prevNode = node;
    this._nextNode =
      node === this._lastNode
        ? NIL
        : this._reverse
          ? view._predecessorNode(node)
          : view._successorNode(node);
    this._currentIndex += this._indexStep;

    this._stepResult.value = key;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
  }

  prev(): IteratorStep<K> {
    const node = this._prevNode;
    if (node === NIL) {
      return this._returnDone();
    }

    const view = this._view;
    const key = view._keys[node] as K;

    this._nextNode = node;
    this._prevNode =
      node === this._firstNode
        ? NIL
        : this._reverse
          ? view._successorNode(node)
          : view._predecessorNode(node);
    this._currentIndex -= this._indexStep;

    this._stepResult.value = key;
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
 * Zero-allocation bidirectional iterator over `RedBlackTreeMap` values (`0 B/op`)
 * supporting full ascending/descending traversal and bounded key ranges.
 */
export class RedBlackTreeMapValueIterator<K, V>
  implements IBidirectionalIterator<V>
{
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IRedBlackTreeMapView<K, V>;
  private readonly _hasFrom: boolean;
  private readonly _fromKey: K;
  private readonly _fromInclusive: boolean;
  private readonly _hasTo: boolean;
  private readonly _toKey: K;
  private readonly _toInclusive: boolean;
  private readonly _reverse: boolean;
  private readonly _unboundedReverse: boolean;
  private readonly _indexStep: 1 | -1;
  private _firstNode: number;
  private _lastNode: number;
  private _prevNode: number;
  private _nextNode: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: IRedBlackTreeMapView<K, V>, options?: ISortedRangeOptions<K>) {
    const fromOpt = options !== undefined ? options.from : undefined;
    const toOpt = options !== undefined ? options.to : undefined;
    const hasFrom = fromOpt !== undefined;
    const hasTo = toOpt !== undefined;
    const reverse = options !== undefined && options.reverse === true;
    const unboundedReverse = reverse && !hasFrom && !hasTo;

    this._view = view;
    this._hasFrom = hasFrom;
    this._fromKey = hasFrom ? (fromOpt as K) : (undefined as unknown as K);
    this._fromInclusive =
      options === undefined || options.fromInclusive !== false;
    this._hasTo = hasTo;
    this._toKey = hasTo ? (toOpt as K) : (undefined as unknown as K);
    this._toInclusive =
      options === undefined || options.toInclusive !== false;
    this._reverse = reverse;
    this._unboundedReverse = unboundedReverse;
    this._indexStep = unboundedReverse ? -1 : 1;
    this._firstNode = NIL;
    this._lastNode = NIL;
    this._prevNode = NIL;
    this._nextNode = NIL;
    this._currentIndex = 0;
    this._stepResult = {
      value: undefined,
      done: false
    };

    this.reset();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    const view = this._view;
    const low = view._findRangeStart(
      this._hasFrom,
      this._fromKey,
      this._fromInclusive,
      this._hasTo,
      this._toKey,
      this._toInclusive
    );
    const high =
      low === NIL
        ? NIL
        : view._findRangeEnd(low, this._hasTo, this._toKey, this._toInclusive);

    if (high === NIL) {
      this._firstNode = NIL;
      this._lastNode = NIL;
    } else if (this._reverse) {
      this._firstNode = high;
      this._lastNode = low;
    } else {
      this._firstNode = low;
      this._lastNode = high;
    }

    this._prevNode = NIL;
    this._nextNode = this._firstNode;
    this._currentIndex = this._unboundedReverse ? view._size - 1 : 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    const node = this._nextNode;
    if (node === NIL) {
      return this._returnDone();
    }

    const view = this._view;
    const value = view._values[node] as V;

    this._prevNode = node;
    this._nextNode =
      node === this._lastNode
        ? NIL
        : this._reverse
          ? view._predecessorNode(node)
          : view._successorNode(node);
    this._currentIndex += this._indexStep;

    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<V>;
  }

  prev(): IteratorStep<V> {
    const node = this._prevNode;
    if (node === NIL) {
      return this._returnDone();
    }

    const view = this._view;
    const value = view._values[node] as V;

    this._nextNode = node;
    this._prevNode =
      node === this._firstNode
        ? NIL
        : this._reverse
          ? view._successorNode(node)
          : view._predecessorNode(node);
    this._currentIndex -= this._indexStep;

    this._stepResult.value = value;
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