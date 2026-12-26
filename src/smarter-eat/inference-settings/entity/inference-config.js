export const DEFAULT_BASE_URL = 'https://router.huggingface.co/v1';

const MAX_BASE_URL_LENGTH = 2048;
const MAX_MODEL_LENGTH = 200;
const MAX_TOKEN_LENGTH = 4096;

function configError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function normalizeBaseUrl(value) {
  if (typeof value !== 'string') {
    throw configError('INVALID_BASE_URL', 'Ungültige Basis-URL.');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_BASE_URL_LENGTH) {
    throw configError('INVALID_BASE_URL', 'Ungültige Basis-URL.');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw configError('INVALID_BASE_URL', 'Ungültige Basis-URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw configError('INVALID_BASE_URL', 'Ungültige Basis-URL.');
  }
  if (!parsed.hostname) {
    throw configError('INVALID_BASE_URL', 'Ungültige Basis-URL.');
  }
  const normalized = trimmed.replace(/\/+$/, '');
  if (normalized.length === 0 || normalized.length > MAX_BASE_URL_LENGTH) {
    throw configError('INVALID_BASE_URL', 'Ungültige Basis-URL.');
  }
  try {
    const normalizedUrl = new URL(normalized);
    if (normalizedUrl.protocol !== 'http:' && normalizedUrl.protocol !== 'https:') {
      throw configError('INVALID_BASE_URL', 'Ungültige Basis-URL.');
    }
  } catch (error) {
    if (error?.code === 'INVALID_BASE_URL') {
      throw error;
    }
    throw configError('INVALID_BASE_URL', 'Ungültige Basis-URL.');
  }
  return normalized;
}

function normalizeModel(value) {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value !== 'string') {
    throw configError('INVALID_MODEL', 'Ungültiges Modell.');
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_MODEL_LENGTH) {
    throw configError('INVALID_MODEL', 'Ungültiges Modell.');
  }
  return trimmed;
}

function normalizeToken(value) {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value !== 'string') {
    throw configError('INVALID_TOKEN', 'Ungültiger Token.');
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_TOKEN_LENGTH) {
    throw configError('INVALID_TOKEN', 'Ungültiger Token.');
  }
  return trimmed;
}

export class InferenceConfig {
  constructor({
    baseUrl = DEFAULT_BASE_URL,
    apiToken = '',
    model = '',
    updatedAt = null,
  } = {}) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.apiToken = normalizeToken(apiToken);
    this.model = normalizeModel(model);
    this.updatedAt = updatedAt;
    Object.freeze(this);
  }

  static default() {
    return new InferenceConfig({
      baseUrl: DEFAULT_BASE_URL,
      apiToken: '',
      model: '',
    });
  }

  static fromRow(row) {
    return new InferenceConfig({
      baseUrl: row.base_url,
      apiToken: row.api_token,
      model: row.model,
      updatedAt: row.updated_at,
    });
  }

  isConfigured() {
    return this.baseUrl.length > 0 && this.apiToken.length > 0 && this.model.length > 0;
  }

  chatCompletionsUrl() {
    return `${this.baseUrl}/chat/completions`;
  }
}

export const INFERENCE_CONFIG_LIMITS = Object.freeze({
  maxBaseUrlLength: MAX_BASE_URL_LENGTH,
  maxModelLength: MAX_MODEL_LENGTH,
  maxTokenLength: MAX_TOKEN_LENGTH,
});

export default InferenceConfig;
