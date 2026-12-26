import { Profile } from '../entity/profile.js';

function profileRequiredError() {
  const error = new Error('Bitte lege zuerst dein Profil an.');
  error.code = 'PROFILE_REQUIRED';
  return error;
}

export function createProfileManagement({ db } = {}) {
  if (!db) {
    throw new TypeError('db ist erforderlich');
  }

  async function getProfile() {
    const row = await db.one('SELECT * FROM profile WHERE id = $1', [1]);
    return row ? Profile.fromRow(row) : null;
  }

  async function getCurrentProfile() {
    const profile = await getProfile();
    if (!profile) {
      throw profileRequiredError();
    }
    return profile;
  }

  async function saveProfile(input = {}) {
    const profile = new Profile({
      id: 1,
      sex: input.sex,
      ageYears: input.ageYears,
      heightCm: input.heightCm,
      weightKg: input.weightKg,
      goalOffsetKcal: input.goalOffsetKcal,
    });
    const row = await db.one(
      `
      INSERT INTO profile (id, sex, age_years, height_cm, weight_kg, goal_offset_kcal, updated_at)
      VALUES (1, $1, $2, $3, $4, $5, now())
      ON CONFLICT (id) DO UPDATE SET
        sex = EXCLUDED.sex,
        age_years = EXCLUDED.age_years,
        height_cm = EXCLUDED.height_cm,
        weight_kg = EXCLUDED.weight_kg,
        goal_offset_kcal = EXCLUDED.goal_offset_kcal,
        updated_at = now()
      RETURNING *
      `,
      [profile.sex, profile.ageYears, profile.heightCm, profile.weightKg, profile.goalOffsetKcal],
    );
    return Profile.fromRow(row);
  }

  async function getProfileSnapshot() {
    const profile = await getCurrentProfile();
    return profile.snapshot();
  }

  return {
    getProfile,
    getCurrentProfile,
    saveProfile,
    getProfileSnapshot,
  };
}

export default createProfileManagement;
