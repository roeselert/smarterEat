export const INFERENCE_BASE_URL = 'https://router.huggingface.co/v1';
export const INFERENCE_CHAT_COMPLETIONS_URL = `${INFERENCE_BASE_URL}/chat/completions`;

const MAX_MODEL_LENGTH = 200;

function configError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function normalizeModel(value) {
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

export class InferenceConfig {
  constructor({ model = '', updatedAt = null } = {}) {
    this.model = normalizeModel(model);
    this.updatedAt = updatedAt;
    Object.freeze(this);
  }

  static default() {
    return new InferenceConfig({ model: '' });
  }

  static fromRow(row) {
    return new InferenceConfig({
      model: row?.model,
      updatedAt: row?.updated_at ?? null,
    });
  }

  isConfigured() {
    return this.model.length > 0;
  }

  chatCompletionsUrl() {
    return INFERENCE_CHAT_COMPLETIONS_URL;
  }
}

export const INFERENCE_CONFIG_LIMITS = Object.freeze({
  maxModelLength: MAX_MODEL_LENGTH,
});

export default InferenceConfig;
