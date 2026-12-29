import { FoodEntry, normalizeEntryInput, normalizeEntryUpdate, parseEntryDescription, parseEntryKcal, parseEntrySource } from '../entity/food-entry.js';
import { MovementEntry } from '../entity/movement-entry.js';
import { Day } from '../entity/day.js';
import { compareDateKeys, isValidDateKey, toLocalDateKey } from './local-date.js';

function dayLogError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

const ENTRY_SQL = Object.freeze({
  food: Object.freeze({
    insert: 'INSERT INTO food_entry (day_id, description, kcal, source) VALUES ($1, $2, $3, $4) RETURNING *',
    selectWithDay:
      'SELECT f.*, d.day_date AS day_date FROM food_entry f JOIN day d ON d.id = f.day_id WHERE f.id = $1',
    update:
      'UPDATE food_entry SET description = $1, kcal = $2, updated_at = now() WHERE id = $3 RETURNING *',
    remove: 'DELETE FROM food_entry WHERE id = $1',
    selectForDay: 'SELECT * FROM food_entry WHERE day_id = $1 ORDER BY id ASC',
  }),
  movement: Object.freeze({
    insert:
      'INSERT INTO movement_entry (day_id, description, kcal, source) VALUES ($1, $2, $3, $4) RETURNING *',
    selectWithDay:
      'SELECT m.*, d.day_date AS day_date FROM movement_entry m JOIN day d ON d.id = m.day_id WHERE m.id = $1',
    update:
      'UPDATE movement_entry SET description = $1, kcal = $2, updated_at = now() WHERE id = $3 RETURNING *',
    remove: 'DELETE FROM movement_entry WHERE id = $1',
    selectForDay: 'SELECT * FROM movement_entry WHERE day_id = $1 ORDER BY id ASC',
  }),
});

const COPY_SQL = Object.freeze({
  food:
    'INSERT INTO food_entry (day_id, description, kcal, source) SELECT $1, description, kcal, $2 FROM food_entry WHERE day_id = $3 ORDER BY id ASC',
  movement:
    'INSERT INTO movement_entry (day_id, description, kcal, source) SELECT $1, description, kcal, $2 FROM movement_entry WHERE day_id = $3 ORDER BY id ASC',
});

export function createDayLog({ db, profileManagement, now = () => new Date() } = {}) {
  if (!db) {
    throw new TypeError('db ist erforderlich');
  }
  if (!profileManagement) {
    throw new TypeError('profileManagement ist erforderlich');
  }

  function todayKey() {
    return toLocalDateKey(now());
  }

  function validateDateKey(dateKey) {
    if (!isValidDateKey(dateKey)) {
      throw dayLogError('INVALID_DATE', 'Bitte wähle ein gültiges Datum.');
    }
    const today = todayKey();
    if (compareDateKeys(dateKey, today) > 0) {
      throw dayLogError('FUTURE_DATE', 'Zukünftige Tage können nicht bearbeitet werden.');
    }
    return { today, isToday: dateKey === today };
  }

  function entryAdapter(kind) {
    return {
      queries: ENTRY_SQL[kind],
      makeEntity: kind === 'food' ? FoodEntry.fromRow : MovementEntry.fromRow,
    };
  }

  function parseEntryId(id) {
    const entryId = Number(id);
    if (!Number.isSafeInteger(entryId)) {
      throw dayLogError('ENTRY_NOT_FOUND', 'Der Eintrag wurde nicht gefunden.');
    }
    return entryId;
  }

  async function loadDayByDate(executor, dateKey) {
    const row = await executor.one('SELECT * FROM day WHERE day_date = $1', [dateKey]);
    if (!row) {
      return null;
    }
    const foodRows = await executor.many(ENTRY_SQL.food.selectForDay, [row.id]);
    const movementRows = await executor.many(ENTRY_SQL.movement.selectForDay, [row.id]);
    return Day.fromRow(
      row,
      foodRows.map((entryRow) => FoodEntry.fromRow(entryRow)),
      movementRows.map((entryRow) => MovementEntry.fromRow(entryRow)),
    );
  }

  async function refreshTodaySnapshot(executor, dateKey, profile, snapshot) {
    return executor.one(
      `
      INSERT INTO day (
        day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm,
        snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal, updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
      ON CONFLICT (day_date) DO UPDATE SET
        profile_id = EXCLUDED.profile_id,
        snapshot_sex = EXCLUDED.snapshot_sex,
        snapshot_age_years = EXCLUDED.snapshot_age_years,
        snapshot_height_cm = EXCLUDED.snapshot_height_cm,
        snapshot_weight_kg = EXCLUDED.snapshot_weight_kg,
        resting_energy_kcal = EXCLUDED.resting_energy_kcal,
        goal_offset_kcal = EXCLUDED.goal_offset_kcal,
        updated_at = now()
      RETURNING *
      `,
      [
        dateKey,
        profile.id,
        snapshot.sex,
        snapshot.ageYears,
        snapshot.heightCm,
        snapshot.weightKg,
        snapshot.restingEnergyKcal,
        profile.goalOffsetKcal,
      ],
    );
  }

  async function createPastDaySnapshot(executor, dateKey, profile, snapshot) {
    return executor.one(
      `
      INSERT INTO day (
        day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm,
        snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (day_date) DO NOTHING
      RETURNING *
      `,
      [
        dateKey,
        profile.id,
        snapshot.sex,
        snapshot.ageYears,
        snapshot.heightCm,
        snapshot.weightKg,
        snapshot.restingEnergyKcal,
        profile.goalOffsetKcal,
      ],
    );
  }

  async function ensureDayForEntry(executor, dateKey) {
    const { isToday } = validateDateKey(dateKey);
    if (isToday) {
      const profile = await profileManagement.getCurrentProfile();
      return refreshTodaySnapshot(executor, dateKey, profile, profile.snapshot());
    }
    const existing = await executor.one('SELECT * FROM day WHERE day_date = $1', [dateKey]);
    if (existing) {
      return existing;
    }
    const profile = await profileManagement.getCurrentProfile();
    const created = await createPastDaySnapshot(executor, dateKey, profile, profile.snapshot());
    if (created) {
      return created;
    }
    return executor.one('SELECT * FROM day WHERE day_date = $1', [dateKey]);
  }

  function runMutation(executor, callback) {
    if (executor) {
      return callback(executor);
    }
    return db.transaction(callback);
  }

  async function getToday() {
    const dateKey = todayKey();
    return db.transaction(async (tx) => {
      const profile = await profileManagement.getCurrentProfile();
      await refreshTodaySnapshot(tx, dateKey, profile, profile.snapshot());
      return loadDayByDate(tx, dateKey);
    });
  }

  async function getDay(dateKey) {
    const { isToday } = validateDateKey(dateKey);
    if (isToday) {
      return getToday();
    }
    return loadDayByDate(db, dateKey);
  }

  async function listHistory() {
    const today = todayKey();
    const rows = await db.many(
      `
      SELECT d.*
      FROM day d
      WHERE d.day_date < $1
        AND (
          EXISTS (SELECT 1 FROM food_entry f WHERE f.day_id = d.id)
          OR EXISTS (SELECT 1 FROM movement_entry m WHERE m.day_id = d.id)
        )
      ORDER BY d.day_date DESC
      `,
      [today],
    );
    const summaries = [];
    for (const row of rows) {
      const foodRows = await db.many(ENTRY_SQL.food.selectForDay, [row.id]);
      const movementRows = await db.many(ENTRY_SQL.movement.selectForDay, [row.id]);
      const day = Day.fromRow(
        row,
        foodRows.map((entryRow) => FoodEntry.fromRow(entryRow)),
        movementRows.map((entryRow) => MovementEntry.fromRow(entryRow)),
      );
      if (!day.hasEntries()) {
        continue;
      }
      summaries.push({
        dateKey: day.dateKey,
        intakeKcal: day.intakeKcal(),
        effectiveBudgetKcal: day.effectiveBudgetKcal(),
        remainingKcal: day.remainingKcal(),
        trafficLight: day.trafficLight(),
      });
    }
    return summaries;
  }

  async function addEntry(kind, dateKey, input, options = {}) {
    validateDateKey(dateKey);
    const normalized = normalizeEntryInput(input);
    const { queries, makeEntity } = entryAdapter(kind);
    return runMutation(options.executor, async (tx) => {
      const dayRow = await ensureDayForEntry(tx, dateKey);
      const inserted = await tx.one(queries.insert, [
        dayRow.id,
        normalized.description,
        normalized.kcal,
        normalized.source,
      ]);
      return makeEntity(inserted);
    });
  }

  function addFoodEntry(dateKey, input, options = {}) {
    return addEntry('food', dateKey, input, options);
  }

  function addMovementEntry(dateKey, input, options = {}) {
    return addEntry('movement', dateKey, input, options);
  }

  async function updateEntry(kind, id, input, options = {}) {
    const normalized = normalizeEntryUpdate(input);
    const entryId = parseEntryId(id);
    const { queries, makeEntity } = entryAdapter(kind);
    return runMutation(options.executor, async (tx) => {
      const existing = await tx.one(queries.selectWithDay, [entryId]);
      if (!existing) {
        throw dayLogError('ENTRY_NOT_FOUND', 'Der Eintrag wurde nicht gefunden.');
      }
      validateDateKey(existing.day_date);
      await ensureDayForEntry(tx, existing.day_date);
      const updated = await tx.one(queries.update, [
        normalized.description,
        normalized.kcal,
        entryId,
      ]);
      return makeEntity(updated);
    });
  }

  function updateFoodEntry(id, input, options = {}) {
    return updateEntry('food', id, input, options);
  }

  function updateMovementEntry(id, input, options = {}) {
    return updateEntry('movement', id, input, options);
  }

  async function deleteEntry(kind, id, options = {}) {
    const entryId = parseEntryId(id);
    const { queries } = entryAdapter(kind);
    return runMutation(options.executor, async (tx) => {
      const existing = await tx.one(queries.selectWithDay, [entryId]);
      if (!existing) {
        throw dayLogError('ENTRY_NOT_FOUND', 'Der Eintrag wurde nicht gefunden.');
      }
      validateDateKey(existing.day_date);
      await ensureDayForEntry(tx, existing.day_date);
      await tx.query(queries.remove, [entryId]);
    });
  }

  function deleteFoodEntry(id, options = {}) {
    return deleteEntry('food', id, options);
  }

  function deleteMovementEntry(id, options = {}) {
    return deleteEntry('movement', id, options);
  }

  async function addEntries(dateKey, items, { source, executor } = {}) {
    validateDateKey(dateKey);
    const normalizedSource = parseEntrySource(source);
    if (!Array.isArray(items) || items.length < 1 || items.length > 50) {
      throw dayLogError('INVALID_ITEMS', 'Bitte füge zwischen 1 und 50 Einträgen hinzu.');
    }
    const normalizedItems = items.map((item) => {
      if (!item || typeof item !== 'object') {
        throw dayLogError('INVALID_ENTRY_KIND', 'Bitte wähle Essen oder Bewegung.');
      }
      if (item.kind !== 'food' && item.kind !== 'movement') {
        throw dayLogError('INVALID_ENTRY_KIND', 'Bitte wähle Essen oder Bewegung.');
      }
      return {
        kind: item.kind,
        description: parseEntryDescription(item.description),
        kcal: parseEntryKcal(item.kcal),
      };
    });

    return runMutation(executor, async (tx) => {
      const dayRow = await ensureDayForEntry(tx, dateKey);
      for (const item of normalizedItems) {
        const queries = ENTRY_SQL[item.kind];
        await tx.query(queries.insert, [dayRow.id, item.description, item.kcal, normalizedSource]);
      }
      return loadDayByDate(tx, dateKey);
    });
  }

  async function copyEntriesToToday(sourceDateKey) {
    const { today, isToday } = validateDateKey(sourceDateKey);
    if (isToday) {
      throw dayLogError(
        'COPY_SOURCE_NOT_PAST',
        'Nur Einträge vergangener Tage können nach heute übernommen werden.',
      );
    }

    return db.transaction(async (tx) => {
      const sourceDay = await loadDayByDate(tx, sourceDateKey);
      if (!sourceDay || !sourceDay.hasEntries()) {
        throw dayLogError(
          'NO_ENTRIES_TO_COPY',
          'Für diesen Tag gibt es keine Einträge zum Übernehmen.',
        );
      }

      const todayRow = await ensureDayForEntry(tx, today);
      await tx.query(COPY_SQL.food, [todayRow.id, 'manual', sourceDay.id]);
      await tx.query(COPY_SQL.movement, [todayRow.id, 'manual', sourceDay.id]);
      const copiedFoodCount = sourceDay.foodEntries.length;
      const copiedMovementCount = sourceDay.movementEntries.length;
      const day = await loadDayByDate(tx, today);
      return {
        sourceDateKey,
        targetDateKey: today,
        copiedFoodCount,
        copiedMovementCount,
        copiedCount: copiedFoodCount + copiedMovementCount,
        day,
      };
    });
  }

  return {
    getToday,
    getDay,
    listHistory,
    addFoodEntry,
    addMovementEntry,
    updateFoodEntry,
    updateMovementEntry,
    deleteFoodEntry,
    deleteMovementEntry,
    addEntries,
    copyEntriesToToday,
  };
}

export default createDayLog;
