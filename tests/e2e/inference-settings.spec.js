import { test, expect } from '@playwright/test';
import {
  TEST_AI_TOKEN,
  TEST_AI_MODEL,
  aiBaseUrl,
  gotoChatReady,
  headerValue,
  installDiagnostics,
  installExternalAiStub,
  navigate,
  openSettings,
  sendChatMessage,
  setOffline,
  startAppWithProfile,
  waitForChatMessages,
} from '../helpers/app.js';

const HF_DEFAULT_URL = 'https://router.huggingface.co/v1';

test.describe('Inference settings and local configuration', () => {
  test('FR-9: initial settings show Hugging Face default URL, empty token/model and unconfigured status', async ({
    page,
  }) => {
    await startAppWithProfile(page);
    await openSettings(page);

    await expect(page.getByTestId('inference-base-url')).toHaveValue(HF_DEFAULT_URL);
    await expect(page.getByTestId('inference-token')).toHaveValue('');
    await expect(page.getByTestId('inference-token')).toHaveAttribute('type', 'password');
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'API-Token',
    );
    await expect(page.getByTestId('inference-model')).toHaveValue('');
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist nicht konfiguriert.',
    );
    await expect(page.getByTestId('inference-clear-token')).toBeVisible();

    await page.reload();
    await openSettings(page);
    await expect(page.getByTestId('inference-base-url')).toHaveValue(HF_DEFAULT_URL);
    await expect(page.getByTestId('inference-token')).toHaveValue('');
    await expect(page.getByTestId('inference-model')).toHaveValue('');
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist nicht konfiguriert.',
    );
  });

  test('FR-9/NFR-8: invalid base URL, blank model and overlong token fail with German messages without saving', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    await openSettings(page);

    for (const invalidUrl of ['', 'ftp://beispiel.test/v1', 'keine-url']) {
      await page.getByTestId('inference-base-url').fill(invalidUrl);
      await page.getByTestId('inference-model').fill(TEST_AI_MODEL);
      await page.getByTestId('inference-token').fill(TEST_AI_TOKEN);
      await page.getByTestId('inference-save').click();
      await expect(page.getByTestId('inference-error')).toHaveText(
        'Bitte gib eine gültige HTTP- oder HTTPS-Basis-URL ein.',
      );
      await expect(page.getByTestId('inference-status')).toHaveText(
        'KI ist nicht konfiguriert.',
      );
    }

    const longBaseUrl = `https://beispiel.test/${'a'.repeat(2050)}`;
    await page.getByTestId('inference-base-url').fill(longBaseUrl);
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-error')).toHaveText(
      'Bitte gib eine gültige HTTP- oder HTTPS-Basis-URL ein.',
    );

    await page.getByTestId('inference-base-url').fill(aiBaseUrl(page));
    await page.getByTestId('inference-model').fill('');
    await page.getByTestId('inference-token').fill(TEST_AI_TOKEN);
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-error')).toHaveText(
      'Bitte gib ein Modell an (maximal 200 Zeichen).',
    );

    await page.getByTestId('inference-model').fill('x'.repeat(201));
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-error')).toHaveText(
      'Bitte gib ein Modell an (maximal 200 Zeichen).',
    );

    await page.getByTestId('inference-model').fill(TEST_AI_MODEL);
    await page.getByTestId('inference-token').fill('t'.repeat(4097));
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-error')).toHaveText(
      'Der API-Token ist zu lang (maximal 4096 Zeichen).',
    );

    await page.reload();
    await openSettings(page);
    await expect(page.getByTestId('inference-base-url')).toHaveValue(HF_DEFAULT_URL);
    await expect(page.getByTestId('inference-model')).toHaveValue('');
    await expect(page.getByTestId('inference-token')).toHaveValue('');
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist nicht konfiguriert.',
    );
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-9/FR-2/NFR-4: save normalizes URL, persists without prefilled token, and blank-token save preserves token', async ({
    page,
  }) => {
    const token = 'hf_preserve_secret_4711';
    await startAppWithProfile(page);
    await openSettings(page);

    await page
      .getByTestId('inference-base-url')
      .fill('https://ai.example.test/v1///');
    await page.getByTestId('inference-token').fill(token);
    await page.getByTestId('inference-model').fill('model-one');
    await page.getByTestId('inference-save').click();

    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );
    await expect(page.getByTestId('inference-base-url')).toHaveValue(
      'https://ai.example.test/v1',
    );
    await expect(page.getByTestId('inference-token')).toHaveValue('');
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'Token gespeichert – leer lassen zum Beibehalten',
    );

    await page.reload();
    await openSettings(page);
    await expect(page.getByTestId('inference-base-url')).toHaveValue(
      'https://ai.example.test/v1',
    );
    await expect(page.getByTestId('inference-model')).toHaveValue('model-one');
    await expect(page.getByTestId('inference-token')).toHaveValue('');
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'Token gespeichert – leer lassen zum Beibehalten',
    );
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist konfiguriert.',
    );

    // Blank token input must keep the stored token while updating model.
    await page.getByTestId('inference-model').fill('model-two');
    await page.getByTestId('inference-base-url').fill('https://ai.example.test/v1/');
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );
    await expect(page.getByTestId('inference-base-url')).toHaveValue(
      'https://ai.example.test/v1',
    );

    const externalStub = await installExternalAiStub(page);
    await gotoChatReady(page);
    await sendChatMessage(page, 'Ich hatte einen Apfel');
    await waitForChatMessages(page, 2);
    expect(externalStub.requests).toHaveLength(1);
    expect(externalStub.requests[0].url).toBe(
      'https://ai.example.test/v1/chat/completions',
    );
    expect(headerValue(externalStub.requests[0], 'authorization')).toBe(
      `Bearer ${token}`,
    );
    expect(externalStub.requests[0].body.model).toBe('model-two');
  });

  test('FR-9/FR-12: clear token and blank-token save without stored token disable AI', async ({
    page,
  }) => {
    await startAppWithProfile(page);
    await openSettings(page);

    await page.getByTestId('inference-base-url').fill(aiBaseUrl(page));
    await page.getByTestId('inference-token').fill(TEST_AI_TOKEN);
    await page.getByTestId('inference-model').fill(TEST_AI_MODEL);
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );

    await page.getByTestId('inference-clear-token').click();
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'Token wird beim Speichern gelöscht',
    );
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist nicht konfiguriert.',
    );
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'API-Token',
    );
    await expect(page.getByTestId('inference-base-url')).toHaveValue(aiBaseUrl(page));
    await expect(page.getByTestId('inference-model')).toHaveValue(TEST_AI_MODEL);

    await page.reload();
    await openSettings(page);
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist nicht konfiguriert.',
    );
    await expect(page.getByTestId('inference-token')).toHaveValue('');
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'API-Token',
    );

    // Saving with blank token while none exists stays unconfigured.
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist nicht konfiguriert.',
    );

    await navigate(page, 'today');
    await expect(page.getByTestId('ai-unavailable')).toHaveText(
      'Die KI ist nicht konfiguriert. Bitte URL, Token und Modell in den Einstellungen speichern oder Einträge manuell erfassen.',
    );
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
  });

  test('FR-9/NFR-1: saved token is not prefilled or rendered in the page', async ({
    page,
  }) => {
    const token = 'hf_never_render_this_token_987';
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    await openSettings(page);
    await page.getByTestId('inference-base-url').fill(aiBaseUrl(page));
    await page.getByTestId('inference-token').fill(token);
    await page.getByTestId('inference-model').fill(TEST_AI_MODEL);
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );

    await expect(page.getByTestId('inference-token')).toHaveValue('');
    const pageHtml = await page.locator('html').innerHTML();
    expect(pageHtml).not.toContain(token);
    await expect
      .poll(() => page.evaluate(() => document.body.innerText))
      .not.toContain(token);

    await page.reload();
    await openSettings(page);
    await expect(page.getByTestId('inference-token')).toHaveValue('');
    expect(await page.locator('html').innerHTML()).not.toContain(token);
    expect(diagnostics.consoleText()).not.toContain(token);
    expect(diagnostics.requests.every((request) => !request.url.includes(token))).toBe(
      true,
    );
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(
      token,
    );
    expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain(
      token,
    );
  });

  test('FR-9/NFR-4: settings can be edited and persisted locally while offline', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    await openSettings(page);

    await setOffline(context, page, true);
    await page.getByTestId('inference-base-url').fill(aiBaseUrl(page));
    await page.getByTestId('inference-token').fill('offline-token');
    await page.getByTestId('inference-model').fill('offline-model');
    await page.getByTestId('inference-save').click();

    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('inference-token')).toHaveValue('');

    await setOffline(context, page, false);
    await page.reload();
    await openSettings(page);
    await expect(page.getByTestId('inference-model')).toHaveValue('offline-model');
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist konfiguriert.',
    );
    expect(diagnostics.pageErrors).toEqual([]);
  });
});
