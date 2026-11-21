import { describe, expect, it } from 'vitest';
import {
  IteratorKind,
  StdArray,
  StdSet,
  StdArrayRandomAccessIterator,
  ZipIterator,
  ZipLongestIterator,
  zip,
  zipLongest,
  type IForwardIterator,
  type CombinatorSource,
} from '../../src';

describe('ZipIterator & ZipLongestIterator', () => {
  it('reuses both IteratorStep and the backing tuple in ZipIterator across steps', () => {
    const it1 = new StdArrayRandomAccessIterator(Array.of(1, 2, 3));
    const it2 = new StdArrayRandomAccessIterator(Array.of('a', 'b'));
    const zipped = new ZipIterator<readonly [number, string]>(Array.of<IForwardIterator<unknown>>(it1, it2));

    expect(zipped.kind).toBe(IteratorKind.Forward);
    expect(zipped.index).toBe(0);

    const step1 = zipped.next();
    expect(step1.done).toBe(false);
    const sharedTupleRef = step1.value!;
    expect(sharedTupleRef).toEqual(Array.of<unknown>(1, 'a'));
    expect(zipped.index).toBe(1);

    const step2 = zipped.next();
    expect(step2).toBe(step1);
    expect(step2.value).toBe(sharedTupleRef);
    expect(sharedTupleRef).toEqual(Array.of<unknown>(2, 'b'));
    expect(zipped.index).toBe(2);

    const doneStep = zipped.next();
    expect(doneStep).toBe(step1);
    expect(doneStep).toEqual({ value: undefined, done: true });
    expect(zipped.next().done).toBe(true);

    // Reset rewinds all underlying iterators
    zipped.reset();
    expect(zipped.index).toBe(0);
    expect(zipped.next().value).toEqual(Array.of<unknown>(1, 'a'));
  });

  it('reuses both IteratorStep and the backing tuple in ZipLongestIterator', () => {
    const it1 = new StdArrayRandomAccessIterator(Array.of(10));
    const it2 = new StdArrayRandomAccessIterator(Array.of('x', 'y'));
    const zipped = new ZipLongestIterator<readonly [number | null, string | null], null>(
      Array.of<IForwardIterator<unknown>>(it1, it2),
      null
    );

    const step1 = zipped.next();
    const sharedTupleRef = step1.value!;
    expect(sharedTupleRef).toEqual(Array.of<unknown>(10, 'x'));

    const step2 = zipped.next();
    expect(step2).toBe(step1);
    expect(step2.value).toBe(sharedTupleRef);
    expect(sharedTupleRef).toEqual(Array.of(null, 'y'));

    expect(zipped.next().done).toBe(true);

    zipped.reset();
    expect(zipped.next().value).toEqual(Array.of<unknown>(10, 'x'));
  });
});

describe('zip', () => {
  it('combines multiple heterogeneous sources and stops at the shortest stream', () => {
    const ids = new StdArray<number>();
    ids.push(1, 2, 3, 4);

    const names = Array.of('Alice', 'Bob');

    const roles = new StdSet<string>();
    roles.add('admin').add('user').add('guest');

    const rows = zip(ids, names, roles)
      .map(([id, name, role]) => `${id}:${name}:${role}`)
      .collect(StdArray)
      .toArray();

    expect(rows).toEqual(Array.of('1:Alice:admin', '2:Bob:user'));
  });

  it('returns an empty sequence when called with no arguments or an empty source', () => {
    expect(zip().collect(StdArray).toArray()).toEqual(Array.of());
    expect(zip(Array.of(1, 2), Array.of<string>()).collect(StdArray).toArray()).toEqual(Array.of());
  });
});

describe('zipLongest', () => {
  it('pads shorter streams with undefined by default until the longest stream finishes', () => {
    const a = Array.of(1, 2, 3);
    const b = Array.of('x');

    const snapshots = zipLongest(Array.of<CombinatorSource<unknown>>(a, b))
      .map(([num, str]) => Array.of(num, str))
      .collect(StdArray)
      .toArray();

    expect(snapshots).toEqual(
      Array.of(
        Array.of<unknown>(1, 'x'),
        Array.of(2, undefined),
        Array.of(3, undefined)
      )
    );
  });

  it('pads shorter streams with a custom fillValue and distinguishes real undefined values', () => {
    const a = Array.of<number | undefined>(undefined, 20);
    const b = Array.of(1, 2, 3);

    const snapshots = zipLongest(Array.of(a, b), -1)
      .map(([left, right]) => Array.of(left, right))
      .collect(StdArray)
      .toArray();

    expect(snapshots).toEqual(
      Array.of(
        Array.of(undefined, 1),
        Array.of(20, 2),
        Array.of(-1, 3)
      )
    );
  });
});
