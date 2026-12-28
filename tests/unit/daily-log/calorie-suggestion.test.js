import { describe, expect, it } from 'vitest';
import {
  CALORIE_REDUCTION_RATIO,
  HIGH_CALORIE_MEAL_KCAL,
  buildCalorieReductionSuggestion,
  isHighCalorieMeal,
} from '../../../src/smarter-eat/daily-log/entity/calorie-suggestion.js';
import { Day } from '../../../src/smarter-eat/daily-log/entity/day.js';
import { FoodEntry } from '../../../src/smarter-eat/daily-log/entity/food-entry.js';
import { MovementEntry } from '../../../src/smarter-eat/daily-log/entity/movement-entry.js';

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

describe('Calorie reduction suggestion for high-calorie meals', () => {
  it('detects food entries at or above the high-calorie threshold', () => {
    expect(HIGH_CALORIE_MEAL_KCAL).toBe(500);
    expect(isHighCalorieMeal({ kcal: 499 })).toBe(false);
    expect(isHighCalorieMeal({ kcal: 500 })).toBe(true);
    expect(isHighCalorieMeal({ kcal: 1200 })).toBe(true);
    expect(isHighCalorieMeal(null)).toBe(false);
    expect(isHighCalorieMeal({ kcal: '700' })).toBe(false);
  });

  it('returns no suggestion for low-calorie or missing entries', () => {
    expect(buildCalorieReductionSuggestion(null)).toBeNull();
    expect(buildCalorieReductionSuggestion(makeDay())).toBeNull();
    expect(
      buildCalorieReductionSuggestion(
        makeDay([new FoodEntry({ id: 1, description: 'Apfel', kcal: 120, source: 'manual' })]),
      ),
    ).toBeNull();
  });

  it('ignores movement entries even when they are high in calories', () => {
    const day = makeDay(
      [],
      [new MovementEntry({ id: 1, description: 'Langer Lauf', kcal: 1500, source: 'manual' })],
    );
    expect(buildCalorieReductionSuggestion(day)).toBeNull();
    expect(day.calorieReductionSuggestion()).toBeNull();
  });

  it('suggests a concrete reduction for the highest-calorie meal', () => {
    const day = makeDay([
      new FoodEntry({ id: 4, description: 'Pizza', kcal: 1000, source: 'manual' }),
      new FoodEntry({ id: 5, description: 'Salat', kcal: 300, source: 'ai' }),
      new FoodEntry({ id: 6, description: 'Burger', kcal: 700, source: 'manual' }),
    ]);
    const suggestion = day.calorieReductionSuggestion();

    expect(suggestion).toEqual({
      entryId: 4,
      description: 'Pizza',
      kcal: 1000,
      reductionKcal: Math.round(1000 * CALORIE_REDUCTION_RATIO),
      reducedKcal: 800,
      message:
        'Nächstes Mal: Bei „Pizza“ eine kleinere Portion oder eine kalorienärmere Alternative wählen und so rund 200 kcal (20 % der Kalorien) einsparen – das sind noch etwa 800 kcal.',
    });
  });
});
