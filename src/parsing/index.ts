// src/parsing/index.ts

export { CharClass, Utf8DecodeStatus } from './interfaces';
export type {
  IBaseScanner,
  IByteScanner,
  ICharScanner,
  ICharTable,
  ICsvRowView,
  ICsvScanner,
  ICsvScannerOptions,
  ILineSplitter,
  ILineSplitterOptions,
  INdjsonParser,
  INdjsonParserOptions,
  IParseError,
  IParseErrorContext,
  IPatternBuilder,
  IPatternCaptureDelimitedOptions,
  IPatternCaptureUntilOptions,
  IPatternCaptureWhileOptions,
  IPatternParser,
  IQueryEntryView,
  IQueryParser,
  IQueryParserOptions,
  IReadNumberOptions,
  IScannerMark,
  IStreamParserOptions,
  ITokenRange,
  IUtf8DecoderState,
  ParseErrorCode,
  PartialPatternFields,
} from './interfaces';

export { isParseError, ParseError } from './errors';
export type { ICreateParseErrorOptions } from './errors';

export { ASCII_TABLE, ASCII_TABLE_BYTES, CharTable, createCharTable } from './tables';
export type { ICharTableRule } from './tables';

export {
  createUtf8DecoderState,
  decodeUtf8Slice,
  isValidUtf8,
  resetUtf8DecoderState,
  stepUtf8Decoder,
  utf8SequenceLength,
} from './utf8';

export { CharScanner } from './char-scanner';
export { ByteScanner } from './byte-scanner';

export {
  createTokenRange,
  resetTokenRange,
  scanBetween,
  scanDelimited,
  scanSeparated,
  scanTag,
  scanUntil,
  scanUntilClass,
  scanWhile,
} from './combinators';

export { LineSplitter, splitLines } from './line-splitter';
export { NdjsonParser, parseNdjson } from './ndjson-parser';
export { CsvScanner, scanCsv } from './csv-scanner';
export { parseQuery, QueryParser } from './query-parser';
export { createPatternParser } from './pattern-parser';
