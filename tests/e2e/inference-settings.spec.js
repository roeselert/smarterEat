import { test, expect } from '@playwright/test';
import {
  FIXED_CHAT_COMPLETIONS_URL,
  FIXED_INFERENCE_URL,
  TEST_ACCESS_TOKEN,
  TEST_AI_MODEL,
  gotoChatReady,
  headerValue,
  installAiStub,
  installDiagnostics,
  navigate,
  openSettings,
  reloadApp,
  sendChatMessage,
  setOffline,
  startAppWithProfile,
  waitForChatMessages,
} from '../helpers/app.js';
import {
  AUTH_SESSION_KEY,
  dumpLocalStorage,
  dumpSessionStorage,
  scanCachesForStrings,
  scanIndexedDbForStrings,
  signInThroughUi,
  setupTestAuth,
} from '../helpers/auth.js';

const PRIVACY_NOTE =
  'Die Basis-URL ist fest auf den Hugging Face Router eingestellt. KI-Anfragen verwenden das angemeldete Hugging-Face-Konto (Sitzungs-Token); nur das Modell wird lokal gespeichert.';
const UNCONFIGURED_CHAT_NOTICE =
  'Die KI ist nicht konfiguriert. Bitte speichere ein Modell in den Einstellungen oder erfasse Einträge manuell.';
const MODEL_ERROR = 'Bitte gib ein Modell an (maximal 200 Zeichen).';

test.describe('Inference settings and local configuration', () => {
  test('FR-9/FR-2: settings show fixed Hugging Face router URL, privacy note and model-only form', async ({
    page,
  }) => {
    await startAppWithProfile(page);
    await openSettings(page);

    await expect(page.getByTestId('inference-fixed-url')).toHaveText(
      FIXED_INFERENCE_URL,
    );
    await expect(page.getByTestId('inference-fixed-url')).toHaveText(
      'https://router.huggingface.co/v1',
    );
    await expect(page.locator('.fixed-url-row')).toContainText(
      'Basis-URL (fest):',
    );
    await expect(page.locator('.settings-section')).toContainText(PRIVACY_NOTE);
    await expect(page.getByTestId('inference-model')).toHaveValue('');
    await expect(page.getByTestId('inference-model')).toHaveAttribute(
      'type',
      'text',
    );
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist nicht konfiguriert.',
    );

    // Legacy editable base URL and token controls are removed (FR-9/NFR-1).
    await expect(page.getByTestId('inference-base-url')).toHaveCount(0);
    await expect(page.getByTestId('inference-token')).toHaveCount(0);
    await expect(page.getByTestId('inference-clear-token')).toHaveCount(0);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(
      page.getByTestId('inference-settings-form').locator('input'),
    ).toHaveCount(1);

    await reloadApp(page);
    await openSettings(page);
    await expect(page.getByTestId('inference-fixed-url')).toHaveText(
      FIXED_INFERENCE_URL,
    );
    await expect(page.getByTestId('inference-model')).toHaveValue('');
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist nicht konfiguriert.',
    );
  });

  test('FR-9/NFR-8: blank, whitespace and overlong models fail with German message without saving', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    await openSettings(page);

    for (const invalidModel of ['', '   ', 'x'.repeat(201)]) {
      await page.getByTestId('inference-model').fill(invalidModel);
      await page.getByTestId('inference-save').click();
      await expect(page.getByTestId('inference-error')).toHaveText(MODEL_ERROR);
      await expect(page.getByTestId('inference-status')).toHaveText(
        'KI ist nicht konfiguriert.',
      );
    }

    await reloadApp(page);
    await openSettings(page);
    await expect(page.getByTestId('inference-model')).toHaveValue('');
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist nicht konfiguriert.',
    );
    await expect(page.getByTestId('inference-error')).toHaveText('');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-9/FR-12/FR-2: saves trimmed model, persists after reload and calls fixed router with session bearer token', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    await openSettings(page);

    await page.getByTestId('inference-model').fill('  model-one  ');
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );
    await expect(page.getByTestId('inference-error')).toHaveText('');
    await expect(page.getByTestId('inference-model')).toHaveValue('model-one');

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await openSettings(page);
    await expect(page.getByTestId('inference-model')).toHaveValue('model-one');
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist konfiguriert.',
    );
    await expect(page.getByTestId('inference-fixed-url')).toHaveText(
      FIXED_INFERENCE_URL,
    );

    await page.getByTestId('inference-model').fill('model-two');
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );
    await expect(page.getByTestId('inference-model')).toHaveValue('model-two');

    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await gotoChatReady(page);
    await sendChatMessage(page, 'Ich hatte einen Apfel');
    await waitForChatMessages(page, 2);

    expect(stub.requests).toHaveLength(1);
    const request = stub.requests[0];
    expect(request.url).toBe(FIXED_CHAT_COMPLETIONS_URL);
    expect(request.method).toBe('POST');
    expect(headerValue(request, 'authorization')).toBe(
      `Bearer ${TEST_ACCESS_TOKEN}`,
    );
    expect(headerValue(request, 'content-type')).toBe('application/json');
    expect(request.body.model).toBe('model-two');
    expect(request.bodyText).not.toContain(TEST_ACCESS_TOKEN);
    expect(diagnostics.consoleText()).not.toContain(TEST_ACCESS_TOKEN);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-9/FR-12: unconfigured model disables chat with updated notice and manual fallback until configured', async ({
    page,
  }) => {
    await startAppWithProfile(page);

    await expect(page.getByTestId('ai-unavailable')).toBeVisible();
    await expect(page.getByTestId('ai-unavailable')).toHaveText(
      UNCONFIGURED_CHAT_NOTICE,
    );
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();

    await openSettings(page);
    await page.getByTestId('inference-model').fill(TEST_AI_MODEL);
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );

    await navigate(page, 'today');
    await expect(page.getByTestId('ai-unavailable')).toBeHidden();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);

    // A rejected blank save must not remove the persisted model.
    await openSettings(page);
    await page.getByTestId('inference-model').fill('   ');
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-error')).toHaveText(MODEL_ERROR);
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist konfiguriert.',
    );

    await navigate(page, 'today');
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('ai-unavailable')).toBeHidden();
  });

  test('FR-2/NFR-1/NFR-9: session token never rendered, persisted locally or cached; only session storage holds it', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    await openSettings(page);
    await page.getByTestId('inference-model').fill(TEST_AI_MODEL);
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );

    expect(await page.locator('html').innerHTML()).not.toContain(
      TEST_ACCESS_TOKEN,
    );
    expect(await page.evaluate(() => document.body.innerText)).not.toContain(
      TEST_ACCESS_TOKEN,
    );
    expect(await dumpLocalStorage(page)).toEqual({});
    const sessionEntries = await dumpSessionStorage(page);
    const leakingKeys = Object.entries(sessionEntries)
      .filter(([, value]) => String(value).includes(TEST_ACCESS_TOKEN))
      .map(([key]) => key);
    expect(leakingKeys).toEqual([AUTH_SESSION_KEY]);

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await openSettings(page);
    expect(await page.locator('html').innerHTML()).not.toContain(
      TEST_ACCESS_TOKEN,
    );
    expect(await scanIndexedDbForStrings(page, [TEST_ACCESS_TOKEN])).toEqual([]);
    await expect
      .poll(async () => page.evaluate(() => navigator.serviceWorker?.ready))
      .toBeTruthy();
    expect(await scanCachesForStrings(page, [TEST_ACCESS_TOKEN])).toEqual([]);
    expect(diagnostics.consoleText()).not.toContain(TEST_ACCESS_TOKEN);
    expect(
      diagnostics.requests.every(
        (request) => !request.url.includes(TEST_ACCESS_TOKEN),
      ),
    ).toBe(true);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-9/NFR-4: model settings can be edited and persisted locally while offline', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    await openSettings(page);

    await setOffline(context, page, true);
    await page.getByTestId('inference-model').fill('offline-model');
    await page.getByTestId('inference-save').click();

    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('inference-model')).toHaveValue(
      'offline-model',
    );

    await setOffline(context, page, false);
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await openSettings(page);
    await expect(page.getByTestId('inference-model')).toHaveValue(
      'offline-model',
    );
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist konfiguriert.',
    );
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/FR-9: signed-in flow uses session token and fixed endpoint from scratch', async ({
    page,
  }) => {
    const { oauth } = await setupTestAuth(page, { authenticated: false });
    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();
    await signInThroughUi(page);
    await page.getByTestId('profile-sex').selectOption('male');
    await page.getByTestId('profile-age').fill('30');
    await page.getByTestId('profile-height').fill('180');
    await page.getByTestId('profile-weight').fill('80');
    await page.getByTestId('profile-save').click();
    await expect(page.getByTestId('today-view')).toBeVisible();

    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openSettings(page);
    await page.getByTestId('inference-model').fill(TEST_AI_MODEL);
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );

    await gotoChatReady(page);
    await sendChatMessage(page, 'Sitzungstest');
    await waitForChatMessages(page, 2);
    expect(oauth.tokenRequests).toHaveLength(1);
    expect(stub.requests).toHaveLength(1);
    expect(headerValue(stub.requests[0], 'authorization')).toBe(
      `Bearer ${TEST_ACCESS_TOKEN}`,
    );
  });
});
