import { describe, expect, it } from 'vitest';
import {
  compareDateKeys,
  formatGermanDate,
  isValidDateKey,
  toLocalDateKey,
} from '../../../src/smarter-eat/daily-log/control/local-date.js';

describe('local-date helpers (A2, FR-6, FR-14)', () => {
  it('formats local calendar dates as YYYY-MM-DD with padding', () => {
    expect(toLocalDateKey(new Date(2026, 4, 15, 10, 30))).toBe('2026-05-15');
    expect(toLocalDateKey(new Date(2026, 0, 5, 0, 0))).toBe('2026-01-05');
    expect(toLocalDateKey(new Date(2025, 11, 31, 23, 59))).toBe('2025-12-31');
    expect(toLocalDateKey(new Date(2024, 1, 29, 12, 0))).toBe('2024-02-29');
  });

  it('uses local timezone components instead of UTC conversion (A2)', () => {
    const lateLocal = new Date(2026, 4, 15, 23, 59, 59);
    const earlyLocal = new Date(2026, 4, 16, 0, 0, 1);
    expect(toLocalDateKey(lateLocal)).toBe('2026-05-15');
    expect(toLocalDateKey(earlyLocal)).toBe('2026-05-16');
  });

  it('rejects invalid Date instances', () => {
    expect(() => toLocalDateKey(new Date('invalid'))).toThrow(TypeError);
    expect(() => toLocalDateKey('2026-05-15')).toThrow(TypeError);
    expect(() => toLocalDateKey(null)).toThrow(TypeError);
  });

  it('validates strict calendar date keys with round-trip checks', () => {
    expect(isValidDateKey('2026-05-15')).toBe(true);
    expect(isValidDateKey('2024-02-29')).toBe(true);
    expect(isValidDateKey('2000-02-29')).toBe(true);
    expect(isValidDateKey('2026-01-01')).toBe(true);
    expect(isValidDateKey('2026-12-31')).toBe(true);

    expect(isValidDateKey('2023-02-29')).toBe(false);
    expect(isValidDateKey('1900-02-29')).toBe(false);
    expect(isValidDateKey('2026-04-31')).toBe(false);
    expect(isValidDateKey('2026-13-01')).toBe(false);
    expect(isValidDateKey('2026-00-10')).toBe(false);
    expect(isValidDateKey('2026-01-00')).toBe(false);
    expect(isValidDateKey('2026-01-32')).toBe(false);
    expect(isValidDateKey('2026-1-01')).toBe(false);
    expect(isValidDateKey('20260101')).toBe(false);
    expect(isValidDateKey('15.05.2026')).toBe(false);
    expect(isValidDateKey('')).toBe(false);
    expect(isValidDateKey(null)).toBe(false);
    expect(isValidDateKey(20260515)).toBe(false);
  });

  it('compares date keys lexically/chronologically', () => {
    expect(compareDateKeys('2026-05-15', '2026-05-15')).toBe(0);
    expect(compareDateKeys('2026-05-14', '2026-05-15')).toBe(-1);
    expect(compareDateKeys('2026-05-16', '2026-05-15')).toBe(1);
    expect(compareDateKeys('2025-12-31', '2026-01-01')).toBe(-1);
    expect(compareDateKeys('2026-05-16', '2026-05-15') > 0).toBe(true);
  });

  it('formats German display dates and tolerates invalid keys', () => {
    expect(formatGermanDate('2026-05-15')).toBe('15.05.2026');
    expect(formatGermanDate('2024-02-29')).toBe('29.02.2024');
    expect(formatGermanDate('2026-02-30')).toBe('');
    expect(formatGermanDate('')).toBe('');
  });
});
