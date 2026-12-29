import { describe, expect, it } from 'vitest';
import * as calorieSuggestionModule from '../../../src/smarter-eat/daily-log/entity/calorie-suggestion.js';
import {
  HIGH_CALORIE_MEAL_KCAL,
  isHighCalorieMeal,
  selectQualifyingMeal,
} from '../../../src/smarter-eat/daily-log/entity/calorie-suggestion.js';
import { Day } from '../../../src/smarter-eat/daily-log/entity/day.js';
import { FoodEntry } from '../../../src/smarter-eat/daily-log/entity/food-entry.js';
import { MovementEntry } from '../../../src/smarter-eat/daily-log/entity/movement-entry.js';
import { readRepoText } from '../../helpers/repo.js';

function makeDay(foodEntries = [], movementEntries = []) {
  return new Day({
    id: 1,
    dateKey: '2026-05-15',
    profileId: 1,
    snapshot: {
      sex: 'male',
      ageYears: 30,
      heightCm: 180,
      weightKg: 80,
      restingEnergyKcal: 1780,
    },
    foodEntries,
    movementEntries,
  });
}

function food(id, description, kcal) {
  return new FoodEntry({ id, description, kcal, source: 'manual' });
}

describe('Qualifying high-calorie meal selection (FR-3, FR-6)', () => {
  it('keeps the exact 500 kcal threshold and accepts finite numeric kcal only', () => {
    expect(HIGH_CALORIE_MEAL_KCAL).toBe(500);
    expect(isHighCalorieMeal({ kcal: 499 })).toBe(false);
    expect(isHighCalorieMeal({ kcal: 500 })).toBe(true);
    expect(isHighCalorieMeal({ kcal: 1200 })).toBe(true);
    expect(isHighCalorieMeal({ kcal: 0 })).toBe(false);
    expect(isHighCalorieMeal(null)).toBe(false);
    expect(isHighCalorieMeal(undefined)).toBe(false);
    expect(isHighCalorieMeal({ kcal: '700' })).toBe(false);
    expect(isHighCalorieMeal({ kcal: Number.NaN })).toBe(false);
    expect(isHighCalorieMeal({ kcal: Infinity })).toBe(false);
  });

  it('returns null when there are no food entries or none reaches the threshold', () => {
    expect(selectQualifyingMeal(null)).toBeNull();
    expect(selectQualifyingMeal(undefined)).toBeNull();
    expect(selectQualifyingMeal({})).toBeNull();
    expect(selectQualifyingMeal(makeDay())).toBeNull();
    expect(
      selectQualifyingMeal(makeDay([food(1, 'Apfel', 120), food(2, 'Brot', 499)])),
    ).toBeNull();
    expect(makeDay().qualifyingHighCalorieMeal()).toBeNull();
  });

  it('ignores movement entries even when they are high in calories', () => {
    const day = makeDay(
      [],
      [new MovementEntry({ id: 1, description: 'Langer Lauf', kcal: 1500, source: 'manual' })],
    );
    expect(selectQualifyingMeal(day)).toBeNull();
    expect(day.qualifyingHighCalorieMeal()).toBeNull();
  });

  it('selects the highest-calorie food entry, including exact threshold and low entries ignored', () => {
    const day = makeDay([
      food(1, 'Apfel', 300),
      food(2, 'Pizza', 1000),
      food(3, 'Salat', 500),
      food(4, 'Burger', 700),
    ]);
    expect(selectQualifyingMeal(day)).toEqual({ description: 'Pizza', kcal: 1000 });
    expect(day.qualifyingHighCalorieMeal()).toEqual({ description: 'Pizza', kcal: 1000 });

    const exact = makeDay([food(5, 'Genau', 500)]);
    expect(exact.qualifyingHighCalorieMeal()).toEqual({ description: 'Genau', kcal: 500 });
  });

  it('keeps the first highest-calorie entry in foodEntries order on ties', () => {
    const day = makeDay([
      food(10, 'Erste Pizza', 1000),
      food(11, 'Zweite Pizza', 1000),
      food(12, 'Dritte Pizza', 1000),
    ]);
    expect(day.qualifyingHighCalorieMeal()).toEqual({
      description: 'Erste Pizza',
      kcal: 1000,
    });
  });

  it('removes deterministic suggestion builders and fallback text from the source (FR-6)', () => {
    expect('CALORIE_REDUCTION_RATIO' in calorieSuggestionModule).toBe(false);
    expect('buildCalorieReductionSuggestion' in calorieSuggestionModule).toBe(false);
    expect('calorieReductionSuggestion' in Day.prototype).toBe(false);

    const source = readRepoText('src/smarter-eat/daily-log/entity/calorie-suggestion.js');
    expect(source).not.toContain('CALORIE_REDUCTION_RATIO');
    expect(source).not.toContain('buildCalorieReductionSuggestion');
    expect(source).not.toContain('Nächstes Mal');
    expect(source).not.toContain('kleinere Portion');
    expect(source).not.toContain('einsparen');

    const entryForm = readRepoText('src/smarter-eat/daily-log/boundary/entry-form.js');
    expect(entryForm).not.toContain('calorie-suggestion');
    expect(entryForm).not.toContain('buildCalorieReductionSuggestion');
    expect(entryForm).not.toContain('calorieReductionSuggestion');
  });
});
