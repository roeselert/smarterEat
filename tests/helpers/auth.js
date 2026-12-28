import { createHash } from 'node:crypto';
import { expect } from '@playwright/test';

export const AUTH_SESSION_KEY = 'smarter-eat:auth:session';
export const AUTH_PENDING_KEY = 'smarter-eat:auth:pending';
export const AUTH_NOTICE_KEY = 'smarter-eat:auth:notice';
export const AUTH_SEED_MARKER_KEY = '__smarter-eat-test-auth-seeded';

export const TEST_OAUTH_CLIENT_ID = 'test-hf-oauth-client';
export const TEST_OAUTH_SCOPES = 'openid profile inference-api';
export const TEST_ACCESS_TOKEN = 'hf_test_session_token_abc123';
export const TEST_SUB = 'hf-user-sub-alpha';
export const TEST_USERNAME = 'testnutzer';
export const TEST_DISPLAY_NAME = 'Test Nutzer';
export const FAR_FUTURE_EXPIRES_AT = 4_102_444_800_000;

export const OAUTH_AUTHORIZE_RE = /^https:\/\/huggingface\.co\/oauth\/authorize(?:\?.*)?$/;
export const OAUTH_TOKEN_RE = /^https:\/\/huggingface\.co\/oauth\/token(?:\?.*)?$/;
export const OAUTH_USERINFO_RE = /^https:\/\/huggingface\.co\/oauth\/userinfo(?:\?.*)?$/;
export const OAUTH_REVOKE_RE = /^https:\/\/huggingface\.co\/oauth\/revoke(?:\?.*)?$/;

const setupByPage = new WeakMap();

export function subKeyFor(sub) {
  return createHash('sha256').update(sub).digest('hex');
}

export function createSessionDTO({
  accessToken = TEST_ACCESS_TOKEN,
  expiresAt = FAR_FUTURE_EXPIRES_AT,
  scope = TEST_OAUTH_SCOPES,
  sub = TEST_SUB,
  username = TEST_USERNAME,
  displayName = TEST_DISPLAY_NAME,
} = {}) {
  return {
    accessToken,
    expiresAt,
    scope,
    user: {
      subKey: subKeyFor(sub),
      username,
      displayName,
    },
  };
}

export function defaultHuggingFaceVariables(overrides = {}) {
  return {
    OAUTH_CLIENT_ID: TEST_OAUTH_CLIENT_ID,
    OAUTH_SCOPES: TEST_OAUTH_SCOPES,
    ...overrides,
  };
}

export function parseFormBody(raw) {
  return Object.fromEntries(new URLSearchParams(raw ?? ''));
}

// CORS headers let the page's real fetch() calls to huggingface.co succeed
// against the mocked responses (credentials are omitted by the app).
function corsHeadersFor(request) {
  const origin = request.headers().origin;
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, content-type, accept',
    'Access-Control-Allow-Origin': origin || '*',
  };
  if (origin) {
    headers.Vary = 'Origin';
  }
  return headers;
}

async function handlePreflight(route, request) {
  if (request.method() !== 'OPTIONS') {
    return false;
  }
  await route.fulfill({
    status: 204,
    headers: corsHeadersFor(request),
    body: '',
  });
  return true;
}

/**
 * Mocks Hugging Face OAuth endpoints (authorize/token/userinfo/revoke) and can
 * inject `window.huggingface.variables` (FR-2, FR-12, NFR-1).
 */
export async function installOAuthMocks(page, options = {}) {
  const state = {
    sub: options.sub ?? TEST_SUB,
    username: options.username ?? TEST_USERNAME,
    displayName: options.displayName ?? TEST_DISPLAY_NAME,
    accessToken: options.accessToken ?? TEST_ACCESS_TOKEN,
    expiresIn: options.expiresIn ?? 480 * 60,
    tokenType: options.tokenType ?? 'Bearer',
    scope: options.scope ?? TEST_OAUTH_SCOPES,
    authorizeError: options.authorizeError ?? null,
    authorizeErrorDescription: options.authorizeErrorDescription ?? null,
    tokenStatus: options.tokenStatus ?? 200,
    tokenBody: options.tokenBody ?? null,
    tokenRawBody: options.tokenRawBody ?? null,
    userinfoStatus: options.userinfoStatus ?? 200,
    userinfoBody: options.userinfoBody ?? null,
    userinfoRawBody: options.userinfoRawBody ?? null,
    revokeStatus: options.revokeStatus ?? 200,
    revokeAbort: options.revokeAbort ?? false,
    networkFailure: options.networkFailure ?? null,
  };

  const authorizeRequests = [];
  const tokenRequests = [];
  const userinfoRequests = [];
  const revokeRequests = [];
  let codeCounter = 0;

  function defaultTokenBody() {
    const body = {
      access_token: state.accessToken,
      expires_in: state.expiresIn,
      scope: state.scope,
    };
    if (state.tokenType !== null && state.tokenType !== undefined) {
      body.token_type = state.tokenType;
    }
    return body;
  }

  function defaultUserinfoBody() {
    return {
      sub: state.sub,
      preferred_username: state.username,
      name: state.displayName,
      picture: 'https://cdn.example.test/avatar.png',
    };
  }

  await page.route(OAUTH_AUTHORIZE_RE, async (route) => {
    const request = route.request();
    if (await handlePreflight(route, request)) {
      return;
    }
    const url = new URL(request.url());
    const record = {
      url: request.url(),
      method: request.method(),
      headers: await request.allHeaders(),
      params: Object.fromEntries(url.searchParams.entries()),
    };
    authorizeRequests.push(record);
    if (state.networkFailure === 'authorize') {
      await route.abort('failed');
      return;
    }
    const redirectUri = url.searchParams.get('redirect_uri');
    if (!redirectUri) {
      await route.fulfill({ status: 400, contentType: 'text/plain', body: 'missing redirect' });
      return;
    }
    const destination = new URL(redirectUri);
    if (state.authorizeError) {
      destination.searchParams.set('error', state.authorizeError);
      if (state.authorizeErrorDescription) {
        destination.searchParams.set('error_description', state.authorizeErrorDescription);
      }
    } else {
      const code = options.code ?? `mock-auth-code-${++codeCounter}`;
      destination.searchParams.set('code', code);
      const stateParam = url.searchParams.get('state');
      if (stateParam) {
        destination.searchParams.set('state', stateParam);
      }
      if (options.redirectStateOverride) {
        destination.searchParams.set('state', options.redirectStateOverride);
      }
    }
    await route.fulfill({
      status: 302,
      headers: { Location: destination.toString(), ...corsHeadersFor(request) },
      body: '',
    });
  });

  await page.route(OAUTH_TOKEN_RE, async (route) => {
    const request = route.request();
    if (await handlePreflight(route, request)) {
      return;
    }
    const rawBody = request.postData() ?? '';
    const record = {
      url: request.url(),
      method: request.method(),
      headers: await request.allHeaders(),
      bodyText: rawBody,
      form: parseFormBody(rawBody),
    };
    tokenRequests.push(record);
    if (state.networkFailure === 'token') {
      await route.abort('failed');
      return;
    }
    const status = state.tokenStatus;
    const headers = {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...corsHeadersFor(request),
    };
    if (state.tokenRawBody !== null) {
      await route.fulfill({ status, headers, body: state.tokenRawBody });
      return;
    }
    const body = state.tokenBody !== null ? state.tokenBody : defaultTokenBody();
    await route.fulfill({
      status,
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  });

  await page.route(OAUTH_USERINFO_RE, async (route) => {
    const request = route.request();
    if (await handlePreflight(route, request)) {
      return;
    }
    const record = {
      url: request.url(),
      method: request.method(),
      headers: await request.allHeaders(),
    };
    userinfoRequests.push(record);
    if (state.networkFailure === 'userinfo') {
      await route.abort('failed');
      return;
    }
    const status = state.userinfoStatus;
    const headers = {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...corsHeadersFor(request),
    };
    if (state.userinfoRawBody !== null) {
      await route.fulfill({ status, headers, body: state.userinfoRawBody });
      return;
    }
    const expectedAuth = `Bearer ${state.accessToken}`;
    if (status < 400 && record.headers.authorization !== expectedAuth) {
      await route.fulfill({
        status: 401,
        headers,
        body: JSON.stringify({ error: 'invalid_token' }),
      });
      return;
    }
    const body = state.userinfoBody !== null ? state.userinfoBody : defaultUserinfoBody();
    await route.fulfill({
      status,
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  });

  await page.route(OAUTH_REVOKE_RE, async (route) => {
    const request = route.request();
    if (await handlePreflight(route, request)) {
      return;
    }
    const rawBody = request.postData() ?? '';
    revokeRequests.push({
      url: request.url(),
      method: request.method(),
      headers: await request.allHeaders(),
      bodyText: rawBody,
      form: parseFormBody(rawBody),
    });
    if (state.revokeAbort) {
      await route.abort('failed');
      return;
    }
    await route.fulfill({
      status: state.revokeStatus,
      headers: { 'Content-Type': 'application/json', ...corsHeadersFor(request) },
      body: '{}',
    });
  });

  return {
    state,
    authorizeRequests,
    tokenRequests,
    userinfoRequests,
    revokeRequests,
    setAuthorizeError(error, description = null) {
      state.authorizeError = error;
      state.authorizeErrorDescription = description;
    },
    clearAuthorizeError() {
      state.authorizeError = null;
      state.authorizeErrorDescription = null;
    },
    setTokenResponse({ status = 200, body = null, rawBody = null } = {}) {
      state.tokenStatus = status;
      state.tokenBody = body;
      state.tokenRawBody = rawBody;
    },
    setUserinfoResponse({ status = 200, body = null, rawBody = null } = {}) {
      state.userinfoStatus = status;
      state.userinfoBody = body;
      state.userinfoRawBody = rawBody;
    },
    setUser(overrides = {}) {
      Object.assign(state, overrides);
    },
  };
}

export async function seedSessionInPage(page, session = createSessionDTO()) {
  await page.addInitScript(
    ({ markerKey, sessionKey, dto }) => {
      try {
        if (window.sessionStorage.getItem(markerKey) === '1') {
          return;
        }
        window.sessionStorage.setItem(sessionKey, JSON.stringify(dto));
        window.sessionStorage.setItem(markerKey, '1');
      } catch {
        // Test seeding is skipped if storage is unavailable.
      }
    },
    { markerKey: AUTH_SEED_MARKER_KEY, sessionKey: AUTH_SESSION_KEY, dto: session },
  );
}

export async function injectHuggingFaceVariables(page, variables) {
  await page.addInitScript((vars) => {
    window.huggingface = { variables: vars };
  }, variables);
}

/**
 * Installs the complete test auth environment before the first navigation:
 * window.huggingface.variables, mocked OAuth endpoints and (optionally) a
 * pre-seeded session in sessionStorage. Existing tests are authenticated by
 * default via ensureTestAuth().
 */
export async function setupTestAuth(page, options = {}) {
  const {
    authenticated = true,
    session: sessionOptions = {},
    variables = defaultHuggingFaceVariables(),
    oauthOptions = {},
    seedOnce = true,
  } = options;

  if (variables !== null) {
    await injectHuggingFaceVariables(page, variables);
  }
  const oauth = await installOAuthMocks(page, oauthOptions);
  if (authenticated) {
    const session = createSessionDTO(sessionOptions);
    if (seedOnce) {
      await seedSessionInPage(page, session);
    } else {
      await page.addInitScript(
        ({ sessionKey, dto }) => {
          try {
            window.sessionStorage.setItem(sessionKey, JSON.stringify(dto));
          } catch {
            // Storage unavailable.
          }
        },
        { sessionKey: AUTH_SESSION_KEY, dto: session },
      );
    }
  }
  const context = { oauth, options, authenticated };
  setupByPage.set(page, context);
  return context;
}

export async function ensureTestAuth(page, options = {}) {
  const existing = setupByPage.get(page);
  if (existing) {
    return existing;
  }
  return setupTestAuth(page, options);
}

export function getTestAuth(page) {
  return setupByPage.get(page) ?? null;
}

export async function readStoredSession(page) {
  return page.evaluate((key) => {
    const raw = window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, AUTH_SESSION_KEY);
}

export async function readStoredPending(page) {
  return page.evaluate((key) => {
    const raw = window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, AUTH_PENDING_KEY);
}

export async function readStoredNotice(page) {
  return page.evaluate((key) => window.sessionStorage.getItem(key), AUTH_NOTICE_KEY);
}

export async function dumpSessionStorage(page) {
  return page.evaluate(() => Object.fromEntries(Object.entries(window.sessionStorage)));
}

export async function dumpLocalStorage(page) {
  return page.evaluate(() => Object.fromEntries(Object.entries(window.localStorage)));
}

export async function dumpCookies(context) {
  return context.cookies();
}

export async function listIndexedDbNames(page) {
  return page.evaluate(async () => {
    if (!window.indexedDB || typeof window.indexedDB.databases !== 'function') {
      return [];
    }
    const entries = await window.indexedDB.databases();
    return entries.map((entry) => entry.name).filter(Boolean).sort();
  });
}

export async function clearTestSessionStorage(page) {
  await page.evaluate((keys) => {
    for (const key of keys) {
      window.sessionStorage.removeItem(key);
    }
  }, [AUTH_SESSION_KEY, AUTH_PENDING_KEY, AUTH_NOTICE_KEY]);
}

export async function seedSessionStorageValue(page, key, value) {
  await page.addInitScript(
    ({ storageKey, storageValue }) => {
      try {
        window.sessionStorage.setItem(
          storageKey,
          typeof storageValue === 'string'
            ? storageValue
            : JSON.stringify(storageValue),
        );
      } catch {
        // Storage unavailable; the callback test will observe the error.
      }
    },
    { storageKey: key, storageValue: value },
  );
}

export const IDB_JOURNAL_KEY = '__smarter-eat-test-idb-journal';

export async function installIdbJournal(page) {
  await page.addInitScript((journalKey) => {
    try {
      if (window.top !== window.self) {
        return;
      }
      const readLog = () => {
        try {
          return JSON.parse(window.sessionStorage.getItem(journalKey) ?? '[]');
        } catch {
          return [];
        }
      };
      const writeLog = (entries) => {
        try {
          window.sessionStorage.setItem(journalKey, JSON.stringify(entries));
        } catch {
          // Journal persistence is test-only best-effort.
        }
      };
      const proto = window.IDBFactory?.prototype;
      if (!proto || proto.__smarterEatJournalWrapped) {
        return;
      }
      proto.__smarterEatJournalWrapped = true;
      const originalOpen = proto.open;
      const originalDelete = proto.deleteDatabase;
      proto.open = function open(name, ...rest) {
        const entries = readLog();
        entries.push({ op: 'open', name: String(name) });
        writeLog(entries);
        return originalOpen.call(this, name, ...rest);
      };
      proto.deleteDatabase = function deleteDatabase(name) {
        const entries = readLog();
        entries.push({ op: 'deleteDatabase', name: String(name) });
        writeLog(entries);
        return originalDelete.call(this, name);
      };
    } catch {
      // Test journaling must never affect app behavior.
    }
  }, IDB_JOURNAL_KEY);
}

export async function readIdbJournal(page) {
  return page.evaluate((journalKey) => {
    try {
      return JSON.parse(window.sessionStorage.getItem(journalKey) ?? '[]');
    } catch {
      return [];
    }
  }, IDB_JOURNAL_KEY);
}

export async function clearIdbJournal(page) {
  await page.evaluate((journalKey) => {
    try {
      window.sessionStorage.removeItem(journalKey);
    } catch {
      // Storage unavailable.
    }
  }, IDB_JOURNAL_KEY);
}

/**
 * Scans all IndexedDB databases accessible to the page for any of the given
 * secret strings. Used by token-leak tests (FR-2, NFR-1, NFR-9).
 */
export async function scanIndexedDbForStrings(page, needles) {
  const secrets = (Array.isArray(needles) ? needles : [needles]).filter(
    (needle) => typeof needle === 'string' && needle.length > 0,
  );
  if (secrets.length === 0) {
    return [];
  }
  return page.evaluate(async (needlesToFind) => {
    const leaks = [];
    if (!window.indexedDB || typeof window.indexedDB.databases !== 'function') {
      return leaks;
    }
    const decoder = new TextDecoder('utf-8', { fatal: false });
    const matchesAny = (text) => needlesToFind.some((needle) => text.includes(needle));
    async function decode(value) {
      if (typeof value === 'string') {
        return value;
      }
      if (value instanceof ArrayBuffer) {
        return decoder.decode(new Uint8Array(value));
      }
      if (ArrayBuffer.isView(value)) {
        return decoder.decode(
          new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
        );
      }
      if (typeof Blob !== 'undefined' && value instanceof Blob) {
        try {
          return await value.text();
        } catch {
          return '';
        }
      }
      return null;
    }
    async function inspect(value, path, depth) {
      if (depth > 6 || value === null || value === undefined) {
        return;
      }
      const text = await decode(value);
      if (text !== null) {
        if (matchesAny(text)) {
          leaks.push(path);
        }
        return;
      }
      if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
          await inspect(value[index], `${path}[${index}]`, depth + 1);
        }
        return;
      }
      if (typeof value === 'object') {
        for (const [key, entry] of Object.entries(value)) {
          if (matchesAny(key)) {
            leaks.push(`${path}.key:${key}`);
          }
          await inspect(entry, `${path}.${key}`, depth + 1);
        }
      }
    }
    const names = (await window.indexedDB.databases())
      .map((entry) => entry?.name)
      .filter((name) => typeof name === 'string' && name.length > 0);
    for (const name of names) {
      if (matchesAny(name)) {
        leaks.push(`db-name:${name}`);
      }
      let db;
      try {
        db = await new Promise((resolve, reject) => {
          const request = window.indexedDB.open(name);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
          request.onblocked = () => reject(new Error('blocked'));
        });
      } catch {
        continue;
      }
      try {
        for (const storeName of [...db.objectStoreNames]) {
          let values;
          try {
            values = await new Promise((resolve, reject) => {
              const tx = db.transaction(storeName, 'readonly');
              const request = tx.objectStore(storeName).getAll();
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
          } catch {
            continue;
          }
          for (let index = 0; index < values.length; index += 1) {
            await inspect(values[index], `${name}/${storeName}[${index}]`, 0);
          }
        }
      } finally {
        db.close();
      }
    }
    return leaks;
  }, secrets);
}

export async function scanIndexedDbForString(page, needle) {
  return scanIndexedDbForStrings(page, [needle]);
}

/**
 * Scans every Service Worker cache (names, request URLs and response bodies)
 * for any of the given secret strings (FR-2, FR-17, NFR-1).
 */
export async function scanCachesForStrings(page, needles) {
  const secrets = (Array.isArray(needles) ? needles : [needles]).filter(
    (needle) => typeof needle === 'string' && needle.length > 0,
  );
  if (secrets.length === 0) {
    return [];
  }
  return page.evaluate(async (needlesToFind) => {
    const leaks = [];
    const matchesAny = (text) => needlesToFind.some((needle) => text.includes(needle));
    for (const name of await caches.keys()) {
      if (matchesAny(name)) {
        leaks.push(`cache-name:${name}`);
      }
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        if (matchesAny(request.url)) {
          leaks.push(`url:${request.url}`);
        }
        const response = await cache.match(request);
        if (response) {
          const text = await response.clone().text();
          if (matchesAny(text)) {
            leaks.push(`body:${request.url}`);
          }
        }
      }
    }
    return leaks;
  }, secrets);
}

/**
 * Performs the mocked top-level OAuth login through the visible gate button.
 * Returns once the authenticated app shell (today-view) is visible.
 */
export async function signInThroughUi(page, { expectApp = true } = {}) {
  await page.getByTestId('login-button').click();
  if (expectApp) {
    await expect(page.getByTestId('today-view')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('startup-error')).toHaveCount(0);
  }
}

export async function logoutThroughUi(page) {
  await page.getByTestId('logout-button').click();
  await expect(page.getByTestId('login-gate')).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId('startup-error')).toHaveCount(0);
}

export async function loginAsUser(page, overrides = {}) {
  const auth = getTestAuth(page);
  if (!auth) {
    throw new Error('Test-Auth muss vor loginAsUser initialisiert sein.');
  }
  auth.oauth.setUser(overrides);
  await signInThroughUi(page);
}

export async function openLoginGate(page, options = {}) {
  const context = await setupTestAuth(page, {
    ...options,
    authenticated: false,
  });
  await page.goto('./');
  await expect(page.getByTestId('login-gate')).toBeVisible();
  return context;
}

/**
 * Creates an IndexedDB database with a marker object store and resolves when
 * the database is open, used to simulate legacy data before login (FR-3).
 */
export async function seedIndexedDb(page, name, storeName = 'legacy-store') {
  await page.evaluate(
    async ({ dbName, store }) => {
      await new Promise((resolve, reject) => {
        const request = window.indexedDB.open(dbName, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore(store);
        };
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(store, 'readwrite');
          tx.objectStore(store).put({ marker: 'legacy-token-value' }, 'token');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        request.onerror = () => reject(request.error);
      });
    },
    { dbName: name, store: storeName },
  );
}
