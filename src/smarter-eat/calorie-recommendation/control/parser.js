import { validateRecommendationText } from '../entity/calorie-recommendation.js';

function invalidResponse() {
  const error = new Error('Ungültige Empfehlungsantwort.');
  error.code = 'INVALID_RECOMMENDATION_RESPONSE';
  return error;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseRecommendationContent(content) {
  if (typeof content !== 'string') {
    throw invalidResponse();
  }
  let text = content.trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```[A-Za-z0-9_-]*\s*\n?/, '');
    text = text.replace(/\n?```\s*$/, '');
    text = text.trim();
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalidResponse();
  }
  if (!isPlainObject(parsed)) {
    throw invalidResponse();
  }
  const keys = Object.keys(parsed);
  if (keys.length !== 1 || keys[0] !== 'recommendation') {
    throw invalidResponse();
  }
  if (typeof parsed.recommendation !== 'string') {
    throw invalidResponse();
  }
  try {
    return validateRecommendationText(parsed.recommendation);
  } catch {
    throw invalidResponse();
  }
}

export default parseRecommendationContent;
