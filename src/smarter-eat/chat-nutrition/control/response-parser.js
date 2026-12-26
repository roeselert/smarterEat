import { InferenceError } from '../entity/inference-error.js';

function invalidResponse() {
  return new InferenceError('invalid_response');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertAllowedKeys(object, allowedKeys) {
  for (const key of Object.keys(object)) {
    if (!allowedKeys.includes(key)) {
      throw invalidResponse();
    }
  }
}

function validateMessage(value) {
  if (typeof value !== 'string') {
    throw invalidResponse();
  }
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 1000) {
    throw invalidResponse();
  }
  return trimmed;
}

function validateItem(item) {
  if (!isPlainObject(item)) {
    throw invalidResponse();
  }
  assertAllowedKeys(item, ['kind', 'description', 'kcal']);
  if (item.kind !== 'food' && item.kind !== 'movement') {
    throw invalidResponse();
  }
  if (typeof item.description !== 'string') {
    throw invalidResponse();
  }
  const description = item.description.trim();
  if (description.length < 1 || description.length > 200) {
    throw invalidResponse();
  }
  if (
    typeof item.kcal !== 'number' ||
    !Number.isInteger(item.kcal) ||
    item.kcal < 0 ||
    item.kcal > 20000
  ) {
    throw invalidResponse();
  }
  return {
    kind: item.kind,
    description,
    kcal: item.kcal,
  };
}

function validateParsedObject(value) {
  if (!isPlainObject(value)) {
    throw invalidResponse();
  }
  assertAllowedKeys(value, ['kind', 'message', 'items']);
  if (value.kind !== 'clarification' && value.kind !== 'proposal') {
    throw invalidResponse();
  }
  const message = validateMessage(value.message);

  if (value.kind === 'clarification') {
    if (value.items !== undefined) {
      if (!Array.isArray(value.items) || value.items.length !== 0) {
        throw invalidResponse();
      }
    }
    return { kind: 'clarification', message, items: [] };
  }

  if (!Array.isArray(value.items) || value.items.length < 1 || value.items.length > 50) {
    throw invalidResponse();
  }
  return {
    kind: 'proposal',
    message,
    items: value.items.map(validateItem),
  };
}

export function parseModelContent(content) {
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
  return validateParsedObject(parsed);
}

export function validateModelResponse(value) {
  if (typeof value === 'string') {
    return parseModelContent(value);
  }
  return validateParsedObject(value);
}

export const parseResponseContent = parseModelContent;
export const parseResponse = parseModelContent;
export const parseAssistantContent = parseModelContent;
export const parseInferenceResponse = parseModelContent;
