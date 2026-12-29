export const BACKUP_FORMAT = 'smarter-eat-backup';
export const BACKUP_FORMAT_VERSION = 1;

const MAX_BASE_URL_LENGTH = 2048;
const MAX_MODEL_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 200;
const MAX_CALORIE_RECOMMENDATION_LENGTH = 500;
const MAX_CHAT_CONTENT_LENGTH = 10000;
const MAX_KCAL = 20000;
const MIN_GOAL_OFFSET = -5000;
const MAX_GOAL_OFFSET = 5000;

const SEX_VALUES = Object.freeze(['male', 'female']);
const ENTRY_SOURCES = Object.freeze(['ai', 'manual']);
const MESSAGE_ROLES = Object.freeze(['user', 'assistant']);
const TURN_STATUSES = Object.freeze(['pending', 'answered', 'failed', 'manual', 'dismissed']);
const ERROR_KINDS = Object.freeze([
  'unconfigured',
  'offline',
  'network',
  'timeout',
  'http',
  'invalid_response',
]);
const PROPOSAL_STATUSES = Object.freeze(['pending', 'confirmed', 'discarded']);
const ITEM_KINDS = Object.freeze(['food', 'movement']);

function invalidBackup(message) {
  const error = new Error(message);
  error.code = 'INVALID_BACKUP';
  return error;
}

function unsupportedBackupVersion(message) {
  const error = new Error(message);
  error.code = 'UNSUPPORTED_BACKUP_VERSION';
  return error;
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireObject(value, label) {
  if (!isObject(value)) {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  return value;
}

function requireArray(data, key, label) {
  const value = data[key];
  if (!Array.isArray(value)) {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  return value;
}

export function toIsoTimestamp(value) {
  let date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'string' && value.trim().length > 0) {
    date = new Date(value);
  } else {
    throw invalidBackup('Ungültiger Zeitstempel.');
  }
  if (Number.isNaN(date.getTime())) {
    throw invalidBackup('Ungültiger Zeitstempel.');
  }
  return date.toISOString();
}

function requireTimestamp(value, label) {
  if (typeof value !== 'string') {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  try {
    return toIsoTimestamp(value);
  } catch {
    throw invalidBackup(`${label} ist ungültig.`);
  }
}

function requireNullableTimestamp(value, label) {
  if (value === null) {
    return null;
  }
  return requireTimestamp(value, label);
}

function requirePositiveId(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  return value;
}

function requireNullableReference(value, label) {
  if (value === null) {
    return null;
  }
  return requirePositiveId(value, label);
}

function requireIntegerInRange(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  return value;
}

function requireFiniteInRange(value, min, max, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  return value;
}

function requireNullableIntegerInRange(value, min, max, label) {
  if (value === null) {
    return null;
  }
  return requireIntegerInRange(value, min, max, label);
}

function requireNullableInteger(value, label) {
  if (value === null) {
    return null;
  }
  if (!Number.isSafeInteger(value)) {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  return value;
}

function requireEnum(value, allowed, label) {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  return value;
}

function requireText(value, maxLength, label) {
  if (typeof value !== 'string') {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  if (value.length > maxLength || value.trim().length < 1) {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  return value;
}

function isValidCalendarDate(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(0);
  date.setUTCHours(12, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function requireDateKey(value, label) {
  if (!isValidCalendarDate(value)) {
    throw invalidBackup(`${label} ist ungültig.`);
  }
  return value;
}

function normalizeBaseUrl(value) {
  if (typeof value !== 'string') {
    throw invalidBackup('Basis-URL ist ungültig.');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_BASE_URL_LENGTH) {
    throw invalidBackup('Basis-URL ist ungültig.');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw invalidBackup('Basis-URL ist ungültig.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw invalidBackup('Basis-URL ist ungültig.');
  }
  if (!parsed.hostname) {
    throw invalidBackup('Basis-URL ist ungültig.');
  }
  const normalized = trimmed.replace(/\/+$/, '');
  if (normalized.length === 0 || normalized.length > MAX_BASE_URL_LENGTH) {
    throw invalidBackup('Basis-URL ist ungültig.');
  }
  try {
    const normalizedUrl = new URL(normalized);
    if (
      (normalizedUrl.protocol !== 'http:' && normalizedUrl.protocol !== 'https:') ||
      !normalizedUrl.hostname
    ) {
      throw invalidBackup('Basis-URL ist ungültig.');
    }
  } catch (error) {
    if (error?.code === 'INVALID_BACKUP') {
      throw error;
    }
    throw invalidBackup('Basis-URL ist ungültig.');
  }
  return normalized;
}

function normalizeModel(value) {
  if (typeof value !== 'string') {
    throw invalidBackup('Modell ist ungültig.');
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_MODEL_LENGTH) {
    throw invalidBackup('Modell ist ungültig.');
  }
  return trimmed;
}

function normalizeProfile(value) {
  if (value === null) {
    return null;
  }
  const profile = requireObject(value, 'Profil');
  return {
    sex: requireEnum(profile.sex, SEX_VALUES, 'Geschlecht'),
    ageYears: requireIntegerInRange(profile.ageYears, 1, 120, 'Alter'),
    heightCm: requireIntegerInRange(profile.heightCm, 50, 250, 'Größe'),
    weightKg: requireFiniteInRange(profile.weightKg, 20, 400, 'Gewicht'),
    goalOffsetKcal: requireNullableIntegerInRange(
      profile.goalOffsetKcal,
      MIN_GOAL_OFFSET,
      MAX_GOAL_OFFSET,
      'Zielanpassung',
    ),
    updatedAt: requireTimestamp(profile.updatedAt, 'Profil-Zeitstempel'),
  };
}

function normalizeDays(values, profile, dayIds, dayDates) {
  return values.map((value) => {
    const day = requireObject(value, 'Tag');
    const id = requirePositiveId(day.id, 'Tages-ID');
    if (dayIds.has(id)) {
      throw invalidBackup('Tages-IDs sind nicht eindeutig.');
    }
    dayIds.add(id);

    const dayDate = requireDateKey(day.dayDate, 'Tagesdatum');
    if (dayDates.has(dayDate)) {
      throw invalidBackup('Tagesdaten sind nicht eindeutig.');
    }
    dayDates.add(dayDate);

    if (day.profileId !== 1) {
      throw invalidBackup('Tages-Profilzuordnung ist ungültig.');
    }
    if (profile === null) {
      throw invalidBackup('Tage ohne Profil sind ungültig.');
    }

    return {
      id,
      dayDate,
      profileId: 1,
      snapshotSex: requireEnum(day.snapshotSex, SEX_VALUES, 'Snapshot-Geschlecht'),
      snapshotAgeYears: requireIntegerInRange(day.snapshotAgeYears, 1, 120, 'Snapshot-Alter'),
      snapshotHeightCm: requireIntegerInRange(day.snapshotHeightCm, 50, 250, 'Snapshot-Größe'),
      snapshotWeightKg: requireFiniteInRange(day.snapshotWeightKg, 20, 400, 'Snapshot-Gewicht'),
      restingEnergyKcal: requireIntegerInRange(
        day.restingEnergyKcal,
        0,
        Number.MAX_SAFE_INTEGER,
        'Grundumsatz',
      ),
      goalOffsetKcal: requireNullableIntegerInRange(
        day.goalOffsetKcal,
        MIN_GOAL_OFFSET,
        MAX_GOAL_OFFSET,
        'Tages-Zielanpassung',
      ),
      createdAt: requireTimestamp(day.createdAt, 'Tag-Erstellung'),
      updatedAt: requireTimestamp(day.updatedAt, 'Tag-Aktualisierung'),
    };
  });
}

function normalizeEntries(values, dayIds, label) {
  const ids = new Set();
  return values.map((value) => {
    const entry = requireObject(value, label);
    const id = requirePositiveId(entry.id, `${label}-ID`);
    if (ids.has(id)) {
      throw invalidBackup(`${label}-IDs sind nicht eindeutig.`);
    }
    ids.add(id);

    const dayId = requirePositiveId(entry.dayId, `${label}-Tageszuordnung`);
    if (!dayIds.has(dayId)) {
      throw invalidBackup(`${label}-Tageszuordnung ist ungültig.`);
    }

    return {
      id,
      dayId,
      description: requireText(entry.description, MAX_DESCRIPTION_LENGTH, `${label}-Beschreibung`),
      kcal: requireIntegerInRange(entry.kcal, 0, MAX_KCAL, `${label}-Kalorien`),
      source: requireEnum(entry.source, ENTRY_SOURCES, `${label}-Quelle`),
      createdAt: requireTimestamp(entry.createdAt, `${label}-Erstellung`),
      updatedAt: requireTimestamp(entry.updatedAt, `${label}-Aktualisierung`),
    };
  });
}

function normalizeChatMessages(values, messageIds) {
  return values.map((value) => {
    const message = requireObject(value, 'Chat-Nachricht');
    const id = requirePositiveId(message.id, 'Chat-Nachrichten-ID');
    if (messageIds.has(id)) {
      throw invalidBackup('Chat-Nachrichten-IDs sind nicht eindeutig.');
    }
    messageIds.add(id);

    return {
      id,
      role: requireEnum(message.role, MESSAGE_ROLES, 'Chat-Rolle'),
      content: requireText(message.content, MAX_CHAT_CONTENT_LENGTH, 'Chat-Inhalt'),
      createdAt: requireTimestamp(message.createdAt, 'Chat-Erstellung'),
    };
  });
}

function normalizeChatTurns(values, messageIds, turnIds) {
  const usedUserMessages = new Set();
  const usedAssistantMessages = new Set();

  return values.map((value) => {
    const turn = requireObject(value, 'Chat-Durchlauf');
    const id = requirePositiveId(turn.id, 'Chat-Durchlauf-ID');
    if (turnIds.has(id)) {
      throw invalidBackup('Chat-Durchlauf-IDs sind nicht eindeutig.');
    }
    turnIds.add(id);

    const userMessageId = requireNullableReference(
      turn.userMessageId,
      'Chat-Durchlauf-Nutzernachricht',
    );
    if (userMessageId !== null) {
      if (!messageIds.has(userMessageId)) {
        throw invalidBackup('Chat-Durchlauf-Nutzernachricht ist ungültig.');
      }
      if (usedUserMessages.has(userMessageId)) {
        throw invalidBackup('Chat-Durchlauf-Nutzernachrichten sind nicht eindeutig.');
      }
      usedUserMessages.add(userMessageId);
    }

    const assistantMessageId = requireNullableReference(
      turn.assistantMessageId,
      'Chat-Durchlauf-Assistenznachricht',
    );
    if (assistantMessageId !== null) {
      if (!messageIds.has(assistantMessageId)) {
        throw invalidBackup('Chat-Durchlauf-Assistenznachricht ist ungültig.');
      }
      if (usedAssistantMessages.has(assistantMessageId)) {
        throw invalidBackup('Chat-Durchlauf-Assistenznachrichten sind nicht eindeutig.');
      }
      usedAssistantMessages.add(assistantMessageId);
    }

    return {
      id,
      userMessageId,
      assistantMessageId,
      targetDate: requireDateKey(turn.targetDate, 'Chat-Zieldatum'),
      status: requireEnum(turn.status, TURN_STATUSES, 'Chat-Status'),
      errorKind:
        turn.errorKind === null
          ? null
          : requireEnum(turn.errorKind, ERROR_KINDS, 'Chat-Fehlertyp'),
      errorStatus: requireNullableInteger(turn.errorStatus, 'Chat-Fehlerstatus'),
      createdAt: requireTimestamp(turn.createdAt, 'Chat-Erstellung'),
      updatedAt: requireTimestamp(turn.updatedAt, 'Chat-Aktualisierung'),
    };
  });
}

function normalizeFoodProposals(values, turnIds, proposalIds) {
  const usedTurns = new Set();

  return values.map((value) => {
    const proposal = requireObject(value, 'Vorschlag');
    const id = requirePositiveId(proposal.id, 'Vorschlags-ID');
    if (proposalIds.has(id)) {
      throw invalidBackup('Vorschlags-IDs sind nicht eindeutig.');
    }
    proposalIds.add(id);

    const turnId = requirePositiveId(proposal.turnId, 'Vorschlags-Durchlaufzuordnung');
    if (!turnIds.has(turnId)) {
      throw invalidBackup('Vorschlags-Durchlaufzuordnung ist ungültig.');
    }
    if (usedTurns.has(turnId)) {
      throw invalidBackup('Vorschlags-Durchlaufzuordnungen sind nicht eindeutig.');
    }
    usedTurns.add(turnId);

    return {
      id,
      turnId,
      status: requireEnum(proposal.status, PROPOSAL_STATUSES, 'Vorschlagsstatus'),
      createdAt: requireTimestamp(proposal.createdAt, 'Vorschlags-Erstellung'),
      resolvedAt: requireNullableTimestamp(proposal.resolvedAt, 'Vorschlags-Auflösung'),
    };
  });
}

function normalizeProposalItems(values, proposalIds) {
  const ids = new Set();
  const positions = new Set();

  return values.map((value) => {
    const item = requireObject(value, 'Vorschlagseintrag');
    const id = requirePositiveId(item.id, 'Vorschlagseintrag-ID');
    if (ids.has(id)) {
      throw invalidBackup('Vorschlagseintrag-IDs sind nicht eindeutig.');
    }
    ids.add(id);

    const proposalId = requirePositiveId(
      item.proposalId,
      'Vorschlagseintrag-Zuordnung',
    );
    if (!proposalIds.has(proposalId)) {
      throw invalidBackup('Vorschlagseintrag-Zuordnung ist ungültig.');
    }

    const position = requireIntegerInRange(
      item.position,
      0,
      Number.MAX_SAFE_INTEGER,
      'Vorschlagseintrag-Position',
    );
    const positionKey = `${proposalId}:${position}`;
    if (positions.has(positionKey)) {
      throw invalidBackup('Vorschlagseintrag-Positionen sind nicht eindeutig.');
    }
    positions.add(positionKey);

    return {
      id,
      proposalId,
      kind: requireEnum(item.kind, ITEM_KINDS, 'Vorschlagseintrag-Art'),
      description: requireText(
        item.description,
        MAX_DESCRIPTION_LENGTH,
        'Vorschlagseintrag-Beschreibung',
      ),
      kcal: requireIntegerInRange(item.kcal, 0, MAX_KCAL, 'Vorschlagseintrag-Kalorien'),
      position,
    };
  });
}

function normalizeInferenceConfig(value) {
  const config = requireObject(value, 'KI-Konfiguration');
  return {
    baseUrl: normalizeBaseUrl(config.baseUrl),
    model: normalizeModel(config.model),
    updatedAt: requireTimestamp(config.updatedAt, 'KI-Konfiguration-Zeitstempel'),
  };
}

function normalizeAppSettings(value) {
  const settings = requireObject(value, 'App-Einstellungen');
  if (typeof settings.calorieRecommendationEnabled !== 'boolean') {
    throw invalidBackup('Kalorien-Empfehlung-Einstellung ist ungültig.');
  }
  return {
    calorieRecommendationEnabled: settings.calorieRecommendationEnabled,
    updatedAt: requireTimestamp(
      settings.updatedAt,
      'App-Einstellungen-Zeitstempel',
    ),
  };
}

function normalizeCalorieRecommendations(values, dayIds) {
  const seenDayIds = new Set();
  return values.map((value) => {
    const recommendation = requireObject(value, 'Kalorien-Empfehlung');
    const dayId = requirePositiveId(
      recommendation.dayId,
      'Empfehlungs-Tageszuordnung',
    );
    if (seenDayIds.has(dayId)) {
      throw invalidBackup('Empfehlungs-Tageszuordnungen sind nicht eindeutig.');
    }
    seenDayIds.add(dayId);
    if (!dayIds.has(dayId)) {
      throw invalidBackup('Empfehlungs-Tageszuordnung ist ungültig.');
    }

    return {
      dayId,
      mealDescription: requireText(
        recommendation.mealDescription,
        MAX_DESCRIPTION_LENGTH,
        'Empfehlungs-Mahlzeitbeschreibung',
      ),
      mealKcal: requireIntegerInRange(
        recommendation.mealKcal,
        0,
        MAX_KCAL,
        'Empfehlungs-Kalorien',
      ),
      recommendationText: requireText(
        recommendation.recommendationText,
        MAX_CALORIE_RECOMMENDATION_LENGTH,
        'Empfehlungs-Text',
      ),
      createdAt: requireTimestamp(
        recommendation.createdAt,
        'Empfehlungs-Erstellung',
      ),
      updatedAt: requireTimestamp(
        recommendation.updatedAt,
        'Empfehlungs-Aktualisierung',
      ),
    };
  });
}

function deepFreeze(value) {
  if (isObject(value) || Array.isArray(value)) {
    if (!Object.isFrozen(value)) {
      Object.freeze(value);
      for (const key of Object.keys(value)) {
        deepFreeze(value[key]);
      }
    }
  }
  return value;
}

export function validateBackupDocument(document, options = {}) {
  const { schemaVersion } = options;
  if (!isObject(document)) {
    throw invalidBackup('Sicherungsdokument ist ungültig.');
  }
  if (document.format !== BACKUP_FORMAT) {
    throw invalidBackup('Sicherungsformat ist ungültig.');
  }
  if (
    typeof document.formatVersion !== 'number' ||
    !Number.isSafeInteger(document.formatVersion)
  ) {
    throw invalidBackup('Formatversion ist ungültig.');
  }
  if (document.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw unsupportedBackupVersion(
      'Diese Sicherungsdatei wird von dieser App-Version nicht unterstützt.',
    );
  }

  if (
    schemaVersion !== undefined &&
    (typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion))
  ) {
    throw invalidBackup('Schema-Version ist ungültig.');
  }
  const expectedSchemaVersion = schemaVersion ?? 3;
  const rawSchemaVersion = document.schemaVersion;
  if (
    rawSchemaVersion === undefined ||
    rawSchemaVersion === null ||
    typeof rawSchemaVersion === 'object' ||
    typeof rawSchemaVersion === 'boolean'
  ) {
    throw invalidBackup('Schema-Version ist ungültig.');
  }
  const supportedSchemaVersions =
    expectedSchemaVersion === 3 ? [2, 3] : [expectedSchemaVersion];
  if (!supportedSchemaVersions.includes(rawSchemaVersion)) {
    throw unsupportedBackupVersion(
      'Diese Sicherungsdatei wird von dieser App-Version nicht unterstützt.',
    );
  }

  const exportedAt = requireTimestamp(document.exportedAt, 'Export-Zeitstempel');
  const data = requireObject(document.data, 'Sicherungsdaten');

  const profile = normalizeProfile(data.profile);
  const days = normalizeDays(
    requireArray(data, 'days', 'Tage'),
    profile,
    new Set(),
    new Set(),
  );

  const dayIds = new Set(days.map((day) => day.id));
  const foodEntries = normalizeEntries(
    requireArray(data, 'foodEntries', 'Essenseinträge'),
    dayIds,
    'Essenseintrag',
  );
  const movementEntries = normalizeEntries(
    requireArray(data, 'movementEntries', 'Bewegungseinträge'),
    dayIds,
    'Bewegungseintrag',
  );

  const messageIds = new Set();
  const chatMessages = normalizeChatMessages(
    requireArray(data, 'chatMessages', 'Chat-Nachrichten'),
    messageIds,
  );

  const turnIds = new Set();
  const chatTurns = normalizeChatTurns(
    requireArray(data, 'chatTurns', 'Chat-Durchläufe'),
    messageIds,
    turnIds,
  );

  const proposalIds = new Set();
  const foodProposals = normalizeFoodProposals(
    requireArray(data, 'foodProposals', 'Vorschläge'),
    turnIds,
    proposalIds,
  );

  const proposalItems = normalizeProposalItems(
    requireArray(data, 'proposalItems', 'Vorschlagseinträge'),
    proposalIds,
  );

  const inferenceConfig = normalizeInferenceConfig(data.inferenceConfig);

  let appSettings;
  let calorieRecommendations;
  if (rawSchemaVersion === 3) {
    appSettings = normalizeAppSettings(data.appSettings);
    calorieRecommendations = normalizeCalorieRecommendations(
      requireArray(data, 'calorieRecommendations', 'Kalorien-Empfehlungen'),
      dayIds,
    );
  } else {
    appSettings = {
      calorieRecommendationEnabled: false,
      updatedAt: exportedAt,
    };
    calorieRecommendations = [];
  }

  return deepFreeze({
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: rawSchemaVersion,
    exportedAt,
    data: {
      profile,
      days,
      foodEntries,
      movementEntries,
      chatMessages,
      chatTurns,
      foodProposals,
      proposalItems,
      inferenceConfig,
      appSettings,
      calorieRecommendations,
    },
  });
}

export function buildBackupEnvelope({ data, exportedAt, schemaVersion } = {}) {
  return validateBackupDocument(
    {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      schemaVersion,
      exportedAt: toIsoTimestamp(exportedAt),
      data,
    },
    { schemaVersion },
  );
}

export default validateBackupDocument;
