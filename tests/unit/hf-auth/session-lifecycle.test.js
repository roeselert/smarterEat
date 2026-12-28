import { describe, expect, it } from 'vitest';
import { AuthError } from '../../../src/smarter-eat/hf-auth/entity/auth-error.js';
import { AuthSession } from '../../../src/smarter-eat/hf-auth/entity/auth-session.js';
import {
  AUTH_NOTICE_KEY,
  AUTH_PENDING_KEY,
  AUTH_SESSION_KEY,
  createSessionStore,
} from '../../../src/smarter-eat/hf-auth/boundary/session-store.js';
import { createSessionLifecycle } from '../../../src/smarter-eat/hf-auth/control/session-lifecycle.js';

const SUB_KEY = 'b'.repeat(64);

function createMemoryStorage(initial = {}) {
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

function createManualTimers() {
  let nextId = 1;
  const pending = new Map();
  return {
    pending,
    setTimeout(fn, delay) {
      const id = nextId;
      nextId += 1;
      pending.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    runNext() {
      const entry = pending.entries().next().value;
      if (!entry) {
        return false;
      }
      const [id, timer] = entry;
      pending.delete(id);
      timer.fn();
      return true;
    },
  };
}

function createSession(expiresAt) {
  return new AuthSession({
    accessToken: 'session-token-secret',
    expiresAt,
    scope: 'openid profile inference-api',
    user: { subKey: SUB_KEY, username: 'tester', displayName: 'Tester' },
  });
}

function seedSession(storage, expiresAt) {
  storage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify(createSession(expiresAt).toJSON()),
  );
}

function setup({ expiresAt = 10_000, storage: providedStorage, ...options } = {}) {
  const storage = providedStorage ?? createMemoryStorage();
  if (expiresAt !== null) {
    seedSession(storage, expiresAt);
  }
  const sessionStore = createSessionStore({ storage });
  let nowMs = 1_000;
  const timers = options.timers ?? createManualTimers();
  const ended = [];
  const lifecycle = createSessionLifecycle({
    sessionStore,
    now: () => nowMs,
    timers,
    onSessionEnded: (reason) => ended.push(reason),
    ...options,
  });
  return {
    storage,
    sessionStore,
    timers,
    ended,
    lifecycle,
    advance(ms) {
      nowMs += ms;
    },
    setNow(value) {
      nowMs = value;
    },
  };
}

describe('session-lifecycle control (FR-2, NFR-4)', () => {
  it('requires a session store', () => {
    expect(() => createSessionLifecycle()).toThrow(TypeError);
  });

  it('restores a valid session without OAuth, schedules expiry and returns its token', () => {
    const harness = setup({ expiresAt: 10_000 });
    const restored = harness.lifecycle.restore();
    expect(restored).toBeInstanceOf(AuthSession);
    expect(restored.accessToken).toBe('session-token-secret');
    expect(harness.lifecycle.getSession()).toBe(restored);
    expect(harness.lifecycle.getAccessToken()).toBe('session-token-secret');
    expect(harness.timers.pending.size).toBe(1);
    const timer = harness.timers.pending.values().next().value;
    expect(timer.delay).toBe(9_000);
  });

  it('returns null when no session exists and throws AUTH_REQUIRED for getAccessToken', () => {
    const harness = setup({ expiresAt: null });
    expect(harness.lifecycle.restore()).toBeNull();
    expect(harness.lifecycle.getSession()).toBeNull();
    expect(harness.timers.pending.size).toBe(0);
    let error;
    try {
      harness.lifecycle.getAccessToken();
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AuthError);
    expect(error.kind).toBe('unauthorized');
    expect(error.code).toBe('AUTH_REQUIRED');
  });

  it('clears an expired stored session on restore and notifies expiry once', () => {
    const harness = setup({ expiresAt: 1_000 });
    expect(harness.lifecycle.restore()).toBeNull();
    expect(harness.storage.getItem(AUTH_SESSION_KEY)).toBeNull();
    expect(harness.storage.getItem(AUTH_NOTICE_KEY)).toBe('expired');
    expect(harness.ended).toEqual(['expired']);
    expect(harness.timers.pending.size).toBe(0);
  });

  it('getAccessToken throws AUTH_EXPIRED once expiry passes before the timer fires', () => {
    const harness = setup({ expiresAt: 10_000 });
    harness.lifecycle.restore();
    harness.advance(9_000);
    let error;
    try {
      harness.lifecycle.getAccessToken();
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AuthError);
    expect(error.kind).toBe('expired');
    expect(error.code).toBe('AUTH_EXPIRED');
  });

  it('clears the session, writes an expired notice and notifies once when the timer fires', () => {
    const harness = setup({ expiresAt: 10_000 });
    harness.lifecycle.restore();
    harness.advance(9_000);
    harness.timers.runNext();
    expect(harness.lifecycle.getSession()).toBeNull();
    expect(harness.storage.getItem(AUTH_SESSION_KEY)).toBeNull();
    expect(harness.storage.getItem(AUTH_NOTICE_KEY)).toBe('expired');
    expect(harness.ended).toEqual(['expired']);
    expect(harness.timers.pending.size).toBe(0);
  });

  it('chunks long expiry delays and reschedules until the real expiry time', () => {
    const longExpiry = 1_000 + 2_147_483_647 * 2 + 500;
    const harness = setup({ expiresAt: longExpiry });
    harness.lifecycle.restore();
    expect(harness.timers.pending.size).toBe(1);
    const firstDelay = harness.timers.pending.values().next().value.delay;
    expect(firstDelay).toBe(2_147_483_647);

    // Timer fires while still before expiry: reschedule rather than ending.
    harness.advance(firstDelay);
    harness.timers.runNext();
    expect(harness.lifecycle.getSession()).not.toBeNull();
    expect(harness.ended).toEqual([]);
    expect(harness.timers.pending.size).toBe(1);
    expect(harness.timers.pending.values().next().value.delay).toBe(2_147_483_647);

    harness.advance(2_147_483_647);
    harness.timers.runNext();
    expect(harness.lifecycle.getSession()).not.toBeNull();
    const finalDelay = harness.timers.pending.values().next().value.delay;
    expect(finalDelay).toBe(longExpiry - (1_000 + 2_147_483_647 * 2));
    harness.advance(finalDelay);
    harness.timers.runNext();
    expect(harness.lifecycle.getSession()).toBeNull();
    expect(harness.ended).toEqual(['expired']);
  });

  it('checkExpiry detects expiry, clears and returns true/false accordingly', () => {
    const harness = setup({ expiresAt: 10_000 });
    harness.lifecycle.restore();
    expect(harness.lifecycle.checkExpiry()).toBe(false);
    harness.advance(9_000);
    expect(harness.lifecycle.checkExpiry()).toBe(true);
    expect(harness.lifecycle.getSession()).toBeNull();
    expect(harness.ended).toEqual(['expired']);
    expect(harness.lifecycle.checkExpiry()).toBe(false);
    expect(harness.ended).toEqual(['expired']);
  });

  it('clear is idempotent, writes notices only for expired/unauthorized and notifies once', () => {
    const harness = setup({ expiresAt: 10_000 });
    harness.lifecycle.restore();
    harness.storage.setItem(AUTH_PENDING_KEY, '{"state":"x"}');
    expect(harness.lifecycle.clear('unauthorized')).toBeNull();
    expect(harness.storage.getItem(AUTH_SESSION_KEY)).toBeNull();
    expect(harness.storage.getItem(AUTH_PENDING_KEY)).toBeNull();
    expect(harness.storage.getItem(AUTH_NOTICE_KEY)).toBe('unauthorized');
    expect(harness.ended).toEqual(['unauthorized']);
    expect(harness.timers.pending.size).toBe(0);

    harness.lifecycle.clear('expired');
    harness.lifecycle.clear('logout');
    expect(harness.ended).toEqual(['unauthorized']);

    const logout = setup({ expiresAt: 10_000 });
    logout.lifecycle.restore();
    logout.lifecycle.clear('logout');
    expect(logout.storage.getItem(AUTH_NOTICE_KEY)).toBeNull();
    expect(logout.ended).toEqual(['logout']);
  });

  it('swallows store failures during clear and still notifies', () => {
    const ended = [];
    const sessionStore = {
      clearSession() {
        throw new Error('storage blocked');
      },
      clearPending() {
        throw new Error('storage blocked');
      },
      saveNotice() {
        throw new Error('storage blocked');
      },
      loadSession() {
        return createSession(10_000);
      },
      loadPending() {
        return null;
      },
    };
    const timers = createManualTimers();
    const lifecycle = createSessionLifecycle({
      sessionStore,
      now: () => 1_000,
      timers,
      onSessionEnded: (reason) => ended.push(reason),
    });
    lifecycle.restore();
    expect(() => lifecycle.clear('expired')).not.toThrow();
    expect(ended).toEqual(['expired']);
    expect(lifecycle.getSession()).toBeNull();
  });

  it('handles onSessionEnded throwing and disposable timers', () => {
    const harness = setup({
      expiresAt: 10_000,
      onSessionEnded: () => {
        throw new Error('handler failed');
      },
    });
    harness.lifecycle.restore();
    expect(() => harness.lifecycle.clear('expired')).not.toThrow();
    expect(harness.lifecycle.getSession()).toBeNull();

    const disposable = setup({ expiresAt: 10_000 });
    disposable.lifecycle.restore();
    disposable.lifecycle.dispose();
    expect(disposable.timers.pending.size).toBe(0);
    disposable.advance(9_000);
    disposable.timers.runNext();
    expect(disposable.ended).toEqual([]);
  });

  it('maps session store errors during restore to AuthError and resets notification state for a new session', () => {
    const unavailable = createSessionLifecycle({
      sessionStore: {
        loadSession() {
          throw new Error('raw failure');
        },
        clearSession() {},
        clearPending() {},
      },
      now: () => 1_000,
    });
    let caught;
    try {
      unavailable.restore();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AuthError);
    expect(caught.kind).toBe('storage_unavailable');

    const typed = createSessionLifecycle({
      sessionStore: {
        loadSession() {
          throw new AuthError('storage_unavailable');
        },
      },
      now: () => 1_000,
    });
    expect(() => typed.restore()).toThrow(AuthError);

    const ended = [];
    const harness = setup({
      expiresAt: 10_000,
      onSessionEnded: (reason) => ended.push(reason),
    });
    harness.lifecycle.restore();
    harness.advance(9_000);
    harness.timers.runNext();
    expect(ended).toEqual(['expired']);
    seedSession(harness.storage, 20_000);
    const restoredAgain = harness.lifecycle.restore();
    expect(restoredAgain).not.toBeNull();
    harness.advance(10_000);
    harness.timers.runNext();
    expect(ended).toEqual(['expired', 'expired']);
  });

  it('ignores missing optional store methods and timer errors', () => {
    const lifecycle = createSessionLifecycle({
      sessionStore: { loadSession: () => null },
      timers: {
        setTimeout() {
          return 1;
        },
        clearTimeout() {
          throw new Error('clear failed');
        },
      },
      now: () => 1_000,
    });
    expect(lifecycle.restore()).toBeNull();
    expect(lifecycle.clear('logout')).toBeNull();
  });
});
