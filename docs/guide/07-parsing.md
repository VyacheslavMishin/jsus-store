# 7. Zero-RegExp Single-Pass Parsers

`jsus-store/parsing` provides single-pass cursor scanners, 256-entry branchless character classification tables, chunk-safe UTF-8 decoders, zero-copy format parsers (CSV, NDJSON, URL query strings, line splitters), and a compile-time-typed linear pattern builder (`createPatternParser`) immune to Regular Expression Denial of Service (ReDoS).

---

## Low-Level Scanners & Lookup Tables

### `CharScanner` & `ByteScanner`

* **`CharScanner`:** Single-pass cursor over UTF-16 `string` inputs (`charCodeAt`).
* **`ByteScanner`:** Single-pass cursor over binary / UTF-8 `Uint8Array` inputs with zero-copy `subarray(start, end)` views and RFC 3629 `nextUtf8CodePoint()` decoding.

Both scanners maintain SMI `offset`, `line`, and `column` counters, parse numbers directly without substring allocations (`readInt`, `readFloat`), support zero-allocation backtracking via pre-allocated `IScannerMark` objects (`mark(out)` / `restore(mark)`), and can be re-bound to new inputs via `.reset(newSource)`.

### Branchless `CharTable` & `CharClass`

Instead of regex character classes (`/[a-zA-Z0-9_]/`), scanners classify ASCII/byte code units (`0..255`) in a single array lookup against a 256-byte `Uint8Array` bitmask table:

* Built-in `ASCII_TABLE` / `ASCII_TABLE_BYTES` with `CharClass` bitmasks (`Whitespace`, `Newline`, `Digit`, `HexDigit`, `Alpha`, `AlphaNum`, `Control`, `Printable`, `Custom`).
* Custom tables built via `createCharTable(rules, base?)`—e.g. extending `ASCII_TABLE` with `CharClass.Custom` for identifier characters (`_`, `-`, `$`).

### Usage Example

```ts
import {
  ASCII_TABLE,
  ByteScanner,
  CharClass,
  CharScanner,
  createCharTable,
  createTokenRange,
  scanDelimited,
  scanWhile,
} from 'jsus-store/parsing';

// 1. Custom lookup table extending ASCII_TABLE with '_' as CharClass.Custom
const IDENT_TABLE = createCharTable(
  [{ mask: CharClass.Custom, chars: '_' }],
  ASCII_TABLE,
);
const IDENT_MASK = CharClass.AlphaNum | CharClass.Custom;

// 2. Zero-allocation token scanning with reusable ITokenRange
const scanner = new CharScanner('user_id = 4096; tag = "admin"');
const range = createTokenRange();

scanWhile(scanner, IDENT_MASK, range, IDENT_TABLE);
console.log(scanner.slice(range.start, range.end)); // 'user_id'

scanner.skipWhitespace();
scanner.eat(61); // '='
scanner.skipWhitespace();
console.log(scanner.readInt()); // 4096 (parsed directly without substring allocation)

scanner.eat(59); // ';'
scanner.skipWhitespace();
scanner.eatString('tag');
scanner.skipWhitespace();
scanner.eat(61);
scanner.skipWhitespace();

// Scan double-quoted string with '\\' escape handling
if (scanDelimited(scanner, 34, 34, range, 92)) {
  console.log(scanner.slice(range.start, range.end)); // 'admin'
}

// 3. Rebind the same scanner instance to a new string with 0 B/op
scanner.reset('next_id = 8192');
```

### Scanner Combinators & UTF-8 Helpers

| Export | Description |
| :--- | :--- |
| `scanTag(scanner, literal, out?)` | Matches an exact string literal at `offset`, writing `[start, end)` into optional `out`. |
| `scanWhile(scanner, mask, out?, table?, min?)` | Consumes consecutive units matching `mask`; rewinds automatically if `< min` units match. |
| `scanUntil(scanner, stopCode, out?, consume?)` / `scanUntilClass(...)` | Consumes up to `stopCode` or `stopMask` without allocating substrings. |
| `scanDelimited(scanner, open, close, out?, escape?)` / `scanBetween(...)` | Scans single-char or multi-char delimited spans (e.g. `"..."` or `/* ... */`) with rewind on failure. |
| `scanSeparated(scanner, sepCode, itemFn, allowTrailing?)` | Parses delimiter-separated items in a loop without allocating an array. |
| `stepUtf8Decoder(state, byte)` / `isValidUtf8` / `decodeUtf8Slice` | Incremental chunk-boundary-safe RFC 3629 UTF-8 DFA decoder (`Accept`, `Continue`, `Error`). |
---

## Zero-Copy Format Parsers

All format parsers accept both `string` (UTF-16) and `Uint8Array` (UTF-8) inputs, implement `IForwardIterator` (plugging directly into `StdLazyPipeline` and `jsus-store/combinators`), enforce `maxRecordLength` memory guards, and reuse internal cursor/view structures across steps.

::: warning Shared Mutable Views in `CsvScanner` and `QueryParser`
* `CsvScanner` yields a **single mutable `ICsvRowView`** backed by an internal `Int32Array` of column spans.
* `QueryParser` yields a **single mutable `IQueryEntryView`** whose decoded key/value strings are materialized lazily on property access.

Never collect raw views into an array (`[...scanCsv(...)]`); extract values (`row.get(0)`, `row.getInt(1)`, `row.toArray()`, `entry.key`, `parser.toRecord()`) inside the loop body.
:::

### 1. `LineSplitter` (`splitLines`) & `NdjsonParser` (`parseNdjson`)

* **`LineSplitter`:** Handles `\n`, `\r\n`, and `\r` across both `IForwardIterator<string>` mode and incremental streaming chunk mode (`feed(chunk, onLine)` / `flush(onLine)`), safely preserving split `\r\n` boundaries, UTF-16 surrogate pairs, and multi-byte UTF-8 sequences across chunk boundaries.
* **`NdjsonParser<T>`:** Single-pass NDJSON / JSONL iterator that slices and parses one JSON record per `next()` step without materializing an intermediate array of lines, wrapping syntax errors into `ParseError` with exact line, column, offset, and source snippet.

```ts
import { LineSplitter, parseNdjson } from 'jsus-store/parsing';

// 1. Streaming chunk-safe line splitter
const splitter = new LineSplitter({ skipEmpty: true });
const lines: string[] = [];
splitter.feed('first\r', (line) => lines.push(line));
splitter.feed('\nsecond\nthird', (line) => lines.push(line));
splitter.flush((line) => lines.push(line));
console.log(lines); // ['first', 'second', 'third']

// 2. Single-pass NDJSON iterator (works with string or Uint8Array)
const ndjson = '{"id":1,"ok":true}\n{"id":2,"ok":false}\n';
for (const record of parseNdjson<{ id: number; ok: boolean }>(ndjson)) {
  if (record.ok) {
    console.log(record.id); // 1
  }
}
```

### 2. `CsvScanner` (`scanCsv`)

RFC 4180 compliant single-pass CSV/TSV scanner supporting multiline quoted fields, `""` quote escaping, custom delimiters (`delimiter: '\t'`), `hasHeader: true`, UTF-8 BOM handling, and lazy typed field accessors (`get`, `getInt`, `getFloat`, `equals`) that avoid allocating strings for unused columns:

```ts
import { scanCsv } from 'jsus-store/parsing';

const csv = 'id,score,role\n101,98.5,"lead, ops"\n102,87.0,dev\n';
const scanner = scanCsv(csv, { hasHeader: true });

for (const row of scanner) {
  // Zero-allocation string comparison on column 2 before allocating anything
  if (row.equals(2, 'lead, ops')) {
    console.log(row.getInt(0), row.getFloat(1)); // 101, 98.5
  }
}
console.log(scanner.headers); // ['id', 'score', 'role']
```

### 3. `QueryParser` (`parseQuery`)

Single-pass URL query / `application/x-www-form-urlencoded` scanner with eager `%XX` validation, configurable `+` space decoding (`plusAsSpace`), fragment stopping (`stopAtHash`), parameter count limits (`maxParams`), and zero-allocation comparison/numeric/boolean helpers (`keyEquals`, `valueEquals`, `valueInt`, `valueFloat`, `valueBool`):

```ts
import { parseQuery } from 'jsus-store/parsing';

const parser = parseQuery('page=2&limit=50&debug=true&tag=ts&tag=perf');

for (const param of parser) {
  if (param.keyEquals('limit')) {
    console.log(param.valueInt()); // 50 (0 string allocations)
  } else if (param.keyEquals('debug')) {
    console.log(param.valueBool()); // true (0 string allocations)
  }
}

// Or materialize all remaining pairs into a plain Record<string, string | string[]>
console.log(parseQuery('a=1&b=2&b=3').toRecord()); // { a: '1', b: ['2', '3'] }
```
---

## Compile-Time-Typed Pattern DSL (`createPatternParser`)

`createPatternParser()` compiles a fluent sequence of linear-time scanner steps into an `IPatternParser<TResult>` with **zero backtracking explosion (ReDoS-free)**, full TypeScript field inference, and support for both `string` and `Uint8Array` inputs.

* **Zero-Allocation Hot-Loop Mode (`createResult()`):** Call `const out = parser.createResult()` once to allocate a monomorphic object with all declared fields initialized to `undefined`, then pass `out` into `parser.parse(line, out)` or `parser.tryParse(line, out)` on every iteration.
* **Typed Optional Sub-Patterns (`.optional(...)`):** Safely attempts a sub-pattern; if it fails, the cursor rewinds cleanly and all fields declared inside the sub-pattern become `T | undefined` in the inferred TypeScript return type.

### Usage Example

```ts
import { CharClass, createPatternParser, isParseError } from 'jsus-store/parsing';

// Compile once at startup; TypeScript infers the exact result object shape
const logParser = createPatternParser()
  .literal('[')
  .captureOneOf('level', ['INFO', 'WARN', 'ERROR'] as const)
  .literal('] ')
  .captureInt('status')
  .skipWhitespace()
  .captureDelimited('path', '"', '"', { escape: '\\' })
  .optional((sub) =>
    sub
      .literal(' latency=')
      .captureFloat('latencyMs')
      .literal('ms'),
  )
  .end()
  .compile();

// Allocate a single monomorphic result shell and reuse it across millions of lines
const out = logParser.createResult();

const parsed = logParser.parse('[ERROR] 503 "/api/v1/orders" latency=142.5ms', out);
console.log(parsed.level);     // 'ERROR' (narrowed to 'INFO' | 'WARN' | 'ERROR')
console.log(parsed.status);    // 503 (number)
console.log(parsed.path);      // '/api/v1/orders' (string)
console.log(parsed.latencyMs); // 142.5 (number | undefined)

// Non-throwing variant returns `null` on mismatch
console.log(logParser.tryParse('malformed line', out)); // null
```

### `IPatternBuilder` Step Reference

| Step Method | Captured Type | Description |
| :--- | :--- | :--- |
| `literal(text)` / `oneOf(literals)` | — | Matches an exact literal or longest matching literal from a list without capturing. |
| `skipWhitespace(newlines?)` / `skipChars(mask, table?)` | — | Skips zero or more matching units without capturing. |
| `captureOneOf(key, literals)` | `TLiteral` | Matches and captures one of the provided string literals under `key`. |
| `captureWhile(key, mask, opts?)` | `string` | Captures consecutive units matching `mask` (`opts`: `{ table?, min?, max? }`). |
| `captureUntil(key, stop, opts?)` | `string` | Captures until a character code/string, `CharClass` bitmask, or stop `ICharTable`. |
| `captureDelimited(key, open, close, opts?)` | `string` | Captures inner content between `open` and `close` delimiters (`opts`: `{ escape? }`). |
| `captureInt(key, opts?)` / `captureFloat(key, opts?)` | `number` | Parses numeric literals directly into `number` without intermediate substrings. |
| `captureBool(key)` / `captureRest(key)` | `boolean` / `string` | Parses `'true'`/`'1'`/`'false'`/`'0'` or captures all remaining input up to EOF. |
| `custom(key, (scanner) => T \| undefined)` | `T` | Runs a custom zero-allocation scanner extractor (`undefined` signals match failure). |
| `optional((sub) => ...)` / `end()` / `compile()` | `PartialPatternFields<TSub>` | Wraps an optional sub-pattern with automatic cursor rewind, asserts EOF, or compiles the parser. |

---

## Structured Diagnostics (`ParseError`)

Every scanner and parser in `jsus-store/parsing` throws `ParseError` (`code: 'ERR_PARSE'`, extending `StdError`) with exact `offset`, `line`, `column`, `expected`, `actual`, and a formatted source `snippet` with a caret pointer (`^`):

<!-- docs-test: skip -->
```ts
try {
  logParser.parse('[INFO] abc "/health"');
} catch (err) {
  if (isParseError(err)) {
    console.error(`${err.message} at ${err.line}:${err.column}`);
    console.error(err.snippet);
  }
}
```
