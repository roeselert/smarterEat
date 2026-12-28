import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { createLocalDatabase } from '../../../src/smarter-eat/local-store/boundary/local-database.js';
import {
  MIGRATIONS,
  SCHEMA_VERSION,
  runMigrations,
} from '../../../src/smarter-eat/local-store/boundary/migrations.js';

async function createV1RawDatabase({ withDomainData = true } = {}) {
  const raw = new PGlite('memory://');
  await raw.waitReady;
  await raw.query(`
    CREATE TABLE schema_migration (
      version INTEGER PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  for (const statement of MIGRATIONS[0].statements) {
    await raw.query(statement);
  }
  await raw.query('INSERT INTO schema_migration (version) VALUES ($1)', [1]);
  if (withDomainData) {
    await raw.query(
      `UPDATE inference_config SET base_url = $1, api_token = $2, model = $3 WHERE id = 1`,
      ['https://legacy.example.test/v1', 'legacy-secret-token', 'existing-model'],
    );
    await raw.query(
      `INSERT INTO profile (id, sex, age_years, height_cm, weight_kg, goal_offset_kcal)
       VALUES (1, 'female', 30, 165, 60, -200)`,
    );
    await raw.query(
      `INSERT INTO day (day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm, snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal)
       VALUES ('2026-05-14', 1, 'female', 30, 165, 60, 1320, -200)`,
    );
    await raw.query(
      `INSERT INTO food_entry (day_id, description, kcal, source)
       SELECT id, 'Haferflocken', 350, 'manual' FROM day WHERE day_date = '2026-05-14'`,
    );
    const message = await raw.query(
      `INSERT INTO chat_message (role, content) VALUES ('user', 'Hallo') RETURNING id`,
    );
    await raw.query(
      `INSERT INTO chat_turn (user_message_id, target_date, status, error_kind, error_status)
       VALUES ($1, '2026-05-14', 'failed', 'http', 500)`,
      [message.rows[0].id],
    );
  }
  return raw;
}

function classReturning(raw) {
  return class StubPGlite {
    constructor() {
      return raw;
    }
  };
}

describe('local-store schema v1 -> v2 migration (FR-4, NFR-2, NFR-4)', () => {
  it('keeps v1 immutable and defines v2 statements', () => {
    expect(SCHEMA_VERSION).toBe(2);
    expect(MIGRATIONS[0].version).toBe(1);
    expect(MIGRATIONS[1].version).toBe(2);
    expect(MIGRATIONS[0].statements.join('\n')).toContain('base_url');
    expect(MIGRATIONS[0].statements.join('\n')).toContain('api_token');
    expect(MIGRATIONS[1].statements.join('\n')).toContain('DROP COLUMN IF EXISTS base_url');
    expect(MIGRATIONS[1].statements.join('\n')).toContain('DROP COLUMN IF EXISTS api_token');
    expect(MIGRATIONS[1].statements.join('\n')).toContain("'unauthorized'");
    expect(MIGRATIONS[1].statements.join('\n')).toContain(
      'ALTER COLUMN user_message_id DROP NOT NULL',
    );
    expect(MIGRATIONS[1].statements.join('\n')).toContain('ON DELETE SET NULL');
    expect(Object.isFrozen(MIGRATIONS[0])).toBe(true);
    expect(Object.isFrozen(MIGRATIONS[1])).toBe(true);
    expect(Object.isFrozen(MIGRATIONS[0].statements)).toBe(true);
    expect(Object.isFrozen(MIGRATIONS[1].statements)).toBe(true);
  });

  it('upgrades a v1 database, preserves domain data/model, drops legacy columns and allows unauthorized turns', async () => {
    const raw = await createV1RawDatabase();
    const db = await createLocalDatabase({
      PGliteClass: classReturning(raw),
      dataDir: `idb://smarter-eat-user-${'b'.repeat(64)}`,
    });
    try {
      const migrations = await db.many(
        'SELECT version FROM schema_migration ORDER BY version',
      );
      expect(migrations.map((row) => Number(row.version))).toEqual([1, 2]);

      const columns = await db.many(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'inference_config'`,
      );
      const columnNames = columns.map((row) => row.column_name).sort();
      expect(columnNames).toEqual(['id', 'model', 'updated_at']);
      expect(columnNames).not.toContain('base_url');
      expect(columnNames).not.toContain('api_token');

      const config = await db.one('SELECT * FROM inference_config WHERE id = 1');
      expect(config.model).toBe('existing-model');

      // Combined v2 also makes chat_turn message references nullable with SET NULL.
      const turnColumns = await db.many(
        `SELECT column_name, is_nullable
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'chat_turn'
           AND column_name IN ('user_message_id', 'assistant_message_id')
         ORDER BY column_name`,
      );
      expect(
        turnColumns.map((row) => ({
          name: row.column_name,
          nullable: row.is_nullable,
        })),
      ).toEqual([
        { name: 'assistant_message_id', nullable: 'YES' },
        { name: 'user_message_id', nullable: 'YES' },
      ]);
      const turnFks = await db.many(
        `SELECT conname, confdeltype
         FROM pg_constraint
         WHERE conrelid = 'chat_turn'::regclass AND contype = 'f'
         ORDER BY conname`,
      );
      const turnFkMap = Object.fromEntries(
        turnFks.map((row) => [row.conname, row.confdeltype]),
      );
      expect(turnFkMap.chat_turn_user_message_id_fkey).toBe('n');
      expect(turnFkMap.chat_turn_assistant_message_id_fkey).toBe('n');

      const profile = await db.one('SELECT * FROM profile WHERE id = 1');
      expect(profile.sex).toBe('female');
      expect(Number(profile.goal_offset_kcal)).toBe(-200);

      const day = await db.one('SELECT * FROM day WHERE day_date = $1', ['2026-05-14']);
      expect(day.goal_offset_kcal).toEqual(-200);
      expect(await db.many('SELECT * FROM food_entry')).toHaveLength(1);

      const turns = await db.many('SELECT * FROM chat_turn');
      expect(turns).toHaveLength(1);
      expect(turns[0].error_kind).toBe('http');
      expect(Number(turns[0].error_status)).toBe(500);

      const message = await db.one(
        `INSERT INTO chat_message (role, content) VALUES ('user', 'Nochmal') RETURNING *`,
      );
      const unauthorizedTurn = await db.one(
        `INSERT INTO chat_turn (user_message_id, target_date, status, error_kind, error_status)
         VALUES ($1, '2026-05-15', 'failed', 'unauthorized', 401) RETURNING *`,
        [message.id],
      );
      expect(unauthorizedTurn.error_kind).toBe('unauthorized');
      expect(Number(unauthorizedTurn.error_status)).toBe(401);

      // Repeated initialization stays idempotent and keeps all rows.
      await runMigrations(db);
      expect(await db.many('SELECT * FROM schema_migration')).toHaveLength(2);
      expect(await db.many('SELECT * FROM profile')).toHaveLength(1);
      expect(await db.many('SELECT * FROM food_entry')).toHaveLength(1);
      expect(await db.many('SELECT * FROM chat_turn')).toHaveLength(2);
      expect(await db.many('SELECT * FROM inference_config')).toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  it('rolls back a failed v1 -> v2 migration transaction without recording version 2', async () => {
    const raw = await createV1RawDatabase({ withDomainData: false });
    // Remove the inference_config table so the first v2 statement fails.
    await raw.query('DROP TABLE inference_config');
    const nonClosingRaw = new Proxy(raw, {
      get(target, property) {
        if (property === 'close') {
          return async () => {};
        }
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const PGliteClass = classReturning(nonClosingRaw);
    await expect(
      createLocalDatabase({
        PGliteClass,
        dataDir: `idb://smarter-eat-user-${'c'.repeat(64)}`,
      }),
    ).rejects.toThrow();
    const rows = await raw.query('SELECT version FROM schema_migration ORDER BY version');
    expect(rows.rows.map((row) => Number(row.version))).toEqual([1]);
    await raw.close();
  });

  it('rejects invalid error_kind values at the database constraint level (FR-4)', async () => {
    const raw = await createV1RawDatabase({ withDomainData: false });
    const db = await createLocalDatabase({
      PGliteClass: classReturning(raw),
      dataDir: 'memory://migration-check',
    });
    try {
      const message = await db.one(
        `INSERT INTO chat_message (role, content) VALUES ('user', 'Test') RETURNING *`,
      );
      await expect(
        db.query(
          `INSERT INTO chat_turn (user_message_id, target_date, status, error_kind)
           VALUES ($1, '2026-05-15', 'failed', 'bogus')`,
          [message.id],
        ),
      ).rejects.toThrow();
    } finally {
      await db.close();
    }
  });
});
