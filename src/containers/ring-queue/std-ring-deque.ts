import type { IForwardIterator, IRandomAccessIterator } from '../../core';
import { StdError } from '../../errors';
import { StdLazyPipeline } from '../../pipeline';
import type {
  ILazyPipeline,
  OperatorNode,
  PipelineFn,
  PipelinePredicate
} from '../../pipeline';
import type { IStdRingDeque, RingBufferOptions } from './interfaces';
import {
  StdRingRandomAccessIterator,
  StdRingReverseIterator
} from './iterators';
import type { IRingBufferView } from './iterators';

const DEFAULT_CAPACITY = 8;
const MAX_RING_CAPACITY = 1 << 30;

/**
 * High-performance circular buffer container implementing both FIFO queue (`IStdRingQueue`)
 * and double-ended queue (`IStdRingDeque`) contracts with O(1) operations and zero-allocation iterators.
 */
export class StdRingDeque<T> implements IStdRingDeque<T>, IRingBufferView<T> {
  /** @internal */
  _buffer: T[];
  /** @internal */
  _head: number;
  /** @internal */
  _size: number;
  /** @internal */
  _mask: number;
  private readonly _maxCapacity: number;

  constructor(options?: RingBufferOptions) {
    let maxCap = MAX_RING_CAPACITY;
    if (options?.maxCapacity !== undefined) {
      const rawMax = options.maxCapacity;
      if (Number.isNaN(rawMax) || rawMax < 1 || (rawMax !== Infinity && rawMax > MAX_RING_CAPACITY)) {
        throw new StdError<'ERR_INVALID_ARGUMENT', { readonly maxCapacity: number }>(
          `maxCapacity must be between 1 and ${MAX_RING_CAPACITY} (or Infinity), got ${rawMax}`,
          {
            code: 'ERR_INVALID_ARGUMENT',
            context: { maxCapacity: rawMax },
          }
        );
      }
      maxCap = rawMax === Infinity ? MAX_RING_CAPACITY : rawMax | 0;
    }

    let initialCap = DEFAULT_CAPACITY;
    if (options?.initialCapacity !== undefined) {
      const rawInit = options.initialCapacity;
      if (!Number.isFinite(rawInit) || rawInit < 1 || rawInit > MAX_RING_CAPACITY) {
        throw new StdError<'ERR_INVALID_ARGUMENT', { readonly initialCapacity: number }>(
          `initialCapacity must be a finite number between 1 and ${MAX_RING_CAPACITY}, got ${rawInit}`,
          {
            code: 'ERR_INVALID_ARGUMENT',
            context: { initialCapacity: rawInit },
          }
        );
      }
      initialCap = _nextPowerOfTwo(rawInit | 0);
    } else if (maxCap < DEFAULT_CAPACITY) {
      initialCap = _nextPowerOfTwo(maxCap);
    }

    const minRequiredPow2 = _nextPowerOfTwo(maxCap);
    if (initialCap > minRequiredPow2) {
      initialCap = minRequiredPow2;
    }

    this._buffer = new Array<T>(initialCap);
    this._head = 0;
    this._size = 0;
    this._mask = initialCap - 1;
    this._maxCapacity = maxCap;
  }

  get length(): number {
    return this._size;
  }

  get capacity(): number {
    return this._buffer.length;
  }

  get maxCapacity(): number {
    return this._maxCapacity;
  }

  get isEmpty(): boolean {
    return this._size === 0;
  }

  get isFull(): boolean {
    return this._size >= this._maxCapacity;
  }

  get front(): T | undefined {
    return this._size > 0 ? this._buffer[this._head] : undefined;
  }

  get back(): T | undefined {
    return this._size > 0 ? this._buffer[(this._head + this._size - 1) & this._mask] : undefined;
  }

  at(index: number): T | undefined {
    if ((index | 0) === index && index >= 0 && index < this._size) {
      return this._buffer[(this._head + index) & this._mask];
    }
    const targetIndex = this._resolveIndex(index);
    return targetIndex !== -1 ? this._buffer[(this._head + targetIndex) & this._mask] : undefined;
  }

  unsafeAt(index: number): T {
    return this._buffer[(this._head + index) & this._mask];
  }

  unsafeSet(index: number, value: T): void {
    this._buffer[(this._head + index) & this._mask] = value;
  }

  pushBack(...items: T[]): this {
    const count = items.length;
    if (count === 0) {
      return this;
    }

    if (this._size + count > this._maxCapacity) {
      throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly count: number; readonly size: number; readonly maxCapacity: number }>(
        `Cannot push ${count} item(s): exceeds maxCapacity (${this._maxCapacity})`,
        {
          code: 'ERR_OUT_OF_BOUNDS',
          context: { count, size: this._size, maxCapacity: this._maxCapacity },
        }
      );
    }

    const required = this._size + count;
    if (required > this._buffer.length) {
      this._resizeBuffer(_nextPowerOfTwo(required));
    }

    const buf = this._buffer;
    const mask = this._mask;
    let tail = (this._head + this._size) & mask;

    for (let i = 0; i < count; i++) {
      buf[tail] = items[i];
      tail = (tail + 1) & mask;
    }

    this._size += count;
    return this;
  }

  tryPushBack(item: T): boolean {
    if (this._size >= this._maxCapacity) {
      return false;
    }

    if (this._size === this._buffer.length) {
      this._resizeBuffer(this._buffer.length << 1);
    }

    this._buffer[(this._head + this._size) & this._mask] = item;
    this._size++;
    return true;
  }

  pushBackOverwrite(item: T): this {
    if (this._size >= this._maxCapacity) {
      const head = this._head;
      const mask = this._mask;
      this._buffer[head] = undefined as unknown as T;
      this._buffer[(head + this._size) & mask] = item;
      this._head = (head + 1) & mask;
      return this;
    }

    if (this._size === this._buffer.length) {
      this._resizeBuffer(this._buffer.length << 1);
    }

    this._buffer[(this._head + this._size) & this._mask] = item;
    this._size++;
    return this;
  }


  popFront(): T | undefined {
    if (this._size === 0) {
      return undefined;
    }

    const head = this._head;
    const value = this._buffer[head];
    this._buffer[head] = undefined as unknown as T;
    this._head = (head + 1) & this._mask;
    this._size--;
    return value;
  }


  pushFront(...items: T[]): this {
    const count = items.length;
    if (count === 0) {
      return this;
    }

    if (this._size + count > this._maxCapacity) {
      throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly count: number; readonly size: number; readonly maxCapacity: number }>(
        `Cannot push ${count} item(s): exceeds maxCapacity (${this._maxCapacity})`,
        {
          code: 'ERR_OUT_OF_BOUNDS',
          context: { count, size: this._size, maxCapacity: this._maxCapacity },
        }
      );
    }

    const required = this._size + count;
    if (required > this._buffer.length) {
      this._resizeBuffer(_nextPowerOfTwo(required));
    }

    const buf = this._buffer;
    const mask = this._mask;
    let head = this._head;

    for (let i = count - 1; i >= 0; i--) {
      head = (head - 1) & mask;
      buf[head] = items[i];
    }

    this._head = head;
    this._size += count;
    return this;
  }

  tryPushFront(item: T): boolean {
    if (this._size >= this._maxCapacity) {
      return false;
    }

    if (this._size === this._buffer.length) {
      this._resizeBuffer(this._buffer.length << 1);
    }

    const nextHead = (this._head - 1) & this._mask;
    this._buffer[nextHead] = item;
    this._head = nextHead;
    this._size++;
    return true;
  }

  pushFrontOverwrite(item: T): this {
    if (this._size >= this._maxCapacity) {
      const mask = this._mask;
      const tailIdx = (this._head + this._size - 1) & mask;
      this._buffer[tailIdx] = undefined as unknown as T;

      const nextHead = (this._head - 1) & mask;
      this._buffer[nextHead] = item;
      this._head = nextHead;
      return this;
    }

    if (this._size === this._buffer.length) {
      this._resizeBuffer(this._buffer.length << 1);
    }

    const nextHead = (this._head - 1) & this._mask;
    this._buffer[nextHead] = item;
    this._head = nextHead;
    this._size++;
    return this;
  }

  popBack(): T | undefined {
    if (this._size === 0) {
      return undefined;
    }

    const tailIdx = (this._head + this._size - 1) & this._mask;
    const value = this._buffer[tailIdx];
    this._buffer[tailIdx] = undefined as unknown as T;
    this._size--;
    return value;
  }

  clear(): void {
    const size = this._size;
    if (size === 0) {
      this._head = 0;
      return;
    }

    const buf = this._buffer;
    const cap = buf.length;
    const head = this._head;

    if (head + size <= cap) {
      for (let i = 0; i < size; i++) {
        buf[head + i] = undefined as unknown as T;
      }
    } else {
      const firstPart = cap - head;
      for (let i = 0; i < firstPart; i++) {
        buf[head + i] = undefined as unknown as T;
      }
      const secondPart = size - firstPart;
      for (let i = 0; i < secondPart; i++) {
        buf[i] = undefined as unknown as T;
      }
    }

    this._head = 0;
    this._size = 0;
  }

  reserve(additional: number): this {
    if (!Number.isFinite(additional) || additional < 0) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly additional: number }>(
        `additional capacity must be a non-negative finite number, got ${additional}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { additional },
        }
      );
    }

    const intAdditional = additional | 0;
    const required = this._size + intAdditional;

    if (required > this._maxCapacity) {
      throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly additional: number; readonly size: number; readonly maxCapacity: number }>(
        `Cannot reserve ${intAdditional} additional slot(s): exceeds maxCapacity (${this._maxCapacity})`,
        {
          code: 'ERR_OUT_OF_BOUNDS',
          context: { additional: intAdditional, size: this._size, maxCapacity: this._maxCapacity },
        }
      );
    }

    if (required > this._buffer.length) {
      this._resizeBuffer(_nextPowerOfTwo(required));
    }

    return this;
  }

  shrinkToFit(): this {
    const targetCap = _nextPowerOfTwo(this._size > 0 ? this._size : 1);
    if (targetCap < this._buffer.length) {
      this._resizeBuffer(targetCap);
    }
    return this;
  }

  makeContiguous(): this {
    const size = this._size;
    const head = this._head;
    if (size === 0 || head === 0) {
      this._head = 0;
      return this;
    }

    const buf = this._buffer;
    const cap = buf.length;

    if (head + size <= cap) {
      for (let i = 0; i < size; i++) {
        buf[i] = buf[head + i];
      }
      for (let i = size; i < head + size; i++) {
        buf[i] = undefined as unknown as T;
      }
      this._head = 0;
      return this;
    }

    this._resizeBuffer(cap);
    return this;
  }

  rotateLeft(k: number): this {
    const size = this._size;
    if (size <= 1 || !Number.isFinite(k)) {
      return this;
    }

    const intK = k | 0;
    const shift = ((intK % size) + size) % size;
    if (shift === 0) {
      return this;
    }

    const buf = this._buffer;
    const cap = buf.length;
    const mask = this._mask;

    if (size === cap) {
      this._head = (this._head + shift) & mask;
      return this;
    }

    if (shift <= size - shift) {
      let head = this._head;
      let tail = (head + size) & mask;
      for (let i = 0; i < shift; i++) {
        buf[tail] = buf[head];
        buf[head] = undefined as unknown as T;
        head = (head + 1) & mask;
        tail = (tail + 1) & mask;
      }
      this._head = head;
    } else {
      const rightShift = size - shift;
      let head = this._head;
      let tail = (head + size) & mask;
      for (let i = 0; i < rightShift; i++) {
        head = (head - 1) & mask;
        tail = (tail - 1) & mask;
        buf[head] = buf[tail];
        buf[tail] = undefined as unknown as T;
      }
      this._head = head;
    }

    return this;
  }

  rotateRight(k: number): this {
    if (!Number.isFinite(k)) {
      return this;
    }
    return this.rotateLeft(-(k | 0));
  }

  extend(source: Iterable<T>): this {
    const prevSize = this._size;
    let added = 0;

    try {
      for (const item of source) {
        if (this._size >= this._maxCapacity) {
          throw new StdError<'ERR_OUT_OF_BOUNDS', { readonly size: number; readonly maxCapacity: number }>(
            `Cannot extend container: exceeds maxCapacity (${this._maxCapacity})`,
            {
              code: 'ERR_OUT_OF_BOUNDS',
              context: { size: this._size, maxCapacity: this._maxCapacity },
            }
          );
        }

        if (this._size === this._buffer.length) {
          this._resizeBuffer(this._buffer.length << 1);
        }

        this._buffer[(this._head + this._size) & this._mask] = item;
        this._size++;
        added++;
      }
    } catch (err) {
      const buf = this._buffer;
      const mask = this._mask;
      const head = this._head;
      for (let i = 0; i < added; i++) {
        buf[(head + prevSize + i) & mask] = undefined as unknown as T;
      }
      this._size = prevSize;
      throw err;
    }

    return this;
  }

  randomAccess(): IRandomAccessIterator<T> {
    return new StdRingRandomAccessIterator<T>(this);
  }

  reverseIter(): IRandomAccessIterator<T> {
    return new StdRingReverseIterator<T>(this);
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
    const len = this._size;

    let normalizedStart = 0;
    if (start !== undefined && !Number.isNaN(start)) {
      const intStart = Number.isFinite(start) ? (start | 0) : (start > 0 ? len : -len);
      normalizedStart = intStart < 0 ? Math.max(0, len + intStart) : Math.min(len, intStart);
    }

    let normalizedEnd = len;
    if (end !== undefined) {
      if (Number.isNaN(end)) {
        normalizedEnd = 0;
      } else {
        const intEnd = Number.isFinite(end) ? (end | 0) : (end > 0 ? len : -len);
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

  clone(): StdRingDeque<T> {
    const cap = this._buffer.length;
    const maxCap = this._maxCapacity;
    const copy = new StdRingDeque<T>({
      initialCapacity: cap > maxCap ? maxCap : cap,
      maxCapacity: maxCap
    });

    const size = this._size;
    if (size === 0) {
      return copy;
    }

    const src = this._buffer;
    const dst = copy._buffer;
    const head = this._head;
    const firstPart = cap - head;

    if (size <= firstPart) {
      for (let i = 0; i < size; i++) {
        dst[i] = src[head + i];
      }
    } else {
      for (let i = 0; i < firstPart; i++) {
        dst[i] = src[head + i];
      }
      const secondPart = size - firstPart;
      for (let i = 0; i < secondPart; i++) {
        dst[firstPart + i] = src[i];
      }
    }

    copy._size = size;
    return copy;
  }

  [Symbol.iterator](): Iterator<T> {
    return this.randomAccess();
  }

  get [Symbol.toStringTag](): string {
    return 'StdRingDeque';
  }

  toArray(): T[] {
    const size = this._size;
    if (size === 0) {
      return [];
    }

    const result = new Array<T>(size);
    const buf = this._buffer;
    const cap = buf.length;
    const head = this._head;

    if (head + size <= cap) {
      for (let i = 0; i < size; i++) {
        result[i] = buf[head + i];
      }
    } else {
      const firstPart = cap - head;
      for (let i = 0; i < firstPart; i++) {
        result[i] = buf[head + i];
      }
      const secondPart = size - firstPart;
      for (let i = 0; i < secondPart; i++) {
        result[firstPart + i] = buf[i];
      }
    }

    return result;
  }

  join(separator: string = ','): string {
    const size = this._size;
    if (size === 0) {
      return '';
    }

    const buf = this._buffer;
    const mask = this._mask;
    const head = this._head;
    let out = '';

    for (let i = 0; i < size; i++) {
      if (i > 0) {
        out += separator;
      }
      const val = buf[(head + i) & mask];
      out += val === undefined || val === null ? '' : String(val);
    }

    return out;
  }

  toString(): string {
    const size = this._size;
    if (size === 0) {
      return 'StdRingDeque(0) []';
    }

    const buf = this._buffer;
    const mask = this._mask;
    const head = this._head;
    let items = '';

    for (let i = 0; i < size; i++) {
      if (i > 0) {
        items += ', ';
      }
      const val = buf[(head + i) & mask];
      items += typeof val === 'string' ? `'${val}'` : String(val);
    }

    return `StdRingDeque(${size}) [${items}]`;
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

  static from<T>(iterable: Iterable<T>, options?: RingBufferOptions): StdRingDeque<T>;
  static from<T, U>(
    iterable: Iterable<T>,
    mapFn: (value: T, index: number) => U,
    options?: RingBufferOptions
  ): StdRingDeque<U>;
  static from<T, U = T>(
    iterable: Iterable<T>,
    mapFnOrOptions?: ((value: T, index: number) => U) | RingBufferOptions,
    options?: RingBufferOptions
  ): StdRingDeque<U> {
    const isMapFn = typeof mapFnOrOptions === 'function';
    const resolvedOptions = isMapFn ? options : mapFnOrOptions;
    const result = new StdRingDeque<U>(resolvedOptions);

    if (!isMapFn) {
      result.extend(iterable as Iterable<U>);
    } else {
      let index = 0;
      for (const item of iterable) {
        result.pushBack(mapFnOrOptions(item, index++));
      }
    }

    return result;
  }

  static of<T>(...items: T[]): StdRingDeque<T> {
    const result = new StdRingDeque<T>(
      items.length > 0 ? { initialCapacity: items.length } : undefined
    );
    if (items.length > 0) {
      result.pushBack(...items);
    }
    return result;
  }

  static isStdRingDeque<T = unknown>(value: unknown): value is StdRingDeque<T> {
    return value instanceof StdRingDeque;
  }

  static isNullOrEmpty<T>(value: StdRingDeque<T> | null | undefined): value is null | undefined;
  static isNullOrEmpty(value: unknown): value is null | undefined;
  static isNullOrEmpty(value: unknown): boolean {
    return !StdRingDeque.isStdRingDeque(value) || value.isEmpty;
  }


  private _resizeBuffer(newCapacity: number): void {
    const oldBuf = this._buffer;
    const oldCap = oldBuf.length;
    const size = this._size;
    const head = this._head;
    const nextBuf = new Array<T>(newCapacity);

    if (size > 0) {
      if (head + size <= oldCap) {
        for (let i = 0; i < size; i++) {
          nextBuf[i] = oldBuf[head + i];
        }
      } else {
        const firstPart = oldCap - head;
        for (let i = 0; i < firstPart; i++) {
          nextBuf[i] = oldBuf[head + i];
        }
        const secondPart = size - firstPart;
        for (let i = 0; i < secondPart; i++) {
          nextBuf[firstPart + i] = oldBuf[i];
        }
      }
    }

    this._buffer = nextBuf;
    this._head = 0;
    this._mask = newCapacity - 1;
  }

  private _resolveIndex(index: number): number {
    if (!Number.isFinite(index)) {
      return -1;
    }

    const intIndex = index | 0;
    const len = this._size;
    const targetIndex = intIndex >= 0 ? intIndex : len + intIndex;

    return targetIndex >= 0 && targetIndex < len ? targetIndex : -1;
  }

}

/**
 * Rounds a positive integer up to the nearest power of two using 32-bit bit-twiddling.
 */
function _nextPowerOfTwo(n: number): number {
  if (n <= 1) {
    return 1;
  }
  let v = (n - 1) | 0;
  v |= v >> 1;
  v |= v >> 2;
  v |= v >> 4;
  v |= v >> 8;
  v |= v >> 16;
  return v + 1;
}
