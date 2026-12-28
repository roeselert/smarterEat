import { AuthError } from '../entity/auth-error.js';
import { resolveOAuthConfig } from '../entity/oauth-config.js';
import {
  buildAuthorizeRequest,
  completeAuthorization,
  revokeSession,
} from '../control/oauth-flow.js';
import { createSessionLifecycle } from '../control/session-lifecycle.js';
import { createSessionStore } from './session-store.js';

function computeBaseUrl(loc) {
  if (!loc) {
    return '';
  }
  if (typeof loc.origin === 'string' && typeof loc.pathname === 'string') {
    return `${loc.origin}${loc.pathname}`;
  }
  if (typeof loc.href === 'string') {
    try {
      const parsed = new URL(loc.href);
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return '';
    }
  }
  return '';
}

function computeSearch(loc) {
  if (!loc) {
    return '';
  }
  if (typeof loc.search === 'string') {
    return loc.search;
  }
  if (typeof loc.href === 'string') {
    try {
      return new URL(loc.href).search;
    } catch {
      return '';
    }
  }
  return '';
}

export function createOAuthBrowser({
  windowImpl,
  locationImpl,
  historyImpl,
  documentImpl,
  fetchImpl,
  cryptoImpl,
  storage,
  sessionStore = null,
  timers,
  now = () => Date.now(),
  onSessionEnded = null,
} = {}) {
  const getWindow = () => windowImpl ?? globalThis.window ?? null;
  const getLocation = () => locationImpl ?? getWindow()?.location ?? globalThis.location ?? null;
  const getHistory = () => historyImpl ?? getWindow()?.history ?? globalThis.history ?? null;
  const getDocument = () => documentImpl ?? getWindow()?.document ?? globalThis.document ?? null;
  const getCrypto = () => cryptoImpl ?? globalThis.crypto;
  const getFetch = () => fetchImpl ?? ((...args) => globalThis.fetch(...args));
  const store = sessionStore ?? createSessionStore({ storage });
  let sessionEndedHandler = typeof onSessionEnded === 'function' ? onSessionEnded : null;

  const lifecycle = createSessionLifecycle({
    sessionStore: store,
    now,
    timers,
    onSessionEnded: (reason) => {
      if (sessionEndedHandler) {
        sessionEndedHandler(reason);
      }
    },
  });

  function getVariables() {
    const win = getWindow();
    return win?.huggingface?.variables ?? null;
  }

  function resolveConfig() {
    return resolveOAuthConfig(getVariables());
  }

  function isFramed() {
    const win = getWindow();
    if (!win) {
      return false;
    }
    const top = win.top;
    const self = win.self ?? win;
    if (!top || !self) {
      return false;
    }
    return top !== self;
  }

  function getAppBaseUrl() {
    return computeBaseUrl(getLocation());
  }

  function cleanCallbackUrl() {
    const history = getHistory();
    const baseUrl = getAppBaseUrl();
    if (!history || typeof history.replaceState !== 'function' || !baseUrl) {
      return;
    }
    try {
      history.replaceState(null, '', baseUrl);
    } catch {
      // URL cleanup is best-effort; the callback parameters are still validated.
    }
  }

  async function handleCallbackIfPresent() {
    const search = computeSearch(getLocation());
    if (!search || search === '?') {
      return null;
    }
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const hasCallbackParams =
      params.has('code') || params.has('state') || params.has('error');
    if (!hasCallbackParams) {
      return null;
    }
    try {
      if (params.has('error')) {
        const errorCode = params.get('error');
        try {
          store.clearPending();
        } catch {
          // Best-effort pending cleanup.
        }
        if (errorCode === 'access_denied') {
          throw new AuthError('callback_denied');
        }
        throw new AuthError('exchange_failed');
      }
      const code = params.get('code');
      const state = params.get('state');
      const pending = store.loadPending();
      if (!pending) {
        throw new AuthError('pending_missing');
      }
      const config = resolveConfig();
      const redirectUri = getAppBaseUrl();
      const session = await completeAuthorization({
        code,
        state,
        pending,
        config,
        redirectUri,
        now,
        fetchImpl: getFetch(),
        crypto: getCrypto(),
      });
      store.saveSession(session);
      store.clearPending();
      lifecycle.restore();
      return session;
    } finally {
      try {
        store.clearPending();
      } catch {
        // Best-effort pending cleanup.
      }
      cleanCallbackUrl();
    }
  }

  function restoreSession() {
    const session = lifecycle.restore();
    return session;
  }

  async function startLogin() {
    const config = resolveConfig();
    const redirectUri = getAppBaseUrl();
    const { authorizeUrl, pending } = await buildAuthorizeRequest({
      config,
      redirectUri,
      now,
      crypto: getCrypto(),
    });
    store.savePending(pending);
    const loc = getLocation();
    if (loc && typeof loc.assign === 'function') {
      loc.assign(authorizeUrl);
    }
    return { authorizeUrl, pending };
  }

  function logout() {
    const session = lifecycle.getSession();
    let config;
    try {
      config = resolveConfig();
    } catch {
      config = null;
    }
    if (session && config) {
      void revokeSession({ session, config, fetchImpl: getFetch() });
    }
    lifecycle.clear('logout');
  }

  function clearSession(reason = 'unauthorized') {
    lifecycle.clear(reason);
  }

  function getAccessToken() {
    return lifecycle.getAccessToken();
  }

  function getSession() {
    return lifecycle.getSession();
  }

  function setOnSessionEnded(handler) {
    sessionEndedHandler = typeof handler === 'function' ? handler : null;
  }

  function checkExpiry() {
    return lifecycle.checkExpiry();
  }

  const doc = getDocument();
  const onVisibilityChange = () => {
    checkExpiry();
  };
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', onVisibilityChange);
  }

  return {
    resolveConfig,
    isFramed,
    getAppBaseUrl,
    getDirectAppUrl: getAppBaseUrl,
    cleanCallbackUrl,
    handleCallbackIfPresent,
    restoreSession,
    startLogin,
    logout,
    clearSession,
    getAccessToken,
    getSession,
    setOnSessionEnded,
    consumeNotice: () => store.consumeNotice(),
    checkExpiry,
    dispose() {
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('visibilitychange', onVisibilityChange);
      }
      lifecycle.dispose();
    },
  };
}

export default createOAuthBrowser;
