import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackupManagement } from '../../../src/smarter-eat/data-backup/control/backup-management.js';
import { validateBackupDocument } from '../../../src/smarter-eat/data-backup/entity/backup-document.js';
import { createProfileManagement } from '../../../src/smarter-eat/profile/control/profile-management.js';
import { createProviderConfiguration } from '../../../src/smarter-eat/inference-settings/control/provider-configuration.js';
import { createDayLog } from '../../../src/smarter-eat/daily-log/control/day-log.js';
import { createChatConversation } from '../../../src/smarter-eat/chat-nutrition/control/chat-conversation.js';
import { createTestDatabase } from '../../helpers/test-db.js';

const FIXED_NOW = new Date('2026-05-15T10:00:00.000Z');
const TODAY = '2026-05-15';
const PAST = '2026-05-14';

function baseBackup() {
  return {
    format: 'smarter-eat-backup',
    formatVersion: 1,
    schemaVersion: 2,
    exportedAt: '2026-05-15T10:00:00.000Z',
    data: {
      profile: {
        sex: 'female',
        ageYears: 32,
        heightCm: 168,
        weightKg: 62.5,
        goalOffsetKcal: 0,
        updatedAt: '2026-05-14T09:00:00.000Z',
      },
      days: [
        {
          id: 11,
          dayDate: '2026-05-13',
          profileId: 1,
          snapshotSex: 'female',
          snapshotAgeYears: 32,
          snapshotHeightCm: 168,
          snapshotWeightKg: 62.5,
          restingEnergyKcal: 1400,
          goalOffsetKcal: null,
          createdAt: '2026-05-13T08:00:00.000Z',
          updatedAt: '2026-05-13T09:00:00.000Z',
        },
        {
          id: 12,
          dayDate: '2026-05-15',
          profileId: 1,
          snapshotSex: 'female',
          snapshotAgeYears: 32,
          snapshotHeightCm: 168,
          snapshotWeightKg: 62.5,
          restingEnergyKcal: 1400,
          goalOffsetKcal: -200,
          createdAt: '2026-05-15T08:00:00.000Z',
          updatedAt: '2026-05-15T09:00:00.000Z',
        },
      ],
      foodEntries: [
        {
          id: 101,
          dayId: 11,
          description: 'Apfel',
          kcal: 80,
          source: 'manual',
          createdAt: '2026-05-13T09:10:00.000Z',
          updatedAt: '2026-05-13T09:10:00.000Z',
        },
        {
          id: 102,
          dayId: 12,
          description: 'Haferflocken',
          kcal: 350,
          source: 'ai',
          createdAt: '2026-05-15T09:10:00.000Z',
          updatedAt: '2026-05-15T09:10:00.000Z',
        },
      ],
      movementEntries: [
        {
          id: 201,
          dayId: 11,
          description: 'Joggen',
          kcal: 300,
          source: 'ai',
          createdAt: '2026-05-13T09:20:00.000Z',
          updatedAt: '2026-05-13T09:20:00.000Z',
        },
      ],
      chatMessages: [
        {
          id: 301,
          role: 'user',
          content: 'Hallo',
          createdAt: '2026-05-15T09:30:00.000Z',
        },
        {
          id: 302,
          role: 'assistant',
          content: 'Antwort',
          createdAt: '2026-05-15T09:30:01.000Z',
        },
      ],
      chatTurns: [
        {
          id: 401,
          userMessageId: 301,
          assistantMessageId: 302,
          targetDate: '2026-05-15',
          status: 'answered',
          errorKind: null,
          errorStatus: null,
          createdAt: '2026-05-15T09:30:00.100Z',
          updatedAt: '2026-05-15T09:30:01.000Z',
        },
        {
          id: 402,
          userMessageId: null,
          assistantMessageId: null,
          targetDate: '2026-05-13',
          status: 'failed',
          errorKind: 'network',
          errorStatus: null,
          createdAt: '2026-05-13T10:00:00.100Z',
          updatedAt: '2026-05-13T10:00:01.000Z',
        },
      ],
      foodProposals: [
        {
          id: 501,
          turnId: 401,
          status: 'pending',
          createdAt: '2026-05-15T09:30:00.200Z',
          resolvedAt: null,
        },
        {
          id: 502,
          turnId: 402,
          status: 'discarded',
          createdAt: '2026-05-13T10:00:00.200Z',
          resolvedAt: '2026-05-13T10:05:00.000Z',
        },
      ],
      proposalItems: [
        {
          id: 601,
          proposalId: 501,
          kind: 'food',
          description: 'Haferflocken',
          kcal: 350,
          position: 0,
        },
        {
          id: 602,
          proposalId: 501,
          kind: 'movement',
          description: 'Joggen',
          kcal: 300,
          position: 1,
        },
        {
          id: 603,
          proposalId: 502,
          kind: 'food',
          description: 'Apfel',
          kcal: 80,
          position: 0,
        },
      ],
      inferenceConfig: {
        model: 'test-model',
        updatedAt: '2026-05-14T08:30:00.000Z',
      },
    },
  };
}

function customBackup(mutate) {
  const backup = structuredClone(baseBackup());
  mutate(backup);
  return backup;
}

function minimalBackup() {
  return customBackup((backup) => {
    backup.data = {
      profile: null,
      days: [],
      foodEntries: [],
      movementEntries: [],
      chatMessages: [],
      chatTurns: [],
      foodProposals: [],
      proposalItems: [],
      inferenceConfig: {
        model: '',
        updatedAt: '2026-05-14T08:30:00.000Z',
      },
    };
  });
}

function iso(value) {
  return new Date(value).toISOString();
}

function nullableIso(value) {
  return value === null || value === undefined ? null : iso(value);
}

function nullableNumber(value) {
  return value === null || value === undefined ? null : Number(value);
}

async function seedBackup(db, backup) {
  const { data } = backup;
  await db.transaction(async (tx) => {
    if (data.profile) {
      await tx.query(
        'INSERT INTO profile (id, sex, age_years, height_cm, weight_kg, goal_offset_kcal, updated_at) VALUES (1, $1, $2, $3, $4, $5, $6)',
        [
          data.profile.sex,
          data.profile.ageYears,
          data.profile.heightCm,
          data.profile.weightKg,
          data.profile.goalOffsetKcal,
          data.profile.updatedAt,
        ],
      );
    }
    for (const day of data.days) {
      await tx.query(
        'INSERT INTO day (id, day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm, snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
        [
          day.id,
          day.dayDate,
          day.profileId,
          day.snapshotSex,
          day.snapshotAgeYears,
          day.snapshotHeightCm,
          day.snapshotWeightKg,
          day.restingEnergyKcal,
          day.goalOffsetKcal,
          day.createdAt,
          day.updatedAt,
        ],
      );
    }
    for (const entry of data.foodEntries) {
      await tx.query(
        'INSERT INTO food_entry (id, day_id, description, kcal, source, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [
          entry.id,
          entry.dayId,
          entry.description,
          entry.kcal,
          entry.source,
          entry.createdAt,
          entry.updatedAt,
        ],
      );
    }
    for (const entry of data.movementEntries) {
      await tx.query(
        'INSERT INTO movement_entry (id, day_id, description, kcal, source, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [
          entry.id,
          entry.dayId,
          entry.description,
          entry.kcal,
          entry.source,
          entry.createdAt,
          entry.updatedAt,
        ],
      );
    }
    for (const message of data.chatMessages) {
      await tx.query(
        'INSERT INTO chat_message (id, role, content, created_at) VALUES ($1, $2, $3, $4)',
        [message.id, message.role, message.content, message.createdAt],
      );
    }
    for (const turn of data.chatTurns) {
      await tx.query(
        'INSERT INTO chat_turn (id, user_message_id, assistant_message_id, target_date, status, error_kind, error_status, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [
          turn.id,
          turn.userMessageId,
          turn.assistantMessageId,
          turn.targetDate,
          turn.status,
          turn.errorKind,
          turn.errorStatus,
          turn.createdAt,
          turn.updatedAt,
        ],
      );
    }
    for (const proposal of data.foodProposals) {
      await tx.query(
        'INSERT INTO food_proposal (id, turn_id, status, created_at, resolved_at) VALUES ($1, $2, $3, $4, $5)',
        [
          proposal.id,
          proposal.turnId,
          proposal.status,
          proposal.createdAt,
          proposal.resolvedAt,
        ],
      );
    }
    for (const item of data.proposalItems) {
      await tx.query(
        'INSERT INTO proposal_item (id, proposal_id, kind, description, kcal, position) VALUES ($1, $2, $3, $4, $5, $6)',
        [item.id, item.proposalId, item.kind, item.description, item.kcal, item.position],
      );
    }
    await tx.query(
      'UPDATE inference_config SET model = $1, updated_at = $2 WHERE id = 1',
      [data.inferenceConfig.model, data.inferenceConfig.updatedAt],
    );
  });
}

async function readSnapshot(db) {
  const profileRow = await db.one(
    'SELECT sex, age_years, height_cm, weight_kg, goal_offset_kcal, updated_at FROM profile WHERE id = 1',
  );
  const dayRows = await db.many(
    'SELECT id, day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm, snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal, created_at, updated_at FROM day ORDER BY id ASC',
  );
  const foodRows = await db.many(
    'SELECT id, day_id, description, kcal, source, created_at, updated_at FROM food_entry ORDER BY id ASC',
  );
  const movementRows = await db.many(
    'SELECT id, day_id, description, kcal, source, created_at, updated_at FROM movement_entry ORDER BY id ASC',
  );
  const messageRows = await db.many(
    'SELECT id, role, content, created_at FROM chat_message ORDER BY id ASC',
  );
  const turnRows = await db.many(
    'SELECT id, user_message_id, assistant_message_id, target_date, status, error_kind, error_status, created_at, updated_at FROM chat_turn ORDER BY id ASC',
  );
  const proposalRows = await db.many(
    'SELECT id, turn_id, status, created_at, resolved_at FROM food_proposal ORDER BY id ASC',
  );
  const itemRows = await db.many(
    'SELECT id, proposal_id, kind, description, kcal, position FROM proposal_item ORDER BY proposal_id ASC, position ASC',
  );
  const configRow = await db.one(
    'SELECT model, updated_at FROM inference_config WHERE id = 1',
  );
  const migrationRows = await db.many(
    'SELECT version FROM schema_migration ORDER BY version ASC',
  );

  return {
    profile: profileRow
      ? {
          sex: profileRow.sex,
          ageYears: Number(profileRow.age_years),
          heightCm: Number(profileRow.height_cm),
          weightKg: Number(profileRow.weight_kg),
          goalOffsetKcal: nullableNumber(profileRow.goal_offset_kcal),
          updatedAt: iso(profileRow.updated_at),
        }
      : null,
    days: dayRows.map((row) => ({
      id: Number(row.id),
      dayDate: row.day_date,
      profileId: Number(row.profile_id),
      snapshotSex: row.snapshot_sex,
      snapshotAgeYears: Number(row.snapshot_age_years),
      snapshotHeightCm: Number(row.snapshot_height_cm),
      snapshotWeightKg: Number(row.snapshot_weight_kg),
      restingEnergyKcal: Number(row.resting_energy_kcal),
      goalOffsetKcal: nullableNumber(row.goal_offset_kcal),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    })),
    foodEntries: foodRows.map((row) => ({
      id: Number(row.id),
      dayId: Number(row.day_id),
      description: row.description,
      kcal: Number(row.kcal),
      source: row.source,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    })),
    movementEntries: movementRows.map((row) => ({
      id: Number(row.id),
      dayId: Number(row.day_id),
      description: row.description,
      kcal: Number(row.kcal),
      source: row.source,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    })),
    chatMessages: messageRows.map((row) => ({
      id: Number(row.id),
      role: row.role,
      content: row.content,
      createdAt: iso(row.created_at),
    })),
    chatTurns: turnRows.map((row) => ({
      id: Number(row.id),
      userMessageId: nullableNumber(row.user_message_id),
      assistantMessageId: nullableNumber(row.assistant_message_id),
      targetDate: row.target_date,
      status: row.status,
      errorKind: row.error_kind,
      errorStatus: nullableNumber(row.error_status),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    })),
    foodProposals: proposalRows.map((row) => ({
      id: Number(row.id),
      turnId: Number(row.turn_id),
      status: row.status,
      createdAt: iso(row.created_at),
      resolvedAt: nullableIso(row.resolved_at),
    })),
    proposalItems: itemRows.map((row) => ({
      id: Number(row.id),
      proposalId: Number(row.proposal_id),
      kind: row.kind,
      description: row.description,
      kcal: Number(row.kcal),
      position: Number(row.position),
    })),
    inferenceConfig: {
      model: configRow.model,
      updatedAt: iso(configRow.updated_at),
    },
    schemaMigrations: migrationRows.map((row) => Number(row.version)),
  };
}

function expectedSnapshot(backup, { schemaMigrations = [1, 2] } = {}) {
  const { data } = backup;
  return {
    profile: data.profile ? { ...data.profile } : null,
    days: [...data.days].sort((a, b) => a.id - b.id).map((row) => ({ ...row })),
    foodEntries: [...data.foodEntries].sort((a, b) => a.id - b.id).map((row) => ({ ...row })),
    movementEntries: [...data.movementEntries]
      .sort((a, b) => a.id - b.id)
      .map((row) => ({ ...row })),
    chatMessages: [...data.chatMessages].sort((a, b) => a.id - b.id).map((row) => ({ ...row })),
    chatTurns: [...data.chatTurns].sort((a, b) => a.id - b.id).map((row) => ({ ...row })),
    foodProposals: [...data.foodProposals].sort((a, b) => a.id - b.id).map((row) => ({ ...row })),
    proposalItems: [...data.proposalItems]
      .sort((a, b) => a.proposalId - b.proposalId || a.position - b.position)
      .map((row) => ({ ...row })),
    inferenceConfig: { ...data.inferenceConfig },
    schemaMigrations,
  };
}

function spyExecutor(executor, captured) {
  return {
    query(sql, params) {
      captured.push(sql);
      return executor.query(sql, params);
    },
    one(sql, params) {
      captured.push(sql);
      return executor.one(sql, params);
    },
    many(sql, params) {
      captured.push(sql);
      return executor.many(sql, params);
    },
  };
}

function spyDb(db, captured) {
  const base = spyExecutor(db, captured);
  return {
    query: (sql, params) => base.query(sql, params),
    one: (sql, params) => base.one(sql, params),
    many: (sql, params) => base.many(sql, params),
    transaction(callback) {
      captured.push('BEGIN TRANSACTION');
      return db.transaction((tx) => callback(spyExecutor(tx, captured)));
    },
    close: () => db.close(),
  };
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

function dbWithFlush(db, flushImpl) {
  return {
    query: (sql, params) => db.query(sql, params),
    one: (sql, params) => db.one(sql, params),
    many: (sql, params) => db.many(sql, params),
    transaction: (callback) => db.transaction(callback),
    flush: flushImpl,
  };
}

function failingDb(db, shouldFail) {
  return {
    query: (sql, params) => db.query(sql, params),
    one: (sql, params) => db.one(sql, params),
    many: (sql, params) => db.many(sql, params),
    transaction(callback) {
      return db.transaction(async (tx) => {
        const wrapped = {
          query(sql, params) {
            if (shouldFail(sql)) {
              throw new Error('forced SQL failure: DROP TABLE profile');
            }
            return tx.query(sql, params);
          },
          one(sql, params) {
            if (shouldFail(sql)) {
              throw new Error('forced SQL failure: DROP TABLE profile');
            }
            return tx.one(sql, params);
          },
          many(sql, params) {
            if (shouldFail(sql)) {
              throw new Error('forced SQL failure: DROP TABLE profile');
            }
            return tx.many(sql, params);
          },
        };
        return callback(wrapped);
      });
    },
  };
}

async function captureErrorCode(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Erwarteter Fehler wurde nicht geworfen.');
}

let db;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.close();
});

describe('backup-management control (FR-1, FR-2, FR-3, FR-4, NFR-1, NFR-2)', () => {
  it('requires a db dependency', () => {
    expect(() => createBackupManagement()).toThrow(TypeError);
    expect(() => createBackupManagement({})).toThrow(TypeError);
  });

  it('exports the complete dataset in one read transaction, ordered, without legacy config or schema_migration', async () => {
    const backup = baseBackup();
    await seedBackup(db, backup);

    const captured = [];
    const management = createBackupManagement({
      db: spyDb(db, captured),
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const envelope = await management.exportData();

    expect(envelope).toEqual(backup);
    expect(envelope.exportedAt).toBe('2026-05-15T10:00:00.000Z');
    expect(envelope.format).toBe('smarter-eat-backup');
    expect(envelope.formatVersion).toBe(1);
    expect(envelope.schemaVersion).toBe(2);
    expect(Object.isFrozen(envelope)).toBe(true);
    expect(Object.isFrozen(envelope.data)).toBe(true);
    expect(envelope.data.profile.goalOffsetKcal).toBe(0);
    expect(envelope.data.days[0].goalOffsetKcal).toBeNull();
    expect(envelope.data.days[1].goalOffsetKcal).toBe(-200);
    expect(envelope.data.chatTurns[1].userMessageId).toBeNull();
    expect(envelope.data.chatTurns[1].assistantMessageId).toBeNull();
    expect(envelope.data.foodProposals[0].resolvedAt).toBeNull();
    expect(envelope.data.proposalItems.map((item) => item.id)).toEqual([601, 602, 603]);

    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('api_token');
    expect(serialized).not.toContain('apiToken');
    expect(serialized).not.toContain('baseUrl');
    expect(serialized).not.toContain('base_url');
    expect(serialized).not.toContain('schema_migration');

    expect(captured[0]).toBe('BEGIN TRANSACTION');
    const selects = captured.slice(1);
    expect(selects.length).toBeGreaterThanOrEqual(9);
    for (const sql of selects) {
      expect(sql.toUpperCase()).toContain('SELECT');
      expect(sql).not.toMatch(/api_token/i);
      expect(sql).not.toMatch(/base_url/i);
      expect(sql).not.toMatch(/schema_migration/i);
    }
    expect(selects.join('\n')).toMatch(/ORDER BY id ASC/);
    expect(selects.join('\n')).toMatch(/ORDER BY proposal_id ASC, position ASC/);
  });

  it('exports an empty database with default inference config and no profile', async () => {
    const management = createBackupManagement({
      db,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const envelope = await management.exportData();
    expect(envelope.format).toBe('smarter-eat-backup');
    expect(envelope.formatVersion).toBe(1);
    expect(envelope.schemaVersion).toBe(2);
    expect(envelope.exportedAt).toBe('2026-05-15T10:00:00.000Z');
    expect(envelope.data.profile).toBeNull();
    expect(envelope.data.days).toEqual([]);
    expect(envelope.data.foodEntries).toEqual([]);
    expect(envelope.data.movementEntries).toEqual([]);
    expect(envelope.data.chatMessages).toEqual([]);
    expect(envelope.data.chatTurns).toEqual([]);
    expect(envelope.data.foodProposals).toEqual([]);
    expect(envelope.data.proposalItems).toEqual([]);
    expect(envelope.data.inferenceConfig.model).toBe('');
    expect(() => iso(envelope.data.inferenceConfig.updatedAt)).not.toThrow();
    expect(Object.keys(envelope.data.inferenceConfig).sort()).toEqual(['model', 'updatedAt']);
    expect(envelope.data.inferenceConfig).not.toHaveProperty('apiToken');
    expect(envelope.data.inferenceConfig).not.toHaveProperty('baseUrl');
    expect(() => validateBackupDocument(envelope, { schemaVersion: 2 })).not.toThrow();
  });

  it('wraps export read/mapping failures as BACKUP_EXPORT_FAILED without leaking raw details', async () => {
    const failing = {
      transaction: async () => {
        throw new Error('raw failure SELECT api_token FROM inference_config');
      },
    };
    const management = createBackupManagement({ db: failing });
    const error = await captureErrorCode(management.exportData());
    expect(error.code).toBe('BACKUP_EXPORT_FAILED');
    expect(error.message).not.toContain('api_token');
    expect(error.message).not.toContain('raw failure');

    // Missing inference_config row is also wrapped.
    await db.query('DELETE FROM inference_config WHERE id = 1');
    const error2 = await captureErrorCode(
      createBackupManagement({ db }).exportData(),
    );
    expect(error2.code).toBe('BACKUP_EXPORT_FAILED');
  });

  it('prepareImport roundtrips exported JSON and rejects invalid JSON/version/data without DB access', async () => {
    await seedBackup(db, baseBackup());
    const management = createBackupManagement({
      db,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const exported = await management.exportData();
    const prepared = management.prepareImport(JSON.stringify(exported));
    expect(prepared).toEqual(exported);
    expect(Object.isFrozen(prepared)).toBe(true);

    const readOnlySpy = createBackupManagement({
      db: {
        transaction() {
          throw new Error('Datenbank darf beim Validieren nicht berührt werden.');
        },
        query() {
          throw new Error('Datenbank darf beim Validieren nicht berührt werden.');
        },
        one() {
          throw new Error('Datenbank darf beim Validieren nicht berührt werden.');
        },
        many() {
          throw new Error('Datenbank darf beim Validieren nicht berührt werden.');
        },
      },
    });
    expect(readOnlySpy.prepareImport(JSON.stringify(exported))).toEqual(exported);

    for (const text of ['{', 'not json', '', undefined, null, 42, {}]) {
      const error = captureErrorSync(readOnlySpy, text);
      expect(error.code).toBe('INVALID_BACKUP_JSON');
    }

    const unsupported = customBackup((backup) => {
      backup.formatVersion = 2;
    });
    expect(captureErrorSync(readOnlySpy, JSON.stringify(unsupported)).code).toBe(
      'UNSUPPORTED_BACKUP_VERSION',
    );
    const unsupportedSchema = customBackup((backup) => {
      backup.schemaVersion = 3;
    });
    expect(captureErrorSync(readOnlySpy, JSON.stringify(unsupportedSchema)).code).toBe(
      'UNSUPPORTED_BACKUP_VERSION',
    );
    const invalid = customBackup((backup) => {
      backup.data.foodEntries[0].dayId = 999;
    });
    expect(captureErrorSync(readOnlySpy, JSON.stringify(invalid)).code).toBe('INVALID_BACKUP');

    const before = await readSnapshot(db);
    for (const bad of [unsupported, unsupportedSchema, invalid]) {
      try {
        management.prepareImport(JSON.stringify(bad));
      } catch {
        // Validation errors must not touch the database.
      }
    }
    expect(await readSnapshot(db)).toEqual(before);
    expect(before.inferenceConfig).toEqual({
      model: 'test-model',
      updatedAt: '2026-05-14T08:30:00.000Z',
    });
  });

  it('replaces all existing user data atomically, restores relations/ids/timestamps and keeps schema_migration', async () => {
    const backupA = customBackup((backup) => {
      backup.data.profile = {
        ...backup.data.profile,
        sex: 'male',
        ageYears: 25,
        heightCm: 175,
        weightKg: 70,
        goalOffsetKcal: -300,
      };
      backup.data.days = [
        {
          ...backup.data.days[1],
          id: 1,
          dayDate: '2026-05-15',
          snapshotSex: 'male',
          snapshotAgeYears: 25,
          snapshotHeightCm: 175,
          snapshotWeightKg: 70,
          restingEnergyKcal: 1600,
          goalOffsetKcal: -300,
        },
      ];
      backup.data.foodEntries = [
        {
          id: 1,
          dayId: 1,
          description: 'Alter Eintrag A',
          kcal: 111,
          source: 'manual',
          createdAt: '2026-05-15T09:00:00.000Z',
          updatedAt: '2026-05-15T09:00:00.000Z',
        },
      ];
      backup.data.movementEntries = [];
      backup.data.chatMessages = [];
      backup.data.chatTurns = [];
      backup.data.foodProposals = [];
      backup.data.proposalItems = [];
      backup.data.inferenceConfig = {
        model: 'old-model',
        updatedAt: '2026-05-15T08:00:00.000Z',
      };
    });
    await seedBackup(db, backupA);
    const migrationsBefore = (await readSnapshot(db)).schemaMigrations;
    expect(migrationsBefore).toEqual([1, 2]);

    const backupB = customBackup((backup) => {
      backup.data.profile.sex = 'female';
      backup.data.profile.ageYears = 40;
      backup.data.inferenceConfig = {
        model: 'restored-model',
        updatedAt: '2026-05-15T09:45:00.000Z',
      };
    });
    const management = createBackupManagement({
      db,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const prepared = management.prepareImport(JSON.stringify(backupB));
    await expect(management.importData(prepared)).resolves.toBeUndefined();

    const after = await readSnapshot(db);
    expect(after).toEqual(expectedSnapshot(backupB));
    expect(after.schemaMigrations).toEqual([1, 2]);
    expect(after.inferenceConfig).toEqual({
      model: 'restored-model',
      updatedAt: '2026-05-15T09:45:00.000Z',
    });
    expect(JSON.stringify(after)).not.toContain('Alter Eintrag A');
    expect(JSON.stringify(after)).not.toContain('old-model');
    expect(after.profile.goalOffsetKcal).toBe(0);
    expect(after.days[0].goalOffsetKcal).toBeNull();
    expect(after.chatTurns[1].userMessageId).toBeNull();

    // Re-importing the same backup is deterministic/idempotent in content.
    await management.importData(prepared);
    expect(await readSnapshot(db)).toEqual(after);
  });

  it('imports into a fresh install restoring the model', async () => {
    const backup = customBackup((document) => {
      document.data.inferenceConfig = {
        model: 'fresh-model',
        updatedAt: '2026-05-15T09:50:00.000Z',
      };
    });
    const providerConfiguration = createProviderConfiguration({ db });
    expect((await providerConfiguration.getConfiguration()).isConfigured()).toBe(false);

    const management = createBackupManagement({ db });
    const prepared = management.prepareImport(JSON.stringify(backup));
    await management.importData(prepared);

    expect(await readSnapshot(db)).toEqual(expectedSnapshot(backup));
    const display = await providerConfiguration.getForDisplay();
    expect(display).toEqual({ model: 'fresh-model' });
    expect((await providerConfiguration.getConfiguration()).isConfigured()).toBe(true);
  });

  it('imports a profile-less empty backup, clearing all user tables while restoring imported config', async () => {
    await seedBackup(db, baseBackup());
    const emptyBackup = minimalBackup();
    emptyBackup.data.inferenceConfig = {
      model: 'empty-model',
      updatedAt: '2026-05-15T09:55:00.000Z',
    };

    const management = createBackupManagement({
      db,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const prepared = management.prepareImport(JSON.stringify(emptyBackup));
    await management.importData(prepared);

    expect(await readSnapshot(db)).toEqual(expectedSnapshot(emptyBackup));

    const exported = await management.exportData();
    expect(exported.data.profile).toBeNull();
    expect(exported.data.days).toEqual([]);
    expect(exported.data.foodEntries).toEqual([]);
    expect(exported.data.movementEntries).toEqual([]);
    expect(exported.data.chatMessages).toEqual([]);
    expect(exported.data.chatTurns).toEqual([]);
    expect(exported.data.foodProposals).toEqual([]);
    expect(exported.data.proposalItems).toEqual([]);
    expect(exported.data.inferenceConfig).toEqual(emptyBackup.data.inferenceConfig);
    expect(JSON.stringify(exported)).not.toContain('apiToken');
    expect(JSON.stringify(exported)).not.toContain('baseUrl');
    expect(JSON.stringify(exported)).not.toContain('schema_migration');
  });

  it('replaces the stored model and ignores legacy apiToken/baseUrl fields in backups', async () => {
    const scenarios = [
      { seed: true },
      { seed: false },
    ];
    for (const scenario of scenarios) {
      const localDb = scenario.seed ? db : await createTestDatabase();
      try {
        if (scenario.seed) {
          await seedBackup(localDb, baseBackup());
        }
        const crafted = customBackup((backup) => {
          backup.apiToken = 'evil-root-token';
          backup.data.apiToken = 'evil-data-token';
          backup.data.inferenceConfig.apiToken = 'evil-config-token';
          backup.data.inferenceConfig.baseUrl = 'https://new-endpoint.example.test/v1';
          backup.data.inferenceConfig.model = 'new-model';
        });
        const management = createBackupManagement({ db: localDb });
        const prepared = management.prepareImport(JSON.stringify(crafted));
        expect(JSON.stringify(prepared)).not.toContain('evil-');
        expect(JSON.stringify(prepared)).not.toContain('new-endpoint.example.test');
        expect(prepared.data.inferenceConfig).not.toHaveProperty('apiToken');
        expect(prepared.data.inferenceConfig).not.toHaveProperty('baseUrl');
        await management.importData(prepared);

        const snapshot = await readSnapshot(localDb);
        expect(snapshot.inferenceConfig).toEqual({
          model: 'new-model',
          updatedAt: '2026-05-14T08:30:00.000Z',
        });
        expect(snapshot.inferenceConfig).not.toHaveProperty('apiToken');
        expect(snapshot.inferenceConfig).not.toHaveProperty('baseUrl');
        expect(JSON.stringify(snapshot)).not.toContain('evil-');
        expect(JSON.stringify(snapshot)).not.toContain('new-endpoint.example.test');
        expect(snapshot.profile.sex).toBe('female');
      } finally {
        if (!scenario.seed) {
          await localDb.close();
        }
      }
    }
  });

  it('roundtrips boundary/null/SQL/HTML/unicode payloads literally', async () => {
    const htmlPayload = '<img src=x onerror="window.__xss=1">';
    const sqlPayload = "'); DROP TABLE day; --";
    const unicodePayload = '🍎 Ünïcode "Zitat" 中文';
    const backup = customBackup((document) => {
      document.data.profile.goalOffsetKcal = 0;
      document.data.days[0].goalOffsetKcal = null;
      document.data.foodEntries[0].description = htmlPayload;
      document.data.foodEntries[0].kcal = 0;
      document.data.foodEntries[1].description = sqlPayload;
      document.data.movementEntries[0].description = unicodePayload;
      document.data.chatMessages[0].content = htmlPayload;
      document.data.chatMessages[1].content = sqlPayload;
      document.data.chatTurns[1].status = 'dismissed';
      document.data.foodProposals[0].resolvedAt = null;
      document.data.proposalItems[0].position = 0;
      document.data.proposalItems[1].position = 2;
      document.data.proposalItems[2].description = unicodePayload;
      document.data.inferenceConfig.model = '';
    });

    const management = createBackupManagement({
      db,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const prepared = management.prepareImport(JSON.stringify(backup));
    await management.importData(prepared);
    const exported = await management.exportData();

    expect(exported.data).toEqual(prepared.data);
    expect(exported.data.foodEntries[0].description).toBe(htmlPayload);
    expect(exported.data.foodEntries[1].description).toBe(sqlPayload);
    expect(exported.data.movementEntries[0].description).toBe(unicodePayload);
    expect(exported.data.chatMessages[0].content).toBe(htmlPayload);
    expect(exported.data.chatMessages[1].content).toBe(sqlPayload);
    expect(exported.data.proposalItems.map((item) => item.position)).toEqual([0, 2, 0]);
    const storedDescriptions = await db.many(
      'SELECT description FROM food_entry ORDER BY id ASC',
    );
    expect(storedDescriptions.map((row) => row.description)).toEqual([
      htmlPayload,
      sqlPayload,
    ]);
  });

  it('resets all BIGSERIAL sequences after importing high explicit IDs', async () => {
    const backup = customBackup((document) => {
      document.data.days = [
        {
          ...document.data.days[1],
          id: 50,
          dayDate: TODAY,
        },
        {
          ...document.data.days[0],
          id: 51,
          dayDate: PAST,
        },
      ];
      document.data.foodEntries = [
        {
          ...document.data.foodEntries[1],
          id: 500,
          dayId: 50,
        },
      ];
      document.data.movementEntries = [
        {
          ...document.data.movementEntries[0],
          id: 600,
          dayId: 50,
        },
      ];
      document.data.chatMessages = [
        {
          ...document.data.chatMessages[0],
          id: 900,
        },
        {
          ...document.data.chatMessages[1],
          id: 901,
        },
      ];
      document.data.chatTurns = [
        {
          ...document.data.chatTurns[0],
          id: 800,
          userMessageId: 900,
          assistantMessageId: 901,
        },
      ];
      document.data.foodProposals = [
        {
          ...document.data.foodProposals[0],
          id: 70,
          turnId: 800,
        },
      ];
      document.data.proposalItems = [
        {
          ...document.data.proposalItems[0],
          id: 120,
          proposalId: 70,
          position: 0,
        },
      ];
      document.data.inferenceConfig = {
        model: 'seq-model',
        updatedAt: '2026-05-15T09:00:00.000Z',
      };
    });

    const providerConfiguration = createProviderConfiguration({ db });
    await providerConfiguration.saveConfiguration({ model: 'seq-model' });
    const management = createBackupManagement({ db });
    await management.importData(management.prepareImport(JSON.stringify(backup)));

    const profileManagement = createProfileManagement({ db });
    const dayLog = createDayLog({
      db,
      profileManagement,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const pastEntry = await dayLog.addFoodEntry(PAST, {
      description: 'Nach Import',
      kcal: 111,
      source: 'manual',
    });
    expect(pastEntry.id).toBe(501);
    const newDayEntry = await dayLog.addFoodEntry('2026-05-13', {
      description: 'Neuer Tag',
      kcal: 120,
      source: 'manual',
    });
    expect(newDayEntry.id).toBe(502);
    const newDayRow = await db.one(
      'SELECT id, day_date FROM day WHERE day_date = $1',
      ['2026-05-13'],
    );
    expect(Number(newDayRow.id)).toBe(52);

    const chat = createChatConversation({
      db,
      dailyLog: dayLog,
      providerConfiguration,
      inferenceClient: {
        async sendChatCompletion() {
          return JSON.stringify({
            kind: 'proposal',
            message: 'Sequenzantwort',
            items: [
              { kind: 'food', description: 'Sequenzessen', kcal: 200 },
              { kind: 'movement', description: 'Sequenzbewegung', kcal: 100 },
            ],
          });
        },
      },
      accessTokenProvider: async () => 'test-session-token',
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const state = await chat.sendMessage('Sequenzfrage');
    expect(state.latestTurn.id).toBe(801);
    expect(state.messages.slice(-2).map((message) => message.id)).toEqual([902, 903]);
    const newProposal = state.proposals.find(
      (proposal) => proposal.turnId === state.latestTurn.id,
    );
    expect(newProposal.id).toBe(71);
    expect(newProposal.items.map((item) => item.id)).toEqual([121, 122]);
  });

  it('starts generated IDs at 1 after importing an empty backup', async () => {
    const backup = customBackup((document) => {
      document.data.days = [];
      document.data.foodEntries = [];
      document.data.movementEntries = [];
      document.data.chatMessages = [];
      document.data.chatTurns = [];
      document.data.foodProposals = [];
      document.data.proposalItems = [];
      document.data.inferenceConfig = {
        model: 'empty-seq-model',
        updatedAt: '2026-05-15T09:00:00.000Z',
      };
    });
    const providerConfiguration = createProviderConfiguration({ db });
    const management = createBackupManagement({ db });
    await management.importData(management.prepareImport(JSON.stringify(backup)));
    await providerConfiguration.saveConfiguration({ model: 'empty-seq-model' });

    const profileManagement = createProfileManagement({ db });
    const dayLog = createDayLog({
      db,
      profileManagement,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const entry = await dayLog.addFoodEntry(TODAY, {
      description: 'Erster Eintrag',
      kcal: 100,
      source: 'manual',
    });
    expect(entry.id).toBe(1);
    const dayRow = await db.one('SELECT id FROM day WHERE day_date = $1', [TODAY]);
    expect(Number(dayRow.id)).toBe(1);

    const chat = createChatConversation({
      db,
      dailyLog: dayLog,
      providerConfiguration,
      inferenceClient: {
        async sendChatCompletion() {
          return JSON.stringify({
            kind: 'proposal',
            message: 'Antwort',
            items: [{ kind: 'food', description: 'Essen', kcal: 50 }],
          });
        },
      },
      accessTokenProvider: async () => 'test-session-token',
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const state = await chat.sendMessage('Erste Frage');
    expect(state.latestTurn.id).toBe(1);
    expect(state.messages.map((message) => message.id)).toEqual([1, 2]);
    expect(state.proposals[0].id).toBe(1);
    expect(state.proposals[0].items[0].id).toBe(1);
  });

  it('rolls back completely on forced transaction failures and wraps errors as BACKUP_IMPORT_FAILED', async () => {
    const token = 'token-rollback';
    const backupA = customBackup((backup) => {
      backup.data.profile.sex = 'male';
      backup.data.inferenceConfig.model = 'model-A';
    });
    await seedBackup(db, backupA);
    const before = await readSnapshot(db);
    const backupB = customBackup((backup) => {
      backup.data.profile.sex = 'female';
      backup.data.foodEntries[0].description = 'Backup B Eintrag';
      backup.data.inferenceConfig.model = 'model-B';
    });
    const management = createBackupManagement({ db });
    const prepared = management.prepareImport(JSON.stringify(backupB));

    const failures = [
      (sql) => sql.includes('INSERT INTO food_entry'),
      (sql) => sql.includes('UPDATE inference_config'),
      (sql) => sql.includes('setval'),
    ];
    for (const shouldFail of failures) {
      const failingManagement = createBackupManagement({
        db: failingDb(db, shouldFail),
      });
      const error = await captureErrorCode(failingManagement.importData(prepared));
      expect(error.code).toBe('BACKUP_IMPORT_FAILED');
      expect(error.message).not.toContain('forced SQL failure');
      expect(error.message).not.toContain('DROP TABLE');
      expect(error.message).not.toContain(token);
      expect(await readSnapshot(db)).toEqual(before);
      expect(before.inferenceConfig.model).toBe('model-A');
      expect(before.schemaMigrations).toEqual([1, 2]);
    }
  });

  it('FR-3/NFR-2: awaits post-commit db.flush() once and resolves only after flush completes', async () => {
    await seedBackup(db, baseBackup());
    const backupB = customBackup((backup) => {
      backup.data.profile.sex = 'male';
      backup.data.profile.ageYears = 45;
      backup.data.inferenceConfig = {
        model: 'flush-order-model',
        updatedAt: '2026-05-15T09:35:00.000Z',
      };
    });
    const gate = deferred();
    let transactionCommitted = false;
    let flushCalls = 0;
    let flushSawCommit = false;
    const wrapped = {
      query: (sql, params) => db.query(sql, params),
      one: (sql, params) => db.one(sql, params),
      many: (sql, params) => db.many(sql, params),
      async transaction(callback) {
        const result = await db.transaction(callback);
        transactionCommitted = true;
        return result;
      },
      flush() {
        flushCalls += 1;
        flushSawCommit = transactionCommitted;
        return gate.promise;
      },
    };
    const management = createBackupManagement({ db: wrapped });
    const prepared = management.prepareImport(JSON.stringify(backupB));

    let resolved = false;
    let failure = null;
    const importPromise = management.importData(prepared).then(
      () => {
        resolved = true;
      },
      (error) => {
        failure = error;
      },
    );

    await vi.waitFor(
      () => {
        expect(flushCalls).toBe(1);
      },
      { timeout: 5000 },
    );
    expect(flushSawCommit).toBe(true);
    expect(transactionCommitted).toBe(true);
    expect(resolved).toBe(false);
    expect(failure).toBeNull();

    // The replace transaction is already committed in PGlite memory while flush is pending.
    expect(await readSnapshot(db)).toEqual(expectedSnapshot(backupB));

    gate.resolve();
    await importPromise;
    expect(resolved).toBe(true);
    expect(failure).toBeNull();
    expect(flushCalls).toBe(1);
    expect(await readSnapshot(db)).toEqual(expectedSnapshot(backupB));
  });

  it('FR-3/NFR-2: does not call flush when the replace transaction fails before commit', async () => {
    await seedBackup(db, baseBackup());
    const before = await readSnapshot(db);
    const backupB = customBackup((backup) => {
      backup.data.profile.sex = 'male';
      backup.data.inferenceConfig.model = 'model-B';
    });
    const base = failingDb(db, (sql) => sql.includes('INSERT INTO food_entry'));
    const flushCalls = [];
    const wrapped = {
      query: (sql, params) => base.query(sql, params),
      one: (sql, params) => base.one(sql, params),
      many: (sql, params) => base.many(sql, params),
      transaction: (callback) => base.transaction(callback),
      flush: (...args) => {
        flushCalls.push(args);
        return Promise.resolve();
      },
    };
    const management = createBackupManagement({ db: wrapped });
    const prepared = management.prepareImport(JSON.stringify(backupB));

    const error = await captureErrorCode(management.importData(prepared));
    expect(error.code).toBe('BACKUP_IMPORT_FAILED');
    expect(flushCalls).toHaveLength(0);
    expect(await readSnapshot(db)).toEqual(before);
  });

  it('FR-3/NFR-2: rejects BACKUP_FLUSH_FAILED on post-commit flush failure, keeps committed rows, leaks nothing and allows retry', async () => {
    const token = 'token-flush-failure-secret';
    await seedBackup(db, baseBackup());
    const before = await readSnapshot(db);
    const backupB = customBackup((backup) => {
      backup.data.profile.sex = 'male';
      backup.data.profile.ageYears = 45;
      backup.data.foodEntries[0].description = 'Backup B nach Flush-Fehler';
      backup.data.inferenceConfig = {
        model: 'flush-failure-model',
        updatedAt: '2026-05-15T09:30:00.000Z',
      };
    });
    const rawFlushError = new Error(
      'raw syncToFs failed: DROP TABLE profile token-flush-failure-secret',
    );
    let failFlush = true;
    let flushCalls = 0;
    const wrapped = dbWithFlush(db, async () => {
      flushCalls += 1;
      if (failFlush) {
        throw rawFlushError;
      }
    });
    const management = createBackupManagement({ db: wrapped });
    const prepared = management.prepareImport(JSON.stringify(backupB));

    const error = await captureErrorCode(management.importData(prepared));
    expect(error).not.toBe(rawFlushError);
    expect(error.code).toBe('BACKUP_FLUSH_FAILED');
    expect(error.code).not.toBe('BACKUP_IMPORT_FAILED');
    expect(error.message).not.toContain('raw syncToFs');
    expect(error.message).not.toContain('DROP TABLE');
    expect(error.message).not.toContain(token);
    expect(error.message).not.toContain('nicht verändert');
    expect(flushCalls).toBe(1);

    // No rollback: the committed transaction rows remain in PGlite memory.
    const afterFailure = await readSnapshot(db);
    expect(afterFailure).toEqual(expectedSnapshot(backupB));
    expect(afterFailure).not.toEqual(before);
    expect(afterFailure.schemaMigrations).toEqual([1, 2]);

    // Retrying after the flush recovers re-runs the idempotent replace and succeeds.
    failFlush = false;
    await expect(management.importData(prepared)).resolves.toBeUndefined();
    expect(flushCalls).toBe(2);
    const afterRetry = await readSnapshot(db);
    expect(afterRetry).toEqual(afterFailure);
    expect(afterRetry.inferenceConfig.model).toBe('flush-failure-model');
  });

  it('revalidates direct importData input, normalizes it and propagates validation errors without deleting data', async () => {
    await seedBackup(db, baseBackup());
    const before = await readSnapshot(db);
    const management = createBackupManagement({ db });

    for (const invalid of [null, undefined, {}, { format: 'wrong' }, customBackup((b) => {
      b.schemaVersion = 1;
    })]) {
      const error = await captureErrorCode(management.importData(invalid));
      expect(['INVALID_BACKUP', 'UNSUPPORTED_BACKUP_VERSION']).toContain(error.code);
      expect(await readSnapshot(db)).toEqual(before);
    }

    const nonNormalized = customBackup((document) => {
      document.exportedAt = '2026-05-15T12:00:00+02:00';
      document.data.profile.updatedAt = '2026-05-14T11:00:00+02:00';
      document.data.inferenceConfig.model = '  normalized-model  ';
      document.data.inferenceConfig.updatedAt = '2026-05-14T10:30:00+02:00';
      document.data.inferenceConfig.baseUrl = 'https://legacy.example.test/v1';
    });
    // Pass the raw non-frozen object (bypassing prepareImport).
    await management.importData(structuredClone(nonNormalized));
    const after = await readSnapshot(db);
    expect(after.inferenceConfig).not.toHaveProperty('baseUrl');
    expect(after.inferenceConfig).not.toHaveProperty('apiToken');
    expect(after.inferenceConfig.model).toBe('normalized-model');
    expect(after.profile.updatedAt).toBe('2026-05-14T09:00:00.000Z');
    expect(after.inferenceConfig.updatedAt).toBe('2026-05-14T08:30:00.000Z');
  });

  it('roundtrips an unauthorized failed turn with a model-only inference config (FR-4/FR-14/NFR-1)', async () => {
    const backup = customBackup((document) => {
      document.data.chatTurns[1].status = 'failed';
      document.data.chatTurns[1].errorKind = 'unauthorized';
      document.data.chatTurns[1].errorStatus = 401;
      document.data.inferenceConfig = {
        model: 'model-unauth',
        updatedAt: '2026-05-15T09:00:00.000Z',
      };
    });
    const management = createBackupManagement({ db });
    const prepared = management.prepareImport(JSON.stringify(backup));
    expect(prepared.data.chatTurns[1]).toMatchObject({
      id: 402,
      status: 'failed',
      errorKind: 'unauthorized',
      errorStatus: 401,
    });
    await management.importData(prepared);
    const exported = await management.exportData();
    expect(exported.data.chatTurns[1]).toMatchObject({
      id: 402,
      status: 'failed',
      errorKind: 'unauthorized',
      errorStatus: 401,
    });
    expect(exported.data.inferenceConfig).toEqual({
      model: 'model-unauth',
      updatedAt: '2026-05-15T09:00:00.000Z',
    });
    expect(Object.keys(exported.data.inferenceConfig).sort()).toEqual([
      'model',
      'updatedAt',
    ]);
    expect(JSON.stringify(exported)).not.toContain('apiToken');
    expect(JSON.stringify(exported)).not.toContain('baseUrl');
  });

  it('honors a custom schemaVersion option for export and import', async () => {
    const backupV3 = customBackup((document) => {
      document.schemaVersion = 3;
    });
    const managementV3 = createBackupManagement({
      db,
      schemaVersion: 3,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    await seedBackup(db, backupV3);
    const exported = await managementV3.exportData();
    expect(exported.schemaVersion).toBe(3);
    expect(managementV3.prepareImport(JSON.stringify(exported))).toEqual(exported);

    const backupV2 = baseBackup();
    expect(captureErrorSync(managementV3, JSON.stringify(backupV2)).code).toBe(
      'UNSUPPORTED_BACKUP_VERSION',
    );

    const preparedV3 = managementV3.prepareImport(JSON.stringify(exported));
    await expect(managementV3.importData(preparedV3)).resolves.toBeUndefined();
    const managementV2 = createBackupManagement({ db });
    expect((await captureErrorCode(managementV2.importData(preparedV3))).code).toBe(
      'UNSUPPORTED_BACKUP_VERSION',
    );
  });
});

function captureErrorSync(management, text) {
  try {
    management.prepareImport(text);
  } catch (error) {
    return error;
  }
  throw new Error('Erwarteter Fehler wurde nicht geworfen.');
}
