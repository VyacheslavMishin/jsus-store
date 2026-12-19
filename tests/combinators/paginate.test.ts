import { describe, expect, it } from 'vitest';
import { StdError } from '../../src/errors';
import {
  IteratorKind,
  StdArray,
  StdSet,
  paginate
} from '../../src';

describe('paginate', () => {
  it('extracts 1-based pages accurately including partial final page and out-of-range page', () => {
    const items = Array.of(10, 20, 30, 40, 50, 60, 70);

    expect(paginate(items, 1, 3).collect(StdArray).toArray()).toEqual(Array.of(10, 20, 30));
    expect(paginate(items, 2, 3).collect(StdArray).toArray()).toEqual(Array.of(40, 50, 60));
    expect(paginate(items, 3, 3).collect(StdArray).toArray()).toEqual(Array.of(70));
    expect(paginate(items, 4, 3).collect(StdArray).toArray()).toEqual(Array.of());
  });

  it('preserves RandomAccess iterator capabilities and O(1) seek() within the page', () => {
    const arr = new StdArray<string>();
    arr.push('p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6');

    const pagePipeline = paginate(arr, 2, 3);
    const it = pagePipeline.iterator();

    expect(it.kind).toBe(IteratorKind.RandomAccess);

    // Logical index 1 inside page 2 corresponds to 'p4'
    it.seek(1);
    expect(it.next()).toEqual({ value: 'p4', done: false });
    expect(it.next()).toEqual({ value: 'p5', done: false });
    expect(it.next().done).toBe(true);
  });

  it('preserves Bidirectional capability on StdSet and Forward on native Set', () => {
    const stdSet = new StdSet<number>();
    stdSet.add(1).add(2).add(3).add(4);
    expect(paginate(stdSet, 2, 2).iterator().kind).toBe(IteratorKind.Bidirectional);

    const nativeSet = new Set<number>(Array.of(1, 2, 3, 4));
    const nativePage = paginate(nativeSet, 2, 2);
    expect(nativePage.iterator().kind).toBe(IteratorKind.Forward);
    expect(nativePage.collect(StdArray).toArray()).toEqual(Array.of(3, 4));
  });

  it('throws RangeError for invalid page or pageSize values', () => {
    const data = Array.of(1, 2, 3);

    // @ts-expect-error compile-time guard rejects literal 0
    expect(() => paginate(data, 0, 2)).toThrow(StdError);
    // @ts-expect-error compile-time guard rejects negative literal
    expect(() => paginate(data, -1, 2)).toThrow(StdError);
    // @ts-expect-error compile-time guard rejects literal 0 pageSize
    expect(() => paginate(data, 1, 0)).toThrow(StdError);
    // @ts-expect-error compile-time guard rejects non-integer literal
    expect(() => paginate(data, 1.5, 2)).toThrow(StdError);

    expect(() => paginate(data, Number.NaN, 2)).toThrow(StdError);
    expect(() => paginate(data, 1, Number.POSITIVE_INFINITY)).toThrow(StdError);
  });

  it('supports repeatable traversal across multiple executions', () => {
    const data = Array.of('a', 'b', 'c', 'd', 'e');
    const page2 = paginate(data, 2, 2);

    expect(page2.collect(StdArray).toArray()).toEqual(Array.of('c', 'd'));
    expect(page2.collect(StdArray).toArray()).toEqual(Array.of('c', 'd'));
  });
});
