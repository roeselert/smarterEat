import { CalorieRecommendation } from '../entity/calorie-recommendation.js';
import { parseRecommendationContent } from './parser.js';
import { buildRecommendationMessages } from './prompt.js';

const SELECT_SETTINGS = 'SELECT * FROM app_settings WHERE id = 1';
const INSERT_DEFAULT_SETTINGS =
  'INSERT INTO app_settings (id, calorie_recommendation_enabled) VALUES (1, false) ON CONFLICT (id) DO NOTHING';
const UPSERT_SETTINGS = `
  INSERT INTO app_settings (id, calorie_recommendation_enabled, updated_at)
  VALUES (1, $1, now())
  ON CONFLICT (id) DO UPDATE SET
    calorie_recommendation_enabled = EXCLUDED.calorie_recommendation_enabled,
    updated_at = now()
  RETURNING *
`;
const SELECT_CACHE = 'SELECT * FROM calorie_recommendation WHERE day_id = $1';
const DELETE_CACHE = 'DELETE FROM calorie_recommendation WHERE day_id = $1';
const UPSERT_CACHE = `
  INSERT INTO calorie_recommendation (
    day_id, meal_description, meal_kcal, recommendation_text, created_at, updated_at
  )
  VALUES ($1, $2, $3, $4, now(), now())
  ON CONFLICT (day_id) DO UPDATE SET
    meal_description = EXCLUDED.meal_description,
    meal_kcal = EXCLUDED.meal_kcal,
    recommendation_text = EXCLUDED.recommendation_text,
    updated_at = now()
  RETURNING *
`;

function recommendationError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function resolveOnline(isOnline) {
  if (typeof isOnline === 'boolean') {
    return isOnline;
  }
  return globalThis.navigator?.onLine !== false;
}

function isValidDayId(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function createCalorieRecommendation({
  db,
  dailyLog,
  providerConfiguration,
  inferenceClient,
} = {}) {
  if (!db) {
    throw new TypeError('db ist erforderlich');
  }
  if (!dailyLog) {
    throw new TypeError('dailyLog ist erforderlich');
  }
  if (!providerConfiguration) {
    throw new TypeError('providerConfiguration ist erforderlich');
  }
  if (!inferenceClient) {
    throw new TypeError('inferenceClient ist erforderlich');
  }

  const inFlight = new Map();
  const sequencesByDay = new Map();

  function invalidateDay(dayId) {
    const next = (sequencesByDay.get(dayId) ?? 0) + 1;
    sequencesByDay.set(dayId, next);
    const prefix = `${dayId}:`;
    for (const key of [...inFlight.keys()]) {
      if (key.startsWith(prefix)) {
        inFlight.delete(key);
      }
    }
    return next;
  }

  function invalidateAllDays() {
    for (const dayId of [...sequencesByDay.keys()]) {
      invalidateDay(dayId);
    }
  }

  async function ensureSettingsRow() {
    let row = await db.one(SELECT_SETTINGS, []);
    if (!row) {
      await db.query(INSERT_DEFAULT_SETTINGS, []);
      row = await db.one(SELECT_SETTINGS, []);
    }
    if (!row) {
      throw recommendationError(
        'SETTINGS_UNAVAILABLE',
        'Die Einstellung konnte nicht geladen werden.',
      );
    }
    return row;
  }

  function mapSettingsRow(row) {
    return {
      enabled: Boolean(row.calorie_recommendation_enabled),
      updatedAt: row.updated_at,
    };
  }

  async function getSettings() {
    const row = await ensureSettingsRow();
    return mapSettingsRow(row);
  }

  async function isEnabled() {
    const settings = await getSettings();
    return settings.enabled;
  }

  async function setEnabled(enabled) {
    if (typeof enabled !== 'boolean') {
      throw recommendationError(
        'INVALID_SETTING',
        'Die Einstellung ist ungültig.',
      );
    }
    const row = await db.one(UPSERT_SETTINGS, [enabled]);
    if (!enabled) {
      invalidateAllDays();
    }
    return mapSettingsRow(row);
  }

  async function loadTodayRecommendation({ day = null, isOnline } = {}) {
    const online = resolveOnline(isOnline);
    const enabled = await isEnabled();
    if (!enabled) {
      invalidateAllDays();
      return { status: 'disabled' };
    }

    const currentDay = day ?? (await dailyLog.getToday());
    const meal = currentDay.qualifyingHighCalorieMeal();
    const rawDayId = Number(currentDay.id);
    const dayIdValid = isValidDayId(rawDayId);

    if (meal === null) {
      if (dayIdValid) {
        invalidateDay(rawDayId);
        await db.query(DELETE_CACHE, [rawDayId]);
      }
      return { status: 'no-meal' };
    }

    if (!dayIdValid) {
      throw recommendationError('DAY_NOT_FOUND', 'Der Tag wurde nicht gefunden.');
    }
    const dayId = rawDayId;

    const cachedRow = await db.one(SELECT_CACHE, [dayId]);
    if (cachedRow) {
      const cached = CalorieRecommendation.fromRow(cachedRow);
      if (cached.matchesMeal({ description: meal.description, kcal: meal.kcal })) {
        invalidateDay(dayId);
        return {
          status: 'ready',
          text: cached.text,
          meal: {
            description: cached.mealDescription,
            kcal: cached.mealKcal,
          },
          cached: true,
        };
      }
    }

    if (!online) {
      invalidateDay(dayId);
      return { status: 'unavailable', reason: 'offline' };
    }

    const config = await providerConfiguration.getConfiguration();
    if (!config.isConfigured()) {
      invalidateDay(dayId);
      return { status: 'unavailable', reason: 'unconfigured' };
    }

    const key = `${dayId}:${meal.description}:${meal.kcal}`;
    const existing = inFlight.get(key);
    if (existing) {
      return existing;
    }

    const sequence = invalidateDay(dayId);
    const requestPromise = Promise.resolve().then(async () => {
      try {
        let content;
        try {
          content = await inferenceClient.sendChatCompletion({
            config,
            messages: buildRecommendationMessages(meal),
            isOnline: online,
          });
        } catch {
          return { status: 'unavailable', reason: 'error' };
        }

        if (sequencesByDay.get(dayId) !== sequence) {
          return { status: 'stale' };
        }

        let text;
        try {
          text = parseRecommendationContent(content);
        } catch {
          return { status: 'unavailable', reason: 'error' };
        }

        await db.query(UPSERT_CACHE, [
          dayId,
          meal.description,
          meal.kcal,
          text,
        ]);
        return {
          status: 'ready',
          text,
          meal: { description: meal.description, kcal: meal.kcal },
          cached: false,
        };
      } finally {
        if (inFlight.get(key) === requestPromise) {
          inFlight.delete(key);
        }
      }
    });

    inFlight.set(key, requestPromise);
    return requestPromise;
  }

  return {
    getSettings,
    isEnabled,
    setEnabled,
    loadTodayRecommendation,
  };
}

export default createCalorieRecommendation;
