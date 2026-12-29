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
    schemaVersion: 3,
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
        baseUrl: 'https://router.huggingface.co/v1',
        model: 'test-model',
        updatedAt: '2026-05-14T08:30:00.000Z',
      },
      appSettings: {
        calorieRecommendationEnabled: true,
        updatedAt: '2026-05-15T09:55:00.000Z',
      },
      calorieRecommendations: [
        {
          dayId: 12,
          mealDescription: 'Backup Mahlzeit',
          mealKcal: 1000,
          recommendationText: 'Nächstes Mal eine kleinere Portion wählen und 250 kcal sparen.',
          createdAt: '2026-05-15T09:40:00.000Z',
          updatedAt: '2026-05-15T09:45:00.000Z',
        },
      ],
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
        baseUrl: 'https://router.huggingface.co/v1',
        model: '',
        updatedAt: '2026-05-14T08:30:00.000Z',
      },
      appSettings: {
        calorieRecommendationEnabled: false,
        updatedAt: '2026-05-15T10:00:00.000Z',
      },
      calorieRecommendations: [],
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

async function seedBackup(db, backup, { token = '' } = {}) {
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
    const settings = data.appSettings ?? {
      calorieRecommendationEnabled: false,
      updatedAt: backup.exportedAt,
    };
    await tx.query(
      `INSERT INTO app_settings (id, calorie_recommendation_enabled, updated_at)
       VALUES (1, $1, $2)
       ON CONFLICT (id) DO UPDATE SET
         calorie_recommendation_enabled = EXCLUDED.calorie_recommendation_enabled,
         updated_at = EXCLUDED.updated_at`,
      [settings.calorieRecommendationEnabled, settings.updatedAt],
    );
    await tx.query('DELETE FROM calorie_recommendation');
    for (const recommendation of data.calorieRecommendations ?? []) {
      await tx.query(
        'INSERT INTO calorie_recommendation (day_id, meal_description, meal_kcal, recommendation_text, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [
          recommendation.dayId,
          recommendation.mealDescription,
          recommendation.mealKcal,
          recommendation.recommendationText,
          recommendation.createdAt,
          recommendation.updatedAt,
        ],
      );
    }
    await tx.query(
      'UPDATE inference_config SET base_url = $1, api_token = $2, model = $3, updated_at = $4 WHERE id = 1',
      [data.inferenceConfig.baseUrl, token, data.inferenceConfig.model, data.inferenceConfig.updatedAt],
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
    'SELECT base_url, api_token, model, updated_at FROM inference_config WHERE id = 1',
  );
  const migrationRows = await db.many(
    'SELECT version FROM schema_migration ORDER BY version ASC',
  );
  const appSettingsRow = await db.one(
    'SELECT calorie_recommendation_enabled, updated_at FROM app_settings WHERE id = 1',
  );
  const calorieRecommendationRows = await db.many(
    'SELECT day_id, meal_description, meal_kcal, recommendation_text, created_at, updated_at FROM calorie_recommendation ORDER BY day_id ASC',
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
      baseUrl: configRow.base_url,
      model: configRow.model,
      updatedAt: iso(configRow.updated_at),
      apiToken: configRow.api_token,
    },
    appSettings: appSettingsRow
      ? {
          calorieRecommendationEnabled: Boolean(
            appSettingsRow.calorie_recommendation_enabled,
          ),
          updatedAt: iso(appSettingsRow.updated_at),
        }
      : null,
    calorieRecommendations: calorieRecommendationRows.map((row) => ({
      dayId: Number(row.day_id),
      mealDescription: row.meal_description,
      mealKcal: Number(row.meal_kcal),
      recommendationText: row.recommendation_text,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    })),
    schemaMigrations: migrationRows.map((row) => Number(row.version)),
  };
}

function expectedSnapshot(backup, { token = '', schemaMigrations = [1, 2, 3] } = {}) {
  const { data } = backup;
  const appSettings = data.appSettings ?? {
    calorieRecommendationEnabled: false,
    updatedAt: data.exportedAt ?? backup.exportedAt,
  };
  const calorieRecommendations = [...(data.calorieRecommendations ?? [])]
    .sort((a, b) => a.dayId - b.dayId)
    .map((row) => ({ ...row }));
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
    inferenceConfig: { ...data.inferenceConfig, apiToken: token },
    appSettings: { ...appSettings },
    calorieRecommendations,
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

  it('exports the complete dataset in one read transaction, ordered, without token or schema_migration', async () => {
    const token = 'hf_export_secret_token_should_never_leak';
    const backup = baseBackup();
    await seedBackup(db, backup, { token });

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
    expect(envelope.schemaVersion).toBe(3);
    expect(Object.isFrozen(envelope)).toBe(true);
    expect(Object.isFrozen(envelope.data)).toBe(true);
    expect(envelope.data.profile.goalOffsetKcal).toBe(0);
    expect(envelope.data.days[0].goalOffsetKcal).toBeNull();
    expect(envelope.data.days[1].goalOffsetKcal).toBe(-200);
    expect(envelope.data.chatTurns[1].userMessageId).toBeNull();
    expect(envelope.data.chatTurns[1].assistantMessageId).toBeNull();
    expect(envelope.data.foodProposals[0].resolvedAt).toBeNull();
    expect(envelope.data.proposalItems.map((item) => item.id)).toEqual([601, 602, 603]);
    expect(envelope.data.appSettings).toEqual({
      calorieRecommendationEnabled: true,
      updatedAt: '2026-05-15T09:55:00.000Z',
    });
    expect(envelope.data.calorieRecommendations).toEqual([
      {
        dayId: 12,
        mealDescription: 'Backup Mahlzeit',
        mealKcal: 1000,
        recommendationText:
          'Nächstes Mal eine kleinere Portion wählen und 250 kcal sparen.',
        createdAt: '2026-05-15T09:40:00.000Z',
        updatedAt: '2026-05-15T09:45:00.000Z',
      },
    ]);

    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain('api_token');
    expect(serialized).not.toContain('apiToken');
    expect(serialized).not.toContain('schema_migration');

    expect(captured[0]).toBe('BEGIN TRANSACTION');
    const selects = captured.slice(1);
    expect(selects.length).toBeGreaterThanOrEqual(11);
    for (const sql of selects) {
      expect(sql.toUpperCase()).toContain('SELECT');
      expect(sql).not.toMatch(/api_token/i);
      expect(sql).not.toMatch(/schema_migration/i);
    }
    expect(selects.join('\n')).toMatch(/ORDER BY id ASC/);
    expect(selects.join('\n')).toMatch(/ORDER BY proposal_id ASC, position ASC/);
    expect(selects.join('\n')).toMatch(/ORDER BY day_id ASC/);
  });

  it('exports an empty database with default inference config and no profile', async () => {
    const management = createBackupManagement({
      db,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const envelope = await management.exportData();
    expect(envelope.format).toBe('smarter-eat-backup');
    expect(envelope.formatVersion).toBe(1);
    expect(envelope.schemaVersion).toBe(3);
    expect(envelope.exportedAt).toBe('2026-05-15T10:00:00.000Z');
    expect(envelope.data.profile).toBeNull();
    expect(envelope.data.days).toEqual([]);
    expect(envelope.data.foodEntries).toEqual([]);
    expect(envelope.data.movementEntries).toEqual([]);
    expect(envelope.data.chatMessages).toEqual([]);
    expect(envelope.data.chatTurns).toEqual([]);
    expect(envelope.data.foodProposals).toEqual([]);
    expect(envelope.data.proposalItems).toEqual([]);
    expect(envelope.data.inferenceConfig.baseUrl).toBe('https://router.huggingface.co/v1');
    expect(envelope.data.inferenceConfig.model).toBe('');
    expect(() => iso(envelope.data.inferenceConfig.updatedAt)).not.toThrow();
    expect(envelope.data.inferenceConfig).not.toHaveProperty('apiToken');
    expect(envelope.data.appSettings.calorieRecommendationEnabled).toBe(false);
    expect(() => iso(envelope.data.appSettings.updatedAt)).not.toThrow();
    expect(envelope.data.calorieRecommendations).toEqual([]);
    expect(() => validateBackupDocument(envelope, { schemaVersion: 3 })).not.toThrow();
    expect(() => validateBackupDocument(envelope)).not.toThrow();

    // Missing app_settings row falls back to Off with the export timestamp.
    await db.query('DELETE FROM app_settings WHERE id = 1');
    const fallbackEnvelope = await management.exportData();
    expect(fallbackEnvelope.data.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: '2026-05-15T10:00:00.000Z',
    });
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
    const token = 'token-prepare';
    await seedBackup(db, baseBackup(), { token });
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
      backup.schemaVersion = 4;
    });
    expect(captureErrorSync(readOnlySpy, JSON.stringify(unsupportedSchema)).code).toBe(
      'UNSUPPORTED_BACKUP_VERSION',
    );
    const invalid = customBackup((backup) => {
      backup.data.foodEntries[0].dayId = 999;
    });
    expect(captureErrorSync(readOnlySpy, JSON.stringify(invalid)).code).toBe('INVALID_BACKUP');
    const invalidAppSettings = customBackup((backup) => {
      backup.data.appSettings.calorieRecommendationEnabled = 'ja';
    });
    expect(captureErrorSync(readOnlySpy, JSON.stringify(invalidAppSettings)).code).toBe(
      'INVALID_BACKUP',
    );

    const before = await readSnapshot(db);
    for (const bad of [unsupported, unsupportedSchema, invalid, invalidAppSettings]) {
      try {
        management.prepareImport(JSON.stringify(bad));
      } catch {
        // Validation errors must not touch the database.
      }
    }
    expect(await readSnapshot(db)).toEqual(before);
    expect(before.inferenceConfig.apiToken).toBe(token);
  });

  it('replaces all existing user data atomically, preserves token, restores relations/ids/timestamps and keeps schema_migration', async () => {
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
        baseUrl: 'https://old.example.test/v1',
        model: 'old-model',
        updatedAt: '2026-05-15T08:00:00.000Z',
      };
      backup.data.calorieRecommendations = [
        {
          ...backup.data.calorieRecommendations[0],
          dayId: 1,
          recommendationText: 'Alte Empfehlung vor Import.',
        },
      ];
    });
    const token = 'token-A-stays';
    await seedBackup(db, backupA, { token });
    const seeded = await readSnapshot(db);
    const migrationsBefore = seeded.schemaMigrations;
    expect(migrationsBefore).toEqual([1, 2, 3]);
    expect(seeded.appSettings.calorieRecommendationEnabled).toBe(true);
    expect(seeded.calorieRecommendations).toHaveLength(1);

    const backupB = customBackup((backup) => {
      backup.data.profile.sex = 'female';
      backup.data.profile.ageYears = 40;
      backup.data.inferenceConfig = {
        baseUrl: 'https://restored.example.test/v1',
        model: 'restored-model',
        updatedAt: '2026-05-15T09:45:00.000Z',
      };
      backup.data.appSettings = {
        calorieRecommendationEnabled: false,
        updatedAt: '2026-05-15T09:58:00.000Z',
      };
      backup.data.calorieRecommendations = [];
    });
    const management = createBackupManagement({
      db,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const prepared = management.prepareImport(JSON.stringify(backupB));
    await expect(management.importData(prepared)).resolves.toBeUndefined();

    const after = await readSnapshot(db);
    expect(after).toEqual(expectedSnapshot(backupB, { token }));
    expect(after.schemaMigrations).toEqual([1, 2, 3]);
    expect(after.inferenceConfig).toEqual({
      baseUrl: 'https://restored.example.test/v1',
      model: 'restored-model',
      updatedAt: '2026-05-15T09:45:00.000Z',
      apiToken: token,
    });
    expect(after.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: '2026-05-15T09:58:00.000Z',
    });
    expect(after.calorieRecommendations).toEqual([]);
    expect(JSON.stringify(after)).not.toContain('Alter Eintrag A');
    expect(JSON.stringify(after)).not.toContain('old-model');
    expect(JSON.stringify(after)).not.toContain('Backup Mahlzeit');
    expect(after.profile.goalOffsetKcal).toBe(0);
    expect(after.days[0].goalOffsetKcal).toBeNull();
    expect(after.chatTurns[1].userMessageId).toBeNull();

    // Re-importing the same backup is deterministic/idempotent in content.
    await management.importData(prepared);
    expect(await readSnapshot(db)).toEqual(after);
  });

  it('imports into a fresh install restoring baseUrl/model while keeping the token empty', async () => {
    const backup = customBackup((document) => {
      document.data.inferenceConfig = {
        baseUrl: 'https://fresh.example.test/v1',
        model: 'fresh-model',
        updatedAt: '2026-05-15T09:50:00.000Z',
      };
    });
    const providerConfiguration = createProviderConfiguration({ db });
    expect((await providerConfiguration.getConfiguration()).isConfigured()).toBe(false);

    const management = createBackupManagement({ db });
    const prepared = management.prepareImport(JSON.stringify(backup));
    await management.importData(prepared);

    const freshSnapshot = await readSnapshot(db);
    expect(freshSnapshot).toEqual(expectedSnapshot(backup, { token: '' }));
    expect(freshSnapshot.appSettings).toEqual({
      calorieRecommendationEnabled: true,
      updatedAt: '2026-05-15T09:55:00.000Z',
    });
    expect(freshSnapshot.calorieRecommendations).toEqual([
      {
        dayId: 12,
        mealDescription: 'Backup Mahlzeit',
        mealKcal: 1000,
        recommendationText:
          'Nächstes Mal eine kleinere Portion wählen und 250 kcal sparen.',
        createdAt: '2026-05-15T09:40:00.000Z',
        updatedAt: '2026-05-15T09:45:00.000Z',
      },
    ]);
    const display = await providerConfiguration.getForDisplay();
    expect(display).toEqual({
      baseUrl: 'https://fresh.example.test/v1',
      model: 'fresh-model',
      hasToken: false,
    });
    expect((await providerConfiguration.getConfiguration()).isConfigured()).toBe(false);
  });

  it('imports a profile-less empty backup, clearing all user tables while preserving config and token', async () => {
    const token = 'token-preserved-on-empty';
    await seedBackup(db, baseBackup(), { token });
    const emptyBackup = minimalBackup();
    emptyBackup.data.inferenceConfig = {
      baseUrl: 'https://empty.example.test/v1',
      model: 'empty-model',
      updatedAt: '2026-05-15T09:55:00.000Z',
    };

    const management = createBackupManagement({
      db,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const prepared = management.prepareImport(JSON.stringify(emptyBackup));
    await management.importData(prepared);

    expect(await readSnapshot(db)).toEqual(expectedSnapshot(emptyBackup, { token }));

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
    expect(exported.data.appSettings).toEqual(emptyBackup.data.appSettings);
    expect(exported.data.calorieRecommendations).toEqual([]);
    expect(JSON.stringify(exported)).not.toContain(token);
    expect(JSON.stringify(exported)).not.toContain('schema_migration');
  });

  it('restores schema 3 appSettings and multiple calorieRecommendations atomically while preserving the token', async () => {
    await seedBackup(db, baseBackup(), { token: 'token-old' });
    const imported = customBackup((backup) => {
      backup.data.appSettings = {
        calorieRecommendationEnabled: true,
        updatedAt: '2026-05-15T09:59:00.000Z',
      };
      backup.data.calorieRecommendations = [
        {
          dayId: 12,
          mealDescription: 'Restored Mahlzeit 12',
          mealKcal: 1200,
          recommendationText: 'Restored Empfehlung 12.',
          createdAt: '2026-05-15T09:51:00.000Z',
          updatedAt: '2026-05-15T09:52:00.000Z',
        },
        {
          dayId: 11,
          mealDescription: 'Restored Mahlzeit 11',
          mealKcal: 600,
          recommendationText: 'Restored Empfehlung 11.',
          createdAt: '2026-05-15T09:53:00.000Z',
          updatedAt: '2026-05-15T09:54:00.000Z',
        },
      ];
    });
    const management = createBackupManagement({ db });
    await management.importData(management.prepareImport(JSON.stringify(imported)));

    const after = await readSnapshot(db);
    expect(after.appSettings).toEqual(imported.data.appSettings);
    expect(after.calorieRecommendations).toEqual([
      {
        dayId: 11,
        mealDescription: 'Restored Mahlzeit 11',
        mealKcal: 600,
        recommendationText: 'Restored Empfehlung 11.',
        createdAt: '2026-05-15T09:53:00.000Z',
        updatedAt: '2026-05-15T09:54:00.000Z',
      },
      {
        dayId: 12,
        mealDescription: 'Restored Mahlzeit 12',
        mealKcal: 1200,
        recommendationText: 'Restored Empfehlung 12.',
        createdAt: '2026-05-15T09:51:00.000Z',
        updatedAt: '2026-05-15T09:52:00.000Z',
      },
    ]);
    expect(after.inferenceConfig.apiToken).toBe('token-old');
    // Export after import is ordered by day_id and consistent with the imported data.
    const exported = await management.exportData();
    expect(exported.schemaVersion).toBe(3);
    expect(exported.data.appSettings).toEqual(imported.data.appSettings);
    expect(exported.data.calorieRecommendations.map((row) => row.dayId)).toEqual([11, 12]);
  });

  it('preserves the currently stored token in all cases and ignores apiToken fields in backups', async () => {
    const scenarios = [
      { existingToken: 'token-existing', seed: true },
      { existingToken: '', seed: false },
    ];
    for (const scenario of scenarios) {
      const localDb = scenario.seed ? db : await createTestDatabase();
      try {
        if (scenario.seed) {
          await seedBackup(localDb, baseBackup(), { token: scenario.existingToken });
        }
        const crafted = customBackup((backup) => {
          backup.apiToken = 'evil-root-token';
          backup.data.apiToken = 'evil-data-token';
          backup.data.inferenceConfig.apiToken = 'evil-config-token';
          backup.data.appSettings.apiToken = 'evil-settings-token';
          backup.data.calorieRecommendations[0].apiToken = 'evil-rec-token';
          backup.data.inferenceConfig.baseUrl = 'https://new-endpoint.example.test/v1';
          backup.data.inferenceConfig.model = 'new-model';
        });
        const management = createBackupManagement({ db: localDb });
        const prepared = management.prepareImport(JSON.stringify(crafted));
        expect(JSON.stringify(prepared)).not.toContain('evil-');
        expect(prepared.data.inferenceConfig).not.toHaveProperty('apiToken');
        await management.importData(prepared);

        const snapshot = await readSnapshot(localDb);
        expect(snapshot.inferenceConfig.apiToken).toBe(scenario.existingToken);
        expect(snapshot.inferenceConfig.baseUrl).toBe(
          'https://new-endpoint.example.test/v1',
        );
        expect(snapshot.inferenceConfig.model).toBe('new-model');
        expect(JSON.stringify(snapshot)).not.toContain('evil-');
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
      document.data.calorieRecommendations[0].mealDescription = htmlPayload;
      document.data.calorieRecommendations[0].recommendationText = sqlPayload;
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
    expect(exported.data.calorieRecommendations[0].mealDescription).toBe(htmlPayload);
    expect(exported.data.calorieRecommendations[0].recommendationText).toBe(sqlPayload);
    const storedDescriptions = await db.many(
      'SELECT description FROM food_entry ORDER BY id ASC',
    );
    expect(storedDescriptions.map((row) => row.description)).toEqual([
      htmlPayload,
      sqlPayload,
    ]);
    const storedRecommendation = await db.one(
      'SELECT meal_description, recommendation_text FROM calorie_recommendation WHERE day_id = $1',
      [12],
    );
    expect(storedRecommendation.meal_description).toBe(htmlPayload);
    expect(storedRecommendation.recommendation_text).toBe(sqlPayload);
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
      document.data.calorieRecommendations = [
        {
          ...document.data.calorieRecommendations[0],
          dayId: 50,
        },
      ];
      document.data.inferenceConfig = {
        baseUrl: 'https://seq.example.test/v1',
        model: 'seq-model',
        updatedAt: '2026-05-15T09:00:00.000Z',
      };
    });

    const providerConfiguration = createProviderConfiguration({ db });
    await providerConfiguration.saveConfiguration({
      baseUrl: 'https://seq.example.test/v1',
      token: 'token-seq',
      model: 'seq-model',
    });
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
      document.data.calorieRecommendations = [];
      document.data.inferenceConfig = {
        baseUrl: 'https://empty-seq.example.test/v1',
        model: 'empty-seq-model',
        updatedAt: '2026-05-15T09:00:00.000Z',
      };
    });
    const providerConfiguration = createProviderConfiguration({ db });
    const management = createBackupManagement({ db });
    await management.importData(management.prepareImport(JSON.stringify(backup)));
    await providerConfiguration.saveConfiguration({
      baseUrl: 'https://empty-seq.example.test/v1',
      token: 'token-empty-seq',
      model: 'empty-seq-model',
    });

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
      backup.data.inferenceConfig.baseUrl = 'https://a.example.test/v1';
    });
    await seedBackup(db, backupA, { token });
    const before = await readSnapshot(db);
    const backupB = customBackup((backup) => {
      backup.data.profile.sex = 'female';
      backup.data.foodEntries[0].description = 'Backup B Eintrag';
      backup.data.inferenceConfig.model = 'model-B';
      backup.data.inferenceConfig.baseUrl = 'https://b.example.test/v1';
    });
    const management = createBackupManagement({ db });
    const prepared = management.prepareImport(JSON.stringify(backupB));

    const failures = [
      (sql) => sql.includes('INSERT INTO app_settings'),
      (sql) => sql.includes('INSERT INTO calorie_recommendation'),
      (sql) => sql.includes('DELETE FROM app_settings'),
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
      expect(before.inferenceConfig.apiToken).toBe(token);
      expect(before.schemaMigrations).toEqual([1, 2, 3]);
      expect(before.appSettings.calorieRecommendationEnabled).toBe(true);
      expect(before.calorieRecommendations).toHaveLength(1);
    }
  });

  it('FR-3/NFR-2: awaits post-commit db.flush() once and resolves only after flush completes', async () => {
    const token = 'token-flush-order';
    await seedBackup(db, baseBackup(), { token });
    const backupB = customBackup((backup) => {
      backup.data.profile.sex = 'male';
      backup.data.profile.ageYears = 45;
      backup.data.inferenceConfig = {
        baseUrl: 'https://flush-order.example.test/v1',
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
    expect(await readSnapshot(db)).toEqual(expectedSnapshot(backupB, { token }));

    gate.resolve();
    await importPromise;
    expect(resolved).toBe(true);
    expect(failure).toBeNull();
    expect(flushCalls).toBe(1);
    expect(await readSnapshot(db)).toEqual(expectedSnapshot(backupB, { token }));
  });

  it('FR-3/NFR-2: does not call flush when the replace transaction fails before commit', async () => {
    const token = 'token-no-flush-on-rollback';
    await seedBackup(db, baseBackup(), { token });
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
    await seedBackup(db, baseBackup(), { token });
    const before = await readSnapshot(db);
    const backupB = customBackup((backup) => {
      backup.data.profile.sex = 'male';
      backup.data.profile.ageYears = 45;
      backup.data.foodEntries[0].description = 'Backup B nach Flush-Fehler';
      backup.data.inferenceConfig = {
        baseUrl: 'https://flush-failure.example.test/v1',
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
    expect(afterFailure).toEqual(expectedSnapshot(backupB, { token }));
    expect(afterFailure).not.toEqual(before);
    expect(afterFailure.schemaMigrations).toEqual([1, 2, 3]);

    // Retrying after the flush recovers re-runs the idempotent replace and succeeds.
    failFlush = false;
    await expect(management.importData(prepared)).resolves.toBeUndefined();
    expect(flushCalls).toBe(2);
    const afterRetry = await readSnapshot(db);
    expect(afterRetry).toEqual(afterFailure);
    expect(afterRetry.inferenceConfig.apiToken).toBe(token);
  });

  it('revalidates direct importData input, normalizes it and propagates validation errors without deleting data', async () => {
    const token = 'token-direct';
    await seedBackup(db, baseBackup(), { token });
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
      document.data.inferenceConfig.baseUrl = '  https://normalized.example.test/v1///  ';
      document.data.inferenceConfig.model = '  normalized-model  ';
      document.data.inferenceConfig.updatedAt = '2026-05-14T10:30:00+02:00';
    });
    // Pass the raw non-frozen object (bypassing prepareImport).
    await management.importData(structuredClone(nonNormalized));
    const after = await readSnapshot(db);
    expect(after.inferenceConfig.baseUrl).toBe('https://normalized.example.test/v1');
    expect(after.inferenceConfig.model).toBe('normalized-model');
    expect(after.profile.updatedAt).toBe('2026-05-14T09:00:00.000Z');
    expect(after.inferenceConfig.updatedAt).toBe('2026-05-14T08:30:00.000Z');
    expect(after.inferenceConfig.apiToken).toBe(token);
  });

  it('imports legacy schemaVersion 2 backups with Off/[] defaults while restoring v2 data and preserving the token', async () => {
    const token = 'token-legacy-schema2';
    await seedBackup(db, baseBackup(), { token });
    const legacy = customBackup((backup) => {
      backup.schemaVersion = 2;
      delete backup.data.appSettings;
      delete backup.data.calorieRecommendations;
      backup.data.profile.sex = 'male';
      backup.data.inferenceConfig.model = 'legacy-model';
      backup.data.inferenceConfig.baseUrl = 'https://legacy.example.test/v1';
    });
    const management = createBackupManagement({
      db,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const prepared = management.prepareImport(JSON.stringify(legacy));
    expect(prepared.schemaVersion).toBe(2);
    expect(prepared.data.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: legacy.exportedAt,
    });
    expect(prepared.data.calorieRecommendations).toEqual([]);

    await expect(management.importData(prepared)).resolves.toBeUndefined();
    const after = await readSnapshot(db);
    expect(after).toEqual(expectedSnapshot(legacy, { token }));
    expect(after.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: legacy.exportedAt,
    });
    expect(after.calorieRecommendations).toEqual([]);
    expect(after.profile.sex).toBe('male');
    expect(after.inferenceConfig.model).toBe('legacy-model');
    expect(after.inferenceConfig.apiToken).toBe(token);
    expect(after.schemaMigrations).toEqual([1, 2, 3]);

    // Exporting after a legacy import produces the current schema 3 envelope.
    const exported = await management.exportData();
    expect(exported.schemaVersion).toBe(3);
    expect(exported.data.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: legacy.exportedAt,
    });
    expect(exported.data.calorieRecommendations).toEqual([]);
    expect(JSON.stringify(exported)).not.toContain(token);
  });

  it('honors a custom schemaVersion option: expected 2 only accepts 2, current 3 accepts 2 and 3', async () => {
    const managementV2 = createBackupManagement({
      db,
      schemaVersion: 2,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const legacy = customBackup((document) => {
      document.schemaVersion = 2;
      delete document.data.appSettings;
      delete document.data.calorieRecommendations;
    });
    const backupV3 = customBackup((document) => {
      document.schemaVersion = 3;
    });
    await seedBackup(db, baseBackup(), { token: 'token-options' });

    // A custom schemaVersion 2 export is emitted with schemaVersion 2 and v2 defaults.
    const exportedV2 = await managementV2.exportData();
    expect(exportedV2.schemaVersion).toBe(2);
    expect(exportedV2.data.appSettings.calorieRecommendationEnabled).toBe(false);
    expect(exportedV2.data.calorieRecommendations).toEqual([]);
    expect(managementV2.prepareImport(JSON.stringify(exportedV2)).schemaVersion).toBe(2);
    expect(managementV2.prepareImport(JSON.stringify(legacy)).schemaVersion).toBe(2);
    expect(captureErrorSync(managementV2, JSON.stringify(backupV3)).code).toBe(
      'UNSUPPORTED_BACKUP_VERSION',
    );
    const preparedV3ForV2 = validateBackupDocument(backupV3, { schemaVersion: 3 });
    expect((await captureErrorCode(managementV2.importData(preparedV3ForV2))).code).toBe(
      'UNSUPPORTED_BACKUP_VERSION',
    );

    // Current management (schemaVersion 3) accepts both legacy 2 and current 3.
    const managementV3 = createBackupManagement({
      db,
      schemaVersion: 3,
      now: () => new Date(FIXED_NOW.getTime()),
    });
    const exportedV3 = await managementV3.exportData();
    expect(exportedV3.schemaVersion).toBe(3);
    expect(managementV3.prepareImport(JSON.stringify(exportedV3))).toEqual(exportedV3);
    const preparedLegacy = managementV3.prepareImport(JSON.stringify(legacy));
    expect(preparedLegacy.schemaVersion).toBe(2);
    expect(preparedLegacy.data.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: legacy.exportedAt,
    });
    expect(preparedLegacy.data.calorieRecommendations).toEqual([]);
    await expect(managementV3.importData(preparedLegacy)).resolves.toBeUndefined();
    const afterLegacy = await readSnapshot(db);
    expect(afterLegacy.appSettings.calorieRecommendationEnabled).toBe(false);
    expect(afterLegacy.calorieRecommendations).toEqual([]);
    expect(afterLegacy.inferenceConfig.apiToken).toBe('token-options');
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
