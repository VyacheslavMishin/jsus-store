import { describe, expect, it, vi } from 'vitest';
import { StdError } from '../../src/errors';
import {
  type IBidirectionalIterator,
  type IExtendable,
  type IForwardIterator,
  type IRandomAccessIterator,
  IteratorKind,
  type IteratorStep,
  PipelineBidirectionalIterator,
  PipelineForwardIterator,
  PipelineRandomAccessIterator,
  StdLazyPipeline
} from "../../src";


function fromBidirectionalArray<T>(items: readonly T[]): IBidirectionalIterator<T> {
  let cursor = 0;
  return {
    kind: IteratorKind.Bidirectional,
    get index() {
      return cursor;
    },
    next(): IteratorStep<T> {
      return cursor < items.length
        ? { value: items[cursor++], done: false }
        : { value: undefined, done: true };
    },
    prev(): IteratorStep<T> {
      return cursor > 0
        ? { value: items[--cursor], done: false }
        : { value: undefined, done: true };
    },
    reset(): void {
      cursor = 0;
    },
    [Symbol.iterator](): Iterator<T> {
      return this;
    }
  };
}

function fromRandomAccessArray<T>(items: readonly T[]): IRandomAccessIterator<T> {
  let cursor = 0;
  return {
    kind: IteratorKind.RandomAccess,
    direction: 1,
    get index() {
      return cursor;
    },
    next(): IteratorStep<T> {
      return cursor < items.length
        ? { value: items[cursor++], done: false }
        : { value: undefined, done: true };
    },
    prev(): IteratorStep<T> {
      return cursor > 0
        ? { value: items[--cursor], done: false }
        : { value: undefined, done: true };
    },
    seek(index: number): IRandomAccessIterator<T> {
      if (Number.isNaN(index) || index < 0 || index >= items.length) {
        cursor = items.length;
        return this;
      }
      cursor = Math.trunc(index) + 0;
      return this;
    },
    reset(): void {
      cursor = 0;
    },
    [Symbol.iterator](): Iterator<T> {
      return this;
    }
  };
}


function fromForwardArray<T>(items: readonly T[]): IForwardIterator<T> {
  let cursor = 0;
  return {
    kind: IteratorKind.Forward,
    get index() {
      return cursor;
    },
    next(): IteratorStep<T> {
      return cursor < items.length
        ? { value: items[cursor++], done: false }
        : { value: undefined, done: true };
    },
    reset(): void {
      cursor = 0;
    },
    [Symbol.iterator](): Iterator<T> {
      return this;
    }
  };
}

describe('StdLazyPipeline', () => {
  describe('Blueprint immutability, laziness, argument sanitization, and sources', () => {
    it('does not invoke operators until a terminal method or iterator() is called', () => {
      const input = Array.of(1, 2, 3);
      const mapSpy = vi.fn((x: number) => x * 2);
      const filterSpy = vi.fn((x: number) => x > 2);

      const pipeline = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray(input))
        .map(mapSpy)
        .filter(filterSpy)
        .skip(0)
        .take(5);

      expect(mapSpy).not.toHaveBeenCalled();
      expect(filterSpy).not.toHaveBeenCalled();

      expect([...pipeline]).toEqual(Array.of(4, 6));
      expect(mapSpy).toHaveBeenCalledTimes(3);
      expect(filterSpy).toHaveBeenCalledTimes(3);
    });

    it('keeps pipeline blueprints immutable when branching multiple chains', () => {
      const input = Array.of(1, 2, 3, 4);
      const base = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray(input))
        .map((x) => x * 10);

      const branchA = base.filter((x) => x > 20).take(1);
      const branchB = base.skip(1).map((x) => x + 1);

      expect([...base]).toEqual(Array.of(10, 20, 30, 40));
      expect([...branchA]).toEqual(Array.of(30));
      expect([...branchB]).toEqual(Array.of(21, 31, 41));
    });

    it('sanitizes negative, fractional, and NaN counts in skip() and take()', () => {
      const input = Array.of(10, 20, 30, 40);
      const factory = () => fromForwardArray(input);

      // Negative and NaN take -> 0 elements
      expect([...new StdLazyPipeline<number, IForwardIterator<number>>(factory).take(-5)]).toEqual([]);
      expect([...new StdLazyPipeline<number, IForwardIterator<number>>(factory).take(Number.NaN)]).toEqual([]);

      // Fractional take -> floored (2.9 -> 2)
      expect([...new StdLazyPipeline<number, IForwardIterator<number>>(factory).take(2.9)]).toEqual(Array.of(10, 20));

      // Negative and NaN skip -> 0 elements skipped
      expect([...new StdLazyPipeline<number, IForwardIterator<number>>(factory).skip(-3)]).toEqual(input);
      expect([...new StdLazyPipeline<number, IForwardIterator<number>>(factory).skip(Number.NaN)]).toEqual(input);

      // Fractional skip -> floored (1.8 -> 1)
      expect([...new StdLazyPipeline<number, IForwardIterator<number>>(factory).skip(1.8)]).toEqual(Array.of(20, 30, 40));

      // Infinity take -> preserves all elements
      expect([...new StdLazyPipeline<number, IForwardIterator<number>>(factory).take(Infinity)]).toEqual(input);
    });

    it('accepts both a raw iterator instance and a factory function as source', () => {
      const input = Array.of('a', 'b');
      const rawIterator = fromForwardArray(input);

      const fromRaw = new StdLazyPipeline<string, IForwardIterator<string>>(rawIterator).map((s) => s.toUpperCase());
      expect([...fromRaw]).toEqual(Array.of('A', 'B'));
      // Raw iterator resets on subsequent iterator() calls
      expect([...fromRaw]).toEqual(Array.of('A', 'B'));

      const factorySpy = vi.fn(() => fromForwardArray(input));
      const fromFactory = new StdLazyPipeline<string, IForwardIterator<string>>(factorySpy);
      expect([...fromFactory]).toEqual(Array.of('a', 'b'));
      expect([...fromFactory]).toEqual(Array.of('a', 'b'));
      expect(factorySpy).toHaveBeenCalledTimes(2);
    });
  });
  describe('Runtime iterator dispatch and capability downgrading', () => {
    it('instantiates PipelineRandomAccessIterator for filter-free chains over RandomAccess sources', () => {
      const input = Array.of(10, 20, 30, 40, 50);
      const pipeline = new StdLazyPipeline<number, IRandomAccessIterator<number>>(
        () => fromRandomAccessArray(input)
      )
        .skip(1)
        .map((x) => x * 2)
        .take(3);

      const it = pipeline.iterator();

      expect(it).toBeInstanceOf(PipelineRandomAccessIterator);
      expect(it.kind).toBe(IteratorKind.RandomAccess);
      expect(it.seek(2).next()).toEqual({ value: 80, done: false });
    });

    it('instantiates PipelineBidirectionalIterator for filter-free chains over Bidirectional sources', () => {
      const input = Array.of('a', 'b', 'c', 'd');
      const pipeline = new StdLazyPipeline<string, IBidirectionalIterator<string>>(
        () => fromBidirectionalArray(input)
      )
        .skip(1)
        .map((s) => s.toUpperCase())
        .take(2);

      const it = pipeline.iterator();

      expect(it).toBeInstanceOf(PipelineBidirectionalIterator);
      expect(it.kind).toBe(IteratorKind.Bidirectional);
      expect(it.next()).toEqual({ value: 'B', done: false });
      expect(it.prev()).toEqual({ value: 'B', done: false });
    });

    it('instantiates PipelineForwardIterator for Forward sources', () => {
      const input = Array.of(1, 2, 3);
      const pipeline = new StdLazyPipeline<number, IForwardIterator<number>>(
        () => fromForwardArray(input)
      ).map((x) => x + 1);

      const it = pipeline.iterator();

      expect(it).toBeInstanceOf(PipelineForwardIterator);
      expect(it.kind).toBe(IteratorKind.Forward);
    });

    it('downgrades RandomAccess and Bidirectional sources to PipelineForwardIterator when filter() is added', () => {
      const input = Array.of(10, 20, 30, 40);

      const raFiltered = new StdLazyPipeline<number, IRandomAccessIterator<number>>(
        () => fromRandomAccessArray(input)
      )
        .map((x) => x / 10)
        .filter((x) => x % 2 === 0);

      const raIt = raFiltered.iterator();
      expect(raIt).toBeInstanceOf(PipelineForwardIterator);
      expect(raIt).not.toBeInstanceOf(PipelineBidirectionalIterator);
      expect(raIt.kind).toBe(IteratorKind.Forward);
      expect([...raIt]).toEqual(Array.of(2, 4));

      const bidirFiltered = new StdLazyPipeline<number, IBidirectionalIterator<number>>(
        () => fromBidirectionalArray(input)
      ).filter((x) => x > 15);

      const bidirIt = bidirFiltered.iterator();
      expect(bidirIt).toBeInstanceOf(PipelineForwardIterator);
      expect(bidirIt.kind).toBe(IteratorKind.Forward);
      expect([...bidirIt]).toEqual(Array.of(20, 30, 40));
    });
  });
  describe('Terminal aggregation operations (forEach, reduce, count, collect)', () => {
    it('executes forEach with emitted values and original source indices', () => {
      const input = Array.of(10, 15, 20, 25, 30);
      const visited: Array<{ value: number; index: number }> = [];

      new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray(input))
        .skip(1)
        .filter((x) => x % 10 === 0)
        .forEach((value, index) => {
          visited.push({ value, index });
        });

      expect(visited).toEqual([
        { value: 20, index: 2 },
        { value: 30, index: 4 }
      ]);
    });

    it('folds elements with reduce() without initialValue and passes original source index', () => {
      const input = Array.of(1, 2, 3, 4, 5);
      const seenIndices: number[] = [];

      const sum = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray(input))
        .filter((x) => x % 2 === 1) // 1@0, 3@2, 5@4
        .reduce((acc, val, idx) => {
          seenIndices.push(idx);
          return acc + val;
        });

      expect(sum).toBe(9);
      expect(seenIndices).toEqual(Array.of(2, 4));
    });

    it('throws TypeError on reduce() of empty pipeline without initialValue', () => {
      const emptyPipeline = new StdLazyPipeline<number, IForwardIterator<number>>(() =>
        fromForwardArray(Array.of(1, 2, 3))
      ).filter(() => false);

      expect(() => emptyPipeline.reduce((acc, val) => acc + val)).toThrow(StdError);
    });

    it('folds elements with reduce() and explicit initialValue (including empty pipelines and undefined)', () => {
      const input = Array.of('a', 'b', 'c');

      const joined = new StdLazyPipeline<string, IForwardIterator<string>>(() => fromForwardArray(input))
        .skip(1)
        .reduce((acc, val, idx) => `${acc}|${val}:${idx}`, 'start');

      expect(joined).toBe('start|b:1|c:2');

      const empty = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray([]));
      expect(empty.reduce((acc, val) => acc + val, 42)).toBe(42);
      expect(empty.reduce<number | undefined>((_acc, val) => val, undefined)).toBeUndefined();
    });

    it('counts total elements or elements matching an optional predicate with source index', () => {
      const input = Array.of(10, 20, 30, 40, 50);
      const pipeline = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray(input))
        .skip(1)
        .take(3); // 20@1, 30@2, 40@3

      expect(pipeline.count()).toBe(3);

      const seenIndices: number[] = [];
      const matching = pipeline.count((val, idx) => {
        seenIndices.push(idx);
        return val >= 30;
      });

      expect(matching).toBe(2);
      expect(seenIndices).toEqual(Array.of(1, 2, 3));
    });

    it('materializes pipeline into an IExtendable container via collect()', () => {
      class NumberBag implements IExtendable<number> {
        readonly items: number[] = [];

        extend(source: IForwardIterator<number>): void {
          for (const item of source) {
            this.items.push(item);
          }
        }
      }

      const input = Array.of(1, 2, 3, 4, 5);
      const bag = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray(input))
        .filter((x) => x % 2 === 0)
        .map((x) => x * 100)
        .collect(NumberBag);

      expect(bag).toBeInstanceOf(NumberBag);
      expect(bag.items).toEqual(Array.of(200, 400));
    });
  });
  describe('Short-circuiting search operations (find, some, every) and type guards', () => {
    it('finds first matching element with source index and short-circuits immediately', () => {
      const input = Array.of(10, 25, 30, 45, 50);
      const source = fromForwardArray(input);
      const nextSpy = vi.spyOn(source, 'next');

      const seenIndices: number[] = [];
      const found = new StdLazyPipeline<number, IForwardIterator<number>>(source)
        .skip(1) // skips 10@0
        .find((val, idx) => {
          seenIndices.push(idx);
          return val % 10 === 0;
        });

      expect(found).toBe(30);
      expect(seenIndices).toEqual(Array.of(1, 2));
      // Pulled 10 (skipped), 25 (checked), 30 (matched) -> stopped without pulling 45 or 50
      expect(nextSpy).toHaveBeenCalledTimes(3);

      const missing = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray(input))
        .find((val) => val > 100);
      expect(missing).toBeUndefined();
    });

    it('evaluates some() with short-circuiting and handles empty pipelines', () => {
      const input = Array.of(1, 3, 4, 7, 9);
      const source = fromForwardArray(input);
      const nextSpy = vi.spyOn(source, 'next');

      const hasEven = new StdLazyPipeline<number, IForwardIterator<number>>(source)
        .some((val) => val % 2 === 0);

      expect(hasEven).toBe(true);
      // Pulled 1, 3, 4 -> matched on 4, never pulled 7 or 9
      expect(nextSpy).toHaveBeenCalledTimes(3);

      const hasNegative = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray(input))
        .some((val) => val < 0);
      expect(hasNegative).toBe(false);

      const emptySome = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray([]))
        .some(() => true);
      expect(emptySome).toBe(false);
    });

    it('evaluates every() with short-circuiting and returns true on empty pipelines', () => {
      const input = Array.of(2, 4, 5, 8, 10);
      const source = fromForwardArray(input);
      const nextSpy = vi.spyOn(source, 'next');

      const allEven = new StdLazyPipeline<number, IForwardIterator<number>>(source)
        .every((val) => val % 2 === 0);

      expect(allEven).toBe(false);
      // Pulled 2, 4, 5 -> failed on 5, never pulled 8 or 10
      expect(nextSpy).toHaveBeenCalledTimes(3);

      const allPositive = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray(input))
        .every((val) => val > 0);
      expect(allPositive).toBe(true);

      const emptyEvery = new StdLazyPipeline<number, IForwardIterator<number>>(() => fromForwardArray([]))
        .every(() => false);
      expect(emptyEvery).toBe(true);
    });

    it('narrows element types with TypeScript type guards in filter() and find()', () => {
      const mixed: ReadonlyArray<string | number> = ['alpha', 10, 'beta', 20];
      const isString = (val: string | number): val is string => typeof val === 'string';
      const isNumber = (val: string | number): val is number => typeof val === 'number';

      const upperStrings = new StdLazyPipeline<string | number, IForwardIterator<string | number>>(
        () => fromForwardArray(mixed)
      )
        .filter(isString)
        .map((str) => str.toUpperCase());

      expect([...upperStrings]).toEqual(Array.of('ALPHA', 'BETA'));

      const firstNumber = new StdLazyPipeline<string | number, IForwardIterator<string | number>>(
        () => fromForwardArray(mixed)
      ).find(isNumber);

      expect(firstNumber).toBe(10);
    });
  });

});
