import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProfileManagement } from '../../../src/smarter-eat/profile/control/profile-management.js';
import { Profile } from '../../../src/smarter-eat/profile/entity/profile.js';
import { ProfileSnapshot } from '../../../src/smarter-eat/profile/entity/profile-snapshot.js';
import { createTestDatabase } from '../../helpers/test-db.js';

let db;
let profileManagement;

beforeEach(async () => {
  db = await createTestDatabase();
  profileManagement = createProfileManagement({ db });
});

afterEach(async () => {
  await db.close();
});

describe('profile-management control (FR-3, FR-4, FR-7, NFR-2)', () => {
  it('requires a db dependency', () => {
    expect(() => createProfileManagement({})).toThrow(TypeError);
    expect(() => createProfileManagement()).toThrow(TypeError);
  });

  it('returns null when no profile exists and PROFILE_REQUIRED for required getters', async () => {
    expect(await profileManagement.getProfile()).toBeNull();
    await expect(profileManagement.getCurrentProfile()).rejects.toMatchObject({
      code: 'PROFILE_REQUIRED',
    });
    await expect(profileManagement.getProfileSnapshot()).rejects.toMatchObject({
      code: 'PROFILE_REQUIRED',
    });
  });

  it('saves, reads and updates the single profile with goal 0 vs null', async () => {
    const created = await profileManagement.saveProfile({
      sex: 'male',
      ageYears: '30',
      heightCm: '180',
      weightKg: '80',
      goalOffsetKcal: '',
    });
    expect(created).toBeInstanceOf(Profile);
    expect(created.id).toBe(1);
    expect(created.ageYears).toBe(30);
    expect(created.heightCm).toBe(180);
    expect(created.weightKg).toBe(80);
    expect(created.goalOffsetKcal).toBeNull();

    const loaded = await profileManagement.getProfile();
    expect(loaded.goalOffsetKcal).toBeNull();
    expect(loaded.restingEnergyKcal()).toBe(1780);

    const updated = await profileManagement.saveProfile({
      sex: 'female',
      ageYears: 30,
      heightCm: 165,
      weightKg: 60,
      goalOffsetKcal: '0',
    });
    expect(updated.sex).toBe('female');
    expect(updated.goalOffsetKcal).toBe(0);
    expect(updated.goalOffset.kcal).toBe(0);
    expect(updated.restingEnergyKcal()).toBe(1320);

    const rows = await db.many('SELECT * FROM profile');
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].goal_offset_kcal)).toBe(0);
    expect(Number(rows[0].id)).toBe(1);
  });

  it('persists a signed goal offset and returns current profile/snapshot', async () => {
    await profileManagement.saveProfile({
      sex: 'female',
      ageYears: 30,
      heightCm: 165,
      weightKg: 60,
      goalOffsetKcal: -500,
    });
    const current = await profileManagement.getCurrentProfile();
    expect(current.goalOffsetKcal).toBe(-500);
    const snapshot = await profileManagement.getProfileSnapshot();
    expect(snapshot).toBeInstanceOf(ProfileSnapshot);
    expect(snapshot).toMatchObject({
      sex: 'female',
      ageYears: 30,
      heightCm: 165,
      weightKg: 60,
      restingEnergyKcal: 1320,
    });
  });

  it('rejects invalid input without mutating the stored profile', async () => {
    await profileManagement.saveProfile({
      sex: 'male',
      ageYears: 30,
      heightCm: 180,
      weightKg: 80,
      goalOffsetKcal: -200,
    });
    for (const [input, code] of [
      [{ sex: 'x', ageYears: 30, heightCm: 180, weightKg: 80 }, 'INVALID_SEX'],
      [{ sex: 'male', ageYears: 0, heightCm: 180, weightKg: 80 }, 'INVALID_AGE'],
      [{ sex: 'male', ageYears: 30, heightCm: 10, weightKg: 80 }, 'INVALID_HEIGHT'],
      [{ sex: 'male', ageYears: 30, heightCm: 180, weightKg: 5 }, 'INVALID_WEIGHT'],
      [{ sex: 'male', ageYears: 30, heightCm: 180, weightKg: 80, goalOffsetKcal: 9999 }, 'INVALID_GOAL_OFFSET'],
    ]) {
      await expect(profileManagement.saveProfile(input)).rejects.toMatchObject({ code });
    }
    const unchanged = await profileManagement.getCurrentProfile();
    expect(unchanged.goalOffsetKcal).toBe(-200);
    expect(unchanged.restingEnergyKcal()).toBe(1780);
  });

  it('stores SQL meta strings literally without affecting tables (NFR-2)', async () => {
    // Profile fields are numeric/enum, but verify parameterized update doesn't allow SQL injection
    // through the goal offset parsing path and keeps the table intact.
    await expect(
      profileManagement.saveProfile({
        sex: 'male',
        ageYears: "30; DROP TABLE profile; --",
        heightCm: 180,
        weightKg: 80,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_AGE' });
    const rows = await db.many('SELECT * FROM profile');
    expect(Array.isArray(rows)).toBe(true);
    const tables = await db.many(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'profile'`,
    );
    expect(tables).toHaveLength(1);
  });
});
