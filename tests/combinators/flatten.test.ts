import { describe, expect, it } from 'vitest';
import {
  IteratorKind,
  StdArray,
  StdSet,
  StdArrayRandomAccessIterator,
  FlatMapIterator,
  flatMap,
  type CombinatorSource
} from '../../src';

describe('FlatMapIterator', () => {
  it('reuses a single IteratorStep object, skips empty child streams, and supports reset()', () => {
    const src = new StdArrayRandomAccessIterator(Array.of(0, 2, 0, 3));
    const it = new FlatMapIterator<number, number>(src, (count) => {
      const batch = Array.of<number>();
      for (let i = 1; i <= count; i++) {
        batch.push(count * 10 + i);
      }
      return batch;
    });

    expect(it.kind).toBe(IteratorKind.Forward);
    expect(it.index).toBe(0);

    const step1 = it.next();
    expect(step1).toEqual({ value: 21, done: false });
    expect(it.index).toBe(1);

    const step2 = it.next();
    expect(step2).toBe(step1);
    expect(step2).toEqual({ value: 22, done: false });

    const step3 = it.next();
    expect(step3).toBe(step1);
    expect(step3).toEqual({ value: 31, done: false });

    const step4 = it.next();
    expect(step4).toBe(step1);
    expect(step4).toEqual({ value: 32, done: false });

    const step5 = it.next();
    expect(step5).toBe(step1);
    expect(step5).toEqual({ value: 33, done: false });

    const doneStep = it.next();
    expect(doneStep).toBe(step1);
    expect(doneStep).toEqual({ value: undefined, done: true });
    expect(it.next().done).toBe(true);

    // Reset rewinds outer source and clears active inner iterator
    it.reset();
    expect(it.index).toBe(0);
    expect(Array.from(it)).toEqual(Array.of(21, 22, 31, 32, 33));
  });
});

describe('flatMap', () => {
  it('flattens heterogeneous nested CombinatorSources and passes outer index', () => {
    const groups = Array.of<CombinatorSource<string>>(
      Array.of('a', 'b'),
      new Set<string>(Array.of('c')),
      (() => {
        const s = new StdSet<string>();
        s.add('d').add('e');
        return s;
      })()
    );

    const result = flatMap(groups, (group, outerIdx) =>
      flatMap(group, (item) => Array.of(`${outerIdx}:${item}`))
    )
      .collect(StdArray)
      .toArray();

    expect(result).toEqual(Array.of('0:a', '0:b', '1:c', '2:d', '2:e'));
  });

  it('evaluates lazily and short-circuits on take() without expanding remaining parents', () => {
    let expandedParents = 0;

    const result = flatMap(Array.of(10, 20, 30, 40), (parent) => {
      expandedParents++;
      return Array.of(parent + 1, parent + 2);
    })
      .take(3)
      .collect(StdArray)
      .toArray();

    expect(result).toEqual(Array.of(11, 12, 21));
    expect(expandedParents).toBe(2);
  });

  it('yields nothing when source is empty or all projected sources are empty', () => {
    expect(flatMap(Array.of<number>(), (x) => Array.of(x)).collect(StdArray).toArray()).toEqual(
      Array.of()
    );
    expect(
      flatMap(Array.of(1, 2, 3), () => Array.of<number>())
        .collect(StdArray)
        .toArray()
    ).toEqual(Array.of());
  });
});
