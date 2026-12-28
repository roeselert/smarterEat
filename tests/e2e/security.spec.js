import { test, expect } from '@playwright/test';
import {
  FIXED_CHAT_COMPLETIONS_URL,
  TEST_ACCESS_TOKEN,
  configureAi,
  getCspViolations,
  gotoChatReady,
  headerValue,
  installAiStub,
  installDiagnostics,
  navigate,
  openConfiguredChat,
  openSettings,
  sendChatMessage,
  startAppWithProfile,
  waitForChatMessages,
  waitForServiceWorker,
} from '../helpers/app.js';
import {
  AUTH_SESSION_KEY,
  dumpCookies,
  dumpLocalStorage,
  dumpSessionStorage,
  scanCachesForStrings,
  scanIndexedDbForStrings,
} from '../helpers/auth.js';
import { listRepoFiles, readRepoText } from '../helpers/repo.js';

const RAW_MARKER = 'RAW_PROVIDER_SECRET_PAYLOAD_4711';

const ALLOWED_URL_BY_FILE = new Map([
  [
    'src/smarter-eat/hf-auth/entity/oauth-config.js',
    new Set([
      'https://huggingface.co/oauth/authorize',
      'https://huggingface.co/oauth/token',
      'https://huggingface.co/oauth/userinfo',
      'https://huggingface.co/oauth/revoke',
    ]),
  ],
  [
    'src/smarter-eat/chat-nutrition/boundary/inference-client.js',
    new Set(['https://router.huggingface.co/v1/chat/completions']),
  ],
  [
    'src/smarter-eat/inference-settings/entity/inference-config.js',
    new Set(['https://router.huggingface.co/v1']),
  ],
  [
    'src/smarter-eat/local-store/boundary/migrations.js',
    new Set(['https://router.huggingface.co/v1']),
  ],
]);

test.describe('Security, privacy and safe rendering', () => {
  test('NFR-1/FR-2/FR-9: runtime source contains only fixed external endpoints, no unsafe DOM sinks, eval or logging', async () => {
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
      expect(source, `${file} enthält client_secret`).not.toMatch(
        /client_secret|clientSecret/i,
      );
      // The CSP connect-src allowlist names the two permitted hosts; exclude
      // that meta tag from URL literal scanning. CSP exactness is asserted in
      // app-shell.spec.js and space-deployment.spec.js.
      const urlSource =
        file === 'index.html'
          ? source.replace(
              /<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*>/i,
              '',
            )
          : source;
      for (const match of urlSource.matchAll(/https?:\/\/[^\s'")<>]+/g)) {
        urlFindings.push({ file, url: match[0] });
      }
    }

    expect(urlFindings.length).toBeGreaterThan(0);
    for (const finding of urlFindings) {
      const allowed = ALLOWED_URL_BY_FILE.get(finding.file);
      expect(
        allowed,
        `unerwartete externe URL in ${finding.file}: ${finding.url}`,
      ).toBeTruthy();
      expect(
        allowed.has(finding.url),
        `unerwartete externe URL in ${finding.file}: ${finding.url}`,
      ).toBe(true);
    }
    const oauthUrls = urlFindings.filter((finding) =>
      finding.url.startsWith('https://huggingface.co/'),
    );
    expect(oauthUrls).toHaveLength(4);
    expect(
      [...new Set(oauthUrls.map((finding) => finding.file))],
    ).toEqual(['src/smarter-eat/hf-auth/entity/oauth-config.js']);
    const routerUrls = urlFindings.filter((finding) =>
      finding.url.startsWith('https://router.huggingface.co/'),
    );
    expect(routerUrls.length).toBeGreaterThanOrEqual(3);
    expect(
      routerUrls.every((finding) =>
        [
          'src/smarter-eat/chat-nutrition/boundary/inference-client.js',
          'src/smarter-eat/inference-settings/entity/inference-config.js',
          'src/smarter-eat/local-store/boundary/migrations.js',
        ].includes(finding.file),
      ),
    ).toBe(true);

    // Legacy editable endpoint/token controls are gone from the runtime. The
    // data-backup section intentionally explains in German that API tokens are
    // not stored, so only the removed control hooks/labels are disallowed here.
    const runtimeSource = scannedFiles.map((file) => readRepoText(file)).join('\n');
    expect(runtimeSource).not.toMatch(
      /inference-base-url|inference-token|inference-clear-token|Token löschen|Token gespeichert/,
    );

    // No analytics/CDN/font references in static shell.
    const shellSources = [
      'index.html',
      'manifest.webmanifest',
      'sw.js',
      'styles/app.css',
    ]
      .map((file) => readRepoText(file))
      .join('\n');
    expect(shellSources).not.toMatch(
      /google-analytics|googletagmanager|fonts\.googleapis|cdn\.|unpkg|jsdelivr|sentry/i,
    );
  });

  test('NFR-1/FR-2/FR-9: session token goes only to the fixed router endpoint and never leaks to DOM, other storage, cache, URL or console', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await startAppWithProfile(page);
    await waitForServiceWorker(page);
    await configureAi(page);
    await gotoChatReady(page);

    await sendChatMessage(page, 'Ich hatte einen Apfel');
    await waitForChatMessages(page, 2);

    expect(stub.requests).toHaveLength(1);
    const aiRequest = stub.requests[0];
    expect(aiRequest.method).toBe('POST');
    expect(aiRequest.url).toBe(FIXED_CHAT_COMPLETIONS_URL);
    expect(aiRequest.url).not.toContain(TEST_ACCESS_TOKEN);
    expect(headerValue(aiRequest, 'authorization')).toBe(
      `Bearer ${TEST_ACCESS_TOKEN}`,
    );
    expect(aiRequest.bodyText).not.toContain(TEST_ACCESS_TOKEN);
    expect(JSON.stringify(aiRequest.body)).not.toContain(TEST_ACCESS_TOKEN);

    const appOrigin = new URL(page.url()).origin;
    const allowedOrigins = new Set([appOrigin, 'https://router.huggingface.co']);
    for (const request of diagnostics.requests) {
      const origin = new URL(request.url).origin;
      expect(
        allowedOrigins.has(origin),
        `unerwarteter Dritt-Origin: ${request.url}`,
      ).toBe(true);
      expect(request.url).not.toContain(TEST_ACCESS_TOKEN);
      if (origin !== appOrigin) {
        expect(request.url).toMatch(
          /^https:\/\/router\.huggingface\.co\/v1\/chat\/completions(?:\?.*)?$/,
        );
      } else {
        for (const [headerName, headerValue] of Object.entries(request.headers)) {
          expect(headerName.toLowerCase(), 'Token im Header').not.toContain(
            TEST_ACCESS_TOKEN,
          );
          expect(String(headerValue)).not.toContain(TEST_ACCESS_TOKEN);
        }
      }
    }
    for (const request of diagnostics.requests.filter(
      (entry) => new URL(entry.url).origin === 'https://router.huggingface.co',
    )) {
      expect(['POST', 'OPTIONS']).toContain(request.method);
    }

    expect(await page.locator('html').innerHTML()).not.toContain(TEST_ACCESS_TOKEN);
    expect(await page.evaluate(() => document.body.innerText)).not.toContain(
      TEST_ACCESS_TOKEN,
    );
    expect(page.url()).not.toContain(TEST_ACCESS_TOKEN);

    expect(await dumpLocalStorage(page)).toEqual({});
    expect(await dumpCookies(context)).toEqual([]);
    const sessionEntries = await dumpSessionStorage(page);
    const leakingSessionKeys = Object.entries(sessionEntries)
      .filter(([, value]) => String(value).includes(TEST_ACCESS_TOKEN))
      .map(([key]) => key);
    expect(leakingSessionKeys).toEqual([AUTH_SESSION_KEY]);
    for (const key of Object.keys(sessionEntries)) {
      if (key !== AUTH_SESSION_KEY) {
        expect(sessionEntries[key], `Token in sessionStorage ${key}`).not.toContain(
          TEST_ACCESS_TOKEN,
        );
      }
    }

    expect(await scanIndexedDbForStrings(page, [TEST_ACCESS_TOKEN])).toEqual([]);
    expect(await scanCachesForStrings(page, [TEST_ACCESS_TOKEN])).toEqual([]);
    expect(diagnostics.consoleText()).not.toContain(TEST_ACCESS_TOKEN);
    expect(JSON.stringify(diagnostics.pageErrors)).not.toContain(TEST_ACCESS_TOKEN);
    await expect(page.getByTestId('network-status')).toHaveText('Online');
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('NFR-8/NFR-1: provider error body, session token and stack details are never exposed; prior state stays intact', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondStatus(
      500,
      JSON.stringify({
        secret: RAW_MARKER,
        stack: 'Error: internal stack trace',
        token: TEST_ACCESS_TOKEN,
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
      TEST_ACCESS_TOKEN,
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
    expect(diagnostics.consoleText()).not.toContain(TEST_ACCESS_TOKEN);
    expect(diagnostics.consoleText()).not.toContain(RAW_MARKER);
  });

  test('NFR-1/FR-2: CSP blocks inline script injection and normal app flows produce no CSP violations', async ({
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

  test('NFR-1/NFR-8: German validation errors produce no pageerrors and keep previous data', async ({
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
    await page.getByTestId('inference-model').fill('x'.repeat(201));
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-error')).toHaveText(
      'Bitte gib ein Modell an (maximal 200 Zeichen).',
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
