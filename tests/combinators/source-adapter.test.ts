import { describe, expect, it } from 'vitest';
import {
  IteratorKind,
  StdArray,
  StdRingDeque,
  StdSet,
  StdMap,
  LRUCache,
  StringUtf16RandomAccessIterator,
  NativeIterableForwardIterator,
  toLazyPipeline
} from '../../src';

describe('NativeIterableForwardIterator', () => {
  it('traverses a generator and reuses the IteratorStep object reference', () => {
    function* gen(): Generator<number> {
      yield 10;
      yield 20;
      yield 30;
    }

    const it = new NativeIterableForwardIterator(gen());
    expect(it.kind).toBe(IteratorKind.Forward);
    expect(it.index).toBe(0);

    const step1 = it.next();
    expect(step1).toEqual({ value: 10, done: false });
    expect(it.index).toBe(1);

    const step2 = it.next();
    expect(step2).toBe(step1);
    expect(step2).toEqual({ value: 20, done: false });
    expect(it.index).toBe(2);

    const step3 = it.next();
    expect(step3).toBe(step1);
    expect(step3).toEqual({ value: 30, done: false });
    expect(it.index).toBe(3);

    const doneStep = it.next();
    expect(doneStep).toBe(step1);
    expect(doneStep).toEqual({ value: undefined, done: true });

    expect(it.next()).toEqual({ value: undefined, done: true });
  });

  it('supports reset() and multiple passes over a standard JS Set', () => {
    const set = new Set(['a', 'b']);
    const it = new NativeIterableForwardIterator(set);

    expect(Array.from(it)).toEqual(['a', 'b']);
    expect(it.next().done).toBe(true);

    it.reset();
    expect(it.index).toBe(0);
    expect(Array.from(it)).toEqual(['a', 'b']);
  });

  it('handles empty iterables gracefully', () => {
    const emptyArr: number[] = [];
    const it = new NativeIterableForwardIterator(emptyArr);
    expect(it.next()).toEqual({ value: undefined, done: true });
    it.reset();
    expect(it.next()).toEqual({ value: undefined, done: true });
  });
});

describe('toLazyPipeline', () => {
  it('returns an existing StdLazyPipeline instance as-is without re-wrapping', () => {
    const sourceArr = new StdArray<number>();
    sourceArr.push(1, 2, 3);

    const original = sourceArr.map((x) => x * 2);
    const resolved = toLazyPipeline(original);

    expect(resolved).toBe(original);
    expect(resolved.collect(StdArray).toArray()).toEqual([2, 4, 6]);
  });

  it('preserves RandomAccess capability for native arrays', () => {
    const nativeArr: readonly number[] = Array.of(10, 20, 30, 40);
    const pipeline = toLazyPipeline(nativeArr);
    const it = pipeline.iterator();

    expect(it.kind).toBe(IteratorKind.RandomAccess);
    expect(it.seek(2).next().value).toBe(30);
  });

  it('preserves RandomAccess capability for StdArray and StdRingDeque', () => {
    const arr = new StdArray<number>();
    arr.push(1, 2, 3);
    expect(toLazyPipeline(arr).iterator().kind).toBe(IteratorKind.RandomAccess);

    const deque = new StdRingDeque<number>({ initialCapacity: 4 });
    deque.pushBack(10, 20, 30);
    expect(toLazyPipeline(deque).iterator().kind).toBe(IteratorKind.RandomAccess);
  });

  it('preserves Bidirectional capability for StdSet, StdMap, and LRUCache', () => {
    const set = new StdSet<number>();
    set.add(1).add(2).add(3);
    expect(toLazyPipeline(set).iterator().kind).toBe(IteratorKind.Bidirectional);

    const map = new StdMap<string, number>();
    map.set('a', 1);
    expect(toLazyPipeline(map).iterator().kind).toBe(IteratorKind.Bidirectional);

    const cache = new LRUCache<string, number>(2);
    cache.set('x', 42);
    expect(toLazyPipeline(cache).iterator().kind).toBe(IteratorKind.Bidirectional);
  });

  it('accepts raw IForwardIterator / IRandomAccessIterator instances directly', () => {
    const strIt = new StringUtf16RandomAccessIterator('hello');
    const pipeline = toLazyPipeline(strIt);
    const it = pipeline.iterator();

    expect(it.kind).toBe(IteratorKind.RandomAccess);
    expect(pipeline.collect(StdArray).toArray()).toEqual(['h', 'e', 'l', 'l', 'o']);
  });

  it('adapts standard JS Set as a Forward pipeline', () => {
    const nativeSet = new Set<number>([100, 200, 300]);
    const pipeline = toLazyPipeline(nativeSet);

    expect(pipeline.iterator().kind).toBe(IteratorKind.Forward);
    expect(pipeline.collect(StdArray).toArray()).toEqual([100, 200, 300]);
  });
});
