// tests/containers/sorted/btree-map/iterators.test.ts

import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  IteratorKind,
  StdArray,
  toLazyPipeline
} from '../../../../src';
import type {
  IBidirectionalIterator,
  IForwardIterator,
  ILazyPipeline
} from '../../../../src';
import { BTreeMap } from '../../../../src';

function createPopulatedMap(): BTreeMap<number, string> {
  const map = new BTreeMap<number, string>();
  map.set(40, 'forty');
  map.set(10, 'ten');
  map.set(70, 'seventy');
  map.set(20, 'twenty');
  map.set(50, 'fifty');
  map.set(30, 'thirty');
  map.set(60, 'sixty');
  return map;
}

function createMultiLevelMap(count = 750): BTreeMap<number, number> {
  const map = new BTreeMap<number, number>();
  // Insert in strided order to exercise splits across multiple levels
  let x = 0;
  for (let i = 0; i < count; i++) {
    x = (x + 193) % count;
    map.set(x * 2, x * 10);
  }
  return map;
}

describe('BTreeMap Iterators', () => {
  describe('BTreeMapEntryIterator - iterator(), bidirIter(), reverseIter(), [Symbol.iterator]()', () => {
    it('exposes Bidirectional kind and handles empty tree boundaries', () => {
      const map = new BTreeMap<number, string>();
      const it = map.iterator();

      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.prev()).toEqual({ value: undefined, done: true });

      const rev = map.reverseIter();
      expect(rev.kind).toBe(IteratorKind.Bidirectional);
      expect(rev.index).toBe(-1);
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.prev()).toEqual({ value: undefined, done: true });
      expect(rev.index).toBe(-1);

      rev.reset();
      expect(rev.index).toBe(-1);

      const rangeIt = map.entriesRange({ from: 10, to: 50 });
      expect(rangeIt.kind).toBe(IteratorKind.Bidirectional);
      expect(rangeIt.index).toBe(0);
      expect(rangeIt.next()).toEqual({ value: undefined, done: true });
      expect(rangeIt.prev()).toEqual({ value: undefined, done: true });
    });

    it('traverses forward and backward reusing step and tuple with exact boundary behavior', () => {
      const map = createPopulatedMap();
      const it = map.bidirIter();
      const forward: [number, string][] = [];

      // Left boundary at start: prev() returns done without moving index
      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      const step1 = it.next();
      expect(step1.done).toBe(false);
      expect(it.index).toBe(1);
      const sharedPair = step1.value!;
      forward.push([sharedPair[0], sharedPair[1]]);

      while (true) {
        const step = it.next();
        if (step.done) {
          break;
        }
        expect(step).toBe(step1);
        expect(step.value).toBe(sharedPair);
        forward.push([step.value[0], step.value[1]]);
      }

      expect(it.index).toBe(7);
      // Extra next() at tail stays done and keeps tail recovery intact
      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(7);

      expect(forward).toEqual([
        [10, 'ten'],
        [20, 'twenty'],
        [30, 'thirty'],
        [40, 'forty'],
        [50, 'fifty'],
        [60, 'sixty'],
        [70, 'seventy']
      ]);

      // Walk backward from right boundary back to start
      const backward: [number, string][] = [];
      while (true) {
        const step = it.prev();
        if (step.done) {
          break;
        }
        expect(step).toBe(step1);
        expect(step.value).toBe(sharedPair);
        backward.push([step.value[0], step.value[1]]);
      }

      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      expect(backward).toEqual([
        [70, 'seventy'],
        [60, 'sixty'],
        [50, 'fifty'],
        [40, 'forty'],
        [30, 'thirty'],
        [20, 'twenty'],
        [10, 'ten']
      ]);

      // Interleave next() and prev() mid-sequence
      expect(it.next().value).toEqual([10, 'ten']);
      expect(it.index).toBe(1);
      expect(it.next().value).toEqual([20, 'twenty']);
      expect(it.index).toBe(2);
      expect(it.prev().value).toEqual([20, 'twenty']);
      expect(it.index).toBe(1);
      expect(it.next().value).toEqual([20, 'twenty']);
      expect(it.index).toBe(2);

      it.reset();
      expect(it.index).toBe(0);
      expect(it.next().value).toEqual([10, 'ten']);
    });

    it('handles single-element tree bidirectional toggling', () => {
      const map = new BTreeMap<number, string>();
      map.set(42, 'answer');

      const it = map.iterator();
      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);

      const s1 = it.next();
      expect(s1.done).toBe(false);
      expect(s1.value).toEqual([42, 'answer']);
      expect(it.index).toBe(1);

      expect(it.next()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(1);

      const s2 = it.prev();
      expect(s2).toBe(s1);
      expect(s2.done).toBe(false);
      expect(s2.value).toEqual([42, 'answer']);
      expect(it.index).toBe(0);

      expect(it.prev()).toEqual({ value: undefined, done: true });
      expect(it.index).toBe(0);
    });

    it('supports reverseIter() with descending index semantics and bidirectional recovery', () => {
      const map = createPopulatedMap();
      const rev = map.reverseIter();

      expect(rev.index).toBe(6);
      expect(rev.prev()).toEqual({ value: undefined, done: true });
      expect(rev.index).toBe(6);

      const observed: [number, string][] = [];
      for (const [k, v] of rev) {
        observed.push([k, v]);
      }

      expect(rev.index).toBe(-1);
      expect(rev.next()).toEqual({ value: undefined, done: true });
      expect(rev.index).toBe(-1);
      expect(observed).toEqual([
        [70, 'seventy'],
        [60, 'sixty'],
        [50, 'fifty'],
        [40, 'forty'],
        [30, 'thirty'],
        [20, 'twenty'],
        [10, 'ten']
      ]);

      // Step backward from exhausted reverse iterator (ascending back toward 70)
      const recovered: [number, string][] = [];
      while (true) {
        const step = rev.prev();
        if (step.done) {
          break;
        }
        recovered.push([step.value[0], step.value[1]]);
      }

      expect(rev.index).toBe(6);
      expect(recovered).toEqual([
        [10, 'ten'],
        [20, 'twenty'],
        [30, 'thirty'],
        [40, 'forty'],
        [50, 'fifty'],
        [60, 'sixty'],
        [70, 'seventy']
      ]);

      rev.reset();
      expect(rev.index).toBe(6);
      expect(rev.next().value).toEqual([70, 'seventy']);
      expect(rev.index).toBe(5);
    });
  });

  describe('Multi-level B-Tree cursor traversal and internal-node range bounds', () => {
    it('traverses multi-level trees (height >= 3) forward, backward, and with mid-stream reversals', () => {
      const count = 750;
      const map = createMultiLevelMap(count);
      expect(map.height).toBeGreaterThanOrEqual(3);

      const expected = map.toArray();
      expect(expected.length).toBe(count);

      const it = map.bidirIter();
      const forward: [number, number][] = [];
      for (const [k, v] of it) {
        forward.push([k, v]);
      }
      expect(forward).toEqual(expected);
      expect(it.index).toBe(count);

      // Full backward recovery across all internal and leaf node boundaries
      const backward: [number, number][] = [];
      while (true) {
        const step = it.prev();
        if (step.done) {
          break;
        }
        backward.push([step.value[0], step.value[1]]);
      }
      expect(it.index).toBe(0);
      expect(backward).toEqual([...expected].reverse());

      // Mid-sequence oscillation across node boundaries (steps 28..40 span leaf/internal transitions)
      it.reset();
      for (let i = 0; i < 40; i++) {
        const s = it.next();
        expect(s.done).toBe(false);
        expect(s.value).toEqual(expected[i]);
      }
      for (let i = 39; i >= 14; i--) {
        const s = it.prev();
        expect(s.done).toBe(false);
        expect(s.value).toEqual(expected[i]);
      }
      for (let i = 14; i < 65; i++) {
        const s = it.next();
        expect(s.done).toBe(false);
        expect(s.value).toEqual(expected[i]);
      }
    });

    it('resolves bounded ranges accurately across internal-node boundaries and ancestor fallbacks', () => {
      const map = createMultiLevelMap(750);
      const expectedKeys = [...map.keys()];

      // Test multiple slices, including keys landing directly in internal nodes and gaps (odd numbers)
      const cases: Array<{
        from?: number;
        to?: number;
        fromInclusive?: boolean;
        toInclusive?: boolean;
        reverse?: boolean;
      }> = [
        { from: 100, to: 500, fromInclusive: true, toInclusive: true },
        { from: 100, to: 500, fromInclusive: false, toInclusive: false },
        { from: 101, to: 501, fromInclusive: false, toInclusive: false },
        { from: 256, to: 900, fromInclusive: true, toInclusive: false, reverse: true },
        { from: 256, to: 900, fromInclusive: false, toInclusive: true, reverse: true },
        { from: 1400, reverse: true },
        { to: 80, toInclusive: false, reverse: true }
      ];

      for (const opts of cases) {
        const fromInc = opts.fromInclusive !== false;
        const toInc = opts.toInclusive !== false;
        const filtered = expectedKeys.filter((k) => {
          const okFrom =
            opts.from === undefined ||
            (fromInc ? k >= opts.from : k > opts.from);
          const okTo =
            opts.to === undefined || (toInc ? k <= opts.to : k < opts.to);
          return okFrom && okTo;
        });
        if (opts.reverse) {
          filtered.reverse();
        }

        const it = map.keysRange(opts);
        const forwardKeys = [...it];
        expect(forwardKeys).toEqual(filtered);

        // Verify full reverse walk from tail back to start preserves exact inverse order
        const reverseWalk: number[] = [];
        while (true) {
          const step = it.prev();
          if (step.done) {
            break;
          }
          reverseWalk.push(step.value);
        }
        expect(reverseWalk).toEqual([...filtered].reverse());
        expect(it.prev()).toEqual({ value: undefined, done: true });
      }
    });
  });

  describe('Range Iterators - entriesRange(), keysRange(), valuesRange()', () => {
    it('supports inclusive/exclusive bounds, open-ended ranges, and non-existent bound keys', () => {
      const map = createPopulatedMap(); // keys: 10, 20, 30, 40, 50, 60, 70

      const collectEntries = (
        it: IBidirectionalIterator<[number, string]>
      ): [number, string][] => {
        const out: [number, string][] = [];
        for (const [k, v] of it) {
          out.push([k, v]);
        }
        return out;
      };

      expect(collectEntries(map.entriesRange())).toEqual(map.toArray());
      expect([...map.keysRange({ from: 20, to: 50 })]).toEqual([20, 30, 40, 50]);
      expect(
        [...map.keysRange({ from: 20, to: 50, toInclusive: false })]
      ).toEqual([20, 30, 40]);
      expect(
        [...map.keysRange({ from: 20, to: 50, fromInclusive: false })]
      ).toEqual([30, 40, 50]);
      expect(
        [
          ...map.keysRange({
            from: 20,
            to: 50,
            fromInclusive: false,
            toInclusive: false
          })
        ]
      ).toEqual([30, 40]);

      // Non-existent bound keys snapping inward
      expect([...map.keysRange({ from: 15, to: 55 })]).toEqual([20, 30, 40, 50]);
      expect(
        [
          ...map.keysRange({
            from: 15,
            to: 55,
            fromInclusive: false,
            toInclusive: false
          })
        ]
      ).toEqual([20, 30, 40, 50]);

      // Open-ended from only / to only
      expect([...map.keysRange({ from: 50 })]).toEqual([50, 60, 70]);
      expect(
        [...map.keysRange({ from: 50, fromInclusive: false })]
      ).toEqual([60, 70]);
      expect([...map.keysRange({ to: 30 })]).toEqual([10, 20, 30]);
      expect(
        [...map.keysRange({ to: 30, toInclusive: false })]
      ).toEqual([10, 20]);

      // Values range
      expect([...map.valuesRange({ from: 25, to: 45 })]).toEqual([
        'thirty',
        'forty'
      ]);
    });

    it('handles single-point, empty-gap, inverted, out-of-bounds, and NaN ranges cleanly', () => {
      const map = createPopulatedMap();

      const single = map.entriesRange({ from: 30, to: 30 });
      expect(single.next().value).toEqual([30, 'thirty']);
      expect(single.next()).toEqual({ value: undefined, done: true });
      expect(single.prev().value).toEqual([30, 'thirty']);
      expect(single.prev()).toEqual({ value: undefined, done: true });

      expect([
        ...map.keysRange({ from: 30, to: 30, fromInclusive: false })
      ]).toEqual([]);
      expect([
        ...map.keysRange({ from: 30, to: 30, toInclusive: false })
      ]).toEqual([]);

      const gapIt = map.entriesRange({ from: 21, to: 29 });
      expect(gapIt.next()).toEqual({ value: undefined, done: true });
      expect(gapIt.prev()).toEqual({ value: undefined, done: true });

      expect([...map.keysRange({ from: 50, to: 20 })]).toEqual([]);
      expect([...map.keysRange({ to: 5 })]).toEqual([]);
      expect([...map.keysRange({ to: 10, toInclusive: false })]).toEqual([]);
      expect([...map.keysRange({ from: 75 })]).toEqual([]);
      expect([...map.keysRange({ from: 70, fromInclusive: false })]).toEqual([]);

      expect([...map.keysRange({ from: Number.NaN })]).toEqual([]);
      expect([...map.keysRange({ to: Number.NaN })]).toEqual([]);
      expect([
        ...map.keysRange({ from: Number.NaN, to: 50 })
      ]).toEqual([]);
    });

    it('supports reverse bounded ranges with full bidirectional prev()/next() and index tracking', () => {
      const map = createPopulatedMap();
      const it = map.entriesRange({
        from: 20,
        to: 60,
        fromInclusive: false,
        toInclusive: true,
        reverse: true
      });

      expect(it.index).toBe(0);
      expect(it.prev()).toEqual({ value: undefined, done: true });

      const forwardRev: [number, string][] = [];
      for (const [k, v] of it) {
        forwardRev.push([k, v]);
      }

      expect(it.index).toBe(4);
      expect(forwardRev).toEqual([
        [60, 'sixty'],
        [50, 'fifty'],
        [40, 'forty'],
        [30, 'thirty']
      ]);

      const backRev: [number, string][] = [];
      while (true) {
        const step = it.prev();
        if (step.done) {
          break;
        }
        backRev.push([step.value[0], step.value[1]]);
      }

      expect(it.index).toBe(0);
      expect(backRev).toEqual([
        [30, 'thirty'],
        [40, 'forty'],
        [50, 'fifty'],
        [60, 'sixty']
      ]);

      const unbRev = map.keysRange({ reverse: true });
      expect(unbRev.index).toBe(6);
      expect([...unbRev]).toEqual([70, 60, 50, 40, 30, 20, 10]);
      expect(unbRev.index).toBe(-1);
    });

    it('reflects set(), delete(), trim(), and clear() after reset()', () => {
      const map = new BTreeMap<number, string>();
      map.set(10, 'a').set(20, 'b').set(30, 'c');

      const it = map.entriesRange({ from: 15, to: 35 });
      const firstPass: [number, string][] = [];
      for (const [k, v] of it) {
        firstPass.push([k, v]);
      }
      expect(firstPass).toEqual([
        [20, 'b'],
        [30, 'c']
      ]);

      map.delete(20);
      map.set(25, 'b2').set(35, 'd');
      map.trim();

      it.reset();
      const secondPass: [number, string][] = [];
      for (const [k, v] of it) {
        secondPass.push([k, v]);
      }
      expect(secondPass).toEqual([
        [25, 'b2'],
        [30, 'c'],
        [35, 'd']
      ]);

      map.clear();
      it.reset();
      expect(it.index).toBe(0);
      expect(it.next()).toEqual({ value: undefined, done: true });
    });
  });

  describe('Key and Value Iterators - keys(), reverseKeys(), values(), reverseValues()', () => {
    it('supports key iterators with zero-allocation step reuse, reverse, and bidirectional steps', () => {
      const map = createPopulatedMap();
      const keyIt = map.keys();

      const s1 = keyIt.next();
      expect(s1.done).toBe(false);
      expect(s1.value).toBe(10);
      expect(keyIt.index).toBe(1);

      const s2 = keyIt.next();
      expect(s2).toBe(s1);
      expect(s2.value).toBe(20);
      expect(keyIt.index).toBe(2);

      const back = keyIt.prev();
      expect(back).toBe(s1);
      expect(back.value).toBe(20);
      expect(keyIt.index).toBe(1);

      keyIt.reset();
      expect(keyIt.index).toBe(0);
      expect([...keyIt]).toEqual([10, 20, 30, 40, 50, 60, 70]);
      expect(keyIt.index).toBe(7);

      const revKeys = map.reverseKeys();
      expect(revKeys.index).toBe(6);
      expect([...revKeys]).toEqual([70, 60, 50, 40, 30, 20, 10]);
      expect(revKeys.index).toBe(-1);
      expect(revKeys.prev().value).toBe(10);
      expect(revKeys.index).toBe(0);
    });

    it('supports value iterators including undefined values, reverse, and bidirectional steps', () => {
      const map = new BTreeMap<number, string | undefined>();
      map.set(2, undefined);
      map.set(1, 'one');
      map.set(3, 'three');

      const valIt = map.values();
      const s1 = valIt.next();
      expect(s1.done).toBe(false);
      expect(s1.value).toBe('one');

      const s2 = valIt.next();
      expect(s2).toBe(s1);
      expect(s2.done).toBe(false);
      expect(s2.value).toBeUndefined();

      const s3 = valIt.next();
      expect(s3).toBe(s1);
      expect(s3.value).toBe('three');

      expect(valIt.next()).toEqual({ value: undefined, done: true });
      expect(valIt.prev().value).toBe('three');
      expect(valIt.prev().value).toBeUndefined();
      expect(valIt.prev().value).toBe('one');
      expect(valIt.prev()).toEqual({ value: undefined, done: true });

      const revVals = map.reverseValues();
      expect(revVals.index).toBe(2);
      expect([...revVals]).toEqual(['three', undefined, 'one']);
      expect(revVals.index).toBe(-1);
    });
  });

  describe('Pipeline, for..of, and native Map interoperability', () => {
    it('interoperates with for..of, new Map(), toLazyPipeline, map(), filter(), and slice()', () => {
      const map = createPopulatedMap();

      const spreadPairs: [number, string][] = [];
      for (const [k, v] of map) {
        spreadPairs.push([k, v]);
      }
      expect(spreadPairs).toEqual(map.toArray());
      expect(new Map(map)).toEqual(map.toMap());

      const fromRangePipeline = toLazyPipeline(
        map.entriesRange({ from: 20, to: 50 })
      )
        .filter(([k]) => k !== 30)
        .map(([k, v]) => `${k}:${v}`)
        .collect(StdArray<string>);
      expect(fromRangePipeline.toArray()).toEqual([
        '20:twenty',
        '40:forty',
        '50:fifty'
      ]);

      const mapped = map
        .map(([k, v], idx) => `${idx}:${k}=${v}`)
        .collect(StdArray<string>);
      expect(mapped.toArray()).toEqual([
        '0:10=ten',
        '1:20=twenty',
        '2:30=thirty',
        '3:40=forty',
        '4:50=fifty',
        '5:60=sixty',
        '6:70=seventy'
      ]);

      const filtered = map
        .filter(([k]) => k >= 50)
        .map(([k, v]) => `${k}:${v}`)
        .collect(StdArray<string>);
      expect(filtered.toArray()).toEqual([
        '50:fifty',
        '60:sixty',
        '70:seventy'
      ]);

      const sliced: [number, string][] = [];
      for (const [k, v] of map.slice(1, 4)) {
        sliced.push([k, v]);
      }
      expect(sliced).toEqual([
        [20, 'twenty'],
        [30, 'thirty'],
        [40, 'forty']
      ]);

      const negSliced: [number, string][] = [];
      for (const [k, v] of map.slice(-3, -1)) {
        negSliced.push([k, v]);
      }
      expect(negSliced).toEqual([
        [50, 'fifty'],
        [60, 'sixty']
      ]);

      const nanSliced: [number, string][] = [];
      for (const [k, v] of map.slice(Number.NaN, Number.NaN)) {
        nanSliced.push([k, v]);
      }
      expect(nanSliced).toEqual([]);
    });
  });

  describe('Compile-time iterator type contracts', () => {
    const checkCompileTimeErrors = (): void => {
      const map = new BTreeMap<number, string>();
      const it = map.iterator();

      // @ts-expect-error BTreeMap iterator is bidirectional, not random-access
      it.seek(0);

      // @ts-expect-error range bound key must match K
      map.entriesRange({ from: 'wrong' });
      // @ts-expect-error range bound key must match K
      map.keysRange({ to: 'wrong' });
      // @ts-expect-error range bound key must match K
      map.valuesRange({ from: {} });

      // @ts-expect-error filter downgrades pipeline iterator to IForwardIterator (no prev)
      const filteredPipe: ILazyPipeline<
        [number, string],
        IBidirectionalIterator<[number, string]>
      > = map.filter(([k]) => k > 0);
      void filteredPipe;
    };

    it('exposes exact bidirectional and pipeline iterator signatures', () => {
      expect(typeof checkCompileTimeErrors).toBe('function');

      const map = new BTreeMap<number, string>();

      expectTypeOf(map.iterator()).toExtend<
        IBidirectionalIterator<[number, string]>
      >();
      expectTypeOf(map.bidirIter()).toExtend<
        IBidirectionalIterator<[number, string]>
      >();
      expectTypeOf(map.reverseIter()).toExtend<
        IBidirectionalIterator<[number, string]>
      >();
      expectTypeOf(map.keys()).toExtend<IBidirectionalIterator<number>>();
      expectTypeOf(map.reverseKeys()).toExtend<IBidirectionalIterator<number>>();
      expectTypeOf(map.values()).toExtend<IBidirectionalIterator<string>>();
      expectTypeOf(map.reverseValues()).toExtend<
        IBidirectionalIterator<string>
      >();
      expectTypeOf(map.entriesRange()).toExtend<
        IBidirectionalIterator<[number, string]>
      >();
      expectTypeOf(map.keysRange()).toExtend<IBidirectionalIterator<number>>();
      expectTypeOf(map.valuesRange()).toExtend<IBidirectionalIterator<string>>();
      expectTypeOf(map[Symbol.iterator]()).toExtend<Iterator<[number, string]>>();

      expectTypeOf(map.map(([k]) => k)).toExtend<
        ILazyPipeline<number, IBidirectionalIterator<number>>
      >();
      expectTypeOf(map.filter(([k]) => k > 0)).toExtend<
        ILazyPipeline<[number, string], IForwardIterator<[number, string]>>
      >();
      expectTypeOf(map.slice(0, 2)).toExtend<
        ILazyPipeline<[number, string], IBidirectionalIterator<[number, string]>>
      >();
    });
  });
});