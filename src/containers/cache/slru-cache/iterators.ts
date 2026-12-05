// src/containers/cache/slru-cache/iterators.ts

import { IteratorKind } from '../../../core';
import type { IBidirectionalIterator, IteratorStep } from '../../../core';

/**
 * Internal read-only view of an SLRU cache node shared with iterators.
 *
 * @internal
 */
export interface ISLRUNodeView<K, V> {
  readonly key: K;
  readonly value: V;
  readonly next: ISLRUNodeView<K, V> | null;
  readonly prev: ISLRUNodeView<K, V> | null;
}

/**
 * Internal read-only view of both SLRU segments (`protected` and `probationary`)
 * shared with iterators. Keeps `iterators.ts` decoupled from concrete `SLRUCache`
 * implementation details.
 *
 * @internal
 */
export interface ISLRUCacheView<K, V> {
  readonly _protHead: ISLRUNodeView<K, V> | null;
  readonly _protTail: ISLRUNodeView<K, V> | null;
  readonly _probHead: ISLRUNodeView<K, V> | null;
  readonly _probTail: ISLRUNodeView<K, V> | null;
  readonly _size: number;
}

/**
 * Zero-allocation forward bidirectional iterator (`front` `protected` MRU -> `back` `probationary` LRU)
 * yielding `[K, V]` entries.
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class SLRUCacheEntryIterator<K, V> implements IBidirectionalIterator<[K, V]> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ISLRUCacheView<K, V>;
  private _node: ISLRUNodeView<K, V> | null;
  private _inProtected: boolean;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: ISLRUCacheView<K, V>) {
    const protHead = view._protHead;
    this._view = view;
    if (protHead !== null) {
      this._node = protHead;
      this._inProtected = true;
    } else {
      this._node = view._probHead;
      this._inProtected = false;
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
    const protHead = view._protHead;
    if (protHead !== null) {
      this._node = protHead;
      this._inProtected = true;
    } else {
      this._node = view._probHead;
      this._inProtected = false;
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
    } else if (this._inProtected) {
      this._inProtected = false;
      this._node = this._view._probHead;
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

    let targetNode: ISLRUNodeView<K, V> | null;
    let targetInProtected: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      const probTail = view._probTail;
      if (probTail !== null) {
        targetNode = probTail;
        targetInProtected = false;
      } else {
        targetNode = view._protTail;
        targetInProtected = true;
      }
    } else if (currNode.prev !== null) {
      targetNode = currNode.prev;
      targetInProtected = this._inProtected;
    } else if (!this._inProtected) {
      targetNode = view._protTail;
      targetInProtected = true;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inProtected = targetInProtected;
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
 * Zero-allocation reverse bidirectional iterator (`back` `probationary` LRU -> `front` `protected` MRU)
 * yielding `[K, V]` entries.
 *
 * @warning Reuses a shared mutable `[K, V]` tuple inside a shared `IteratorStep` object across calls.
 */
export class SLRUCacheReverseEntryIterator<K, V> implements IBidirectionalIterator<[K, V]> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ISLRUCacheView<K, V>;
  private _node: ISLRUNodeView<K, V> | null;
  private _inProtected: boolean;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _pair: [K, V];
  private readonly _stepResult: { value: [K, V] | undefined; done: boolean };

  constructor(view: ISLRUCacheView<K, V>) {
    const probTail = view._probTail;
    this._view = view;
    if (probTail !== null) {
      this._node = probTail;
      this._inProtected = false;
    } else {
      this._node = view._protTail;
      this._inProtected = true;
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
    const probTail = view._probTail;
    if (probTail !== null) {
      this._node = probTail;
      this._inProtected = false;
    } else {
      this._node = view._protTail;
      this._inProtected = true;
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
    } else if (!this._inProtected) {
      this._inProtected = true;
      this._node = this._view._protTail;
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

    let targetNode: ISLRUNodeView<K, V> | null;
    let targetInProtected: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      const protHead = view._protHead;
      if (protHead !== null) {
        targetNode = protHead;
        targetInProtected = true;
      } else {
        targetNode = view._probHead;
        targetInProtected = false;
      }
    } else if (currNode.next !== null) {
      targetNode = currNode.next;
      targetInProtected = this._inProtected;
    } else if (this._inProtected) {
      targetNode = view._probHead;
      targetInProtected = false;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inProtected = targetInProtected;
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
 * Zero-allocation forward bidirectional iterator (`front` `protected` MRU -> `back` `probationary` LRU)
 * over cache keys (`0 B/op`).
 */
export class SLRUCacheKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ISLRUCacheView<K, V>;
  private _node: ISLRUNodeView<K, V> | null;
  private _inProtected: boolean;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: ISLRUCacheView<K, V>) {
    const protHead = view._protHead;
    this._view = view;
    if (protHead !== null) {
      this._node = protHead;
      this._inProtected = true;
    } else {
      this._node = view._probHead;
      this._inProtected = false;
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
    const protHead = view._protHead;
    if (protHead !== null) {
      this._node = protHead;
      this._inProtected = true;
    } else {
      this._node = view._probHead;
      this._inProtected = false;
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
    } else if (this._inProtected) {
      this._inProtected = false;
      this._node = this._view._probHead;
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

    let targetNode: ISLRUNodeView<K, V> | null;
    let targetInProtected: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      const probTail = view._probTail;
      if (probTail !== null) {
        targetNode = probTail;
        targetInProtected = false;
      } else {
        targetNode = view._protTail;
        targetInProtected = true;
      }
    } else if (currNode.prev !== null) {
      targetNode = currNode.prev;
      targetInProtected = this._inProtected;
    } else if (!this._inProtected) {
      targetNode = view._protTail;
      targetInProtected = true;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inProtected = targetInProtected;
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
 * Zero-allocation reverse bidirectional iterator (`back` `probationary` LRU -> `front` `protected` MRU)
 * over cache keys (`0 B/op`).
 */
export class SLRUCacheReverseKeyIterator<K, V> implements IBidirectionalIterator<K> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ISLRUCacheView<K, V>;
  private _node: ISLRUNodeView<K, V> | null;
  private _inProtected: boolean;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: K | undefined; done: boolean };

  constructor(view: ISLRUCacheView<K, V>) {
    const probTail = view._probTail;
    this._view = view;
    if (probTail !== null) {
      this._node = probTail;
      this._inProtected = false;
    } else {
      this._node = view._protTail;
      this._inProtected = true;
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
    const probTail = view._probTail;
    if (probTail !== null) {
      this._node = probTail;
      this._inProtected = false;
    } else {
      this._node = view._protTail;
      this._inProtected = true;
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
    } else if (!this._inProtected) {
      this._inProtected = true;
      this._node = this._view._protTail;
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

    let targetNode: ISLRUNodeView<K, V> | null;
    let targetInProtected: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      const protHead = view._protHead;
      if (protHead !== null) {
        targetNode = protHead;
        targetInProtected = true;
      } else {
        targetNode = view._probHead;
        targetInProtected = false;
      }
    } else if (currNode.next !== null) {
      targetNode = currNode.next;
      targetInProtected = this._inProtected;
    } else if (this._inProtected) {
      targetNode = view._probHead;
      targetInProtected = false;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inProtected = targetInProtected;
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
 * Zero-allocation forward bidirectional iterator (`front` `protected` MRU -> `back` `probationary` LRU)
 * over cache values (`0 B/op`).
 */
export class SLRUCacheValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ISLRUCacheView<K, V>;
  private _node: ISLRUNodeView<K, V> | null;
  private _inProtected: boolean;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: ISLRUCacheView<K, V>) {
    const protHead = view._protHead;
    this._view = view;
    if (protHead !== null) {
      this._node = protHead;
      this._inProtected = true;
    } else {
      this._node = view._probHead;
      this._inProtected = false;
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
    const protHead = view._protHead;
    if (protHead !== null) {
      this._node = protHead;
      this._inProtected = true;
    } else {
      this._node = view._probHead;
      this._inProtected = false;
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
    } else if (this._inProtected) {
      this._inProtected = false;
      this._node = this._view._probHead;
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

    let targetNode: ISLRUNodeView<K, V> | null;
    let targetInProtected: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      const probTail = view._probTail;
      if (probTail !== null) {
        targetNode = probTail;
        targetInProtected = false;
      } else {
        targetNode = view._protTail;
        targetInProtected = true;
      }
    } else if (currNode.prev !== null) {
      targetNode = currNode.prev;
      targetInProtected = this._inProtected;
    } else if (!this._inProtected) {
      targetNode = view._protTail;
      targetInProtected = true;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inProtected = targetInProtected;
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
 * Zero-allocation reverse bidirectional iterator (`back` `probationary` LRU -> `front` `protected` MRU)
 * over cache values (`0 B/op`).
 */
export class SLRUCacheReverseValueIterator<K, V> implements IBidirectionalIterator<V> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _view: ISLRUCacheView<K, V>;
  private _node: ISLRUNodeView<K, V> | null;
  private _inProtected: boolean;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: V | undefined; done: boolean };

  constructor(view: ISLRUCacheView<K, V>) {
    const probTail = view._probTail;
    this._view = view;
    if (probTail !== null) {
      this._node = probTail;
      this._inProtected = false;
    } else {
      this._node = view._protTail;
      this._inProtected = true;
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
    const probTail = view._probTail;
    if (probTail !== null) {
      this._node = probTail;
      this._inProtected = false;
    } else {
      this._node = view._protTail;
      this._inProtected = true;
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
    } else if (!this._inProtected) {
      this._inProtected = true;
      this._node = this._view._protTail;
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

    let targetNode: ISLRUNodeView<K, V> | null;
    let targetInProtected: boolean;
    const currNode = this._node;

    if (currNode === null) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      const protHead = view._protHead;
      if (protHead !== null) {
        targetNode = protHead;
        targetInProtected = true;
      } else {
        targetNode = view._probHead;
        targetInProtected = false;
      }
    } else if (currNode.next !== null) {
      targetNode = currNode.next;
      targetInProtected = this._inProtected;
    } else if (this._inProtected) {
      targetNode = view._probHead;
      targetInProtected = false;
    } else {
      return this._returnDone();
    }

    if (targetNode === null) {
      return this._returnDone();
    }

    this._node = targetNode;
    this._inProtected = targetInProtected;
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