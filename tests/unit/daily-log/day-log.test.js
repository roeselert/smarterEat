import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDayLog } from '../../../src/smarter-eat/daily-log/control/day-log.js';
import { createProfileManagement } from '../../../src/smarter-eat/profile/control/profile-management.js';
import { toLocalDateKey } from '../../../src/smarter-eat/daily-log/control/local-date.js';
import { createTestDatabase } from '../../helpers/test-db.js';

const NOW = new Date(2026, 4, 15, 10, 0, 0);
const TODAY = '2026-05-15';
const PAST = '2026-05-14';

let db;
let profileManagement;
let dayLog;

beforeEach(async () => {
  db = await createTestDatabase();
  profileManagement = createProfileManagement({ db });
  dayLog = createDayLog({ db, profileManagement, now: () => new Date(NOW.getTime()) });
});

afterEach(async () => {
  await db.close();
});

async function createDefaultProfile(overrides = {}) {
  return profileManagement.saveProfile({
    sex: 'male',
    ageYears: 30,
    heightCm: 180,
    weightKg: 80,
    goalOffsetKcal: null,
    ...overrides,
  });
}

describe('day-log control (FR-5, FR-6, FR-7, FR-8, FR-14, NFR-2, NFR-4)', () => {
  it('requires db and profileManagement', () => {
    expect(() => createDayLog({ db })).toThrow(TypeError);
    expect(() => createDayLog({ profileManagement })).toThrow(TypeError);
  });

  it('requires a profile for today and past entries', async () => {
    await expect(dayLog.getToday()).rejects.toMatchObject({ code: 'PROFILE_REQUIRED' });
    await expect(
      dayLog.addFoodEntry(TODAY, { description: 'Apfel', kcal: 100, source: 'manual' }),
    ).rejects.toMatchObject({ code: 'PROFILE_REQUIRED' });
    await expect(
      dayLog.addFoodEntry(PAST, { description: 'Apfel', kcal: 100, source: 'manual' }),
    ).rejects.toMatchObject({ code: 'PROFILE_REQUIRED' });
    expect(await dayLog.getDay(PAST)).toBeNull();
  });

  it('creates and refreshes today snapshot with profile/goal edits and keeps entries', async () => {
    await createDefaultProfile();
    const today = await dayLog.getToday();
    expect(today.dateKey).toBe(TODAY);
    expect(today.snapshot.restingEnergyKcal).toBe(1780);
    expect(today.goalOffsetKcal).toBeNull();
    expect(today.id).toBeTruthy();

    await dayLog.addFoodEntry(TODAY, { description: 'Apfel', kcal: 120, source: 'manual' });
    const idBefore = today.id;

    await createDefaultProfile({
      sex: 'female',
      ageYears: 30,
      heightCm: 165,
      weightKg: 60,
      goalOffsetKcal: -300,
    });
    const refreshed = await dayLog.getToday();
    expect(refreshed.id).toBe(idBefore);
    expect(refreshed.snapshot.restingEnergyKcal).toBe(1320);
    expect(refreshed.goalOffsetKcal).toBe(-300);
    expect(refreshed.intakeKcal()).toBe(120);

    const byDate = await dayLog.getDay(TODAY);
    expect(byDate.snapshot.restingEnergyKcal).toBe(1320);
    expect(byDate.goalOffsetKcal).toBe(-300);

    const todayRows = await db.many('SELECT * FROM day WHERE day_date = $1', [TODAY]);
    expect(todayRows).toHaveLength(1);
  });

  it('backfills a past day with current snapshot and keeps past snapshots immutable', async () => {
    await createDefaultProfile({ goalOffsetKcal: -500 });
    const entry = await dayLog.addFoodEntry(PAST, {
      description: ' Past Food ',
      kcal: '500',
      source: 'manual',
    });
    expect(entry.description).toBe('Past Food');
    expect(entry.kcal).toBe(500);
    expect(entry.source).toBe('manual');

    let past = await dayLog.getDay(PAST);
    expect(past.snapshot.restingEnergyKcal).toBe(1780);
    expect(past.goalOffsetKcal).toBe(-500);
    expect(past.foodEntries).toHaveLength(1);
    expect(past.intakeKcal()).toBe(500);
    expect(past.effectiveBudgetKcal()).toBe(1280);
    expect(past.remainingKcal()).toBe(780);
    expect(past.trafficLight()).toBe('green');

    // Later profile/goal edits never alter the past snapshot.
    await createDefaultProfile({ weightKg: 90, goalOffsetKcal: 0 });
    past = await dayLog.getDay(PAST);
    expect(past.snapshot.restingEnergyKcal).toBe(1780);
    expect(past.goalOffsetKcal).toBe(-500);

    // Movement edits on the past day recalculate live expenditure/budget using the fixed snapshot.
    const movement = await dayLog.addMovementEntry(PAST, {
      description: 'Laufen',
      kcal: 300,
      source: 'manual',
    });
    past = await dayLog.getDay(PAST);
    expect(past.movementKcal()).toBe(300);
    expect(past.expenditureKcal()).toBe(2080);
    expect(past.effectiveBudgetKcal()).toBe(1580);
    expect(past.remainingKcal()).toBe(1080);
    expect(past.trafficLight()).toBe('green');

    const updated = await dayLog.updateMovementEntry(movement.id, {
      description: 'Langer Lauf',
      kcal: 800,
    });
    expect(updated.description).toBe('Langer Lauf');
    expect(updated.kcal).toBe(800);
    past = await dayLog.getDay(PAST);
    expect(past.expenditureKcal()).toBe(2580);
    expect(past.effectiveBudgetKcal()).toBe(2080);
    expect(past.remainingKcal()).toBe(1580);
    expect(past.snapshot.restingEnergyKcal).toBe(1780);
    expect(past.goalOffsetKcal).toBe(-500);

    // Today uses the new profile snapshot once loaded.
    const today = await dayLog.getToday();
    expect(today.snapshot.restingEnergyKcal).toBe(1880);
    expect(today.goalOffsetKcal).toBe(0);
  });

  it('updates and deletes past/today entries and rejects unknown entries (FR-6)', async () => {
    await createDefaultProfile();
    const food = await dayLog.addFoodEntry(PAST, {
      description: 'Brot',
      kcal: 200,
      source: 'manual',
    });
    const updatedFood = await dayLog.updateFoodEntry(food.id, {
      description: 'Vollkornbrot',
      kcal: 220,
    });
    expect(updatedFood.description).toBe('Vollkornbrot');
    expect(updatedFood.kcal).toBe(220);
    expect(updatedFood.source).toBe('manual');

    await dayLog.deleteFoodEntry(food.id);
    await expect(dayLog.deleteFoodEntry(food.id)).rejects.toMatchObject({ code: 'ENTRY_NOT_FOUND' });
    let past = await dayLog.getDay(PAST);
    expect(past.foodEntries).toHaveLength(0);
    expect(past.hasEntries()).toBe(false);
    // Day row remains even when all entries are deleted.
    const rows = await db.many('SELECT * FROM day WHERE day_date = $1', [PAST]);
    expect(rows).toHaveLength(1);

    const todayFood = await dayLog.addFoodEntry(TODAY, {
      description: 'Suppe',
      kcal: 150,
      source: 'ai',
    });
    await dayLog.updateFoodEntry(todayFood.id, { description: 'Suppe groß', kcal: 250 });
    expect((await dayLog.getToday()).foodEntries[0].kcal).toBe(250);
    await dayLog.deleteFoodEntry(todayFood.id);
    expect((await dayLog.getToday()).foodEntries).toHaveLength(0);

    const movement = await dayLog.addMovementEntry(TODAY, {
      description: 'Rad',
      kcal: 100,
      source: 'manual',
    });
    await dayLog.updateMovementEntry(movement.id, { description: 'Radfahren', kcal: 120 });
    await dayLog.deleteMovementEntry(movement.id);
    expect((await dayLog.getToday()).movementEntries).toHaveLength(0);

    await expect(dayLog.updateFoodEntry(999999, { description: 'x', kcal: 1 })).rejects.toMatchObject({
      code: 'ENTRY_NOT_FOUND',
    });
    await expect(dayLog.updateMovementEntry('abc', { description: 'x', kcal: 1 })).rejects.toMatchObject({
      code: 'ENTRY_NOT_FOUND',
    });
    await expect(dayLog.deleteFoodEntry(999999)).rejects.toMatchObject({ code: 'ENTRY_NOT_FOUND' });
    await expect(dayLog.deleteMovementEntry(null)).rejects.toMatchObject({ code: 'ENTRY_NOT_FOUND' });
  });

  it('validates dates, future dates, entries and sources before touching the DB', async () => {
    await createDefaultProfile();
    const future = '2026-05-16';
    await expect(dayLog.addFoodEntry(future, { description: 'x', kcal: 1, source: 'manual' })).rejects.toMatchObject({
      code: 'FUTURE_DATE',
    });
    await expect(dayLog.addMovementEntry(future, { description: 'x', kcal: 1, source: 'manual' })).rejects.toMatchObject({
      code: 'FUTURE_DATE',
    });
    await expect(dayLog.getDay(future)).rejects.toMatchObject({ code: 'FUTURE_DATE' });
    await expect(
      dayLog.addEntries(future, [{ kind: 'food', description: 'x', kcal: 1 }], { source: 'ai' }),
    ).rejects.toMatchObject({ code: 'FUTURE_DATE' });
    await expect(dayLog.getDay('2026-02-30')).rejects.toMatchObject({ code: 'INVALID_DATE' });
    await expect(dayLog.addFoodEntry('2026-02-30', { description: 'x', kcal: 1, source: 'manual' })).rejects.toMatchObject({
      code: 'INVALID_DATE',
    });

    await expect(
      dayLog.addFoodEntry(TODAY, { description: '', kcal: 1, source: 'manual' }),
    ).rejects.toMatchObject({ code: 'INVALID_DESCRIPTION' });
    await expect(
      dayLog.addFoodEntry(TODAY, { description: 'x', kcal: 20001, source: 'manual' }),
    ).rejects.toMatchObject({ code: 'INVALID_KCAL' });
    await expect(
      dayLog.addFoodEntry(TODAY, { description: 'x', kcal: 1, source: 'other' }),
    ).rejects.toMatchObject({ code: 'INVALID_SOURCE' });

    expect(await db.many('SELECT * FROM day')).toHaveLength(0);
    expect(await db.many('SELECT * FROM food_entry')).toHaveLength(0);
    expect(await db.many('SELECT * FROM movement_entry')).toHaveLength(0);
  });

  it('lists history descending, excludes today and days without entries (FR-14)', async () => {
    await createDefaultProfile();
    await dayLog.addFoodEntry('2026-05-13', { description: 'Tag 13', kcal: 100, source: 'manual' });
    await dayLog.addFoodEntry('2026-05-14', { description: 'Tag 14', kcal: 200, source: 'manual' });
    const day12Entry = await dayLog.addFoodEntry('2026-05-12', {
      description: 'Tag 12',
      kcal: 300,
      source: 'manual',
    });
    await dayLog.addFoodEntry(TODAY, { description: 'Heute', kcal: 400, source: 'manual' });

    let history = await dayLog.listHistory();
    expect(history.map((item) => item.dateKey)).toEqual(['2026-05-14', '2026-05-13', '2026-05-12']);
    const first = history[0];
    expect(first).toMatchObject({
      dateKey: '2026-05-14',
      intakeKcal: 200,
      effectiveBudgetKcal: 1780,
      remainingKcal: 1580,
      trafficLight: 'green',
    });

    // Delete all entries of the oldest day: row stays, history excludes it.
    await dayLog.deleteFoodEntry(day12Entry.id);
    history = await dayLog.listHistory();
    expect(history.map((item) => item.dateKey)).toEqual(['2026-05-14', '2026-05-13']);
    expect(await db.many('SELECT * FROM day WHERE day_date = $1', ['2026-05-12'])).toHaveLength(1);

    // Today with entries is not listed.
    expect(history.some((item) => item.dateKey === TODAY)).toBe(false);

    // Empty history for fresh date next day after advancing now.
    dayLog = createDayLog({
      db,
      profileManagement,
      now: () => new Date(2026, 4, 16, 10, 0, 0),
    });
    history = await dayLog.listHistory();
    expect(history.map((item) => item.dateKey)).toEqual(['2026-05-15', '2026-05-14', '2026-05-13']);
  });

  it('addEntries validates 1..50 items and persists atomically with source rules (FR-11)', async () => {
    await createDefaultProfile({ goalOffsetKcal: -200 });
    const day = await dayLog.addEntries(
      PAST,
      [
        { kind: 'food', description: ' Haferflocken ', kcal: 350 },
        { kind: 'movement', description: 'Joggen', kcal: 300 },
      ],
      { source: 'ai' },
    );
    expect(day.foodEntries).toHaveLength(1);
    expect(day.movementEntries).toHaveLength(1);
    expect(day.foodEntries[0].description).toBe('Haferflocken');
    expect(day.foodEntries[0].source).toBe('ai');
    expect(day.movementEntries[0].source).toBe('ai');
    expect(day.snapshot.restingEnergyKcal).toBe(1780);
    expect(day.goalOffsetKcal).toBe(-200);
    expect(day.expenditureKcal()).toBe(2080);
    expect(day.effectiveBudgetKcal()).toBe(1880);
    expect(day.remainingKcal()).toBe(1530);

    const invalidCases = [
      [null, 'ai', 'INVALID_ITEMS'],
      [[], 'ai', 'INVALID_ITEMS'],
      [Array.from({ length: 51 }, () => ({ kind: 'food', description: 'x', kcal: 1 })), 'ai', 'INVALID_ITEMS'],
      [[{ kind: 'drink', description: 'x', kcal: 1 }], 'ai', 'INVALID_ENTRY_KIND'],
      [[null], 'ai', 'INVALID_ENTRY_KIND'],
      [[{ kind: 'food', description: '', kcal: 1 }], 'ai', 'INVALID_DESCRIPTION'],
      [[{ kind: 'food', description: 'x', kcal: 20001 }], 'ai', 'INVALID_KCAL'],
      [[{ kind: 'food', description: 'x', kcal: 1 }], 'invalid', 'INVALID_SOURCE'],
    ];
    for (const [items, source, code] of invalidCases) {
      await expect(dayLog.addEntries('2026-05-13', items, { source })).rejects.toMatchObject({
        code,
      });
    }
    expect(await dayLog.getDay('2026-05-13')).toBeNull();
  });

  it('rolls back addEntries when the surrounding transaction fails (FR-11/NFR-4)', async () => {
    await createDefaultProfile();
    await expect(
      db.transaction(async (tx) => {
        await dayLog.addEntries(
          '2026-05-12',
          [{ kind: 'food', description: 'Rollback', kcal: 100 }],
          { source: 'ai', executor: tx },
        );
        throw new Error('forced rollback');
      }),
    ).rejects.toThrow('forced rollback');

    expect(await dayLog.getDay('2026-05-12')).toBeNull();
    expect(await db.many('SELECT * FROM day WHERE day_date = $1', ['2026-05-12'])).toHaveLength(0);
    expect(await db.many('SELECT * FROM food_entry')).toHaveLength(0);
  });

  it('supports external executor for add/update/delete and rolls back mutations', async () => {
    await createDefaultProfile();
    // Successful transaction using executor on addFoodEntry.
    await db.transaction(async (tx) => {
      await dayLog.addFoodEntry(
        PAST,
        { description: 'Transaktion', kcal: 100, source: 'manual' },
        { executor: tx },
      );
    });
    let past = await dayLog.getDay(PAST);
    expect(past.foodEntries).toHaveLength(1);
    const entryId = past.foodEntries[0].id;

    // Failing update rolls back.
    await expect(
      db.transaction(async (tx) => {
        await dayLog.updateFoodEntry(
          entryId,
          { description: 'Geändert', kcal: 200 },
          { executor: tx },
        );
        throw new Error('rollback update');
      }),
    ).rejects.toThrow('rollback update');
    past = await dayLog.getDay(PAST);
    expect(past.foodEntries[0].description).toBe('Transaktion');
    expect(past.foodEntries[0].kcal).toBe(100);

    // Failing delete rolls back.
    await expect(
      db.transaction(async (tx) => {
        await dayLog.deleteFoodEntry(entryId, { executor: tx });
        throw new Error('rollback delete');
      }),
    ).rejects.toThrow('rollback delete');
    past = await dayLog.getDay(PAST);
    expect(past.foodEntries).toHaveLength(1);
  });

  it('creates today via addEntries with refreshed snapshot', async () => {
    await createDefaultProfile();
    const day = await dayLog.addEntries(
      TODAY,
      [{ kind: 'food', description: 'Heute', kcal: 100 }],
      { source: 'manual' },
    );
    expect(day.dateKey).toBe(TODAY);
    expect(day.snapshot.restingEnergyKcal).toBe(1780);
    expect(day.intakeKcal()).toBe(100);
    expect(day.trafficLight()).toBe('green');
  });

  it('uses local date derived from now()', () => {
    expect(toLocalDateKey(NOW)).toBe(TODAY);
  });
});
