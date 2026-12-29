import { describe, expect, it } from 'vitest';
import {
  CalorieRecommendation,
  MAX_MEAL_DESCRIPTION_LENGTH,
  MAX_MEAL_KCAL,
  MAX_RECOMMENDATION_TEXT_LENGTH,
  validateRecommendationText,
} from '../../../src/smarter-eat/calorie-recommendation/entity/calorie-recommendation.js';

function expectCode(fn, code) {
  let caught;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught, `erwartete Fehlercode ${code}`).toBeTruthy();
  expect(caught.code).toBe(code);
  return caught;
}

function validProps(overrides = {}) {
  return {
    dayId: 1,
    mealDescription: 'Pizza Salami',
    mealKcal: 1000,
    text: 'Nächstes Mal bei Pizza Salami eine kleinere Portion wählen und 250 kcal sparen.',
    createdAt: '2026-05-15T09:00:00.000Z',
    updatedAt: '2026-05-15T09:05:00.000Z',
    ...overrides,
  };
}

describe('CalorieRecommendation entity (FR-3, FR-4)', () => {
  it('exposes the documented limits', () => {
    expect(MAX_RECOMMENDATION_TEXT_LENGTH).toBe(500);
    expect(MAX_MEAL_DESCRIPTION_LENGTH).toBe(200);
    expect(MAX_MEAL_KCAL).toBe(20000);
  });

  it('validateRecommendationText trims and accepts 1..500 characters', () => {
    expect(validateRecommendationText('a')).toBe('a');
    expect(validateRecommendationText('  Empfehlung  ')).toBe('Empfehlung');
    expect(validateRecommendationText('x'.repeat(500))).toBe('x'.repeat(500));
    expect(validateRecommendationText(`  ${'x'.repeat(500)}  `)).toHaveLength(500);
  });

  it('validateRecommendationText rejects non-strings, empty values and >500 chars with INVALID_RECOMMENDATION_TEXT', () => {
    for (const invalid of [
      '',
      '   ',
      'x'.repeat(501),
      42,
      null,
      undefined,
      {},
      [],
      true,
    ]) {
      expectCode(() => validateRecommendationText(invalid), 'INVALID_RECOMMENDATION_TEXT');
    }
  });

  it('constructs a frozen entity, trims description and text and keeps timestamps', () => {
    const entity = new CalorieRecommendation(
      validProps({
        dayId: '7',
        mealDescription: '  Pizza Salami  ',
        mealKcal: 1000,
        text: '  Kleinere Portion spart 250 kcal.  ',
      }),
    );
    expect(entity).toBeInstanceOf(CalorieRecommendation);
    expect(entity.dayId).toBe(7);
    expect(entity.mealDescription).toBe('Pizza Salami');
    expect(entity.mealKcal).toBe(1000);
    expect(entity.text).toBe('Kleinere Portion spart 250 kcal.');
    expect(entity.createdAt).toBe('2026-05-15T09:00:00.000Z');
    expect(entity.updatedAt).toBe('2026-05-15T09:05:00.000Z');
    expect(Object.isFrozen(entity)).toBe(true);
    expect(() => {
      'use strict';
      entity.text = 'geändert';
    }).toThrow(TypeError);
  });

  it('defaults timestamps to null and accepts boundary values', () => {
    const entity = new CalorieRecommendation({
      dayId: Number.MAX_SAFE_INTEGER,
      mealDescription: 'x'.repeat(200),
      mealKcal: 0,
      text: 'y'.repeat(500),
    });
    expect(entity.createdAt).toBeNull();
    expect(entity.updatedAt).toBeNull();

    const max = new CalorieRecommendation(
      validProps({ mealKcal: MAX_MEAL_KCAL, mealDescription: 'x'.repeat(200) }),
    );
    expect(max.mealKcal).toBe(20000);
    expect(max.mealDescription).toHaveLength(200);
  });

  it('rejects invalid dayId, mealDescription, mealKcal and text with typed errors', () => {
    for (const dayId of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, null, undefined, 'abc']) {
      expectCode(
        () => new CalorieRecommendation(validProps({ dayId })),
        'INVALID_RECOMMENDATION',
      );
    }
    for (const mealDescription of ['', '   ', 'x'.repeat(201), 42, null, undefined]) {
      expectCode(
        () => new CalorieRecommendation(validProps({ mealDescription })),
        'INVALID_RECOMMENDATION',
      );
    }
    for (const mealKcal of [-1, 20001, 1.5, '1000', null, undefined, Number.NaN, Infinity]) {
      expectCode(
        () => new CalorieRecommendation(validProps({ mealKcal })),
        'INVALID_RECOMMENDATION',
      );
    }
    for (const text of ['', '   ', 'x'.repeat(501), 42, null]) {
      expectCode(
        () => new CalorieRecommendation(validProps({ text })),
        'INVALID_RECOMMENDATION_TEXT',
      );
    }
  });

  it('matchesMeal trims the description and compares numeric kcal', () => {
    const entity = new CalorieRecommendation(validProps());
    expect(entity.matchesMeal({ description: 'Pizza Salami', kcal: 1000 })).toBe(true);
    expect(entity.matchesMeal({ description: '  Pizza Salami  ', kcal: '1000' })).toBe(true);
    expect(entity.matchesMeal({ description: 'Pizza Salami', kcal: 999 })).toBe(false);
    expect(entity.matchesMeal({ description: 'Pizza Margherita', kcal: 1000 })).toBe(false);
    expect(entity.matchesMeal({ description: null, kcal: 1000 })).toBe(false);
    expect(entity.matchesMeal({ description: undefined, kcal: 1000 })).toBe(false);
    expect(entity.matchesMeal()).toBe(false);
  });

  it('maps database rows via fromRow', () => {
    const entity = CalorieRecommendation.fromRow({
      day_id: '12',
      meal_description: ' Burger ',
      meal_kcal: '750',
      recommendation_text: ' Halbe Portion spart 375 kcal. ',
      created_at: new Date('2026-05-15T09:00:00.000Z'),
      updated_at: new Date('2026-05-15T09:05:00.000Z'),
    });
    expect(entity.dayId).toBe(12);
    expect(entity.mealDescription).toBe('Burger');
    expect(entity.mealKcal).toBe(750);
    expect(entity.text).toBe('Halbe Portion spart 375 kcal.');
    expect(entity.createdAt).toEqual(new Date('2026-05-15T09:00:00.000Z'));
    expect(entity.updatedAt).toEqual(new Date('2026-05-15T09:05:00.000Z'));
  });
});
