const MIN_GOAL_OFFSET = -5000;
const MAX_GOAL_OFFSET = 5000;

function goalOffsetError() {
  const error = new Error('Ungültige Zielanpassung.');
  error.code = 'INVALID_GOAL_OFFSET';
  return error;
}

function parseInteger(value) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw goalOffsetError();
    }
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') {
      return null;
    }
    if (!/^[+-]?\d+$/.test(trimmed)) {
      throw goalOffsetError();
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed)) {
      throw goalOffsetError();
    }
    return parsed;
  }
  throw goalOffsetError();
}

export class GoalOffset {
  constructor(kcal) {
    if (!Number.isInteger(kcal) || kcal < MIN_GOAL_OFFSET || kcal > MAX_GOAL_OFFSET) {
      throw goalOffsetError();
    }
    this.kcal = kcal === 0 ? 0 : kcal;
    Object.freeze(this);
  }

  static parse(value) {
    if (value === null || value === undefined) {
      return null;
    }
    const parsed = parseInteger(value);
    if (parsed === null) {
      return null;
    }
    if (parsed < MIN_GOAL_OFFSET || parsed > MAX_GOAL_OFFSET) {
      throw goalOffsetError();
    }
    return new GoalOffset(parsed);
  }

  static from(value) {
    return GoalOffset.parse(value);
  }

  get value() {
    return this.kcal;
  }

  adjust(expenditureKcal) {
    if (typeof expenditureKcal !== 'number' || !Number.isFinite(expenditureKcal)) {
      throw new TypeError('expenditureKcal muss eine Zahl sein');
    }
    return expenditureKcal + this.kcal;
  }
}

export const GOAL_OFFSET_MIN = MIN_GOAL_OFFSET;
export const GOAL_OFFSET_MAX = MAX_GOAL_OFFSET;

export default GoalOffset;
