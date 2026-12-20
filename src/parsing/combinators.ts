// src/parsing/combinators.ts

import type {
  IBaseScanner,
  ICharTable,
  IScannerMark,
  ITokenRange,
} from './interfaces';

const SCRATCH_MARK: IScannerMark = {
  offset: 0,
  line: 1,
  column: 1,
};

/**
 * Allocates a reusable {@link ITokenRange} container initialized to zero bounds.
 */
export function createTokenRange(): ITokenRange {
  return {
    start: 0,
    end: 0,
    line: 1,
    column: 1,
  };
}

/**
 * Resets an existing {@link ITokenRange} to zero bounds without allocating.
 */
export function resetTokenRange(target: ITokenRange): void {
  target.start = 0;
  target.end = 0;
  target.line = 1;
  target.column = 1;
}

/**
 * Matches an exact string `literal` at the current scanner position.
 * On match, advances the scanner, writes `[start, end)` into `out` (if provided), and returns `true`.
 */
export function scanTag(
  scanner: IBaseScanner,
  literal: string,
  out?: ITokenRange
): boolean {
  const start = scanner.offset;
  const line = scanner.line;
  const column = scanner.column;

  if (!scanner.eatString(literal)) {
    return false;
  }

  if (out !== undefined) {
    out.start = start;
    out.end = scanner.offset;
    out.line = line;
    out.column = column;
  }
  return true;
}

/**
 * Consumes consecutive units matching `mask` in `table` (defaults to ASCII table).
 * If fewer than `minCount` units match, restores the scanner to its initial position and returns `false`.
 */
export function scanWhile(
  scanner: IBaseScanner,
  mask: number,
  out?: ITokenRange,
  table?: ICharTable,
  minCount = 1
): boolean {
  scanner.mark(SCRATCH_MARK);
  const count = scanner.eatWhile(mask, table);

  if (count < minCount) {
    if (count > 0) {
      scanner.restore(SCRATCH_MARK);
    }
    return false;
  }

  if (out !== undefined) {
    out.start = SCRATCH_MARK.offset;
    out.end = scanner.offset;
    out.line = SCRATCH_MARK.line;
    out.column = SCRATCH_MARK.column;
  }
  return true;
}

/**
 * Consumes units until `stopCode` is encountered.
 * Returns `false` (and restores cursor) if `stopCode` is not found before EOF.
 * Writes the inner span `[start, end)` before `stopCode` into `out` and optionally consumes `stopCode`.
 */
export function scanUntil(
  scanner: IBaseScanner,
  stopCode: number,
  out?: ITokenRange,
  consumeDelimiter = true
): boolean {
  scanner.mark(SCRATCH_MARK);
  scanner.eatUntil(stopCode);
  const contentEnd = scanner.offset;

  if (scanner.isEOF) {
    scanner.restore(SCRATCH_MARK);
    return false;
  }

  if (consumeDelimiter) {
    scanner.next();
  }

  if (out !== undefined) {
    out.start = SCRATCH_MARK.offset;
    out.end = contentEnd;
    out.line = SCRATCH_MARK.line;
    out.column = SCRATCH_MARK.column;
  }
  return true;
}

/**
 * Consumes units until a unit matching `stopMask` (or EOF) is reached.
 * Writes the consumed span `[start, end)` into `out` and returns the number of units consumed.
 */
export function scanUntilClass(
  scanner: IBaseScanner,
  stopMask: number,
  out?: ITokenRange,
  table?: ICharTable
): number {
  const start = scanner.offset;
  const line = scanner.line;
  const column = scanner.column;
  const count = scanner.eatUntilClass(stopMask, table);

  if (out !== undefined) {
    out.start = start;
    out.end = scanner.offset;
    out.line = line;
    out.column = column;
  }
  return count;
}

/**
 * Scans a delimited span enclosed by `openCode` and `closeCode` (for example `"` and `"`),
 * optionally honoring a single-unit `escapeCode` (such as `\` = `92`).
 * Writes the inner content range (excluding delimiters) into `out`.
 * On failure, restores the scanner to its starting position and returns `false`.
 */
export function scanDelimited(
  scanner: IBaseScanner,
  openCode: number,
  closeCode: number,
  out?: ITokenRange,
  escapeCode = -1
): boolean {
  if (scanner.peek() !== openCode) {
    return false;
  }

  scanner.mark(SCRATCH_MARK);
  scanner.next();

  const innerStart = scanner.offset;
  const innerLine = scanner.line;
  const innerColumn = scanner.column;

  while (!scanner.isEOF) {
    const code = scanner.peek();
    if (escapeCode >= 0 && code === escapeCode) {
      scanner.next();
      if (scanner.isEOF) {
        scanner.restore(SCRATCH_MARK);
        return false;
      }
      scanner.next();
      continue;
    }

    if (code === closeCode) {
      const innerEnd = scanner.offset;
      scanner.next();
      if (out !== undefined) {
        out.start = innerStart;
        out.end = innerEnd;
        out.line = innerLine;
        out.column = innerColumn;
      }
      return true;
    }

    scanner.next();
  }

  scanner.restore(SCRATCH_MARK);
  return false;
}

/**
 * Scans a span enclosed by multi-character `openLiteral` and `closeLiteral`
 * (for example `/*` and `*\/` or `{{` and `}}`).
 * Writes the inner content range into `out`.
 */
export function scanBetween(
  scanner: IBaseScanner,
  openLiteral: string,
  closeLiteral: string,
  out?: ITokenRange
): boolean {
  if (!scanner.startsWith(openLiteral)) {
    return false;
  }

  scanner.mark(SCRATCH_MARK);
  scanner.eatString(openLiteral);

  const innerStart = scanner.offset;
  const innerLine = scanner.line;
  const innerColumn = scanner.column;

  if (closeLiteral.length === 0) {
    if (out !== undefined) {
      out.start = innerStart;
      out.end = innerStart;
      out.line = innerLine;
      out.column = innerColumn;
    }
    return true;
  }

  const firstCloseCode = closeLiteral.charCodeAt(0);

  while (!scanner.isEOF) {
    scanner.eatUntil(firstCloseCode);
    if (scanner.isEOF) {
      break;
    }

    if (scanner.startsWith(closeLiteral)) {
      const innerEnd = scanner.offset;
      scanner.eatString(closeLiteral);
      if (out !== undefined) {
        out.start = innerStart;
        out.end = innerEnd;
        out.line = innerLine;
        out.column = innerColumn;
      }
      return true;
    }

    scanner.next();
  }

  scanner.restore(SCRATCH_MARK);
  return false;
}

/**
 * Repeatedly invokes `itemFn(scanner, itemIndex)` separated by `separatorCode`
 * without allocating an intermediate result array.
 * Returns the total number of parsed items.
 */
export function scanSeparated(
  scanner: IBaseScanner,
  separatorCode: number,
  itemFn: (scanner: IBaseScanner, index: number) => boolean,
  allowTrailing = false
): number {
  let count = 0;

  if (!itemFn(scanner, 0)) {
    return 0;
  }
  count = 1;

  while (scanner.eat(separatorCode)) {
    if (!itemFn(scanner, count)) {
      if (!allowTrailing) {
        scanner.fail('Expected item after separator');
      }
      break;
    }
    count++;
  }

  return count;
}
