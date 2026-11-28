import type { IForwardIterator, IRandomAccessIterator } from '../../core';
import { StdLazyPipeline } from '../../pipeline';
import type {
  ILazyPipeline,
  OperatorNode,
  PipelineFn,
  PipelinePredicate
} from '../../pipeline';
import type { IStdArray } from './interfaces';
import { StdArrayRandomAccessIterator, StdArrayReverseIterator } from './iterators';

export class StdArray<T> implements IStdArray<T> {
  private readonly _buffer: T[] = [];

  constructor(iterable?: Iterable<T>) {
    if (iterable) {
      this._initializeFrom(iterable);
    }
  }

  get length(): number {
    return this._buffer.length;
  }

  get isEmpty(): boolean {
    return this._buffer.length === 0;
  }

  extend(source: Iterable<T>): this {
    const prevLen = this._buffer.length;

    try {
      for (const item of source) {
        this._buffer.push(item);
      }
    } catch (err) {
      this._buffer.length = prevLen;
      throw err;
    }

    return this;
  }

  clear(): void {
    this._buffer.length = 0;
  }

  at(index: number): T | undefined {
    const buf = this._buffer;
    if ((index | 0) === index && index >= 0 && index < buf.length) {
      return buf[index];
    }
    const targetIndex = this._resolveIndex(index);
    return targetIndex !== -1 ? buf[targetIndex] : undefined;
  }

  unsafeAt(index: number): T {
    return this._buffer[index];
  }

  unsafeSet(index: number, value: T): void {
    this._buffer[index] = value;
  }

  get front(): T | undefined {
    return this._buffer.length > 0 ? this._buffer[0] : undefined;
  }

  get back(): T | undefined {
    return this._buffer.length > 0 ? this._buffer[this._buffer.length - 1] : undefined;
  }

  push(...items: T[]): this {
    if (items.length === 0) {
      return this;
    }

    this._buffer.push(...items);
    return this;
  }

  pop(): T | undefined {
    return this._buffer.pop();
  }

  truncate(newLength: number): void {
    if (!Number.isFinite(newLength) || newLength < 0) {
      return;
    }

    const targetLength = Math.trunc(newLength);
    if (targetLength < this._buffer.length) {
      this._buffer.length = targetLength;
    }
  }

  erase(index: number): T | undefined {
    const targetIndex = this._resolveIndex(index);
    if (targetIndex === -1) {
      return undefined;
    }

    if (targetIndex === this._buffer.length - 1) {
      return this._buffer.pop();
    }

    return this._buffer.splice(targetIndex, 1)[0];
  }

  insert(index: number, item: T): this {
    if (Number.isNaN(index)) {
      return this;
    }

    const intIndex = Math.trunc(index) + 0;
    let targetIndex = intIndex >= 0 ? intIndex : this._buffer.length + intIndex;

    if (targetIndex < 0) {
      targetIndex = 0;
    }

    if (targetIndex >= this._buffer.length) {
      this._buffer.push(item);
      return this;
    }

    this._buffer.splice(targetIndex, 0, item);
    return this;
  }

  randomAccess(): IRandomAccessIterator<T> {
    return new StdArrayRandomAccessIterator<T>(this._buffer);
  }

  reverseIter(): IRandomAccessIterator<T> {
    return new StdArrayReverseIterator<T>(this._buffer);
  }

  map<U>(callback: (value: T, index: number) => U): ILazyPipeline<U, IRandomAccessIterator<U>> {
    return new StdLazyPipeline<U, IRandomAccessIterator<U>>(
      () => this.randomAccess(),
      [{ type: 'map', fn: callback as PipelineFn, n: 0 }],
      false
    );
  }

  filter<S extends T>(predicate: (value: T, index: number) => value is S): ILazyPipeline<S, IForwardIterator<S>>;
  filter(predicate: (value: T, index: number) => boolean): ILazyPipeline<T, IForwardIterator<T>>;
  filter<S extends T = T>(predicate: (value: T, index: number) => boolean): ILazyPipeline<S, IForwardIterator<S>> {
    return new StdLazyPipeline<S, IForwardIterator<S>>(
      () => this.randomAccess(),
      [{ type: 'filter', fn: predicate as PipelinePredicate, n: 0 }],
      true
    );
  }

  slice(start?: number, end?: number): ILazyPipeline<T, IRandomAccessIterator<T>> {
    const len = this._buffer.length;

    let normalizedStart = 0;
    if (start !== undefined && !Number.isNaN(start)) {
      const intStart = Math.trunc(start);
      normalizedStart = intStart < 0 ? Math.max(0, len + intStart) : Math.min(len, intStart);
    }

    let normalizedEnd = len;
    if (end !== undefined) {
      if (Number.isNaN(end)) {
        normalizedEnd = 0;
      } else {
        const intEnd = Math.trunc(end);
        normalizedEnd = intEnd < 0 ? Math.max(0, len + intEnd) : Math.min(len, intEnd);
      }
    }

    const count = Math.max(0, normalizedEnd - normalizedStart);
    const operators: OperatorNode[] = [];

    if (normalizedStart > 0) {
      operators.push({ type: 'skip', fn: null, n: normalizedStart });
    }

    operators.push({ type: 'take', fn: null, n: count });

    return new StdLazyPipeline<T, IRandomAccessIterator<T>>(
      () => this.randomAccess(),
      operators,
      false
    );
  }

  clone(): StdArray<T> {
    const copy = new StdArray<T>();
    if (this._buffer.length > 0) {
      const src = this._buffer; const dst = copy._buffer; for (let i = 0; i < src.length; i++) dst.push(src[i]);
    }
    return copy;
  }

  [Symbol.iterator](): Iterator<T> {
    return this.randomAccess();
  }

  get [Symbol.toStringTag](): string {
    return 'StdArray';
  }

  toArray(): T[] {
    return this._buffer.slice();
  }

  join(separator: string = ','): string {
    return this._buffer.join(separator);
  }

  toString(): string {
    const len = this._buffer.length;
    if (len === 0) {
      return 'StdArray(0) []';
    }

    let items = '';
    for (let i = 0; i < len; i++) {
      if (i > 0) {
        items += ', ';
      }

      const val = this._buffer[i];
      items += typeof val === 'string' ? `'${val}'` : String(val);
    }

    return `StdArray(${len}) [${items}]`;
  }

  toJSON(): T[] {
    return this.toArray();
  }

  valueOf(): T[] {
    return this.toArray();
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return this.toString();
  }

  static from<T>(iterable: Iterable<T>): StdArray<T>;
  static from<T, U>(iterable: Iterable<T>, mapFn: (value: T, index: number) => U): StdArray<U>;
  static from<T, U = T>(
    iterable: Iterable<T>,
    mapFn?: (value: T, index: number) => U
  ): StdArray<U> {
    const result = new StdArray<U>();

    if (mapFn === undefined) {
      for (const item of iterable) {
        result._buffer.push(item as unknown as U);
      }
    } else {
      let index = 0;
      for (const item of iterable) {
        result._buffer.push(mapFn(item, index++));
      }
    }

    return result;
  }

  static of<T>(...items: T[]): StdArray<T> {
    const result = new StdArray<T>();
    if (items.length > 0) {
      result._buffer.push(...items);
    }
    return result;
  }

  static isStdArray<T = unknown>(value: unknown): value is StdArray<T> {
    return value instanceof StdArray;
  }

  static isNullOrEmpty<T>(value: StdArray<T> | null | undefined): value is null | undefined;
  static isNullOrEmpty(value: unknown): value is null | undefined;
  static isNullOrEmpty(value: unknown): boolean {
    return !StdArray.isStdArray(value) || value.isEmpty;
  }

  private _initializeFrom(iterable: Iterable<T>): void {
    for (const item of iterable) {
      this._buffer.push(item);
    }
  }

  private _resolveIndex(index: number): number {
    const intIndex = Math.trunc(index);
    const len = this._buffer.length;
    const targetIndex = intIndex >= 0 ? intIndex : len + intIndex;

    return targetIndex >= 0 && targetIndex < len ? targetIndex : -1;
  }
}