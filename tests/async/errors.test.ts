// tests/async/errors.test.ts

import { describe, expect, it } from 'vitest';
import { isTimeoutError, TimeoutError } from '../../src';

describe('Async Errors (TimeoutError & isTimeoutError)', () => {
  describe('TimeoutError construction and properties', () => {
    it('initializes default message, code, name, timeoutMs, and undefined cause', () => {
      const err = new TimeoutError(250);

      expect(err).toBeInstanceOf(Error);
      expect(err.name).toBe('TimeoutError');
      expect(err.code).toBe('ERR_TIMEOUT');
      expect(err.timeoutMs).toBe(250);
      expect(err.message).toBe('Operation timed out after 250ms');
      expect(err.cause).toBeUndefined();
    });

    it('accepts custom message and cause', () => {
      const rootCause = new Error('Socket hang up');
      const err = new TimeoutError(5000, 'Custom deadline exceeded', rootCause);

      expect(err.name).toBe('TimeoutError');
      expect(err.code).toBe('ERR_TIMEOUT');
      expect(err.timeoutMs).toBe(5000);
      expect(err.message).toBe('Custom deadline exceeded');
      expect(err.cause).toBe(rootCause);
    });
  });

  describe('isTimeoutError structural type-guard', () => {
    it('returns true for TimeoutError instances and branded cross-realm equivalents, rejecting unbranded plain objects', () => {
      const err = new TimeoutError(100);

      const foreignProto = Object.create(Error.prototype);
      Object.defineProperty(foreignProto, Symbol.for('jsus-store.StdError'), {
        value: true,
        enumerable: false,
      });
      const crossRealmTimeout = Object.assign(Object.create(foreignProto), {
        name: 'TimeoutError',
        code: 'ERR_TIMEOUT',
        timeoutMs: 100,
        message: 'Timed out',
      });

      const unbrandedPlainObject = {
        name: 'TimeoutError',
        code: 'ERR_TIMEOUT',
        timeoutMs: 100,
        message: 'Timed out',
      };

      expect(isTimeoutError(err)).toBe(true);
      expect(isTimeoutError(crossRealmTimeout)).toBe(true);
      expect(isTimeoutError(unbrandedPlainObject)).toBe(false);
    });


    it('returns false for primitives, null, generic Errors, and partial objects', () => {
      expect(isTimeoutError(null)).toBe(false);
      expect(isTimeoutError(undefined)).toBe(false);
      expect(isTimeoutError('ERR_TIMEOUT')).toBe(false);
      expect(isTimeoutError(42)).toBe(false);
      expect(isTimeoutError(new Error('Generic error'))).toBe(false);
      expect(isTimeoutError({ name: 'TimeoutError' })).toBe(false);
      expect(isTimeoutError({ code: 'ERR_TIMEOUT' })).toBe(false);
      expect(isTimeoutError({ name: 'OtherError', code: 'ERR_TIMEOUT' })).toBe(false);
    });
  });
});
