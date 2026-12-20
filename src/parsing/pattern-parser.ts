// src/parsing/pattern-parser.ts

import { StdError } from '../errors';
import { ByteScanner } from './byte-scanner';
import { CharScanner } from './char-scanner';
import { scanDelimited } from './combinators';
import type {
  IBaseScanner,
  ICharTable,
  IPatternBuilder,
  IPatternCaptureDelimitedOptions,
  IPatternCaptureUntilOptions,
  IPatternCaptureWhileOptions,
  IPatternParser,
  IReadNumberOptions,
  IScannerMark,
  ITokenRange,
  PartialPatternFields,
} from './interfaces';
import { ASCII_TABLE } from './tables';

const MAX_SMI = 0x3fffffff;

const enum PatternOp {
  Literal = 0,
  OneOf = 1,
  CaptureOneOf = 2,
  SkipWhitespace = 3,
  SkipChars = 4,
  CaptureWhile = 5,
  CaptureUntilChar = 6,
  CaptureUntilMask = 7,
  CaptureDelimited = 8,
  CaptureInt = 9,
  CaptureFloat = 10,
  CaptureBool = 11,
  CaptureRest = 12,
  Custom = 13,
  Optional = 14,
  End = 15,
}

const FLAG_CONSUME_DELIM = 1 << 0;
const FLAG_ALLOW_EOF = 1 << 1;
const FLAG_INCLUDE_NEWLINES = 1 << 2;

/**
 * Monomorphic instruction descriptor compiled from {@link PatternBuilder}.
 * All fields are initialized in deterministic order for single V8 Hidden Class.
 */
interface IPatternInstruction {
  readonly op: PatternOp;
  readonly key: string;
  readonly text: string;
  readonly literals: readonly string[];
  readonly codeA: number;
  readonly codeB: number;
  readonly codeC: number;
  readonly mask: number;
  readonly min: number;
  readonly max: number;
  readonly flags: number;
  readonly table: ICharTable | undefined;
  readonly numOptions: IReadNumberOptions | undefined;
  readonly customFn: ((scanner: IBaseScanner) => unknown) | undefined;
  readonly subOps: readonly IPatternInstruction[];
  readonly subKeys: readonly string[];
}

function createInstruction(
  op: PatternOp,
  overrides: Partial<IPatternInstruction>
): IPatternInstruction {
  return {
    op,
    key: overrides.key ?? '',
    text: overrides.text ?? '',
    literals: overrides.literals ?? EMPTY_LITERALS,
    codeA: overrides.codeA ?? -1,
    codeB: overrides.codeB ?? -1,
    codeC: overrides.codeC ?? -1,
    mask: overrides.mask ?? 0,
    min: overrides.min ?? 0,
    max: overrides.max ?? MAX_SMI,
    flags: overrides.flags ?? 0,
    table: overrides.table,
    numOptions: overrides.numOptions,
    customFn: overrides.customFn,
    subOps: overrides.subOps ?? EMPTY_OPS,
    subKeys: overrides.subKeys ?? EMPTY_LITERALS,
  };
}

const EMPTY_LITERALS: readonly string[] = /*#__PURE__*/ Object.freeze([]);
const EMPTY_OPS: readonly IPatternInstruction[] = /*#__PURE__*/ Object.freeze([]);

function isCharTable(value: unknown): value is ICharTable {
  return (
    typeof value === 'object' &&
    value !== null &&
    'table' in value &&
    (value as { readonly table: unknown }).table instanceof Uint8Array
  );
}

function resolveSingleCode(value: string | number, name: string): number {
  if (typeof value === 'string') {
    if (value.length !== 1) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly option: string; readonly value: string }>(
        `Invalid ${name}: expected single character or code, got string of length ${value.length}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { option: name, value },
        }
      );
    }
    return value.charCodeAt(0);
  }
  if (typeof value === 'number' && (value | 0) === value && value >= 0 && value <= 0xffff) {
    return value;
  }
  throw new StdError<'ERR_INVALID_ARGUMENT', { readonly option: string; readonly value: unknown }>(
    `Invalid ${name}: expected single character or integer code in, got ${value}`,
    {
      code: 'ERR_INVALID_ARGUMENT',
      context: { option: name, value },
    }
  );
}

function validateNonEmptyKey(key: string): void {
  if (typeof key !== 'string' || key.length === 0) {
    throw new StdError<'ERR_INVALID_ARGUMENT', { readonly key: unknown }>(
      'Pattern capture key must be a non-empty string',
      {
        code: 'ERR_INVALID_ARGUMENT',
        context: { key },
      }
    );
  }
}

function normalizeLiterals(literals: readonly string[]): readonly string[] {
  if (literals.length === 0) {
    throw new StdError<'ERR_INVALID_ARGUMENT'>(
      'oneOf / captureOneOf requires at least one literal',
      { code: 'ERR_INVALID_ARGUMENT' }
    );
  }
  const copy = literals.slice();
  // Longest literals first so prefixes like 'http' do not shadow 'https'
  copy.sort((a, b) => b.length - a.length);
  return Object.freeze(copy);
}

function scanWhileBounded(
  scanner: IBaseScanner,
  mask: number,
  table: ICharTable | undefined,
  max: number
): number {
  if (max >= MAX_SMI) {
    return scanner.eatWhile(mask, table);
  }
  const tbl = table ?? ASCII_TABLE;
  let count = 0;
  while (count < max) {
    const code = scanner.peek();
    if (code < 0 || !tbl.has(code, mask)) {
      break;
    }
    scanner.next();
    count++;
  }
  return count;
}

function readBoolToken(scanner: IBaseScanner): boolean | undefined {
  const first = scanner.peek();
  if (first === 49) {
    // '1'
    scanner.next();
    return true;
  }
  if (first === 48) {
    // '0'
    scanner.next();
    return false;
  }
  if (scanner.eatString('true')) {
    return true;
  }
  if (scanner.eatString('false')) {
    return false;
  }
  return undefined;
}

/**
 * Fluent compile-time-typed builder for linear-time, ReDoS-safe pattern parsers.
 */
class PatternBuilder<TResult extends object = Record<never, never>>
  implements IPatternBuilder<TResult>
{
  private readonly _ops: IPatternInstruction[];
  private readonly _keys: string[];

  constructor() {
    this._ops = [];
    this._keys = [];
  }

  /** @internal */
  public _getOps(): readonly IPatternInstruction[] {
    return this._ops;
  }

  /** @internal */
  public _getKeys(): readonly string[] {
    return this._keys;
  }

  private _registerKey(key: string): void {
    validateNonEmptyKey(key);
    if (this._keys.indexOf(key) === -1) {
      this._keys.push(key);
    }
  }

  public literal(text: string): IPatternBuilder<TResult> {
    if (typeof text !== 'string' || text.length === 0) {
      throw new StdError<'ERR_INVALID_ARGUMENT'>(
        'Pattern literal must be a non-empty string',
        { code: 'ERR_INVALID_ARGUMENT' }
      );
    }
    this._ops.push(createInstruction(PatternOp.Literal, { text }));
    return this;
  }

  public oneOf(literals: readonly string[]): IPatternBuilder<TResult> {
    const normalized = normalizeLiterals(literals);
    this._ops.push(createInstruction(PatternOp.OneOf, { literals: normalized }));
    return this;
  }

  public captureOneOf<TKey extends string, TLiteral extends string>(
    key: TKey,
    literals: readonly TLiteral[]
  ): IPatternBuilder<TResult & { readonly [K in TKey]: TLiteral }> {
    this._registerKey(key);
    const normalized = normalizeLiterals(literals);
    this._ops.push(
      createInstruction(PatternOp.CaptureOneOf, {
        key,
        literals: normalized,
      })
    );
    return this as unknown as IPatternBuilder<TResult & { readonly [K in TKey]: TLiteral }>;
  }

  public skipWhitespace(includeNewlines = false): IPatternBuilder<TResult> {
    this._ops.push(
      createInstruction(PatternOp.SkipWhitespace, {
        flags: includeNewlines ? FLAG_INCLUDE_NEWLINES : 0,
      })
    );
    return this;
  }

  public skipChars(mask: number, table?: ICharTable): IPatternBuilder<TResult> {
    this._ops.push(createInstruction(PatternOp.SkipChars, { mask, table }));
    return this;
  }

  public captureWhile<TKey extends string>(
    key: TKey,
    mask: number,
    options?: IPatternCaptureWhileOptions
  ): IPatternBuilder<TResult & { readonly [K in TKey]: string }> {
    this._registerKey(key);
    const min = options?.min ?? 1;
    const max = options?.max ?? MAX_SMI;
    if ((min | 0) !== min || min < 0 || max < min) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly min: number; readonly max: number }>(
        `Invalid captureWhile bounds: min=${min}, max=${max}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { min, max },
        }
      );
    }
    this._ops.push(
      createInstruction(PatternOp.CaptureWhile, {
        key,
        mask,
        min,
        max,
        table: options?.table,
      })
    );
    return this as unknown as IPatternBuilder<TResult & { readonly [K in TKey]: string }>;
  }

  public captureUntil<TKey extends string>(
    key: TKey,
    stop: string | number | ICharTable,
    options?: IPatternCaptureUntilOptions
  ): IPatternBuilder<TResult & { readonly [K in TKey]: string }> {
    this._registerKey(key);
    const min = options?.min ?? 0;
    if ((min | 0) !== min || min < 0) {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly min: number }>(
        `Invalid captureUntil min length: ${min}`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { min },
        }
      );
    }

    let flags = 0;
    if (options?.consumeDelimiter === true) {
      flags |= FLAG_CONSUME_DELIM;
    }
    if (options?.allowEOF === true) {
      flags |= FLAG_ALLOW_EOF;
    }

    if (typeof stop === 'string') {
      const codeA = resolveSingleCode(stop, 'stop');
      this._ops.push(
        createInstruction(PatternOp.CaptureUntilChar, {
          key,
          codeA,
          min,
          flags,
        })
      );
    } else if (isCharTable(stop)) {
      // Any bit set in custom stop table triggers stop (mask = 0xff)
      this._ops.push(
        createInstruction(PatternOp.CaptureUntilMask, {
          key,
          mask: 0xff,
          min,
          flags,
          table: stop,
        })
      );
    } else if (typeof stop === 'number' && (stop | 0) === stop && stop > 0) {
      this._ops.push(
        createInstruction(PatternOp.CaptureUntilMask, {
          key,
          mask: stop,
          min,
          flags,
          table: options?.table,
        })
      );
    } else {
      throw new StdError<'ERR_INVALID_ARGUMENT', { readonly stop: unknown }>(
        `Invalid captureUntil stop condition: expected single char, CharClass bitmask, or ICharTable`,
        {
          code: 'ERR_INVALID_ARGUMENT',
          context: { stop },
        }
      );
    }

    return this as unknown as IPatternBuilder<TResult & { readonly [K in TKey]: string }>;
  }

  public captureDelimited<TKey extends string>(
    key: TKey,
    openChar: string | number,
    closeChar: string | number,
    options?: IPatternCaptureDelimitedOptions
  ): IPatternBuilder<TResult & { readonly [K in TKey]: string }> {
    this._registerKey(key);
    const codeA = resolveSingleCode(openChar, 'openChar');
    const codeB = resolveSingleCode(closeChar, 'closeChar');
    const codeC = options?.escape !== undefined ? resolveSingleCode(options.escape, 'escape') : -1;

    this._ops.push(
      createInstruction(PatternOp.CaptureDelimited, {
        key,
        codeA,
        codeB,
        codeC,
      })
    );
    return this as unknown as IPatternBuilder<TResult & { readonly [K in TKey]: string }>;
  }

  public captureInt<TKey extends string>(
    key: TKey,
    options?: IReadNumberOptions
  ): IPatternBuilder<TResult & { readonly [K in TKey]: number }> {
    this._registerKey(key);
    this._ops.push(createInstruction(PatternOp.CaptureInt, { key, numOptions: options }));
    return this as unknown as IPatternBuilder<TResult & { readonly [K in TKey]: number }>;
  }

  public captureFloat<TKey extends string>(
    key: TKey,
    options?: IReadNumberOptions
  ): IPatternBuilder<TResult & { readonly [K in TKey]: number }> {
    this._registerKey(key);
    this._ops.push(createInstruction(PatternOp.CaptureFloat, { key, numOptions: options }));
    return this as unknown as IPatternBuilder<TResult & { readonly [K in TKey]: number }>;
  }

  public captureBool<TKey extends string>(
    key: TKey
  ): IPatternBuilder<TResult & { readonly [K in TKey]: boolean }> {
    this._registerKey(key);
    this._ops.push(createInstruction(PatternOp.CaptureBool, { key }));
    return this as unknown as IPatternBuilder<TResult & { readonly [K in TKey]: boolean }>;
  }

  public captureRest<TKey extends string>(
    key: TKey
  ): IPatternBuilder<TResult & { readonly [K in TKey]: string }> {
    this._registerKey(key);
    this._ops.push(createInstruction(PatternOp.CaptureRest, { key }));
    return this as unknown as IPatternBuilder<TResult & { readonly [K in TKey]: string }>;
  }

  public custom<TKey extends string, TValue>(
    key: TKey,
    scanFn: (scanner: IBaseScanner) => TValue | undefined
  ): IPatternBuilder<TResult & { readonly [K in TKey]: TValue }> {
    this._registerKey(key);
    if (typeof scanFn !== 'function') {
      throw new StdError<'ERR_INVALID_ARGUMENT'>(
        'Pattern custom step requires a scanner function',
        { code: 'ERR_INVALID_ARGUMENT' }
      );
    }
    this._ops.push(
      createInstruction(PatternOp.Custom, {
        key,
        customFn: scanFn as (scanner: IBaseScanner) => unknown,
      })
    );
    return this as unknown as IPatternBuilder<TResult & { readonly [K in TKey]: TValue }>;
  }

  public optional<TSub extends object>(
    buildSubPattern: (builder: IPatternBuilder<Record<never, never>>) => IPatternBuilder<TSub>
  ): IPatternBuilder<TResult & PartialPatternFields<TSub>> {
    const subBuilder = new PatternBuilder<Record<never, never>>();
    const built = buildSubPattern(subBuilder) as unknown as PatternBuilder<TSub>;
    const subOps = built._getOps().slice();
    const subKeys = built._getKeys().slice();
    for (let i = 0; i < subKeys.length; i++) {
      this._registerKey(subKeys[i]);
    }
    this._ops.push(
      createInstruction(PatternOp.Optional, {
        subOps: Object.freeze(subOps),
        subKeys: Object.freeze(subKeys),
      })
    );
    return this as unknown as IPatternBuilder<TResult & PartialPatternFields<TSub>>;
  }

  public end(): IPatternBuilder<TResult> {
    this._ops.push(createInstruction(PatternOp.End, {}));
    return this;
  }

  public compile(): IPatternParser<TResult> {
    return new CompiledPatternParser<TResult>(this._ops.slice(), this._keys.slice());
  }
}

const EXEC_OK = 0;
const EXEC_MISMATCH = 1;

/**
 * Compiled, monomorphic, linear-time pattern parser (O(N), zero-RegExp, zero-ReDoS).
 * Executes a flat instruction array over a reusable {@link CharScanner} or {@link ByteScanner}
 * without backtracking across committed steps.
 */
class CompiledPatternParser<TResult extends object>
  implements IPatternParser<TResult>
{
  private readonly _ops: readonly IPatternInstruction[];
  private readonly _keys: readonly string[];
  private readonly _charScanner: CharScanner;
  private readonly _byteScanner: ByteScanner;
  private readonly _scratchRange: ITokenRange;
  private readonly _markPool: IScannerMark[];
  private _markDepth: number;

  constructor(ops: readonly IPatternInstruction[], keys: readonly string[]) {
    this._ops = ops;
    this._keys = keys;
    this._charScanner = new CharScanner();
    this._byteScanner = new ByteScanner();
    this._scratchRange = { start: 0, end: 0, line: 1, column: 1 };
    this._markPool = [];
    this._markDepth = 0;
  }

  public createResult(): TResult {
    const obj: Record<string, unknown> = {};
    const keys = this._keys;
    for (let i = 0; i < keys.length; i++) {
      obj[keys[i]] = undefined;
    }
    return obj as TResult;
  }

  public parse(source: string | Uint8Array, out?: TResult): TResult {
    const target = (out ?? this.createResult()) as Record<string, unknown>;
    this._resetTargetFields(target);

    const scanner: IBaseScanner = typeof source === 'string'
      ? this._charScanner.reset(source)
      : this._byteScanner.reset(source);

    this._markDepth = 0;
    this._executeOps(scanner, this._ops, target, true);
    return target as TResult;
  }

  public tryParse(source: string | Uint8Array, out?: TResult): TResult | null {
    const target = (out ?? this.createResult()) as Record<string, unknown>;
    this._resetTargetFields(target);

    const scanner: IBaseScanner = typeof source === 'string'
      ? this._charScanner.reset(source)
      : this._byteScanner.reset(source);

    this._markDepth = 0;
    const status = this._executeOps(scanner, this._ops, target, false);
    return status === EXEC_OK ? (target as TResult) : null;
  }

  private _resetTargetFields(target: Record<string, unknown>): void {
    const keys = this._keys;
    for (let i = 0; i < keys.length; i++) {
      target[keys[i]] = undefined;
    }
  }

  private _acquireMark(): IScannerMark {
    const depth = this._markDepth;
    this._markDepth = (depth + 1) | 0;
    const pool = this._markPool;
    if (depth < pool.length) {
      return pool[depth];
    }
    const mark: IScannerMark = { offset: 0, line: 1, column: 1 };
    pool.push(mark);
    return mark;
  }

  private _releaseMark(): void {
    if (this._markDepth > 0) {
      this._markDepth = (this._markDepth - 1) | 0;
    }
  }


  private _executeOps(
    scanner: IBaseScanner,
    ops: readonly IPatternInstruction[],
    target: Record<string, unknown>,
    throwOnError: boolean
  ): number {
    for (let i = 0; i < ops.length; i++) {
      const instr = ops[i];

      switch (instr.op) {
        case PatternOp.Literal: {
          if (!scanner.eatString(instr.text)) {
            if (throwOnError) {
              scanner.fail(`Expected literal "${instr.text}"`, `"${instr.text}"`);
            }
            return EXEC_MISMATCH;
          }
          break;
        }

        case PatternOp.OneOf: {
          const literals = instr.literals;
          let matched = false;
          for (let j = 0; j < literals.length; j++) {
            if (scanner.eatString(literals[j])) {
              matched = true;
              break;
            }
          }
          if (!matched) {
            if (throwOnError) {
              scanner.fail('Input did not match any expected literal', literals.join(' | '));
            }
            return EXEC_MISMATCH;
          }
          break;
        }

        case PatternOp.CaptureOneOf: {
          const literals = instr.literals;
          let matchedLiteral: string | null = null;
          for (let j = 0; j < literals.length; j++) {
            const lit = literals[j];
            if (scanner.eatString(lit)) {
              matchedLiteral = lit;
              break;
            }
          }
          if (matchedLiteral === null) {
            if (throwOnError) {
              scanner.fail(
                `Failed to capture "${instr.key}": no expected literal matched`,
                literals.join(' | ')
              );
            }
            return EXEC_MISMATCH;
          }
          target[instr.key] = matchedLiteral;
          break;
        }

        case PatternOp.SkipWhitespace: {
          const includeNewlines = (instr.flags & FLAG_INCLUDE_NEWLINES) !== 0;
          scanner.skipWhitespace(includeNewlines);
          break;
        }

        case PatternOp.SkipChars: {
          scanner.eatWhile(instr.mask, instr.table);
          break;
        }

        case PatternOp.CaptureWhile: {
          const start = scanner.offset;
          const count = scanWhileBounded(scanner, instr.mask, instr.table, instr.max);
          if (count < instr.min) {
            if (throwOnError) {
              scanner.fail(
                `Expected at least ${instr.min} matching character(s) for "${instr.key}"`,
                `>= ${instr.min} matching unit(s)`
              );
            }
            return EXEC_MISMATCH;
          }
          target[instr.key] = scanner.slice(start, scanner.offset);
          break;
        }

        case PatternOp.CaptureUntilChar: {
          const start = scanner.offset;
          const count = scanner.eatUntil(instr.codeA);
          const contentEnd = scanner.offset;
          const allowEOF = (instr.flags & FLAG_ALLOW_EOF) !== 0;

          if (scanner.isEOF && !allowEOF) {
            if (throwOnError) {
              scanner.fail(
                `Expected delimiter '${String.fromCharCode(instr.codeA)}' while capturing "${instr.key}"`,
                `'${String.fromCharCode(instr.codeA)}'`
              );
            }
            return EXEC_MISMATCH;
          }

          if (count < instr.min) {
            if (throwOnError) {
              scanner.fail(
                `Expected at least ${instr.min} character(s) before delimiter for "${instr.key}"`,
                `>= ${instr.min} unit(s)`,
                start
              );
            }
            return EXEC_MISMATCH;
          }

          if (!scanner.isEOF && (instr.flags & FLAG_CONSUME_DELIM) !== 0) {
            scanner.next();
          }

          target[instr.key] = scanner.slice(start, contentEnd);
          break;
        }

        case PatternOp.CaptureUntilMask: {
          const start = scanner.offset;
          const count = scanner.eatUntilClass(instr.mask, instr.table);
          const contentEnd = scanner.offset;
          const allowEOF = (instr.flags & FLAG_ALLOW_EOF) !== 0;

          if (scanner.isEOF && !allowEOF) {
            if (throwOnError) {
              scanner.fail(
                `Expected stop delimiter while capturing "${instr.key}"`,
                'stop delimiter'
              );
            }
            return EXEC_MISMATCH;
          }

          if (count < instr.min) {
            if (throwOnError) {
              scanner.fail(
                `Expected at least ${instr.min} character(s) before stop class for "${instr.key}"`,
                `>= ${instr.min} unit(s)`,
                start
              );
            }
            return EXEC_MISMATCH;
          }

          if (!scanner.isEOF && (instr.flags & FLAG_CONSUME_DELIM) !== 0) {
            scanner.next();
          }

          target[instr.key] = scanner.slice(start, contentEnd);
          break;
        }

        case PatternOp.CaptureDelimited: {
          const range = this._scratchRange;
          if (!scanDelimited(scanner, instr.codeA, instr.codeB, range, instr.codeC)) {
            if (throwOnError) {
              scanner.fail(
                `Failed to match delimited section '${String.fromCharCode(instr.codeA)}...${String.fromCharCode(instr.codeB)}' for "${instr.key}"`,
                `'${String.fromCharCode(instr.codeA)}...${String.fromCharCode(instr.codeB)}'`
              );
            }
            return EXEC_MISMATCH;
          }
          target[instr.key] = scanner.slice(range.start, range.end);
          break;
        }

        case PatternOp.CaptureInt: {
          const val = scanner.readInt(instr.numOptions);
          if (Number.isNaN(val)) {
            if (throwOnError) {
              scanner.fail(`Expected integer for "${instr.key}"`, 'integer');
            }
            return EXEC_MISMATCH;
          }
          target[instr.key] = val;
          break;
        }

        case PatternOp.CaptureFloat: {
          const val = scanner.readFloat(instr.numOptions);
          if (Number.isNaN(val)) {
            if (throwOnError) {
              scanner.fail(`Expected floating-point number for "${instr.key}"`, 'number');
            }
            return EXEC_MISMATCH;
          }
          target[instr.key] = val;
          break;
        }

        case PatternOp.CaptureBool: {
          const val = readBoolToken(scanner);
          if (val === undefined) {
            if (throwOnError) {
              scanner.fail(
                `Expected boolean ("true" | "false" | "1" | "0") for "${instr.key}"`,
                'boolean'
              );
            }
            return EXEC_MISMATCH;
          }
          target[instr.key] = val;
          break;
        }


        case PatternOp.CaptureRest: {
          const start = scanner.offset;
          const end = scanner.length;
          if (start < end) {
            scanner.skip(end - start);
          }
          target[instr.key] = scanner.slice(start, end);
          break;
        }

        case PatternOp.Custom: {
          const customFn = instr.customFn!;
          const val = customFn(scanner);
          if (val === undefined) {
            if (throwOnError) {
              scanner.fail(`Custom pattern step "${instr.key}" did not match`);
            }
            return EXEC_MISMATCH;
          }
          target[instr.key] = val;
          break;
        }

        case PatternOp.Optional: {
          const mark = this._acquireMark();
          scanner.mark(mark);
          const subStatus = this._executeOps(scanner, instr.subOps, target, false);
          if (subStatus !== EXEC_OK) {
            scanner.restore(mark);
            const subKeys = instr.subKeys;
            for (let k = 0; k < subKeys.length; k++) {
              target[subKeys[k]] = undefined;
            }
          }
          this._releaseMark();
          break;
        }

        case PatternOp.End: {
          if (!scanner.isEOF) {
            if (throwOnError) {
              scanner.fail('Expected end of input', 'EOF');
            }
            return EXEC_MISMATCH;
          }
          break;
        }
      }
    }

    return EXEC_OK;
  }
}

/**
 * Creates a fluent, compile-time-typed builder for linear-time, ReDoS-safe pattern parsers.
 */
export function createPatternParser(): IPatternBuilder<Record<never, never>> {
  return new PatternBuilder<Record<never, never>>();
}
