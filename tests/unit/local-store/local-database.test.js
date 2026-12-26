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

  it('initializes schema v1 and seeds the default inference_config row', async () => {
    expect(SCHEMA_VERSION).toBe(1);
    expect(MIGRATIONS).toHaveLength(1);
    expect(Object.isFrozen(MIGRATIONS)).toBe(true);
    const db = await createDb();
    try {
      const migrationRows = await db.many('SELECT * FROM schema_migration ORDER BY version');
      expect(migrationRows).toHaveLength(1);
      expect(Number(migrationRows[0].version)).toBe(1);

      const config = await db.one('SELECT * FROM inference_config WHERE id = $1', [1]);
      expect(config.base_url).toBe('https://router.huggingface.co/v1');
      expect(config.api_token).toBe('');
      expect(config.model).toBe('');

      const tables = await db.many(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
      );
      const names = tables.map((row) => row.table_name);
      for (const expected of [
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
      expect(migrationRows).toHaveLength(1);
      const configRows = await db.many('SELECT * FROM inference_config');
      expect(configRows).toHaveLength(1);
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
});
