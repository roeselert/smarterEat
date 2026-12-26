import { DEFAULT_BASE_URL, InferenceConfig } from '../entity/inference-config.js';

export function createProviderConfiguration({ db } = {}) {
  if (!db) {
    throw new TypeError('db ist erforderlich');
  }

  async function ensureRow() {
    let row = await db.one('SELECT * FROM inference_config WHERE id = $1', [1]);
    if (!row) {
      row = await db.one(
        `
        INSERT INTO inference_config (id, base_url, api_token, model)
        VALUES (1, $1, '', '')
        ON CONFLICT (id) DO UPDATE SET base_url = inference_config.base_url
        RETURNING *
        `,
        [DEFAULT_BASE_URL],
      );
    }
    return row;
  }

  async function getConfiguration() {
    const row = await ensureRow();
    return InferenceConfig.fromRow(row);
  }

  async function getForDisplay() {
    const config = await getConfiguration();
    return {
      baseUrl: config.baseUrl,
      model: config.model,
      hasToken: config.apiToken.length > 0,
    };
  }

  async function saveConfiguration({ baseUrl, model, token, clearToken = false } = {}) {
    const current = await getConfiguration();
    const candidateModel = typeof model === 'string' ? model.trim() : '';
    if (candidateModel.length === 0) {
      const error = new Error('Bitte gib ein Modell an.');
      error.code = 'INVALID_MODEL';
      throw error;
    }

    let nextToken;
    if (clearToken === true) {
      nextToken = '';
    } else if (typeof token === 'string' && token.trim().length > 0) {
      nextToken = token;
    } else if (token === undefined || token === null || (typeof token === 'string' && token.trim() === '')) {
      nextToken = current.apiToken;
    } else {
      const error = new Error('Ungültiger Token.');
      error.code = 'INVALID_TOKEN';
      throw error;
    }

    const config = new InferenceConfig({
      baseUrl,
      apiToken: nextToken,
      model: candidateModel,
    });
    const row = await db.one(
      `
      UPDATE inference_config
      SET base_url = $1, api_token = $2, model = $3, updated_at = now()
      WHERE id = 1
      RETURNING *
      `,
      [config.baseUrl, config.apiToken, config.model],
    );
    return InferenceConfig.fromRow(row);
  }

  async function isConfigured() {
    const config = await getConfiguration();
    return config.isConfigured();
  }

  return {
    getConfiguration,
    getForDisplay,
    saveConfiguration,
    isConfigured,
  };
}

export default createProviderConfiguration;
