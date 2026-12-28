import { describe, expect, it } from 'vitest';
import {
  INFERENCE_BASE_URL,
  INFERENCE_CHAT_COMPLETIONS_URL,
  INFERENCE_CONFIG_LIMITS,
  InferenceConfig,
  normalizeModel,
} from '../../../src/smarter-eat/inference-settings/entity/inference-config.js';

function expectCode(fn, code) {
  let caught;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught, `erwartete Fehlercode ${code}`).toBeTruthy();
  expect(caught.code).toBe(code);
  return caught;
}

describe('InferenceConfig entity (FR-11, NFR-1)', () => {
  it('exposes the fixed Hugging Face Router URL and an empty model by default', () => {
    expect(INFERENCE_BASE_URL).toBe('https://router.huggingface.co/v1');
    expect(INFERENCE_CHAT_COMPLETIONS_URL).toBe(
      'https://router.huggingface.co/v1/chat/completions',
    );
    const config = InferenceConfig.default();
    expect(config.model).toBe('');
    expect(config.isConfigured()).toBe(false);
    expect(config.chatCompletionsUrl()).toBe(INFERENCE_CHAT_COMPLETIONS_URL);
    expect(config.updatedAt).toBeNull();
    expect(() => new InferenceConfig()).not.toThrow();
  });

  it('keeps only model and updatedAt fields (no baseUrl/apiToken in the contract)', () => {
    const config = new InferenceConfig({ model: '  test-model  ' });
    expect(config.model).toBe('test-model');
    expect(Object.keys(config).sort()).toEqual(['model', 'updatedAt']);
    expect('baseUrl' in config).toBe(false);
    expect('apiToken' in config).toBe(false);
    expect(config.isConfigured()).toBe(true);
  });

  it('normalizes model by trimming and enforces the 200 character maximum (FR-11)', () => {
    expect(normalizeModel(undefined)).toBe('');
    expect(normalizeModel(null)).toBe('');
    expect(normalizeModel('')).toBe('');
    expect(normalizeModel('   ')).toBe('');
    expect(normalizeModel('  test-model  ')).toBe('test-model');
    expect(INFERENCE_CONFIG_LIMITS.maxModelLength).toBe(200);
    const maxModel = 'm'.repeat(200);
    expect(new InferenceConfig({ model: maxModel }).model).toBe(maxModel);
    expect(normalizeModel(`  ${maxModel}  `)).toBe(maxModel);

    expectCode(() => normalizeModel(12), 'INVALID_MODEL');
    expectCode(() => normalizeModel({}), 'INVALID_MODEL');
    expectCode(() => normalizeModel('m'.repeat(201)), 'INVALID_MODEL');
    expectCode(() => new InferenceConfig({ model: 12 }), 'INVALID_MODEL');
    expectCode(() => new InferenceConfig({ model: 'm'.repeat(201) }), 'INVALID_MODEL');
  });

  it('is configured only when the model is non-empty (FR-11)', () => {
    expect(new InferenceConfig({ model: 'model-x' }).isConfigured()).toBe(true);
    expect(new InferenceConfig({ model: '' }).isConfigured()).toBe(false);
    expect(new InferenceConfig({ model: '   ' }).isConfigured()).toBe(false);
    expect(InferenceConfig.default().isConfigured()).toBe(false);
  });

  it('hydrates from a model-only database row, ignores legacy columns, and is immutable', () => {
    const config = InferenceConfig.fromRow({
      id: 1,
      model: '  model-y  ',
      updated_at: new Date('2026-01-01T00:00:00Z'),
      base_url: 'https://legacy.example.test/v1',
      api_token: 'legacy-secret',
    });
    expect(config.model).toBe('model-y');
    expect(config.updatedAt).toEqual(new Date('2026-01-01T00:00:00Z'));
    expect(config.isConfigured()).toBe(true);
    expect('baseUrl' in config).toBe(false);
    expect('apiToken' in config).toBe(false);
    expect(config.chatCompletionsUrl()).toBe(
      'https://router.huggingface.co/v1/chat/completions',
    );
    expect(Object.isFrozen(config)).toBe(true);
    expect(() => {
      'use strict';
      config.model = 'changed';
    }).toThrow(TypeError);
  });

  it('always returns the fixed chat completions URL', () => {
    for (const model of ['', 'model-a', 'org/model:b ase']) {
      const config = new InferenceConfig({ model });
      expect(config.chatCompletionsUrl()).toBe(
        'https://router.huggingface.co/v1/chat/completions',
      );
    }
  });
});
