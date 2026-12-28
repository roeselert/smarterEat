import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { resolveOAuthConfig } from '../../../src/smarter-eat/hf-auth/entity/oauth-config.js';
import { AuthError } from '../../../src/smarter-eat/hf-auth/entity/auth-error.js';
import { AuthSession } from '../../../src/smarter-eat/hf-auth/entity/auth-session.js';
import {
  PENDING_TTL_MS,
  buildAuthorizeRequest,
  completeAuthorization,
  revokeSession,
} from '../../../src/smarter-eat/hf-auth/control/oauth-flow.js';

const CONFIG = resolveOAuthConfig({
  OAUTH_CLIENT_ID: 'public-client-id',
  OAUTH_SCOPES: 'openid profile inference-api',
});
const REDIRECT_URI = 'https://app.test/smarter-eat/';
const NOW = 1_700_000_000_000;
const VERIFIER = 'verifier-value-1234567890';
const STATE = 'state-value-1234567890';
const PENDING = {
  state: STATE,
  codeVerifier: VERIFIER,
  redirectUri: REDIRECT_URI,
  createdAt: NOW - 1000,
};

function response(payload, { ok = true, status = 200, jsonError = false } = {}) {
  return {
    ok,
    status,
    async json() {
      if (jsonError) {
        throw new SyntaxError('invalid json body with secret-token');
      }
      return payload;
    },
  };
}

function tokenPayload(overrides = {}) {
  return {
    access_token: 'access-token-secret',
    expires_in: 3600,
    token_type: 'Bearer',
    scope: 'openid profile inference-api',
    ...overrides,
  };
}

function userinfoPayload(overrides = {}) {
  return {
    sub: 'user-sub-1',
    preferred_username: 'tester',
    name: 'Test User',
    picture: 'https://example.test/avatar.png',
    ...overrides,
  };
}

function createFetch(handlers = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url === CONFIG.endpoints.token) {
      if (handlers.token) {
        return handlers.token(handlers, options);
      }
      return response(tokenPayload());
    }
    if (url === CONFIG.endpoints.userinfo) {
      if (handlers.userinfo) {
        return handlers.userinfo(handlers, options);
      }
      return response(userinfoPayload());
    }
    if (url === CONFIG.endpoints.revoke) {
      if (handlers.revoke) {
        return handlers.revoke(handlers, options);
      }
      return response({});
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { fetchImpl, calls };
}

async function captureError(promise) {
  return promise.then(
    () => null,
    (error) => error,
  );
}

describe('oauth-flow buildAuthorizeRequest (FR-2, NFR-1)', () => {
  it('builds the authorize URL with PKCE S256, state, client id, scopes and redirect uri', async () => {
    const { authorizeUrl, pending } = await buildAuthorizeRequest({
      config: CONFIG,
      redirectUri: REDIRECT_URI,
      now: () => NOW,
      crypto: globalThis.crypto,
    });
    const url = new URL(authorizeUrl);
    expect(`${url.origin}${url.pathname}`).toBe(CONFIG.endpoints.authorize);
    expect(url.searchParams.get('client_id')).toBe('public-client-id');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(url.searchParams.get('scope')).toBe('openid profile inference-api');
    expect(url.searchParams.get('state')).toBe(pending.state);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(pending.codeVerifier).digest('base64url'),
    );
    expect(url.searchParams.has('client_secret')).toBe(false);
    expect(authorizeUrl).not.toContain('public-client-secret');

    expect(pending.state).toHaveLength(43);
    expect(pending.codeVerifier).toHaveLength(86);
    expect(pending.redirectUri).toBe(REDIRECT_URI);
    expect(pending.createdAt).toBe(NOW);
    expect(Object.isFrozen(pending)).toBe(true);
  });

  it('creates unique state/verifier values per request', async () => {
    const first = await buildAuthorizeRequest({ config: CONFIG, redirectUri: REDIRECT_URI, now: NOW });
    const second = await buildAuthorizeRequest({ config: CONFIG, redirectUri: REDIRECT_URI, now: NOW });
    expect(first.pending.state).not.toBe(second.pending.state);
    expect(first.pending.codeVerifier).not.toBe(second.pending.codeVerifier);
  });

  it('rejects missing config or redirect uri with config_missing', async () => {
    for (const args of [
      {},
      { config: CONFIG },
      { config: CONFIG, redirectUri: '' },
      { redirectUri: REDIRECT_URI },
      { config: { clientId: '' }, redirectUri: REDIRECT_URI },
    ]) {
      const error = await captureError(buildAuthorizeRequest(args));
      expect(error).toBeInstanceOf(AuthError);
      expect(error.kind).toBe('config_missing');
    }
  });
});

describe('oauth-flow completeAuthorization (FR-2, FR-3, NFR-1, NFR-8)', () => {
  it('exchanges the code with PKCE form data and fetches userinfo with bearer token', async () => {
    const { fetchImpl, calls } = createFetch();
    const session = await completeAuthorization({
      code: 'auth-code-xyz',
      state: STATE,
      pending: PENDING,
      config: CONFIG,
      redirectUri: REDIRECT_URI,
      now: () => NOW,
      fetchImpl,
    });

    expect(calls).toHaveLength(2);
    const tokenCall = calls[0];
    expect(tokenCall.url).toBe(CONFIG.endpoints.token);
    expect(tokenCall.options.method).toBe('POST');
    expect(tokenCall.options.headers).toEqual({
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    });
    expect(tokenCall.options.credentials).toBe('omit');
    expect(tokenCall.options.referrerPolicy).toBe('no-referrer');
    expect(tokenCall.options.keepalive).toBeUndefined();
    expect(tokenCall.options.body).toBeInstanceOf(URLSearchParams);
    const form = tokenCall.options.body;
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('auth-code-xyz');
    expect(form.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(form.get('code_verifier')).toBe(VERIFIER);
    expect(form.get('client_id')).toBe('public-client-id');
    expect(form.has('client_secret')).toBe(false);
    expect(form.get('client_secret')).toBeNull();

    const userinfoCall = calls[1];
    expect(userinfoCall.url).toBe(CONFIG.endpoints.userinfo);
    expect(userinfoCall.options.method).toBe('GET');
    expect(userinfoCall.options.headers).toEqual({
      Authorization: 'Bearer access-token-secret',
      Accept: 'application/json',
    });
    expect(userinfoCall.options.credentials).toBe('omit');
    expect(userinfoCall.options.referrerPolicy).toBe('no-referrer');

    expect(session).toBeInstanceOf(AuthSession);
    expect(session.accessToken).toBe('access-token-secret');
    expect(session.expiresAt).toBe(NOW + 3600 * 1000);
    expect(session.scope).toBe('openid profile inference-api');
    expect(session.user.subKey).toBe(createHash('sha256').update('user-sub-1').digest('hex'));
    expect(session.user.username).toBe('tester');
    expect(session.user.displayName).toBe('Test User');
    expect(session.isAuthorizedForInference()).toBe(true);
    expect(JSON.stringify(session.toJSON())).not.toContain('user-sub-1');
    expect(session.user).not.toHaveProperty('picture');
  });

  it('accepts missing token_type/scope and case-insensitive bearer, and ignores id_token', async () => {
    for (const payload of [
      { access_token: 'tok', expires_in: 60 },
      { access_token: 'tok', expires_in: 60, token_type: 'bearer', scope: 'inference-api' },
      { access_token: 'tok', expires_in: 60, token_type: 'BEARER', scope: 'openid inference-api', id_token: 'ignored-id-token' },
    ]) {
      const { fetchImpl } = createFetch({ token: () => response(payload) });
      const session = await completeAuthorization({
        code: 'code',
        state: STATE,
        pending: PENDING,
        config: CONFIG,
        redirectUri: REDIRECT_URI,
        now: () => NOW,
        fetchImpl,
      });
      expect(session.accessToken).toBe('tok');
      expect(JSON.stringify(session.toJSON())).not.toContain('ignored-id-token');
    }
  });

  it('rejects missing/malformed pending, expired pending, redirect/state mismatch and empty code', async () => {
    const { fetchImpl, calls } = createFetch();
    const base = {
      code: 'code',
      state: STATE,
      pending: PENDING,
      config: CONFIG,
      redirectUri: REDIRECT_URI,
      now: () => NOW,
      fetchImpl,
    };
    const cases = [
      [{ ...base, pending: null }, 'pending_missing'],
      [{ ...base, pending: {} }, 'pending_missing'],
      [{ ...base, pending: { ...PENDING, state: '' } }, 'pending_missing'],
      [{ ...base, pending: { ...PENDING, createdAt: Number.NaN } }, 'pending_missing'],
      [{ ...base, now: () => PENDING.createdAt + PENDING_TTL_MS }, 'pending_expired'],
      [{ ...base, now: () => PENDING.createdAt + PENDING_TTL_MS + 1 }, 'pending_expired'],
      [{ ...base, now: () => PENDING.createdAt - 1 }, 'pending_expired'],
      [{ ...base, state: 'other-state' }, 'state_mismatch'],
      [{ ...base, state: null }, 'state_mismatch'],
      [{ ...base, redirectUri: 'https://other.test/' }, 'state_mismatch'],
      [{ ...base, code: '' }, 'exchange_failed'],
      [{ ...base, code: '   ' }, 'exchange_failed'],
      [{ ...base, config: null }, 'config_missing'],
    ];
    for (const [args, expectedKind] of cases) {
      const error = await captureError(completeAuthorization(args));
      expect(error, expectedKind).toBeInstanceOf(AuthError);
      expect(error.kind).toBe(expectedKind);
      expect(error.message).not.toContain('code');
    }
    expect(calls).toHaveLength(0);
  });

  it('allows a pending flow exactly at its creation moment and within the TTL', async () => {
    const { fetchImpl } = createFetch();
    const session = await completeAuthorization({
      code: 'code',
      state: STATE,
      pending: PENDING,
      config: CONFIG,
      redirectUri: REDIRECT_URI,
      now: () => PENDING.createdAt + PENDING_TTL_MS - 1,
      fetchImpl,
    });
    expect(session).toBeInstanceOf(AuthSession);
  });

  it('maps token endpoint HTTP, invalid JSON and network failures without exposing raw bodies/tokens', async () => {
    const { fetchImpl: httpFetch } = createFetch({
      token: () => response({ error: 'invalid_grant', secret: 'RAW_SECRET_BODY' }, { ok: false, status: 400 }),
    });
    const httpError = await captureError(
      completeAuthorization({ code: 'code', state: STATE, pending: PENDING, config: CONFIG, redirectUri: REDIRECT_URI, now: () => NOW, fetchImpl: httpFetch }),
    );
    expect(httpError.kind).toBe('exchange_failed');
    expect(httpError.status).toBe(400);
    expect(httpError.message).not.toContain('RAW_SECRET_BODY');
    expect(httpError.message).not.toContain('code');

    const { fetchImpl: jsonFetch } = createFetch({
      token: () => response(null, { jsonError: true }),
    });
    const jsonError = await captureError(
      completeAuthorization({ code: 'code', state: STATE, pending: PENDING, config: CONFIG, redirectUri: REDIRECT_URI, now: () => NOW, fetchImpl: jsonFetch }),
    );
    expect(jsonError.kind).toBe('token_invalid');
    expect(jsonError.message).not.toContain('secret-token');

    const networkError = await captureError(
      completeAuthorization({
        code: 'code',
        state: STATE,
        pending: PENDING,
        config: CONFIG,
        redirectUri: REDIRECT_URI,
        now: () => NOW,
        fetchImpl: async () => {
          throw new Error('network down with secret');
        },
      }),
    );
    expect(networkError.kind).toBe('network');
    expect(networkError.message).toBe('Die Anmeldung erfordert eine Internetverbindung.');
    expect(networkError.message).not.toContain('secret');
  });

  it('validates token response fields and scope', async () => {
    const cases = [
      [null, 'token_invalid'],
      [[], 'token_invalid'],
      [{ expires_in: 60 }, 'token_invalid'],
      [{ access_token: '', expires_in: 60 }, 'token_invalid'],
      [{ access_token: '   ', expires_in: 60 }, 'token_invalid'],
      [{ access_token: 42, expires_in: 60 }, 'token_invalid'],
      [{ access_token: 'tok' }, 'token_invalid'],
      [{ access_token: 'tok', expires_in: 0 }, 'token_invalid'],
      [{ access_token: 'tok', expires_in: -5 }, 'token_invalid'],
      [{ access_token: 'tok', expires_in: '60' }, 'token_invalid'],
      [{ access_token: 'tok', expires_in: Number.POSITIVE_INFINITY }, 'token_invalid'],
      [{ access_token: 'tok', expires_in: 60, token_type: 'mac' }, 'token_invalid'],
      [{ access_token: 'tok', expires_in: 60, token_type: 42 }, 'token_invalid'],
      [{ access_token: 'tok', expires_in: 60, scope: 'openid profile' }, 'scope_missing'],
      [{ access_token: 'tok', expires_in: 60, scope: '' }, 'scope_missing'],
      [{ access_token: 'tok', expires_in: 60, scope: 42 }, 'token_invalid'],
    ];
    for (const [payload, expectedKind] of cases) {
      let userinfoCalls = 0;
      const { fetchImpl } = createFetch({
        token: () => response(payload),
        userinfo: () => {
          userinfoCalls += 1;
          return response(userinfoPayload());
        },
      });
      const error = await captureError(
        completeAuthorization({ code: 'code', state: STATE, pending: PENDING, config: CONFIG, redirectUri: REDIRECT_URI, now: () => NOW, fetchImpl }),
      );
      expect(error, JSON.stringify(payload)).toBeInstanceOf(AuthError);
      expect(error.kind).toBe(expectedKind);
      expect(userinfoCalls).toBe(0);
    }
  });

  it('maps userinfo failures and validates the sub claim', async () => {
    const scenarios = [
      { handler: () => response({ error: 'RAW_USERINFO_SECRET' }, { ok: false, status: 500 }), kind: 'userinfo_failed', status: 500 },
      { handler: () => response(null, { jsonError: true }), kind: 'userinfo_failed', status: null },
      { handler: () => response(null), kind: 'userinfo_failed', status: null },
      { handler: () => response([]), kind: 'userinfo_failed', status: null },
      { handler: () => response({}), kind: 'userinfo_failed', status: null },
      { handler: () => response({ sub: '' }), kind: 'userinfo_failed', status: null },
      { handler: () => response({ sub: 42 }), kind: 'userinfo_failed', status: null },
    ];
    for (const scenario of scenarios) {
      let calls = 0;
      const { fetchImpl } = createFetch({
        userinfo: () => {
          calls += 1;
          return scenario.handler();
        },
      });
      const error = await captureError(
        completeAuthorization({ code: 'code', state: STATE, pending: PENDING, config: CONFIG, redirectUri: REDIRECT_URI, now: () => NOW, fetchImpl }),
      );
      expect(error).toBeInstanceOf(AuthError);
      expect(error.kind).toBe(scenario.kind);
      expect(error.status).toBe(scenario.status);
      expect(error.message).not.toContain('RAW_USERINFO_SECRET');
      expect(calls).toBe(1);
    }

    const networkError = await captureError(
      completeAuthorization({
        code: 'code',
        state: STATE,
        pending: PENDING,
        config: CONFIG,
        redirectUri: REDIRECT_URI,
        now: () => NOW,
        fetchImpl: async (url) => {
          if (url === CONFIG.endpoints.token) {
            return response(tokenPayload());
          }
          throw new Error('userinfo offline');
        },
      }),
    );
    expect(networkError.kind).toBe('network');
    expect(networkError.message).not.toContain('access-token-secret');
  });

  it('defaults optional userinfo name fields to empty strings', async () => {
    const { fetchImpl } = createFetch({
      userinfo: () => response({ sub: 'only-sub', preferred_username: 42, name: null }),
    });
    const session = await completeAuthorization({
      code: 'code',
      state: STATE,
      pending: PENDING,
      config: CONFIG,
      redirectUri: REDIRECT_URI,
      now: () => NOW,
      fetchImpl,
    });
    expect(session.user.username).toBe('');
    expect(session.user.displayName).toBe('');
  });
});

describe('oauth-flow revokeSession (FR-2, NFR-4)', () => {
  const session = new AuthSession({
    accessToken: 'revoke-token-secret',
    expiresAt: NOW + 1000,
    scope: 'inference-api',
    user: { subKey: 'f'.repeat(64), username: 'u', displayName: 'U' },
  });

  it('posts form-encoded token fields with keepalive and credentials omit, no client secret', async () => {
    const { fetchImpl, calls } = createFetch();
    await revokeSession({ session, config: CONFIG, fetchImpl });
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call.url).toBe(CONFIG.endpoints.revoke);
    expect(call.options.method).toBe('POST');
    expect(call.options.headers).toEqual({
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    expect(call.options.credentials).toBe('omit');
    expect(call.options.keepalive).toBe(true);
    expect(call.options.referrerPolicy).toBe('no-referrer');
    const form = call.options.body;
    expect(form).toBeInstanceOf(URLSearchParams);
    expect(form.get('token')).toBe('revoke-token-secret');
    expect(form.get('client_id')).toBe('public-client-id');
    expect(form.get('token_type_hint')).toBe('access_token');
    expect(form.has('client_secret')).toBe(false);
  });

  it('swallows network failures and skips calls when session/config is missing', async () => {
    await expect(
      revokeSession({
        session,
        config: CONFIG,
        fetchImpl: async () => {
          throw new Error('offline');
        },
      }),
    ).resolves.toBeUndefined();

    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return response({});
    };
    await revokeSession({ session: null, config: CONFIG, fetchImpl });
    await revokeSession({ session, config: null, fetchImpl });
    await revokeSession({ session: { accessToken: '' }, config: CONFIG, fetchImpl });
    expect(calls).toBe(0);
  });
});
