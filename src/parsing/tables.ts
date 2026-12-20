// src/parsing/tables.ts

import { StdError } from '../errors';
import { CharClass } from './interfaces';
import type { ICharTable } from './interfaces';

const TABLE_SIZE = 256;
const MAX_BYTE_VALUE = 255;
const BYTE_MASK = 0xff;

const CODE_TAB = 0x09;
const CODE_LF = 0x0a;
const CODE_CR = 0x0d;
const CODE_CONTROL_START = 0x00;
const CODE_CONTROL_END = 0x1f;
const CODE_SPACE = 0x20;
const CODE_PRINTABLE_END = 0x7e;
const CODE_DEL = 0x7f;

const CODE_DIGIT_0 = 0x30;
const CODE_DIGIT_9 = 0x39;

const CODE_UPPER_A = 0x41;
const CODE_UPPER_F = 0x46;
const CODE_UPPER_Z = 0x5a;

const CODE_LOWER_A = 0x61;
const CODE_LOWER_F = 0x66;
const CODE_LOWER_Z = 0x7a;

/**
 * Specification for populating bitmask flags in a 256-entry {@link CharTable}.
 */
export interface ICharTableRule {
  /** Bitmask flags (e.g. `CharClass.Custom`) to OR into matching entries. */
  readonly mask: number;
  /** Individual ASCII characters or code points (`0..255`) to include. */
  readonly chars?: string | readonly number[];
  /** Inclusive `[startCode, endCode]` ranges within `0..255` to include. */
  readonly ranges?: readonly (readonly [number, number])[];
}

/**
 * 256-entry branchless character classification lookup table backed by a `Uint8Array(256)`.
 */
export class CharTable implements ICharTable {
  /**
   * Brand marker for cross-realm structural recognition without `instanceof`.
   * @internal
   */
  readonly _isCharTable = true as const;

  public readonly table: Uint8Array;

  constructor(table?: Uint8Array) {
    if (table === undefined) {
      this.table = new Uint8Array(TABLE_SIZE);
    } else {
      if (table.length < TABLE_SIZE) {
        throw new StdError<'ERR_INVALID_ARGUMENT', { readonly length: number }>(
          `CharTable requires a Uint8Array of at least ${TABLE_SIZE} bytes, got ${table.length}`,
          {
            code: 'ERR_INVALID_ARGUMENT',
            context: { length: table.length },
          }
        );
      }
      this.table = table;
    }
  }

  /**
   * Returns `true` if `code` (`0..255`) matches at least one bit in `mask`.
   * Out-of-range code units (`>= 256` or `< 0`) safely return `false`.
   */
  public has(code: number, mask: number): boolean {
    return (code >>> 0) < TABLE_SIZE && (this.table[code] & mask) !== 0;
  }

  /**
   * Returns the raw bitmask stored for `code` (`0` if outside `0..255`).
   */
  public flags(code: number): number {
    return (code >>> 0) < TABLE_SIZE ? this.table[code] : 0;
  }
}

/**
 * Applies a sequence of {@link ICharTableRule} entries onto a 256-byte `Uint8Array`.
 */
function applyRules(target: Uint8Array, rules: readonly ICharTableRule[]): void {
  for (let r = 0; r < rules.length; r++) {
    const rule = rules[r];
    const mask = rule.mask & BYTE_MASK;
    if (mask === 0) {
      continue;
    }

    const chars = rule.chars;
    if (typeof chars === 'string') {
      for (let i = 0; i < chars.length; i++) {
        const code = chars.charCodeAt(i);
        if (code < TABLE_SIZE) {
          target[code] |= mask;
        }
      }
    } else if (chars !== undefined) {
      for (let i = 0; i < chars.length; i++) {
        const code = chars[i];
        if ((code >>> 0) < TABLE_SIZE) {
          target[code] |= mask;
        }
      }
    }

    const ranges = rule.ranges;
    if (ranges !== undefined) {
      for (let i = 0; i < ranges.length; i++) {
        const range = ranges[i];
        const start = range[0] < 0 ? 0 : range[0] | 0;
        const end = range[1] > MAX_BYTE_VALUE ? MAX_BYTE_VALUE : range[1] | 0;
        for (let code = start; code <= end; code++) {
          target[code] |= mask;
        }
      }
    }
  }
}

/**
 * Creates a custom 256-entry {@link CharTable} from explicit character and range rules.
 */
export function createCharTable(
  rules: readonly ICharTableRule[],
  base?: ICharTable
): CharTable {
  const bytes = new Uint8Array(TABLE_SIZE);
  if (base !== undefined) {
    bytes.set(base.table.subarray(0, TABLE_SIZE));
  }
  applyRules(bytes, rules);
  return new CharTable(bytes);
}

/**
 * Builds the standard ASCII classification table (`CharClass.Whitespace`, `Newline`, `Digit`,
 * `HexDigit`, `Alpha`, `Control`, `Printable`).
 */
function buildAsciiTable(): CharTable {
  const bytes = new Uint8Array(TABLE_SIZE);

  // Control characters: 0x00..0x1F and 0x7F
  for (let i = CODE_CONTROL_START; i <= CODE_CONTROL_END; i++) {
    bytes[i] |= CharClass.Control;
  }
  bytes[CODE_DEL] |= CharClass.Control;

  // Printable ASCII: 0x20..0x7E
  for (let i = CODE_SPACE; i <= CODE_PRINTABLE_END; i++) {
    bytes[i] |= CharClass.Printable;
  }

  // Horizontal whitespace: space (0x20) and horizontal tab (0x09)
  bytes[CODE_SPACE] |= CharClass.Whitespace;
  bytes[CODE_TAB] |= CharClass.Whitespace;

  // Line breaks: \n (0x0A) and \r (0x0D)
  bytes[CODE_LF] |= CharClass.Newline;
  bytes[CODE_CR] |= CharClass.Newline;

  // Digits: '0'..'9' (0x30..0x39) + HexDigit
  for (let i = CODE_DIGIT_0; i <= CODE_DIGIT_9; i++) {
    bytes[i] |= CharClass.Digit | CharClass.HexDigit;
  }

  // Uppercase letters: 'A'..'Z' (0x41..0x5A) + HexDigit for 'A'..'F'
  for (let i = CODE_UPPER_A; i <= CODE_UPPER_Z; i++) {
    bytes[i] |= CharClass.Alpha;
  }
  for (let i = CODE_UPPER_A; i <= CODE_UPPER_F; i++) {
    bytes[i] |= CharClass.HexDigit;
  }

  // Lowercase letters: 'a'..'z' (0x61..0x7A) + HexDigit for 'a'..'f'
  for (let i = CODE_LOWER_A; i <= CODE_LOWER_Z; i++) {
    bytes[i] |= CharClass.Alpha;
  }
  for (let i = CODE_LOWER_A; i <= CODE_LOWER_F; i++) {
    bytes[i] |= CharClass.HexDigit;
  }

  return new CharTable(bytes);
}

/**
 * Shared default ASCII classification table.
 * Annotated as pure so bundlers eliminate it when unused.
 */
export const ASCII_TABLE: CharTable = /*#__PURE__*/ buildAsciiTable();

/**
 * Direct reference to the 256-byte buffer of {@link ASCII_TABLE} for zero-overhead inline hot loops.
 */
export const ASCII_TABLE_BYTES: Uint8Array = ASCII_TABLE.table;
