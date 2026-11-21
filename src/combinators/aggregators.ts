import { StdArray } from '../containers/array';
import { StdMap } from '../containers/map';
import type { CombinatorSource } from './types';
import { toLazyPipeline } from './source-adapter';

/**
 * Terminal single-pass aggregator grouping elements of `source` into `StdArray<T>` buckets
 * keyed by `keyFn`, preserving first-seen key order and insertion order within each group.
 */
export function groupBy<T, K>(
  source: CombinatorSource<T>,
  keyFn: (value: T, index: number) => K
): StdMap<K, StdArray<T>> {
  const groups = new StdMap<K, StdArray<T>>();
  const it = toLazyPipeline<T, CombinatorSource<T>>(source).iterator();
  let index = 0;

  while (true) {
    const step = it.next();
    if (step.done) {
      break;
    }

    const value = step.value;
    const key = keyFn(value, index);
    index++;

    let bucket = groups.get(key);
    if (bucket === undefined) {
      bucket = new StdArray<T>();
      groups.set(key, bucket);
    }

    bucket.push(value);
  }

  return groups;
}

/**
 * Terminal single-pass aggregator indexing elements of `source` into a `StdMap<K, T>`
 * keyed by `keyFn`. If duplicate keys occur, the latest element overwrites the value.
 */
export function indexBy<T, K>(
  source: CombinatorSource<T>,
  keyFn: (value: T, index: number) => K
): StdMap<K, T> {
  const indexed = new StdMap<K, T>();
  const it = toLazyPipeline<T, CombinatorSource<T>>(source).iterator();
  let index = 0;

  while (true) {
    const step = it.next();
    if (step.done) {
      break;
    }

    const value = step.value;
    const key = keyFn(value, index);
    index++;

    indexed.set(key, value);
  }

  return indexed;
}

/**
 * Terminal single-pass aggregator counting occurrences of each key computed by `keyFn`
 * into a `StdMap<K, number>` (similar to Python `collections.Counter`).
 */
export function countBy<T, K>(
  source: CombinatorSource<T>,
  keyFn: (value: T, index: number) => K
): StdMap<K, number> {
  const counts = new StdMap<K, number>();
  const it = toLazyPipeline<T, CombinatorSource<T>>(source).iterator();
  let index = 0;

  while (true) {
    const step = it.next();
    if (step.done) {
      break;
    }

    const key = keyFn(step.value, index);
    index++;

    const current = counts.get(key);
    counts.set(key, current === undefined ? 1 : current + 1);
  }

  return counts;
}

/**
 * Terminal single-pass aggregator splitting `source` into two `StdArray` collections
 * `[matched, unmatched]` based on `predicate`. Supports TypeScript type predicates.
 */
export function partition<T, S extends T>(
  source: CombinatorSource<T>,
  predicate: (value: T, index: number) => value is S
): [StdArray<S>, StdArray<Exclude<T, S>>];
export function partition<T>(
  source: CombinatorSource<T>,
  predicate: (value: T, index: number) => boolean
): [StdArray<T>, StdArray<T>];
export function partition<T>(
  source: CombinatorSource<T>,
  predicate: (value: T, index: number) => boolean
): [StdArray<T>, StdArray<T>] {
  const matched = new StdArray<T>();
  const unmatched = new StdArray<T>();
  const it = toLazyPipeline<T, CombinatorSource<T>>(source).iterator();
  let index = 0;

  while (true) {
    const step = it.next();
    if (step.done) {
      break;
    }

    const value = step.value;
    if (predicate(value, index)) {
      matched.push(value);
    } else {
      unmatched.push(value);
    }
    index++;
  }

  return [matched, unmatched];
}
