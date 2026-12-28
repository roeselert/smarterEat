import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProviderConfiguration } from '../../../src/smarter-eat/inference-settings/control/provider-configuration.js';
import { InferenceConfig } from '../../../src/smarter-eat/inference-settings/entity/inference-config.js';
import { createTestDatabase } from '../../helpers/test-db.js';

let db;
let providerConfiguration;

beforeEach(async () => {
  db = await createTestDatabase();
  providerConfiguration = createProviderConfiguration({ db });
});

afterEach(async () => {
  await db.close();
});

describe('provider-configuration control (FR-11, NFR-1, NFR-2)', () => {
  it('requires a db dependency', () => {
    expect(() => createProviderConfiguration({})).toThrow(TypeError);
    expect(() => createProviderConfiguration()).toThrow(TypeError);
  });

  it('loads the seeded default model-only configuration', async () => {
    const config = await providerConfiguration.getConfiguration();
    expect(config).toBeInstanceOf(InferenceConfig);
    expect(config.model).toBe('');
    expect(config.isConfigured()).toBe(false);
    expect(await providerConfiguration.getForDisplay()).toEqual({ model: '' });
    expect(await providerConfiguration.isConfigured()).toBe(false);
  });

  it('creates the default row if it is missing', async () => {
    await db.query('DELETE FROM inference_config');
    const config = await providerConfiguration.getConfiguration();
    expect(config.model).toBe('');
    expect(config.isConfigured()).toBe(false);
    const rows = await db.many('SELECT * FROM inference_config');
    expect(rows).toHaveLength(1);
    expect(rows[0].model).toBe('');
    expect(await providerConfiguration.isConfigured()).toBe(false);
  });

  it('saves a normalized model and reports configured (FR-11)', async () => {
    const saved = await providerConfiguration.saveConfiguration({
      model: '  my-model  ',
    });
    expect(saved).toBeInstanceOf(InferenceConfig);
    expect(saved.model).toBe('my-model');
    expect(saved.isConfigured()).toBe(true);
    expect(await providerConfiguration.isConfigured()).toBe(true);
    expect(await providerConfiguration.getForDisplay()).toEqual({ model: 'my-model' });
    const row = await db.one('SELECT * FROM inference_config WHERE id = 1');
    expect(row.model).toBe('my-model');
    expect(Object.keys(row).sort()).toEqual(['id', 'model', 'updated_at']);
  });

  it('overwrites the previous model on a later save', async () => {
    await providerConfiguration.saveConfiguration({ model: 'model-a' });
    const updated = await providerConfiguration.saveConfiguration({ model: '  model-b  ' });
    expect(updated.model).toBe('model-b');
    expect((await providerConfiguration.getConfiguration()).model).toBe('model-b');
    expect(await db.many('SELECT * FROM inference_config')).toHaveLength(1);
  });

  it('rejects empty and overlong models without mutating stored config (FR-11)', async () => {
    await providerConfiguration.saveConfiguration({ model: 'model-a' });
    const cases = [
      [{ model: '' }, 'Bitte gib ein Modell an.'],
      [{ model: '   ' }, 'Bitte gib ein Modell an.'],
      [{ model: undefined }, 'Bitte gib ein Modell an.'],
      [{ model: 'm'.repeat(201) }, 'Ungültiges Modell.'],
      [{ model: 123 }, 'Ungültiges Modell.'],
    ];
    for (const [input, message] of cases) {
      await expect(providerConfiguration.saveConfiguration(input)).rejects.toMatchObject({
        code: 'INVALID_MODEL',
        message,
      });
    }
    await expect(providerConfiguration.saveConfiguration()).rejects.toMatchObject({
      code: 'INVALID_MODEL',
    });
    expect(await providerConfiguration.getForDisplay()).toEqual({ model: 'model-a' });
    expect((await providerConfiguration.getConfiguration()).model).toBe('model-a');
  });

  it('stores SQL meta characters in the model literally (NFR-2)', async () => {
    const evilModel = `model'); DROP TABLE profile; -- 😀 "quoted"`;
    const saved = await providerConfiguration.saveConfiguration({ model: evilModel });
    expect(saved.model).toBe(evilModel);
    // Tables still usable.
    await db.query(
      `INSERT INTO profile (id, sex, age_years, height_cm, weight_kg) VALUES (1, 'male', 30, 180, 80)`,
    );
    expect(await db.many('SELECT * FROM profile')).toHaveLength(1);
    const rows = await db.many('SELECT * FROM inference_config');
    expect(rows).toHaveLength(1);
    expect(rows[0].model).toBe(evilModel);
  });

  it('persists only the model across a new control instance on the same database', async () => {
    await providerConfiguration.saveConfiguration({ model: 'persisted-model' });
    const second = createProviderConfiguration({ db });
    expect(await second.getForDisplay()).toEqual({ model: 'persisted-model' });
    expect(await second.isConfigured()).toBe(true);
  });
});
