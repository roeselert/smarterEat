import { describe, expect, it } from 'vitest';
import { createLocalDatabase } from '../../../src/smarter-eat/local-store/boundary/local-database.js';
import {
  MIGRATIONS,
  SCHEMA_VERSION,
  runMigrations,
} from '../../../src/smarter-eat/local-store/boundary/migrations.js';
import { PGlite } from '@electric-sql/pglite';

async function createDb() {
  return createLocalDatabase({ PGliteClass: PGlite, dataDir: 'memory://' });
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

function createFlushSpyHarness() {
  const state = {
    instance: null,
    syncCalls: [],
    syncImpl: null,
  };
  class FlushSpyPGlite extends PGlite {
    constructor(dataDir) {
      super(dataDir);
      state.instance = this;
    }

    async syncToFs(relaxedDurability) {
      state.syncCalls.push(relaxedDurability ?? null);
      if (state.syncImpl) {
        return await state.syncImpl(relaxedDurability);
      }
      return await super.syncToFs(relaxedDurability);
    }
  }
  return {
    state,
    async create() {
      const db = await createLocalDatabase({
        PGliteClass: FlushSpyPGlite,
        dataDir: 'memory://',
      });
      // Ignore initialization/migration syncs; focus assertions on explicit flush() calls.
      state.syncCalls.length = 0;
      return db;
    },
  };
}

function createRawAdapter(raw) {
  function createExecutor(target) {
    return {
      query: (sql, params = []) => target.query(sql, params),
      async one(sql, params = []) {
        const result = await target.query(sql, params);
        return result.rows?.[0] ?? null;
      },
      async many(sql, params = []) {
        const result = await target.query(sql, params);
        return result.rows ?? [];
      },
    };
  }
  const base = createExecutor(raw);
  let active = null;
  const route = () => active ?? base;
  return {
    query: (sql, params = []) => route().query(sql, params),
    one: (sql, params = []) => route().one(sql, params),
    many: (sql, params = []) => route().many(sql, params),
    async transaction(callback) {
      if (active) {
        return callback(active);
      }
      return raw.transaction(async (tx) => {
        const executor = createExecutor(tx);
        active = executor;
        try {
          return await callback(executor);
        } finally {
          active = null;
        }
      });
    },
  };
}

async function createV1Database() {
  const raw = new PGlite('memory://');
  await raw.waitReady;
  const adapter = createRawAdapter(raw);
  await adapter.query(`
    CREATE TABLE IF NOT EXISTS schema_migration (
      version INTEGER PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  for (const statement of MIGRATIONS[0].statements) {
    await adapter.query(statement);
  }
  await adapter.query('INSERT INTO schema_migration (version) VALUES ($1)', [1]);
  return { raw, adapter };
}

async function createV2Database() {
  const raw = new PGlite('memory://');
  await raw.waitReady;
  const adapter = createRawAdapter(raw);
  await adapter.query(`
    CREATE TABLE IF NOT EXISTS schema_migration (
      version INTEGER PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  for (const migration of MIGRATIONS.slice(0, 2)) {
    for (const statement of migration.statements) {
      await adapter.query(statement);
    }
    await adapter.query('INSERT INTO schema_migration (version) VALUES ($1)', [
      migration.version,
    ]);
  }
  return { raw, adapter };
}

describe('local-store local-database and migrations (FR-2, NFR-2, NFR-4)', () => {
  it('requires a PGliteClass and transaction callback', async () => {
    await expect(createLocalDatabase({})).rejects.toThrow(TypeError);
    const db = await createDb();
    try {
      await expect(db.transaction(null)).rejects.toThrow(TypeError);
    } finally {
      await db.close();
    }
  });

  it('initializes schema v3 and seeds the default inference_config and app_settings rows', async () => {
    expect(SCHEMA_VERSION).toBe(3);
    expect(MIGRATIONS).toHaveLength(3);
    expect(Object.isFrozen(MIGRATIONS)).toBe(true);
    expect(Object.isFrozen(MIGRATIONS[1])).toBe(true);
    expect(Object.isFrozen(MIGRATIONS[1].statements)).toBe(true);
    expect(Object.isFrozen(MIGRATIONS[2])).toBe(true);
    expect(Object.isFrozen(MIGRATIONS[2].statements)).toBe(true);
    const db = await createDb();
    try {
      const migrationRows = await db.many('SELECT * FROM schema_migration ORDER BY version');
      expect(migrationRows).toHaveLength(3);
      expect(migrationRows.map((row) => Number(row.version))).toEqual([1, 2, 3]);

      const config = await db.one('SELECT * FROM inference_config WHERE id = $1', [1]);
      expect(config.base_url).toBe('https://router.huggingface.co/v1');
      expect(config.api_token).toBe('');
      expect(config.model).toBe('');

      const settingsRows = await db.many('SELECT * FROM app_settings');
      expect(settingsRows).toHaveLength(1);
      expect(Number(settingsRows[0].id)).toBe(1);
      expect(settingsRows[0].calorie_recommendation_enabled).toBe(false);
      expect(settingsRows[0].updated_at).toBeTruthy();

      const tables = await db.many(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
      );
      const names = tables.map((row) => row.table_name);
      for (const expected of [
        'app_settings',
        'calorie_recommendation',
        'chat_message',
        'chat_turn',
        'day',
        'food_entry',
        'food_proposal',
        'inference_config',
        'movement_entry',
        'profile',
        'proposal_item',
        'schema_migration',
      ]) {
        expect(names).toContain(expected);
      }
      const profiles = await db.many('SELECT * FROM profile');
      expect(profiles).toHaveLength(0);
    } finally {
      await db.close();
    }
  });

  it('runs migrations idempotently without duplicate rows or data loss (FR-2/NFR-4)', async () => {
    const db = await createDb();
    try {
      await db.query(
        `INSERT INTO profile (id, sex, age_years, height_cm, weight_kg, goal_offset_kcal) VALUES (1, 'male', 30, 180, 80, NULL)`,
      );
      await runMigrations(db);
      await runMigrations(db);
      const migrationRows = await db.many('SELECT * FROM schema_migration ORDER BY version');
      expect(migrationRows).toHaveLength(3);
      expect(migrationRows.map((row) => Number(row.version))).toEqual([1, 2, 3]);
      const configRows = await db.many('SELECT * FROM inference_config');
      expect(configRows).toHaveLength(1);
      const settingsRows = await db.many('SELECT * FROM app_settings');
      expect(settingsRows).toHaveLength(1);
      expect(settingsRows[0].calorie_recommendation_enabled).toBe(false);
      const profileRows = await db.many('SELECT * FROM profile');
      expect(profileRows).toHaveLength(1);
      expect(Number(profileRows[0].age_years)).toBe(30);
    } finally {
      await db.close();
    }
  });

  it('provides query/one/many with parameter binding (NFR-2)', async () => {
    const db = await createDb();
    try {
      await db.query(
        `INSERT INTO profile (id, sex, age_years, height_cm, weight_kg, goal_offset_kcal) VALUES (1, $1, $2, $3, $4, $5)`,
        ['female', 30, 165, 60, null],
      );
      const row = await db.one('SELECT age_years FROM profile WHERE sex = $1', ['female']);
      expect(Number(row.age_years)).toBe(30);
      expect(await db.one('SELECT * FROM profile WHERE sex = $1', ['male'])).toBeNull();
      const rows = await db.many('SELECT * FROM profile WHERE age_years = $1', [30]);
      expect(rows).toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  it('rolls back transactions on failure and supports nested executor routing (NFR-4)', async () => {
    const db = await createDb();
    try {
      await db.query(
        `INSERT INTO profile (id, sex, age_years, height_cm, weight_kg, goal_offset_kcal) VALUES (1, 'male', 30, 180, 80, NULL)`,
      );
      await expect(
        db.transaction(async (tx) => {
          await tx.query(
            `INSERT INTO day (day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm, snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal)
             VALUES ($1, 1, 'male', 30, 180, 80, 1780, NULL)`,
            ['2026-05-14'],
          );
          await db.query(
            `INSERT INTO food_entry (day_id, description, kcal, source)
             SELECT id, $1, $2, $3 FROM day WHERE day_date = $4`,
            ['Rollback', 100, 'manual', '2026-05-14'],
          );
          throw new Error('forced failure');
        }),
      ).rejects.toThrow('forced failure');

      expect(await db.many('SELECT * FROM day')).toHaveLength(0);
      expect(await db.many('SELECT * FROM food_entry')).toHaveLength(0);

      const committed = await db.transaction(async (tx) => {
        const day = await tx.one(
          `INSERT INTO day (day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm, snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal)
           VALUES ($1, 1, 'male', 30, 180, 80, 1780, NULL) RETURNING *`,
          ['2026-05-15'],
        );
        // Nested transaction reuses the active executor rather than opening a second transaction.
        await db.transaction(async (nestedTx) => {
          await nestedTx.query(
            `INSERT INTO food_entry (day_id, description, kcal, source) VALUES ($1, $2, $3, $4)`,
            [day.id, 'Committed', 250, 'manual'],
          );
        });
        return day;
      });
      expect(Number(committed.day_date.replaceAll('-', ''))).toBe(20260515);
      const entries = await db.many('SELECT * FROM food_entry');
      expect(entries).toHaveLength(1);
      expect(entries[0].description).toBe('Committed');
    } finally {
      await db.close();
    }
  });

  it('FR-3/NFR-2: exposes flush() that calls raw.syncToFs() once and resolves only after sync completes', async () => {
    const harness = createFlushSpyHarness();
    const db = await harness.create();
    try {
      expect(typeof db.flush).toBe('function');
      const gate = deferred();
      let syncCompleted = false;
      let flushSettled = false;
      harness.state.syncImpl = async () => {
        await gate.promise;
        syncCompleted = true;
      };

      const flushPromise = db.flush().then(() => {
        flushSettled = true;
      });

      expect(harness.state.syncCalls).toHaveLength(1);
      await Promise.resolve();
      await Promise.resolve();
      expect(syncCompleted).toBe(false);
      expect(flushSettled).toBe(false);

      gate.resolve();
      await flushPromise;
      expect(syncCompleted).toBe(true);
      expect(flushSettled).toBe(true);
      expect(harness.state.syncCalls).toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  it('FR-3/NFR-2: flush() propagates syncToFs rejection without masking and can be retried', async () => {
    const harness = createFlushSpyHarness();
    const db = await harness.create();
    try {
      const rawFailure = new Error('simulierter syncToFs Fehler');
      harness.state.syncImpl = async () => {
        throw rawFailure;
      };

      let caught = null;
      try {
        await db.flush();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBe(rawFailure);
      expect(harness.state.syncCalls).toHaveLength(1);

      // Retrying after a rejected flush calls syncToFs again and succeeds.
      harness.state.syncImpl = async () => {};
      await expect(db.flush()).resolves.toBeUndefined();
      expect(harness.state.syncCalls).toHaveLength(2);

      // Existing adapter behavior remains usable after flush calls.
      const row = await db.one('SELECT $1::int AS value', [42]);
      expect(Number(row.value)).toBe(42);
    } finally {
      await db.close();
    }
  });

  it('FR-3/NFR-2: migration v2 makes chat_turn message references nullable with ON DELETE SET NULL on fresh databases', async () => {
    const db = await createDb();
    try {
      const columns = await db.many(
        `SELECT column_name, is_nullable
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'chat_turn'
           AND column_name IN ('user_message_id', 'assistant_message_id')
         ORDER BY column_name`,
      );
      expect(columns.map((row) => ({ name: row.column_name, nullable: row.is_nullable }))).toEqual([
        { name: 'assistant_message_id', nullable: 'YES' },
        { name: 'user_message_id', nullable: 'YES' },
      ]);

      const fks = await db.many(
        `SELECT conname, confdeltype
         FROM pg_constraint
         WHERE conrelid = 'chat_turn'::regclass AND contype = 'f'
         ORDER BY conname`,
      );
      const fkMap = Object.fromEntries(fks.map((row) => [row.conname, row.confdeltype]));
      expect(fkMap.chat_turn_user_message_id_fkey).toBe('n');
      expect(fkMap.chat_turn_assistant_message_id_fkey).toBe('n');

      // Explicit NULL user_message_id is accepted after migration v2.
      const nullTurn = await db.one(
        `INSERT INTO chat_turn (user_message_id, target_date, status)
         VALUES ($1, $2, $3) RETURNING *`,
        [null, '2026-05-15', 'manual'],
      );
      expect(nullTurn.user_message_id).toBeNull();
      await db.query('DELETE FROM chat_turn WHERE id = $1', [nullTurn.id]);

      const userMessage = await db.one(
        `INSERT INTO chat_message (role, content) VALUES ('user', $1) RETURNING *`,
        ['Frische Frage'],
      );
      const assistantMessage = await db.one(
        `INSERT INTO chat_message (role, content) VALUES ('assistant', $1) RETURNING *`,
        ['Frische Antwort'],
      );
      const turn = await db.one(
        `INSERT INTO chat_turn (user_message_id, assistant_message_id, target_date, status)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [userMessage.id, assistantMessage.id, '2026-05-15', 'answered'],
      );
      const proposal = await db.one(
        `INSERT INTO food_proposal (turn_id, status) VALUES ($1, $2) RETURNING *`,
        [turn.id, 'pending'],
      );
      await db.query(
        `INSERT INTO proposal_item (proposal_id, kind, description, kcal, position)
         VALUES ($1, $2, $3, $4, $5)`,
        [proposal.id, 'food', 'Apfel', 80, 0],
      );

      // Deleting chat messages must SET NULL on the turn, never cascade.
      await db.query('DELETE FROM chat_message');
      expect(await db.many('SELECT * FROM chat_message')).toHaveLength(0);
      const preservedTurn = await db.one('SELECT * FROM chat_turn WHERE id = $1', [turn.id]);
      expect(preservedTurn).not.toBeNull();
      expect(preservedTurn.user_message_id).toBeNull();
      expect(preservedTurn.assistant_message_id).toBeNull();
      expect(preservedTurn.status).toBe('answered');
      expect(preservedTurn.target_date).toBe('2026-05-15');
      expect(await db.many('SELECT * FROM food_proposal')).toHaveLength(1);
      expect(await db.many('SELECT * FROM proposal_item')).toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  it('FR-3/NFR-2: existing v1 database upgrades to v2 with data intact, SET NULL behavior and idempotent re-run', async () => {
    const { raw, adapter } = await createV1Database();
    try {
      const v1Column = await adapter.one(
        `SELECT is_nullable FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'chat_turn'
           AND column_name = 'user_message_id'`,
      );
      expect(v1Column.is_nullable).toBe('NO');
      const v1Fk = await adapter.one(
        `SELECT confdeltype FROM pg_constraint WHERE conname = $1`,
        ['chat_turn_user_message_id_fkey'],
      );
      expect(v1Fk.confdeltype).toBe('c');

      await adapter.query(
        `INSERT INTO profile (id, sex, age_years, height_cm, weight_kg, goal_offset_kcal)
         VALUES (1, $1, $2, $3, $4, $5)`,
        ['male', 30, 180, 80, null],
      );
      const day = await adapter.one(
        `INSERT INTO day (day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm, snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal)
         VALUES ($1, 1, 'male', 30, 180, 80, 1780, NULL) RETURNING *`,
        ['2026-05-15'],
      );
      await adapter.query(
        `INSERT INTO food_entry (day_id, description, kcal, source) VALUES ($1, $2, $3, $4)`,
        [day.id, 'V1 Eintrag', 300, 'manual'],
      );
      const userMessage = await adapter.one(
        `INSERT INTO chat_message (role, content) VALUES ('user', $1) RETURNING *`,
        ['V1 Frage'],
      );
      const assistantMessage = await adapter.one(
        `INSERT INTO chat_message (role, content) VALUES ('assistant', $1) RETURNING *`,
        ['V1 Antwort'],
      );
      const turn = await adapter.one(
        `INSERT INTO chat_turn (user_message_id, assistant_message_id, target_date, status)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [userMessage.id, assistantMessage.id, '2026-05-15', 'answered'],
      );
      const proposal = await adapter.one(
        `INSERT INTO food_proposal (turn_id, status) VALUES ($1, $2) RETURNING *`,
        [turn.id, 'pending'],
      );
      await adapter.query(
        `INSERT INTO proposal_item (proposal_id, kind, description, kcal, position)
         VALUES ($1, $2, $3, $4, $5)`,
        [proposal.id, 'food', 'V1 Item', 120, 0],
      );

      await runMigrations(adapter);
      const versions = await adapter.many(
        'SELECT version FROM schema_migration ORDER BY version',
      );
      expect(versions.map((row) => Number(row.version))).toEqual([1, 2, 3]);

      const upgradedColumn = await adapter.one(
        `SELECT is_nullable FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'chat_turn'
           AND column_name = 'user_message_id'`,
      );
      expect(upgradedColumn.is_nullable).toBe('YES');
      const upgradedFk = await adapter.one(
        `SELECT confdeltype FROM pg_constraint WHERE conname = $1`,
        ['chat_turn_user_message_id_fkey'],
      );
      expect(upgradedFk.confdeltype).toBe('n');

      // All v1 rows survive the upgrade and remain readable.
      const profiles = await adapter.many('SELECT * FROM profile');
      expect(profiles).toHaveLength(1);
      expect(Number(profiles[0].age_years)).toBe(30);
      const days = await adapter.many('SELECT * FROM day');
      expect(days).toHaveLength(1);
      expect(days[0].day_date).toBe('2026-05-15');
      const entries = await adapter.many('SELECT * FROM food_entry');
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        description: 'V1 Eintrag',
        kcal: 300,
        source: 'manual',
      });
      expect(await adapter.many('SELECT * FROM chat_message')).toHaveLength(2);
      const upgradedTurn = await adapter.one('SELECT * FROM chat_turn WHERE id = $1', [
        turn.id,
      ]);
      expect(Number(upgradedTurn.user_message_id)).toBe(Number(userMessage.id));
      expect(Number(upgradedTurn.assistant_message_id)).toBe(Number(assistantMessage.id));
      expect(upgradedTurn.target_date).toBe('2026-05-15');
      expect(upgradedTurn.status).toBe('answered');

      // Deleting messages now sets both turn references to NULL and preserves proposals.
      await adapter.query('DELETE FROM chat_message');
      const preservedTurn = await adapter.one('SELECT * FROM chat_turn WHERE id = $1', [
        turn.id,
      ]);
      expect(preservedTurn).not.toBeNull();
      expect(preservedTurn.user_message_id).toBeNull();
      expect(preservedTurn.assistant_message_id).toBeNull();
      expect(preservedTurn.status).toBe('answered');
      expect(await adapter.many('SELECT * FROM food_proposal')).toHaveLength(1);
      const items = await adapter.many('SELECT * FROM proposal_item');
      expect(items).toHaveLength(1);
      expect(items[0].description).toBe('V1 Item');
      expect(await adapter.many('SELECT * FROM food_entry')).toHaveLength(1);

      // Re-running migrations is a no-op (no duplicate version rows or errors).
      await runMigrations(adapter);
      await runMigrations(adapter);
      const finalVersions = await adapter.many(
        'SELECT version FROM schema_migration ORDER BY version',
      );
      expect(finalVersions.map((row) => Number(row.version))).toEqual([1, 2, 3]);
      expect(await adapter.many('SELECT * FROM chat_message')).toHaveLength(0);
      expect(await adapter.many('SELECT * FROM chat_turn')).toHaveLength(1);

      // Migration v3 also ran on the upgraded database.
      const v3Tables = await adapter.many(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name IN ('app_settings', 'calorie_recommendation')`,
      );
      expect(v3Tables.map((row) => row.table_name).sort()).toEqual([
        'app_settings',
        'calorie_recommendation',
      ]);
      const settings = await adapter.many('SELECT * FROM app_settings');
      expect(settings).toHaveLength(1);
      expect(settings[0].calorie_recommendation_enabled).toBe(false);
    } finally {
      await raw.close();
    }
  });

  it('FR-4/NFR-2: upgrades an existing schema v2 database to v3 with all data intact and idempotent re-runs', async () => {
    const { raw, adapter } = await createV2Database();
    try {
      await adapter.query(
        `INSERT INTO profile (id, sex, age_years, height_cm, weight_kg, goal_offset_kcal)
         VALUES (1, 'female', 30, 165, 60, -200)`,
      );
      const day = await adapter.one(
        `INSERT INTO day (day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm, snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal)
         VALUES ('2026-05-14', 1, 'female', 30, 165, 60, 1320, -200) RETURNING *`,
      );
      await adapter.query(
        `INSERT INTO food_entry (day_id, description, kcal, source) VALUES ($1, $2, $3, $4)`,
        [day.id, 'V2 Eintrag', 700, 'manual'],
      );
      await adapter.query(
        `INSERT INTO movement_entry (day_id, description, kcal, source) VALUES ($1, $2, $3, $4)`,
        [day.id, 'V2 Lauf', 200, 'ai'],
      );
      const message = await adapter.one(
        `INSERT INTO chat_message (role, content) VALUES ('user', $1) RETURNING *`,
        ['V2 Frage'],
      );
      await adapter.query(
        `INSERT INTO chat_turn (user_message_id, target_date, status) VALUES ($1, $2, $3)`,
        [message.id, '2026-05-14', 'manual'],
      );
      await adapter.query(
        `UPDATE inference_config SET base_url = $1, api_token = $2, model = $3 WHERE id = 1`,
        ['https://v2.example.test/v1', 'v2-token', 'v2-model'],
      );

      await runMigrations(adapter);
      const versions = await adapter.many(
        'SELECT version FROM schema_migration ORDER BY version',
      );
      expect(versions.map((row) => Number(row.version))).toEqual([1, 2, 3]);

      expect(await adapter.many('SELECT * FROM profile')).toHaveLength(1);
      const dayRow = await adapter.one('SELECT * FROM day WHERE id = $1', [day.id]);
      expect(dayRow.day_date).toBe('2026-05-14');
      expect(Number(dayRow.resting_energy_kcal)).toBe(1320);
      expect(await adapter.many('SELECT * FROM food_entry')).toHaveLength(1);
      expect(await adapter.many('SELECT * FROM movement_entry')).toHaveLength(1);
      expect(await adapter.many('SELECT * FROM chat_message')).toHaveLength(1);
      expect(await adapter.many('SELECT * FROM chat_turn')).toHaveLength(1);
      const config = await adapter.one('SELECT * FROM inference_config WHERE id = 1');
      expect(config.api_token).toBe('v2-token');
      expect(config.model).toBe('v2-model');

      const settings = await adapter.many('SELECT * FROM app_settings');
      expect(settings).toHaveLength(1);
      expect(Number(settings[0].id)).toBe(1);
      expect(settings[0].calorie_recommendation_enabled).toBe(false);
      expect(await adapter.many('SELECT * FROM calorie_recommendation')).toHaveLength(0);

      await runMigrations(adapter);
      await runMigrations(adapter);
      const finalVersions = await adapter.many(
        'SELECT version FROM schema_migration ORDER BY version',
      );
      expect(finalVersions.map((row) => Number(row.version))).toEqual([1, 2, 3]);
      expect(await adapter.many('SELECT * FROM app_settings')).toHaveLength(1);
      expect(await adapter.many('SELECT * FROM food_entry')).toHaveLength(1);
    } finally {
      await raw.close();
    }
  });

  it('FR-4: enforces calorie_recommendation constraints, primary key, app_settings checks and day cascade', async () => {
    const db = await createDb();
    try {
      await db.query(
        `INSERT INTO profile (id, sex, age_years, height_cm, weight_kg, goal_offset_kcal)
         VALUES (1, 'male', 30, 180, 80, NULL)`,
      );
      const day = await db.one(
        `INSERT INTO day (day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm, snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal)
         VALUES ('2026-05-15', 1, 'male', 30, 180, 80, 1780, NULL) RETURNING *`,
      );
      const insertSql = `INSERT INTO calorie_recommendation
        (day_id, meal_description, meal_kcal, recommendation_text)
        VALUES ($1, $2, $3, $4)`;

      for (const [description, kcal, text] of [
        ['', 500, 'Empfehlung'],
        ['x'.repeat(201), 500, 'Empfehlung'],
        ['Pizza', -1, 'Empfehlung'],
        ['Pizza', 20001, 'Empfehlung'],
        ['Pizza', 500, ''],
        ['Pizza', 500, 'x'.repeat(501)],
      ]) {
        await expect(db.query(insertSql, [day.id, description, kcal, text])).rejects.toThrow();
      }

      // Boundary values are accepted.
      await db.query(insertSql, [day.id, 'x'.repeat(200), 0, 'y'.repeat(500)]);
      const stored = await db.one(
        'SELECT * FROM calorie_recommendation WHERE day_id = $1',
        [day.id],
      );
      expect(stored.meal_description).toHaveLength(200);
      expect(Number(stored.meal_kcal)).toBe(0);
      expect(stored.recommendation_text).toHaveLength(500);

      // Primary key: one recommendation per day.
      await expect(db.query(insertSql, [day.id, 'Pizza', 500, 'Empfehlung'])).rejects.toThrow();
      // FK: unknown day id is rejected.
      await expect(db.query(insertSql, [9999, 'Pizza', 500, 'Empfehlung'])).rejects.toThrow();

      // app_settings is restricted to the single row id = 1.
      await expect(db.query('INSERT INTO app_settings (id, calorie_recommendation_enabled) VALUES (2, false)')).rejects.toThrow();
      await expect(
        db.query('UPDATE app_settings SET calorie_recommendation_enabled = NULL WHERE id = 1'),
      ).rejects.toThrow();
      expect(await db.many('SELECT * FROM app_settings')).toHaveLength(1);

      // Deleting the day cascades to the cached recommendation.
      await db.query('DELETE FROM day WHERE id = $1', [day.id]);
      expect(await db.many('SELECT * FROM calorie_recommendation')).toHaveLength(0);
    } finally {
      await db.close();
    }
  });
});
