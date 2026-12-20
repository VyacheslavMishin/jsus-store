// src/parsing/interfaces.ts

import type { IForwardIterator } from '../core';
import type { IStdError } from '../errors';

// ============================================================================
// 1. Character Classification (256-byte Lookup Tables)
// ============================================================================

/**
 * Bitmask flags for fast branchless ASCII/byte classification via {@link ICharTable}.
 * Stored in a 256-byte `Uint8Array` (up to 8 distinct character classes per table).
 */
export const enum CharClass {
  None = 0,
  /** Horizontal whitespace: space (`0x20`) and horizontal tab (`0x09`). */
  Whitespace = 1 << 0,
  /** Line break characters: `\n` (`0x0A`) and `\r` (`0x0D`). */
  Newline = 1 << 1,
  /** ASCII decimal digits `'0'..'9'` (`0x30..0x39`). */
  Digit = 1 << 2,
  /** ASCII hexadecimal digits `'0'..'9'`, `'A'..'F'`, `'a'..'f'`. */
  HexDigit = 1 << 3,
  /** ASCII Latin letters `'A'..'Z'`, `'a'..'z'`. */
  Alpha = 1 << 4,
  /** ASCII alphanumeric (`Alpha | Digit`). */
  AlphaNum = (1 << 4) | (1 << 2),
  /** ASCII control characters (`0x00..0x1F` and `0x7F`). */
  Control = 1 << 5,
  /** Printable ASCII characters (`0x20..0x7E`). */
  Printable = 1 << 6,
  /** User-defined custom bit flag available in custom {@link ICharTable} instances. */
  Custom = 1 << 7,
}

/**
 * 256-entry lookup table mapping byte / ASCII code units (`0..255`) to {@link CharClass} bitmasks.
 */
export interface ICharTable {
  /**
   * Underlying 256-byte bitmask array (`Uint8Array(256)`).
   */
  readonly table: Uint8Array;

  /**
   * Returns `true` if `code` (`0..255`) matches at least one bit in `mask`.
   * Out-of-range code units (`>= 256`) safely return `false`.
   */
  has(code: number, mask: number): boolean;

  /**
   * Returns the raw bitmask stored for `code` (`0` if `code >= 256`).
   */
  flags(code: number): number;
}

// ============================================================================
// 2. Zero-Allocation Cursors, Marks & Token Ranges
// ============================================================================

/**
 * Mutable snapshot of a scanner's cursor position used for zero-allocation backtracking.
 * Pass a pre-allocated mark object into `scanner.mark(out)` and `scanner.restore(mark)`.
 */
export interface IScannerMark {
  /** Zero-based code-unit or byte offset from the start of the input. */
  offset: number;
  /** One-based line number (`>= 1`). */
  line: number;
  /** One-based column number within the current line (`>= 1`). */
  column: number;
}

/**
 * Mutable half-open span `[start, end)` representing a scanned token without allocating substrings.
 * Reused across combinator and scanner calls.
 */
export interface ITokenRange {
  /** Inclusive start offset in the underlying input. */
  start: number;
  /** Exclusive end offset in the underlying input. */
  end: number;
  /** One-based line number where the token begins. */
  line: number;
  /** One-based column number where the token begins. */
  column: number;
}

/**
 * Options for reading numeric literals directly from scanner code units / bytes.
 */
export interface IReadNumberOptions {
  /**
   * Allow leading `+` or `-` sign.
   * @default true
   */
  readonly allowSign?: boolean;
  /**
   * Allow scientific notation (`e` / `E` with optional `+` / `-` exponent) in floats.
   * @default true
   */
  readonly allowExponent?: boolean;
  /**
   * Base radix for integer parsing (`2..36`).
   * @default 10
   */
  readonly radix?: number;
}

/**
 * Base monomorphic cursor contract shared by {@link ICharScanner} and {@link IByteScanner}.
 */
export interface IBaseScanner {
  /** Total length of the underlying source (UTF-16 code units or bytes). */
  readonly length: number;
  /** Current zero-based cursor offset (`0 <= offset <= length`). */
  readonly offset: number;
  /** Number of unread units remaining (`length - offset`). */
  readonly remaining: number;
  /** Current one-based line number (`>= 1`). */
  readonly line: number;
  /** Current one-based column number (`>= 1`). */
  readonly column: number;
  /** `true` when `offset >= length`. */
  readonly isEOF: boolean;

  /** Returns the code unit / byte at the current `offset`, or `-1` at EOF. */
  peek(): number;

  /** Returns the code unit / byte at `offset + lookahead`, or `-1` if out of bounds. */
  peekAt(lookahead: number): number;

  /**
   * Consumes and returns the current code unit / byte, advancing `offset`, `line`, and `column`.
   * Returns `-1` at EOF.
   */
  next(): number;

  /**
   * Advances the cursor by `count` units (clamped to `length`), updating `line` and `column`.
   * Returns the actual number of units skipped.
   */
  skip(count?: number): number;

  /** Consumes the current unit if it equals `expectedCode` (`0..65535` or `0..255`). */
  eat(expectedCode: number): boolean;

  /** Consumes the current unit if it matches `mask` in `table` (defaults to built-in ASCII table). */
  eatClass(mask: number, table?: ICharTable): boolean;

  /** Consumes consecutive units matching `mask` in `table` and returns the count consumed. */
  eatWhile(mask: number, table?: ICharTable): number;

  /**
   * Consumes consecutive units until a unit matching `stopMask` (or EOF) is reached.
   * Returns the count consumed.
   */
  eatUntilClass(stopMask: number, table?: ICharTable): number;

  /**
   * Consumes consecutive units until `stopCode` (or EOF) is reached.
   * Returns the count consumed (`stopCode` itself is not consumed).
   */
  eatUntil(stopCode: number): number;

  /**
   * Skips horizontal whitespace (`CharClass.Whitespace`, or `Whitespace | Newline` when `includeNewlines` is `true`).
   * Returns the count skipped.
   */
  skipWhitespace(includeNewlines?: boolean): number;

  /** Checks whether the input at `offset` starts with the literal `expected` without advancing. */
  startsWith(expected: string): boolean;

  /** Consumes `expected` if it matches at `offset`, advancing `offset`, `line`, and `column`. */
  eatString(expected: string): boolean;

  /**
   * Parses an integer directly from the current cursor position without allocating substrings.
   * Returns `NaN` (and does not advance the cursor) if no valid digits are present.
   */
  readInt(options?: IReadNumberOptions): number;

  /**
   * Parses a floating-point number directly from the current cursor position without allocating substrings.
   * Returns `NaN` (and does not advance the cursor) if no valid number is present.
   */
  readFloat(options?: IReadNumberOptions): number;

  /** Saves the current cursor position into `out` (or allocates a new {@link IScannerMark} if omitted). */
  mark(out?: IScannerMark): IScannerMark;

  /** Restores the cursor position from a previously captured {@link IScannerMark}. */
  restore(mark: IScannerMark): void;

  /** Materializes a substring for the half-open range `[start, end)`. */
  slice(start: number, end: number): string;

  /** Compares the slice `[start, end)` against `expected` without allocating a substring. */
  sliceEquals(start: number, end: number, expected: string): boolean;

  /** Throws a structured {@link IParseError} anchored at the current cursor position (or `atOffset`). */
  fail(message: string, expected?: string, atOffset?: number): never;
}

/**
 * Single-pass UTF-16 string cursor scanner (`charCodeAt`).
 */
export interface ICharScanner extends IBaseScanner {
  /** Underlying string source. */
  readonly source: string;

  /** Rebinds the scanner to a new `source` string (or rewinds the existing one) with zero allocations. */
  reset(source?: string): this;
}

/**
 * Single-pass UTF-8 / binary `Uint8Array` cursor scanner.
 */
export interface IByteScanner extends IBaseScanner {
  /** Underlying byte buffer source. */
  readonly source: Uint8Array;

  /** Rebinds the scanner to a new `Uint8Array` buffer (or rewinds the existing one) with zero allocations. */
  reset(source?: Uint8Array): this;

  /** Returns a zero-copy `Uint8Array` view (`subarray`) for the byte range `[start, end)`. */
  subarray(start: number, end: number): Uint8Array;

  /**
   * Decodes and consumes a single UTF-8 Unicode code point (`0x0000..0x10FFFF`) at the current offset.
   * Returns `-1` at EOF or throws {@link IParseError} on malformed UTF-8 sequences.
   */
  nextUtf8CodePoint(): number;
}

// ============================================================================
// 3. UTF-8 Incremental DFA Codec (RFC 3629)
// ============================================================================

/**
 * Result status of feeding a byte into {@link IUtf8DecoderState}.
 */
export const enum Utf8DecodeStatus {
  /** Valid Unicode code point completed (`state.codePoint` is ready). */
  Accept = 0,
  /** Multi-byte UTF-8 sequence in progress; more continuation bytes required. */
  Continue = 1,
  /** Invalid UTF-8 byte sequence encountered. */
  Error = 2,
}

/**
 * Mutable state container for streaming / chunk-boundary-safe UTF-8 DFA decoding.
 */
export interface IUtf8DecoderState {
  /** Internal DFA state (`0` = ground state). */
  state: number;
  /** Accumulated Unicode code point (`0x0000..0x10FFFF`) valid when status is `Accept`. */
  codePoint: number;
}
// src/parsing/interfaces.ts (Part 2 / 2)

// ============================================================================
// 4. Structured Parse Errors
// ============================================================================

/**
 * Machine-readable error code for all syntax and format errors in `src/parsing`.
 */
export type ParseErrorCode = 'ERR_PARSE';

/**
 * Diagnostic metadata attached to {@link IParseError}.
 */
export interface IParseErrorContext {
  /** Zero-based offset in the input where parsing failed. */
  readonly offset: number;
  /** One-based line number where parsing failed. */
  readonly line: number;
  /** One-based column number where parsing failed. */
  readonly column: number;
  /** Human-readable description of the expected token or construct, if available. */
  readonly expected?: string;
  /** Actual token or character encountered at the error offset, if available. */
  readonly actual?: string;
  /** Formatted source excerpt with a caret pointer (`^`) highlighting the failure location. */
  readonly snippet?: string;
}

/**
 * Standardized parse error carrying exact source coordinates and a formatted diagnostic snippet.
 */
export interface IParseError extends IStdError<ParseErrorCode, IParseErrorContext> {
  readonly name: 'ParseError';
  readonly code: ParseErrorCode;
  readonly offset: number;
  readonly line: number;
  readonly column: number;
  readonly expected?: string;
  readonly actual?: string;
  readonly snippet?: string;
}

// ============================================================================
// 5. Streaming & Format Parsers (Phase 2 Contracts)
// ============================================================================

/**
 * Shared options for streaming and record-oriented parsers.
 */
export interface IStreamParserOptions {
  /**
   * Maximum allowed size (in characters or bytes) for a single line or record
   * before throwing `ParseError` to prevent unbounded memory growth.
   * @default 1_048_576 (1 MiB)
   */
  readonly maxRecordLength?: number;
}

/**
 * Options for {@link ILineSplitter}.
 */
export interface ILineSplitterOptions extends IStreamParserOptions {
  /**
   * Skip empty lines (`""`).
   * @default false
   */
  readonly skipEmpty?: boolean;

  /**
   * Retain trailing `\r` or `\n` line terminators in yielded lines.
   * @default false
   */
  readonly keepNewline?: boolean;
}

/**
 * Single-pass line splitter supporting both synchronous `IForwardIterator<string>`
 * and incremental chunk feeding (`feed` / `flush`).
 */
export interface ILineSplitter extends IForwardIterator<string> {
  /** Current one-based line number of the last yielded line. */
  readonly lineNumber: number;

  /** Resets the splitter with an optional new `string | Uint8Array` source. */
  reset(source?: string | Uint8Array): this;

  /** Feeds an incremental chunk and invokes `onLine` for every complete line found. */
  feed(chunk: string | Uint8Array, onLine: (line: string, lineNumber: number) => void): void;

  /** Flushes any trailing unterminated line at EOF. */
  flush(onLine: (line: string, lineNumber: number) => void): void;
}

/**
 * Options for {@link INdjsonParser}.
 */
export interface INdjsonParserOptions<T = unknown> extends IStreamParserOptions {
  /**
   * Custom JSON reviver or parser function.
   * @default JSON.parse
   */
  readonly parse?: (rawLine: string, lineNumber: number) => T;

  /**
   * Skip blank/whitespace-only lines instead of throwing `ParseError`.
   * @default true
   */
  readonly skipEmpty?: boolean;
}

/**
 * Single-pass NDJSON / JSONL parser compatible with `IForwardIterator<T>`.
 */
export interface INdjsonParser<T = unknown> extends IForwardIterator<T> {
  /** One-based line number of the most recently parsed JSON record. */
  readonly lineNumber: number;

  /** Resets the parser with an optional new source. */
  reset(source?: string | Uint8Array): this;
}

/**
 * Reusable zero-allocation view over the current CSV record.
 * Field values are materialized lazily only when accessed.
 * @warning Do not retain references to `ICsvRowView` across `next()` steps; call `toArray()` to materialize.
 */
export interface ICsvRowView {
  /** One-based record index (`1` for the first data row). */
  readonly rowIndex: number;
  /** One-based starting line number of this record in the source. */
  readonly lineNumber: number;
  /** Number of columns in the current record. */
  readonly columnCount: number;

  /** Materializes and unescapes the field at `columnIndex` as a `string` (empty string if out of range). */
  get(columnIndex: number): string;

  /** Parses the field at `columnIndex` directly as an integer (`NaN` if invalid or out of range). */
  getInt(columnIndex: number): number;

  /** Parses the field at `columnIndex` directly as a float (`NaN` if invalid or out of range). */
  getFloat(columnIndex: number): number;

  /** Compares the unescaped field at `columnIndex` against `expected` without allocating a string. */
  equals(columnIndex: number, expected: string): boolean;

  /** Materializes all columns of the current row into a newly allocated `string[]`. */
  toArray(): string[];
}

/**
 * Options for {@link ICsvScanner}.
 */
export interface ICsvScannerOptions extends IStreamParserOptions {
  /**
   * Field delimiter character or ASCII byte code.
   * @default ',' (44)
   */
  readonly delimiter?: string | number;

  /**
   * Quote character or ASCII byte code.
   * @default '"' (34)
   */
  readonly quote?: string | number;

  /**
   * Treat the first non-empty record as header column names.
   * @default false
   */
  readonly hasHeader?: boolean;

  /**
   * Skip completely empty lines between records.
   * @default true
   */
  readonly skipEmptyLines?: boolean;

  /**
   * Trim unquoted leading/trailing horizontal whitespace around fields.
   * @default false
   */
  readonly trim?: boolean;
}

/**
 * RFC 4180 single-pass CSV/TSV scanner yielding a shared mutable {@link ICsvRowView}.
 */
export interface ICsvScanner extends IForwardIterator<ICsvRowView> {
  /** Parsed header column names when `hasHeader: true`, otherwise `null`. */
  readonly headers: readonly string[] | null;

  /** Shared mutable view of the current row. */
  readonly current: ICsvRowView;

  /** Resets the scanner with an optional new `string | Uint8Array` source. */
  reset(source?: string | Uint8Array): this;
}

/**
 * Reusable zero-allocation view over a single `key=value` entry in a query string.
 * @warning Do not retain references to `IQueryEntryView` across `next()` steps.
 */
export interface IQueryEntryView {
  /** Decoded parameter key (materialized lazily). */
  readonly key: string;
  /** Decoded parameter value (materialized lazily; `""` when `=` is absent). */
  readonly value: string;
  /** `true` if `=` was explicitly present in the entry (`a=` -> `true`, `a` -> `false`). */
  readonly hasValue: boolean;

  /** Compares the decoded key against `expected` without allocating when possible. */
  keyEquals(expected: string): boolean;

  /** Compares the decoded value against `expected` without allocating when possible. */
  valueEquals(expected: string): boolean;

  /** Parses the value directly as an integer (`NaN` if invalid). */
  valueInt(): number;

  /** Parses the value directly as a float (`NaN` if invalid). */
  valueFloat(): number;

  /**
   * Parses the value as a boolean (`"true"` / `"1"` -> `true`, `"false"` / `"0"` -> `false`,
   * `undefined` otherwise) without allocating strings.
   */
  valueBool(): boolean | undefined;
}

/**
 * Options for {@link IQueryParser}.
 */
export interface IQueryParserOptions {
  /**
   * Pair separator character or ASCII byte code.
   * @default '&' (38)
   */
  readonly separator?: string | number;

  /**
   * Key-value assignment character or ASCII byte code.
   * @default '=' (61)
   */
  readonly assignment?: string | number;

  /**
   * Decode `+` (`0x2B`) as space (`0x20`) per `application/x-www-form-urlencoded`.
   * @default true
   */
  readonly plusAsSpace?: boolean;

  /**
   * Stop scanning when `#` (`0x23`) fragment delimiter is encountered.
   * @default false
   */
  readonly stopAtHash?: boolean;

  /**
   * Maximum number of pairs allowed before throwing `ParseError`.
   * @default 1000
   */
  readonly maxParams?: number;
}

/**
 * Single-pass URL query / form-urlencoded scanner yielding a shared mutable {@link IQueryEntryView}.
 */
export interface IQueryParser extends IForwardIterator<IQueryEntryView> {
  /** Shared mutable view of the current key-value pair. */
  readonly current: IQueryEntryView;

  /** Resets the parser with an optional new `string | Uint8Array` source. */
  reset(source?: string | Uint8Array): this;

  /**
   * Materializes all remaining pairs into a plain object (`string` for unique keys,
   * `string[]` when a key appears multiple times).
   */
  toRecord(): Record<string, string | string[]>;
}

// ============================================================================
// 6. Declarative Linear-Time Pattern Parser (ReDoS-Safe DSL)
// ============================================================================

/**
 * Options for {@link IPatternBuilder.captureWhile}.
 */
export interface IPatternCaptureWhileOptions {
  /**
   * Custom character lookup table (defaults to built-in ASCII table).
   */
  readonly table?: ICharTable;

  /**
   * Minimum number of matching units required.
   * @default 1
   */
  readonly min?: number;

  /**
   * Maximum number of matching units to consume (`Infinity` / unbounded if omitted).
   */
  readonly max?: number;
}

/**
 * Options for {@link IPatternBuilder.captureUntil}.
 */
export interface IPatternCaptureUntilOptions {
  /**
   * Custom character lookup table when `stop` is a {@link CharClass} bitmask.
   */
  readonly table?: ICharTable;

  /**
   * Consume the stop delimiter after capturing the inner slice.
   * @default false
   */
  readonly consumeDelimiter?: boolean;

  /**
   * Succeed if EOF is reached before encountering `stop`.
   * @default false
   */
  readonly allowEOF?: boolean;

  /**
   * Minimum length required for the captured slice.
   * @default 0
   */
  readonly min?: number;
}

/**
 * Options for {@link IPatternBuilder.captureDelimited}.
 */
export interface IPatternCaptureDelimitedOptions {
  /**
   * Single-character escape code (e.g. `'\\'` = `92`) honored inside the delimited span.
   * @default -1 (disabled)
   */
  readonly escape?: string | number;
}

/**
 * Helper type making all properties in `T` optional (`| undefined`) when captured inside `.optional(...)`.
 */
export type PartialPatternFields<T extends Record<string, unknown>> = {
  readonly [K in keyof T]?: T[K] | undefined;
};
/**
 * Fluent compile-time-typed builder for linear-time, ReDoS-safe pattern parsers.
 */
export interface IPatternBuilder<TResult extends Record<string, unknown> = Record<never, never>> {
  /** Matches an exact string literal without capturing. */
  literal(text: string): IPatternBuilder<TResult>;

  /** Matches any one of the provided string literals (longest match first) without capturing. */
  oneOf(literals: readonly string[]): IPatternBuilder<TResult>;

  /** Matches any one of the provided string literals and captures the matched literal under `key`. */
  captureOneOf<TKey extends string, TLiteral extends string>(
    key: TKey,
    literals: readonly TLiteral[]
  ): IPatternBuilder<TResult & { readonly [K in TKey]: TLiteral }>;

  /** Skips zero or more horizontal whitespace characters (or newlines when `includeNewlines` is `true`). */
  skipWhitespace(includeNewlines?: boolean): IPatternBuilder<TResult>;

  /** Skips zero or more units matching `mask` in `table` without capturing. */
  skipChars(mask: number, table?: ICharTable): IPatternBuilder<TResult>;

  /** Captures consecutive units matching `mask` in `table` as a `string`. */
  captureWhile<TKey extends string>(
    key: TKey,
    mask: number,
    options?: IPatternCaptureWhileOptions
  ): IPatternBuilder<TResult & { readonly [K in TKey]: string }>;

  /**
   * Captures units until `stop` (a single character, a {@link CharClass} bitmask, or a stop {@link ICharTable})
   * is encountered.
   */
  captureUntil<TKey extends string>(
    key: TKey,
    stop: string | number | ICharTable,
    options?: IPatternCaptureUntilOptions
  ): IPatternBuilder<TResult & { readonly [K in TKey]: string }>;

  /** Captures the inner content enclosed by `openChar` and `closeChar` (e.g. `'"'` and `'"'`). */
  captureDelimited<TKey extends string>(
    key: TKey,
    openChar: string | number,
    closeChar: string | number,
    options?: IPatternCaptureDelimitedOptions
  ): IPatternBuilder<TResult & { readonly [K in TKey]: string }>;

  /** Captures an integer directly without intermediate substring allocations. */
  captureInt<TKey extends string>(
    key: TKey,
    options?: IReadNumberOptions
  ): IPatternBuilder<TResult & { readonly [K in TKey]: number }>;

  /** Captures a floating-point number directly without intermediate substring allocations. */
  captureFloat<TKey extends string>(
    key: TKey,
    options?: IReadNumberOptions
  ): IPatternBuilder<TResult & { readonly [K in TKey]: number }>;

  /** Captures a boolean token (`"true"`/`"1"` -> `true`, `"false"`/`"0"` -> `false`). */
  captureBool<TKey extends string>(
    key: TKey
  ): IPatternBuilder<TResult & { readonly [K in TKey]: boolean }>;

  /** Captures all remaining input up to EOF as a `string`. */
  captureRest<TKey extends string>(
    key: TKey
  ): IPatternBuilder<TResult & { readonly [K in TKey]: string }>;

  /**
   * Runs a custom zero-allocation scanner predicate/extractor under `key`.
   * Returning `undefined` signals a match failure.
   */
  custom<TKey extends string, TValue>(
    key: TKey,
    scanFn: (scanner: IBaseScanner) => TValue | undefined
  ): IPatternBuilder<TResult & { readonly [K in TKey]: TValue }>;

  /**
   * Executes an optional sub-pattern. If the sub-pattern fails, the scanner cursor
   * rewinds cleanly and all fields declared inside the sub-pattern remain `undefined`.
   */
  optional<TSub extends Record<string, unknown>>(
    buildSubPattern: (builder: IPatternBuilder<Record<never, never>>) => IPatternBuilder<TSub>
  ): IPatternBuilder<TResult & PartialPatternFields<TSub>>;

  /** Asserts that the scanner has reached EOF. */
  end(): IPatternBuilder<TResult>;

  /** Compiles the builder into a reusable, monomorphic {@link IPatternParser}. */
  compile(): IPatternParser<TResult>;
}

/**
 * Compiled linear-time pattern parser (O(N), zero-RegExp, zero-ReDoS).
 */
export interface IPatternParser<TResult extends Record<string, unknown>> {
  /**
   * Allocates a monomorphic result template with all declared keys initialized to `undefined`.
   * Pass the returned object to `parse(source, out)` / `tryParse(source, out)` in hot loops
   * for zero-allocation parsing.
   */
  createResult(): TResult;

  /**
   * Parses `source` (`string` or `Uint8Array`), populating `out` (or a new result object)
   * and throwing {@link IParseError} on mismatch.
   */
  parse(source: string | Uint8Array, out?: TResult): TResult;

  /**
   * Non-throwing variant of {@link parse}. Returns the populated result object on match,
   * or `null` if the input does not match the pattern.
   */
  tryParse(source: string | Uint8Array, out?: TResult): TResult | null;
}
