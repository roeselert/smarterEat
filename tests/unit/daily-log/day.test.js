import { describe, expect, it } from 'vitest';
import { Day } from '../../../src/smarter-eat/daily-log/entity/day.js';
import {
  FoodEntry,
  normalizeEntryInput,
  normalizeEntryUpdate,
  parseEntryDescription,
  parseEntryKcal,
  parseEntrySource,
} from '../../../src/smarter-eat/daily-log/entity/food-entry.js';
import { MovementEntry } from '../../../src/smarter-eat/daily-log/entity/movement-entry.js';
import {
  TRAFFIC_LIGHT_LABELS,
  TrafficLight,
  classify,
  trafficLightLabel,
} from '../../../src/smarter-eat/daily-log/entity/traffic-light.js';
import { ProfileSnapshot } from '../../../src/smarter-eat/profile/entity/profile-snapshot.js';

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

const SNAPSHOT = { sex: 'female', ageYears: 30, heightCm: 165, weightKg: 60, restingEnergyKcal: 1320 };

function makeDay(overrides = {}) {
  return new Day({
    id: 1,
    dateKey: '2026-05-15',
    profileId: 1,
    snapshot: { ...SNAPSHOT },
    goalOffsetKcal: null,
    foodEntries: [],
    movementEntries: [],
    ...overrides,
  });
}

describe('FoodEntry and MovementEntry validation (FR-6, NFR-2)', () => {
  it('trims descriptions and accepts 1..200 chars', () => {
    expect(parseEntryDescription('  Apfel  ')).toBe('Apfel');
    expect(parseEntryDescription('a')).toBe('a');
    expect(parseEntryDescription('a'.repeat(200))).toBe('a'.repeat(200));
    expectCode(() => parseEntryDescription(''), 'INVALID_DESCRIPTION');
    expectCode(() => parseEntryDescription('   '), 'INVALID_DESCRIPTION');
    expectCode(() => parseEntryDescription('a'.repeat(201)), 'INVALID_DESCRIPTION');
    expectCode(() => parseEntryDescription(null), 'INVALID_DESCRIPTION');
    expectCode(() => parseEntryDescription(42), 'INVALID_DESCRIPTION');
  });

  it('accepts integer kcal 0..20000 and numeric strings', () => {
    expect(parseEntryKcal(0)).toBe(0);
    expect(parseEntryKcal(20000)).toBe(20000);
    expect(parseEntryKcal('420')).toBe(420);
    expect(parseEntryKcal(' 0 ')).toBe(0);
    expect(parseEntryKcal('+250')).toBe(250);
    expectCode(() => parseEntryKcal(-1), 'INVALID_KCAL');
    expectCode(() => parseEntryKcal(20001), 'INVALID_KCAL');
    expectCode(() => parseEntryKcal(1.5), 'INVALID_KCAL');
    expectCode(() => parseEntryKcal('1.5'), 'INVALID_KCAL');
    expectCode(() => parseEntryKcal('abc'), 'INVALID_KCAL');
    expectCode(() => parseEntryKcal(''), 'INVALID_KCAL');
    expectCode(() => parseEntryKcal(null), 'INVALID_KCAL');
    expectCode(() => parseEntryKcal(Number.NaN), 'INVALID_KCAL');
    expectCode(() => parseEntryKcal(Infinity), 'INVALID_KCAL');
  });

  it('restricts source to ai or manual', () => {
    expect(parseEntrySource('ai')).toBe('ai');
    expect(parseEntrySource('manual')).toBe('manual');
    expectCode(() => parseEntrySource('user'), 'INVALID_SOURCE');
    expectCode(() => parseEntrySource(''), 'INVALID_SOURCE');
    expectCode(() => parseEntrySource(undefined), 'INVALID_SOURCE');
  });

  it('normalizes input and update payloads', () => {
    expect(normalizeEntryInput({ description: ' Brot ', kcal: '120', source: 'manual' })).toEqual({
      description: 'Brot',
      kcal: 120,
      source: 'manual',
    });
    expect(normalizeEntryUpdate({ description: 'Brot', kcal: 130, source: 'ai' })).toEqual({
      description: 'Brot',
      kcal: 130,
    });
  });

  it('builds frozen FoodEntry/MovementEntry entities and hydrates rows', () => {
    const food = new FoodEntry({
      id: 4,
      dayId: 2,
      description: ' Haferflocken ',
      kcal: '350',
      source: 'ai',
      createdAt: new Date('2026-05-15T08:00:00Z'),
    });
    expect(food.id).toBe(4);
    expect(food.dayId).toBe(2);
    expect(food.description).toBe('Haferflocken');
    expect(food.kcal).toBe(350);
    expect(food.source).toBe('ai');
    expect(Object.isFrozen(food)).toBe(true);

    const movement = new MovementEntry({
      id: '7',
      dayId: '3',
      description: ' Joggen ',
      kcal: '300',
      source: 'manual',
    });
    expect(movement.id).toBe(7);
    expect(movement.dayId).toBe(3);
    expect(movement.description).toBe('Joggen');
    expect(movement.kcal).toBe(300);

    const fromRow = MovementEntry.fromRow({
      id: 9,
      day_id: 3,
      description: 'Radfahren',
      kcal: 250,
      source: 'ai',
      created_at: null,
      updated_at: null,
    });
    expect(fromRow).toBeInstanceOf(MovementEntry);
    expect(fromRow.id).toBe(9);
    expect(fromRow.dayId).toBe(3);
    expectCode(
      () => new FoodEntry({ description: '', kcal: 1, source: 'manual' }),
      'INVALID_DESCRIPTION',
    );
    expectCode(
      () => new MovementEntry({ description: 'Lauf', kcal: -1, source: 'manual' }),
      'INVALID_KCAL',
    );
    expectCode(
      () => new FoodEntry({ description: 'Apfel', kcal: 50, source: 'x' }),
      'INVALID_SOURCE',
    );
  });
});

describe('TrafficLight classification (FR-8)', () => {
  it('exposes enum and German labels', () => {
    expect(TrafficLight).toEqual({ GREEN: 'green', YELLOW: 'yellow', RED: 'red' });
    expect(TRAFFIC_LIGHT_LABELS).toEqual({ green: 'Grün', yellow: 'Gelb', red: 'Rot' });
    expect(trafficLightLabel('green')).toBe('Grün');
    expect(trafficLightLabel('yellow')).toBe('Gelb');
    expect(trafficLightLabel('red')).toBe('Rot');
    expect(trafficLightLabel('unknown')).toBe('');
  });

  it('uses exact 20% boundaries', () => {
    expect(classify({ effectiveBudgetKcal: 2000, remainingKcal: 400 })).toBe('green');
    expect(classify({ effectiveBudgetKcal: 2000, remainingKcal: 401 })).toBe('green');
    expect(classify({ effectiveBudgetKcal: 2000, remainingKcal: 399 })).toBe('yellow');
    expect(classify({ effectiveBudgetKcal: 2000, remainingKcal: 0 })).toBe('yellow');
    expect(classify({ effectiveBudgetKcal: 2000, remainingKcal: -1 })).toBe('red');
  });

  it('handles negative, zero and fractional budgets without float drift', () => {
    expect(classify({ effectiveBudgetKcal: -100, remainingKcal: -100 })).toBe('red');
    expect(classify({ effectiveBudgetKcal: -100, remainingKcal: 0 })).toBe('green');
    expect(classify({ effectiveBudgetKcal: 0, remainingKcal: 0 })).toBe('green');
    expect(classify({ effectiveBudgetKcal: 0, remainingKcal: -1 })).toBe('red');
    // 5 * 263 = 1315 < 1320; 5 * 264 = 1320 >= 1320
    expect(classify({ effectiveBudgetKcal: 1320, remainingKcal: 264 })).toBe('green');
    expect(classify({ effectiveBudgetKcal: 1320, remainingKcal: 263 })).toBe('yellow');
  });

  it('rejects non-numeric input', () => {
    expect(() => classify({ effectiveBudgetKcal: '2000', remainingKcal: 1 })).toThrow(TypeError);
    expect(() => classify({ effectiveBudgetKcal: 2000, remainingKcal: Number.NaN })).toThrow(
      TypeError,
    );
    expect(() => classify()).toThrow(TypeError);
  });
});

describe('Day entity formulas and invariants (FR-5, FR-7, FR-8)', () => {
  it('computes intake, movement, expenditure, budget and remaining', () => {
    const day = makeDay({
      foodEntries: [
        new FoodEntry({ description: 'Apfel', kcal: 100, source: 'manual' }),
        new FoodEntry({ description: 'Brot', kcal: 250, source: 'ai' }),
      ],
      movementEntries: [new MovementEntry({ description: 'Laufen', kcal: 300, source: 'ai' })],
    });
    expect(day.intakeKcal()).toBe(350);
    expect(day.movementKcal()).toBe(300);
    expect(day.expenditureKcal()).toBe(1620);
    expect(day.effectiveBudgetKcal()).toBe(1620);
    expect(day.remainingKcal()).toBe(1270);
    expect(day.trafficLight()).toBe('green');
    expect(day.hasEntries()).toBe(true);
  });

  it('applies absent, explicit zero, positive and negative goal offsets without clamping', () => {
    const absent = makeDay({ goalOffsetKcal: null });
    expect(absent.effectiveBudgetKcal()).toBe(1320);
    expect(absent.goalOffsetKcal).toBeNull();

    const zero = makeDay({ goalOffsetKcal: 0 });
    expect(zero.goalOffsetKcal).toBe(0);
    expect(zero.effectiveBudgetKcal()).toBe(1320);

    const deficit = makeDay({ goalOffsetKcal: -500 });
    expect(deficit.effectiveBudgetKcal()).toBe(820);
    expect(deficit.remainingKcal()).toBe(820);

    const surplus = makeDay({ goalOffsetKcal: 300 });
    expect(surplus.effectiveBudgetKcal()).toBe(1620);

    const negativeBudget = makeDay({
      snapshot: { ...SNAPSHOT, restingEnergyKcal: 100 },
      goalOffsetKcal: -200,
    });
    expect(negativeBudget.effectiveBudgetKcal()).toBe(-100);
    expect(negativeBudget.remainingKcal()).toBe(-100);
    expect(negativeBudget.trafficLight()).toBe('red');
  });

  it('classifies green at 20%, yellow below 20%/zero and red below zero', () => {
    const green = makeDay({
      foodEntries: [new FoodEntry({ description: 'Essen', kcal: 1056, source: 'manual' })],
    });
    // budget 1320, remaining 264 = 20%
    expect(green.remainingKcal()).toBe(264);
    expect(green.trafficLight()).toBe('green');

    const yellow = makeDay({
      foodEntries: [new FoodEntry({ description: 'Essen', kcal: 1057, source: 'manual' })],
    });
    expect(yellow.remainingKcal()).toBe(263);
    expect(yellow.trafficLight()).toBe('yellow');

    const zeroRemaining = makeDay({
      foodEntries: [new FoodEntry({ description: 'Essen', kcal: 1320, source: 'manual' })],
    });
    expect(zeroRemaining.remainingKcal()).toBe(0);
    expect(zeroRemaining.trafficLight()).toBe('yellow');

    const red = makeDay({
      foodEntries: [new FoodEntry({ description: 'Essen', kcal: 1321, source: 'manual' })],
    });
    expect(red.remainingKcal()).toBe(-1);
    expect(red.trafficLight()).toBe('red');
  });

  it('handles zero budget boundary through goal offset', () => {
    const zeroBudget = makeDay({
      snapshot: { ...SNAPSHOT, restingEnergyKcal: 1320 },
      goalOffsetKcal: -1320,
    });
    expect(zeroBudget.effectiveBudgetKcal()).toBe(0);
    expect(zeroBudget.trafficLight()).toBe('green');

    const overBudget = makeDay({
      snapshot: { ...SNAPSHOT, restingEnergyKcal: 1320 },
      goalOffsetKcal: -1320,
      foodEntries: [new FoodEntry({ description: 'Krümel', kcal: 1, source: 'manual' })],
    });
    expect(overBudget.remainingKcal()).toBe(-1);
    expect(overBudget.trafficLight()).toBe('red');
  });

  it('validates date, snapshot, goal offset and entries', () => {
    expectCode(() => makeDay({ dateKey: '2026-02-30' }), 'INVALID_DATE');
    expectCode(() => makeDay({ dateKey: '15.05.2026' }), 'INVALID_DATE');
    expectCode(() => makeDay({ goalOffsetKcal: 5001 }), 'INVALID_GOAL_OFFSET');
    expectCode(() => makeDay({ goalOffsetKcal: 'abc' }), 'INVALID_GOAL_OFFSET');
    expectCode(() => makeDay({ snapshot: { ...SNAPSHOT, restingEnergyKcal: -1 } }), 'INVALID_PROFILE_SNAPSHOT');
    expect(() => new Day({ dateKey: '2026-05-15' })).toThrow();
  });

  it('has immutable state and no snapshot/goal mutators (regression FR-7)', () => {
    const day = makeDay({ goalOffsetKcal: -200 });
    expect(Object.isFrozen(day)).toBe(true);
    expect(Object.isFrozen(day.foodEntries)).toBe(true);
    expect(Object.isFrozen(day.movementEntries)).toBe(true);
    expect(Object.isFrozen(day.snapshot)).toBe(true);
    expect('setSnapshot' in day).toBe(false);
    expect('setGoalOffset' in day).toBe(false);
    expect('updateSnapshot' in day).toBe(false);
    expect(() => {
      'use strict';
      day.goalOffsetKcal = 100;
    }).toThrow(TypeError);
    expect(() => {
      'use strict';
      day.dateKey = '2026-05-14';
    }).toThrow(TypeError);
  });

  it('FR-6: exposes qualifyingHighCalorieMeal for the recommendation control and no deterministic suggestion method', () => {
    const day = makeDay({
      foodEntries: [
        new FoodEntry({ description: 'Apfel', kcal: 300, source: 'manual' }),
        new FoodEntry({ description: 'Pizza', kcal: 1000, source: 'manual' }),
      ],
      movementEntries: [new MovementEntry({ description: 'Lauf', kcal: 1200, source: 'manual' })],
    });
    expect(day.qualifyingHighCalorieMeal()).toEqual({ description: 'Pizza', kcal: 1000 });
    expect('calorieReductionSuggestion' in day).toBe(false);

    const tieDay = makeDay({
      foodEntries: [
        new FoodEntry({ description: 'Erste', kcal: 800, source: 'manual' }),
        new FoodEntry({ description: 'Zweite', kcal: 800, source: 'manual' }),
      ],
    });
    expect(tieDay.qualifyingHighCalorieMeal()).toEqual({ description: 'Erste', kcal: 800 });

    expect(makeDay().qualifyingHighCalorieMeal()).toBeNull();
  });

  it('hydrates from a row and validates snapshot BMR in snapshot instance', () => {
    const day = Day.fromRow(
      {
        id: '5',
        day_date: '2026-05-14',
        profile_id: '1',
        snapshot_sex: 'male',
        snapshot_age_years: 30,
        snapshot_height_cm: 180,
        snapshot_weight_kg: 80,
        resting_energy_kcal: 1780,
        goal_offset_kcal: 0,
        created_at: new Date('2026-05-14T08:00:00Z'),
        updated_at: new Date('2026-05-14T08:00:00Z'),
      },
      [new FoodEntry({ description: 'Apfel', kcal: 80, source: 'manual' })],
      [],
    );
    expect(day.id).toBe(5);
    expect(day.profileId).toBe(1);
    expect(day.dateKey).toBe('2026-05-14');
    expect(day.snapshot).toBeInstanceOf(ProfileSnapshot);
    expect(day.snapshot.restingEnergyKcal).toBe(1780);
    expect(day.goalOffsetKcal).toBe(0);
    expect(day.intakeKcal()).toBe(80);
    expect(day.hasEntries()).toBe(true);
    expect(makeDay().hasEntries()).toBe(false);
  });
});
