import { AuthError } from './auth-error.js';

export const OAUTH_ENDPOINTS = Object.freeze({
  authorize: 'https://huggingface.co/oauth/authorize',
  token: 'https://huggingface.co/oauth/token',
  userinfo: 'https://huggingface.co/oauth/userinfo',
  revoke: 'https://huggingface.co/oauth/revoke',
});

export const REQUIRED_SCOPE = 'inference-api';
export const DEFAULT_SCOPES = Object.freeze(['openid', 'profile', 'inference-api']);

function normalizeScopes(rawScopes) {
  if (rawScopes === undefined || rawScopes === null) {
    return [...DEFAULT_SCOPES];
  }
  let parts;
  if (Array.isArray(rawScopes)) {
    parts = rawScopes.flatMap((entry) =>
      typeof entry === 'string' ? entry.split(/\s+/) : [],
    );
  } else if (typeof rawScopes === 'string') {
    parts = rawScopes.split(/\s+/);
  } else {
    throw new AuthError('config_missing');
  }
  const seen = new Set();
  const scopes = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    scopes.push(trimmed);
  }
  return scopes;
}

export function resolveOAuthConfig(variables) {
  if (!variables || typeof variables !== 'object') {
    throw new AuthError('config_missing');
  }
  const clientId = variables.OAUTH_CLIENT_ID;
  if (typeof clientId !== 'string' || clientId.trim().length === 0) {
    throw new AuthError('config_missing');
  }
  const scopes = normalizeScopes(variables.OAUTH_SCOPES);
  if (!scopes.includes(REQUIRED_SCOPE)) {
    throw new AuthError('scope_missing');
  }
  return Object.freeze({
    clientId: clientId.trim(),
    scopes: Object.freeze(scopes),
    scope: scopes.join(' '),
    endpoints: OAUTH_ENDPOINTS,
  });
}

export default resolveOAuthConfig;
