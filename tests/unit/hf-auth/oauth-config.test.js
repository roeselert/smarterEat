import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCOPES,
  OAUTH_ENDPOINTS,
  REQUIRED_SCOPE,
  resolveOAuthConfig,
} from '../../../src/smarter-eat/hf-auth/entity/oauth-config.js';
import { AuthError } from '../../../src/smarter-eat/hf-auth/entity/auth-error.js';

function capture(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

describe('hf-auth oauth-config entity (FR-2, NFR-1)', () => {
  it('exposes the fixed OAuth endpoints and required scope', () => {
    expect(OAUTH_ENDPOINTS).toEqual({
      authorize: 'https://huggingface.co/oauth/authorize',
      token: 'https://huggingface.co/oauth/token',
      userinfo: 'https://huggingface.co/oauth/userinfo',
      revoke: 'https://huggingface.co/oauth/revoke',
    });
    expect(Object.isFrozen(OAUTH_ENDPOINTS)).toBe(true);
    expect(REQUIRED_SCOPE).toBe('inference-api');
    expect(DEFAULT_SCOPES).toEqual(['openid', 'profile', 'inference-api']);
  });

  it('rejects missing variables and missing/blank client id with config_missing', () => {
    for (const variables of [null, undefined, 'string', {}, { OAUTH_CLIENT_ID: '' }, { OAUTH_CLIENT_ID: '   ' }, { OAUTH_CLIENT_ID: 42 }]) {
      const error = capture(() => resolveOAuthConfig(variables));
      expect(error).toBeInstanceOf(AuthError);
      expect(error.kind).toBe('config_missing');
      expect(error.code).toBe('AUTH_CONFIG_MISSING');
      expect(error.message).toBe(
        'Die Hugging-Face-Anmeldung ist in dieser Umgebung nicht konfiguriert.',
      );
    }
  });

  it('uses fallback scopes when OAUTH_SCOPES is absent', () => {
    const config = resolveOAuthConfig({ OAUTH_CLIENT_ID: ' client-123 ' });
    expect(config.clientId).toBe('client-123');
    expect(config.scopes).toEqual(['openid', 'profile', 'inference-api']);
    expect(config.scope).toBe('openid profile inference-api');
    expect(config.endpoints).toEqual(OAUTH_ENDPOINTS);
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.scopes)).toBe(true);
  });

  it('normalizes string and array scopes, trims, deduplicates, and preserves order', () => {
    const fromString = resolveOAuthConfig({
      OAUTH_CLIENT_ID: 'client',
      OAUTH_SCOPES: '  openid   inference-api openid  profile ',
    });
    expect(fromString.scopes).toEqual(['openid', 'inference-api', 'profile']);
    expect(fromString.scope).toBe('openid inference-api profile');

    const fromArray = resolveOAuthConfig({
      OAUTH_CLIENT_ID: 'client',
      OAUTH_SCOPES: [' openid ', 'inference-api profile', '', 'profile', 'openid'],
    });
    expect(fromArray.scopes).toEqual(['openid', 'inference-api', 'profile']);
    expect(fromArray.scope).toBe('openid inference-api profile');
  });

  it('rejects scopes without inference-api with scope_missing', () => {
    for (const scopes of ['openid profile', ['openid', 'profile'], '', [], [42, null]]) {
      const error = capture(() =>
        resolveOAuthConfig({ OAUTH_CLIENT_ID: 'client', OAUTH_SCOPES: scopes }),
      );
      expect(error).toBeInstanceOf(AuthError);
      expect(error.kind).toBe('scope_missing');
      expect(error.code).toBe('AUTH_SCOPE_MISSING');
    }
  });

  it('rejects non-string/non-array scope values with config_missing', () => {
    for (const scopes of [42, {}, true]) {
      const error = capture(() =>
        resolveOAuthConfig({ OAUTH_CLIENT_ID: 'client', OAUTH_SCOPES: scopes }),
      );
      expect(error.kind).toBe('config_missing');
    }
  });

  it('never reads or exposes a client secret', () => {
    const config = resolveOAuthConfig({
      OAUTH_CLIENT_ID: 'public-client',
      OAUTH_SCOPES: 'inference-api',
      OAUTH_CLIENT_SECRET: 'do-not-use-secret',
    });
    expect(JSON.stringify(config)).not.toContain('do-not-use-secret');
    expect(Object.keys(config).sort()).toEqual(['clientId', 'endpoints', 'scope', 'scopes']);
    expect('clientSecret' in config).toBe(false);
  });
});
