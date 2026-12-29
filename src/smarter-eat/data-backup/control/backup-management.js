import { SCHEMA_VERSION } from '../../local-store/boundary/migrations.js';
import {
  buildBackupEnvelope,
  toIsoTimestamp,
  validateBackupDocument,
} from '../entity/backup-document.js';

const SELECT_PROFILE =
  'SELECT sex, age_years, height_cm, weight_kg, goal_offset_kcal, updated_at FROM profile WHERE id = 1';

const SELECT_DAYS =
  'SELECT id, day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm, snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal, created_at, updated_at FROM day ORDER BY id ASC';

const SELECT_FOOD_ENTRIES =
  'SELECT id, day_id, description, kcal, source, created_at, updated_at FROM food_entry ORDER BY id ASC';

const SELECT_MOVEMENT_ENTRIES =
  'SELECT id, day_id, description, kcal, source, created_at, updated_at FROM movement_entry ORDER BY id ASC';

const SELECT_CHAT_MESSAGES =
  'SELECT id, role, content, created_at FROM chat_message ORDER BY id ASC';

const SELECT_CHAT_TURNS =
  'SELECT id, user_message_id, assistant_message_id, target_date, status, error_kind, error_status, created_at, updated_at FROM chat_turn ORDER BY id ASC';

const SELECT_FOOD_PROPOSALS =
  'SELECT id, turn_id, status, created_at, resolved_at FROM food_proposal ORDER BY id ASC';

const SELECT_PROPOSAL_ITEMS =
  'SELECT id, proposal_id, kind, description, kcal, position FROM proposal_item ORDER BY proposal_id ASC, position ASC';

const SELECT_INFERENCE_CONFIG =
  'SELECT base_url, model, updated_at FROM inference_config WHERE id = 1';

const SELECT_APP_SETTINGS =
  'SELECT calorie_recommendation_enabled, updated_at FROM app_settings WHERE id = 1';

const SELECT_CALORIE_RECOMMENDATIONS =
  'SELECT day_id, meal_description, meal_kcal, recommendation_text, created_at, updated_at FROM calorie_recommendation ORDER BY day_id ASC';

const SELECT_CURRENT_API_TOKEN = 'SELECT api_token FROM inference_config WHERE id = 1';

const DELETE_EXISTING_DATA = Object.freeze([
  'DELETE FROM proposal_item',
  'DELETE FROM food_proposal',
  'DELETE FROM chat_turn',
  'DELETE FROM chat_message',
  'DELETE FROM food_entry',
  'DELETE FROM movement_entry',
  'DELETE FROM calorie_recommendation',
  'DELETE FROM day',
  'DELETE FROM profile',
  'DELETE FROM app_settings',
]);

const INSERT_PROFILE =
  'INSERT INTO profile (id, sex, age_years, height_cm, weight_kg, goal_offset_kcal, updated_at) VALUES (1, $1, $2, $3, $4, $5, $6)';

const INSERT_DAY =
  'INSERT INTO day (id, day_date, profile_id, snapshot_sex, snapshot_age_years, snapshot_height_cm, snapshot_weight_kg, resting_energy_kcal, goal_offset_kcal, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)';

const INSERT_FOOD_ENTRY =
  'INSERT INTO food_entry (id, day_id, description, kcal, source, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)';

const INSERT_MOVEMENT_ENTRY =
  'INSERT INTO movement_entry (id, day_id, description, kcal, source, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)';

const INSERT_CHAT_MESSAGE =
  'INSERT INTO chat_message (id, role, content, created_at) VALUES ($1, $2, $3, $4)';

const INSERT_CHAT_TURN =
  'INSERT INTO chat_turn (id, user_message_id, assistant_message_id, target_date, status, error_kind, error_status, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)';

const INSERT_FOOD_PROPOSAL =
  'INSERT INTO food_proposal (id, turn_id, status, created_at, resolved_at) VALUES ($1, $2, $3, $4, $5)';

const INSERT_PROPOSAL_ITEM =
  'INSERT INTO proposal_item (id, proposal_id, kind, description, kcal, position) VALUES ($1, $2, $3, $4, $5, $6)';

const UPDATE_INFERENCE_CONFIG =
  'UPDATE inference_config SET base_url = $1, model = $2, updated_at = $3 WHERE id = 1';

const INSERT_INFERENCE_CONFIG =
  'INSERT INTO inference_config (id, base_url, api_token, model, updated_at) VALUES (1, $1, $2, $3, $4)';

const INSERT_APP_SETTINGS =
  'INSERT INTO app_settings (id, calorie_recommendation_enabled, updated_at) VALUES (1, $1, $2)';

const INSERT_CALORIE_RECOMMENDATION =
  'INSERT INTO calorie_recommendation (day_id, meal_description, meal_kcal, recommendation_text, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6)';

const RESET_SEQUENCES = Object.freeze([
  "SELECT setval(pg_get_serial_sequence('day', 'id'), COALESCE((SELECT MAX(id) FROM day), 0) + 1, false)",
  "SELECT setval(pg_get_serial_sequence('food_entry', 'id'), COALESCE((SELECT MAX(id) FROM food_entry), 0) + 1, false)",
  "SELECT setval(pg_get_serial_sequence('movement_entry', 'id'), COALESCE((SELECT MAX(id) FROM movement_entry), 0) + 1, false)",
  "SELECT setval(pg_get_serial_sequence('chat_message', 'id'), COALESCE((SELECT MAX(id) FROM chat_message), 0) + 1, false)",
  "SELECT setval(pg_get_serial_sequence('chat_turn', 'id'), COALESCE((SELECT MAX(id) FROM chat_turn), 0) + 1, false)",
  "SELECT setval(pg_get_serial_sequence('food_proposal', 'id'), COALESCE((SELECT MAX(id) FROM food_proposal), 0) + 1, false)",
  "SELECT setval(pg_get_serial_sequence('proposal_item', 'id'), COALESCE((SELECT MAX(id) FROM proposal_item), 0) + 1, false)",
]);

function backupError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function exportFailedError() {
  return backupError('BACKUP_EXPORT_FAILED', 'Der Export ist fehlgeschlagen.');
}

function importFailedError() {
  return backupError('BACKUP_IMPORT_FAILED', 'Der Import ist fehlgeschlagen.');
}

function flushFailedError() {
  return backupError(
    'BACKUP_FLUSH_FAILED',
    'Die Daten wurden importiert, konnten aber nicht sicher gespeichert werden.',
  );
}

function invalidJsonError() {
  return backupError(
    'INVALID_BACKUP_JSON',
    'Die ausgewählte Datei ist keine gültige JSON-Datei.',
  );
}

function toNullableNumber(value) {
  return value === null || value === undefined ? null : Number(value);
}

function toNullableTimestamp(value) {
  return value === null || value === undefined ? null : toIsoTimestamp(value);
}

function mapProfileRow(row) {
  if (!row) {
    return null;
  }
  return {
    sex: row.sex,
    ageYears: Number(row.age_years),
    heightCm: Number(row.height_cm),
    weightKg: Number(row.weight_kg),
    goalOffsetKcal: toNullableNumber(row.goal_offset_kcal),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

function mapDayRow(row) {
  return {
    id: Number(row.id),
    dayDate: row.day_date,
    profileId: Number(row.profile_id),
    snapshotSex: row.snapshot_sex,
    snapshotAgeYears: Number(row.snapshot_age_years),
    snapshotHeightCm: Number(row.snapshot_height_cm),
    snapshotWeightKg: Number(row.snapshot_weight_kg),
    restingEnergyKcal: Number(row.resting_energy_kcal),
    goalOffsetKcal: toNullableNumber(row.goal_offset_kcal),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

function mapEntryRow(row) {
  return {
    id: Number(row.id),
    dayId: Number(row.day_id),
    description: row.description,
    kcal: Number(row.kcal),
    source: row.source,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

function mapChatMessageRow(row) {
  return {
    id: Number(row.id),
    role: row.role,
    content: row.content,
    createdAt: toIsoTimestamp(row.created_at),
  };
}

function mapChatTurnRow(row) {
  return {
    id: Number(row.id),
    userMessageId: toNullableNumber(row.user_message_id),
    assistantMessageId: toNullableNumber(row.assistant_message_id),
    targetDate: row.target_date,
    status: row.status,
    errorKind: row.error_kind ?? null,
    errorStatus: toNullableNumber(row.error_status),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

function mapFoodProposalRow(row) {
  return {
    id: Number(row.id),
    turnId: Number(row.turn_id),
    status: row.status,
    createdAt: toIsoTimestamp(row.created_at),
    resolvedAt: toNullableTimestamp(row.resolved_at),
  };
}

function mapProposalItemRow(row) {
  return {
    id: Number(row.id),
    proposalId: Number(row.proposal_id),
    kind: row.kind,
    description: row.description,
    kcal: Number(row.kcal),
    position: Number(row.position),
  };
}

function mapInferenceConfigRow(row) {
  if (!row) {
    throw new Error('KI-Konfiguration fehlt.');
  }
  return {
    baseUrl: row.base_url,
    model: row.model,
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

function mapAppSettingsRow(row, fallbackUpdatedAt) {
  if (!row) {
    return {
      calorieRecommendationEnabled: false,
      updatedAt: fallbackUpdatedAt,
    };
  }
  return {
    calorieRecommendationEnabled: Boolean(row.calorie_recommendation_enabled),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

function mapCalorieRecommendationRow(row) {
  return {
    dayId: Number(row.day_id),
    mealDescription: row.meal_description,
    mealKcal: Number(row.meal_kcal),
    recommendationText: row.recommendation_text,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

export function createBackupManagement({ db, now = () => new Date(), schemaVersion = SCHEMA_VERSION } = {}) {
  if (!db) {
    throw new TypeError('db ist erforderlich');
  }

  async function exportData() {
    try {
      const exportedAt = now();
      const exportedAtIso = toIsoTimestamp(exportedAt);
      const data = await db.transaction(async (tx) => {
        const profileRow = await tx.one(SELECT_PROFILE, []);
        const dayRows = await tx.many(SELECT_DAYS, []);
        const foodEntryRows = await tx.many(SELECT_FOOD_ENTRIES, []);
        const movementEntryRows = await tx.many(SELECT_MOVEMENT_ENTRIES, []);
        const chatMessageRows = await tx.many(SELECT_CHAT_MESSAGES, []);
        const chatTurnRows = await tx.many(SELECT_CHAT_TURNS, []);
        const foodProposalRows = await tx.many(SELECT_FOOD_PROPOSALS, []);
        const proposalItemRows = await tx.many(SELECT_PROPOSAL_ITEMS, []);
        const inferenceConfigRow = await tx.one(SELECT_INFERENCE_CONFIG, []);
        const appSettingsRow = await tx.one(SELECT_APP_SETTINGS, []);
        const calorieRecommendationRows = await tx.many(
          SELECT_CALORIE_RECOMMENDATIONS,
          [],
        );

        return {
          profile: mapProfileRow(profileRow),
          days: dayRows.map(mapDayRow),
          foodEntries: foodEntryRows.map(mapEntryRow),
          movementEntries: movementEntryRows.map(mapEntryRow),
          chatMessages: chatMessageRows.map(mapChatMessageRow),
          chatTurns: chatTurnRows.map(mapChatTurnRow),
          foodProposals: foodProposalRows.map(mapFoodProposalRow),
          proposalItems: proposalItemRows.map(mapProposalItemRow),
          inferenceConfig: mapInferenceConfigRow(inferenceConfigRow),
          appSettings: mapAppSettingsRow(appSettingsRow, exportedAtIso),
          calorieRecommendations: calorieRecommendationRows.map(
            mapCalorieRecommendationRow,
          ),
        };
      });

      return buildBackupEnvelope({
        data,
        exportedAt,
        schemaVersion,
      });
    } catch {
      throw exportFailedError();
    }
  }

  function prepareImport(text) {
    if (typeof text !== 'string') {
      throw invalidJsonError();
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw invalidJsonError();
    }
    return validateBackupDocument(parsed, { schemaVersion });
  }

  async function importData(prepared) {
    const envelope = validateBackupDocument(prepared, { schemaVersion });

    try {
      await db.transaction(async (tx) => {
        const currentConfig = await tx.one(SELECT_CURRENT_API_TOKEN, []);
        const configExists = currentConfig !== null && currentConfig !== undefined;
        const preservedToken =
          configExists && typeof currentConfig.api_token === 'string'
            ? currentConfig.api_token
            : '';

        for (const statement of DELETE_EXISTING_DATA) {
          await tx.query(statement);
        }

        const { data } = envelope;

        await tx.query(INSERT_APP_SETTINGS, [
          data.appSettings.calorieRecommendationEnabled,
          data.appSettings.updatedAt,
        ]);

        if (data.profile !== null) {
          await tx.query(INSERT_PROFILE, [
            data.profile.sex,
            data.profile.ageYears,
            data.profile.heightCm,
            data.profile.weightKg,
            data.profile.goalOffsetKcal,
            data.profile.updatedAt,
          ]);
        }

        for (const day of data.days) {
          await tx.query(INSERT_DAY, [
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
          ]);
        }

        for (const recommendation of data.calorieRecommendations) {
          await tx.query(INSERT_CALORIE_RECOMMENDATION, [
            recommendation.dayId,
            recommendation.mealDescription,
            recommendation.mealKcal,
            recommendation.recommendationText,
            recommendation.createdAt,
            recommendation.updatedAt,
          ]);
        }

        for (const entry of data.foodEntries) {
          await tx.query(INSERT_FOOD_ENTRY, [
            entry.id,
            entry.dayId,
            entry.description,
            entry.kcal,
            entry.source,
            entry.createdAt,
            entry.updatedAt,
          ]);
        }

        for (const entry of data.movementEntries) {
          await tx.query(INSERT_MOVEMENT_ENTRY, [
            entry.id,
            entry.dayId,
            entry.description,
            entry.kcal,
            entry.source,
            entry.createdAt,
            entry.updatedAt,
          ]);
        }

        for (const message of data.chatMessages) {
          await tx.query(INSERT_CHAT_MESSAGE, [
            message.id,
            message.role,
            message.content,
            message.createdAt,
          ]);
        }

        for (const turn of data.chatTurns) {
          await tx.query(INSERT_CHAT_TURN, [
            turn.id,
            turn.userMessageId,
            turn.assistantMessageId,
            turn.targetDate,
            turn.status,
            turn.errorKind,
            turn.errorStatus,
            turn.createdAt,
            turn.updatedAt,
          ]);
        }

        for (const proposal of data.foodProposals) {
          await tx.query(INSERT_FOOD_PROPOSAL, [
            proposal.id,
            proposal.turnId,
            proposal.status,
            proposal.createdAt,
            proposal.resolvedAt,
          ]);
        }

        for (const item of data.proposalItems) {
          await tx.query(INSERT_PROPOSAL_ITEM, [
            item.id,
            item.proposalId,
            item.kind,
            item.description,
            item.kcal,
            item.position,
          ]);
        }

        const config = data.inferenceConfig;
        if (configExists) {
          await tx.query(UPDATE_INFERENCE_CONFIG, [
            config.baseUrl,
            config.model,
            config.updatedAt,
          ]);
        } else {
          await tx.query(INSERT_INFERENCE_CONFIG, [
            config.baseUrl,
            preservedToken,
            config.model,
            config.updatedAt,
          ]);
        }

        for (const statement of RESET_SEQUENCES) {
          await tx.query(statement);
        }
      });
    } catch {
      throw importFailedError();
    }

    try {
      if (typeof db.flush === 'function') {
        await db.flush();
      }
    } catch {
      throw flushFailedError();
    }
  }

  return {
    exportData,
    prepareImport,
    importData,
  };
}

export default createBackupManagement;
