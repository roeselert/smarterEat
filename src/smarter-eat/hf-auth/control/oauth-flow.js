import { AuthError } from '../entity/auth-error.js';
import { AuthSession } from '../entity/auth-session.js';
import {
  REQUIRED_SCOPE,
  resolveOAuthConfig,
} from '../entity/oauth-config.js';
import { createCodeChallenge, createCodeVerifier, createState, createSubKey } from './pkce.js';

export const PENDING_TTL_MS = 10 * 60 * 1000;

function readNow(now) {
  if (typeof now === 'function') {
    return Number(now());
  }
  if (typeof now === 'number' && Number.isFinite(now)) {
    return now;
  }
  return Date.now();
}

function normalizeFetch(fetchImpl) {
  if (typeof fetchImpl === 'function') {
    return fetchImpl;
  }
  return (...args) => globalThis.fetch(...args);
}

function scopeTokens(scope) {
  return String(scope ?? '')
    .split(/\s+/)
    .filter(Boolean);
}

export { resolveOAuthConfig };

export async function buildAuthorizeRequest({
  config,
  redirectUri,
  now = Date.now,
  crypto: cryptoImpl,
} = {}) {
  if (!config || typeof config.clientId !== 'string' || config.clientId.length === 0) {
    throw new AuthError('config_missing');
  }
  if (typeof redirectUri !== 'string' || redirectUri.length === 0) {
    throw new AuthError('config_missing');
  }
  const codeVerifier = createCodeVerifier(cryptoImpl);
  const codeChallenge = await createCodeChallenge(codeVerifier, cryptoImpl);
  const state = createState(cryptoImpl);
  const createdAt = readNow(now);
  const pending = Object.freeze({ state, codeVerifier, redirectUri, createdAt });
  const endpoints = config.endpoints;
  const authorize = new URL(endpoints.authorize);
  authorize.searchParams.set('client_id', config.clientId);
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('redirect_uri', redirectUri);
  authorize.searchParams.set('scope', config.scope ?? config.scopes?.join(' ') ?? '');
  authorize.searchParams.set('state', state);
  authorize.searchParams.set('code_challenge', codeChallenge);
  authorize.searchParams.set('code_challenge_method', 'S256');
  return { authorizeUrl: authorize.toString(), pending };
}

function parseTokenResponse(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new AuthError('token_invalid');
  }
  if (typeof data.access_token !== 'string' || data.access_token.trim().length === 0) {
    throw new AuthError('token_invalid');
  }
  if (
    typeof data.expires_in !== 'number' ||
    !Number.isFinite(data.expires_in) ||
    data.expires_in <= 0
  ) {
    throw new AuthError('token_invalid');
  }
  if (
    data.token_type !== undefined &&
    data.token_type !== null &&
    (typeof data.token_type !== 'string' || data.token_type.toLowerCase() !== 'bearer')
  ) {
    throw new AuthError('token_invalid');
  }
  let scope = '';
  if (data.scope !== undefined && data.scope !== null) {
    if (typeof data.scope !== 'string') {
      throw new AuthError('token_invalid');
    }
    scope = data.scope;
    if (!scopeTokens(scope).includes(REQUIRED_SCOPE)) {
      throw new AuthError('scope_missing');
    }
  }
  return { accessToken: data.access_token, expiresIn: data.expires_in, scope };
}

function parseUserinfo(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new AuthError('userinfo_failed');
  }
  if (typeof data.sub !== 'string' || data.sub.length === 0) {
    throw new AuthError('userinfo_failed');
  }
  return {
    sub: data.sub,
    username: typeof data.preferred_username === 'string' ? data.preferred_username : '',
    displayName: typeof data.name === 'string' ? data.name : '',
  };
}

export async function completeAuthorization({
  code,
  state,
  pending,
  config,
  redirectUri,
  now = Date.now,
  fetchImpl,
  crypto: cryptoImpl,
} = {}) {
  if (!pending || typeof pending !== 'object') {
    throw new AuthError('pending_missing');
  }
  if (
    typeof pending.state !== 'string' ||
    pending.state.length === 0 ||
    typeof pending.codeVerifier !== 'string' ||
    pending.codeVerifier.length === 0 ||
    typeof pending.redirectUri !== 'string' ||
    pending.redirectUri.length === 0 ||
    typeof pending.createdAt !== 'number' ||
    !Number.isFinite(pending.createdAt)
  ) {
    throw new AuthError('pending_missing');
  }
  const nowMs = readNow(now);
  const age = nowMs - pending.createdAt;
  if (age < 0 || age >= PENDING_TTL_MS) {
    throw new AuthError('pending_expired');
  }
  if (pending.redirectUri !== redirectUri) {
    throw new AuthError('state_mismatch');
  }
  if (typeof state !== 'string' || state !== pending.state) {
    throw new AuthError('state_mismatch');
  }
  if (typeof code !== 'string' || code.trim().length === 0) {
    throw new AuthError('exchange_failed');
  }
  if (!config || typeof config.clientId !== 'string' || config.clientId.length === 0) {
    throw new AuthError('config_missing');
  }

  const fetchFn = normalizeFetch(fetchImpl);
  const form = new URLSearchParams();
  form.set('grant_type', 'authorization_code');
  form.set('code', code);
  form.set('redirect_uri', redirectUri);
  form.set('code_verifier', pending.codeVerifier);
  form.set('client_id', config.clientId);

  let tokenResponse;
  try {
    tokenResponse = await fetchFn(config.endpoints.token, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new AuthError('network');
  }
  if (!tokenResponse || !tokenResponse.ok) {
    throw new AuthError('exchange_failed', { status: tokenResponse?.status ?? null });
  }
  let tokenData;
  try {
    tokenData = await tokenResponse.json();
  } catch {
    throw new AuthError('token_invalid');
  }
  const token = parseTokenResponse(tokenData);
  const expiresAt = nowMs + token.expiresIn * 1000;

  let userinfoResponse;
  try {
    userinfoResponse = await fetchFn(config.endpoints.userinfo, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token.accessToken}`,
        Accept: 'application/json',
      },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new AuthError('network');
  }
  if (!userinfoResponse || !userinfoResponse.ok) {
    throw new AuthError('userinfo_failed', { status: userinfoResponse?.status ?? null });
  }
  let userinfoData;
  try {
    userinfoData = await userinfoResponse.json();
  } catch {
    throw new AuthError('userinfo_failed');
  }
  const userinfo = parseUserinfo(userinfoData);
  const subKey = await createSubKey(userinfo.sub, cryptoImpl);

  return new AuthSession({
    accessToken: token.accessToken,
    expiresAt,
    scope: token.scope,
    user: {
      subKey,
      username: userinfo.username,
      displayName: userinfo.displayName,
    },
  });
}

export async function revokeSession({ session, config, fetchImpl } = {}) {
  if (!session || typeof session.accessToken !== 'string' || session.accessToken.length === 0) {
    return;
  }
  if (!config || typeof config.clientId !== 'string' || config.clientId.length === 0) {
    return;
  }
  const fetchFn = normalizeFetch(fetchImpl);
  const form = new URLSearchParams();
  form.set('token', session.accessToken);
  form.set('client_id', config.clientId);
  form.set('token_type_hint', 'access_token');
  try {
    await fetchFn(config.endpoints.revoke, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form,
      credentials: 'omit',
      keepalive: true,
      referrerPolicy: 'no-referrer',
    });
  } catch {
    // Best-effort revocation; failures never block logout.
  }
}

export default {
  resolveOAuthConfig,
  buildAuthorizeRequest,
  completeAuthorization,
  revokeSession,
};
