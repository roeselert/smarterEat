import { test, expect } from '@playwright/test';
import {
  FIXED_CHAT_COMPLETIONS_URL,
  FIXED_NOW,
  PROFILE_MALE,
  TEST_AI_MODEL,
  completeProfileGate,
  configureAi,
  gotoChatReady,
  headerValue,
  installAiStub,
  installClock,
  installDiagnostics,
  openConfiguredChat,
  reloadApp,
  sendChatMessage,
  waitForChatMessages,
  waitForServiceWorker,
} from '../helpers/app.js';
import {
  AUTH_SESSION_KEY,
  dumpCookies,
  dumpLocalStorage,
  dumpSessionStorage,
  readStoredSession,
  scanCachesForStrings,
  scanIndexedDbForStrings,
  setupTestAuth,
  signInThroughUi,
} from '../helpers/auth.js';

const FAILURE_MESSAGE =
  'Die KI-Anfrage ist fehlgeschlagen. Bitte erneut versuchen oder Einträge manuell erfassen.';
const TIMEOUT_MESSAGE =
  'Die KI-Anfrage hat zu lange gedauert. Bitte erneut versuchen oder Einträge manuell erfassen.';
const UNAUTHORIZED_MESSAGE =
  'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.';

test.describe('Inference session authorization, 401 expiry and error isolation', () => {
  test('FR-12/FR-14/NFR-1: login-obtained session token authorizes the fixed router request and leaks nowhere', async ({
    page,
    context,
  }) => {
    const customToken = 'hf_router_session_token_custom_7788';
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');

    const { oauth } = await setupTestAuth(page, {
      authenticated: false,
      oauthOptions: { accessToken: customToken },
    });
    await installClock(page, FIXED_NOW);
    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();
    await signInThroughUi(page);
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await completeProfileGate(page, PROFILE_MALE);
    await configureAi(page);
    await gotoChatReady(page);
    await waitForServiceWorker(page);

    await sendChatMessage(page, 'Ich hatte einen Apfel');
    await waitForChatMessages(page, 2);

    expect(stub.requests).toHaveLength(1);
    const request = stub.requests[0];
    expect(request.url).toBe(FIXED_CHAT_COMPLETIONS_URL);
    expect(request.method).toBe('POST');
    expect(headerValue(request, 'authorization')).toBe(`Bearer ${customToken}`);
    expect(headerValue(request, 'content-type')).toBe('application/json');
    expect(request.body.model).toBe(TEST_AI_MODEL);
    expect(request.body.stream).toBe(false);
    expect(request.body.messages.map((message) => message.content)).toContain(
      'Ich hatte einen Apfel',
    );
    expect(request.bodyText).not.toContain(customToken);

    // Token lives only in the documented sessionStorage key while active.
    expect(await readStoredSession(page)).toMatchObject({
      accessToken: customToken,
    });
    expect(oauth.tokenRequests).toHaveLength(1);
    expect(oauth.authorizeRequests).toHaveLength(1);
    expect(oauth.userinfoRequests).toHaveLength(1);
    const sessionEntries = await dumpSessionStorage(page);
    expect(Object.keys(sessionEntries)).toContain(AUTH_SESSION_KEY);
    expect(String(sessionEntries[AUTH_SESSION_KEY])).toContain(customToken);
    for (const [key, value] of Object.entries(sessionEntries)) {
      if (key !== AUTH_SESSION_KEY) {
        expect(String(value), `Token in sessionStorage ${key}`).not.toContain(
          customToken,
        );
      }
    }
    expect(await dumpLocalStorage(page)).toEqual({});
    expect(await dumpCookies(context)).toEqual([]);
    expect(await page.locator('html').innerHTML()).not.toContain(customToken);
    expect(await page.evaluate(() => document.body.innerText)).not.toContain(
      customToken,
    );
    expect(page.url()).not.toContain(customToken);
    expect(
      await scanIndexedDbForStrings(page, [customToken]),
      'Sitzungs-Token darf nicht in PGlite/IndexedDB liegen',
    ).toEqual([]);
    expect(
      await scanCachesForStrings(page, [customToken]),
      'Sitzungs-Token darf nicht im Service-Worker-Cache liegen',
    ).toEqual([]);
    expect(diagnostics.consoleText()).not.toContain(customToken);
    expect(JSON.stringify(diagnostics.pageErrors)).not.toContain(customToken);

    // Reload restores the chat history without re-calling OAuth or routing.
    await reloadApp(page);
    await waitForChatMessages(page, 2);
    expect(stub.requests).toHaveLength(1);
    expect(oauth.tokenRequests).toHaveLength(1);
    expect(oauth.userinfoRequests).toHaveLength(1);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-14/NFR-4: 401 persists a failed unauthorized turn, clears the session, shows the expired notice and allows retry after re-login', async ({
    page,
    context,
  }) => {
    const RAW_401_BODY = 'RAW_401_SECRET_BODY_5522';
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondRaw(
      JSON.stringify({ error: 'invalid_token', detail: RAW_401_BODY }),
      { status: 401 },
    );

    await setupTestAuth(page, { authenticated: false });
    await installClock(page, FIXED_NOW);
    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();
    await signInThroughUi(page);
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await completeProfileGate(page, PROFILE_MALE);
    await configureAi(page);
    await gotoChatReady(page);

    await sendChatMessage(page, 'Suppe mit 401');
    await expect(page.getByTestId('login-gate')).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByTestId('login-status')).toHaveText(
      'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.',
    );
    await expect(page.getByTestId('today-view')).toHaveCount(0);
    expect(await readStoredSession(page)).toBeNull();
    expect(await dumpSessionStorage(page)).not.toHaveProperty(
      'smarter-eat:auth:session',
    );
    expect(new URL(page.url()).search).toBe('');
    expect(await page.evaluate(() => document.body.innerText)).not.toContain(
      RAW_401_BODY,
    );
    expect(diagnostics.consoleText()).not.toContain(RAW_401_BODY);
    expect(stub.requests).toHaveLength(1);

    // Re-login: the failed turn was persisted as unauthorized and stays visible.
    await signInThroughUi(page);
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('ai-error')).toHaveText(UNAUTHORIZED_MESSAGE);
    await expect(page.getByTestId('ai-retry')).toBeVisible();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(1);
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    expect(stub.requests).toHaveLength(1);

    // No automatic retry happens after re-login or reload.
    await page.clock.fastForward(30000);
    await page.waitForTimeout(250);
    expect(stub.requests).toHaveLength(1);

    // Manual retry after re-login succeeds exactly once without duplication.
    stub.respondFixture('proposal.json');
    await page.getByTestId('ai-retry').click();
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(page.getByTestId('ai-error')).toHaveCount(0);
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('chat-message')).toHaveCount(2);
    expect(stub.requests).toHaveLength(2);
    const retried = stub.requests[1];
    expect(headerValue(retried, 'authorization')).toBe(
      `Bearer ${await page.evaluate((key) => JSON.parse(window.sessionStorage.getItem(key)).accessToken, AUTH_SESSION_KEY)}`,
    );
    expect(
      retried.body.messages.filter(
        (message) => message.content === 'Suppe mit 401',
      ),
    ).toHaveLength(1);
    expect(retried.bodyText).not.toContain(RAW_401_BODY);

    await page.getByTestId('proposal-confirm').click();
    await expect(page.getByTestId('food-list')).toContainText(
      'Haferflocken mit Milch',
    );
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await dumpCookies(context)).toEqual([]);
    expect(await dumpLocalStorage(page)).toEqual({});
  });

  test('FR-14/NFR-4: 401 turn persists error_kind=unauthorized and error_status=401 and notifies session expiry at module level', async ({
    page,
  }) => {
    await page.goto('http://127.0.0.1:4173/smarter-eat/__test_module_401__');
    const result = await page.evaluate(async () => {
      const base = `${location.origin}/smarter-eat/src/smarter-eat`;
      const { createLocalDatabase } = await import(
        `${base}/local-store/boundary/local-database.js`
      );
      const { loadPGliteClass } = await import(
        `${base}/local-store/boundary/pglite-loader.js`
      );
      const { createProfileManagement } = await import(
        `${base}/profile/control/profile-management.js`
      );
      const { createProviderConfiguration } = await import(
        `${base}/inference-settings/control/provider-configuration.js`
      );
      const { createDayLog } = await import(
        `${base}/daily-log/control/day-log.js`
      );
      const { createChatConversation } = await import(
        `${base}/chat-nutrition/control/chat-conversation.js`
      );
      const { InferenceError } = await import(
        `${base}/chat-nutrition/entity/inference-error.js`
      );

      const PGliteClass = await loadPGliteClass();
      const db = await createLocalDatabase({
        PGliteClass,
        dataDir: `idb://smarter-eat-chat401-${crypto.randomUUID()}`,
      });
      const profileManagement = createProfileManagement({ db });
      await profileManagement.saveProfile({
        sex: 'male',
        ageYears: 30,
        heightCm: 180,
        weightKg: 80,
        goalOffsetKcal: null,
      });
      const providerConfiguration = createProviderConfiguration({ db });
      await providerConfiguration.saveConfiguration({ model: 'test-model' });
      const fixedNow = () => new Date('2026-05-15T10:00:00Z');
      const dayLog = createDayLog({ db, profileManagement, now: fixedNow });
      let authExpiredCalls = 0;
      const chat = createChatConversation({
        db,
        dailyLog: dayLog,
        providerConfiguration,
        inferenceClient: {
          async sendChatCompletion() {
            throw new InferenceError('unauthorized', { status: 401 });
          },
        },
        accessTokenProvider: async () => 'token-401',
        onAuthExpired: async () => {
          authExpiredCalls += 1;
        },
        now: fixedNow,
      });

      const state = await chat.sendMessage('Apfel mit 401');
      const row = await db.one(
        'SELECT status, error_kind, error_status FROM chat_turn ORDER BY id DESC LIMIT 1',
      );
      await db.close();
      return {
        row,
        authExpiredCalls,
        state: {
          latestTurnStatus: state.latestTurnStatus,
          isLatestTurnFailed: state.isLatestTurnFailed,
          latestTurn: state.latestTurn,
        },
      };
    });

    expect(result.row).toEqual({
      status: 'failed',
      error_kind: 'unauthorized',
      error_status: 401,
    });
    expect(result.authExpiredCalls).toBe(1);
    expect(result.state.latestTurnStatus).toBe('failed');
    expect(result.state.isLatestTurnFailed).toBe(true);
    expect(result.state.latestTurn).toMatchObject({
      status: 'failed',
      errorKind: 'unauthorized',
      errorStatus: 401,
    });
  });

  test('FR-14/NFR-4/NFR-8: 403, 500, network abort, invalid response and timeout never clear the valid session', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    await openConfiguredChat(page, PROFILE_MALE);

    const cases = [
      {
        label: '403',
        arrange: () => stub.respondStatus(403, '{"error":"forbidden"}'),
        expected: FAILURE_MESSAGE,
      },
      {
        label: '500',
        arrange: () => stub.respondStatus(500, '{"error":"kaputt"}'),
        expected: FAILURE_MESSAGE,
      },
      {
        label: 'network abort',
        arrange: () => stub.abort(),
        expected: FAILURE_MESSAGE,
      },
      {
        label: 'invalid response',
        arrange: () => stub.respondRaw('{kein json'),
        expected: FAILURE_MESSAGE,
      },
    ];

    let expectedRequests = 0;
    let expectedMessages = 0;
    for (const entry of cases) {
      entry.arrange();
      await sendChatMessage(page, `Nachricht ${entry.label}`);
      expectedRequests += 1;
      expectedMessages += 1;
      await expect(page.getByTestId('ai-error')).toHaveText(entry.expected);
      await expect(page.getByTestId('ai-retry')).toBeVisible();
      await expect(page.getByTestId('manual-fallback')).toBeVisible();
      expect(stub.requests).toHaveLength(expectedRequests);

      // Session stays valid and the user remains logged in.
      expect(await readStoredSession(page)).not.toBeNull();
      await expect(page.getByTestId('login-gate')).toHaveCount(0);
      await expect(page.getByTestId('account-status')).toHaveText(
        'Angemeldet als testnutzer',
      );

      // Failed turn persists across reload with no automatic retry/logout.
      await reloadApp(page);
      await expect(page.getByTestId('ai-error')).toHaveText(entry.expected);
      await expect(page.getByTestId('manual-dismiss')).toBeVisible();
      await expect(page.getByTestId('chat-message')).toHaveCount(
        expectedMessages,
      );
      await page.waitForTimeout(200);
      expect(stub.requests).toHaveLength(expectedRequests);
      await expect(page.getByTestId('login-gate')).toHaveCount(0);
      await page.getByTestId('manual-dismiss').click();
      await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
      await expect(page.getByTestId('chat-input')).toBeEnabled();
    }

    // Timeout also keeps the session and shows the timeout message.
    const held = stub.hold({ status: 200 });
    const received = held.waitForRequest();
    await sendChatMessage(page, 'Langsame Nachricht');
    expectedRequests += 1;
    await received;
    await page.clock.fastForward(31000);
    await expect(page.getByTestId('ai-error')).toHaveText(TIMEOUT_MESSAGE);
    await expect(page.getByTestId('ai-retry')).toBeVisible();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    held.release();
    expect(stub.requests).toHaveLength(expectedRequests);
    expect(await readStoredSession(page)).not.toBeNull();
    await expect(page.getByTestId('login-gate')).toHaveCount(0);
    await expect(page.getByTestId('account-status')).toHaveText(
      'Angemeldet als testnutzer',
    );
    expect(diagnostics.pageErrors).toEqual([]);
  });
});
