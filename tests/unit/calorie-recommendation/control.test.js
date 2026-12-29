import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCalorieRecommendation } from '../../../src/smarter-eat/calorie-recommendation/control/calorie-recommendation.js';
import { createProfileManagement } from '../../../src/smarter-eat/profile/control/profile-management.js';
import { createProviderConfiguration } from '../../../src/smarter-eat/inference-settings/control/provider-configuration.js';
import { createDayLog } from '../../../src/smarter-eat/daily-log/control/day-log.js';
import { Day } from '../../../src/smarter-eat/daily-log/entity/day.js';
import { FoodEntry } from '../../../src/smarter-eat/daily-log/entity/food-entry.js';
import { createTestDatabase } from '../../helpers/test-db.js';

const FIXED_NOW = new Date('2026-05-15T10:00:00.000Z');
const TODAY = '2026-05-15';
const PAST = '2026-05-14';
const PROFILE = {
  sex: 'male',
  ageYears: 30,
  heightCm: 180,
  weightKg: 80,
  goalOffsetKcal: null,
};
const SNAPSHOT = {
  sex: 'male',
  ageYears: 30,
  heightCm: 180,
  weightKg: 80,
  restingEnergyKcal: 1780,
};

function recommendationJson(text) {
  return JSON.stringify({ recommendation: text });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeDay({ id = 1, foodEntries = [], movementEntries = [] } = {}) {
  return new Day({
    id,
    dateKey: TODAY,
    profileId: 1,
    snapshot: SNAPSHOT,
    foodEntries,
    movementEntries,
  });
}

function food(description, kcal) {
  return new FoodEntry({ description, kcal, source: 'manual' });
}

async function captureError(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Erwarteter Fehler wurde nicht geworfen.');
}

let dbs = [];

async function createHarness({ configure = true, inferenceImpl = null } = {}) {
  const db = await createTestDatabase();
  dbs.push(db);
  const profileManagement = createProfileManagement({ db });
  await profileManagement.saveProfile(PROFILE);
  const providerConfiguration = createProviderConfiguration({ db });
  if (configure) {
    await providerConfiguration.saveConfiguration({
      baseUrl: 'https://ai.example.test/v1',
      token: 'token-1',
      model: 'model-1',
    });
  }
  const dayLog = createDayLog({
    db,
    profileManagement,
    now: () => new Date(FIXED_NOW.getTime()),
  });
  const calls = [];
  let currentImpl = inferenceImpl;
  const inferenceClient = {
    calls,
    setImpl(impl) {
      currentImpl = impl;
    },
    async sendChatCompletion(args) {
      calls.push(args);
      if (currentImpl) {
        return await currentImpl(args, calls.length - 1);
      }
      return recommendationJson('Kleinere Portion spart 250 kcal.');
    },
  };
  const calorieRecommendation = createCalorieRecommendation({
    db,
    dailyLog: dayLog,
    providerConfiguration,
    inferenceClient,
  });
  return {
    db,
    profileManagement,
    providerConfiguration,
    dayLog,
    inferenceClient,
    calorieRecommendation,
  };
}

async function seedCache(db, dayId, overrides = {}) {
  const row = {
    dayId,
    mealDescription: 'Pizza Salami',
    mealKcal: 1000,
    recommendationText: 'Gespeicherte Empfehlung.',
    ...overrides,
  };
  await db.query(
    `INSERT INTO calorie_recommendation
      (day_id, meal_description, meal_kcal, recommendation_text)
     VALUES ($1, $2, $3, $4)`,
    [row.dayId, row.mealDescription, row.mealKcal, row.recommendationText],
  );
}

async function readCache(db, dayId) {
  return db.one('SELECT * FROM calorie_recommendation WHERE day_id = $1', [dayId]);
}

function installDeferredInference(inferenceClient) {
  const gates = [];
  const started = [];
  inferenceClient.setImpl(() => {
    const gate = deferred();
    const start = deferred();
    gates.push(gate);
    started.push(start);
    start.resolve();
    return gate.promise;
  });
  return {
    gates,
    async waitStarted(count) {
      await vi.waitFor(() => expect(started.length).toBeGreaterThanOrEqual(count));
      for (let index = 0; index < count; index += 1) {
        await started[index].promise;
      }
    },
  };
}

afterEach(async () => {
  for (const db of dbs) {
    await db.close();
  }
  dbs = [];
});

describe('calorie-recommendation control settings (FR-1, FR-4)', () => {
  it('requires all four injected dependencies', () => {
    const db = {};
    const dailyLog = {};
    const providerConfiguration = {};
    const inferenceClient = {};
    expect(() => createCalorieRecommendation()).toThrow(TypeError);
    expect(() => createCalorieRecommendation({ dailyLog, providerConfiguration, inferenceClient })).toThrow(
      TypeError,
    );
    expect(() => createCalorieRecommendation({ db, providerConfiguration, inferenceClient })).toThrow(
      TypeError,
    );
    expect(() => createCalorieRecommendation({ db, dailyLog, inferenceClient })).toThrow(TypeError);
    expect(() => createCalorieRecommendation({ db, dailyLog, providerConfiguration })).toThrow(
      TypeError,
    );
  });

  it('defaults to Off from the migration-seeded row and maps timestamps', async () => {
    const { calorieRecommendation, db } = await createHarness();
    const settings = await calorieRecommendation.getSettings();
    expect(settings.enabled).toBe(false);
    expect(new Date(settings.updatedAt).toISOString()).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(await calorieRecommendation.isEnabled()).toBe(false);

    const rows = await db.many('SELECT * FROM app_settings');
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].id)).toBe(1);
    expect(rows[0].calorie_recommendation_enabled).toBe(false);
  });

  it('recovers from a missing settings row by inserting the default Off row', async () => {
    const { calorieRecommendation, db } = await createHarness();
    await db.query('DELETE FROM app_settings');
    const settings = await calorieRecommendation.getSettings();
    expect(settings.enabled).toBe(false);
    const rows = await db.many('SELECT * FROM app_settings');
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].id)).toBe(1);
    expect(rows[0].calorie_recommendation_enabled).toBe(false);
    expect(await calorieRecommendation.isEnabled()).toBe(false);
  });

  it('persists true/false immediately and rejects non-boolean values with INVALID_SETTING', async () => {
    const { calorieRecommendation, db } = await createHarness();
    const before = await db.one('SELECT updated_at FROM app_settings WHERE id = 1');

    const enabled = await calorieRecommendation.setEnabled(true);
    expect(enabled.enabled).toBe(true);
    expect(new Date(enabled.updatedAt).toISOString()).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect((await calorieRecommendation.getSettings()).enabled).toBe(true);
    expect((await db.one('SELECT calorie_recommendation_enabled FROM app_settings WHERE id = 1'))
      .calorie_recommendation_enabled).toBe(true);

    const disabled = await calorieRecommendation.setEnabled(false);
    expect(disabled.enabled).toBe(false);
    expect((await calorieRecommendation.getSettings()).enabled).toBe(false);

    for (const invalid of ['true', 1, 0, null, undefined, {}]) {
      const error = await captureError(calorieRecommendation.setEnabled(invalid));
      expect(error.code).toBe('INVALID_SETTING');
    }
    expect((await calorieRecommendation.getSettings()).enabled).toBe(false);
    expect(before).toBeTruthy();
  });
});

describe('calorie-recommendation control loadTodayRecommendation (FR-2, FR-3, NFR-1, NFR-2)', () => {
  it('returns disabled without loading the day, calling AI or mutating cache', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    const day = await dayLog.getToday();
    await seedCache(db, day.id, {
      mealDescription: 'Pizza Salami',
      mealKcal: 1000,
      recommendationText: 'Alt.',
    });
    let getTodayCalls = 0;
    const originalGetToday = dayLog.getToday;
    dayLog.getToday = async () => {
      getTodayCalls += 1;
      return originalGetToday();
    };

    const result = await calorieRecommendation.loadTodayRecommendation({ isOnline: true });
    expect(result).toEqual({ status: 'disabled' });
    expect(getTodayCalls).toBe(0);
    expect(inferenceClient.calls).toHaveLength(0);
    const row = await readCache(db, day.id);
    expect(row.recommendation_text).toBe('Alt.');
    expect(row.meal_kcal).toBe(1000);
  });

  it('returns no-meal for days without a qualifying high-calorie food entry and deletes a stale cached row', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, { description: 'Apfel', kcal: 499, source: 'manual' });
    const day = await dayLog.getToday();
    await seedCache(db, day.id, {
      mealDescription: 'Alte Mahlzeit',
      mealKcal: 900,
      recommendationText: 'Alt.',
    });

    const result = await calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    expect(result).toEqual({ status: 'no-meal' });
    expect(inferenceClient.calls).toHaveLength(0);
    expect(await readCache(db, day.id)).toBeNull();
  });

  it('returns no-meal without DB mutation when the day id is invalid and movement entries are ignored', async () => {
    const { calorieRecommendation, inferenceClient } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    const day = makeDay({
      id: null,
      movementEntries: [{ description: 'Lauf', kcal: 1500 }],
    });
    const result = await calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    expect(result).toEqual({ status: 'no-meal' });
    expect(inferenceClient.calls).toHaveLength(0);
  });

  it('throws DAY_NOT_FOUND when a qualifying meal exists but the day id is invalid', async () => {
    const { calorieRecommendation } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    const day = makeDay({ id: null, foodEntries: [food('Pizza', 1000)] });
    const error = await captureError(
      calorieRecommendation.loadTodayRecommendation({ day, isOnline: true }),
    );
    expect(error.code).toBe('DAY_NOT_FOUND');
  });

  it('returns a matching cached recommendation online and offline without calling the LLM', async () => {
    const harness = await createHarness();
    const { calorieRecommendation, dayLog, inferenceClient, db } = harness;
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, { description: 'Pizza Salami', kcal: 1000, source: 'manual' });
    const day = await dayLog.getToday();
    await seedCache(db, day.id, {
      mealDescription: '  Pizza Salami  ',
      mealKcal: 1000,
      recommendationText: '  Aus dem Cache.  ',
    });

    for (const isOnline of [true, false]) {
      const result = await calorieRecommendation.loadTodayRecommendation({ day, isOnline });
      expect(result).toEqual({
        status: 'ready',
        text: 'Aus dem Cache.',
        meal: { description: 'Pizza Salami', kcal: 1000 },
        cached: true,
      });
    }
    expect(inferenceClient.calls).toHaveLength(0);
  });

  it('generates, validates, caches and then reuses a recommendation; prompt contains meal data only', async () => {
    const harness = await createHarness();
    const { calorieRecommendation, dayLog, inferenceClient, db, providerConfiguration } = harness;
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, { description: 'Apfel', kcal: 300, source: 'manual' });
    await dayLog.addFoodEntry(TODAY, { description: 'Pizza Salami', kcal: 1000, source: 'manual' });
    const day = await dayLog.getToday();

    inferenceClient.setImpl(() =>
      recommendationJson('  Nächstes Mal bei Pizza Salami halbieren und 500 kcal sparen.  '),
    );
    const result = await calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    expect(result).toEqual({
      status: 'ready',
      text: 'Nächstes Mal bei Pizza Salami halbieren und 500 kcal sparen.',
      meal: { description: 'Pizza Salami', kcal: 1000 },
      cached: false,
    });
    expect(inferenceClient.calls).toHaveLength(1);
    const [call] = inferenceClient.calls;
    expect(call.isOnline).toBe(true);
    expect(call.config).toBeInstanceOf(Object);
    expect(call.config.baseUrl).toBe('https://ai.example.test/v1');
    expect(call.config.model).toBe('model-1');
    expect(call.config.apiToken).toBe('token-1');
    expect(call.config.isConfigured()).toBe(true);
    expect(call.messages).toHaveLength(2);
    expect(call.messages[1]).toEqual({
      role: 'user',
      content: 'Mahlzeit: „Pizza Salami“ (1000 kcal)',
    });
    const serialized = JSON.stringify(call.messages);
    expect(serialized).not.toContain('Apfel');
    expect(serialized).not.toContain('300');
    expect(serialized).not.toContain('male');
    expect(serialized).not.toContain('1780');
    expect(serialized).not.toContain('token-1');

    const stored = await readCache(db, day.id);
    expect(stored.meal_description).toBe('Pizza Salami');
    expect(Number(stored.meal_kcal)).toBe(1000);
    expect(stored.recommendation_text).toBe(
      'Nächstes Mal bei Pizza Salami halbieren und 500 kcal sparen.',
    );
    expect(stored.created_at).toBeTruthy();
    expect(stored.updated_at).toBeTruthy();

    inferenceClient.setImpl(() => {
      throw new Error('should not be called');
    });
    const cachedResult = await calorieRecommendation.loadTodayRecommendation({
      day,
      isOnline: false,
    });
    expect(cachedResult.cached).toBe(true);
    expect(cachedResult.text).toBe(result.text);
    expect(inferenceClient.calls).toHaveLength(1);
    const display = await providerConfiguration.getForDisplay();
    expect(display.hasToken).toBe(true);
  });

  it('regenerates when the qualifying meal snapshot changes and upserts the cache', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    const entry = await dayLog.addFoodEntry(TODAY, {
      description: 'Pizza Salami',
      kcal: 1000,
      source: 'manual',
    });
    const day1 = await dayLog.getToday();
    inferenceClient.setImpl(() => recommendationJson('Empfehlung 1000.'));
    const first = await calorieRecommendation.loadTodayRecommendation({
      day: day1,
      isOnline: true,
    });
    expect(first.text).toBe('Empfehlung 1000.');

    await dayLog.updateFoodEntry(entry.id, { description: 'Pizza Salami', kcal: 1200 });
    const day2 = await dayLog.getToday();
    inferenceClient.setImpl(() => recommendationJson('Empfehlung 1200.'));
    const second = await calorieRecommendation.loadTodayRecommendation({
      day: day2,
      isOnline: true,
    });
    expect(second).toMatchObject({
      status: 'ready',
      text: 'Empfehlung 1200.',
      meal: { description: 'Pizza Salami', kcal: 1200 },
      cached: false,
    });
    expect(inferenceClient.calls).toHaveLength(2);
    const stored = await readCache(db, day1.id);
    expect(Number(stored.meal_kcal)).toBe(1200);
    expect(stored.recommendation_text).toBe('Empfehlung 1200.');

    // Adding a higher-calorie meal changes the snapshot again.
    await dayLog.addFoodEntry(TODAY, { description: 'Burger', kcal: 1500, source: 'manual' });
    const day3 = await dayLog.getToday();
    inferenceClient.setImpl(() => recommendationJson('Empfehlung Burger.'));
    const third = await calorieRecommendation.loadTodayRecommendation({
      day: day3,
      isOnline: true,
    });
    expect(third.meal).toEqual({ description: 'Burger', kcal: 1500 });
    expect(third.text).toBe('Empfehlung Burger.');
    const updated = await readCache(db, day1.id);
    expect(updated.meal_description).toBe('Burger');
    expect(Number(updated.meal_kcal)).toBe(1500);
  });

  it('returns unavailable offline without calling AI or writing cache, but still serves a matching cache', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, { description: 'Pizza Salami', kcal: 1000, source: 'manual' });
    const day = await dayLog.getToday();

    const result = await calorieRecommendation.loadTodayRecommendation({ day, isOnline: false });
    expect(result).toEqual({ status: 'unavailable', reason: 'offline' });
    expect(inferenceClient.calls).toHaveLength(0);
    expect(await readCache(db, day.id)).toBeNull();

    await seedCache(db, day.id, {
      mealDescription: 'Pizza Salami',
      mealKcal: 1000,
      recommendationText: 'Offline aus Cache.',
    });
    const cached = await calorieRecommendation.loadTodayRecommendation({
      day,
      isOnline: false,
    });
    expect(cached).toMatchObject({ status: 'ready', cached: true, text: 'Offline aus Cache.' });
    expect(inferenceClient.calls).toHaveLength(0);
  });

  it('returns unavailable unconfigured without calling AI or writing cache', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness({
      configure: false,
    });
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, { description: 'Pizza Salami', kcal: 1000, source: 'manual' });
    const day = await dayLog.getToday();

    const result = await calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    expect(result).toEqual({ status: 'unavailable', reason: 'unconfigured' });
    expect(inferenceClient.calls).toHaveLength(0);
    expect(await readCache(db, day.id)).toBeNull();
  });

  it('treats inference and parser failures as unavailable errors without caching or overwriting a prior row', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    const entry = await dayLog.addFoodEntry(TODAY, {
      description: 'Pizza Salami',
      kcal: 1000,
      source: 'manual',
    });
    const day1000 = await dayLog.getToday();
    inferenceClient.setImpl(() => recommendationJson('Gültige alte Empfehlung.'));
    await calorieRecommendation.loadTodayRecommendation({ day: day1000, isOnline: true });

    await dayLog.updateFoodEntry(entry.id, { description: 'Pizza Salami', kcal: 1100 });
    const day1100 = await dayLog.getToday();

    const failureCases = [
      () => {
        throw new Error('HTTP 500');
      },
      () => 'not json',
      () => JSON.stringify({ recommendation: 'Empfehlung', extra: 'x' }),
      () => JSON.stringify({ recommendation: '   ' }),
      () => JSON.stringify({ recommendation: 'x'.repeat(501) }),
    ];
    for (const failure of failureCases) {
      inferenceClient.setImpl(failure);
      const result = await calorieRecommendation.loadTodayRecommendation({
        day: day1100,
        isOnline: true,
      });
      expect(result).toEqual({ status: 'unavailable', reason: 'error' });
      const preserved = await readCache(db, day1000.id);
      expect(preserved.meal_description).toBe('Pizza Salami');
      expect(Number(preserved.meal_kcal)).toBe(1000);
      expect(preserved.recommendation_text).toBe('Gültige alte Empfehlung.');
    }

    // Later success retries for the new snapshot and overwrites the row.
    inferenceClient.setImpl(() => recommendationJson('Neue Empfehlung für 1100 kcal.'));
    const retried = await calorieRecommendation.loadTodayRecommendation({
      day: day1100,
      isOnline: true,
    });
    expect(retried).toMatchObject({
      status: 'ready',
      text: 'Neue Empfehlung für 1100 kcal.',
      cached: false,
    });
    const updated = await readCache(db, day1000.id);
    expect(Number(updated.meal_kcal)).toBe(1100);
    expect(updated.recommendation_text).toBe('Neue Empfehlung für 1100 kcal.');
  });

  it('accepts code-fenced JSON responses and stores the validated text', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, { description: 'Pizza Salami', kcal: 1000, source: 'manual' });
    const day = await dayLog.getToday();
    inferenceClient.setImpl(() =>
      `\`\`\`json\n${recommendationJson('  Aus Codeblock.  ')}\n\`\`\``,
    );
    const result = await calorieRecommendation.loadTodayRecommendation({
      day,
      isOnline: true,
    });
    expect(result.text).toBe('Aus Codeblock.');
    expect((await readCache(db, day.id)).recommendation_text).toBe('Aus Codeblock.');
  });

  it('deduplicates identical concurrent requests and returns the same result', async () => {
    const { calorieRecommendation, dayLog, providerConfiguration, inferenceClient, db } =
      await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, { description: 'Pizza Salami', kcal: 1000, source: 'manual' });
    const day = await dayLog.getToday();
    const realGetConfiguration = providerConfiguration.getConfiguration;
    const configGate = deferred();
    let configCalls = 0;
    providerConfiguration.getConfiguration = async () => {
      configCalls += 1;
      if (configCalls === 2) {
        configGate.resolve();
      }
      await configGate.promise;
      return realGetConfiguration();
    };
    const gate = deferred();
    const callStarted = deferred();
    let callCount = 0;
    inferenceClient.setImpl(() => {
      callCount += 1;
      callStarted.resolve();
      return gate.promise;
    });

    const firstPromise = calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    await vi.waitFor(() => expect(configCalls).toBe(1));
    const secondPromise = calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    await configGate.promise;
    configGate.resolve();
    await callStarted.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(callCount).toBe(1);
    expect(inferenceClient.calls).toHaveLength(1);

    gate.resolve(recommendationJson('Gemeinsame Empfehlung.'));
    const [first, second] = await Promise.all([firstPromise, secondPromise]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      status: 'ready',
      text: 'Gemeinsame Empfehlung.',
      cached: false,
    });
    expect(inferenceClient.calls).toHaveLength(1);
    expect((await readCache(db, day.id)).recommendation_text).toBe('Gemeinsame Empfehlung.');
  });

  it('discards an out-of-order older response as stale without overwriting the newer cache row', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    const entry = await dayLog.addFoodEntry(TODAY, {
      description: 'Pizza Salami',
      kcal: 1000,
      source: 'manual',
    });
    const oldDay = await dayLog.getToday();

    const gates = [];
    const started = [];
    inferenceClient.setImpl(() => {
      const gate = deferred();
      const start = deferred();
      gates.push(gate);
      started.push(start);
      start.resolve();
      return gate.promise;
    });

    const oldPromise = calorieRecommendation.loadTodayRecommendation({
      day: oldDay,
      isOnline: true,
    });
    await vi.waitFor(() => expect(started).toHaveLength(1));
    await started[0].promise;

    await dayLog.updateFoodEntry(entry.id, { description: 'Pizza Salami', kcal: 1200 });
    const newDay = await dayLog.getToday();
    const newPromise = calorieRecommendation.loadTodayRecommendation({
      day: newDay,
      isOnline: true,
    });
    await vi.waitFor(() => expect(started).toHaveLength(2));
    await started[1].promise;

    gates[1].resolve(recommendationJson('Neue Empfehlung.'));
    const newer = await newPromise;
    expect(newer).toMatchObject({ status: 'ready', text: 'Neue Empfehlung.' });
    expect(Number((await readCache(db, oldDay.id)).meal_kcal)).toBe(1200);

    gates[0].resolve(recommendationJson('Alte Empfehlung.'));
    const older = await oldPromise;
    expect(older).toEqual({ status: 'stale' });
    const stored = await readCache(db, oldDay.id);
    expect(Number(stored.meal_kcal)).toBe(1200);
    expect(stored.recommendation_text).toBe('Neue Empfehlung.');
  });

  it('discards an in-flight response as stale after a no-meal load deletes the day cache', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, {
      description: 'Pizza Salami',
      kcal: 1000,
      source: 'manual',
    });
    const day = await dayLog.getToday();
    await seedCache(db, day.id, {
      mealDescription: 'Alte Mahlzeit',
      mealKcal: 700,
      recommendationText: 'Alt.',
    });
    const deferredInference = installDeferredInference(inferenceClient);
    const pending = calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    await deferredInference.waitStarted(1);

    await dayLog.deleteFoodEntry(day.foodEntries[0].id);
    const noMealDay = await dayLog.getToday();
    const noMeal = await calorieRecommendation.loadTodayRecommendation({
      day: noMealDay,
      isOnline: true,
    });
    expect(noMeal).toEqual({ status: 'no-meal' });
    expect(await readCache(db, day.id)).toBeNull();

    deferredInference.gates[0].resolve(recommendationJson('Darf nicht gespeichert werden.'));
    expect(await pending).toEqual({ status: 'stale' });
    expect(await readCache(db, day.id)).toBeNull();
  });

  it('invalidates all tracked in-flight days when the switch is turned off during requests', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, {
      description: 'Pizza Salami',
      kcal: 1000,
      source: 'manual',
    });
    await dayLog.addFoodEntry(PAST, {
      description: 'Past Pizza',
      kcal: 900,
      source: 'manual',
    });
    const todayDay = await dayLog.getToday();
    const pastDay = await dayLog.getDay(PAST);
    const deferredInference = installDeferredInference(inferenceClient);

    const todayPromise = calorieRecommendation.loadTodayRecommendation({
      day: todayDay,
      isOnline: true,
    });
    const pastPromise = calorieRecommendation.loadTodayRecommendation({
      day: pastDay,
      isOnline: true,
    });
    await deferredInference.waitStarted(2);

    const off = await calorieRecommendation.setEnabled(false);
    expect(off.enabled).toBe(false);

    deferredInference.gates[0].resolve(recommendationJson('Heute veraltet.'));
    deferredInference.gates[1].resolve(recommendationJson('Vergangen veraltet.'));
    expect(await todayPromise).toEqual({ status: 'stale' });
    expect(await pastPromise).toEqual({ status: 'stale' });
    expect(await readCache(db, todayDay.id)).toBeNull();
    expect(await readCache(db, pastDay.id)).toBeNull();
    expect(
      await calorieRecommendation.loadTodayRecommendation({
        day: todayDay,
        isOnline: true,
      }),
    ).toEqual({ status: 'disabled' });
  });

  it('invalidates an in-flight request when a disabled load is observed without mutating cache', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, {
      description: 'Pizza Salami',
      kcal: 1000,
      source: 'manual',
    });
    const day = await dayLog.getToday();
    await seedCache(db, day.id, {
      mealDescription: 'Alte Mahlzeit',
      mealKcal: 700,
      recommendationText: 'Alt bleibt.',
    });
    const deferredInference = installDeferredInference(inferenceClient);
    const pending = calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    await deferredInference.waitStarted(1);

    await db.query('UPDATE app_settings SET calorie_recommendation_enabled = false WHERE id = 1');
    const disabled = await calorieRecommendation.loadTodayRecommendation({
      day,
      isOnline: true,
    });
    expect(disabled).toEqual({ status: 'disabled' });

    deferredInference.gates[0].resolve(recommendationJson('Darf nicht geschrieben werden.'));
    expect(await pending).toEqual({ status: 'stale' });
    const preserved = await readCache(db, day.id);
    expect(preserved.recommendation_text).toBe('Alt bleibt.');
    expect(Number(preserved.meal_kcal)).toBe(700);
  });

  it('invalidates an in-flight response as stale when an offline load is observed', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, {
      description: 'Pizza Salami',
      kcal: 1000,
      source: 'manual',
    });
    const day = await dayLog.getToday();
    const deferredInference = installDeferredInference(inferenceClient);
    const pending = calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    await deferredInference.waitStarted(1);

    expect(
      await calorieRecommendation.loadTodayRecommendation({ day, isOnline: false }),
    ).toEqual({ status: 'unavailable', reason: 'offline' });

    deferredInference.gates[0].resolve(recommendationJson('Veraltet offline.'));
    expect(await pending).toEqual({ status: 'stale' });
    expect(await readCache(db, day.id)).toBeNull();
  });

  it('invalidates an in-flight response as stale when an unconfigured load is observed', async () => {
    const { calorieRecommendation, dayLog, providerConfiguration, inferenceClient, db } =
      await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, {
      description: 'Pizza Salami',
      kcal: 1000,
      source: 'manual',
    });
    const day = await dayLog.getToday();
    const deferredInference = installDeferredInference(inferenceClient);
    const pending = calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    await deferredInference.waitStarted(1);

    await providerConfiguration.saveConfiguration({
      baseUrl: 'https://ai.example.test/v1',
      model: 'model-1',
      clearToken: true,
    });
    expect(
      await calorieRecommendation.loadTodayRecommendation({ day, isOnline: true }),
    ).toEqual({ status: 'unavailable', reason: 'unconfigured' });

    deferredInference.gates[0].resolve(recommendationJson('Veraltet unkonfiguriert.'));
    expect(await pending).toEqual({ status: 'stale' });
    expect(await readCache(db, day.id)).toBeNull();
  });

  it('invalidates an in-flight response as stale when a matching cache hit is observed', async () => {
    const { calorieRecommendation, dayLog, inferenceClient, db } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, {
      description: 'Pizza Salami',
      kcal: 1000,
      source: 'manual',
    });
    const day = await dayLog.getToday();
    const deferredInference = installDeferredInference(inferenceClient);
    const pending = calorieRecommendation.loadTodayRecommendation({ day, isOnline: true });
    await deferredInference.waitStarted(1);

    await seedCache(db, day.id, {
      mealDescription: 'Pizza Salami',
      mealKcal: 1000,
      recommendationText: 'Aktueller Cache.',
    });
    const cached = await calorieRecommendation.loadTodayRecommendation({
      day,
      isOnline: true,
    });
    expect(cached).toEqual({
      status: 'ready',
      text: 'Aktueller Cache.',
      meal: { description: 'Pizza Salami', kcal: 1000 },
      cached: true,
    });
    expect(inferenceClient.calls).toHaveLength(1);

    deferredInference.gates[0].resolve(recommendationJson('Veraltete Antwort.'));
    expect(await pending).toEqual({ status: 'stale' });
    const stored = await readCache(db, day.id);
    expect(stored.recommendation_text).toBe('Aktueller Cache.');
    expect(Number(stored.meal_kcal)).toBe(1000);
  });

  it('does not mutate an existing cache row when the switch is off', async () => {
    const { calorieRecommendation, dayLog, db } = await createHarness();
    const day = await dayLog.getToday();
    await seedCache(db, day.id, {
      mealDescription: 'Pizza Salami',
      mealKcal: 1000,
      recommendationText: 'Bleibt erhalten.',
    });
    await calorieRecommendation.setEnabled(false);
    const before = await readCache(db, day.id);
    const result = await calorieRecommendation.loadTodayRecommendation({
      day,
      isOnline: true,
    });
    expect(result).toEqual({ status: 'disabled' });
    const after = await readCache(db, day.id);
    expect(after).toEqual(before);
  });

  it('uses navigator.onLine as the online fallback when isOnline is not supplied', async () => {
    const { calorieRecommendation, dayLog, inferenceClient } = await createHarness();
    await calorieRecommendation.setEnabled(true);
    await dayLog.addFoodEntry(TODAY, { description: 'Pizza Salami', kcal: 1000, source: 'manual' });
    const day = await dayLog.getToday();
    const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: false },
        configurable: true,
        writable: true,
      });
      const offline = await calorieRecommendation.loadTodayRecommendation({ day });
      expect(offline).toEqual({ status: 'unavailable', reason: 'offline' });
      expect(inferenceClient.calls).toHaveLength(0);

      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true },
        configurable: true,
        writable: true,
      });
      inferenceClient.setImpl(() => recommendationJson('Online-Fallback.'));
      const online = await calorieRecommendation.loadTodayRecommendation({ day });
      expect(online).toMatchObject({ status: 'ready', text: 'Online-Fallback.' });
    } finally {
      if (previousNavigator) {
        Object.defineProperty(globalThis, 'navigator', previousNavigator);
      } else {
        delete globalThis.navigator;
      }
    }
  });
});
