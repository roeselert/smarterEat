import { InferenceConfig } from '../entity/inference-config.js';

function invalidModelError() {
  const error = new Error('Bitte gib ein Modell an.');
  error.code = 'INVALID_MODEL';
  return error;
}

export function createProviderConfiguration({ db } = {}) {
  if (!db) {
    throw new TypeError('db ist erforderlich');
  }

  async function ensureRow() {
    let row = await db.one('SELECT * FROM inference_config WHERE id = $1', [1]);
    if (!row) {
      await db.query(
        `
        INSERT INTO inference_config (id, model)
        VALUES (1, $1)
        ON CONFLICT (id) DO NOTHING
        `,
        [''],
      );
      row = await db.one('SELECT * FROM inference_config WHERE id = $1', [1]);
    }
    return row;
  }

  async function getConfiguration() {
    const row = await ensureRow();
    return InferenceConfig.fromRow(row);
  }

  async function getForDisplay() {
    const config = await getConfiguration();
    return { model: config.model };
  }

  async function saveConfiguration({ model } = {}) {
    const candidate = new InferenceConfig({ model });
    if (candidate.model.length === 0) {
      throw invalidModelError();
    }
    await ensureRow();
    const row = await db.one(
      `
      UPDATE inference_config
      SET model = $1, updated_at = now()
      WHERE id = 1
      RETURNING *
      `,
      [candidate.model],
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
