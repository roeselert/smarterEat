export const MAX_RECOMMENDATION_TEXT_LENGTH = 500;
export const MAX_MEAL_DESCRIPTION_LENGTH = 200;
export const MAX_MEAL_KCAL = 20000;

function recommendationError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function validateRecommendationText(value) {
  if (typeof value !== 'string') {
    throw recommendationError(
      'INVALID_RECOMMENDATION_TEXT',
      'Ungültige Empfehlung.',
    );
  }
  const trimmed = value.trim();
  if (
    trimmed.length < 1 ||
    trimmed.length > MAX_RECOMMENDATION_TEXT_LENGTH
  ) {
    throw recommendationError(
      'INVALID_RECOMMENDATION_TEXT',
      'Ungültige Empfehlung.',
    );
  }
  return trimmed;
}

export class CalorieRecommendation {
  constructor({
    dayId,
    mealDescription,
    mealKcal,
    text,
    createdAt = null,
    updatedAt = null,
  } = {}) {
    const numericDayId = Number(dayId);
    if (!Number.isSafeInteger(numericDayId) || numericDayId < 1) {
      throw recommendationError(
        'INVALID_RECOMMENDATION',
        'Ungültige Tageszuordnung.',
      );
    }
    if (typeof mealDescription !== 'string') {
      throw recommendationError(
        'INVALID_RECOMMENDATION',
        'Ungültige Mahlzeitbeschreibung.',
      );
    }
    const trimmedDescription = mealDescription.trim();
    if (
      trimmedDescription.length < 1 ||
      trimmedDescription.length > MAX_MEAL_DESCRIPTION_LENGTH
    ) {
      throw recommendationError(
        'INVALID_RECOMMENDATION',
        'Ungültige Mahlzeitbeschreibung.',
      );
    }
    if (
      typeof mealKcal !== 'number' ||
      !Number.isInteger(mealKcal) ||
      mealKcal < 0 ||
      mealKcal > MAX_MEAL_KCAL
    ) {
      throw recommendationError(
        'INVALID_RECOMMENDATION',
        'Ungültige Kalorienangabe.',
      );
    }

    this.dayId = numericDayId;
    this.mealDescription = trimmedDescription;
    this.mealKcal = mealKcal;
    this.text = validateRecommendationText(text);
    this.createdAt = createdAt;
    this.updatedAt = updatedAt;
    Object.freeze(this);
  }

  matchesMeal({ description, kcal } = {}) {
    if (typeof description !== 'string') {
      return false;
    }
    if (this.mealDescription !== description.trim()) {
      return false;
    }
    return this.mealKcal === Number(kcal);
  }

  static fromRow(row) {
    return new CalorieRecommendation({
      dayId: row.day_id,
      mealDescription: row.meal_description,
      mealKcal: Number(row.meal_kcal),
      text: row.recommendation_text,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }
}

export default CalorieRecommendation;
