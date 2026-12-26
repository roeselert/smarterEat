import { assertSex } from './sex.js';

function createError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function assertIntegerInRange(value, min, max, code, message) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw createError(code, message);
  }
  return value;
}

function assertWeight(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 20 || value > 400) {
    throw createError('INVALID_WEIGHT', 'Ungültiges Gewicht.');
  }
  return value;
}

export class ProfileSnapshot {
  constructor({ sex, ageYears, heightCm, weightKg, restingEnergyKcal } = {}) {
    this.sex = assertSex(sex);
    this.ageYears = assertIntegerInRange(
      ageYears,
      1,
      120,
      'INVALID_AGE',
      'Ungültiges Alter im Profil-Snapshot.',
    );
    this.heightCm = assertIntegerInRange(
      heightCm,
      50,
      250,
      'INVALID_HEIGHT',
      'Ungültige Größe im Profil-Snapshot.',
    );
    this.weightKg = assertWeight(weightKg);
    if (!Number.isInteger(restingEnergyKcal) || restingEnergyKcal < 0) {
      throw createError('INVALID_PROFILE_SNAPSHOT', 'Ungültiger Grundumsatz im Profil-Snapshot.');
    }
    this.restingEnergyKcal = restingEnergyKcal;
    Object.freeze(this);
  }

  static create(values) {
    return new ProfileSnapshot(values);
  }

  static fromRow(row) {
    return new ProfileSnapshot({
      sex: row.snapshot_sex,
      ageYears: row.snapshot_age_years,
      heightCm: row.snapshot_height_cm,
      weightKg: row.snapshot_weight_kg,
      restingEnergyKcal: row.resting_energy_kcal,
    });
  }
}

export default ProfileSnapshot;
