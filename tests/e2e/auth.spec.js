import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import {
  FIXED_NOW,
  TEST_AI_ACCESS_TOKEN,
  getCspViolations,
  installClock,
  installDiagnostics,
  waitForServiceWorker,
} from '../helpers/app.js';
import {
  AUTH_NOTICE_KEY,
  AUTH_PENDING_KEY,
  AUTH_SESSION_KEY,
  OAUTH_AUTHORIZE_RE,
  TEST_ACCESS_TOKEN,
  TEST_DISPLAY_NAME,
  TEST_OAUTH_CLIENT_ID,
  TEST_SUB,
  TEST_USERNAME,
  dumpCookies,
  dumpLocalStorage,
  dumpSessionStorage,
  installIdbJournal,
  listIndexedDbNames,
  logoutThroughUi,
  readIdbJournal,
  readStoredNotice,
  readStoredPending,
  readStoredSession,
  scanCachesForStrings,
  scanIndexedDbForStrings,
  seedSessionStorageValue,
  setupTestAuth,
  signInThroughUi,
  subKeyFor,
} from '../helpers/auth.js';

const APP_BASE_URL = 'http://127.0.0.1:4173/smarter-eat/';

function sha256Base64Url(value) {
  return createHash('sha256').update(value).digest('base64url');
}

test.describe('Hugging Face OAuth gate and session lifecycle', () => {
  test('FR-2/NFR-9: clean context renders only the German login gate without PGlite, IndexedDB or OAuth requests', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await installIdbJournal(page);
    const { oauth } = await setupTestAuth(page, { authenticated: false });

    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Anmeldung erforderlich' })).toBeVisible();
    await expect(page.getByText(
      'Melde dich mit deinem Hugging Face Konto an. Deine Daten werden pro Konto nur lokal in diesem Browser gespeichert.',
    )).toBeVisible();
    await expect(page.getByTestId('login-button')).toHaveText(
      'Mit Hugging Face anmelden',
    );
    await expect(page.getByTestId('login-button')).toBeEnabled();
    await expect(page.getByTestId('login-error')).toHaveText('');
    await expect(page.getByTestId('login-status')).toHaveText('');
    await expect(page.getByTestId('startup-error')).toHaveCount(0);
    await expect(page.getByTestId('today-view')).toHaveCount(0);
    await expect(page.getByTestId('profile-gate')).toHaveCount(0);
    await expect(page.locator('nav')).toHaveCount(0);
    await expect(page.getByTestId('data-route')).toHaveCount(0);

    // The app-shell module graph statically imports helper modules (including
    // pglite-loader.js), but must not load PGlite runtime assets or open a DB.
    const pgliteRuntimeRequests = diagnostics.requests.filter(
      (request) =>
        request.url.includes('/vendor/pglite/') ||
        /\/pglite\.(?:wasm|data)(?:[?#]|$)/.test(request.url),
    );
    expect(pgliteRuntimeRequests).toEqual([]);
    expect(await listIndexedDbNames(page)).toEqual([]);
    expect(await readIdbJournal(page)).toEqual([]);
    expect(oauth.authorizeRequests).toHaveLength(0);
    expect(oauth.tokenRequests).toHaveLength(0);
    expect(oauth.userinfoRequests).toHaveLength(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-2/FR-9/NFR-1: top-level login sends PKCE authorize, exchanges code, fetches userinfo, stores session, cleans URL and leaks no secrets', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const { oauth } = await setupTestAuth(page, { authenticated: false });
    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();

    // Intercept the authorize navigation with 204 so the document stays alive
    // while the loading state is observable; the second attempt follows the
    // mocked OAuth redirect.
    const authorizeUrls = [];
    await page.route(OAUTH_AUTHORIZE_RE, async (route) => {
      if (authorizeUrls.length === 0) {
        authorizeUrls.push(route.request().url());
        await route.fulfill({ status: 204, body: '' });
        return;
      }
      await route.fallback();
    });

    await page.getByTestId('login-button').click();
    await expect
      .poll(() => authorizeUrls.length, {
        message: 'Authorize-Anfrage nicht beobachtet',
      })
      .toBe(1);
    const pending = await readStoredPending(page);
    expect(pending).not.toBeNull();
    expect(pending.state.length).toBeGreaterThan(20);
    expect(pending.codeVerifier.length).toBeGreaterThan(30);
    expect(pending.redirectUri).toBe(APP_BASE_URL);
    expect(Number.isFinite(pending.createdAt)).toBe(true);
    await expect(page.getByTestId('login-status')).toHaveText(
      'Anmeldung mit Hugging Face läuft …',
    );
    await expect(page.getByTestId('login-button')).toBeDisabled();
    await page.goto(authorizeUrls[0]);

    await expect(page.getByTestId('today-view')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await expect(page.getByTestId('account-status')).toHaveText(
      `Angemeldet als ${TEST_USERNAME}`,
    );
    await expect(page.getByTestId('logout-button')).toHaveText('Abmelden');

    expect(oauth.authorizeRequests).toHaveLength(1);
    expect(oauth.tokenRequests).toHaveLength(1);
    expect(oauth.userinfoRequests).toHaveLength(1);
    expect(oauth.revokeRequests).toHaveLength(0);

    const authorize = oauth.authorizeRequests[0];
    expect(authorize.method).toBe('GET');
    expect(authorize.params.client_id).toBe(TEST_OAUTH_CLIENT_ID);
    expect(authorize.params.response_type).toBe('code');
    expect(authorize.params.redirect_uri).toBe(APP_BASE_URL);
    expect(authorize.params.scope.split(/\s+/)).toEqual(
      expect.arrayContaining(['openid', 'profile', 'inference-api']),
    );
    expect(authorize.params.state).toBe(pending.state);
    expect(authorize.params.code_challenge_method).toBe('S256');
    expect(authorize.params.code_challenge).toBe(
      sha256Base64Url(pending.codeVerifier),
    );
    expect(authorize.params.code_challenge).not.toBe(pending.codeVerifier);
    expect(authorize.url).not.toContain('client_secret');
    expect(authorize.params.client_secret).toBeUndefined();

    const token = oauth.tokenRequests[0];
    expect(token.method).toBe('POST');
    expect(token.url).toBe('https://huggingface.co/oauth/token');
    expect(token.headers['content-type']).toBe(
      'application/x-www-form-urlencoded',
    );
    expect(token.headers.accept).toBe('application/json');
    expect(token.form).toEqual({
      grant_type: 'authorization_code',
      code: 'mock-auth-code-1',
      redirect_uri: APP_BASE_URL,
      code_verifier: pending.codeVerifier,
      client_id: TEST_OAUTH_CLIENT_ID,
    });
    expect(token.form.client_secret).toBeUndefined();
    expect(token.bodyText).not.toContain('client_secret');

    const userinfo = oauth.userinfoRequests[0];
    expect(userinfo.method).toBe('GET');
    expect(userinfo.url).toBe('https://huggingface.co/oauth/userinfo');
    expect(userinfo.headers.authorization).toBe(
      `Bearer ${TEST_ACCESS_TOKEN}`,
    );
    expect(userinfo.headers.accept).toBe('application/json');

    const storedSession = await readStoredSession(page);
    expect(storedSession.accessToken).toBe(TEST_ACCESS_TOKEN);
    expect(storedSession.scope).toBe('openid profile inference-api');
    expect(storedSession.expiresAt).toBeGreaterThan(
      Date.now() + 470 * 60 * 1000,
    );
    expect(storedSession.user).toEqual({
      subKey: subKeyFor(TEST_SUB),
      username: TEST_USERNAME,
      displayName: TEST_DISPLAY_NAME,
    });
    expect(storedSession.user.subKey).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(storedSession)).not.toContain(TEST_SUB);
    expect(await readStoredPending(page)).toBeNull();
    expect(await readStoredNotice(page)).toBeNull();
    expect(new URL(page.url()).search).toBe('');
    expect(page.url()).toBe(APP_BASE_URL);

    // Secrets exist only in sessionStorage while the session is active.
    const sessionEntries = await dumpSessionStorage(page);
    expect(Object.keys(sessionEntries)).toEqual([AUTH_SESSION_KEY]);
    expect(sessionEntries[AUTH_SESSION_KEY]).toContain(TEST_ACCESS_TOKEN);
    expect(await dumpLocalStorage(page)).toEqual({});
    expect(await dumpCookies(context)).toEqual([]);
    expect(await page.locator('html').innerHTML()).not.toContain(TEST_ACCESS_TOKEN);
    expect(await page.evaluate(() => document.body.innerText)).not.toContain(
      TEST_ACCESS_TOKEN,
    );
    const pageUrl = page.url();
    for (const secret of [
      TEST_ACCESS_TOKEN,
      pending.codeVerifier,
      pending.state,
      'mock-auth-code-1',
    ]) {
      expect(pageUrl).not.toContain(secret);
      expect(diagnostics.consoleText()).not.toContain(secret);
      expect(JSON.stringify(diagnostics.pageErrors)).not.toContain(secret);
    }
    expect(
      await scanIndexedDbForStrings(page, [
        TEST_ACCESS_TOKEN,
        pending.codeVerifier,
        pending.state,
        'mock-auth-code-1',
      ]),
    ).toEqual([]);
    await waitForServiceWorker(page);
    expect(
      await scanCachesForStrings(page, [
        TEST_ACCESS_TOKEN,
        pending.codeVerifier,
        pending.state,
        'mock-auth-code-1',
      ]),
    ).toEqual([]);

    // Session restores on reload in the same tab without OAuth requests.
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('account-status')).toHaveText(
      `Angemeldet als ${TEST_USERNAME}`,
    );
    expect(oauth.authorizeRequests).toHaveLength(1);
    expect(oauth.tokenRequests).toHaveLength(1);
    expect(oauth.userinfoRequests).toHaveLength(1);
    expect(oauth.revokeRequests).toHaveLength(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-2/NFR-5: missing OAuth config shows German configuration errors and never starts OAuth', async ({
    context,
  }) => {
    const scenarios = [
      {
        label: 'keine Variablen',
        variables: null,
        expected:
          'Die Hugging-Face-Anmeldung ist in dieser Umgebung nicht konfiguriert.',
      },
      {
        label: 'fehlende client id',
        variables: { OAUTH_SCOPES: 'openid profile inference-api' },
        expected:
          'Die Hugging-Face-Anmeldung ist in dieser Umgebung nicht konfiguriert.',
      },
      {
        label: 'fehlender inference-api scope',
        variables: { OAUTH_CLIENT_ID: TEST_OAUTH_CLIENT_ID, OAUTH_SCOPES: 'openid profile' },
        expected:
          'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
      },
    ];
    for (const scenario of scenarios) {
      const page = await context.newPage();
      try {
        const diagnostics = await installDiagnostics(page);
        const { oauth } = await setupTestAuth(page, {
          authenticated: false,
          variables: scenario.variables,
        });
        await page.goto('./');
        await expect(page.getByTestId('login-gate')).toBeVisible();
        await expect(page.getByTestId('login-error')).toHaveText(
          scenario.expected,
        );
        await expect(page.getByTestId('today-view')).toHaveCount(0);

        await page.getByTestId('login-button').click();
        await expect(page.getByTestId('login-error')).toHaveText(
          scenario.expected,
        );
        await expect(page.getByTestId('login-button')).toBeEnabled();
        expect(oauth.authorizeRequests).toHaveLength(0);
        expect(oauth.tokenRequests).toHaveLength(0);
        expect(await readStoredSession(page)).toBeNull();
        expect(await readStoredPending(page)).toBeNull();
        expect(diagnostics.pageErrors).toEqual([]);
      } finally {
        await page.close();
      }
    }
  });

  test('FR-2/NFR-4/NFR-8: negative callbacks and token/userinfo failures keep gate, store no session and expose no raw bodies', async ({
    context,
  }) => {
    const RAW_DESCRIPTION = 'RAW_ERROR_DESCRIPTION_SECRET_9911';
    const RAW_TOKEN_BODY = 'RAW_TOKEN_EXCHANGE_BODY_SECRET_9922';
    const RAW_USERINFO_BODY = 'RAW_USERINFO_BODY_SECRET_9933';

    const scenarios = [
      {
        label: 'access_denied callback error',
        oauthOptions: { authorizeError: 'access_denied' },
        expected: 'Die Anmeldung wurde abgebrochen.',
        expectedTokenRequests: 0,
        expectedUserinfoRequests: 0,
      },
      {
        label: 'server_error callback error with raw description',
        oauthOptions: {
          authorizeError: 'server_error',
          authorizeErrorDescription: RAW_DESCRIPTION,
        },
        expected:
          'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
        forbidden: [RAW_DESCRIPTION],
        expectedTokenRequests: 0,
        expectedUserinfoRequests: 0,
      },
      {
        label: 'state mismatch',
        oauthOptions: { redirectStateOverride: 'tampered-state-value' },
        expected:
          'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
        expectedTokenRequests: 0,
        expectedUserinfoRequests: 0,
      },
      {
        label: 'callback without pending',
        directCallback: './?code=mock-code-without-pending&state=unknown-state',
        expected:
          'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
        expectedTokenRequests: 0,
      },
      {
        label: 'expired pending',
        pending: {
          state: 'expired-state-value',
          codeVerifier: 'v'.repeat(43),
          redirectUri: APP_BASE_URL,
          createdAt: Date.now() - 11 * 60 * 1000,
        },
        directCallback: './?code=mock-code-expired&state=expired-state-value',
        expected:
          'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
        expectedTokenRequests: 0,
      },
      {
        label: 'token endpoint 400 with raw body',
        oauthOptions: {
          tokenStatus: 400,
          tokenRawBody: `{"error":"invalid_grant","secret":"${RAW_TOKEN_BODY}"}`,
        },
        expected:
          'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
        forbidden: [RAW_TOKEN_BODY],
        expectedUserinfoRequests: 0,
      },
      {
        label: 'token endpoint invalid JSON',
        oauthOptions: {
          tokenStatus: 200,
          tokenRawBody: `${RAW_TOKEN_BODY} not-json`,
        },
        expected:
          'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
        forbidden: [RAW_TOKEN_BODY],
        expectedUserinfoRequests: 0,
      },
      {
        label: 'token response without inference-api scope',
        oauthOptions: {
          tokenBody: {
            access_token: TEST_ACCESS_TOKEN,
            expires_in: 3600,
            token_type: 'Bearer',
            scope: 'openid profile',
          },
        },
        expected:
          'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
        expectedUserinfoRequests: 0,
      },
      {
        label: 'token response with wrong token type',
        oauthOptions: {
          tokenBody: {
            access_token: TEST_ACCESS_TOKEN,
            expires_in: 3600,
            token_type: 'MAC',
            scope: 'openid profile inference-api',
          },
        },
        expected:
          'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
        expectedUserinfoRequests: 0,
      },
      {
        label: 'token network failure',
        oauthOptions: { networkFailure: 'token' },
        expected: 'Die Anmeldung erfordert eine Internetverbindung.',
        expectedUserinfoRequests: 0,
      },
      {
        label: 'userinfo endpoint 500 with raw body',
        oauthOptions: {
          userinfoStatus: 500,
          userinfoRawBody: `{"error":"server","secret":"${RAW_USERINFO_BODY}"}`,
        },
        expected:
          'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.',
        forbidden: [RAW_USERINFO_BODY],
      },
      {
        label: 'userinfo network failure',
        oauthOptions: { networkFailure: 'userinfo' },
        expected: 'Die Anmeldung erfordert eine Internetverbindung.',
      },
    ];

    for (const scenario of scenarios) {
      const page = await context.newPage();
      try {
        const diagnostics = await installDiagnostics(page);
        const { oauth } = await setupTestAuth(page, {
          authenticated: false,
          oauthOptions: scenario.oauthOptions ?? {},
        });
        if (scenario.pending) {
          await seedSessionStorageValue(page, AUTH_PENDING_KEY, scenario.pending);
        }

        if (scenario.directCallback) {
          await page.goto(scenario.directCallback);
        } else {
          await page.goto('./');
          await expect(page.getByTestId('login-gate')).toBeVisible();
          await page.getByTestId('login-button').click();
        }

        await expect(page.getByTestId('login-error'), scenario.label).toHaveText(
          scenario.expected,
        );
        await expect(page.getByTestId('login-gate')).toBeVisible();
        await expect(page.getByTestId('today-view')).toHaveCount(0);
        await expect(page.getByTestId('startup-error')).toHaveCount(0);
        await expect.poll(() => new URL(page.url()).search, {
          message: `URL nicht bereinigt bei ${scenario.label}`,
        }).toBe('');
        expect(new URL(page.url()).pathname).toBe('/smarter-eat/');
        expect(await readStoredSession(page)).toBeNull();
        expect(await readStoredPending(page)).toBeNull();
        expect(await readStoredNotice(page)).toBeNull();
        expect(oauth.tokenRequests).toHaveLength(
          scenario.expectedTokenRequests ?? 1,
        );
        expect(oauth.userinfoRequests).toHaveLength(
          scenario.expectedUserinfoRequests ?? oauth.tokenRequests.length,
        );
        expect(oauth.revokeRequests).toHaveLength(0);
        expect(
          diagnostics.requests.filter((request) =>
            request.url.includes('/vendor/pglite/'),
          ),
        ).toEqual([]);

        const bodyText = await page.evaluate(() => document.body.innerText);
        const html = await page.locator('html').innerHTML();
        for (const marker of [
          ...(scenario.forbidden ?? []),
          'RAW_TOKEN_EXCHANGE_BODY_SECRET_9922',
          'RAW_USERINFO_BODY_SECRET_9933',
        ]) {
          expect(bodyText, `${scenario.label} DOM`).not.toContain(marker);
          expect(html, `${scenario.label} HTML`).not.toContain(marker);
          expect(diagnostics.consoleText(), `${scenario.label} console`).not.toContain(
            marker,
          );
        }
        expect(
          await scanIndexedDbForStrings(page, [TEST_ACCESS_TOKEN, 'mock-auth-code-1']),
        ).toEqual([]);
        expect(diagnostics.pageErrors).toEqual([]);
        expect(await getCspViolations(page)).toEqual([]);
      } finally {
        await page.close();
      }
    }
  });

  test('FR-2/NFR-4: expired session timer and visibility recheck clear session, show German notice and preserve user DB', async ({
    context,
  }) => {
    const subKey = subKeyFor(TEST_SUB);
    const dataDirName = `/pglite/smarter-eat-user-${subKey}`;

    // Expiry via lifecycle timer.
    const timerPage = await context.newPage();
    try {
      const expiresAt = FIXED_NOW.getTime() + 60_000;
      await setupTestAuth(timerPage, {
        authenticated: true,
        session: { expiresAt },
      });
      await installClock(timerPage, FIXED_NOW);
      await timerPage.goto('./');
      await expect(timerPage.getByTestId('today-view')).toBeVisible();
      await expect(timerPage.getByTestId('account-status')).toHaveText(
        `Angemeldet als ${TEST_USERNAME}`,
      );
      expect(await readStoredSession(timerPage)).not.toBeNull();
      const dbNamesBefore = await listIndexedDbNames(timerPage);
      expect(
        dbNamesBefore.some((name) => name.includes(`smarter-eat-user-${subKey}`)),
      ).toBe(true);

      await timerPage.clock.fastForward(61_000);
      await expect(timerPage.getByTestId('login-gate')).toBeVisible({
        timeout: 20000,
      });
      await expect(timerPage.getByTestId('login-status')).toHaveText(
        'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
      );
      await expect(timerPage.getByTestId('today-view')).toHaveCount(0);
      expect(await readStoredSession(timerPage)).toBeNull();
      expect(await readStoredPending(timerPage)).toBeNull();
      expect(await readStoredNotice(timerPage)).toBeNull();
      expect(new URL(timerPage.url()).search).toBe('');
      const dbNamesAfter = await listIndexedDbNames(timerPage);
      expect(
        dbNamesAfter.some((name) => name.includes(`smarter-eat-user-${subKey}`)),
      ).toBe(true);
      expect(dbNamesAfter).not.toContain('/pglite/smarter-eat');
      expect(dbNamesAfter).not.toContain('smarter-eat');
      void dataDirName;
    } finally {
      await timerPage.close();
    }

    // Expiry detected on visibilitychange using a clock jump.
    const visibilityPage = await context.newPage();
    try {
      const expiresAt = FIXED_NOW.getTime() + 30_000;
      await setupTestAuth(visibilityPage, {
        authenticated: true,
        session: { expiresAt },
      });
      await installClock(visibilityPage, FIXED_NOW);
      await visibilityPage.goto('./');
      await expect(visibilityPage.getByTestId('today-view')).toBeVisible();
      expect(await readStoredSession(visibilityPage)).not.toBeNull();

      await visibilityPage.clock.setSystemTime(
        new Date(FIXED_NOW.getTime() + 31_000),
      );
      await visibilityPage.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await expect(visibilityPage.getByTestId('login-gate')).toBeVisible({
        timeout: 20000,
      });
      await expect(visibilityPage.getByTestId('login-status')).toHaveText(
        'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
      );
      expect(await readStoredSession(visibilityPage)).toBeNull();
      expect(await readStoredNotice(visibilityPage)).toBeNull();
    } finally {
      await visibilityPage.close();
    }
  });

  test('FR-2/NFR-4: logout calls revoke best-effort, clears session, keeps user DB and returns to login gate', async ({
    context,
  }) => {
    const page = await context.newPage();
    try {
      const diagnostics = await installDiagnostics(page);
      const { oauth } = await setupTestAuth(page, { authenticated: false });
      await page.goto('./');
      await expect(page.getByTestId('login-gate')).toBeVisible();
      await signInThroughUi(page);
      await expect(page.getByTestId('profile-gate')).toBeVisible();
      await waitForServiceWorker(page);

      const dbNamesBefore = await listIndexedDbNames(page);
      expect(
        dbNamesBefore.some((name) =>
          name.includes(`smarter-eat-user-${subKeyFor(TEST_SUB)}`),
        ),
      ).toBe(true);

      await logoutThroughUi(page);
      await expect(page.getByTestId('login-gate')).toBeVisible();
      await expect(page.getByTestId('login-button')).toBeEnabled();
      await expect(page.getByTestId('login-status')).toHaveText('');
      await expect(page.getByTestId('login-error')).toHaveText('');
      await expect.poll(() => oauth.revokeRequests.length).toBe(1);

      const revoke = oauth.revokeRequests[0];
      expect(revoke.method).toBe('POST');
      expect(revoke.url).toBe('https://huggingface.co/oauth/revoke');
      expect(revoke.headers['content-type']).toBe(
        'application/x-www-form-urlencoded',
      );
      expect(revoke.form).toEqual({
        token: TEST_ACCESS_TOKEN,
        client_id: TEST_OAUTH_CLIENT_ID,
        token_type_hint: 'access_token',
      });
      expect(revoke.form.client_secret).toBeUndefined();

      expect(await readStoredSession(page)).toBeNull();
      expect(await readStoredPending(page)).toBeNull();
      expect(await readStoredNotice(page)).toBeNull();
      expect(new URL(page.url()).search).toBe('');
      const dbNamesAfter = await listIndexedDbNames(page);
      expect(
        dbNamesAfter.some((name) =>
          name.includes(`smarter-eat-user-${subKeyFor(TEST_SUB)}`),
        ),
      ).toBe(true);
      expect(diagnostics.pageErrors).toEqual([]);
    } finally {
      await page.close();
    }

    // Failed/offline revocation must never block logout.
    const offlinePage = await context.newPage();
    try {
      const diagnostics = await installDiagnostics(offlinePage);
      const { oauth } = await setupTestAuth(offlinePage, {
        authenticated: true,
        oauthOptions: { revokeAbort: true },
      });
      await offlinePage.goto('./');
      await expect(offlinePage.getByTestId('today-view')).toBeVisible();
      await logoutThroughUi(offlinePage);
      await expect(offlinePage.getByTestId('login-gate')).toBeVisible();
      await expect.poll(() => oauth.revokeRequests.length).toBe(1);
      expect(await readStoredSession(offlinePage)).toBeNull();
      expect(diagnostics.pageErrors).toEqual([]);
    } finally {
      await offlinePage.close();
    }
  });

  test('FR-2/NFR-4/NFR-8: storage unavailable shows German error without session or crash', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await setupTestAuth(page, { authenticated: false });
    await page.addInitScript(() => {
      Object.defineProperty(window, 'sessionStorage', {
        configurable: true,
        get() {
          throw new DOMException('storage disabled', 'SecurityError');
        },
      });
    });
    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();
    await expect(page.getByTestId('login-error')).toHaveText(
      'Der Browser erlaubt keinen Sitzungsspeicher. Bitte passe die Browsereinstellungen an.',
    );
    await expect(page.getByTestId('today-view')).toHaveCount(0);
    await expect(page.getByTestId('startup-error')).toHaveCount(0);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/FR-15/NFR-6: new tab has no session and iframe gate shows direct-open guidance without in-frame OAuth', async ({
    context,
  }) => {
    const loginPage = await context.newPage();
    try {
      await setupTestAuth(loginPage, { authenticated: false });
      await loginPage.goto('./');
      await expect(loginPage.getByTestId('login-gate')).toBeVisible();
      await signInThroughUi(loginPage);
      await expect(loginPage.getByTestId('profile-gate')).toBeVisible();

      const newTab = await context.newPage();
      try {
        await setupTestAuth(newTab, { authenticated: false });
        await newTab.goto('./');
        await expect(newTab.getByTestId('login-gate')).toBeVisible();
        await expect(newTab.getByTestId('today-view')).toHaveCount(0);
        await expect(newTab.getByTestId('login-button')).toBeEnabled();
      } finally {
        await newTab.close();
      }
    } finally {
      await loginPage.close();
    }

    const framedPage = await context.newPage();
    try {
      const { oauth } = await setupTestAuth(framedPage, {
        authenticated: false,
      });
      await framedPage.goto(
        'http://127.0.0.1:4173/__test__/iframe-wrapper.html',
      );
      const frame = framedPage.frameLocator('iframe[data-testid="app-frame"]');
      await expect(frame.getByTestId('login-gate')).toBeVisible();
      await expect(frame.getByTestId('login-framed-guidance')).toHaveText(
        'Bitte öffne smarterEat in einem neuen Tab, um dich anzumelden.',
      );
      const directLink = frame.getByTestId('login-open-direct');
      await expect(directLink).toHaveText('In neuem Tab öffnen');
      await expect(directLink).toHaveAttribute('target', '_blank');
      await expect(directLink).toHaveAttribute('rel', 'noopener');
      await expect(directLink).toHaveAttribute('href', APP_BASE_URL);
      await expect(frame.getByTestId('login-button')).toHaveCount(0);
      expect(oauth.authorizeRequests).toHaveLength(0);
      const frameUrl = await framedPage
        .frameLocator('iframe[data-testid="app-frame"]')
        .locator('body')
        .evaluate(() => window.location.href);
      expect(frameUrl).toBe(APP_BASE_URL);
    } finally {
      await framedPage.close();
    }
  });

  test('FR-15: account header falls back to display name and "Hugging Face" when username is missing', async ({
    context,
  }) => {
    const scenarios = [
      {
        oauthOptions: { username: '', displayName: 'Anzeige Name' },
        expected: 'Angemeldet als Anzeige Name',
      },
      {
        oauthOptions: { username: '', displayName: '' },
        expected: 'Angemeldet als Hugging Face',
      },
    ];
    for (const scenario of scenarios) {
      const page = await context.newPage();
      try {
        await setupTestAuth(page, {
          authenticated: true,
          oauthOptions: scenario.oauthOptions,
          session: {
            username: scenario.oauthOptions.username,
            displayName: scenario.oauthOptions.displayName,
          },
        });
        await page.goto('./');
        await expect(page.getByTestId('account-status')).toHaveText(
          scenario.expected,
        );
      } finally {
        await page.close();
      }
    }
  });

  test('FR-2/NFR-6: same-tab reload restores valid session and does not recreate it in a fresh context', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      const diagnostics = await installDiagnostics(page);
      const { oauth } = await setupTestAuth(page, { authenticated: false });
      await page.goto('./');
      await expect(page.getByTestId('login-gate')).toBeVisible();
      await signInThroughUi(page);
      await page.reload();
      await expect(page.getByTestId('today-view')).toBeVisible();
      await expect(page.getByTestId('account-status')).toHaveText(
        `Angemeldet als ${TEST_USERNAME}`,
      );
      expect(oauth.tokenRequests).toHaveLength(1);
      expect(oauth.userinfoRequests).toHaveLength(1);
      expect(diagnostics.pageErrors).toEqual([]);
      void AUTH_NOTICE_KEY;
      void TEST_AI_ACCESS_TOKEN;
    } finally {
      await context.close();
    }
  });
});
