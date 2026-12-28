import { describe, expect, it } from 'vitest';
import {
  AUTH_ERROR_CODES,
  AUTH_ERROR_MESSAGES,
  AuthError,
} from '../../../src/smarter-eat/hf-auth/entity/auth-error.js';
import { AuthSession } from '../../../src/smarter-eat/hf-auth/entity/auth-session.js';
import { createSubKey } from '../../../src/smarter-eat/hf-auth/control/pkce.js';

const SUB_KEY = 'a'.repeat(64);

function capture(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

function session(overrides = {}) {
  return new AuthSession({
    accessToken: 'secret-access-token',
    expiresAt: 2_000_000,
    scope: 'openid profile inference-api',
    user: { subKey: SUB_KEY, username: 'tester', displayName: 'Test User' },
    ...overrides,
  });
}

describe('AuthError entity (FR-2, NFR-8)', () => {
  it('maps known kinds to stable codes and safe German messages', () => {
    expect(AUTH_ERROR_CODES).toEqual({
      config_missing: 'AUTH_CONFIG_MISSING',
      state_mismatch: 'AUTH_STATE_MISMATCH',
      pending_missing: 'AUTH_PENDING_MISSING',
      pending_expired: 'AUTH_PENDING_EXPIRED',
      callback_denied: 'AUTH_CALLBACK_DENIED',
      exchange_failed: 'AUTH_EXCHANGE_FAILED',
      token_invalid: 'AUTH_TOKEN_INVALID',
      scope_missing: 'AUTH_SCOPE_MISSING',
      userinfo_failed: 'AUTH_USERINFO_FAILED',
      network: 'AUTH_NETWORK',
      expired: 'AUTH_EXPIRED',
      unauthorized: 'AUTH_UNAUTHORIZED',
      storage_unavailable: 'AUTH_STORAGE_UNAVAILABLE',
    });
    expect(AUTH_ERROR_MESSAGES.config_missing).toBe(
      'Die Hugging-Face-Anmeldung ist in dieser Umgebung nicht konfiguriert.',
    );
    expect(AUTH_ERROR_MESSAGES.callback_denied).toBe('Die Anmeldung wurde abgebrochen.');
    expect(AUTH_ERROR_MESSAGES.network).toBe('Die Anmeldung erfordert eine Internetverbindung.');
    expect(AUTH_ERROR_MESSAGES.expired).toBe(
      'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
    );
    expect(AUTH_ERROR_MESSAGES.unauthorized).toBe(
      'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.',
    );
    expect(AUTH_ERROR_MESSAGES.storage_unavailable).toBe(
      'Der Browser erlaubt keinen Sitzungsspeicher. Bitte passe die Browsereinstellungen an.',
    );

    for (const [kind, code] of Object.entries(AUTH_ERROR_CODES)) {
      const error = new AuthError(kind);
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('AuthError');
      expect(error.kind).toBe(kind);
      expect(error.code).toBe(code);
      expect(error.message.length).toBeGreaterThan(0);
      expect(error.status).toBeNull();
    }
  });

  it('uses the generic German message for unknown kinds and accepts safe options', () => {
    const unknown = new AuthError('weird');
    expect(unknown.kind).toBe('weird');
    expect(unknown.code).toBe('AUTH_FAILED');
    expect(unknown.message).toBe(
      'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
    );
    const custom = new AuthError('exchange_failed', {
      status: 500,
      code: 'CUSTOM',
      message: 'Eigene Meldung',
    });
    expect(custom.status).toBe(500);
    expect(custom.code).toBe('CUSTOM');
    expect(custom.message).toBe('Eigene Meldung');
    expect(new AuthError(null).kind).toBe('exchange_failed');
    expect(new AuthError('x', { status: Number.NaN }).status).toBeNull();
  });
});

describe('AuthSession entity (FR-2, FR-3, NFR-1)', () => {
  it('validates token, expiry and 64-hex sub key invariants', () => {
    for (const overrides of [
      { accessToken: '' },
      { accessToken: '   ' },
      { accessToken: 42 },
      { expiresAt: 0 },
      { expiresAt: -1 },
      { expiresAt: Number.NaN },
      { expiresAt: '2000' },
      { user: { subKey: 'abc' } },
      { user: { subKey: 'A'.repeat(64) } },
      { user: { subKey: `${'a'.repeat(63)}g` } },
      { user: null },
    ]) {
      const error = capture(() => session(overrides));
      expect(error, JSON.stringify(overrides)).toBeInstanceOf(AuthError);
    }
    const tokenError = capture(() => session({ accessToken: '' }));
    expect(tokenError.kind).toBe('token_invalid');
    const subError = capture(() => session({ user: { subKey: 'short' } }));
    expect(subError.kind).toBe('userinfo_failed');
  });

  it('allows optional username/displayName and freezes the session', () => {
    const minimal = new AuthSession({
      accessToken: 'token',
      expiresAt: 1000,
      user: { subKey: SUB_KEY },
    });
    expect(minimal.scope).toBe('');
    expect(minimal.user).toEqual({ subKey: SUB_KEY, username: '', displayName: '' });
    expect(Object.isFrozen(minimal)).toBe(true);
    expect(Object.isFrozen(minimal.user)).toBe(true);
    expect(() => {
      'use strict';
      minimal.accessToken = 'changed';
    }).toThrow(TypeError);
  });

  it('computes expiry and inference authorization', () => {
    const value = session({ expiresAt: 1000 });
    expect(value.isExpired(999)).toBe(false);
    expect(value.isExpired(1000)).toBe(true);
    expect(value.isExpired(1001)).toBe(true);
    expect(value.isAuthorizedForInference()).toBe(true);
    expect(session({ scope: 'openid profile' }).isAuthorizedForInference()).toBe(false);
    expect(session({ scope: '' }).isAuthorizedForInference()).toBe(false);
    expect(session({ scope: 'openid   inference-api  profile' }).isAuthorizedForInference()).toBe(true);
  });

  it('derives the per-user dataDir from the hashed sub key', async () => {
    const subKey = await createSubKey('user-a');
    const value = session({ user: { subKey } });
    expect(value.dataDir()).toBe(`idb://smarter-eat-user-${subKey}`);
    expect(value.dataDir()).not.toBe('idb://smarter-eat');
    expect(value.dataDir().startsWith('idb://smarter-eat-user-')).toBe(true);
  });

  it('serializes and restores without exposing any extra raw sub claim', () => {
    const value = session();
    const serialized = value.toJSON();
    expect(serialized).toEqual({
      accessToken: 'secret-access-token',
      expiresAt: 2_000_000,
      scope: 'openid profile inference-api',
      user: { subKey: SUB_KEY, username: 'tester', displayName: 'Test User' },
    });
    expect(JSON.stringify(serialized)).not.toContain('"sub":');
    const restored = AuthSession.fromJSON(serialized);
    expect(restored.toJSON()).toEqual(serialized);
    expect(capture(() => AuthSession.fromJSON(null)).kind).toBe('token_invalid');
    expect(capture(() => AuthSession.fromJSON({})).kind).toBe('token_invalid');
  });
});
