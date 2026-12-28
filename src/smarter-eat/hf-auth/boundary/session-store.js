import { AuthError } from '../entity/auth-error.js';
import { AuthSession } from '../entity/auth-session.js';

export const AUTH_SESSION_KEY = 'smarter-eat:auth:session';
export const AUTH_PENDING_KEY = 'smarter-eat:auth:pending';
export const AUTH_NOTICE_KEY = 'smarter-eat:auth:notice';
export const NOTICE_VALUES = Object.freeze(['expired', 'unauthorized']);

function resolveStorage(explicitStorage) {
  if (explicitStorage !== undefined) {
    return explicitStorage;
  }
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function isValidPending(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof value.state === 'string' &&
      value.state.length > 0 &&
      typeof value.codeVerifier === 'string' &&
      value.codeVerifier.length > 0 &&
      typeof value.redirectUri === 'string' &&
      value.redirectUri.length > 0 &&
      typeof value.createdAt === 'number' &&
      Number.isFinite(value.createdAt),
  );
}

export function createSessionStore({ storage } = {}) {
  const storageImpl = resolveStorage(storage);
  const available =
    Boolean(storageImpl) &&
    typeof storageImpl.getItem === 'function' &&
    typeof storageImpl.setItem === 'function' &&
    typeof storageImpl.removeItem === 'function';

  function readRaw(key) {
    if (!available) {
      throw new AuthError('storage_unavailable');
    }
    try {
      return storageImpl.getItem(key);
    } catch {
      throw new AuthError('storage_unavailable');
    }
  }

  function writeRaw(key, value) {
    if (!available) {
      throw new AuthError('storage_unavailable');
    }
    try {
      storageImpl.setItem(key, value);
    } catch {
      throw new AuthError('storage_unavailable');
    }
  }

  function removeRaw(key) {
    if (!available) {
      return;
    }
    try {
      storageImpl.removeItem(key);
    } catch {
      // Best-effort removal; clearing never throws.
    }
  }

  function loadSession() {
    const raw = readRaw(AUTH_SESSION_KEY);
    if (raw === null || raw === undefined || raw === '') {
      return null;
    }
    try {
      const session = AuthSession.fromJSON(JSON.parse(raw));
      return session;
    } catch {
      removeRaw(AUTH_SESSION_KEY);
      return null;
    }
  }

  function saveSession(session) {
    let validated;
    try {
      validated =
        session instanceof AuthSession ? session : AuthSession.fromJSON(session);
    } catch {
      throw new AuthError('token_invalid');
    }
    writeRaw(AUTH_SESSION_KEY, JSON.stringify(validated.toJSON()));
    return validated;
  }

  function clearSession() {
    removeRaw(AUTH_SESSION_KEY);
  }

  function loadPending() {
    const raw = readRaw(AUTH_PENDING_KEY);
    if (raw === null || raw === undefined || raw === '') {
      return null;
    }
    try {
      const parsed = JSON.parse(raw);
      if (!isValidPending(parsed)) {
        removeRaw(AUTH_PENDING_KEY);
        return null;
      }
      return Object.freeze({
        state: parsed.state,
        codeVerifier: parsed.codeVerifier,
        redirectUri: parsed.redirectUri,
        createdAt: parsed.createdAt,
      });
    } catch {
      removeRaw(AUTH_PENDING_KEY);
      return null;
    }
  }

  function savePending(pending) {
    if (!isValidPending(pending)) {
      throw new AuthError('pending_missing');
    }
    const serialized = JSON.stringify({
      state: pending.state,
      codeVerifier: pending.codeVerifier,
      redirectUri: pending.redirectUri,
      createdAt: pending.createdAt,
    });
    writeRaw(AUTH_PENDING_KEY, serialized);
  }

  function clearPending() {
    removeRaw(AUTH_PENDING_KEY);
  }

  function loadNotice() {
    if (!available) {
      return null;
    }
    let raw;
    try {
      raw = storageImpl.getItem(AUTH_NOTICE_KEY);
    } catch {
      return null;
    }
    if (!NOTICE_VALUES.includes(raw)) {
      if (raw !== null && raw !== undefined) {
        removeRaw(AUTH_NOTICE_KEY);
      }
      return null;
    }
    return raw;
  }

  function saveNotice(notice) {
    if (!NOTICE_VALUES.includes(notice)) {
      return;
    }
    try {
      writeRaw(AUTH_NOTICE_KEY, notice);
    } catch {
      // A missing notice must never block ending a session.
    }
  }

  function clearNotice() {
    removeRaw(AUTH_NOTICE_KEY);
  }

  function consumeNotice() {
    const notice = loadNotice();
    if (notice) {
      clearNotice();
    }
    return notice;
  }

  return {
    isAvailable: available,
    loadSession,
    saveSession,
    clearSession,
    loadPending,
    savePending,
    clearPending,
    loadNotice,
    saveNotice,
    clearNotice,
    consumeNotice,
  };
}

export default createSessionStore;
