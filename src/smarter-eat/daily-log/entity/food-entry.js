function entryError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function parseEntryDescription(value) {
  if (typeof value !== 'string') {
    throw entryError('INVALID_DESCRIPTION', 'Ungültige Beschreibung.');
  }
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 200) {
    throw entryError('INVALID_DESCRIPTION', 'Ungültige Beschreibung.');
  }
  return trimmed;
}

export function parseEntryKcal(value) {
  let parsed;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || !/^[+-]?\d+$/.test(trimmed)) {
      throw entryError('INVALID_KCAL', 'Ungültige Kalorienangabe.');
    }
    parsed = Number.parseInt(trimmed, 10);
  } else {
    throw entryError('INVALID_KCAL', 'Ungültige Kalorienangabe.');
  }
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 20000) {
    throw entryError('INVALID_KCAL', 'Ungültige Kalorienangabe.');
  }
  return parsed;
}

export function parseEntrySource(value) {
  if (value !== 'ai' && value !== 'manual') {
    throw entryError('INVALID_SOURCE', 'Ungültige Quelle des Eintrags.');
  }
  return value;
}

export function normalizeEntryInput(input = {}) {
  return {
    description: parseEntryDescription(input.description),
    kcal: parseEntryKcal(input.kcal),
    source: parseEntrySource(input.source),
  };
}

export function normalizeEntryUpdate(input = {}) {
  return {
    description: parseEntryDescription(input.description),
    kcal: parseEntryKcal(input.kcal),
  };
}

function normalizeId(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return Number(value);
}

export class FoodEntry {
  constructor({
    id = null,
    dayId = null,
    description,
    kcal,
    source,
    createdAt = null,
    updatedAt = null,
  } = {}) {
    const normalized = normalizeEntryInput({ description, kcal, source });
    this.id = normalizeId(id);
    this.dayId = normalizeId(dayId);
    this.description = normalized.description;
    this.kcal = normalized.kcal;
    this.source = normalized.source;
    this.createdAt = createdAt;
    this.updatedAt = updatedAt;
    Object.freeze(this);
  }

  static fromRow(row) {
    return new FoodEntry({
      id: row.id,
      dayId: row.day_id,
      description: row.description,
      kcal: row.kcal,
      source: row.source,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }
}

export default FoodEntry;
