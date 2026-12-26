import { describe, expect, it } from 'vitest';
import { Profile } from '../../../src/smarter-eat/profile/entity/profile.js';
import { ProfileSnapshot } from '../../../src/smarter-eat/profile/entity/profile-snapshot.js';
import { GoalOffset, GOAL_OFFSET_MAX, GOAL_OFFSET_MIN } from '../../../src/smarter-eat/profile/entity/goal-offset.js';
import { Sex, SEX_VALUES, assertSex, isValidSex } from '../../../src/smarter-eat/profile/entity/sex.js';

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

const BASE_PROFILE = {
  sex: 'male',
  ageYears: 30,
  heightCm: 180,
  weightKg: 80,
  goalOffsetKcal: null,
};

describe('Sex (FR-3)', () => {
  it('exposes the two supported sexes', () => {
    expect(Sex.MALE).toBe('male');
    expect(Sex.FEMALE).toBe('female');
    expect(SEX_VALUES).toEqual(['male', 'female']);
    expect(isValidSex('male')).toBe(true);
    expect(isValidSex('female')).toBe(true);
    expect(isValidSex('')).toBe(false);
    expect(isValidSex('other')).toBe(false);
    expect(isValidSex(null)).toBe(false);
    expect(assertSex('female')).toBe('female');
  });

  it('rejects unsupported sex with INVALID_SEX', () => {
    expectCode(() => assertSex('divers'), 'INVALID_SEX');
    expectCode(() => assertSex(undefined), 'INVALID_SEX');
  });
});

describe('GoalOffset (FR-5)', () => {
  it('parses absent values as null', () => {
    expect(GoalOffset.parse(null)).toBeNull();
    expect(GoalOffset.parse(undefined)).toBeNull();
    expect(GoalOffset.parse('')).toBeNull();
    expect(GoalOffset.parse('   ')).toBeNull();
    expect(GoalOffset.from('')).toBeNull();
  });

  it('accepts boundaries and explicit zero distinctly from absent', () => {
    expect(new GoalOffset(0).kcal).toBe(0);
    expect(Object.is(new GoalOffset(0).kcal, 0)).toBe(true);
    expect(GoalOffset.parse(0).kcal).toBe(0);
    expect(GoalOffset.parse('0').kcal).toBe(0);
    expect(GoalOffset.parse('+0').kcal).toBe(0);
    expect(GoalOffset.parse(-0).kcal).toBe(0);
    expect(GoalOffset.parse(GOAL_OFFSET_MIN).kcal).toBe(-5000);
    expect(GoalOffset.parse(GOAL_OFFSET_MAX).kcal).toBe(5000);
    expect(GoalOffset.parse(' -500 ').kcal).toBe(-500);
    expect(GoalOffset.parse('+250').kcal).toBe(250);
  });

  it('rejects out-of-range, non-integer and unsupported values', () => {
    expectCode(() => GoalOffset.parse(-5001), 'INVALID_GOAL_OFFSET');
    expectCode(() => GoalOffset.parse(5001), 'INVALID_GOAL_OFFSET');
    expectCode(() => new GoalOffset(-5001), 'INVALID_GOAL_OFFSET');
    expectCode(() => new GoalOffset(5001), 'INVALID_GOAL_OFFSET');
    expectCode(() => GoalOffset.parse(1.5), 'INVALID_GOAL_OFFSET');
    expectCode(() => GoalOffset.parse('1.5'), 'INVALID_GOAL_OFFSET');
    expectCode(() => GoalOffset.parse('abc'), 'INVALID_GOAL_OFFSET');
    expectCode(() => GoalOffset.parse('1e3'), 'INVALID_GOAL_OFFSET');
    expectCode(() => GoalOffset.parse(Number.NaN), 'INVALID_GOAL_OFFSET');
    expectCode(() => GoalOffset.parse(Infinity), 'INVALID_GOAL_OFFSET');
    expectCode(() => GoalOffset.parse({}), 'INVALID_GOAL_OFFSET');
    expectCode(() => GoalOffset.parse(true), 'INVALID_GOAL_OFFSET');
  });

  it('adjusts expenditure and validates input', () => {
    expect(new GoalOffset(-500).adjust(2000)).toBe(1500);
    expect(new GoalOffset(300).adjust(2000)).toBe(2300);
    expect(new GoalOffset(0).adjust(2000)).toBe(2000);
    expect(() => new GoalOffset(0).adjust('2000')).toThrow(TypeError);
    expect(() => new GoalOffset(0).adjust(Number.NaN)).toThrow(TypeError);
  });

  it('is immutable', () => {
    const offset = new GoalOffset(100);
    expect(Object.isFrozen(offset)).toBe(true);
    expect(() => {
      'use strict';
      offset.kcal = 200;
    }).toThrow(TypeError);
  });
});

describe('Profile (FR-3, FR-4, FR-5)', () => {
  it('constructs a valid profile and freezes it', () => {
    const profile = new Profile(BASE_PROFILE);
    expect(profile.id).toBe(1);
    expect(profile.sex).toBe('male');
    expect(profile.ageYears).toBe(30);
    expect(profile.heightCm).toBe(180);
    expect(profile.weightKg).toBe(80);
    expect(profile.goalOffsetKcal).toBeNull();
    expect(profile.goalOffset).toBeNull();
    expect(Object.isFrozen(profile)).toBe(true);
  });

  it('accepts all inclusive field boundaries', () => {
    expect(new Profile({ ...BASE_PROFILE, ageYears: 1 }).ageYears).toBe(1);
    expect(new Profile({ ...BASE_PROFILE, ageYears: 120 }).ageYears).toBe(120);
    expect(new Profile({ ...BASE_PROFILE, heightCm: 50 }).heightCm).toBe(50);
    expect(new Profile({ ...BASE_PROFILE, heightCm: 250 }).heightCm).toBe(250);
    expect(new Profile({ ...BASE_PROFILE, weightKg: 20 }).weightKg).toBe(20);
    expect(new Profile({ ...BASE_PROFILE, weightKg: 400 }).weightKg).toBe(400);
    expect(new Profile({ ...BASE_PROFILE, goalOffsetKcal: -5000 }).goalOffsetKcal).toBe(-5000);
    expect(new Profile({ ...BASE_PROFILE, goalOffsetKcal: 5000 }).goalOffsetKcal).toBe(5000);
    expect(new Profile({ ...BASE_PROFILE, goalOffsetKcal: 0 }).goalOffsetKcal).toBe(0);
  });

  it('accepts numeric strings and trims them', () => {
    const profile = new Profile({
      sex: 'female',
      ageYears: ' 30 ',
      heightCm: '165',
      weightKg: ' 60.5 ',
      goalOffsetKcal: ' -250 ',
    });
    expect(profile.ageYears).toBe(30);
    expect(profile.heightCm).toBe(165);
    expect(profile.weightKg).toBe(60.5);
    expect(profile.goalOffsetKcal).toBe(-250);
    expect(profile.goalOffset.kcal).toBe(-250);
  });

  it('rejects invalid sex, age, height, weight and goal offset with typed codes', () => {
    expectCode(() => new Profile({ ...BASE_PROFILE, sex: 'x' }), 'INVALID_SEX');
    expectCode(() => new Profile({ ...BASE_PROFILE, sex: '' }), 'INVALID_SEX');
    expectCode(() => new Profile({ ...BASE_PROFILE, ageYears: 0 }), 'INVALID_AGE');
    expectCode(() => new Profile({ ...BASE_PROFILE, ageYears: 121 }), 'INVALID_AGE');
    expectCode(() => new Profile({ ...BASE_PROFILE, ageYears: 30.5 }), 'INVALID_AGE');
    expectCode(() => new Profile({ ...BASE_PROFILE, ageYears: '30.5' }), 'INVALID_AGE');
    expectCode(() => new Profile({ ...BASE_PROFILE, ageYears: '' }), 'INVALID_AGE');
    expectCode(() => new Profile({ ...BASE_PROFILE, ageYears: 'abc' }), 'INVALID_AGE');
    expectCode(() => new Profile({ ...BASE_PROFILE, ageYears: null }), 'INVALID_AGE');
    expectCode(() => new Profile({ ...BASE_PROFILE, heightCm: 49 }), 'INVALID_HEIGHT');
    expectCode(() => new Profile({ ...BASE_PROFILE, heightCm: 251 }), 'INVALID_HEIGHT');
    expectCode(() => new Profile({ ...BASE_PROFILE, heightCm: 180.2 }), 'INVALID_HEIGHT');
    expectCode(() => new Profile({ ...BASE_PROFILE, heightCm: '180.2' }), 'INVALID_HEIGHT');
    expectCode(() => new Profile({ ...BASE_PROFILE, heightCm: '' }), 'INVALID_HEIGHT');
    expectCode(() => new Profile({ ...BASE_PROFILE, weightKg: 19.99 }), 'INVALID_WEIGHT');
    expectCode(() => new Profile({ ...BASE_PROFILE, weightKg: 400.01 }), 'INVALID_WEIGHT');
    expectCode(() => new Profile({ ...BASE_PROFILE, weightKg: 'abc' }), 'INVALID_WEIGHT');
    expectCode(() => new Profile({ ...BASE_PROFILE, weightKg: '' }), 'INVALID_WEIGHT');
    expectCode(() => new Profile({ ...BASE_PROFILE, weightKg: null }), 'INVALID_WEIGHT');
    expectCode(() => new Profile({ ...BASE_PROFILE, goalOffsetKcal: -5001 }), 'INVALID_GOAL_OFFSET');
    expectCode(() => new Profile({ ...BASE_PROFILE, goalOffsetKcal: 5001 }), 'INVALID_GOAL_OFFSET');
    expectCode(() => new Profile({ ...BASE_PROFILE, goalOffsetKcal: 1.5 }), 'INVALID_GOAL_OFFSET');
    expectCode(() => new Profile({ ...BASE_PROFILE, goalOffsetKcal: '1.5' }), 'INVALID_GOAL_OFFSET');
  });

  it('rounds weight decimals when valid (80.5 is inside 20..400)', () => {
    expect(new Profile({ ...BASE_PROFILE, weightKg: 80.5 }).weightKg).toBe(80.5);
  });

  it('calculates Mifflin-St Jeor resting energy with exact examples (FR-4)', () => {
    const male = new Profile({ sex: 'male', ageYears: 30, heightCm: 180, weightKg: 80 });
    expect(male.restingEnergyKcal()).toBe(1780);

    const female = new Profile({ sex: 'female', ageYears: 30, heightCm: 165, weightKg: 60 });
    expect(female.restingEnergyKcal()).toBe(1320);
  });

  it('rounds resting energy to nearest integer', () => {
    const profile = new Profile({ sex: 'female', ageYears: 30, heightCm: 165, weightKg: 60 });
    // raw = 600 + 1031.25 - 150 - 161 = 1320.25
    const raw = 10 * 60 + 6.25 * 165 - 5 * 30 - 161;
    expect(raw).toBeCloseTo(1320.25, 5);
    expect(profile.restingEnergyKcal()).toBe(Math.round(raw));
  });

  it('creates an immutable snapshot with matching values (FR-3/FR-4/FR-7)', () => {
    const profile = new Profile({ ...BASE_PROFILE, goalOffsetKcal: -500 });
    const snapshot = profile.snapshot();
    expect(snapshot).toBeInstanceOf(ProfileSnapshot);
    expect(snapshot.sex).toBe('male');
    expect(snapshot.ageYears).toBe(30);
    expect(snapshot.heightCm).toBe(180);
    expect(snapshot.weightKg).toBe(80);
    expect(snapshot.restingEnergyKcal).toBe(1780);
    expect(Object.isFrozen(snapshot)).toBe(true);
  });

  it('hydrates from a database row and preserves explicit zero vs null', () => {
    const row = {
      id: 1,
      sex: 'female',
      age_years: 40,
      height_cm: 170,
      weight_kg: 65.5,
      goal_offset_kcal: 0,
      updated_at: new Date('2026-01-01T00:00:00Z'),
    };
    const profile = Profile.fromRow(row);
    expect(profile.sex).toBe('female');
    expect(profile.goalOffsetKcal).toBe(0);
    expect(profile.goalOffset.kcal).toBe(0);
    expect(profile.updatedAt).toBe(row.updated_at);
    expect(Profile.fromRow({ ...row, goal_offset_kcal: null }).goalOffsetKcal).toBeNull();
  });
});

describe('ProfileSnapshot (FR-3/FR-7)', () => {
  it('constructs and exposes immutable values', () => {
    const snapshot = new ProfileSnapshot({
      sex: 'female',
      ageYears: 30,
      heightCm: 165,
      weightKg: 60,
      restingEnergyKcal: 1320,
    });
    expect(snapshot.sex).toBe('female');
    expect(snapshot.ageYears).toBe(30);
    expect(snapshot.heightCm).toBe(165);
    expect(snapshot.weightKg).toBe(60);
    expect(snapshot.restingEnergyKcal).toBe(1320);
    expect(ProfileSnapshot.create({ ...snapshot })).toBeInstanceOf(ProfileSnapshot);
    expect(() => {
      'use strict';
      snapshot.restingEnergyKcal = 1;
    }).toThrow(TypeError);
  });

  it('validates all fields and non-negative BMR', () => {
    const base = {
      sex: 'male',
      ageYears: 30,
      heightCm: 180,
      weightKg: 80,
      restingEnergyKcal: 1780,
    };
    expectCode(() => new ProfileSnapshot({ ...base, sex: 'x' }), 'INVALID_SEX');
    expectCode(() => new ProfileSnapshot({ ...base, ageYears: 0 }), 'INVALID_AGE');
    expectCode(() => new ProfileSnapshot({ ...base, ageYears: 121 }), 'INVALID_AGE');
    expectCode(() => new ProfileSnapshot({ ...base, heightCm: 49 }), 'INVALID_HEIGHT');
    expectCode(() => new ProfileSnapshot({ ...base, heightCm: 251 }), 'INVALID_HEIGHT');
    expectCode(() => new ProfileSnapshot({ ...base, weightKg: 19 }), 'INVALID_WEIGHT');
    expectCode(() => new ProfileSnapshot({ ...base, weightKg: 401 }), 'INVALID_WEIGHT');
    expectCode(
      () => new ProfileSnapshot({ ...base, restingEnergyKcal: -1 }),
      'INVALID_PROFILE_SNAPSHOT',
    );
    expectCode(
      () => new ProfileSnapshot({ ...base, restingEnergyKcal: 1.5 }),
      'INVALID_PROFILE_SNAPSHOT',
    );
    expect(() => new ProfileSnapshot()).toThrow();
  });

  it('hydrates from a database row', () => {
    const snapshot = ProfileSnapshot.fromRow({
      snapshot_sex: 'female',
      snapshot_age_years: 30,
      snapshot_height_cm: 165,
      snapshot_weight_kg: 60,
      resting_energy_kcal: 1320,
    });
    expect(snapshot.sex).toBe('female');
    expect(snapshot.restingEnergyKcal).toBe(1320);
  });
});
