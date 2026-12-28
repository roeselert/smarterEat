import { describe, expect, it } from 'vitest';
import { AuthError } from '../../../src/smarter-eat/hf-auth/entity/auth-error.js';
import { AuthSession } from '../../../src/smarter-eat/hf-auth/entity/auth-session.js';
import {
  AUTH_NOTICE_KEY,
  AUTH_PENDING_KEY,
  AUTH_SESSION_KEY,
  NOTICE_VALUES,
  createSessionStore,
} from '../../../src/smarter-eat/hf-auth/boundary/session-store.js';

const SUB_KEY = 'c'.repeat(64);

function createStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}

function createSession(overrides = {}) {
  return new AuthSession({
    accessToken: 'session-token',
    expiresAt: 5_000,
    scope: 'openid inference-api',
    user: { subKey: SUB_KEY, username: 'user', displayName: 'User' },
    ...overrides,
  });
}

function pending(overrides = {}) {
  return {
    state: 'state-1',
    codeVerifier: 'verifier-1',
    redirectUri: 'https://app.test/smarter-eat/',
    createdAt: 1_000,
    ...overrides,
  };
}

describe('hf-auth session-store boundary (FR-2, NFR-1, NFR-4)', () => {
  it('uses the documented sessionStorage keys only', () => {
    expect(AUTH_SESSION_KEY).toBe('smarter-eat:auth:session');
    expect(AUTH_PENDING_KEY).toBe('smarter-eat:auth:pending');
    expect(AUTH_NOTICE_KEY).toBe('smarter-eat:auth:notice');
    expect(NOTICE_VALUES).toEqual(['expired', 'unauthorized']);
    const storage = createStorage();
    const store = createSessionStore({ storage });
    expect(store.isAvailable).toBe(true);
    store.saveSession(createSession());
    store.savePending(pending());
    store.saveNotice('expired');
    expect([...storage.data.keys()].sort()).toEqual([
      AUTH_NOTICE_KEY,
      AUTH_PENDING_KEY,
      AUTH_SESSION_KEY,
    ]);
  });

  it('saves, loads and clears sessions in the documented JSON shape', () => {
    const storage = createStorage();
    const store = createSessionStore({ storage });
    expect(store.loadSession()).toBeNull();
    const session = createSession();
    const saved = store.saveSession(session);
    expect(saved).toBe(session);
    const raw = JSON.parse(storage.getItem(AUTH_SESSION_KEY));
    expect(raw).toEqual({
      accessToken: 'session-token',
      expiresAt: 5_000,
      scope: 'openid inference-api',
      user: { subKey: SUB_KEY, username: 'user', displayName: 'User' },
    });
    expect(storage.getItem(AUTH_SESSION_KEY)).not.toContain('sub"');
    const loaded = store.loadSession();
    expect(loaded).toBeInstanceOf(AuthSession);
    expect(loaded.toJSON()).toEqual(raw);
    store.clearSession();
    expect(storage.getItem(AUTH_SESSION_KEY)).toBeNull();
  });

  it('accepts plain session DTOs and rejects invalid saves without writing', () => {
    const storage = createStorage();
    const store = createSessionStore({ storage });
    const saved = store.saveSession(createSession().toJSON());
    expect(saved).toBeInstanceOf(AuthSession);
    for (const invalid of [null, {}, { accessToken: '' }, { accessToken: 't', expiresAt: 0 }]) {
      expect(() => store.saveSession(invalid)).toThrow(AuthError);
    }
    expect(JSON.parse(storage.getItem(AUTH_SESSION_KEY)).accessToken).toBe('session-token');
  });

  it('removes malformed stored sessions and returns null', () => {
    for (const raw of ['not-json', '{}', 'null', '[]', '{"accessToken":""}']) {
      const storage = createStorage({ [AUTH_SESSION_KEY]: raw });
      const store = createSessionStore({ storage });
      expect(store.loadSession()).toBeNull();
      expect(storage.getItem(AUTH_SESSION_KEY)).toBeNull();
    }
  });

  it('saves and loads pending authorization objects with validation', () => {
    const storage = createStorage();
    const store = createSessionStore({ storage });
    expect(store.loadPending()).toBeNull();
    store.savePending(pending());
    const saved = JSON.parse(storage.getItem(AUTH_PENDING_KEY));
    expect(saved).toEqual(pending());
    const loaded = store.loadPending();
    expect(loaded).toEqual(pending());
    expect(Object.isFrozen(loaded)).toBe(true);
    store.clearPending();
    expect(storage.getItem(AUTH_PENDING_KEY)).toBeNull();

    for (const invalid of [
      null,
      {},
      pending({ state: '' }),
      pending({ codeVerifier: '' }),
      pending({ redirectUri: '' }),
      pending({ createdAt: Number.NaN }),
    ]) {
      expect(() => store.savePending(invalid)).toThrow(AuthError);
    }
  });

  it('removes malformed stored pending objects', () => {
    for (const raw of [
      'not-json',
      '{}',
      '{"state":""}',
      '{"state":"s","codeVerifier":"v","redirectUri":"r"}',
    ]) {
      const storage = createStorage({ [AUTH_PENDING_KEY]: raw });
      const store = createSessionStore({ storage });
      expect(store.loadPending()).toBeNull();
      expect(storage.getItem(AUTH_PENDING_KEY)).toBeNull();
    }
  });

  it('manages one-time notices and clears invalid notice values', () => {
    const storage = createStorage();
    const store = createSessionStore({ storage });
    expect(store.loadNotice()).toBeNull();
    store.saveNotice('bogus');
    expect(storage.getItem(AUTH_NOTICE_KEY)).toBeNull();
    store.saveNotice('unauthorized');
    expect(store.loadNotice()).toBe('unauthorized');
    expect(storage.getItem(AUTH_NOTICE_KEY)).toBe('unauthorized');
    expect(store.consumeNotice()).toBe('unauthorized');
    expect(storage.getItem(AUTH_NOTICE_KEY)).toBeNull();
    expect(store.consumeNotice()).toBeNull();
    storage.setItem(AUTH_NOTICE_KEY, 'bogus');
    expect(store.loadNotice()).toBeNull();
    expect(storage.getItem(AUTH_NOTICE_KEY)).toBeNull();
  });

  it('throws storage_unavailable for missing or throwing session storage and stays safe on cleanup', () => {
    const missing = createSessionStore({ storage: null });
    expect(missing.isAvailable).toBe(false);
    expect(() => missing.loadSession()).toThrow(AuthError);
    expect(() => missing.saveSession(createSession())).toThrow(AuthError);
    expect(() => missing.savePending(pending())).toThrow(AuthError);
    expect(missing.loadNotice()).toBeNull();
    expect(() => missing.clearSession()).not.toThrow();
    expect(() => missing.clearPending()).not.toThrow();
    expect(() => missing.saveNotice('expired')).not.toThrow();
    expect(missing.consumeNotice()).toBeNull();

    const throwing = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
      removeItem() {
        throw new Error('blocked');
      },
    };
    const store = createSessionStore({ storage: throwing });
    expect(() => store.loadSession()).toThrow(AuthError);
    expect(() => store.saveSession(createSession())).toThrow(AuthError);
    expect(store.loadNotice()).toBeNull();
    expect(() => store.clearSession()).not.toThrow();
    expect(() => store.clearPending()).not.toThrow();
    expect(() => store.saveNotice('expired')).not.toThrow();
  });
});
