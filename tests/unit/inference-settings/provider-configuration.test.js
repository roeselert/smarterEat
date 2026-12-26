import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProviderConfiguration } from '../../../src/smarter-eat/inference-settings/control/provider-configuration.js';
import { DEFAULT_BASE_URL, InferenceConfig } from '../../../src/smarter-eat/inference-settings/entity/inference-config.js';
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

describe('provider-configuration control (FR-9, NFR-1, NFR-2)', () => {
  it('requires a db dependency', () => {
    expect(() => createProviderConfiguration({})).toThrow(TypeError);
  });

  it('loads the seeded default configuration', async () => {
    const config = await providerConfiguration.getConfiguration();
    expect(config).toBeInstanceOf(InferenceConfig);
    expect(config.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(config.apiToken).toBe('');
    expect(config.model).toBe('');
    expect(config.isConfigured()).toBe(false);
    expect(await providerConfiguration.getForDisplay()).toEqual({
      baseUrl: DEFAULT_BASE_URL,
      model: '',
      hasToken: false,
    });
    expect(await providerConfiguration.isConfigured()).toBe(false);
  });

  it('creates the default row if it is missing', async () => {
    await db.query('DELETE FROM inference_config');
    const config = await providerConfiguration.getConfiguration();
    expect(config.baseUrl).toBe(DEFAULT_BASE_URL);
    const rows = await db.many('SELECT * FROM inference_config');
    expect(rows).toHaveLength(1);
  });

  it('saves valid configuration, normalizes URL/model and reports configured', async () => {
    const saved = await providerConfiguration.saveConfiguration({
      baseUrl: '  https://example.test/v1///  ',
      model: '  my-model  ',
      token: '  secret-token  ',
    });
    expect(saved.baseUrl).toBe('https://example.test/v1');
    expect(saved.model).toBe('my-model');
    expect(saved.apiToken).toBe('secret-token');
    expect(saved.isConfigured()).toBe(true);
    expect(await providerConfiguration.isConfigured()).toBe(true);
    expect(await providerConfiguration.getForDisplay()).toEqual({
      baseUrl: 'https://example.test/v1',
      model: 'my-model',
      hasToken: true,
    });
    const row = await db.one('SELECT * FROM inference_config WHERE id = 1');
    expect(row.api_token).toBe('secret-token');
    expect(row.model).toBe('my-model');
  });

  it('preserves stored token on blank save and clears it when requested', async () => {
    await providerConfiguration.saveConfiguration({
      baseUrl: 'https://example.test/v1',
      model: 'model-a',
      token: 'token-1',
    });

    const preserved = await providerConfiguration.saveConfiguration({
      baseUrl: 'https://example.test/v2',
      model: 'model-b',
      token: '   ',
    });
    expect(preserved.apiToken).toBe('token-1');
    expect(preserved.baseUrl).toBe('https://example.test/v2');
    expect(preserved.model).toBe('model-b');

    const preservedUndefined = await providerConfiguration.saveConfiguration({
      baseUrl: 'https://example.test/v3',
      model: 'model-c',
    });
    expect(preservedUndefined.apiToken).toBe('token-1');

    const cleared = await providerConfiguration.saveConfiguration({
      baseUrl: 'https://example.test/v3',
      model: 'model-c',
      token: '',
      clearToken: true,
    });
    expect(cleared.apiToken).toBe('');
    expect(cleared.isConfigured()).toBe(false);
    expect(await providerConfiguration.isConfigured()).toBe(false);

    const clearedWins = await providerConfiguration.saveConfiguration({
      baseUrl: 'https://example.test/v3',
      model: 'model-c',
      token: 'should-not-stick',
      clearToken: true,
    });
    expect(clearedWins.apiToken).toBe('');
  });

  it('rejects invalid input without mutating stored config', async () => {
    await providerConfiguration.saveConfiguration({
      baseUrl: 'https://example.test/v1',
      model: 'model-a',
      token: 'token-1',
    });
    const cases = [
      [{ baseUrl: 'ftp://example.test/v1', model: 'm', token: 't' }, 'INVALID_BASE_URL'],
      [{ baseUrl: '', model: 'm', token: 't' }, 'INVALID_BASE_URL'],
      [{ baseUrl: 'https://example.test/v1', model: '   ', token: 't' }, 'INVALID_MODEL'],
      [{ baseUrl: 'https://example.test/v1', model: 'm'.repeat(201), token: 't' }, 'INVALID_MODEL'],
      [{ baseUrl: 'https://example.test/v1', model: 'm', token: 't'.repeat(4097) }, 'INVALID_TOKEN'],
      [{ baseUrl: 'https://example.test/v1', model: 'm', token: 123 }, 'INVALID_TOKEN'],
    ];
    for (const [input, code] of cases) {
      await expect(providerConfiguration.saveConfiguration(input)).rejects.toMatchObject({ code });
    }
    const display = await providerConfiguration.getForDisplay();
    expect(display).toEqual({
      baseUrl: 'https://example.test/v1',
      model: 'model-a',
      hasToken: true,
    });
    expect((await providerConfiguration.getConfiguration()).apiToken).toBe('token-1');
  });

  it('stores SQL meta characters in model/token literally (NFR-2)', async () => {
    const evilModel = `model'); DROP TABLE profile; -- 😀 "quoted"`;
    const evilToken = `token'; DELETE FROM inference_config; --`;
    const saved = await providerConfiguration.saveConfiguration({
      baseUrl: 'https://example.test/v1',
      model: evilModel,
      token: evilToken,
    });
    expect(saved.model).toBe(evilModel);
    expect(saved.apiToken).toBe(evilToken);
    // Tables still usable.
    await db.query(
      `INSERT INTO profile (id, sex, age_years, height_cm, weight_kg) VALUES (1, 'male', 30, 180, 80)`,
    );
    expect(await db.many('SELECT * FROM profile')).toHaveLength(1);
    expect(await db.many('SELECT * FROM inference_config')).toHaveLength(1);
  });
});
