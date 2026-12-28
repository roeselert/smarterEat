import { GoalOffset } from '../../profile/entity/goal-offset.js';
import { ProfileSnapshot } from '../../profile/entity/profile-snapshot.js';
import { buildCalorieReductionSuggestion } from './calorie-suggestion.js';
import { classify } from './traffic-light.js';

export function isValidDateKey(value) {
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
  date.setHours(12, 0, 0, 0);
  date.setFullYear(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

export class Day {
  constructor({
    id = null,
    dateKey,
    profileId = 1,
    snapshot,
    goalOffsetKcal = null,
    foodEntries = [],
    movementEntries = [],
    createdAt = null,
    updatedAt = null,
  } = {}) {
    if (!isValidDateKey(dateKey)) {
      const error = new Error('Ungültiges Datum.');
      error.code = 'INVALID_DATE';
      throw error;
    }
    const snapshotValue =
      snapshot instanceof ProfileSnapshot
        ? snapshot
        : new ProfileSnapshot(snapshot ?? {});

    let parsedGoalOffset;
    try {
      const parsed = GoalOffset.parse(goalOffsetKcal);
      parsedGoalOffset = parsed ? parsed.kcal : null;
    } catch {
      const wrapped = new Error('Ungültige Zielanpassung.');
      wrapped.code = 'INVALID_GOAL_OFFSET';
      throw wrapped;
    }

    this.id = id === null || id === undefined ? null : Number(id);
    this.dateKey = dateKey;
    this.profileId = Number(profileId);
    this.snapshot = snapshotValue;
    this.goalOffsetKcal = parsedGoalOffset;
    this.foodEntries = Object.freeze([...foodEntries]);
    this.movementEntries = Object.freeze([...movementEntries]);
    this.createdAt = createdAt;
    this.updatedAt = updatedAt;
    Object.freeze(this);
  }

  intakeKcal() {
    return this.foodEntries.reduce((sum, entry) => sum + entry.kcal, 0);
  }

  movementKcal() {
    return this.movementEntries.reduce((sum, entry) => sum + entry.kcal, 0);
  }

  expenditureKcal() {
    return this.snapshot.restingEnergyKcal + this.movementKcal();
  }

  effectiveBudgetKcal() {
    return this.expenditureKcal() + (this.goalOffsetKcal ?? 0);
  }

  remainingKcal() {
    return this.effectiveBudgetKcal() - this.intakeKcal();
  }

  trafficLight() {
    return classify({
      effectiveBudgetKcal: this.effectiveBudgetKcal(),
      remainingKcal: this.remainingKcal(),
    });
  }

  calorieReductionSuggestion() {
    return buildCalorieReductionSuggestion(this);
  }

  hasEntries() {
    return this.foodEntries.length > 0 || this.movementEntries.length > 0;
  }

  static fromRow(row, foodEntries = [], movementEntries = []) {
    return new Day({
      id: row.id,
      dateKey: row.day_date,
      profileId: row.profile_id,
      snapshot: ProfileSnapshot.fromRow(row),
      goalOffsetKcal: row.goal_offset_kcal,
      foodEntries,
      movementEntries,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }
}

export default Day;
