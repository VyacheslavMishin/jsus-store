// src/parsing/errors.ts

import { isStdError, StdError } from '../errors';
import type { IParseError, IParseErrorContext, ParseErrorCode } from './interfaces';

export interface ICreateParseErrorOptions {
  readonly offset: number;
  readonly line: number;
  readonly column: number;
  readonly expected?: string;
  readonly actual?: string;
  readonly snippet?: string;
  readonly cause?: unknown;
  readonly captureStack?: boolean;
}

/**
 * Standardized syntax/format error thrown by all scanners and parsers in `src/parsing`.
 */
export class ParseError
  extends StdError<ParseErrorCode, IParseErrorContext>
  implements IParseError
{
  public override readonly name = 'ParseError' as const;
  public override readonly code: ParseErrorCode = 'ERR_PARSE';
  public readonly offset: number;
  public readonly line: number;
  public readonly column: number;
  public readonly expected?: string;
  public readonly actual?: string;
  public readonly snippet?: string;

  constructor(message: string, options: ICreateParseErrorOptions) {
    const context: IParseErrorContext = {
      offset: options.offset,
      line: options.line,
      column: options.column,
      expected: options.expected,
      actual: options.actual,
      snippet: options.snippet,
    };

    super(message, {
      code: 'ERR_PARSE',
      context,
      cause: options.cause,
      captureStack: options.captureStack,
    });

    this.offset = options.offset;
    this.line = options.line;
    this.column = options.column;
    this.expected = options.expected;
    this.actual = options.actual;
    this.snippet = options.snippet;
  }
}

/**
 * Cross-realm type guard that narrows `error` to {@link ParseError}.
 */
export function isParseError(error: unknown): error is ParseError {
  return isStdError(error, 'ERR_PARSE') && error.name === 'ParseError';
}
