import type {IBidirectionalIterator, ICollectionNode, IteratorStep} from "../../../src";
import {IteratorKind} from "../../../src";


/**
 * Internal read-only view of the doubly-linked list state shared with set iterators.
 * Prevents circular imports between `std-set.ts` and `iterators.ts`.
 */
export interface ISetListView<T> {
  readonly _head: ICollectionNode<T, undefined> | null;
  readonly _tail: ICollectionNode<T, undefined> | null;
  readonly _size: number;
}

/**
 * Zero-allocation forward bidirectional iterator (`head` -> `tail`) yielding set elements.
 */
export class StdSetIterator<T> implements IBidirectionalIterator<T> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _list: ISetListView<T>;
  private _cursor: ICollectionNode<T, undefined> | null;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(list: ISetListView<T>) {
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
    const list = this._list;
    this._cursor = list._head;
    this._currentIndex = 0;
    this._atTailBoundary = list._size === 0;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
  }

  next(): IteratorStep<T> {
    const node = this._cursor;
    if (node === null) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    this._stepResult.value = node.key;
    this._stepResult.done = false;
    this._cursor = node.next;
    this._currentIndex++;
    this._atTailBoundary = this._cursor === null;

    return this._stepResult as IteratorStep<T>;
  }

  prev(): IteratorStep<T> {
    const list = this._list;
    if (list._size === 0) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let target: ICollectionNode<T, undefined> | null;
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
    return this._stepResult as IteratorStep<T>;
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }

  private _returnDone(): IteratorStep<T> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }
}

/**
 * Zero-allocation reverse bidirectional iterator (`tail` -> `head`) yielding set elements.
 */
export class StdSetReverseIterator<T> implements IBidirectionalIterator<T> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _list: ISetListView<T>;
  private _cursor: ICollectionNode<T, undefined> | null;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: T | undefined; done: boolean };

  constructor(list: ISetListView<T>) {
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

  next(): IteratorStep<T> {
    const node = this._cursor;
    if (node === null) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    this._stepResult.value = node.key;
    this._stepResult.done = false;
    this._cursor = node.prev;
    this._currentIndex--;
    this._atHeadBoundary = this._cursor === null;

    return this._stepResult as IteratorStep<T>;
  }

  prev(): IteratorStep<T> {
    const list = this._list;
    if (list._size === 0) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let target: ICollectionNode<T, undefined> | null;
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
    return this._stepResult as IteratorStep<T>;
  }

  [Symbol.iterator](): Iterator<T> {
    return this;
  }

  private _returnDone(): IteratorStep<T> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<T>;
  }
}
