import { normalizeEntryInput } from './food-entry.js';

function normalizeId(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return Number(value);
}

export class MovementEntry {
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
    return new MovementEntry({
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

export default MovementEntry;
