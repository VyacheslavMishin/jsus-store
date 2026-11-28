// src/containers/disjoint-set/iterators.ts
import { IteratorKind } from '../../core';
import type { IBidirectionalIterator, IteratorStep } from '../../core';
import type { IReadonlyDisjointSet } from './interfaces';

/**
 * Zero-allocation forward bidirectional iterator over canonical component root indices (ascending).
 * Uses `source.components` to terminate immediately after the final root without trailing scans.
 */
export class DisjointSetRootsIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _source: IReadonlyDisjointSet;
  private _cursor: number;
  private _lastRoot: number;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyDisjointSet) {
    this._source = source;
    this._cursor = -1;
    this._lastRoot = -1;
    this._currentIndex = 0;
    this._atTailBoundary = true;
    this._stepResult = {
      value: undefined,
      done: false
    };
    this._initFromStart();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._currentIndex = 0;
    this._lastRoot = -1;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
    this._initFromStart();
  }

  next(): IteratorStep<number> {
    const root = this._cursor;
    if (root === -1) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    const source = this._source;
    const nextIndex = this._currentIndex + 1;

    if (nextIndex >= source.components) {
      this._lastRoot = root;
      this._cursor = -1;
      this._atTailBoundary = true;
    } else {
      const size = source.size;
      let found = -1;
      for (let i = root + 1; i < size; i++) {
        if (source.unsafeIsRoot(i)) {
          found = i;
          break;
        }
      }

      if (found === -1) {
        this._lastRoot = root;
      }
      this._cursor = found;
      this._atTailBoundary = found === -1;
    }

    this._currentIndex = nextIndex;
    this._stepResult.value = root;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  prev(): IteratorStep<number> {
    const source = this._source;
    if (source.isEmpty) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let start: number;
    if (this._cursor === -1) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      const maxIdx = source.size - 1;
      const last = this._lastRoot;
      start = last >= 0 && last <= maxIdx ? last : maxIdx;
    } else {
      if (this._currentIndex === 0) {
        return this._returnDone();
      }
      start = this._cursor - 1;
    }

    let target = -1;
    for (let i = start; i >= 0; i--) {
      if (source.unsafeIsRoot(i)) {
        target = i;
        break;
      }
    }

    if (target === -1) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex--;
    this._atTailBoundary = false;
    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _initFromStart(): void {
    const source = this._source;
    const size = source.size;
    for (let i = 0; i < size; i++) {
      if (source.unsafeIsRoot(i)) {
        this._cursor = i;
        this._atTailBoundary = false;
        return;
      }
    }

    this._cursor = -1;
    this._atTailBoundary = true;
  }

  private _returnDone(): IteratorStep<number> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<number>;
  }
}

/**
 * Zero-allocation reverse bidirectional iterator over canonical component root indices (descending).
 * Uses `source.components` to terminate immediately after the earliest root without leading scans.
 */
export class DisjointSetReverseRootsIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _source: IReadonlyDisjointSet;
  private _cursor: number;
  private _firstRoot: number;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyDisjointSet) {
    this._source = source;
    this._cursor = -1;
    this._firstRoot = -1;
    this._currentIndex = -1;
    this._atHeadBoundary = true;
    this._stepResult = {
      value: undefined,
      done: false
    };
    this._initFromEnd();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._firstRoot = -1;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
    this._initFromEnd();
  }

  next(): IteratorStep<number> {
    const root = this._cursor;
    if (root === -1) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    const prevIndex = this._currentIndex - 1;
    if (prevIndex < 0) {
      this._firstRoot = root;
      this._cursor = -1;
      this._atHeadBoundary = true;
    } else {
      const source = this._source;
      let found = -1;
      for (let i = root - 1; i >= 0; i--) {
        if (source.unsafeIsRoot(i)) {
          found = i;
          break;
        }
      }

      if (found === -1) {
        this._firstRoot = root;
      }
      this._cursor = found;
      this._atHeadBoundary = found === -1;
    }

    this._currentIndex = prevIndex;
    this._stepResult.value = root;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  prev(): IteratorStep<number> {
    const source = this._source;
    if (source.isEmpty) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let start: number;
    if (this._cursor === -1) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      const first = this._firstRoot;
      start = first >= 0 && first < source.size ? first : 0;
    } else {
      if (this._currentIndex >= source.components - 1) {
        return this._returnDone();
      }
      start = this._cursor + 1;
    }

    const size = source.size;
    let target = -1;
    for (let i = start; i < size; i++) {
      if (source.unsafeIsRoot(i)) {
        target = i;
        break;
      }
    }

    if (target === -1) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex++;
    this._atHeadBoundary = false;
    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _initFromEnd(): void {
    const source = this._source;
    for (let i = source.size - 1; i >= 0; i--) {
      if (source.unsafeIsRoot(i)) {
        this._cursor = i;
        this._currentIndex = source.components - 1;
        this._atHeadBoundary = false;
        return;
      }
    }

    this._cursor = -1;
    this._currentIndex = -1;
    this._atHeadBoundary = true;
  }

  private _returnDone(): IteratorStep<number> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<number>;
  }
}

/**
 * Zero-allocation forward bidirectional iterator over all element indices belonging to
 * an anchor element's component (ascending).
 * Stops scanning early once all `setSize` members have been yielded.
 */
export class DisjointSetMembersIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _source: IReadonlyDisjointSet;
  private readonly _anchor: number;
  private _root: number;
  private _targetSize: number;
  private _cursor: number;
  private _lastMember: number;
  private _currentIndex: number;
  private _atTailBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyDisjointSet, anchor: number) {
    this._source = source;
    this._anchor = anchor;
    this._root = -1;
    this._targetSize = 0;
    this._cursor = -1;
    this._lastMember = -1;
    this._currentIndex = 0;
    this._atTailBoundary = true;
    this._stepResult = {
      value: undefined,
      done: false
    };
    this._initFromStart();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._currentIndex = 0;
    this._lastMember = -1;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
    this._initFromStart();
  }

  next(): IteratorStep<number> {
    const member = this._cursor;
    if (member === -1) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    const nextIndex = this._currentIndex + 1;
    if (nextIndex >= this._targetSize) {
      this._lastMember = member;
      this._cursor = -1;
      this._atTailBoundary = true;
    } else {
      const source = this._source;
      const root = this._root;
      const size = source.size;
      let found = -1;
      for (let i = member + 1; i < size; i++) {
        if (source.unsafeFind(i) === root) {
          found = i;
          break;
        }
      }

      if (found === -1) {
        this._lastMember = member;
      }
      this._cursor = found;
      this._atTailBoundary = found === -1;
    }

    this._currentIndex = nextIndex;
    this._stepResult.value = member;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  prev(): IteratorStep<number> {
    const source = this._source;
    const root = this._root;
    if (root === -1 || source.isEmpty) {
      this._atTailBoundary = true;
      return this._returnDone();
    }

    let start: number;
    if (this._cursor === -1) {
      if (!this._atTailBoundary) {
        return this._returnDone();
      }
      const maxIdx = source.size - 1;
      const last = this._lastMember;
      start = last >= 0 && last <= maxIdx ? last : maxIdx;
    } else {
      if (this._currentIndex === 0) {
        return this._returnDone();
      }
      start = this._cursor - 1;
    }

    let target = -1;
    for (let i = start; i >= 0; i--) {
      if (source.unsafeFind(i) === root) {
        target = i;
        break;
      }
    }

    if (target === -1) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex--;
    this._atTailBoundary = false;
    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _initFromStart(): void {
    const source = this._source;
    const size = source.size;
    if (this._anchor < 0 || this._anchor >= size) {
      this._root = -1;
      this._targetSize = 0;
      this._cursor = -1;
      this._atTailBoundary = true;
      return;
    }

    const root = source.unsafeFind(this._anchor);
    const targetSize = source.unsafeSetSize(root);
    this._root = root;
    this._targetSize = targetSize;

    for (let i = 0; i < size; i++) {
      if (source.unsafeFind(i) === root) {
        this._cursor = i;
        this._atTailBoundary = false;
        return;
      }
    }

    this._cursor = -1;
    this._atTailBoundary = true;
  }

  private _returnDone(): IteratorStep<number> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<number>;
  }
}

/**
 * Zero-allocation reverse bidirectional iterator over all element indices belonging to
 * an anchor element's component (descending).
 * Stops scanning early once all `setSize` members have been yielded.
 */
export class DisjointSetReverseMembersIterator implements IBidirectionalIterator<number> {
  readonly kind = IteratorKind.Bidirectional;
  private readonly _source: IReadonlyDisjointSet;
  private readonly _anchor: number;
  private _root: number;
  private _targetSize: number;
  private _cursor: number;
  private _firstMember: number;
  private _currentIndex: number;
  private _atHeadBoundary: boolean;
  private readonly _stepResult: { value: number | undefined; done: boolean };

  constructor(source: IReadonlyDisjointSet, anchor: number) {
    this._source = source;
    this._anchor = anchor;
    this._root = -1;
    this._targetSize = 0;
    this._cursor = -1;
    this._firstMember = -1;
    this._currentIndex = -1;
    this._atHeadBoundary = true;
    this._stepResult = {
      value: undefined,
      done: false
    };
    this._initFromEnd();
  }

  get index(): number {
    return this._currentIndex;
  }

  reset(): void {
    this._firstMember = -1;
    this._stepResult.value = undefined;
    this._stepResult.done = false;
    this._initFromEnd();
  }

  next(): IteratorStep<number> {
    const member = this._cursor;
    if (member === -1) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    const prevIndex = this._currentIndex - 1;
    if (prevIndex < 0) {
      this._firstMember = member;
      this._cursor = -1;
      this._atHeadBoundary = true;
    } else {
      const source = this._source;
      const root = this._root;
      let found = -1;
      for (let i = member - 1; i >= 0; i--) {
        if (source.unsafeFind(i) === root) {
          found = i;
          break;
        }
      }

      if (found === -1) {
        this._firstMember = member;
      }
      this._cursor = found;
      this._atHeadBoundary = found === -1;
    }

    this._currentIndex = prevIndex;
    this._stepResult.value = member;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  prev(): IteratorStep<number> {
    const source = this._source;
    const root = this._root;
    if (root === -1 || source.isEmpty) {
      this._atHeadBoundary = true;
      return this._returnDone();
    }

    let start: number;
    if (this._cursor === -1) {
      if (!this._atHeadBoundary) {
        return this._returnDone();
      }
      const first = this._firstMember;
      start = first >= 0 && first < source.size ? first : 0;
    } else {
      if (this._currentIndex >= this._targetSize - 1) {
        return this._returnDone();
      }
      start = this._cursor + 1;
    }

    const size = source.size;
    let target = -1;
    for (let i = start; i < size; i++) {
      if (source.unsafeFind(i) === root) {
        target = i;
        break;
      }
    }

    if (target === -1) {
      return this._returnDone();
    }

    this._cursor = target;
    this._currentIndex++;
    this._atHeadBoundary = false;
    this._stepResult.value = target;
    this._stepResult.done = false;
    return this._stepResult as IteratorStep<number>;
  }

  [Symbol.iterator](): Iterator<number> {
    return this;
  }

  private _initFromEnd(): void {
    const source = this._source;
    const size = source.size;
    if (this._anchor < 0 || this._anchor >= size) {
      this._root = -1;
      this._targetSize = 0;
      this._cursor = -1;
      this._currentIndex = -1;
      this._atHeadBoundary = true;
      return;
    }

    const root = source.unsafeFind(this._anchor);
    const targetSize = source.unsafeSetSize(root);
    this._root = root;
    this._targetSize = targetSize;

    for (let i = size - 1; i >= 0; i--) {
      if (source.unsafeFind(i) === root) {
        this._cursor = i;
        this._currentIndex = targetSize - 1;
        this._atHeadBoundary = false;
        return;
      }
    }

    this._cursor = -1;
    this._currentIndex = -1;
    this._atHeadBoundary = true;
  }

  private _returnDone(): IteratorStep<number> {
    this._stepResult.value = undefined;
    this._stepResult.done = true;
    return this._stepResult as IteratorStep<number>;
  }
}