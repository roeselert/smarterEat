import { AuthError } from '../entity/auth-error.js';

const MAX_TIMER_DELAY_MS = 2_147_483_647;

function readNow(now) {
  if (typeof now === 'function') {
    return Number(now());
  }
  if (typeof now === 'number' && Number.isFinite(now)) {
    return now;
  }
  return Date.now();
}

function resolveTimers(timers) {
  if (timers && typeof timers.setTimeout === 'function') {
    return {
      setTimeout: timers.setTimeout.bind(timers),
      clearTimeout:
        typeof timers.clearTimeout === 'function'
          ? timers.clearTimeout.bind(timers)
          : () => {},
    };
  }
  return {
    setTimeout: (...args) => globalThis.setTimeout(...args),
    clearTimeout: (...args) => globalThis.clearTimeout(...args),
  };
}

export function createSessionLifecycle({
  sessionStore,
  now = () => Date.now(),
  timers,
  onSessionEnded = null,
} = {}) {
  if (!sessionStore) {
    throw new TypeError('sessionStore ist erforderlich');
  }
  const timerApi = resolveTimers(timers);
  let activeSession = null;
  let timerId = null;
  let disposed = false;
  let endedNotified = false;

  function clearTimer() {
    if (timerId !== null) {
      try {
        timerApi.clearTimeout(timerId);
      } catch {
        // Timer cleanup is best-effort.
      }
      timerId = null;
    }
  }

  function notifyEnded(reason) {
    if (endedNotified) {
      return;
    }
    endedNotified = true;
    if (typeof onSessionEnded === 'function') {
      try {
        onSessionEnded(reason);
      } catch {
        // Ending a session must never throw.
      }
    }
  }

  function clear(reason = 'expired') {
    clearTimer();
    activeSession = null;
    try {
      sessionStore.clearSession?.();
    } catch {
      // Best-effort storage cleanup.
    }
    try {
      sessionStore.clearPending?.();
    } catch {
      // Best-effort storage cleanup.
    }
    if (reason === 'expired' || reason === 'unauthorized') {
      try {
        sessionStore.saveNotice?.(reason);
      } catch {
        // Notice persistence is best-effort.
      }
    }
    notifyEnded(reason);
    return null;
  }

  function scheduleExpiry() {
    clearTimer();
    if (disposed || !activeSession) {
      return;
    }
    const remaining = activeSession.expiresAt - readNow(now);
    if (remaining <= 0) {
      clear('expired');
      return;
    }
    const delay = Math.min(remaining, MAX_TIMER_DELAY_MS);
    timerId = timerApi.setTimeout(() => {
      timerId = null;
      if (disposed || !activeSession) {
        return;
      }
      if (activeSession.isExpired(readNow(now))) {
        clear('expired');
        return;
      }
      scheduleExpiry();
    }, delay);
  }

  function restore() {
    let session;
    try {
      session = sessionStore.loadSession();
    } catch (error) {
      if (error instanceof AuthError) {
        throw error;
      }
      throw new AuthError('storage_unavailable');
    }
    if (!session) {
      clearTimer();
      activeSession = null;
      return null;
    }
    if (session.isExpired(readNow(now))) {
      clear('expired');
      return null;
    }
    activeSession = session;
    endedNotified = false;
    scheduleExpiry();
    return activeSession;
  }

  function getSession() {
    return activeSession;
  }

  function getAccessToken() {
    if (!activeSession) {
      throw new AuthError('unauthorized', { code: 'AUTH_REQUIRED' });
    }
    if (activeSession.isExpired(readNow(now))) {
      throw new AuthError('expired', { code: 'AUTH_EXPIRED' });
    }
    return activeSession.accessToken;
  }

  function checkExpiry() {
    if (activeSession && activeSession.isExpired(readNow(now))) {
      clear('expired');
      return true;
    }
    return false;
  }

  function dispose() {
    disposed = true;
    clearTimer();
  }

  return {
    restore,
    getSession,
    getAccessToken,
    clear,
    scheduleExpiry,
    checkExpiry,
    dispose,
  };
}

export default createSessionLifecycle;
