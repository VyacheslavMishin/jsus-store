import { describe, it, expect, expectTypeOf } from 'vitest';
import {
    ASCII_TABLE,
    CharClass,
    createCharTable,
    createPatternParser,
    isParseError,
    StdError,
} from '../../src';
import type { IPatternParser } from '../../src';

describe('parsing DSL: createPatternParser()', () => {
    it('parses structured HTTP access log lines and infers exact compile-time result types', () => {
        const hostTable = createCharTable(
            [{ mask: CharClass.Custom, chars: '.-' }],
            ASCII_TABLE
        );
        const ipTable = createCharTable(
            [{ mask: CharClass.Custom, chars: '.' }],
            ASCII_TABLE
        );

        const logParser = createPatternParser()
            .captureWhile('ip', CharClass.Digit | CharClass.Custom, { table: ipTable, min: 7 })
            .literal(' - [')
            .captureUntil('timestamp', ']', { consumeDelimiter: true, min: 1 })
            .literal(' "')
            .captureOneOf('method', ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] as const)
            .literal(' ')
            .captureUntil('path', CharClass.Whitespace, { consumeDelimiter: true, min: 1 })
            .literal('HTTP/')
            .captureWhile('httpVersion', CharClass.Digit | CharClass.Custom, { table: hostTable })
            .literal('" ')
            .captureInt('status')
            .literal(' ')
            .captureFloat('latencyMs')
            .literal('ms ')
            .captureDelimited('userAgent', '"', '"', { escape: '\\' })
            .end()
            .compile();

        interface IExpectedLog {
            readonly ip: string;
            readonly timestamp: string;
            readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
            readonly path: string;
            readonly httpVersion: string;
            readonly status: number;
            readonly latencyMs: number;
            readonly userAgent: string;
        }

        expectTypeOf(logParser).toExtend<IPatternParser<IExpectedLog>>();

        const line =
            '192.168.1.42 - [20/Dec/2026:23:30:00 +0700] "POST /api/v1/orders HTTP/1.1" 201 14.75ms "Mozilla/5.0 \\"Custom\\""';

        const parsed = logParser.parse(line);
        expect(parsed).toEqual({
            ip: '192.168.1.42',
            timestamp: '20/Dec/2026:23:30:00 +0700',
            method: 'POST',
            path: '/api/v1/orders',
            httpVersion: '1.1',
            status: 201,
            latencyMs: 14.75,
            userAgent: 'Mozilla/5.0 \\"Custom\\"',
        });

        // Identical parsing directly from UTF-8 Uint8Array
        const encoder = new TextEncoder();
        expect(logParser.parse(encoder.encode(line))).toEqual(parsed);
    });
    it('parses URLs with optional port/query/fragment, longest-first oneOf, and reusable out buffer', () => {
        const hostStopTable = createCharTable([{ mask: CharClass.Custom, chars: ':/?#' }]);
        const pathStopTable = createCharTable([{ mask: CharClass.Custom, chars: '?#' }]);

        const urlParser = createPatternParser()
            .captureOneOf('scheme', ['http', 'https', 'ws', 'wss'] as const)
            .literal('://')
            .captureUntil('host', hostStopTable, { allowEOF: true, min: 1 })
            .optional((sub) => sub.literal(':').captureInt('port', { allowSign: false }))
            .optional((sub) =>
                sub.captureUntil('path', pathStopTable, { allowEOF: true, min: 1 })
            )
            .optional((sub) =>
                sub.literal('?').captureUntil('query', '#', { allowEOF: true })
            )
            .optional((sub) => sub.literal('#').captureRest('fragment'))
            .end()
            .compile();

        // Reuse single monomorphic output object across multiple calls
        const out = urlParser.createResult();
        expect(out).toEqual({
            scheme: undefined,
            host: undefined,
            port: undefined,
            path: undefined,
            query: undefined,
            fragment: undefined,
        });

        // 'https' must not be shadowed by shorter 'http'
        const fullUrl = 'https://example.com' + ':8443/v2/items?active=1&sort=asc#top';
        const full = urlParser.parse(fullUrl, out);
        expect(full).toBe(out);
        expect(full).toEqual({
            scheme: 'https',
            host: 'example.com',
            port: 8443,
            path: '/v2/items',
            query: 'active=1&sort=asc',
            fragment: 'top',
        });

        // Subsequent parse with fewer optional segments must cleanly reset stale optional fields
        const minimal = urlParser.tryParse('http://localhost', out);
        expect(minimal).toBe(out);
        expect(minimal).toEqual({
            scheme: 'http',
            host: 'localhost',
            port: undefined,
            path: undefined,
            query: undefined,
            fragment: undefined,
        });
    });
    it('supports skipWhitespace, skipChars, captureBool, bounded captureWhile, and custom() extractors', () => {
        const emailDomainTable = createCharTable(
            [{ mask: CharClass.Custom, chars: '.-' }],
            ASCII_TABLE
        );

        const contactParser = createPatternParser()
            .skipWhitespace(true)
            .oneOf(['+7', '8'])
            .skipChars(CharClass.Whitespace)
            .literal('(')
            .captureWhile('areaCode', CharClass.Digit, { min: 3, max: 3 })
            .literal(')')
            .skipWhitespace()
            .captureWhile('localNumber', CharClass.Digit, { min: 7, max: 7 })
            .skipWhitespace()
            .literal('verified=')
            .captureBool('verified')
            .skipWhitespace()
            .custom('email', (scanner) => {
                const start = scanner.offset;
                const userCount = scanner.eatWhile(CharClass.AlphaNum | CharClass.Custom, emailDomainTable);
                if (userCount === 0 || !scanner.eat(64)) {
                    // '@'
                    return undefined;
                }
                const domCount = scanner.eatWhile(CharClass.AlphaNum | CharClass.Custom, emailDomainTable);
                if (domCount < 3) {
                    return undefined;
                }
                return scanner.slice(start, scanner.offset);
            })
            .skipWhitespace(true)
            .end()
            .compile();

        const ok = contactParser.parse('  +7 (913) 5551234  verified=true  user.name@example.org \n');
        expect(ok).toEqual({
            areaCode: '913',
            localNumber: '5551234',
            verified: true,
            email: 'user.name@example.org',
        });

        // '0' and 'false' booleans, '8' prefix
        const second = contactParser.tryParse('8(495)1234567 verified=0 admin@corp.io');
        expect(second).toEqual({
            areaCode: '495',
            localNumber: '1234567',
            verified: false,
            email: 'admin@corp.io',
        });

        // Fails when areaCode has more than 3 digits (max: 3 leaves 4th digit unconsumed before ')')
        expect(contactParser.tryParse('+7 (9130) 5551234 verified=1 a@b.co')).toBeNull();

        // Fails when custom() returns undefined
        expect(contactParser.tryParse('+7 (913) 5551234 verified=false invalid-email')).toBeNull();
    });
    it('handles nested optional sub-patterns cleanly via mark pool and produces diagnostic ParseError on mismatch', () => {
        const nestedParser = createPatternParser()
            .captureWhile('name', CharClass.Alpha)
            .optional((outer) =>
                outer
                    .literal('<')
                    .captureWhile('generic', CharClass.Alpha)
                    .optional((inner) => inner.literal('=').captureInt('defaultVal'))
                    .literal('>')
            )
            .end()
            .compile();

        expect(nestedParser.parse('Array<number=0>')).toEqual({
            name: 'Array',
            generic: 'number',
            defaultVal: 0,
        });

        expect(nestedParser.parse('Promise<string>')).toEqual({
            name: 'Promise',
            generic: 'string',
            defaultVal: undefined,
        });

        // Partial match inside outer optional (`Map<string` without closing `>`) must rewind outer completely
        expect(nestedParser.tryParse('Map<string')).toBeNull();
        expect(nestedParser.parse('PlainType')).toEqual({
            name: 'PlainType',
            generic: undefined,
            defaultVal: undefined,
        });

        // Structured ParseError diagnostics on parse() failure
        let caught: unknown;
        try {
            nestedParser.parse('Vector<int> trailing');
        } catch (err) {
            caught = err;
        }

        expect(isParseError(caught)).toBe(true);
        if (isParseError(caught)) {
            expect(caught.line).toBe(1);
            expect(caught.column).toBe(12);
            expect(caught.expected).toBe('EOF');
            expect(caught.snippet).toContain('Vector<int> trailing');
        }
    });

    it('executes in strict linear O(N) time on adversarial ReDoS-like inputs without backtracking', () => {
        // Classic catastrophic backtracking shape `(a+)+b` modeled via linear scanner steps
        const parser = createPatternParser()
            .captureWhile('prefix', CharClass.Alpha, { min: 1 })
            .literal('b')
            .end()
            .compile();

        const adversarial = 'a'.repeat(100_000) + '!';
        const t0 = performance.now();
        const res = parser.tryParse(adversarial);
        const elapsedMs = performance.now() - t0;

        expect(res).toBeNull();
        // Should complete in a few milliseconds (linear single pass, zero backtracking)
        expect(elapsedMs).toBeLessThan(250);
    });
    it('validates builder configuration arguments eagerly with StdError', () => {
        expect(() => createPatternParser().literal('')).toThrow(StdError);
        expect(() => createPatternParser().oneOf([])).toThrow(StdError);
        expect(() => createPatternParser().captureOneOf('', ['a'])).toThrow(StdError);
        expect(() => createPatternParser().captureOneOf('k', [])).toThrow(StdError);
        expect(() => createPatternParser().captureWhile('k', CharClass.Digit, { min: -1 })).toThrow(
            StdError
        );
        expect(() =>
            createPatternParser().captureWhile('k', CharClass.Digit, { min: 5, max: 3 })
        ).toThrow(StdError);
        expect(() => createPatternParser().captureUntil('k', '', { min: 0 })).toThrow(StdError);
        expect(() => createPatternParser().captureUntil('k', 0)).toThrow(StdError);
        expect(() => createPatternParser().captureDelimited('k', '<<', '>')).toThrow(StdError);
        expect(() =>
            createPatternParser().custom('k', null as unknown as () => undefined)
        ).toThrow(StdError);
    });
});




