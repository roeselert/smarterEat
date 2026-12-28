export const HIGH_CALORIE_MEAL_KCAL = 500;
export const CALORIE_REDUCTION_RATIO = 0.2;

export function isHighCalorieMeal(entry) {
  return (
    Boolean(entry) &&
    typeof entry.kcal === 'number' &&
    Number.isFinite(entry.kcal) &&
    entry.kcal >= HIGH_CALORIE_MEAL_KCAL
  );
}

export function buildCalorieReductionSuggestion(day) {
  const foodEntries = Array.isArray(day?.foodEntries) ? day.foodEntries : [];
  const highCalorieEntries = foodEntries.filter(isHighCalorieMeal);
  if (highCalorieEntries.length === 0) {
    return null;
  }

  const meal = highCalorieEntries.reduce((highest, entry) =>
    entry.kcal > highest.kcal ? entry : highest,
  );
  const reductionKcal = Math.max(
    1,
    Math.round(meal.kcal * CALORIE_REDUCTION_RATIO),
  );
  const reducedKcal = meal.kcal - reductionKcal;
  const reductionPercent = Math.round(CALORIE_REDUCTION_RATIO * 100);

  return {
    entryId: meal.id ?? null,
    description: meal.description,
    kcal: meal.kcal,
    reductionKcal,
    reducedKcal,
    message:
      `Nächstes Mal: Bei „${meal.description}“ eine kleinere Portion ` +
      `oder eine kalorienärmere Alternative wählen und so rund ${reductionKcal} kcal ` +
      `(${reductionPercent} % der Kalorien) einsparen – das sind noch etwa ${reducedKcal} kcal.`,
  };
}

export default buildCalorieReductionSuggestion;
