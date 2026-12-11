// src/containers/sorted/btree-map/iterators.ts

import { IteratorKind } from '../../../core';
import type { IBidirectionalIterator, IteratorStep } from '../../../core';
import type { ISortedRangeOptions } from '../interfaces';

const STATE_EMPTY = 0;
const STATE_BEFORE = 1;
const STATE_AFTER_END = 2;

/**
 * Minimal read-only view of a `BTreeMap` node exposed to iterators.
 *
 * @internal
 */
export interface IBTreeNodeView<K, V> {
  readonly keys: readonly K[];
  readonly values: readonly V[];
  readonly children: readonly IBTreeNodeView<K, V>[] | undefined;
}

/**
 * Internal read-only view of `BTreeMap` shared with iterators.
 * Keeps all tree traversal, range resolution, and cursor stack stepping inside `BTreeMap`.
 *
 * @internal
 */
export interface IBTreeMapView<K, V> {
  readonly _size: number;
  _rangeFirstNode: IBTreeNodeView<K, V> | undefined;
  _rangeFirstIdx: number;
  _rangeLastNode: IBTreeNodeView<K, V> | undefined;
  _rangeLastIdx: number;
  _initRange(
    hasFrom: boolean,
    fromKey: K,
    fromInclusive: boolean,
    hasTo: boolean,
    toKey: K,
    toInclusive: boolean,
    reverse: boolean,
    stackNodes: (IBTreeNodeView<K, V> | undefined)[],
    stackIndices: number[]
  ): number;
  _stepForward(
    stackNodes: (IBTreeNodeView<K, V> | undefined)[],
    stackIndices: number[],
    depth: number
  ): number;
  _stepBackward(
    stackNodes: (IBTreeNodeView<K, V> | undefined)[],
    stackIndices: number[],
    depth: number
  ): number;
}

/**
 * Zero-allocation bidirectional iterator over `BTreeMap` `[K, V]` entries
 * supporting full ascending/descending traversal and bounded key ranges.
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class BTreeMapEntryIterator<K, V>
  implements IBidirectionalIterator<[K, V]>
{
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IBTreeMapView<K, V>;
  private readonly _hasFrom: boolean;
  private readonly _fromKey: K;
  private readonly _fromInclusive: boolean;
  private readonly _hasTo: boolean;
  private readonly _toKey: K;
  private readonly _toInclusive: boolean;
  private readonly _reverse: boolean;
  private readonly _unboundedReverse: boolean;
  private readonly _indexStep: 1 | -1;
  private readonly _stackNodes: (IBTreeNodeView<K, V> | undefined)[];
  private readonly _stackIndices: number[];
  private _depth: number;
  private _state: number;
  private _firstNode: IBTreeNodeView<K, V> | undefined;
  private _firstIdx: number;
  private _lastNode: IBTreeNodeView<K, V> | undefined;
  private _lastIdx: number;
  private _currentIndex: number;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: IBTreeMapView<K, V>, options?: ISortedRangeOptions<K>) {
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
    this._stackNodes = [undefined, undefined, undefined, undefined, undefined];
    this._stackIndices = [0, 0, 0, 0, 0];
    this._depth = -1;
    this._state = STATE_EMPTY;
    this._firstNode = undefined;
    this._firstIdx = 0;
    this._lastNode = undefined;
    this._lastIdx = 0;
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
    const stackNodes = this._stackNodes;
    const stackIndices = this._stackIndices;
    const depth = view._initRange(
      this._hasFrom,
      this._fromKey,
      this._fromInclusive,
      this._hasTo,
      this._toKey,
      this._toInclusive,
      this._reverse,
      stackNodes,
      stackIndices
    );

    if (depth < 0) {
      for (let i = 0; i <= this._depth; i++) {
        stackNodes[i] = undefined;
      }
      this._depth = -1;
      this._state = STATE_EMPTY;
      this._firstNode = undefined;
      this._firstIdx = 0;
      this._lastNode = undefined;
      this._lastIdx = 0;
    } else {
      for (let i = depth + 1; i < stackNodes.length; i++) {
        stackNodes[i] = undefined;
      }
      this._depth = depth;
      this._state = STATE_BEFORE;
      this._firstNode = view._rangeFirstNode;
      this._firstIdx = view._rangeFirstIdx;
      this._lastNode = view._rangeLastNode;
      this._lastIdx = view._rangeLastIdx;
      view._rangeFirstNode = undefined;
      view._rangeLastNode = undefined;
    }

    this._currentIndex = this._unboundedReverse ? view._size - 1 : 0;
    this._pair[0] = undefined as unknown as K;
    this._pair[1] = undefined as unknown as V;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<[K, V]> {
    if (this._state !== STATE_BEFORE) {
      return this._returnDone();
    }

    const stackNodes = this._stackNodes;
    const stackIndices = this._stackIndices;
    const depth = this._depth;
    const node = stackNodes[depth] as IBTreeNodeView<K, V>;
    const idx = stackIndices[depth] as number;

    this._pair[0] = node.keys[idx] as K;
    this._pair[1] = node.values[idx] as V;

    if (node === this._lastNode && idx === this._lastIdx) {
      this._state = STATE_AFTER_END;
    } else if (!this._reverse) {
      if (node.children === undefined && idx + 1 < node.keys.length) {
        stackIndices[depth] = idx + 1;
      } else {
        this._depth = this._view._stepForward(stackNodes, stackIndices, depth);
      }
    } else if (node.children === undefined && idx > 0) {
      stackIndices[depth] = idx - 1;
    } else {
      this._depth = this._view._stepBackward(stackNodes, stackIndices, depth);
    }

    this._currentIndex += this._indexStep;
    this._stepResult.value = this._pair;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<[K, V]>;
  }

  prev(): IteratorStep<[K, V]> {
    const state = this._state;
    if (state === STATE_EMPTY) {
      return this._returnDone();
    }

    const stackNodes = this._stackNodes;
    const stackIndices = this._stackIndices;

    if (state === STATE_AFTER_END) {
      const depth = this._depth;
      const node = stackNodes[depth] as IBTreeNodeView<K, V>;
      const idx = stackIndices[depth] as number;

      this._pair[0] = node.keys[idx] as K;
      this._pair[1] = node.values[idx] as V;
      this._state = STATE_BEFORE;
      this._currentIndex -= this._indexStep;
      this._stepResult.value = this._pair;
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<[K, V]>;
    }

    const depth = this._depth;
    const node = stackNodes[depth] as IBTreeNodeView<K, V>;
    const idx = stackIndices[depth] as number;
    if (node === this._firstNode && idx === this._firstIdx) {
      return this._returnDone();
    }

    let nextDepth = depth;
    if (!this._reverse) {
      if (node.children === undefined && idx > 0) {
        stackIndices[depth] = idx - 1;
      } else {
        nextDepth = this._view._stepBackward(stackNodes, stackIndices, depth);
        this._depth = nextDepth;
      }
    } else if (node.children === undefined && idx + 1 < node.keys.length) {
      stackIndices[depth] = idx + 1;
    } else {
      nextDepth = this._view._stepForward(stackNodes, stackIndices, depth);
      this._depth = nextDepth;
    }

    const prevNode = stackNodes[nextDepth] as IBTreeNodeView<K, V>;
    const prevIdx = stackIndices[nextDepth] as number;

    this._pair[0] = prevNode.keys[prevIdx] as K;
    this._pair[1] = prevNode.values[prevIdx] as V;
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
 * Zero-allocation bidirectional iterator over `BTreeMap` keys (`0 B/op`)
 * supporting full ascending/descending traversal and bounded key ranges.
 */
export class BTreeMapKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IBTreeMapView<K, V>;
  private readonly _hasFrom: boolean;
  private readonly _fromKey: K;
  private readonly _fromInclusive: boolean;
  private readonly _hasTo: boolean;
  private readonly _toKey: K;
  private readonly _toInclusive: boolean;
  private readonly _reverse: boolean;
  private readonly _unboundedReverse: boolean;
  private readonly _indexStep: 1 | -1;
  private readonly _stackNodes: (IBTreeNodeView<K, V> | undefined)[];
  private readonly _stackIndices: number[];
  private _depth: number;
  private _state: number;
  private _firstNode: IBTreeNodeView<K, V> | undefined;
  private _firstIdx: number;
  private _lastNode: IBTreeNodeView<K, V> | undefined;
  private _lastIdx: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: IBTreeMapView<K, V>, options?: ISortedRangeOptions<K>) {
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
    this._stackNodes = [undefined, undefined, undefined, undefined, undefined];
    this._stackIndices = [0, 0, 0, 0, 0];
    this._depth = -1;
    this._state = STATE_EMPTY;
    this._firstNode = undefined;
    this._firstIdx = 0;
    this._lastNode = undefined;
    this._lastIdx = 0;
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
    const stackNodes = this._stackNodes;
    const stackIndices = this._stackIndices;
    const depth = view._initRange(
      this._hasFrom,
      this._fromKey,
      this._fromInclusive,
      this._hasTo,
      this._toKey,
      this._toInclusive,
      this._reverse,
      stackNodes,
      stackIndices
    );

    if (depth < 0) {
      for (let i = 0; i <= this._depth; i++) {
        stackNodes[i] = undefined;
      }
      this._depth = -1;
      this._state = STATE_EMPTY;
      this._firstNode = undefined;
      this._firstIdx = 0;
      this._lastNode = undefined;
      this._lastIdx = 0;
    } else {
      for (let i = depth + 1; i < stackNodes.length; i++) {
        stackNodes[i] = undefined;
      }
      this._depth = depth;
      this._state = STATE_BEFORE;
      this._firstNode = view._rangeFirstNode;
      this._firstIdx = view._rangeFirstIdx;
      this._lastNode = view._rangeLastNode;
      this._lastIdx = view._rangeLastIdx;
      view._rangeFirstNode = undefined;
      view._rangeLastNode = undefined;
    }

    this._currentIndex = this._unboundedReverse ? view._size - 1 : 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<K> {
    if (this._state !== STATE_BEFORE) {
      return this._returnDone();
    }

    const stackNodes = this._stackNodes;
    const stackIndices = this._stackIndices;
    const depth = this._depth;
    const node = stackNodes[depth] as IBTreeNodeView<K, V>;
    const idx = stackIndices[depth] as number;
    const key = node.keys[idx] as K;

    if (node === this._lastNode && idx === this._lastIdx) {
      this._state = STATE_AFTER_END;
    } else if (!this._reverse) {
      if (node.children === undefined && idx + 1 < node.keys.length) {
        stackIndices[depth] = idx + 1;
      } else {
        this._depth = this._view._stepForward(stackNodes, stackIndices, depth);
      }
    } else if (node.children === undefined && idx > 0) {
      stackIndices[depth] = idx - 1;
    } else {
      this._depth = this._view._stepBackward(stackNodes, stackIndices, depth);
    }

    this._currentIndex += this._indexStep;
    this._stepResult.value = key;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<K>;
  }

  prev(): IteratorStep<K> {
    const state = this._state;
    if (state === STATE_EMPTY) {
      return this._returnDone();
    }

    const stackNodes = this._stackNodes;
    const stackIndices = this._stackIndices;

    if (state === STATE_AFTER_END) {
      const depth = this._depth;
      const node = stackNodes[depth] as IBTreeNodeView<K, V>;
      const idx = stackIndices[depth] as number;

      this._state = STATE_BEFORE;
      this._currentIndex -= this._indexStep;
      this._stepResult.value = node.keys[idx] as K;
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<K>;
    }

    const depth = this._depth;
    const node = stackNodes[depth] as IBTreeNodeView<K, V>;
    const idx = stackIndices[depth] as number;
    if (node === this._firstNode && idx === this._firstIdx) {
      return this._returnDone();
    }

    let nextDepth = depth;
    if (!this._reverse) {
      if (node.children === undefined && idx > 0) {
        stackIndices[depth] = idx - 1;
      } else {
        nextDepth = this._view._stepBackward(stackNodes, stackIndices, depth);
        this._depth = nextDepth;
      }
    } else if (node.children === undefined && idx + 1 < node.keys.length) {
      stackIndices[depth] = idx + 1;
    } else {
      nextDepth = this._view._stepForward(stackNodes, stackIndices, depth);
      this._depth = nextDepth;
    }

    const prevNode = stackNodes[nextDepth] as IBTreeNodeView<K, V>;
    const prevIdx = stackIndices[nextDepth] as number;

    this._currentIndex -= this._indexStep;
    this._stepResult.value = prevNode.keys[prevIdx] as K;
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
 * Zero-allocation bidirectional iterator over `BTreeMap` values (`0 B/op`)
 * supporting full ascending/descending traversal and bounded key ranges.
 */
export class BTreeMapValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: IBTreeMapView<K, V>;
  private readonly _hasFrom: boolean;
  private readonly _fromKey: K;
  private readonly _fromInclusive: boolean;
  private readonly _hasTo: boolean;
  private readonly _toKey: K;
  private readonly _toInclusive: boolean;
  private readonly _reverse: boolean;
  private readonly _unboundedReverse: boolean;
  private readonly _indexStep: 1 | -1;
  private readonly _stackNodes: (IBTreeNodeView<K, V> | undefined)[];
  private readonly _stackIndices: number[];
  private _depth: number;
  private _state: number;
  private _firstNode: IBTreeNodeView<K, V> | undefined;
  private _firstIdx: number;
  private _lastNode: IBTreeNodeView<K, V> | undefined;
  private _lastIdx: number;
  private _currentIndex: number;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: IBTreeMapView<K, V>, options?: ISortedRangeOptions<K>) {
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
    this._stackNodes = [undefined, undefined, undefined, undefined, undefined];
    this._stackIndices = [0, 0, 0, 0, 0];
    this._depth = -1;
    this._state = STATE_EMPTY;
    this._firstNode = undefined;
    this._firstIdx = 0;
    this._lastNode = undefined;
    this._lastIdx = 0;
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
    const stackNodes = this._stackNodes;
    const stackIndices = this._stackIndices;
    const depth = view._initRange(
      this._hasFrom,
      this._fromKey,
      this._fromInclusive,
      this._hasTo,
      this._toKey,
      this._toInclusive,
      this._reverse,
      stackNodes,
      stackIndices
    );

    if (depth < 0) {
      for (let i = 0; i <= this._depth; i++) {
        stackNodes[i] = undefined;
      }
      this._depth = -1;
      this._state = STATE_EMPTY;
      this._firstNode = undefined;
      this._firstIdx = 0;
      this._lastNode = undefined;
      this._lastIdx = 0;
    } else {
      for (let i = depth + 1; i < stackNodes.length; i++) {
        stackNodes[i] = undefined;
      }
      this._depth = depth;
      this._state = STATE_BEFORE;
      this._firstNode = view._rangeFirstNode;
      this._firstIdx = view._rangeFirstIdx;
      this._lastNode = view._rangeLastNode;
      this._lastIdx = view._rangeLastIdx;
      view._rangeFirstNode = undefined;
      view._rangeLastNode = undefined;
    }

    this._currentIndex = this._unboundedReverse ? view._size - 1 : 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<V> {
    if (this._state !== STATE_BEFORE) {
      return this._returnDone();
    }

    const stackNodes = this._stackNodes;
    const stackIndices = this._stackIndices;
    const depth = this._depth;
    const node = stackNodes[depth] as IBTreeNodeView<K, V>;
    const idx = stackIndices[depth] as number;
    const value = node.values[idx] as V;

    if (node === this._lastNode && idx === this._lastIdx) {
      this._state = STATE_AFTER_END;
    } else if (!this._reverse) {
      if (node.children === undefined && idx + 1 < node.keys.length) {
        stackIndices[depth] = idx + 1;
      } else {
        this._depth = this._view._stepForward(stackNodes, stackIndices, depth);
      }
    } else if (node.children === undefined && idx > 0) {
      stackIndices[depth] = idx - 1;
    } else {
      this._depth = this._view._stepBackward(stackNodes, stackIndices, depth);
    }

    this._currentIndex += this._indexStep;
    this._stepResult.value = value;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<V>;
  }

  prev(): IteratorStep<V> {
    const state = this._state;
    if (state === STATE_EMPTY) {
      return this._returnDone();
    }

    const stackNodes = this._stackNodes;
    const stackIndices = this._stackIndices;

    if (state === STATE_AFTER_END) {
      const depth = this._depth;
      const node = stackNodes[depth] as IBTreeNodeView<K, V>;
      const idx = stackIndices[depth] as number;

      this._state = STATE_BEFORE;
      this._currentIndex -= this._indexStep;
      this._stepResult.value = node.values[idx] as V;
      this._stepResult.done = false;
      return this._stepResult as IteratorStep<V>;
    }

    const depth = this._depth;
    const node = stackNodes[depth] as IBTreeNodeView<K, V>;
    const idx = stackIndices[depth] as number;
    if (node === this._firstNode && idx === this._firstIdx) {
      return this._returnDone();
    }

    let nextDepth = depth;
    if (!this._reverse) {
      if (node.children === undefined && idx > 0) {
        stackIndices[depth] = idx - 1;
      } else {
        nextDepth = this._view._stepBackward(stackNodes, stackIndices, depth);
        this._depth = nextDepth;
      }
    } else if (node.children === undefined && idx + 1 < node.keys.length) {
      stackIndices[depth] = idx + 1;
    } else {
      nextDepth = this._view._stepForward(stackNodes, stackIndices, depth);
      this._depth = nextDepth;
    }

    const prevNode = stackNodes[nextDepth] as IBTreeNodeView<K, V>;
    const prevIdx = stackIndices[nextDepth] as number;

    this._currentIndex -= this._indexStep;
    this._stepResult.value = prevNode.values[prevIdx] as V;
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