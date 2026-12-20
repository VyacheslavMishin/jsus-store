import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    ASCII_TABLE,
    CharClass,
    createCharTable,
    createPatternParser,
    CsvScanner,
    LineSplitter,
    NdjsonParser,
    QueryParser,
} from 'jsus-store/parsing';
import { defineCase, runSuite } from './_shared/runner.js';

const LOG_LINES_COUNT = 2_000;
const CSV_ROWS_COUNT = 5_000;
const NDJSON_ROWS_COUNT = 2_000;
const LINE_SPLIT_COUNT = 5_000;
const QUERY_OPS_COUNT = 2_000;

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] as const;
const HTTP_PATHS = [
    '/api/v1/users',
    '/api/v1/orders/checkout',
    '/api/v1/catalog/items',
    '/healthz',
    '/metrics/prometheus',
] as const;

function buildHttpLogDataset(count: number): {
    readonly lines: readonly string[];
    readonly byteLines: readonly Uint8Array[];
} {
    const encoder = new TextEncoder();
    const lines = new Array<string>(count);
    const byteLines = new Array<Uint8Array>(count);

    for (let i = 0; i < count; i++) {
        const method = HTTP_METHODS[i % HTTP_METHODS.length];
        const path = HTTP_PATHS[i % HTTP_PATHS.length];
        const status = i % 10 === 0 ? 502 : i % 4 === 0 ? 201 : 200;
        const latency = ((i % 250) + 1.25).toFixed(2);
        const line = `10.24.${i & 255}.${(i >>> 8) & 255} - [21/Dec/2026:00:05:00 +0700] "${method} ${path} HTTP/1.1" ${status} ${latency}ms "Mozilla/5.0"`;
        lines[i] = line;
        byteLines[i] = encoder.encode(line);
    }

    return { lines, byteLines };
}

function buildCsvDataset(rowsCount: number): {
    readonly text: string;
    readonly bytes: Uint8Array;
} {
    const encoder = new TextEncoder();
    const rows = new Array<string>(rowsCount + 1);
    rows[0] = 'id,region,status,category,qty,price,note,flag';

    const statuses = ['ACTIVE', 'PENDING', 'CANCELLED', 'ARCHIVED'] as const;
    for (let i = 0; i < rowsCount; i++) {
        const status = statuses[i & 3];
        const qty = (i % 100) + 1;
        const price = ((i % 500) + 9.95).toFixed(2);
        const note = i % 5 === 0 ? '"priority, ""express"" delivery"' : 'standard shipping';
        rows[i + 1] = `${i + 1},eu-west,${status},electronics,${qty},${price},${note},true`;
    }

    const text = rows.join('\n');
    return { text, bytes: encoder.encode(text) };
}
function buildQueryDataset(count: number): {
    readonly queries: readonly string[];
    readonly byteQueries: readonly Uint8Array[];
} {
    const encoder = new TextEncoder();
    const queries = new Array<string>(count);
    const byteQueries = new Array<Uint8Array>(count);

    for (let i = 0; i < count; i++) {
        const q = `?page=${(i % 50) + 1}&limit=25&active=${(i & 1) === 0 ? 'true' : 'false'}&user_id=${10_000 + i}&q=hello+world%21&tag=ts&tag=perf`;
        queries[i] = q;
        byteQueries[i] = encoder.encode(q);
    }

    return { queries, byteQueries };
}

function buildLineDataset(count: number): {
    readonly text: string;
    readonly bytes: Uint8Array;
} {
    const encoder = new TextEncoder();
    const lines = new Array<string>(count);
    for (let i = 0; i < count; i++) {
        const level = i % 12 === 0 ? 'ERROR' : i % 3 === 0 ? 'WARN' : 'INFO';
        lines[i] = `${level} [worker-${i & 7}] processed batch #${i} in 4.2ms`;
    }
    const text = lines.join('\r\n');
    return { text, bytes: encoder.encode(text) };
}

function buildNdjsonDataset(count: number): {
    readonly text: string;
    readonly bytes: Uint8Array;
} {
    const encoder = new TextEncoder();
    const lines = new Array<string>(count);
    for (let i = 0; i < count; i++) {
        lines[i] = JSON.stringify({
            id: i + 1,
            type: i % 2 === 0 ? 'order.created' : 'payment.settled',
            amount: ((i % 200) + 1) * 1.5,
            ok: (i & 1) === 0,
        });
    }
    const text = lines.join('\n');
    return { text, bytes: encoder.encode(text) };
}

const LOG_REGEX =
    /^(\d+\.\d+\.\d+\.\d+) - \[([^\]]+)\] "([A-Z]+) ([^ ]+) HTTP\/(\d+\.\d+)" (\d+) (\d+\.\d+)ms "([^"]*)"$/;

function createCompiledLogParser() {
    const ipTable = createCharTable([{ mask: CharClass.Custom, chars: '.' }], ASCII_TABLE);
    const verTable = createCharTable([{ mask: CharClass.Custom, chars: '.' }], ASCII_TABLE);

    return createPatternParser()
        .captureWhile('ip', CharClass.Digit | CharClass.Custom, { table: ipTable, min: 7 })
        .literal(' - [')
        .captureUntil('timestamp', ']', { consumeDelimiter: true, min: 1 })
        .literal(' "')
        .captureOneOf('method', HTTP_METHODS)
        .literal(' ')
        .captureUntil('path', CharClass.Whitespace, { consumeDelimiter: true, min: 1 })
        .literal('HTTP/')
        .captureWhile('httpVersion', CharClass.Digit | CharClass.Custom, { table: verTable })
        .literal('" ')
        .captureInt('status')
        .literal(' ')
        .captureFloat('latencyMs')
        .literal('ms ')
        .captureDelimited('userAgent', '"', '"', { escape: '\\' })
        .end()
        .compile();
}

export async function runParsingBenchmarks(): Promise<void> {
    // --------------------------------------------------------------------------
    // 1. PatternParser vs RegExp (HTTP Access Logs)
    // --------------------------------------------------------------------------
    await runSuite({
        name: `PatternParser vs RegExp — HTTP Access Log (${LOG_LINES_COUNT} lines)`,
        cases: [
            defineCase({
                name: 'RegExp.exec(line) + Number() conversions [baseline]',
                baseline: true,
                allocIterations: 20,
                setup: () => buildHttpLogDataset(LOG_LINES_COUNT),
                fn({ lines }) {
                    let statusSum = 0;
                    for (let i = 0; i < lines.length; i++) {
                        const m = LOG_REGEX.exec(lines[i]);
                        if (m !== null) {
                            statusSum += Number(m[6]) + Number(m[7]);
                        }
                    }
                    return statusSum;
                },
            }),
            defineCase({
                name: 'TextDecoder + RegExp.exec(bytes) [UTF-8 input]',
                allocIterations: 20,
                setup: () => ({
                    ...buildHttpLogDataset(LOG_LINES_COUNT),
                    decoder: new TextDecoder(),
                }),
                fn({ byteLines, decoder }) {
                    let statusSum = 0;
                    for (let i = 0; i < byteLines.length; i++) {
                        const m = LOG_REGEX.exec(decoder.decode(byteLines[i]));
                        if (m !== null) {
                            statusSum += Number(m[6]) + Number(m[7]);
                        }
                    }
                    return statusSum;
                },
            }),
            defineCase({
                name: 'PatternParser (jsus-store): parse(line, out) [string]',
                allocIterations: 50,
                setup: () => {
                    const parser = createCompiledLogParser();
                    return {
                        ...buildHttpLogDataset(LOG_LINES_COUNT),
                        parser,
                        out: parser.createResult(),
                    };
                },
                fn({ lines, parser, out }) {
                    let statusSum = 0;
                    for (let i = 0; i < lines.length; i++) {
                        const res = parser.parse(lines[i], out);
                        statusSum += res.status + res.latencyMs;
                    }
                    return statusSum;
                },
            }),
            defineCase({
                name: 'PatternParser (jsus-store): parse(bytes, out) [zero-decode Uint8Array]',
                allocIterations: 50,
                setup: () => {
                    const parser = createCompiledLogParser();
                    return {
                        ...buildHttpLogDataset(LOG_LINES_COUNT),
                        parser,
                        out: parser.createResult(),
                    };
                },
                fn({ byteLines, parser, out }) {
                    let statusSum = 0;
                    for (let i = 0; i < byteLines.length; i++) {
                        const res = parser.parse(byteLines[i], out);
                        statusSum += res.status + res.latencyMs;
                    }
                    return statusSum;
                },
            }),
        ],
    });
    // --------------------------------------------------------------------------
    // 2. CsvScanner vs String.prototype.split (Selective Column Aggregation)
    // --------------------------------------------------------------------------
    await runSuite({
        name: `CsvScanner vs split() — Selective Column Filter & Sum (${CSV_ROWS_COUNT} rows x 8 cols)`,
        cases: [
            defineCase({
                name: 'String.split("\\n") + row.split(",") [baseline]',
                baseline: true,
                allocIterations: 20,
                setup: () => buildCsvDataset(CSV_ROWS_COUNT),
                fn({ text }) {
                    const lines = text.split('\n');
                    let revenue = 0;
                    for (let i = 1; i < lines.length; i++) {
                        const cols = lines[i].split(',');
                        if (cols[2] === 'ACTIVE') {
                            revenue += Number(cols[4]) * Number(cols[5]);
                        }
                    }
                    return revenue;
                },
            }),
            defineCase({
                name: 'TextDecoder + split() [UTF-8 input]',
                allocIterations: 20,
                setup: () => ({
                    ...buildCsvDataset(CSV_ROWS_COUNT),
                    decoder: new TextDecoder(),
                }),
                fn({ bytes, decoder }) {
                    const lines = decoder.decode(bytes).split('\n');
                    let revenue = 0;
                    for (let i = 1; i < lines.length; i++) {
                        const cols = lines[i].split(',');
                        if (cols[2] === 'ACTIVE') {
                            revenue += Number(cols[4]) * Number(cols[5]);
                        }
                    }
                    return revenue;
                },
            }),
            defineCase({
                name: 'CsvScanner (jsus-store): equals() + getInt/getFloat [string, 0 B/row]',
                allocIterations: 100,
                setup: () => {
                    const data = buildCsvDataset(CSV_ROWS_COUNT);
                    return {
                        scanner: new CsvScanner(data.text, { hasHeader: true }),
                    };
                },
                fn({ scanner }) {
                    scanner.reset();
                    let revenue = 0;
                    let step = scanner.next();
                    while (!step.done) {
                        const row = step.value;
                        if (row.equals(2, 'ACTIVE')) {
                            revenue += row.getInt(4) * row.getFloat(5);
                        }
                        step = scanner.next();
                    }
                    return revenue;
                },
            }),
            defineCase({
                name: 'CsvScanner (jsus-store): equals() + getInt/getFloat [Uint8Array, 0 B/row]',
                allocIterations: 100,
                setup: () => {
                    const data = buildCsvDataset(CSV_ROWS_COUNT);
                    return {
                        scanner: new CsvScanner(data.bytes, { hasHeader: true }),
                    };
                },
                fn({ scanner }) {
                    scanner.reset();
                    let revenue = 0;
                    let step = scanner.next();
                    while (!step.done) {
                        const row = step.value;
                        if (row.equals(2, 'ACTIVE')) {
                            revenue += row.getInt(4) * row.getFloat(5);
                        }
                        step = scanner.next();
                    }
                    return revenue;
                },
            }),
        ],
    });

    // --------------------------------------------------------------------------
    // 3. QueryParser vs URLSearchParams (Typed Parameter Extraction & Record)
    // --------------------------------------------------------------------------
    await runSuite({
        name: `QueryParser vs URLSearchParams — Typed Lookup (${QUERY_OPS_COUNT} query strings)`,
        cases: [
            defineCase({
                name: 'new URLSearchParams(q) + get() + Number() [baseline]',
                baseline: true,
                allocIterations: 20,
                setup: () => buildQueryDataset(QUERY_OPS_COUNT),
                fn({ queries }) {
                    let acc = 0;
                    for (let i = 0; i < queries.length; i++) {
                        const params = new URLSearchParams(queries[i]);
                        const page = Number(params.get('page'));
                        const userId = Number(params.get('user_id'));
                        const active = params.get('active') === 'true';
                        acc += page + userId + (active ? 1 : 0);
                    }
                    return acc;
                },
            }),
            defineCase({
                name: 'QueryParser (jsus-store): keyEquals + valueInt/valueBool [string, 0 B/op]',
                allocIterations: 100,
                setup: () => ({
                    ...buildQueryDataset(QUERY_OPS_COUNT),
                    parser: new QueryParser(),
                }),
                fn({ queries, parser }) {
                    let acc = 0;
                    for (let i = 0; i < queries.length; i++) {
                        parser.reset(queries[i]);
                        let step = parser.next();
                        while (!step.done) {
                            const entry = step.value;
                            if (entry.keyEquals('page')) {
                                acc += entry.valueInt();
                            } else if (entry.keyEquals('user_id')) {
                                acc += entry.valueInt();
                            } else if (entry.keyEquals('active') && entry.valueBool() === true) {
                                acc += 1;
                            }
                            step = parser.next();
                        }
                    }
                    return acc;
                },
            }),
            defineCase({
                name: 'QueryParser (jsus-store): keyEquals + valueInt/valueBool [Uint8Array, 0 B/op]',
                allocIterations: 100,
                setup: () => ({
                    ...buildQueryDataset(QUERY_OPS_COUNT),
                    parser: new QueryParser(),
                }),
                fn({ byteQueries, parser }) {
                    let acc = 0;
                    for (let i = 0; i < byteQueries.length; i++) {
                        parser.reset(byteQueries[i]);
                        let step = parser.next();
                        while (!step.done) {
                            const entry = step.value;
                            if (entry.keyEquals('page')) {
                                acc += entry.valueInt();
                            } else if (entry.keyEquals('user_id')) {
                                acc += entry.valueInt();
                            } else if (entry.keyEquals('active') && entry.valueBool() === true) {
                                acc += 1;
                            }
                            step = parser.next();
                        }
                    }
                    return acc;
                },
            }),
            defineCase({
                name: 'QueryParser (jsus-store): toRecord() [full materialization]',
                allocIterations: 20,
                setup: () => ({
                    ...buildQueryDataset(QUERY_OPS_COUNT),
                    parser: new QueryParser(),
                }),
                fn({ queries, parser }) {
                    let count = 0;
                    for (let i = 0; i < queries.length; i++) {
                        const rec = parser.reset(queries[i]).toRecord();
                        if (rec['page'] !== undefined) {
                            count++;
                        }
                    }
                    return count;
                },
            }),
        ],
    });


    // --------------------------------------------------------------------------
    // 4. LineSplitter vs String.prototype.split(/\r?\n/)
    // --------------------------------------------------------------------------
    await runSuite({
        name: `LineSplitter vs split(/\\r?\\n/) — Line Filtering (${LINE_SPLIT_COUNT} CRLF lines)`,
        cases: [
            defineCase({
                name: 'String.split(/\\r?\\n/) + filter [baseline]',
                baseline: true,
                allocIterations: 20,
                setup: () => buildLineDataset(LINE_SPLIT_COUNT),
                fn({ text }) {
                    const lines = text.split(/\r?\n/);
                    let errors = 0;
                    for (let i = 0; i < lines.length; i++) {
                        if (lines[i].startsWith('ERROR')) {
                            errors++;
                        }
                    }
                    return errors;
                },
            }),
            defineCase({
                name: 'TextDecoder + split(/\\r?\\n/) [UTF-8 input]',
                allocIterations: 20,
                setup: () => ({
                    ...buildLineDataset(LINE_SPLIT_COUNT),
                    decoder: new TextDecoder(),
                }),
                fn({ bytes, decoder }) {
                    const lines = decoder.decode(bytes).split(/\r?\n/);
                    let errors = 0;
                    for (let i = 0; i < lines.length; i++) {
                        if (lines[i].startsWith('ERROR')) {
                            errors++;
                        }
                    }
                    return errors;
                },
            }),
            defineCase({
                name: 'LineSplitter (jsus-store): iterator + reset() [string, no line array]',
                allocIterations: 100,
                setup: () => {
                    const data = buildLineDataset(LINE_SPLIT_COUNT);
                    return {
                        splitter: new LineSplitter(data.text),
                    };
                },
                fn({ splitter }) {
                    splitter.reset();
                    let errors = 0;
                    let step = splitter.next();
                    while (!step.done) {
                        if (step.value.startsWith('ERROR')) {
                            errors++;
                        }
                        step = splitter.next();
                    }
                    return errors;
                },
            }),
            defineCase({
                name: 'LineSplitter (jsus-store): iterator + reset() [Uint8Array, no line array]',
                allocIterations: 100,
                setup: () => {
                    const data = buildLineDataset(LINE_SPLIT_COUNT);
                    return {
                        splitter: new LineSplitter(data.bytes),
                    };
                },
                fn({ splitter }) {
                    splitter.reset();
                    let errors = 0;
                    let step = splitter.next();
                    while (!step.done) {
                        if (step.value.startsWith('ERROR')) {
                            errors++;
                        }
                        step = splitter.next();
                    }
                    return errors;
                },
            }),
        ],
    });

    // --------------------------------------------------------------------------
    // 5. NdjsonParser vs String.prototype.split('\n') + JSON.parse
    // --------------------------------------------------------------------------
    await runSuite({
        name: `NdjsonParser vs split("\\n") + JSON.parse (${NDJSON_ROWS_COUNT} records)`,
        cases: [
            defineCase({
                name: 'String.split("\\n") + JSON.parse [baseline]',
                baseline: true,
                allocIterations: 20,
                setup: () => buildNdjsonDataset(NDJSON_ROWS_COUNT),
                fn({ text }) {
                    const lines = text.split('\n');
                    let amountSum = 0;
                    for (let i = 0; i < lines.length; i++) {
                        const line = lines[i];
                        if (line.length > 0) {
                            const obj = JSON.parse(line) as { amount: number };
                            amountSum += obj.amount;
                        }
                    }
                    return amountSum;
                },
            }),
            defineCase({
                name: 'TextDecoder + split("\\n") + JSON.parse [UTF-8 input]',
                allocIterations: 20,
                setup: () => ({
                    ...buildNdjsonDataset(NDJSON_ROWS_COUNT),
                    decoder: new TextDecoder(),
                }),
                fn({ bytes, decoder }) {
                    const lines = decoder.decode(bytes).split('\n');
                    let amountSum = 0;
                    for (let i = 0; i < lines.length; i++) {
                        const line = lines[i];
                        if (line.length > 0) {
                            const obj = JSON.parse(line) as { amount: number };
                            amountSum += obj.amount;
                        }
                    }
                    return amountSum;
                },
            }),
            defineCase({
                name: 'NdjsonParser (jsus-store): iterator + reset() [string]',
                allocIterations: 50,
                setup: () => {
                    const data = buildNdjsonDataset(NDJSON_ROWS_COUNT);
                    return {
                        parser: new NdjsonParser<{ amount: number }>(data.text),
                    };
                },
                fn({ parser }) {
                    parser.reset();
                    let amountSum = 0;
                    let step = parser.next();
                    while (!step.done) {
                        amountSum += step.value.amount;
                        step = parser.next();
                    }
                    return amountSum;
                },
            }),
            defineCase({
                name: 'NdjsonParser (jsus-store): iterator + reset() [Uint8Array]',
                allocIterations: 50,
                setup: () => {
                    const data = buildNdjsonDataset(NDJSON_ROWS_COUNT);
                    return {
                        parser: new NdjsonParser<{ amount: number }>(data.bytes),
                    };
                },
                fn({ parser }) {
                    parser.reset();
                    let amountSum = 0;
                    let step = parser.next();
                    while (!step.done) {
                        amountSum += step.value.amount;
                        step = parser.next();
                    }
                    return amountSum;
                },
            }),
        ],
    });
}

const entryHref =
    process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
    await runParsingBenchmarks();
}


