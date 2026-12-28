import { test, expect } from '@playwright/test';
import {
  FIXED_INFERENCE_URL,
  FIXED_NEXT_DAY,
  PROFILE_MALE,
  TEST_ACCESS_TOKEN,
  TEST_AI_MODEL,
  addManualTodayEntry,
  configureAi,
  fillManualFallback,
  getCspViolations,
  getStoredCacheUrls,
  gotoChatReady,
  installAiStub,
  installDiagnostics,
  navigate,
  openConfiguredChat,
  openSettings,
  sendChatMessage,
  setClockDate,
  setOffline,
  startAppWithProfile,
  waitForChatMessages,
  waitForServiceWorker,
} from '../helpers/app.js';
import { AUTH_SESSION_KEY } from '../helpers/auth.js';
import { readRepoText, serviceWorkerCacheName } from '../helpers/repo.js';

const ALLOWED_SESSION_KEYS = [AUTH_SESSION_KEY];

const APP_CACHE_OFFLINE_MESSAGE =
  'Du bist offline. Bitte stelle eine Internetverbindung her, um den Cache zu leeren und die App neu zu laden.';
const APP_CACHE_UNSUPPORTED_MESSAGE =
  'Dieser Browser unterstützt das Leeren des Offline-Caches nicht.';
const APP_CACHE_FAILED_MESSAGE =
  'Cache konnte nicht geleert werden. Bitte versuche es erneut.';

async function sortedCacheSnapshot(page) {
  const stored = await getStoredCacheUrls(page);
  return {
    names: [...stored.names].sort(),
    entries: Object.fromEntries(
      Object.entries(stored.entries)
        .map(([name, urls]) => [name, [...urls].sort()])
        .sort(([left], [right]) => left.localeCompare(right)),
    ),
  };
}

async function tokenLeakReport(page, secret, { allowedSessionKeys = [] } = {}) {
  return page.evaluate(
    async ({ value, allowedKeys }) => {
      const allowed = new Set(allowedKeys);
      const storage = [
        ...Object.entries({ ...localStorage }),
        ...Object.entries({ ...sessionStorage }).filter(
          ([key]) => !allowed.has(key),
        ),
      ]
        .map(([key, entry]) => `${key}=${entry}`)
        .join('\n');
      const cacheLeaks = [];
      for (const name of await caches.keys()) {
        if (name.includes(value)) {
          cacheLeaks.push(`name:${name}`);
        }
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
          if (request.url.includes(value)) {
            cacheLeaks.push(`url:${request.url}`);
          }
          const response = await cache.match(request);
          if (response && (await response.clone().text()).includes(value)) {
            cacheLeaks.push(`body:${request.url}`);
          }
        }
      }
      return {
        dom: document.documentElement.innerHTML.includes(value),
        text: document.body.innerText.includes(value),
        storage: storage.includes(value),
        cookie: document.cookie.includes(value),
        cacheLeaks,
      };
    },
    { value: secret, allowedKeys: allowedSessionKeys },
  );
}

function expectOnlyAllowedOriginRequests(diagnostics, appOrigin) {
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
    }
  }
}

test.describe('Cache leeren und Chat-Verlauf löschen', () => {
  test('FR-1/NFR-4: SW cache version is bumped, app-cache is precached and update hint points to Einstellungen', () => {
    const pwa = readRepoText('src/smarter-eat/app-shell/boundary/pwa-registration.js');
    expect(pwa).toContain(
      'Neue Version verfügbar. Cache in den Einstellungen leeren und neu laden.',
    );
    expect(pwa).not.toContain('Bitte lade die Seite neu');

    const sw = readRepoText('sw.js');
    expect(sw).not.toMatch(/const CACHE_VERSION = 'v1';/);
    expect(sw).toContain("'./src/smarter-eat/app-shell/boundary/app-cache.js'");
    expect(sw).toContain("key.startsWith('smarter-eat-shell-')");
  });

  test('FR-1/NFR-1/NFR-2/NFR-4: online cache clear deletes only app caches, unregisters the SW, reloads, re-registers and preserves PGlite data', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');

    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Cache Apfel',
      kcal: 150,
    });
    await configureAi(page);
    await gotoChatReady(page);
    await sendChatMessage(page, 'Vor dem Cache-Leeren');
    await waitForChatMessages(page, 2);
    await waitForServiceWorker(page);

    const cacheName = serviceWorkerCacheName();
    expect(cacheName).not.toBe('smarter-eat-shell-v1');
    const appScope = await page.evaluate(() => new URL('./', location.href).href);

    // Seed a stale app cache and an unrelated cache that must survive.
    await page.evaluate(async () => {
      const stale = await caches.open('smarter-eat-shell-v1');
      await stale.put(
        `${location.origin}/smarter-eat/stale-marker`,
        new Response('stale'),
      );
      const other = await caches.open('other-app-cache');
      await other.put(
        `${location.origin}/smarter-eat/other-marker`,
        new Response('keep'),
      );
    });
    const before = await getStoredCacheUrls(page);
    expect(before.names).toEqual(
      expect.arrayContaining([cacheName, 'smarter-eat-shell-v1', 'other-app-cache']),
    );

    await openSettings(page);
    const section = page.getByTestId('app-cache-section');
    await expect(section).toBeVisible();
    await expect(section.locator('h2')).toHaveText('App-Cache');
    await expect(section).toContainText('PGlite');
    await expect(page.getByTestId('app-cache-clear')).toHaveText(
      'Cache leeren und neu laden',
    );
    await expect(page.getByTestId('app-cache-clear')).toBeEnabled();
    await expect(page.getByTestId('app-cache-status')).toHaveText('');
    await expect(page.getByTestId('app-cache-status')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('app-cache-error')).toHaveText('');
    await expect(page.getByTestId('app-cache-error')).toHaveAttribute('role', 'alert');

    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });

    const loadPromise = page.waitForEvent('load');
    await page.getByTestId('app-cache-clear').click();
    await loadPromise;

    expect(dialogs).toBe(0);
    await expect(page.getByTestId('today-view')).toBeVisible();
    await waitForServiceWorker(page);
    await expect
      .poll(async () => (await getStoredCacheUrls(page)).names)
      .toContain(cacheName);

    const after = await getStoredCacheUrls(page);
    expect(after.names).toContain(cacheName);
    expect(after.names).not.toContain('smarter-eat-shell-v1');
    expect(after.names).toContain('other-app-cache');
    expect(
      after.entries['other-app-cache'].some((url) =>
        url.endsWith('/smarter-eat/other-marker'),
      ),
    ).toBe(true);
    expect(new URL(page.url()).pathname).toBe('/smarter-eat/');

    const registrations = await page.evaluate(async () => {
      const entries = await navigator.serviceWorker.getRegistrations();
      return entries.map((registration) => ({
        scope: registration.scope,
        activeState: registration.active?.state ?? null,
        scriptURL: registration.active?.scriptURL ?? null,
      }));
    });
    expect(registrations).toEqual([
      {
        scope: appScope,
        activeState: 'activated',
        scriptURL: `${new URL(appScope).origin}/smarter-eat/sw.js`,
      },
    ]);

    // PGlite data survived cache clearing and reload.
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Cache Apfel');
    await expect(page.getByTestId('intake')).toHaveText('150 kcal');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('chat-message').first()).toContainText(
      'Vor dem Cache-Leeren',
    );

    await openSettings(page);
    await expect(page.getByTestId('inference-fixed-url')).toHaveText(
      FIXED_INFERENCE_URL,
    );
    await expect(page.getByTestId('inference-model')).toHaveValue(TEST_AI_MODEL);
    await expect(page.getByTestId('inference-base-url')).toHaveCount(0);
    await expect(page.getByTestId('inference-token')).toHaveCount(0);
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist konfiguriert.',
    );

    const appOrigin = new URL(page.url()).origin;
    expectOnlyAllowedOriginRequests(diagnostics, appOrigin);
    expect(
      await tokenLeakReport(page, TEST_ACCESS_TOKEN, {
        allowedSessionKeys: ALLOWED_SESSION_KEYS,
      }),
    ).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
    expect(diagnostics.consoleText()).not.toContain(TEST_ACCESS_TOKEN);
    expect(stub.requests[0].bodyText).not.toContain(TEST_ACCESS_TOKEN);
    expect(await getCspViolations(page)).toEqual([]);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-1/NFR-2/NFR-4: offline cache clear shows German error, changes no caches/registration and does not reload', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Offline Cache Eintrag',
      kcal: 140,
    });
    await waitForServiceWorker(page);
    const before = await sortedCacheSnapshot(page);
    const registrationsBefore = await page.evaluate(async () => {
      return (await navigator.serviceWorker.getRegistrations()).length;
    });

    await openSettings(page);
    await setOffline(context, page, true);
    await page.evaluate(() => {
      window.__cacheClearNoReload = 'present';
    });

    await page.getByTestId('app-cache-clear').click();

    await expect(page.getByTestId('app-cache-error')).toHaveText(
      APP_CACHE_OFFLINE_MESSAGE,
    );
    await expect(page.getByTestId('app-cache-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('app-cache-status')).toHaveText('');
    await expect(page.getByTestId('app-cache-clear')).toBeEnabled();
    expect(await page.evaluate(() => window.__cacheClearNoReload)).toBe('present');
    expect(await sortedCacheSnapshot(page)).toEqual(before);

    const swState = await page.evaluate(async () => ({
      controller: Boolean(navigator.serviceWorker.controller),
      registrations: (await navigator.serviceWorker.getRegistrations()).length,
    }));
    expect(swState).toEqual({
      controller: true,
      registrations: registrationsBefore,
    });

    // Current app remains usable offline without reload.
    await navigate(page, 'today');
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('food-list')).toContainText('Offline Cache Eintrag');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-1/NFR-2/NFR-4: cache delete/unregister/caches-API failures show German errors, never reload and re-enable the button', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Fehler Apfel',
      kcal: 110,
    });
    await waitForServiceWorker(page);
    await openSettings(page);
    const before = await sortedCacheSnapshot(page);

    await page.evaluate(() => {
      window.__cacheFailureMarker = 'alive';
      window.__originalCacheDelete = CacheStorage.prototype.delete;
      CacheStorage.prototype.delete = async () => {
        throw new Error('delete failed');
      };
    });
    await page.getByTestId('app-cache-clear').click();
    await expect(page.getByTestId('app-cache-error')).toHaveText(
      APP_CACHE_FAILED_MESSAGE,
    );
    await expect(page.getByTestId('app-cache-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('app-cache-status')).toHaveText('');
    await expect(page.getByTestId('app-cache-clear')).toBeEnabled();
    expect(await page.evaluate(() => window.__cacheFailureMarker)).toBe('alive');
    expect(await sortedCacheSnapshot(page)).toEqual(before);

    // Cache deletion succeeded before registration lookup failed; failure still
    // surfaces, does not reload, re-enables the button and preserves user data.
    await page.evaluate(() => {
      CacheStorage.prototype.delete = window.__originalCacheDelete;
      window.__originalGetRegistrations =
        ServiceWorkerContainer.prototype.getRegistrations;
      ServiceWorkerContainer.prototype.getRegistrations = async () => {
        throw new Error('registrations failed');
      };
    });
    await page.getByTestId('app-cache-clear').click();
    await expect(page.getByTestId('app-cache-error')).toHaveText(
      APP_CACHE_FAILED_MESSAGE,
    );
    await expect(page.getByTestId('app-cache-clear')).toBeEnabled();
    expect(await page.evaluate(() => window.__cacheFailureMarker)).toBe('alive');

    await navigate(page, 'today');
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Fehler Apfel');
    await expect(page.getByTestId('intake')).toHaveText('110 kcal');

    await openSettings(page);
    await page.evaluate(() => {
      ServiceWorkerContainer.prototype.getRegistrations =
        window.__originalGetRegistrations;
      Object.defineProperty(window, 'caches', {
        value: undefined,
        configurable: true,
      });
    });
    await page.getByTestId('app-cache-clear').click();
    await expect(page.getByTestId('app-cache-error')).toHaveText(
      APP_CACHE_UNSUPPORTED_MESSAGE,
    );
    await expect(page.getByTestId('app-cache-clear')).toBeEnabled();
    expect(await page.evaluate(() => window.__cacheFailureMarker)).toBe('alive');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-1/NFR-2: chat clear deletes all messages immediately without confirmation and preserves proposals, daily data, profile and config', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');

    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Manueller Eintrag',
      kcal: 123,
    });
    await configureAi(page);
    await gotoChatReady(page);

    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });

    await sendChatMessage(page, 'Erster Vorschlag');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toHaveCount(1);
    await page.getByTestId('proposal-confirm').click();
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list')).toContainText('Haferflocken mit Milch');
    await expect(page.getByTestId('movement-list')).toContainText('30 Minuten Joggen');

    await sendChatMessage(page, 'Zweiter Vorschlag');
    await waitForChatMessages(page, 4);
    await expect(page.getByTestId('proposal-review')).toHaveCount(1);
    await expect(page.getByTestId('chat-clear-history')).toBeEnabled();

    const clearStart = Date.now();
    await page.getByTestId('chat-clear-history').click();
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    const clearDuration = Date.now() - clearStart;
    expect(clearDuration).toBeLessThan(1000);

    expect(dialogs).toBe(0);
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();
    await expect(page.getByTestId('chat-error')).toHaveText('');
    await expect(page.getByTestId('proposal-review')).toHaveCount(1);
    await expect(page.getByTestId('proposal-item')).toHaveCount(2);
    await expect(page.getByTestId('proposal-item').first()).toContainText('Essen');

    await expect(page.getByTestId('food-list')).toContainText('Manueller Eintrag');
    await expect(page.getByTestId('food-list')).toContainText('Haferflocken mit Milch');
    await expect(page.getByTestId('intake')).toHaveText('473 kcal');
    await expect(page.getByTestId('movement-list')).toContainText('30 Minuten Joggen');
    await expect(page.getByTestId('movement-total')).toHaveText('300 kcal');
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');

    const appOrigin = new URL(page.url()).origin;
    expectOnlyAllowedOriginRequests(diagnostics, appOrigin);
    expect(
      await tokenLeakReport(page, TEST_ACCESS_TOKEN, {
        allowedSessionKeys: ALLOWED_SESSION_KEYS,
      }),
    ).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
    expect(diagnostics.consoleText()).not.toContain(TEST_ACCESS_TOKEN);
    expect(
      stub.requests.every((request) => !request.bodyText.includes(TEST_ACCESS_TOKEN)),
    ).toBe(true);
    expect(await getCspViolations(page)).toEqual([]);
    expect(diagnostics.pageErrors).toEqual([]);

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();
    await expect(page.getByTestId('proposal-review')).toHaveCount(1);
    await expect(page.getByTestId('food-list')).toContainText('Manueller Eintrag');
    await expect(page.getByTestId('intake')).toHaveText('473 kcal');
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');

    await openSettings(page);
    await expect(page.getByTestId('inference-fixed-url')).toHaveText(
      FIXED_INFERENCE_URL,
    );
    await expect(page.getByTestId('inference-model')).toHaveValue(TEST_AI_MODEL);
    await expect(page.getByTestId('inference-base-url')).toHaveCount(0);
    await expect(page.getByTestId('inference-token')).toHaveCount(0);
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist konfiguriert.',
    );
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-2: clearHistory after AI failure keeps error/manual/dismiss UI without Retry and new request context excludes cleared messages', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondStatus(500, '{"error":"kaputt"}');
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Erste fehlgeschlagene Nachricht');
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(1);
    await expect(page.getByTestId('ai-retry')).toBeVisible();

    await page.getByTestId('chat-clear-history').click();
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('ai-retry')).toHaveCount(0);
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('manual-dismiss')).toBeVisible();

    // Manual fallback still works on the preserved failed turn after clearing.
    await fillManualFallback(page, {
      kind: 'food',
      description: 'Manuell nach Löschen',
      kcal: '180',
    });
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('ai-error')).toHaveCount(0);
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('food-list')).toContainText('Manuell nach Löschen');
    await expect(page.getByTestId('intake')).toHaveText('180 kcal');
    await expect(page.getByTestId('chat-input')).toBeEnabled();

    // A new message after clearing sends only system prompt + new user message.
    await sendChatMessage(page, 'Zweite Nachricht');
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(1);
    expect(stub.requests).toHaveLength(2);
    const secondRequest = stub.requests[1];
    expect(secondRequest.body.messages).toHaveLength(2);
    expect(secondRequest.body.messages[0].role).toBe('system');
    expect(secondRequest.body.messages[1]).toEqual({
      role: 'user',
      content: 'Zweite Nachricht',
    });
    expect(
      secondRequest.body.messages.some((message) =>
        message.content.includes('Erste fehlgeschlagene Nachricht'),
      ),
    ).toBe(false);
    expect(
      secondRequest.body.messages.some((message) =>
        message.content.includes('Manuell nach Löschen'),
      ),
    ).toBe(false);

    // Clearing a second failed turn still allows Dismiss and hides Retry.
    await page.getByTestId('chat-clear-history').click();
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('ai-retry')).toHaveCount(0);
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await page.getByTestId('manual-dismiss').click();
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('ai-retry')).toHaveCount(0);
    await expect(page.getByTestId('chat-input')).toBeEnabled();

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('ai-retry')).toHaveCount(0);
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();
    await expect(page.getByTestId('food-list')).toContainText('Manuell nach Löschen');
    await expect(page.getByTestId('intake')).toHaveText('180 kcal');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-2: clear button is disabled while an AI request is pending and becomes enabled after the answer', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Erste Frage');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('chat-clear-history')).toBeEnabled();

    const held = stub.hold({ fixture: 'clarification.json' });
    const received = held.waitForRequest();
    await sendChatMessage(page, 'Zweite Frage');
    await received;

    expect(stub.requests).toHaveLength(2);
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('chat-input')).toBeDisabled();

    held.release();
    await waitForChatMessages(page, 4);
    await expect(page.getByTestId('chat-clear-history')).toBeEnabled();
    expect(stub.requests).toHaveLength(2);

    await page.getByTestId('chat-clear-history').click();
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();
    expect(stub.requests).toHaveLength(2);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-2: pending proposal remains confirmable after chat clear on its original target date across midnight and reload', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Vorschlag für heute');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toHaveCount(1);

    await page.getByTestId('chat-clear-history').click();
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(page.getByTestId('proposal-review')).toHaveCount(1);
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();

    await setClockDate(page, FIXED_NEXT_DAY);
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByTestId('today-date')).toHaveText('16.05.2026');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    await page.getByTestId('proposal-confirm').click();
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('today-date')).toHaveText('16.05.2026');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');

    await navigate(page, 'history');
    const link = page.getByTestId('history-day-link');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('data-date', '2026-05-15');
    await link.click();
    await expect(page.getByTestId('day-date')).toHaveAttribute(
      'data-date',
      '2026-05-15',
    );
    await expect(page.getByTestId('past-food-list')).toContainText(
      'Haferflocken mit Milch',
    );
    await expect(page.getByTestId('past-movement-list')).toContainText(
      '30 Minuten Joggen',
    );

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('today-date')).toHaveText('16.05.2026');
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    await navigate(page, 'history');
    const persistedLink = page.getByTestId('history-day-link');
    await expect(persistedLink).toHaveCount(1);
    await expect(persistedLink).toHaveAttribute('data-date', '2026-05-15');
    await expect(persistedLink).toContainText('Aufnahme: 350 kcal');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-4: chat clear works offline without an AI request and stays cleared after offline reload', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Offline löschen');
    await waitForChatMessages(page, 2);
    await waitForServiceWorker(page);
    const requestCount = stub.requests.length;

    await setOffline(context, page, true);
    await expect(page.getByTestId('ai-unavailable')).toBeVisible();
    await expect(page.getByTestId('chat-clear-history')).toBeEnabled();

    await page.getByTestId('chat-clear-history').click();
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();
    await expect(page.getByTestId('chat-error')).toHaveText('');
    await expect(page.getByTestId('ai-unavailable')).toBeVisible();
    expect(stub.requests).toHaveLength(requestCount);

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();
    expect(stub.requests).toHaveLength(requestCount);
    expect(diagnostics.pageErrors).toEqual([]);
  });
});
