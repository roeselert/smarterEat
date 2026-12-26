import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BASE_URL,
  INFERENCE_CONFIG_LIMITS,
  InferenceConfig,
  normalizeBaseUrl,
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

describe('InferenceConfig (FR-9, NFR-1)', () => {
  it('uses Hugging Face Router as the default base URL and empty token/model', () => {
    expect(DEFAULT_BASE_URL).toBe('https://router.huggingface.co/v1');
    const config = InferenceConfig.default();
    expect(config.baseUrl).toBe('https://router.huggingface.co/v1');
    expect(config.apiToken).toBe('');
    expect(config.model).toBe('');
    expect(config.isConfigured()).toBe(false);
    expect(config.chatCompletionsUrl()).toBe(
      'https://router.huggingface.co/v1/chat/completions',
    );
    expect(() => new InferenceConfig()).not.toThrow();
  });

  it('normalizes base URLs by trimming and stripping trailing slashes', () => {
    expect(normalizeBaseUrl('https://router.huggingface.co/v1/')).toBe(
      'https://router.huggingface.co/v1',
    );
    expect(normalizeBaseUrl('  https://router.huggingface.co/v1///  ')).toBe(
      'https://router.huggingface.co/v1',
    );
    expect(normalizeBaseUrl('http://localhost:11434/v1/')).toBe('http://localhost:11434/v1');
    expect(normalizeBaseUrl('http://127.0.0.1:4173/smarter-eat/ai/v1/')).toBe(
      'http://127.0.0.1:4173/smarter-eat/ai/v1',
    );
    expect(normalizeBaseUrl('https://example.com')).toBe('https://example.com');
  });

  it('rejects empty, invalid, non-http(s) and overly long base URLs', () => {
    expectCode(() => normalizeBaseUrl(''), 'INVALID_BASE_URL');
    expectCode(() => normalizeBaseUrl('   '), 'INVALID_BASE_URL');
    expectCode(() => normalizeBaseUrl('not a url'), 'INVALID_BASE_URL');
    expectCode(() => normalizeBaseUrl('ftp://example.com/v1'), 'INVALID_BASE_URL');
    expectCode(() => normalizeBaseUrl('javascript:alert(1)'), 'INVALID_BASE_URL');
    expectCode(() => normalizeBaseUrl('file:///etc/passwd'), 'INVALID_BASE_URL');
    expectCode(() => normalizeBaseUrl(null), 'INVALID_BASE_URL');
    expectCode(() => normalizeBaseUrl(42), 'INVALID_BASE_URL');
    expectCode(() => normalizeBaseUrl('http://'), 'INVALID_BASE_URL');
    expectCode(
      () => normalizeBaseUrl(`https://example.com/${'a'.repeat(2049)}`),
      'INVALID_BASE_URL',
    );
    expect(INFERENCE_CONFIG_LIMITS.maxBaseUrlLength).toBe(2048);
  });

  it('trims model and token and enforces maximum lengths', () => {
    const config = new InferenceConfig({
      baseUrl: 'https://example.com/v1/',
      model: '  test-model  ',
      apiToken: '  token-123  ',
    });
    expect(config.baseUrl).toBe('https://example.com/v1');
    expect(config.model).toBe('test-model');
    expect(config.apiToken).toBe('token-123');
    expect(config.isConfigured()).toBe(true);
    expect(config.chatCompletionsUrl()).toBe('https://example.com/v1/chat/completions');
    expect(INFERENCE_CONFIG_LIMITS.maxModelLength).toBe(200);
    expect(INFERENCE_CONFIG_LIMITS.maxTokenLength).toBe(4096);

    expect(new InferenceConfig({ model: 'm'.repeat(200) }).model).toHaveLength(200);
    expect(new InferenceConfig({ apiToken: 't'.repeat(4096) }).apiToken).toHaveLength(4096);
    expectCode(() => new InferenceConfig({ model: 'm'.repeat(201) }), 'INVALID_MODEL');
    expectCode(() => new InferenceConfig({ apiToken: 't'.repeat(4097) }), 'INVALID_TOKEN');
    expectCode(() => new InferenceConfig({ model: 12 }), 'INVALID_MODEL');
    expectCode(() => new InferenceConfig({ apiToken: {} }), 'INVALID_TOKEN');
  });

  it('is configured only when base URL, model and token are all non-empty', () => {
    const base = { baseUrl: DEFAULT_BASE_URL, model: 'model-x', apiToken: 'token-x' };
    expect(new InferenceConfig(base).isConfigured()).toBe(true);
    expect(new InferenceConfig({ ...base, apiToken: '' }).isConfigured()).toBe(false);
    expect(new InferenceConfig({ ...base, model: '' }).isConfigured()).toBe(false);
    expect(new InferenceConfig({ baseUrl: DEFAULT_BASE_URL, model: 'm' }).isConfigured()).toBe(false);
    expectCode(() => new InferenceConfig({ baseUrl: '', model: 'm', apiToken: 't' }), 'INVALID_BASE_URL');
  });

  it('hydrates from a database row and is immutable', () => {
    const config = InferenceConfig.fromRow({
      base_url: 'https://example.com/v1/',
      api_token: 'secret',
      model: 'model-y',
      updated_at: new Date('2026-01-01T00:00:00Z'),
    });
    expect(config.baseUrl).toBe('https://example.com/v1');
    expect(config.apiToken).toBe('secret');
    expect(config.model).toBe('model-y');
    expect(config.isConfigured()).toBe(true);
    expect(Object.isFrozen(config)).toBe(true);
    expect(() => {
      'use strict';
      config.model = 'changed';
    }).toThrow(TypeError);
  });

  it('does not include the token in the chat completions URL', () => {
    const config = new InferenceConfig({
      baseUrl: 'https://example.com/v1',
      apiToken: 'secret-token',
      model: 'model',
    });
    expect(config.chatCompletionsUrl()).not.toContain('secret-token');
  });
});
