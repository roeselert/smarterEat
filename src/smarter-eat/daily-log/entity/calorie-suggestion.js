export const HIGH_CALORIE_MEAL_KCAL = 500;

export function isHighCalorieMeal(entry) {
  return (
    Boolean(entry) &&
    typeof entry.kcal === 'number' &&
    Number.isFinite(entry.kcal) &&
    entry.kcal >= HIGH_CALORIE_MEAL_KCAL
  );
}

export function selectQualifyingMeal(day) {
  const foodEntries = Array.isArray(day?.foodEntries) ? day.foodEntries : [];
  const highCalorieEntries = foodEntries.filter(isHighCalorieMeal);
  if (highCalorieEntries.length === 0) {
    return null;
  }

  const meal = highCalorieEntries.reduce((highest, entry) =>
    entry.kcal > highest.kcal ? entry : highest,
  );
  return {
    description: meal.description,
    kcal: meal.kcal,
  };
}

export default selectQualifyingMeal;
