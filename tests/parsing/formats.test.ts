import { describe, it, expect, expectTypeOf } from 'vitest';
import {
    CsvScanner,
    isParseError,
    parseQuery,
    QueryParser,
    scanCsv,
    StdError,
} from '../../src';
import type { ICsvRowView, ICsvScanner, IQueryEntryView, IQueryParser } from '../../src';

describe('parsing formats: CsvScanner and QueryParser', () => {
    describe('CsvScanner', () => {
        it('parses RFC 4180 records with CRLF/LF/CR, multiline quoted fields, and escaped quotes', () => {
            const csv = [
                'id,name,bio',
                '1,"Alice ""The Ace"" Smith","Line 1\nLine 2"',
                '2,Bob,"Comma, inside\r\nand ""quotes"""',
                '3,Charlie,Simple',
            ].join('\r\n');

            const scanner = scanCsv(csv);
            const rows: Array<{ rowIndex: number; lineNumber: number; cols: string[] }> = [];

            for (const row of scanner) {
                rows.push({
                    rowIndex: row.rowIndex,
                    lineNumber: row.lineNumber,
                    cols: row.toArray(),
                });
            }

            expect(rows).toEqual([
                { rowIndex: 1, lineNumber: 1, cols: ['id', 'name', 'bio'] },
                {
                    rowIndex: 2,
                    lineNumber: 2,
                    cols: ['1', 'Alice "The Ace" Smith', 'Line 1\nLine 2'],
                },
                {
                    rowIndex: 3,
                    lineNumber: 4,
                    cols: ['2', 'Bob', 'Comma, inside\r\nand "quotes"'],
                },
                { rowIndex: 4, lineNumber: 6, cols: ['3', 'Charlie', 'Simple'] },
            ]);

            expect(scanner.headers).toBeNull();
            expectTypeOf(scanner).toExtend<ICsvScanner>();
            expectTypeOf(scanner.current).toExtend<ICsvRowView>();
        });

        it('extracts headers when hasHeader is true and indexes data rows from 1', () => {
            const csv = 'id,title,score\n10,Alpha,95.5\n20,Beta,88.0\n';
            const scanner = new CsvScanner(csv, { hasHeader: true });

            expect(scanner.headers).toEqual(['id', 'title', 'score']);

            const dataRows: Array<{ rowIndex: number; lineNumber: number; cols: string[] }> = [];
            for (const row of scanner) {
                dataRows.push({
                    rowIndex: row.rowIndex,
                    lineNumber: row.lineNumber,
                    cols: row.toArray(),
                });
            }

            expect(dataRows).toEqual([
                { rowIndex: 1, lineNumber: 2, cols: ['10', 'Alpha', '95.5'] },
                { rowIndex: 2, lineNumber: 3, cols: ['20', 'Beta', '88.0'] },
            ]);

            // Empty or header-only input
            const headerOnly = new CsvScanner('colA,colB\n', { hasHeader: true });
            expect(headerOnly.headers).toEqual(['colA', 'colB']);
            expect(headerOnly.next().done).toBe(true);
        });

        it('handles empty fields, trailing delimiters, skipEmptyLines, and trim options', () => {
            const untrimmedCsv = '\n , a ," b ", \n\n,,\n';
            const trimmedCsv = '\n , a , " b " , \n\n,,\n';

            // Default: skipEmptyLines = true, trim = false
            const defaultRows = Array.from(scanCsv(untrimmedCsv), (r) => r.toArray());
            expect(defaultRows).toEqual([
                [' ', ' a ', ' b ', ' '],
                ['', '', ''],
            ]);

            // With trim = true: trims unquoted whitespace and allows leading/trailing spaces around quotes
            const trimmedRows = Array.from(scanCsv(trimmedCsv, { trim: true }), (r) => r.toArray());
            expect(trimmedRows).toEqual([
                ['', 'a', ' b ', ''],
                ['', '', ''],
            ]);

            // With skipEmptyLines = false
            const withEmptyLines = Array.from(scanCsv('a,b\n\nc,d\n', { skipEmptyLines: false }), (r) =>
                r.toArray()
            );
            expect(withEmptyLines).toEqual([['a', 'b'], [], ['c', 'd']]);
        });

        it('supports custom delimiters (TSV, semicolon) and dynamically grows beyond 32 columns', () => {
            const tsv = "col1\tcol2\tcol3\nval1\t'val\t2'\tval3";
            const tsvRows = Array.from(
                scanCsv(tsv, { delimiter: '\t', quote: "'" }),
                (r) => r.toArray()
            );
            expect(tsvRows).toEqual([
                ['col1', 'col2', 'col3'],
                ['val1', 'val\t2', 'val3'],
            ]);

            // 40 columns (> INITIAL_FIELD_CAPACITY = 32)
            const cols = Array.from({ length: 40 }, (_, i) => `c${i}`);
            const wideScanner = scanCsv(cols.join(';'), { delimiter: ';' });
            const step = wideScanner.next();
            expect(step.done).toBe(false);
            if (!step.done) {
                expect(step.value.columnCount).toBe(40);
                expect(step.value.get(0)).toBe('c0');
                expect(step.value.get(39)).toBe('c39');
            }
        });
        it('supports zero-allocation CsvRowView accessors (getInt, getFloat, equals) on string and Uint8Array', () => {
            const longEscaped = '"' + 'a'.repeat(300) + '""' + 'b'.repeat(300) + '"';
            const csv = [
                '42,-17.5,active,"yes ""sir""",' + longEscaped,
                '  +99  , 2.5e2 ,ПРИВЕТ 🚀,"404",short',
            ].join('\n');

            const verifyScanner = (scanner: CsvScanner) => {
                const first = scanner.next();
                expect(first.done).toBe(false);
                if (!first.done) {
                    const row = first.value;
                    // Shared mutable view reference
                    expect(row).toBe(scanner.current);
                    expect(row.columnCount).toBe(5);
                    expect(row.getInt(0)).toBe(42);
                    expect(row.getFloat(1)).toBe(-17.5);
                    expect(row.equals(2, 'active')).toBe(true);
                    expect(row.equals(2, 'inactive')).toBe(false);
                    expect(row.equals(3, 'yes "sir"')).toBe(true);
                    expect(row.equals(3, 'yes "ma\'am"')).toBe(false);
                    expect(row.get(4)).toBe('a'.repeat(300) + '"' + 'b'.repeat(300));

                    // Out-of-bounds safe fallbacks
                    expect(row.get(-1)).toBe('');
                    expect(row.get(99)).toBe('');
                    expect(Number.isNaN(row.getInt(99))).toBe(true);
                    expect(Number.isNaN(row.getFloat(-1))).toBe(true);
                    expect(row.equals(99, '')).toBe(false);
                }

                const second = scanner.next();
                expect(second.done).toBe(false);
                if (!second.done) {
                    const row = second.value;
                    expect(row.getInt(0)).toBe(99);
                    expect(row.getFloat(1)).toBe(250);
                    expect(row.equals(2, 'ПРИВЕТ 🚀')).toBe(true);
                    expect(row.getInt(3)).toBe(404);
                    expect(Number.isNaN(row.getInt(2))).toBe(true);
                    expect(Number.isNaN(row.getFloat(2))).toBe(true);
                }

                expect(scanner.next().done).toBe(true);
            };

            const strScanner = scanCsv('\uFEFF' + csv);
            verifyScanner(strScanner);

            // Rewind and also test UTF-8 bytes with BOM
            strScanner.reset();
            verifyScanner(strScanner);

            const encoder = new TextEncoder();
            const rawBytes = encoder.encode(csv);
            const withUtf8Bom = new Uint8Array(3 + rawBytes.length);
            withUtf8Bom[0] = 0xef;
            withUtf8Bom[1] = 0xbb;
            withUtf8Bom[2] = 0xbf;
            withUtf8Bom.set(rawBytes, 3);

            verifyScanner(scanCsv(withUtf8Bom));
        });

        it('throws ParseError on malformed CSV syntax and validates constructor options', () => {
            expect(() => new CsvScanner('', { delimiter: ',,' })).toThrow(StdError);
            expect(() => new CsvScanner('', { delimiter: '\n' })).toThrow(StdError);
            expect(() => new CsvScanner('', { delimiter: ',', quote: ',' })).toThrow(StdError);

            // Unterminated quoted field
            const unclosed = scanCsv('a,b\n1,"unterminated\nline');
            expect(unclosed.next().done).toBe(false);
            let errUnclosed: unknown;
            try {
                unclosed.next();
            } catch (err) {
                errUnclosed = err;
            }
            expect(isParseError(errUnclosed)).toBe(true);
            if (isParseError(errUnclosed)) {
                expect(errUnclosed.line).toBe(2);
                expect(errUnclosed.actual).toBe('EOF');
            }

            // Garbage characters after closing quote
            const trailingJunk = scanCsv('"quoted"junk,next');
            expect(() => trailingJunk.next()).toThrow(StdError);

            // Quote inside unquoted field
            const midQuote = scanCsv('unquoted"quote,next');
            expect(() => midQuote.next()).toThrow(StdError);

            // maxRecordLength overflow
            const overflow = scanCsv('123456789,ok', { maxRecordLength: 5 });
            expect(() => overflow.next()).toThrow(StdError);
        });
    });

    describe('QueryParser', () => {
        it('parses query strings with leading ?, bare keys, empty values, and repeated parameters', () => {
            const query = '?page=2&limit=50&flag&empty=&&tag=ts&tag=perf&tag=zero-alloc';
            const parser = parseQuery(query);
            const entries: Array<{
                key: string;
                value: string;
                hasValue: boolean;
            }> = [];

            for (const entry of parser) {
                expect(entry).toBe(parser.current);
                entries.push({
                    key: entry.key,
                    value: entry.value,
                    hasValue: entry.hasValue,
                });
            }

            expect(entries).toEqual([
                { key: 'page', value: '2', hasValue: true },
                { key: 'limit', value: '50', hasValue: true },
                { key: 'flag', value: '', hasValue: false },
                { key: 'empty', value: '', hasValue: true },
                { key: 'tag', value: 'ts', hasValue: true },
                { key: 'tag', value: 'perf', hasValue: true },
                { key: 'tag', value: 'zero-alloc', hasValue: true },
            ]);

            parser.reset();
            expect(parser.toRecord()).toEqual({
                page: '2',
                limit: '50',
                flag: '',
                empty: '',
                tag: ['ts', 'perf', 'zero-alloc'],
            });

            expectTypeOf(parser).toExtend<IQueryParser>();
            expectTypeOf(parser.current).toExtend<IQueryEntryView>();
        });
        it('decodes percent-encoded UTF-8 sequences and plus signs across string and Uint8Array inputs', () => {
            // %D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82 = 'Привет', %E2%9C%93 = '✓', %F0%9F%9A%80 = '🚀'
            const encoded =
                '?greeting=%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82+%D0%BC%D0%B8%D1%80+%E2%9C%93+%F0%9F%9A%80&a+b=1%2B2';

            const strRecord = parseQuery(encoded).toRecord();
            expect(strRecord).toEqual({
                greeting: 'Привет мир ✓ 🚀',
                'a b': '1+2',
            });

            const encoder = new TextEncoder();
            const byteRecord = parseQuery(encoder.encode(encoded)).toRecord();
            expect(byteRecord).toEqual(strRecord);

            // plusAsSpace: false preserves '+' literally while still decoding %XX
            const literalPlus = parseQuery('expr=1+2%203', { plusAsSpace: false }).toRecord();
            expect(literalPlus).toEqual({ expr: '1+2 3' });
        });

        it('supports stopAtHash and custom separator / assignment delimiters', () => {
            const withFragment = '?a=1&b=2#section=ignored&c=3';
            expect(parseQuery(withFragment, { stopAtHash: true }).toRecord()).toEqual({
                a: '1',
                b: '2',
            });

            // Without stopAtHash, '#' is treated as part of value
            expect(parseQuery(withFragment).toRecord()).toEqual({
                a: '1',
                b: '2#section=ignored',
                c: '3',
            });

            // Custom semicolon / colon format (e.g. cookie or matrix params)
            const matrix = parseQuery('lat:55.01;lon:82.93;city:%D0%9D%D0%A1%D0%9A', {
                separator: ';',
                assignment: ':',
            }).toRecord();
            expect(matrix).toEqual({
                lat: '55.01',
                lon: '82.93',
                city: 'НСК',
            });
        });
        it('supports zero-allocation QueryEntryView helpers (keyEquals, valueEquals, valueInt, valueFloat, valueBool)', () => {
            const raw = 'count=-42&ratio=3.14e1&enabled=true&active=1&disabled=false&zero=0&other=yes&bare';
            const encoder = new TextEncoder();

            const verify = (parser: QueryParser) => {
                const s1 = parser.next();
                expect(!s1.done && s1.value.keyEquals('count') && s1.value.valueInt() === -42).toBe(true);

                const s2 = parser.next();
                expect(s2.done).toBe(false);
                if (!s2.done) {
                    expect(s2.value.keyEquals('ratio')).toBe(true);
                    expect(s2.value.valueFloat()).toBeCloseTo(31.4, 6);
                }


                const s3 = parser.next();
                expect(!s3.done && s3.value.valueBool() === true && s3.value.valueEquals('true')).toBe(true);

                const s4 = parser.next();
                expect(!s4.done && s4.value.valueBool() === true).toBe(true);

                const s5 = parser.next();
                expect(!s5.done && s5.value.valueBool() === false).toBe(true);

                const s6 = parser.next();
                expect(!s6.done && s6.value.valueBool() === false).toBe(true);

                const s7 = parser.next();
                expect(!s7.done && s7.value.valueBool() === undefined && Number.isNaN(s7.value.valueInt())).toBe(true);

                const s8 = parser.next();
                expect(
                    !s8.done &&
                    !s8.value.hasValue &&
                    s8.value.valueEquals('') &&
                    s8.value.valueBool() === undefined &&
                    Number.isNaN(s8.value.valueFloat())
                ).toBe(true);

                expect(parser.next().done).toBe(true);
            };

            const strParser = new QueryParser(raw);
            verify(strParser);
            strParser.reset();
            verify(strParser);

            verify(new QueryParser(encoder.encode(raw)));
        });

        it('throws ParseError on malformed percent-encoding, invalid UTF-8 sequences, and maxParams overflow', () => {
            expect(() => new QueryParser('', { separator: '&', assignment: '&' })).toThrow(StdError);
            expect(() => new QueryParser('', { maxParams: 0 })).toThrow(StdError);

            // Truncated %2 at EOF
            let caughtTruncated: unknown;
            try {
                parseQuery('a=1&b=%2').toRecord();
            } catch (err) {
                caughtTruncated = err;
            }
            expect(isParseError(caughtTruncated)).toBe(true);
            if (isParseError(caughtTruncated)) {
                expect(caughtTruncated.offset).toBe(6);
                expect(caughtTruncated.column).toBe(7);
            }

            // Non-hex %ZZ
            expect(() => parseQuery('k=%ZZ').toRecord()).toThrow(StdError);

            // Invalid UTF-8 byte (%FF)
            expect(() => parseQuery('k=%FF').toRecord()).toThrow(StdError);

            // Incomplete multi-byte UTF-8 (%D0 followed by ASCII)
            expect(() => parseQuery('k=%D0a').toRecord()).toThrow(StdError);

            // Byte input invalid percent-encoding & invalid UTF-8
            const encoder = new TextEncoder();
            expect(() => parseQuery(encoder.encode('k=%2G')).toRecord()).toThrow(StdError);
            expect(() => parseQuery(encoder.encode('k=%C0%AF')).toRecord()).toThrow(StdError);

            // maxParams limit
            const limited = parseQuery('a=1&b=2&c=3', { maxParams: 2 });
            expect(limited.next().done).toBe(false);
            expect(limited.next().done).toBe(false);
            expect(() => limited.next()).toThrow(StdError);
        });
    });
});




