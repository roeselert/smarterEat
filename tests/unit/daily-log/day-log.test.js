import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDayLog } from '../../../src/smarter-eat/daily-log/control/day-log.js';
import { createProfileManagement } from '../../../src/smarter-eat/profile/control/profile-management.js';
import { toLocalDateKey } from '../../../src/smarter-eat/daily-log/control/local-date.js';
import { createTestDatabase } from '../../helpers/test-db.js';
import { readRepoText } from '../../helpers/repo.js';

const NOW = new Date(2026, 4, 15, 10, 0, 0);
const TODAY = '2026-05-15';
const PAST = '2026-05-14';
const PREVIOUS = '2026-05-13';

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

async function snapshotTables() {
  const queries = {
    day: 'SELECT * FROM day ORDER BY id',
    food_entry: 'SELECT * FROM food_entry ORDER BY id',
    movement_entry: 'SELECT * FROM movement_entry ORDER BY id',
    profile: 'SELECT * FROM profile ORDER BY id',
    inference_config: 'SELECT * FROM inference_config ORDER BY id',
    chat_message: 'SELECT * FROM chat_message ORDER BY id',
    chat_turn: 'SELECT * FROM chat_turn ORDER BY id',
    food_proposal: 'SELECT * FROM food_proposal ORDER BY id',
    proposal_item: 'SELECT * FROM proposal_item ORDER BY id',
    schema_migration: 'SELECT * FROM schema_migration ORDER BY version',
  };
  const snapshot = {};
  for (const [table, sql] of Object.entries(queries)) {
    snapshot[table] = await db.many(sql);
  }
  return snapshot;
}

function createFailingDb(realDb, shouldFail, message = 'erzwungener Kopierfehler') {
  const wrap = (executor) => ({
    query(sql, params = []) {
      if (shouldFail(sql, params)) {
        return Promise.reject(new Error(message));
      }
      return executor.query(sql, params);
    },
    one(sql, params = []) {
      if (shouldFail(sql, params)) {
        return Promise.reject(new Error(message));
      }
      return executor.one(sql, params);
    },
    many(sql, params = []) {
      if (shouldFail(sql, params)) {
        return Promise.reject(new Error(message));
      }
      return executor.many(sql, params);
    },
  });
  const base = wrap(realDb);
  return {
    ...base,
    transaction(callback) {
      return realDb.transaction((tx) => callback(wrap(tx)));
    },
  };
}

function createSpyDb(realDb, calls) {
  const wrap = (executor) => ({
    query(sql, params = []) {
      calls.push({ method: 'query', sql, params });
      return executor.query(sql, params);
    },
    one(sql, params = []) {
      calls.push({ method: 'one', sql, params });
      return executor.one(sql, params);
    },
    many(sql, params = []) {
      calls.push({ method: 'many', sql, params });
      return executor.many(sql, params);
    },
  });
  const base = wrap(realDb);
  return {
    ...base,
    transaction(callback) {
      return realDb.transaction((tx) => callback(wrap(tx)));
    },
  };
}

describe('copyEntriesToToday (FR-2, FR-3, NFR-1, NFR-2)', () => {
  it('copies food and movement entries to today as new manual rows appended to existing entries', async () => {
    await createDefaultProfile();
    const sourceFoodOne = await dayLog.addFoodEntry(PAST, {
      description: ' Suppe ',
      kcal: 600,
      source: 'manual',
    });
    const sourceFoodTwo = await dayLog.addFoodEntry(PAST, {
      description: 'Toast',
      kcal: 150,
      source: 'ai',
    });
    const sourceMovement = await dayLog.addMovementEntry(PAST, {
      description: 'Radfahren',
      kcal: 250,
      source: 'manual',
    });
    const sourceBefore = await dayLog.getDay(PAST);
    const sourceDayRowBefore = await db.one('SELECT * FROM day WHERE id = $1', [sourceBefore.id]);
    const sourceFoodRowsBefore = await db.many(
      'SELECT * FROM food_entry WHERE day_id = $1 ORDER BY id',
      [sourceBefore.id],
    );
    const sourceMovementRowsBefore = await db.many(
      'SELECT * FROM movement_entry WHERE day_id = $1 ORDER BY id',
      [sourceBefore.id],
    );

    const todayExisting = await dayLog.addFoodEntry(TODAY, {
      description: 'Apfel',
      kcal: 100,
      source: 'manual',
    });

    const result = await dayLog.copyEntriesToToday(PAST);

    expect(result).toMatchObject({
      sourceDateKey: PAST,
      targetDateKey: TODAY,
      copiedFoodCount: 2,
      copiedMovementCount: 1,
      copiedCount: 3,
    });
    expect(result.day.dateKey).toBe(TODAY);
    expect(result.day.id).not.toBe(sourceBefore.id);

    expect(result.day.foodEntries).toHaveLength(3);
    expect(result.day.foodEntries[0]).toMatchObject({
      id: todayExisting.id,
      description: 'Apfel',
      kcal: 100,
      source: 'manual',
    });
    const copiedFood = result.day.foodEntries.slice(1);
    expect(
      copiedFood.map(({ description, kcal, source }) => ({ description, kcal, source })),
    ).toEqual([
      { description: 'Suppe', kcal: 600, source: 'manual' },
      { description: 'Toast', kcal: 150, source: 'manual' },
    ]);
    const sourceFoodIds = new Set([sourceFoodOne.id, sourceFoodTwo.id, todayExisting.id]);
    for (const entry of copiedFood) {
      expect(sourceFoodIds.has(entry.id)).toBe(false);
      expect(entry.dayId).toBe(result.day.id);
    }
    expect(new Set(copiedFood.map((entry) => entry.id)).size).toBe(2);

    expect(result.day.movementEntries).toHaveLength(1);
    expect(result.day.movementEntries[0]).toMatchObject({
      description: 'Radfahren',
      kcal: 250,
      source: 'manual',
    });
    expect(result.day.movementEntries[0].id).not.toBe(sourceMovement.id);
    expect(result.day.movementEntries[0].dayId).toBe(result.day.id);

    const sourceAfter = await dayLog.getDay(PAST);
    expect(sourceAfter.foodEntries.map((entry) => entry.id)).toEqual([sourceFoodOne.id, sourceFoodTwo.id]);
    expect(sourceAfter.foodEntries[0]).toMatchObject({
      description: 'Suppe',
      kcal: 600,
      source: 'manual',
    });
    expect(sourceAfter.foodEntries[1]).toMatchObject({
      description: 'Toast',
      kcal: 150,
      source: 'ai',
    });
    expect(sourceAfter.movementEntries.map((entry) => entry.id)).toEqual([sourceMovement.id]);
    expect(await db.one('SELECT * FROM day WHERE id = $1', [sourceBefore.id])).toEqual(
      sourceDayRowBefore,
    );
    expect(
      await db.many('SELECT * FROM food_entry WHERE day_id = $1 ORDER BY id', [sourceBefore.id]),
    ).toEqual(sourceFoodRowsBefore);
    expect(
      await db.many('SELECT * FROM movement_entry WHERE day_id = $1 ORDER BY id', [sourceBefore.id]),
    ).toEqual(sourceMovementRowsBefore);
  });

  it('copies only the kinds present on a source day and reports correct counts', async () => {
    await createDefaultProfile();
    await dayLog.addFoodEntry(PAST, { description: 'Brot', kcal: 200, source: 'manual' });
    await dayLog.addFoodEntry(PAST, { description: 'Käse', kcal: 150, source: 'manual' });

    const foodOnly = await dayLog.copyEntriesToToday(PAST);
    expect(foodOnly.copiedFoodCount).toBe(2);
    expect(foodOnly.copiedMovementCount).toBe(0);
    expect(foodOnly.copiedCount).toBe(2);
    expect(foodOnly.day.foodEntries).toHaveLength(2);
    expect(foodOnly.day.movementEntries).toHaveLength(0);

    await dayLog.addMovementEntry(PREVIOUS, { description: 'Schwimmen', kcal: 300, source: 'manual' });
    const movementOnly = await dayLog.copyEntriesToToday(PREVIOUS);
    expect(movementOnly.copiedFoodCount).toBe(0);
    expect(movementOnly.copiedMovementCount).toBe(1);
    expect(movementOnly.copiedCount).toBe(1);
    expect(movementOnly.day.foodEntries).toHaveLength(2);
    expect(movementOnly.day.movementEntries).toHaveLength(1);
    expect(movementOnly.day.movementEntries[0].description).toBe('Schwimmen');

    const sourceFoodDay = await dayLog.getDay(PAST);
    expect(sourceFoodDay.foodEntries).toHaveLength(2);
    expect(sourceFoodDay.movementEntries).toHaveLength(0);
    const sourceMovementDay = await dayLog.getDay(PREVIOUS);
    expect(sourceMovementDay.foodEntries).toHaveLength(0);
    expect(sourceMovementDay.movementEntries).toHaveLength(1);
  });

  it('creates today with the current profile snapshot/goal while keeping source snapshots immutable', async () => {
    await createDefaultProfile({ goalOffsetKcal: -200 });
    await dayLog.addFoodEntry(PAST, { description: 'Pasta', kcal: 800, source: 'manual' });
    const sourceBefore = await db.many('SELECT * FROM day WHERE day_date = $1', [PAST]);
    expect(sourceBefore).toHaveLength(1);
    expect(sourceBefore[0].resting_energy_kcal).toBe(1780);
    expect(sourceBefore[0].goal_offset_kcal).toBe(-200);

    await createDefaultProfile({
      sex: 'female',
      ageYears: 30,
      heightCm: 165,
      weightKg: 60,
      goalOffsetKcal: -50,
    });
    expect(await db.many('SELECT * FROM day WHERE day_date = $1', [TODAY])).toHaveLength(0);

    const result = await dayLog.copyEntriesToToday(PAST);

    expect(result.day.snapshot.restingEnergyKcal).toBe(1320);
    expect(result.day.goalOffsetKcal).toBe(-50);
    expect(result.day.intakeKcal()).toBe(800);
    expect(result.day.effectiveBudgetKcal()).toBe(1270);
    expect(result.day.remainingKcal()).toBe(470);

    const todayRows = await db.many('SELECT * FROM day WHERE day_date = $1', [TODAY]);
    expect(todayRows).toHaveLength(1);
    expect(todayRows[0].profile_id).toBe(1);
    expect(todayRows[0].snapshot_sex).toBe('female');
    expect(todayRows[0].snapshot_height_cm).toBe(165);
    expect(todayRows[0].snapshot_weight_kg).toBe(60);
    expect(todayRows[0].resting_energy_kcal).toBe(1320);
    expect(todayRows[0].goal_offset_kcal).toBe(-50);

    const sourceAfter = await db.many('SELECT * FROM day WHERE day_date = $1', [PAST]);
    expect(sourceAfter).toEqual(sourceBefore);
    const sourceDay = await dayLog.getDay(PAST);
    expect(sourceDay.snapshot.restingEnergyKcal).toBe(1780);
    expect(sourceDay.goalOffsetKcal).toBe(-200);
    expect(sourceDay.foodEntries).toHaveLength(1);
    expect(sourceDay.foodEntries[0].description).toBe('Pasta');
  });

  it('writes copied entries with source manual even when the source entries are ai', async () => {
    await createDefaultProfile();
    await dayLog.addEntries(
      PAST,
      [
        { kind: 'food', description: 'KI Essen', kcal: 300 },
        { kind: 'movement', description: 'KI Laufen', kcal: 100 },
      ],
      { source: 'ai' },
    );
    const sourceBefore = await dayLog.getDay(PAST);

    const result = await dayLog.copyEntriesToToday(PAST);

    expect(result.day.foodEntries).toHaveLength(1);
    expect(result.day.foodEntries[0]).toMatchObject({
      description: 'KI Essen',
      kcal: 300,
      source: 'manual',
    });
    expect(result.day.movementEntries).toHaveLength(1);
    expect(result.day.movementEntries[0]).toMatchObject({
      description: 'KI Laufen',
      kcal: 100,
      source: 'manual',
    });
    expect(result.day.foodEntries[0].id).not.toBe(sourceBefore.foodEntries[0].id);
    expect(result.day.movementEntries[0].id).not.toBe(sourceBefore.movementEntries[0].id);

    const sourceAfter = await dayLog.getDay(PAST);
    expect(sourceAfter.foodEntries[0].source).toBe('ai');
    expect(sourceAfter.movementEntries[0].source).toBe('ai');
  });

  it('appends duplicates on repeated calls and allows duplicate source values', async () => {
    await createDefaultProfile();
    await dayLog.addFoodEntry(PAST, { description: 'Suppe', kcal: 600, source: 'manual' });
    await dayLog.addFoodEntry(PAST, { description: 'Suppe', kcal: 600, source: 'manual' });
    await dayLog.addMovementEntry(PAST, { description: 'Radfahren', kcal: 250, source: 'manual' });
    const sourceBefore = await dayLog.getDay(PAST);
    const sourceFoodIds = new Set(sourceBefore.foodEntries.map((entry) => entry.id));
    const sourceMovementIds = new Set(sourceBefore.movementEntries.map((entry) => entry.id));

    const first = await dayLog.copyEntriesToToday(PAST);
    const second = await dayLog.copyEntriesToToday(PAST);
    expect(first.copiedCount).toBe(3);
    expect(second.copiedCount).toBe(3);

    const today = await dayLog.getToday();
    expect(today.foodEntries).toHaveLength(4);
    expect(today.movementEntries).toHaveLength(2);
    expect(
      today.foodEntries.every(
        (entry) =>
          entry.description === 'Suppe' && entry.kcal === 600 && entry.source === 'manual',
      ),
    ).toBe(true);
    expect(today.movementEntries.every((entry) => entry.source === 'manual')).toBe(true);
    expect(new Set(today.foodEntries.map((entry) => entry.id)).size).toBe(4);
    expect(new Set(today.movementEntries.map((entry) => entry.id)).size).toBe(2);
    for (const entry of today.foodEntries) {
      expect(sourceFoodIds.has(entry.id)).toBe(false);
    }
    for (const entry of today.movementEntries) {
      expect(sourceMovementIds.has(entry.id)).toBe(false);
    }

    const sourceAfter = await dayLog.getDay(PAST);
    expect(sourceAfter.foodEntries).toHaveLength(2);
    expect(sourceAfter.movementEntries).toHaveLength(1);
  });

  it('copies more than 50 source entries completely', async () => {
    await createDefaultProfile();
    for (let batch = 0; batch < 11; batch += 1) {
      const items = Array.from({ length: 5 }, (_, index) => {
        const number = batch * 5 + index;
        return { kind: 'food', description: `Essen ${number}`, kcal: 100 + number };
      });
      await dayLog.addEntries(PAST, items, { source: 'manual' });
    }
    await dayLog.addEntries(
      PAST,
      Array.from({ length: 6 }, (_, index) => ({
        kind: 'movement',
        description: `Bewegung ${index}`,
        kcal: 50 + index,
      })),
      { source: 'manual' },
    );
    const sourceBefore = await dayLog.getDay(PAST);
    expect(sourceBefore.foodEntries).toHaveLength(55);
    expect(sourceBefore.movementEntries).toHaveLength(6);

    const result = await dayLog.copyEntriesToToday(PAST);

    expect(result.copiedFoodCount).toBe(55);
    expect(result.copiedMovementCount).toBe(6);
    expect(result.copiedCount).toBe(61);
    expect(result.day.foodEntries).toHaveLength(55);
    expect(result.day.movementEntries).toHaveLength(6);
    expect(result.day.foodEntries.map((entry) => entry.description)).toEqual(
      sourceBefore.foodEntries.map((entry) => entry.description),
    );
    expect(result.day.movementEntries.map((entry) => entry.description)).toEqual(
      sourceBefore.movementEntries.map((entry) => entry.description),
    );
    expect(
      [...result.day.foodEntries, ...result.day.movementEntries].every(
        (entry) => entry.source === 'manual',
      ),
    ).toBe(true);
    const sourceAfter = await dayLog.getDay(PAST);
    expect(sourceAfter.foodEntries).toHaveLength(55);
    expect(sourceAfter.movementEntries).toHaveLength(6);
  });

  it('resolves source validity and target date from injected now across midnight rollover', async () => {
    await createDefaultProfile();
    let currentTime = new Date(2026, 4, 15, 23, 55, 0);
    const rollingLog = createDayLog({
      db,
      profileManagement,
      now: () => new Date(currentTime.getTime()),
    });
    await rollingLog.addFoodEntry('2026-05-15', {
      description: 'Spätes Essen',
      kcal: 300,
      source: 'manual',
    });
    await expect(rollingLog.copyEntriesToToday('2026-05-15')).rejects.toMatchObject({
      code: 'COPY_SOURCE_NOT_PAST',
    });

    currentTime = new Date(2026, 4, 16, 0, 5, 0);
    const result = await rollingLog.copyEntriesToToday('2026-05-15');

    expect(result.sourceDateKey).toBe('2026-05-15');
    expect(result.targetDateKey).toBe('2026-05-16');
    expect(result.day.dateKey).toBe('2026-05-16');
    expect(result.copiedCount).toBe(1);
    expect(result.day.foodEntries).toHaveLength(1);
    expect(result.day.foodEntries[0]).toMatchObject({
      description: 'Spätes Essen',
      kcal: 300,
      source: 'manual',
    });

    const sourceAfter = await rollingLog.getDay('2026-05-15');
    expect(sourceAfter.foodEntries).toHaveLength(1);
    expect(sourceAfter.foodEntries[0].description).toBe('Spätes Essen');

    const second = await rollingLog.copyEntriesToToday('2026-05-15');
    expect(second.targetDateKey).toBe('2026-05-16');
    expect(second.day.foodEntries).toHaveLength(2);
  });

  it('rejects invalid, future, today, missing, empty and profileless copy attempts without writes', async () => {
    await createDefaultProfile();
    await dayLog.addFoodEntry(PAST, { description: 'Quelle', kcal: 200, source: 'manual' });
    await dayLog.addFoodEntry(PREVIOUS, { description: 'Wird gelöscht', kcal: 10, source: 'manual' });
    const emptyDay = await dayLog.getDay(PREVIOUS);
    await dayLog.deleteFoodEntry(emptyDay.foodEntries[0].id);
    const baseline = await snapshotTables();

    const invalidDates = [
      undefined,
      null,
      '',
      'not-a-date',
      '2026-02-30',
      '2026-05-32',
      '2026-5-14',
      20260514,
    ];
    for (const invalidDate of invalidDates) {
      await expect(
        dayLog.copyEntriesToToday(invalidDate),
        `INVALID_DATE für ${String(invalidDate)}`,
      ).rejects.toMatchObject({ code: 'INVALID_DATE' });
      expect(await snapshotTables()).toEqual(baseline);
    }

    for (const futureDate of ['2026-05-16', '2026-06-01']) {
      await expect(dayLog.copyEntriesToToday(futureDate)).rejects.toMatchObject({
        code: 'FUTURE_DATE',
      });
      expect(await snapshotTables()).toEqual(baseline);
    }

    await expect(dayLog.copyEntriesToToday(TODAY)).rejects.toMatchObject({
      code: 'COPY_SOURCE_NOT_PAST',
    });
    expect(await snapshotTables()).toEqual(baseline);

    await expect(dayLog.copyEntriesToToday('2026-05-12')).rejects.toMatchObject({
      code: 'NO_ENTRIES_TO_COPY',
    });
    expect(await snapshotTables()).toEqual(baseline);

    await expect(dayLog.copyEntriesToToday(PREVIOUS)).rejects.toMatchObject({
      code: 'NO_ENTRIES_TO_COPY',
    });
    expect(await snapshotTables()).toEqual(baseline);

    const profilelessLog = createDayLog({
      db,
      profileManagement: {
        async getCurrentProfile() {
          const error = new Error('Bitte lege zuerst dein Profil an.');
          error.code = 'PROFILE_REQUIRED';
          throw error;
        },
      },
      now: () => new Date(NOW.getTime()),
    });
    await expect(profilelessLog.copyEntriesToToday(PAST)).rejects.toMatchObject({
      code: 'PROFILE_REQUIRED',
    });
    expect(await snapshotTables()).toEqual(baseline);
  });

  it('rolls back partial copies and today snapshot refresh when a transaction fails', async () => {
    await createDefaultProfile({ goalOffsetKcal: -100 });
    await dayLog.addFoodEntry(PAST, { description: 'Suppe', kcal: 600, source: 'manual' });
    await dayLog.addMovementEntry(PAST, { description: 'Radfahren', kcal: 250, source: 'manual' });
    await dayLog.addFoodEntry(TODAY, { description: 'Apfel', kcal: 100, source: 'manual' });
    await createDefaultProfile({
      sex: 'female',
      ageYears: 30,
      heightCm: 165,
      weightKg: 60,
      goalOffsetKcal: -200,
    });
    const baseline = await snapshotTables();

    let failures = 0;
    const failingDb = createFailingDb(db, (sql) => {
      const shouldFail = /^\s*INSERT INTO movement_entry\b/i.test(sql) && /\bSELECT\b/i.test(sql);
      if (shouldFail) {
        failures += 1;
      }
      return shouldFail;
    });
    const failingLog = createDayLog({
      db: failingDb,
      profileManagement,
      now: () => new Date(NOW.getTime()),
    });

    await expect(failingLog.copyEntriesToToday(PAST)).rejects.toThrow('erzwungener Kopierfehler');
    expect(failures).toBe(1);
    expect(await snapshotTables()).toEqual(baseline);
    const today = await dayLog.getToday();
    expect(today.snapshot.restingEnergyKcal).toBe(1320);
    expect(today.foodEntries).toHaveLength(1);
    expect(today.foodEntries[0].description).toBe('Apfel');
    expect(today.movementEntries).toHaveLength(0);
  });

  it('rolls back creation of a previously missing today day row when a transaction fails', async () => {
    await createDefaultProfile();
    await dayLog.addFoodEntry(PAST, { description: 'Suppe', kcal: 600, source: 'manual' });
    await dayLog.addMovementEntry(PAST, { description: 'Radfahren', kcal: 250, source: 'manual' });
    expect(await db.many('SELECT * FROM day WHERE day_date = $1', [TODAY])).toHaveLength(0);
    const baseline = await snapshotTables();

    const failingDb = createFailingDb(
      db,
      (sql) => /^\s*INSERT INTO movement_entry\b/i.test(sql) && /\bSELECT\b/i.test(sql),
    );
    const failingLog = createDayLog({
      db: failingDb,
      profileManagement,
      now: () => new Date(NOW.getTime()),
    });

    await expect(failingLog.copyEntriesToToday(PAST)).rejects.toThrow('erzwungener Kopierfehler');
    expect(await db.many('SELECT * FROM day WHERE day_date = $1', [TODAY])).toHaveLength(0);
    expect(await snapshotTables()).toEqual(baseline);
  });

  it('uses static parameterized copy SQL and never interpolates user values', async () => {
    await createDefaultProfile();
    const payload = "Robert'); DROP TABLE food_entry; --";
    await dayLog.addFoodEntry(PAST, { description: payload, kcal: 321, source: 'manual' });
    await dayLog.addMovementEntry(PAST, { description: 'Rad', kcal: 100, source: 'manual' });
    const sourceBefore = await dayLog.getDay(PAST);
    const calls = [];
    const spyDb = createSpyDb(db, calls);
    const spyLog = createDayLog({
      db: spyDb,
      profileManagement,
      now: () => new Date(NOW.getTime()),
    });

    const result = await spyLog.copyEntriesToToday(PAST);
    expect(result.copiedCount).toBe(2);

    const expectedFoodSql =
      'INSERT INTO food_entry (day_id, description, kcal, source) SELECT $1, description, kcal, $2 FROM food_entry WHERE day_id = $3 ORDER BY id ASC';
    const expectedMovementSql =
      'INSERT INTO movement_entry (day_id, description, kcal, source) SELECT $1, description, kcal, $2 FROM movement_entry WHERE day_id = $3 ORDER BY id ASC';
    const copyInserts = calls.filter((call) => /^\s*INSERT INTO (food_entry|movement_entry)\b/i.test(call.sql));
    expect(copyInserts.map((call) => call.sql).sort()).toEqual(
      [expectedFoodSql, expectedMovementSql].sort(),
    );
    for (const call of copyInserts) {
      expect(call.params).toHaveLength(3);
      expect(call.params[1]).toBe('manual');
      expect(Number(call.params[0])).toBe(result.day.id);
      expect(Number(call.params[2])).toBe(sourceBefore.id);
    }
    for (const call of calls) {
      expect(call.sql).not.toContain(payload);
      expect(call.sql).not.toContain(PAST);
      expect(call.sql).not.toContain('321');
    }

    const sourceText = readRepoText('src/smarter-eat/daily-log/control/day-log.js');
    expect(sourceText).toContain(expectedFoodSql);
    expect(sourceText).toContain(expectedMovementSql);
  });
});
