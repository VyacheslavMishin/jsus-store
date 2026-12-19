// tests/errors/std-error.test.ts

import { describe, expect, it } from 'vitest';
import { isStdError, StdError } from '../../src';

describe('StdError & isStdError', () => {
  describe('Construction and monomorphic V8 layout', () => {
    it('initializes default properties in deterministic order', () => {
      const err = new StdError('Something failed');

      expect(err).toBeInstanceOf(Error);
      expect(err.name).toBe('StdError');
      expect(err.message).toBe('Something failed');
      expect(err.code).toBe('ERR_UNKNOWN');
      expect(err.context).toBeUndefined();
      expect(err.cause).toBeUndefined();
      expect(typeof err.stack).toBe('string');
      expect(err.stack!.length).toBeGreaterThan(0);

      // Verify identical property key order across instances with and without options
      const errWithOpts = new StdError('With options', {
        code: 'ERR_CUSTOM',
        context: { attempt: 1 },
        cause: new Error('root'),
      });
      expect(Object.keys(err)).toEqual(Object.keys(errWithOpts));
    });

    it('preserves custom code, typed context, and cause', () => {
      const rootCause = new TypeError('Invalid input');
      const err = new StdError<'ERR_VALIDATION', { field: string; value: number }>(
        'Validation failed',
        {
          code: 'ERR_VALIDATION',
          context: { field: 'port', value: -1 },
          cause: rootCause,
        }
      );

      expect(err.code).toBe('ERR_VALIDATION');
      expect(err.context).toEqual({ field: 'port', value: -1 });
      expect(err.cause).toBe(rootCause);
    });

    it('suppresses stack trace capture when captureStack is false and restores stackTraceLimit', () => {
      const prevLimit = Error.stackTraceLimit;
      const hotErr = new StdError('Hot path error', {
        code: 'ERR_HOT',
        captureStack: false,
      });

      expect(Error.stackTraceLimit).toBe(prevLimit);
      expect(hotErr.code).toBe('ERR_HOT');
      expect(hotErr.message).toBe('Hot path error');
      // In V8, stackTraceLimit = 0 produces a stack string containing only the header (no frames)
      if (typeof hotErr.stack === 'string') {
        expect(hotErr.stack).not.toContain('at ');
      }
    });

    it('supports subclassing with custom name and inherited prototype brand', () => {
      class CustomDomainError extends StdError<'ERR_DOMAIN', { id: string }> {
        public override readonly name = 'CustomDomainError' as const;

        constructor(id: string, cause?: unknown) {
          super(`Domain failure for ${id}`, {
            code: 'ERR_DOMAIN',
            context: { id },
            cause,
          });
        }
      }

      const sub = new CustomDomainError('order-42');
      expect(sub.name).toBe('CustomDomainError');
      expect(sub.code).toBe('ERR_DOMAIN');
      expect(sub.context).toEqual({ id: 'order-42' });
      expect(isStdError(sub)).toBe(true);
      expect(isStdError(sub, 'ERR_DOMAIN')).toBe(true);
      expect(isStdError(sub, 'ERR_OTHER')).toBe(false);
    });
  });

  describe('isStdError cross-realm type guard', () => {
    it('returns false for primitives, null, undefined, and plain objects', () => {
      expect(isStdError(null)).toBe(false);
      expect(isStdError(undefined)).toBe(false);
      expect(isStdError('ERR_UNKNOWN')).toBe(false);
      expect(isStdError(42)).toBe(false);
      expect(isStdError(true)).toBe(false);
      expect(isStdError({})).toBe(false);
      expect(isStdError(new Error('vanilla'))).toBe(false);
      expect(isStdError({ name: 'StdError', code: 'ERR_UNKNOWN', message: 'fake' })).toBe(false);
    });

    it('identifies StdError across realms via Symbol.for prototype brand', () => {
      const foreignProto = Object.create(Error.prototype);
      Object.defineProperty(foreignProto, Symbol.for('jsus-store.StdError'), {
        value: true,
        enumerable: false,
      });
      const foreignError = Object.create(foreignProto);
      foreignError.name = 'StdError';
      foreignError.code = 'ERR_FOREIGN';
      foreignError.message = 'Cross-realm error';

      expect(isStdError(foreignError)).toBe(true);
      expect(isStdError(foreignError, 'ERR_FOREIGN')).toBe(true);
      expect(isStdError(foreignError, 'ERR_MISMATCH')).toBe(false);
    });
  });

  describe('StdError.from normalization', () => {
    it('returns existing StdError instance without reallocating when no overrides are needed', () => {
      const original = new StdError('Original', {
        code: 'ERR_ORIG',
        context: { step: 1 },
      });

      const same = StdError.from(original);
      expect(same).toBe(original);
    });

    it('wraps existing StdError when overrideCode or missing context is provided', () => {
      const original = new StdError('Base error', { code: 'ERR_BASE' });

      const enriched = StdError.from(original, {
        code: 'ERR_OVERRIDDEN',
        overrideCode: true,
        context: { workerId: 3 },
      });

      expect(enriched).not.toBe(original);
      expect(enriched.code).toBe('ERR_OVERRIDDEN');
      expect(enriched.context).toEqual({ workerId: 3 });
      expect(enriched.cause).toBe(original);
      expect(enriched.message).toBe('Base error');
    });

    it('normalizes native Error, string, null, undefined, and structuredClone payloads', () => {
      const nativeErr = new RangeError('Out of bounds');
      const fromNative = StdError.from(nativeErr, { code: 'ERR_RANGE' });
      expect(isStdError(fromNative, 'ERR_RANGE')).toBe(true);
      expect(fromNative.message).toBe('Out of bounds');
      expect(fromNative.cause).toBe(nativeErr);

      const fromStr = StdError.from('plain failure');
      expect(fromStr.code).toBe('ERR_UNKNOWN');
      expect(fromStr.message).toBe('plain failure');
      expect(fromStr.cause).toBe('plain failure');

      const fromNull = StdError.from(null, { fallbackMessage: 'Null thrown' });
      expect(fromNull.message).toBe('Null thrown');

      const fromUndefined = StdError.from(undefined);
      expect(fromUndefined.message).toBe('Undefined error thrown');

      // Simulated structuredClone / postMessage error object (lost prototype & symbol brand)
      const clonedPayload = {
        name: 'TimeoutError',
        code: 'ERR_TIMEOUT',
        message: 'Timed out after 500ms',
        context: { timeoutMs: 500 },
        stack: 'TimeoutError: Timed out after 500ms\n    at test:1:1',
      };
      const restored = StdError.from(clonedPayload);
      expect(isStdError(restored, 'ERR_TIMEOUT')).toBe(true);
      expect(restored.context).toEqual({ timeoutMs: 500 });
      expect(restored.stack).toBe(clonedPayload.stack);
    });
  });
  describe('Go-style cause chain inspection (hasCode & findCause)', () => {
    it('finds matching error codes across multi-layer cause chains including native wrappers', () => {
      const root = new StdError('Socket closed', { code: 'ERR_WS_CLOSED' });
      const middle = new Error('Batch failed', { cause: root });
      const outer = new StdError('Request aborted', {
        code: 'ERR_REQUEST_FAILED',
        cause: middle,
      });

      expect(StdError.hasCode(outer, 'ERR_REQUEST_FAILED')).toBe(true);
      expect(StdError.hasCode(outer, 'ERR_WS_CLOSED')).toBe(true);
      expect(StdError.hasCode(outer, 'ERR_WS_CLOSED', false)).toBe(false);
      expect(StdError.hasCode(outer, 'ERR_NON_EXISTENT')).toBe(false);
      expect(StdError.hasCode(null, 'ERR_UNKNOWN')).toBe(false);
    });

    it('guards against cyclic cause references without infinite loops', () => {
      const errA = new StdError('Error A', { code: 'ERR_A' });
      const errB = new StdError('Error B', { code: 'ERR_B', cause: errA });
      (errA as { cause: unknown }).cause = errB;

      expect(StdError.hasCode(errA, 'ERR_B')).toBe(true);
      expect(StdError.hasCode(errA, 'ERR_MISSING')).toBe(false);

      const found = StdError.findCause(errA, (item) => isStdError(item, 'ERR_MISSING'));
      expect(found).toBeUndefined();
    });

    it('locates and narrows specific causes via findCause()', () => {
      const root = new StdError<'ERR_TIMEOUT', { timeoutMs: number }>('Timed out', {
        code: 'ERR_TIMEOUT',
        context: { timeoutMs: 250 },
      });
      const wrapper = new StdError('Outer failure', {
        code: 'ERR_OUTER',
        cause: root,
      });

      const match = StdError.findCause(
        wrapper,
        (item): item is StdError<'ERR_TIMEOUT', { timeoutMs: number }> =>
          isStdError(item, 'ERR_TIMEOUT')
      );

      expect(match).toBe(root);
      expect(match?.context.timeoutMs).toBe(250);
    });
  });

  describe('Cycle-safe toJSON() serialization', () => {
    it('serializes non-enumerable Error fields, context, and nested causes cleanly', () => {
      const inner = new TypeError('Bad frame');
      const err = new StdError('Parse failure', {
        code: 'ERR_WS_PARSE',
        context: { offset: 12, raw: 'abc' },
        cause: inner,
      });

      const json = err.toJSON();
      expect(json.name).toBe('StdError');
      expect(json.code).toBe('ERR_WS_PARSE');
      expect(json.message).toBe('Parse failure');
      expect(json.context).toEqual({ offset: 12, raw: 'abc' });
      expect(json.cause).toMatchObject({
        name: 'TypeError',
        message: 'Bad frame',
      });
      expect(typeof json.stack).toBe('string');
      expect(() => JSON.stringify(err)).not.toThrow();
    });

    it('handles circular references in context and AggregateError/SuppressedError fields safely', () => {
      const circularCtx: Record<string, unknown> = { step: 'init' };
      circularCtx.self = circularCtx;

      const aggLike = Object.assign(new Error('Multiple failures'), {
        errors: [new StdError('Sub 1', { code: 'ERR_SUB_1' })],
        suppressed: new Error('Cleanup failed'),
      });

      const err = new StdError('Batch error', {
        code: 'ERR_BATCH',
        context: circularCtx,
        cause: aggLike,
      });

      const serialized = JSON.parse(JSON.stringify(err)) as Record<string, unknown>;
      expect(serialized.code).toBe('ERR_BATCH');
      expect((serialized.context as Record<string, unknown>).self).toBe('[Circular]');
      expect(
        ((serialized.cause as Record<string, unknown>).errors as Array<Record<string, unknown>>)[0]
          ?.code
      ).toBe('ERR_SUB_1');
      expect(
        ((serialized.cause as Record<string, unknown>).suppressed as Record<string, unknown>)
          ?.message
      ).toBe('Cleanup failed');
    });
  });
});
