// src/containers/cache/two-q-cache/iterators.ts

import { IteratorKind } from '../../../core';
import type { IBidirectionalIterator, IteratorStep } from '../../../core';

/**
 * Internal read-only view of a 2Q cache node shared with iterators.
 *
 * @internal
 */
export interface ITwoQNodeView<K, V> {
  readonly key: K;
  readonly value: V;
  readonly next: ITwoQNodeView<K, V> | null;
  readonly prev: ITwoQNodeView<K, V> | null;
}

/**
 * Internal read-only view of the two resident queues (`Am` and `A1in`) shared with iterators.
 * Excludes non-resident ghost entries in `A1out` and keeps `iterators.ts` decoupled
 * from concrete `TwoQCache` implementation details.
 *
 * @internal
 */
export interface ITwoQCacheView<K, V> {
  readonly _mainHead: ITwoQNodeView<K, V> | null;
  readonly _mainTail: ITwoQNodeView<K, V> | null;
  readonly _inHead: ITwoQNodeView<K, V> | null;
  readonly _inTail: ITwoQNodeView<K, V> | null;
  readonly _size: number;
}

/**
 * Zero-allocation forward bidirectional iterator (`front` `Am` MRU -> `back` `A1in` oldest)
 * yielding `[K, V]` entries.
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class TwoQCacheEntryIterator<K, V> implements IBidirectionalIterator<[K, V]> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ITwoQCacheView<K, V>;
  private _node: ITwoQNodeView<K, V> | null;
  private _inMain: boolean;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: ITwoQCacheView<K, V>) {
    const mainHead = view._mainHead;
    this._view = view;
    if (mainHead !== null) {
      this._node = mainHead;
      this._inMain = true;
    } else {
      this._node = view._inHead;
      this._inMain = false;
    }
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
    const mainHead = view._mainHead;
    if (mainHead !== null) {
      this._node = mainHead;
      this._inMain = true;
    } else {
      this._node = view._inHead;
      this._inMain = false;
    }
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
    } else if (this._inMain) {
      this._inMain = false;
      this._node = this._view._inHead;
    } else {
      this._node = null;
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

    let targetNode: ITwoQNodeView<K, V> | null;
    let targetInMain: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      const inTail = view._inTail;
      if (inTail !== null) {
        targetNode = inTail;
        targetInMain = false;
      } else {
        targetNode = view._mainTail;
        targetInMain = true;
      }
    } else if (currNode.prev !== null) {
      targetNode = currNode.prev;
      targetInMain = this._inMain;
    } else if (!this._inMain) {
      targetNode = view._mainTail;
      targetInMain = true;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inMain = targetInMain;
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
 * Zero-allocation reverse bidirectional iterator (`back` `A1in` oldest -> `front` `Am` MRU)
 * yielding `[K, V]` entries.
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class TwoQCacheReverseEntryIterator<K, V> implements IBidirectionalIterator<[K, V]> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ITwoQCacheView<K, V>;
  private _node: ITwoQNodeView<K, V> | null;
  private _inMain: boolean;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: ITwoQCacheView<K, V>) {
    const inTail = view._inTail;
    this._view = view;
    if (inTail !== null) {
      this._node = inTail;
      this._inMain = false;
    } else {
      this._node = view._mainTail;
      this._inMain = true;
    }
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
    const inTail = view._inTail;
    if (inTail !== null) {
      this._node = inTail;
      this._inMain = false;
    } else {
      this._node = view._mainTail;
      this._inMain = true;
    }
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
    } else if (!this._inMain) {
      this._inMain = true;
      this._node = this._view._mainTail;
    } else {
      this._node = null;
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

    let targetNode: ITwoQNodeView<K, V> | null;
    let targetInMain: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      const mainHead = view._mainHead;
      if (mainHead !== null) {
        targetNode = mainHead;
        targetInMain = true;
      } else {
        targetNode = view._inHead;
        targetInMain = false;
      }
    } else if (currNode.next !== null) {
      targetNode = currNode.next;
      targetInMain = this._inMain;
    } else if (this._inMain) {
      targetNode = view._inHead;
      targetInMain = false;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inMain = targetInMain;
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
 * Zero-allocation forward bidirectional iterator (`front` `Am` MRU -> `back` `A1in` oldest)
 * over resident cache keys (`0 B/op`).
 */
export class TwoQCacheKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ITwoQCacheView<K, V>;
  private _node: ITwoQNodeView<K, V> | null;
  private _inMain: boolean;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: ITwoQCacheView<K, V>) {
    const mainHead = view._mainHead;
    this._view = view;
    if (mainHead !== null) {
      this._node = mainHead;
      this._inMain = true;
    } else {
      this._node = view._inHead;
      this._inMain = false;
    }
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
    const mainHead = view._mainHead;
    if (mainHead !== null) {
      this._node = mainHead;
      this._inMain = true;
    } else {
      this._node = view._inHead;
      this._inMain = false;
    }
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
    } else if (this._inMain) {
      this._inMain = false;
      this._node = this._view._inHead;
    } else {
      this._node = null;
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

    let targetNode: ITwoQNodeView<K, V> | null;
    let targetInMain: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      const inTail = view._inTail;
      if (inTail !== null) {
        targetNode = inTail;
        targetInMain = false;
      } else {
        targetNode = view._mainTail;
        targetInMain = true;
      }
    } else if (currNode.prev !== null) {
      targetNode = currNode.prev;
      targetInMain = this._inMain;
    } else if (!this._inMain) {
      targetNode = view._mainTail;
      targetInMain = true;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inMain = targetInMain;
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
 * Zero-allocation reverse bidirectional iterator (`back` `A1in` oldest -> `front` `Am` MRU)
 * over resident cache keys (`0 B/op`).
 */
export class TwoQCacheReverseKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ITwoQCacheView<K, V>;
  private _node: ITwoQNodeView<K, V> | null;
  private _inMain: boolean;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: ITwoQCacheView<K, V>) {
    const inTail = view._inTail;
    this._view = view;
    if (inTail !== null) {
      this._node = inTail;
      this._inMain = false;
    } else {
      this._node = view._mainTail;
      this._inMain = true;
    }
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
    const inTail = view._inTail;
    if (inTail !== null) {
      this._node = inTail;
      this._inMain = false;
    } else {
      this._node = view._mainTail;
      this._inMain = true;
    }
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
    } else if (!this._inMain) {
      this._inMain = true;
      this._node = this._view._mainTail;
    } else {
      this._node = null;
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

    let targetNode: ITwoQNodeView<K, V> | null;
    let targetInMain: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      const mainHead = view._mainHead;
      if (mainHead !== null) {
        targetNode = mainHead;
        targetInMain = true;
      } else {
        targetNode = view._inHead;
        targetInMain = false;
      }
    } else if (currNode.next !== null) {
      targetNode = currNode.next;
      targetInMain = this._inMain;
    } else if (this._inMain) {
      targetNode = view._inHead;
      targetInMain = false;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inMain = targetInMain;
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
 * Zero-allocation forward bidirectional iterator (`front` `Am` MRU -> `back` `A1in` oldest)
 * over resident cache values (`0 B/op`).
 */
export class TwoQCacheValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ITwoQCacheView<K, V>;
  private _node: ITwoQNodeView<K, V> | null;
  private _inMain: boolean;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: ITwoQCacheView<K, V>) {
    const mainHead = view._mainHead;
    this._view = view;
    if (mainHead !== null) {
      this._node = mainHead;
      this._inMain = true;
    } else {
      this._node = view._inHead;
      this._inMain = false;
    }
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
    const mainHead = view._mainHead;
    if (mainHead !== null) {
      this._node = mainHead;
      this._inMain = true;
    } else {
      this._node = view._inHead;
      this._inMain = false;
    }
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
    } else if (this._inMain) {
      this._inMain = false;
      this._node = this._view._inHead;
    } else {
      this._node = null;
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

    let targetNode: ITwoQNodeView<K, V> | null;
    let targetInMain: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      const inTail = view._inTail;
      if (inTail !== null) {
        targetNode = inTail;
        targetInMain = false;
      } else {
        targetNode = view._mainTail;
        targetInMain = true;
      }
    } else if (currNode.prev !== null) {
      targetNode = currNode.prev;
      targetInMain = this._inMain;
    } else if (!this._inMain) {
      targetNode = view._mainTail;
      targetInMain = true;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inMain = targetInMain;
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
 * Zero-allocation reverse bidirectional iterator (`back` `A1in` oldest -> `front` `Am` MRU)
 * over resident cache values (`0 B/op`).
 */
export class TwoQCacheReverseValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ITwoQCacheView<K, V>;
  private _node: ITwoQNodeView<K, V> | null;
  private _inMain: boolean;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: ITwoQCacheView<K, V>) {
    const inTail = view._inTail;
    this._view = view;
    if (inTail !== null) {
      this._node = inTail;
      this._inMain = false;
    } else {
      this._node = view._mainTail;
      this._inMain = true;
    }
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
    const inTail = view._inTail;
    if (inTail !== null) {
      this._node = inTail;
      this._inMain = false;
    } else {
      this._node = view._mainTail;
      this._inMain = true;
    }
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
    } else if (!this._inMain) {
      this._inMain = true;
      this._node = this._view._mainTail;
    } else {
      this._node = null;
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

    let targetNode: ITwoQNodeView<K, V> | null;
    let targetInMain: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      const mainHead = view._mainHead;
      if (mainHead !== null) {
        targetNode = mainHead;
        targetInMain = true;
      } else {
        targetNode = view._inHead;
        targetInMain = false;
      }
    } else if (currNode.next !== null) {
      targetNode = currNode.next;
      targetInMain = this._inMain;
    } else if (this._inMain) {
      targetNode = view._inHead;
      targetInMain = false;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inMain = targetInMain;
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