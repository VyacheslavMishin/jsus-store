import { describe, it, expect, expectTypeOf } from 'vitest';
import {
    type IForwardIterator,
    isParseError,
    LineSplitter,
    NdjsonParser,
    parseNdjson,
    splitLines, StdArray,
    StdError,
    StdLazyPipeline,
} from '../../src';
import type { ILineSplitter, INdjsonParser } from '../../src';

describe('parsing streams: LineSplitter and NdjsonParser', () => {
    describe('LineSplitter — iterator mode', () => {
        it('splits LF, CRLF, and standalone CR terminators identically to native behavior', () => {
            const input = 'alpha\nbeta\r\ngamma\rdelta\r\n';
            const lines = Array.from(splitLines(input));

            expect(lines).toEqual(['alpha', 'beta', 'gamma', 'delta']);
        });

        it('preserves empty lines by default and skips them when skipEmpty is true', () => {
            const input = '\nfirst\n\n\r\nsecond\r\rthird\n';

            expect(Array.from(splitLines(input))).toEqual([
                '',
                'first',
                '',
                '',
                'second',
                '',
                'third',
            ]);

            expect(Array.from(splitLines(input, { skipEmpty: true }))).toEqual([
                'first',
                'second',
                'third',
            ]);
        });

        it('retains exact line terminators when keepNewline is true', () => {
            const input = 'one\ntwo\r\nthree\rfour';

            expect(Array.from(splitLines(input, { keepNewline: true }))).toEqual([
                'one\n',
                'two\r\n',
                'three\r',
                'four',
            ]);

            expect(
                Array.from(splitLines('\na\n\r\nb\r\n\rc\r', { keepNewline: true, skipEmpty: true }))
            ).toEqual(['a\n', 'b\r\n', 'c\r']);
        });

        it('decodes UTF-8 Uint8Array sources including multi-byte characters and emoji', () => {
            const encoder = new TextEncoder();
            const bytes = encoder.encode('Привет\nМир 🚀\r\nЕвро €\rКонец');

            expect(Array.from(splitLines(bytes))).toEqual([
                'Привет',
                'Мир 🚀',
                'Евро €',
                'Конец',
            ]);

            expect(Array.from(splitLines(bytes, { keepNewline: true }))).toEqual([
                'Привет\n',
                'Мир 🚀\r\n',
                'Евро €\r',
                'Конец',
            ]);
        });
        it('tracks 1-based lineNumber and index across steps and supports reusable reset()', () => {
            const splitter = new LineSplitter('a\n\nb\r\nc');
            const seen: Array<{ index: number; lineNumber: number; value: string }> = [];

            for (const line of splitter) {
                seen.push({
                    index: splitter.index,
                    lineNumber: splitter.lineNumber,
                    value: line,
                });
            }

            expect(seen).toEqual([
                { index: 0, lineNumber: 1, value: 'a' },
                { index: 1, lineNumber: 2, value: '' },
                { index: 2, lineNumber: 3, value: 'b' },
                { index: 3, lineNumber: 4, value: 'c' },
            ]);

            // Rewind existing source
            splitter.reset();
            expect(Array.from(splitter)).toEqual(['a', '', 'b', 'c']);

            // Rebind to Uint8Array and back to string
            const encoder = new TextEncoder();
            splitter.reset(encoder.encode('x\ny'));
            expect(Array.from(splitter)).toEqual(['x', 'y']);

            splitter.reset('');
            expect(Array.from(splitter)).toEqual([]);
        });

        it('integrates seamlessly with StdLazyPipeline without intermediate allocations', () => {
            const logData = [
                'INFO: boot complete',
                'DEBUG: cache warm',
                'ERROR: disk full',
                'INFO: retry ok',
                'ERROR: timeout',
            ].join('\n');

            const errors = new StdLazyPipeline<string, IForwardIterator<string>>(splitLines(logData))
                .filter((line) => line.startsWith('ERROR:'))
                .map((line) => line.slice(7))
                .collect(StdArray);

            expect(Array.from(errors)).toEqual(['disk full', 'timeout']);
            expectTypeOf(splitLines(logData)).toExtend<ILineSplitter>();
        });


        it('throws ParseError when a line exceeds maxRecordLength and validates options', () => {
            expect(() => new LineSplitter({ maxRecordLength: 0 })).toThrow(StdError);
            expect(() => new LineSplitter({ maxRecordLength: -5 })).toThrow(StdError);
            expect(() => new LineSplitter({ maxRecordLength: 1.5 })).toThrow(StdError);

            const strSplitter = splitLines('ok\n123456\nnext', { maxRecordLength: 4 });
            expect(strSplitter.next().value).toBe('ok');

            let caughtStr: unknown;
            try {
                strSplitter.next();
            } catch (err) {
                caughtStr = err;
            }

            expect(isParseError(caughtStr)).toBe(true);
            if (isParseError(caughtStr)) {
                expect(caughtStr.line).toBe(2);
                expect(caughtStr.column).toBe(5);
                expect(caughtStr.offset).toBe(7);
                expect(caughtStr.actual).toBe("'5'");
            }

            const encoder = new TextEncoder();
            const byteSplitter = splitLines(encoder.encode('ok\n12345\n'), { maxRecordLength: 3 });
            expect(byteSplitter.next().value).toBe('ok');
            expect(() => byteSplitter.next()).toThrow(StdError);
        });
    });
    describe('LineSplitter — streaming feed / flush mode', () => {
        it('reassembles string chunks split mid-line and across CRLF boundaries', () => {
            const splitter = new LineSplitter();
            const received: Array<{ line: string; lineNumber: number }> = [];
            const push = (line: string, lineNumber: number) => received.push({ line, lineNumber });

            splitter.feed('hel', push);
            splitter.feed('lo\r', push);
            // 'hello' emitted immediately when '\r' hits chunk end; '\n' next must NOT emit an empty line
            expect(received).toEqual([{ line: 'hello', lineNumber: 1 }]);

            splitter.feed('\nworld\r', push);
            expect(received).toEqual([
                { line: 'hello', lineNumber: 1 },
                { line: 'world', lineNumber: 2 },
            ]);

            // Standalone CR followed by non-LF character
            splitter.feed('after-cr\n\r', push);
            splitter.feed('\nend', push);
            splitter.flush(push);

            expect(received).toEqual([
                { line: 'hello', lineNumber: 1 },
                { line: 'world', lineNumber: 2 },
                { line: 'after-cr', lineNumber: 3 },
                { line: '', lineNumber: 4 },
                { line: 'end', lineNumber: 5 },
            ]);
        });

        it('handles trailing CR at EOF in flush() consistently with iterator mode', () => {
            const defaultSplitter = new LineSplitter();
            const defaultOut: Array<{ line: string; lineNumber: number }> = [];
            defaultSplitter.feed('only-line\r', (line, lineNumber) =>
                defaultOut.push({ line, lineNumber })
            );
            defaultSplitter.flush((line, lineNumber) => defaultOut.push({ line, lineNumber }));

            expect(defaultOut).toEqual([{ line: 'only-line', lineNumber: 1 }]);
            expect(defaultOut.map((r) => r.line)).toEqual(Array.from(splitLines('only-line\r')));

            const keepSplitter = new LineSplitter({ keepNewline: true });
            const keepOut: Array<{ line: string; lineNumber: number }> = [];
            keepSplitter.feed('a\r', (line, lineNumber) => keepOut.push({ line, lineNumber }));
            keepSplitter.feed('\nb\r', (line, lineNumber) => keepOut.push({ line, lineNumber }));
            keepSplitter.flush((line, lineNumber) => keepOut.push({ line, lineNumber }));

            expect(keepOut).toEqual([
                { line: 'a\r\n', lineNumber: 1 },
                { line: 'b\r', lineNumber: 2 },
            ]);
        });

        it('preserves UTF-16 surrogate pairs split across string chunks and long carry buffers', () => {
            const splitter = new LineSplitter();
            const lines: string[] = [];
            const emoji = '😀'; // U+1F600 -> '\uD83D\uDE00'
            const longPrefix = 'x'.repeat(600); // forces > 256 char carry chunking

            splitter.feed(longPrefix + emoji[0], (line) => lines.push(line));
            splitter.feed(emoji[1] + '-tail\n' + emoji[0], (line) => lines.push(line));
            splitter.feed(emoji[1], (line) => lines.push(line));
            splitter.flush((line) => lines.push(line));

            expect(lines).toEqual([longPrefix + '😀-tail', '😀']);
        });
        it('reassembles multi-byte UTF-8 sequences and CRLF split across Uint8Array chunk boundaries', () => {
            const encoder = new TextEncoder();
            // Contains 2-byte ('Я'), 3-byte ('€'), and 4-byte ('🚀') UTF-8 characters + CRLF
            const fullBytes = encoder.encode('Я€🚀\r\nстрока2\nфинал');
            const splitter = new LineSplitter();
            const lines: Array<{ line: string; lineNumber: number }> = [];

            // Feed 1 byte at a time to stress every possible UTF-8 and CRLF split boundary
            for (let i = 0; i < fullBytes.length; i++) {
                splitter.feed(fullBytes.subarray(i, i + 1), (line, lineNumber) => {
                    lines.push({ line, lineNumber });
                });
            }
            splitter.flush((line, lineNumber) => lines.push({ line, lineNumber }));

            expect(lines).toEqual([
                { line: 'Я€🚀', lineNumber: 1 },
                { line: 'строка2', lineNumber: 2 },
                { line: 'финал', lineNumber: 3 },
            ]);
        });

        it('throws ParseError in flush() on truncated or malformed UTF-8 trailing bytes', () => {
            const splitter = new LineSplitter();
            // Valid 'A' followed by truncated 3-byte Euro sign (0xE2 0x82, missing 0xAC)
            splitter.feed(new Uint8Array([0x41, 0xe2, 0x82]), () => {});

            let caughtTruncated: unknown;
            try {
                splitter.flush(() => {});
            } catch (err) {
                caughtTruncated = err;
            }

            expect(isParseError(caughtTruncated)).toBe(true);
            if (isParseError(caughtTruncated)) {
                expect(caughtTruncated.actual).toBe('EOF');
                expect(caughtTruncated.line).toBe(1);
            }

            // Invalid continuation byte without lead byte at EOF
            splitter.reset();
            splitter.feed(new Uint8Array([0x80, 0x80, 0x80, 0x80]), () => {});
            expect(() => splitter.flush(() => {})).toThrow(StdError);
        });

        it('enforces maxRecordLength across incremental string and byte chunks', () => {
            const strSplitter = new LineSplitter({ maxRecordLength: 5 });
            strSplitter.feed('123', () => {});
            expect(() => strSplitter.feed('456\n', () => {})).toThrow(StdError);

            const byteSplitter = new LineSplitter({ maxRecordLength: 5 });
            byteSplitter.feed(new Uint8Array([97, 98, 99]), () => {});
            expect(() => byteSplitter.feed(new Uint8Array([100, 101, 102]), () => {})).toThrow(StdError);
        });
    });
    describe('NdjsonParser', () => {
        interface IEventRecord {
            readonly id: number;
            readonly name: string;
        }

        it('parses NDJSON / JSONL records from string and Uint8Array with LF, CRLF, and CR', () => {
            const ndjson = [
                '{"id":1,"name":"alpha"}',
                '{"id":2,"name":"beta 🚀"}',
                '{"id":3,"name":"gamma"}',
            ].join('\r\n');

            const parser = parseNdjson<IEventRecord>(ndjson);
            const fromString = Array.from(parser);

            expect(fromString).toEqual([
                { id: 1, name: 'alpha' },
                { id: 2, name: 'beta 🚀' },
                { id: 3, name: 'gamma' },
            ]);
            expect(parser.lineNumber).toBe(3);

            const encoder = new TextEncoder();
            const fromBytes = Array.from(parseNdjson<IEventRecord>(encoder.encode(ndjson)));
            expect(fromBytes).toEqual(fromString);

            expectTypeOf(parser).toExtend<INdjsonParser<IEventRecord>>();
        });

        it('strips leading UTF-8 BOM and UTF-16 BOM transparently', () => {
            const withUtf16Bom = '\uFEFF{"ok":true}\n{"ok":false}';
            expect(Array.from(parseNdjson<{ ok: boolean }>(withUtf16Bom))).toEqual([
                { ok: true },
                { ok: false },
            ]);

            const encoder = new TextEncoder();
            const payload = encoder.encode('{"msg":"привет"}\r\n{"msg":"мир"}');
            const withUtf8Bom = new Uint8Array(3 + payload.length);
            withUtf8Bom[0] = 0xef;
            withUtf8Bom[1] = 0xbb;
            withUtf8Bom[2] = 0xbf;
            withUtf8Bom.set(payload, 3);

            expect(Array.from(parseNdjson<{ msg: string }>(withUtf8Bom))).toEqual([
                { msg: 'привет' },
                { msg: 'мир' },
            ]);
        });

        it('skips blank and whitespace-only lines by default and fails when skipEmpty is false', () => {
            const input = '\n   \t  \r\n{"a":1}\n\t\n{"a":2}\r\n   ';

            const parser = parseNdjson<{ a: number }>(input);
            const records: Array<{ a: number; line: number }> = [];
            for (const item of parser) {
                records.push({ a: item.a, line: parser.lineNumber });
            }

            expect(records).toEqual([
                { a: 1, line: 3 },
                { a: 2, line: 5 },
            ]);

            const strictParser = parseNdjson('{"a":1}\n   \n{"a":2}', { skipEmpty: false });
            expect(strictParser.next().value).toEqual({ a: 1 });
            expect(() => strictParser.next()).toThrow(StdError);
        });
        it('supports custom parse(rawLine, lineNumber) and reusable reset()', () => {
            const parser = new NdjsonParser<{ line: number; value: number }>('10\n\n20', {
                parse: (rawLine, lineNumber) => ({
                    line: lineNumber,
                    value: Number(rawLine) * 2,
                }),
            });

            expect(Array.from(parser)).toEqual([
                { line: 1, value: 20 },
                { line: 3, value: 40 },
            ]);

            parser.reset('5\n15');
            expect(Array.from(parser)).toEqual([
                { line: 1, value: 10 },
                { line: 2, value: 30 },
            ]);
        });

        it('wraps JSON syntax errors into ParseError with line, column, offset, snippet, and cause', () => {
            const input = '{"valid":1}\n{"broken": tru}\n{"after":3}';
            const parser = parseNdjson(input);

            expect(parser.next().value).toEqual({ valid: 1 });

            let caught: unknown;
            try {
                parser.next();
            } catch (err) {
                caught = err;
            }

            expect(isParseError(caught)).toBe(true);
            if (isParseError(caught)) {
                expect(caught.line).toBe(2);
                expect(caught.column).toBeGreaterThanOrEqual(1);
                expect(caught.offset).toBeGreaterThanOrEqual(12);
                expect(caught.snippet).toContain('{"broken": tru}');
                expect(caught.cause).toBeInstanceOf(SyntaxError);
            }

            // Iterator terminates cleanly after throwing ParseError
            expect(parser.next().done).toBe(true);

            // Byte source syntax error & maxRecordLength check
            const encoder = new TextEncoder();
            const byteParser = parseNdjson(encoder.encode('{"ok":1}\n{bad}'));
            expect(byteParser.next().value).toEqual({ ok: 1 });
            expect(() => byteParser.next()).toThrow(StdError);

            const overflowParser = parseNdjson('{"long":"123456789"}', { maxRecordLength: 8 });
            expect(() => overflowParser.next()).toThrow(StdError);
        });
    });
});



