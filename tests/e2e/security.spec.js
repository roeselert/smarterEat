import { test, expect } from '@playwright/test';
import {
  TEST_AI_MODEL,
  TEST_AI_TOKEN,
  getCspViolations,
  installAiStub,
  installDiagnostics,
  installExternalAiStub,
  navigate,
  openConfiguredChat,
  openSettings,
  sendChatMessage,
  startAppWithProfile,
  waitForChatMessages,
  waitForServiceWorker,
} from '../helpers/app.js';
import { listRepoFiles, readRepoText } from '../helpers/repo.js';

const RAW_MARKER = 'RAW_PROVIDER_SECRET_PAYLOAD_4711';

test.describe('Security, privacy and safe rendering', () => {
  test('NFR-1: runtime source contains no external asset URLs, unsafe DOM sinks, eval or logging', async () => {
    const scannedFiles = [
      'index.html',
      'manifest.webmanifest',
      'sw.js',
      ...listRepoFiles('styles'),
      ...listRepoFiles('src'),
    ];
    const urlFindings = [];
    for (const file of scannedFiles) {
      const source = readRepoText(file);
      expect(source, `${file} nutzt innerHTML`).not.toMatch(
        /\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML\s*\(/,
      );
      expect(source, `${file} nutzt document.write`).not.toMatch(
        /document\.write\s*\(/,
      );
      expect(source, `${file} nutzt eval/new Function`).not.toMatch(
        /\beval\s*\(|new\s+Function\s*\(/,
      );
      expect(source, `${file} loggt in die Konsole`).not.toMatch(/console\.\w+\s*\(/);
      for (const match of source.matchAll(/https?:\/\/[^\s'")<>]+/g)) {
        urlFindings.push({ file, url: match[0] });
      }
    }
    // Only the documented default HF base URL is allowed as a literal URL.
    expect(urlFindings.length).toBeGreaterThan(0);
    for (const finding of urlFindings) {
      expect(
        finding.url,
        `unerwartete externe URL in ${finding.file}`,
      ).toMatch(/^https:\/\/router\.huggingface\.co\/v1$/);
      expect(
        ['src/smarter-eat/inference-settings/entity/inference-config.js',
          'src/smarter-eat/local-store/boundary/migrations.js'],
      ).toContain(finding.file);
    }
    // No analytics/CDN/font references in static shell.
    const shellSources = ['index.html', 'manifest.webmanifest', 'sw.js', 'styles/app.css']
      .map((file) => readRepoText(file))
      .join('\n');
    expect(shellSources).not.toMatch(
      /google-analytics|googletagmanager|fonts\.googleapis|cdn\.|unpkg|jsdelivr|sentry/i,
    );
  });

  test('NFR-1/FR-9: token goes only to the configured AI endpoint and never leaks to DOM, storage, cache, URL or console', async ({
    page,
  }) => {
    const token = 'hf_security_secret_8642';
    const diagnostics = await installDiagnostics(page);
    const stub = await installExternalAiStub(page);
    await startAppWithProfile(page);
    await waitForServiceWorker(page);
    await openSettings(page);
    await page.getByTestId('inference-base-url').fill('https://ai.example.test/v1');
    await page.getByTestId('inference-token').fill(token);
    await page.getByTestId('inference-model').fill(TEST_AI_MODEL);
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );
    await navigate(page, 'today');
    await expect(page.getByTestId('chat-input')).toBeEnabled();

    await sendChatMessage(page, 'Ich hatte einen Apfel');
    await waitForChatMessages(page, 2);
    await waitForServiceWorker(page);

    expect(stub.requests).toHaveLength(1);
    const aiRequest = stub.requests[0];
    expect(aiRequest.method).toBe('POST');
    expect(aiRequest.url).toBe('https://ai.example.test/v1/chat/completions');
    expect(aiRequest.url).not.toContain(token);
    expect(aiRequest.headers.authorization).toBe(`Bearer ${token}`);
    expect(aiRequest.bodyText).not.toContain(token);
    expect(JSON.stringify(aiRequest.body)).not.toContain(token);

    const appOrigin = new URL(page.url()).origin;
    const allowedOrigins = new Set([appOrigin, 'https://ai.example.test']);
    for (const request of diagnostics.requests) {
      const origin = new URL(request.url).origin;
      expect(
        allowedOrigins.has(origin),
        `unerwarteter Dritt-Origin: ${request.url}`,
      ).toBe(true);
      expect(request.url).not.toContain(token);
      if (origin !== appOrigin) {
        expect(request.url).toMatch(/^https:\/\/ai\.example\.test\/v1\/chat\/completions$/);
      }
      if (origin === appOrigin) {
        for (const [headerName, headerValue] of Object.entries(request.headers)) {
          expect(headerName.toLowerCase(), 'Token im Header').not.toContain(token);
          expect(String(headerValue)).not.toContain(token);
        }
      }
    }
    // Only POST/OPTIONS to the AI URL; no GET/preflight leak or CDN fetch.
    for (const request of diagnostics.requests.filter(
      (entry) => new URL(entry.url).origin === 'https://ai.example.test',
    )) {
      expect(['POST', 'OPTIONS']).toContain(request.method);
    }

    expect(await page.locator('html').innerHTML()).not.toContain(token);
    expect(await page.evaluate(() => document.body.innerText)).not.toContain(token);
    await expect(page.getByTestId('inference-token')).toHaveCount(0);

    const storageLeak = await page.evaluate((secret) => {
      const flat = (storage) =>
        Object.entries({ ...storage })
          .map(([key, value]) => `${key}=${value}`)
          .join('\n');
      return (
        flat(localStorage).includes(secret) ||
        flat(sessionStorage).includes(secret) ||
        document.cookie.includes(secret)
      );
    }, token);
    expect(storageLeak).toBe(false);

    const cacheLeaks = await page.evaluate(async (secret) => {
      const leaks = [];
      for (const name of await caches.keys()) {
        if (name.includes(secret)) {
          leaks.push(`cache-name:${name}`);
        }
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
          if (request.url.includes(secret)) {
            leaks.push(`url:${request.url}`);
          }
          const response = await cache.match(request);
          if (response && (await response.clone().text()).includes(secret)) {
            leaks.push(`body:${request.url}`);
          }
        }
      }
      return leaks;
    }, token);
    expect(cacheLeaks).toEqual([]);

    expect(diagnostics.consoleText()).not.toContain(token);
    expect(JSON.stringify(diagnostics.pageErrors)).not.toContain(token);
    await expect(page.getByTestId('network-status')).toHaveText('Online');
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('NFR-8/NFR-1: provider error body, token and stack details are never exposed; prior state stays intact', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondStatus(
      500,
      JSON.stringify({
        secret: RAW_MARKER,
        stack: 'Error: internal stack trace',
        token: TEST_AI_TOKEN,
      }),
    );
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Apfel mit geheimem Inhalt');
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('ai-error')).toHaveText(
      'Die KI-Anfrage ist fehlgeschlagen. Bitte erneut versuchen oder Einträge manuell erfassen.',
    );
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);

    const bodyText = await page.evaluate(() => document.body.innerText);
    const htmlContent = await page.locator('html').innerHTML();
    for (const sensitive of [
      RAW_MARKER,
      TEST_AI_TOKEN,
      'internal stack trace',
      'INFERENCE_HTTP',
      'Error:',
    ]) {
      expect(bodyText).not.toContain(sensitive);
      expect(htmlContent).not.toContain(sensitive);
      expect(diagnostics.consoleText()).not.toContain(sensitive);
    }
    expect(diagnostics.pageErrors).toEqual([]);

    // Existing valid data is not overwritten by the failed request.
    await page.getByTestId('manual-kind').selectOption('food');
    await page.getByTestId('manual-description').fill('Gültiger Eintrag');
    await page.getByTestId('manual-kcal').fill('123');
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('food-list')).toContainText('Gültiger Eintrag');
    await expect(page.getByTestId('intake')).toHaveText('123 kcal');
    expect(diagnostics.consoleText()).not.toContain(TEST_AI_TOKEN);
    expect(diagnostics.consoleText()).not.toContain(RAW_MARKER);
  });

  test('NFR-1: CSP blocks inline script injection and normal app flows produce no CSP violations', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    await waitForServiceWorker(page);
    await navigate(page, 'history');
    await navigate(page, 'settings');
    await navigate(page, 'profile');
    await navigate(page, 'today');
    expect(await getCspViolations(page)).toEqual([]);

    const blocked = await page.evaluate(() => {
      const script = document.createElement('script');
      script.textContent = 'window.__inlineScriptRan = true;';
      document.body.append(script);
      return window.__inlineScriptRan ?? null;
    });
    expect(blocked).toBeNull();
    await expect
      .poll(async () => (await getCspViolations(page)).length)
      .toBeGreaterThan(0);
    const violations = await getCspViolations(page);
    expect(
      violations.some((violation) => violation.directive.startsWith('script-src')),
    ).toBe(true);
    expect(await page.evaluate(() => window.__inlineScriptRan ?? null)).toBeNull();
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('NFR-1/NFR-8: error-free German validation errors produce no pageerrors and keep previous data', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    await page.getByTestId('manual-kind').selectOption('food');
    await page.getByTestId('manual-description').fill('Bestehend');
    await page.getByTestId('manual-kcal').fill('150');
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('food-list')).toContainText('Bestehend');
    await expect(page.getByTestId('manual-description')).toHaveValue('');

    await page.getByTestId('manual-description').fill('');
    await page.getByTestId('manual-kcal').fill('abc');
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('manual-error')).toHaveText(
      'Bitte gib eine Beschreibung mit 1 bis 200 Zeichen ein.',
    );

    await navigate(page, 'profile');
    await expect(page.getByTestId('profile-bmr')).toHaveText(
      'Grundumsatz: 1780 kcal',
    );
    await page.getByTestId('profile-weight').fill('10');
    await page.getByTestId('profile-save').click();
    await expect(page.getByTestId('profile-error')).toHaveText(
      'Bitte gib ein Gewicht zwischen 20 und 400 kg ein.',
    );
    await expect(page.getByTestId('profile-weight')).toHaveValue('10');
    await expect(page.getByTestId('profile-bmr')).toHaveText(
      'Grundumsatz: 1780 kcal',
    );

    await openSettings(page);
    await page.getByTestId('inference-base-url').fill('not-a-url');
    await page.getByTestId('inference-model').fill(TEST_AI_MODEL);
    await page.getByTestId('inference-token').fill(TEST_AI_TOKEN);
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-error')).toHaveText(
      'Bitte gib eine gültige HTTP- oder HTTPS-Basis-URL ein.',
    );
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist nicht konfiguriert.',
    );

    await navigate(page, 'today');
    await expect(page.getByTestId('food-list')).toContainText('Bestehend');
    await expect(page.getByTestId('intake')).toHaveText('150 kcal');
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('food-list')).toContainText('Bestehend');
    await expect(page.getByTestId('intake')).toHaveText('150 kcal');
    expect(diagnostics.pageErrors).toEqual([]);
  });
});
