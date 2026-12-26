import { GoalOffset } from './goal-offset.js';
import { ProfileSnapshot } from './profile-snapshot.js';
import { assertSex } from './sex.js';

function profileError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function parseIntegerField(value, code, message) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw profileError(code, message);
    }
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || !/^[+-]?\d+$/.test(trimmed)) {
      throw profileError(code, message);
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed)) {
      throw profileError(code, message);
    }
    return parsed;
  }
  throw profileError(code, message);
}

function parseWeight(value) {
  let parsed;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || !/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(trimmed)) {
      throw profileError('INVALID_WEIGHT', 'Ungültiges Gewicht.');
    }
    parsed = Number(trimmed);
  } else {
    throw profileError('INVALID_WEIGHT', 'Ungültiges Gewicht.');
  }
  if (!Number.isFinite(parsed) || parsed < 20 || parsed > 400) {
    throw profileError('INVALID_WEIGHT', 'Ungültiges Gewicht.');
  }
  return parsed;
}

export class Profile {
  constructor({ id = 1, sex, ageYears, heightCm, weightKg, goalOffsetKcal = null, updatedAt = null } = {}) {
    this.id = id;
    this.sex = assertSex(sex);

    this.ageYears = parseIntegerField(
      ageYears,
      'INVALID_AGE',
      'Bitte gib ein ganzzahliges Alter zwischen 1 und 120 Jahren ein.',
    );
    if (this.ageYears < 1 || this.ageYears > 120) {
      throw profileError('INVALID_AGE', 'Bitte gib ein ganzzahliges Alter zwischen 1 und 120 Jahren ein.');
    }

    this.heightCm = parseIntegerField(
      heightCm,
      'INVALID_HEIGHT',
      'Bitte gib eine ganzzahlige Größe zwischen 50 und 250 cm ein.',
    );
    if (this.heightCm < 50 || this.heightCm > 250) {
      throw profileError('INVALID_HEIGHT', 'Bitte gib eine ganzzahlige Größe zwischen 50 und 250 cm ein.');
    }

    this.weightKg = parseWeight(weightKg);
    this.goalOffsetKcal = GoalOffset.parse(goalOffsetKcal)?.kcal ?? null;
    this.updatedAt = updatedAt;
    Object.freeze(this);
  }

  restingEnergyKcal() {
    const sexAdjustment = this.sex === 'male' ? 5 : -161;
    return Math.round(10 * this.weightKg + 6.25 * this.heightCm - 5 * this.ageYears + sexAdjustment);
  }

  snapshot() {
    return new ProfileSnapshot({
      sex: this.sex,
      ageYears: this.ageYears,
      heightCm: this.heightCm,
      weightKg: this.weightKg,
      restingEnergyKcal: this.restingEnergyKcal(),
    });
  }

  get goalOffset() {
    return this.goalOffsetKcal === null ? null : new GoalOffset(this.goalOffsetKcal);
  }

  static fromRow(row) {
    return new Profile({
      id: row.id,
      sex: row.sex,
      ageYears: row.age_years,
      heightCm: row.height_cm,
      weightKg: row.weight_kg,
      goalOffsetKcal: row.goal_offset_kcal,
      updatedAt: row.updated_at,
    });
  }
}

export default Profile;
