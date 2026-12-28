import { test, expect } from '@playwright/test';
import {
  FIXED_INFERENCE_URL,
  FIXED_NOW,
  PROFILE_MALE,
  TODAY_GERMAN,
  addManualTodayEntry,
  addPastEntry,
  configureAi,
  fillProfileForm,
  getStoredCacheUrls,
  installAiStub,
  installClock,
  installDiagnostics,
  navigate,
  openPastDay,
  openProfileEdit,
  openSettings,
  sendChatMessage,
  setOffline,
  startAppWithProfile,
  waitForChatMessages,
  waitForServiceWorker,
} from '../helpers/app.js';
import {
  TEST_ACCESS_TOKEN,
  ensureTestAuth,
  scanCachesForStrings,
  setupTestAuth,
} from '../helpers/auth.js';
import {
  listRepoFiles,
  readPngDimensions,
  readRepoText,
  serviceWorkerCacheName,
} from '../helpers/repo.js';

function parsePrecacheUrls() {
  const sw = readRepoText('sw.js');
  const match = sw.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
  if (!match) {
    throw new Error('PRECACHE_URLS nicht in sw.js gefunden');
  }
  return [...match[1].matchAll(/'(\.\/[^']+)'/g)].map((entry) => entry[1]);
}

test.describe('Offline PWA, service worker cache and manifest', () => {
  test('FR-15/NFR-6: manifest, PNG icons and precache list cover all runtime assets including hf-auth', async ({
    page,
    context,
  }) => {
    const manifest = JSON.parse(readRepoText('manifest.webmanifest'));
    expect(manifest.name).toBe('smarterEat');
    expect(manifest.short_name).toBe('smarterEat');
    expect(manifest.lang).toBe('de');
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    expect(manifest.display).toBe('standalone');
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);

    const iconSpecs = [
      { src: 'icons/icon-192.png', size: 192 },
      { src: 'icons/icon-512.png', size: 512 },
    ];
    for (const icon of iconSpecs) {
      const manifestIcon = manifest.icons.find((entry) => entry.src === icon.src);
      expect(manifestIcon, `${icon.src} im Manifest`).toBeTruthy();
      expect(manifestIcon.sizes).toBe(`${icon.size}x${icon.size}`);
      expect(manifestIcon.type).toBe('image/png');
      expect(readPngDimensions(icon.src)).toEqual({
        width: icon.size,
        height: icon.size,
      });
      const response = await context.request.get(
        new URL(icon.src, 'http://127.0.0.1:4173/smarter-eat/').href,
      );
      expect(response.ok()).toBe(true);
      expect(response.headers()['content-type']).toContain('image/png');
    }

    // Every runtime asset is listed for atomic precache (FR-15/NFR-6).
    const precacheUrls = parsePrecacheUrls();
    const runtimePaths = [
      'index.html',
      'manifest.webmanifest',
      ...listRepoFiles('styles'),
      ...listRepoFiles('icons'),
      ...listRepoFiles('src'),
      ...listRepoFiles('vendor/pglite'),
    ].sort();
    const precachePaths = precacheUrls
      .map((relative) => relative.replace(/^\.\//, ''))
      .sort();
    expect(precachePaths).toEqual(runtimePaths);
    expect(precachePaths).toContain(
      'src/smarter-eat/hf-auth/boundary/oauth-browser.js',
    );
    expect(precachePaths).toContain('src/smarter-eat/hf-auth/boundary/login-gate.js');
    expect(precachePaths).toContain('src/smarter-eat/hf-auth/boundary/session-store.js');
    expect(precachePaths).toContain('src/smarter-eat/hf-auth/control/oauth-flow.js');
    expect(precachePaths).toContain('src/smarter-eat/hf-auth/control/pkce.js');
    expect(precachePaths).toContain(
      'src/smarter-eat/data-backup/entity/backup-document.js',
    );
    expect(precachePaths).toContain(
      'src/smarter-eat/data-backup/control/backup-management.js',
    );
    expect(precachePaths).toContain(
      'src/smarter-eat/data-backup/boundary/backup-section.js',
    );
    expect(precacheUrls.every((url) => url.startsWith('./'))).toBe(true);
    for (const url of precacheUrls) {
      expect(url).not.toMatch(
        /huggingface\.co|\/oauth\/|chat\/completions/i,
      );
    }

    const sw = readRepoText('sw.js');
    expect(sw).toContain("const CACHE_VERSION = 'v5';");
    expect(sw).toContain('const CACHE_NAME = `smarter-eat-shell-${CACHE_VERSION}`;');
    expect(sw).toContain('caches');
    expect(sw).toContain('.open(CACHE_NAME)');
    expect(sw).toContain('.addAll(PRECACHE_URLS)');
    expect(sw).toContain('self.skipWaiting()');
    expect(sw).toContain('self.clients.claim()');
    expect(sw).toContain("request.method !== 'GET'");
    expect(sw).toContain('url.origin !== self.location.origin');
    expect(sw).toContain("url.pathname.endsWith('/chat/completions')");
    expect(sw).toContain('cache.match(APP_SHELL_URL)');
    expect(sw).not.toMatch(
      /https:\/\/(?:huggingface|router\.huggingface)\.co/,
    );
    const readme = readRepoText('README.md');
    expect(readme).toMatch(/CACHE_VERSION/);
    expect(readme).toContain("'v5'");
    expect(readme).not.toContain("aktuell 'v2'");
    expect(readme).toMatch(/Schema v2/);
    const agent = readRepoText('AGENT.md');
    expect(agent).toMatch(/Service Worker Cache v5/);
    expect(agent).not.toMatch(/Service Worker Cache v2/);
    expect(agent).not.toMatch(/Service Worker Cache v3/);

    await ensureTestAuth(page);
    await installClock(page, FIXED_NOW);
    await page.goto('./');
    await waitForServiceWorker(page);
    await expect(page.getByTestId('pwa-status')).toHaveText(
      'App ist offline verfügbar.',
    );

    const cacheName = serviceWorkerCacheName();
    expect(cacheName).toBe('smarter-eat-shell-v5');
    const stored = await getStoredCacheUrls(page);
    expect(stored.names).toContain(cacheName);
    expect(stored.names).not.toContain('smarter-eat-shell-v1');
    expect(stored.names).not.toContain('smarter-eat-shell-v2');
    const cachedPaths = stored.entries[cacheName]
      .map((url) => new URL(url).pathname)
      .sort();
    expect(cachedPaths).toEqual(
      precacheUrls.map((relative) => new URL(relative, page.url()).pathname).sort(),
    );
    expect(
      stored.entries[cacheName].every((url) =>
        url.startsWith('http://127.0.0.1:4173/smarter-eat/'),
      ),
    ).toBe(true);
    expect(await scanCachesForStrings(page, [TEST_ACCESS_TOKEN])).toEqual([]);
  });

  test('FR-9: activation installs the current v5 shell cache with complete precache and deletes previous shell caches', async ({
    page,
  }) => {
    await ensureTestAuth(page);
    await installClock(page, FIXED_NOW);
    const cacheName = serviceWorkerCacheName();
    expect(cacheName).toBe('smarter-eat-shell-v5');

    // Seed caches on the origin before the app registers/activates the worker.
    await page.goto('http://127.0.0.1:4173/smarter-eat/__cache-seed__');
    const legacyUrl = 'http://127.0.0.1:4173/smarter-eat/legacy-cache-entry.txt';
    const staleShellCaches = [
      'smarter-eat-shell-v1',
      'smarter-eat-shell-v2',
      'smarter-eat-shell-v3',
      'smarter-eat-shell-v4',
    ];
    const seededNames = await page.evaluate(
      async ({ url, names }) => {
        for (const name of [...names, 'other-app-cache']) {
          const cache = await caches.open(name);
          await cache.put(new Request(url), new Response(`legacy:${name}`));
        }
        return caches.keys();
      },
      { url: legacyUrl, names: staleShellCaches },
    );
    expect(seededNames).toEqual(
      expect.arrayContaining([...staleShellCaches, 'other-app-cache']),
    );

    await page.goto('./');
    await waitForServiceWorker(page);
    await expect(page.getByTestId('pwa-status')).toHaveText(
      'App ist offline verfügbar.',
    );

    const stored = await getStoredCacheUrls(page);
    expect(stored.names).toContain(cacheName);
    for (const staleName of staleShellCaches) {
      expect(stored.names).not.toContain(staleName);
    }
    // Non-shell caches are untouched by the activate cleanup filter.
    expect(stored.names).toContain('other-app-cache');
    expect(stored.entries['other-app-cache']).toEqual([legacyUrl]);

    const expectedPaths = parsePrecacheUrls()
      .map((relative) => new URL(relative, page.url()).pathname)
      .sort();
    const cachedPaths = stored.entries[cacheName]
      .map((url) => new URL(url).pathname)
      .sort();
    expect(cachedPaths).toEqual(expectedPaths);
  });

  test('FR-15/FR-2/NFR-4: after SW activation offline reload and local data/history/profile work', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Offline Apfel',
      kcal: 150,
    });
    await waitForServiceWorker(page);
    await expect(page.getByTestId('pwa-status')).toHaveText(
      'App ist offline verfügbar.',
    );

    await setOffline(context, page, true);
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('today-date')).toHaveText(TODAY_GERMAN);
    await expect(page.getByTestId('food-list')).toContainText('Offline Apfel');
    await expect(page.getByTestId('intake')).toHaveText('150 kcal');
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('startup-error')).toHaveCount(0);

    // History and past-day mutations work offline.
    await openPastDay(page, '2026-05-14');
    await addPastEntry(page, {
      kind: 'food',
      description: 'Offline Suppe',
      kcal: 320,
    });
    await addPastEntry(page, {
      kind: 'movement',
      description: 'Offline Laufen',
      kcal: 180,
    });
    await expect(page.getByTestId('intake')).toHaveText('320 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('180 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1960 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1640 kcal');

    // Profile editing and recalculation work offline.
    await openProfileEdit(page);
    await fillProfileForm(page, {
      sex: 'female',
      ageYears: '30',
      heightCm: '165',
      weightKg: '60',
      goalOffset: '-100',
    });
    await page.getByTestId('profile-save').click();
    await expect(page.getByTestId('profile-status')).toHaveText('Profil gespeichert.');
    await expect(page.getByTestId('profile-bmr')).toHaveText(
      'Grundumsatz: 1320 kcal',
    );

    // Settings open offline and show fixed URL and saved state.
    await openSettings(page);
    await expect(page.getByTestId('inference-fixed-url')).toHaveText(
      FIXED_INFERENCE_URL,
    );
    await expect(page.getByTestId('inference-model')).toHaveValue('');
    await expect(page.getByTestId('inference-status')).toHaveText(
      'KI ist nicht konfiguriert.',
    );

    await navigate(page, 'history');
    const link = page.getByTestId('history-day-link');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('data-date', '2026-05-14');
    await expect(link).toContainText('Aufnahme: 320 kcal');
    await expect(link).toContainText('Tagesbudget: 1960 kcal');

    // Reload offline again to prove everything was persisted locally.
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('resting-energy')).toHaveText('1320 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveText('-100 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Offline Apfel');

    await setOffline(context, page, false);
    await expect(page.getByTestId('network-status')).toHaveText('Online');
    await openPastDay(page, '2026-05-14');
    await expect(page.getByTestId('past-food-list')).toContainText('Offline Suppe');
    // Past day kept its original snapshot (created before the offline profile edit).
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-15/FR-2: offline reload without an active session in a new tab shows the login gate from cache', async ({
    page,
    context,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await waitForServiceWorker(page);
    await setOffline(context, page, true);

    const freshPage = await context.newPage();
    try {
      await setupTestAuth(freshPage, { authenticated: false });
      await freshPage.goto('./');
      await expect(freshPage.getByTestId('login-gate')).toBeVisible();
      await expect(freshPage.getByTestId('login-button')).toBeVisible();
      await expect(freshPage.getByTestId('today-view')).toHaveCount(0);
      await expect(freshPage.getByTestId('startup-error')).toHaveCount(0);
    } finally {
      await freshPage.close();
    }
  });

  test('FR-12/FR-15/C12: offline configured AI shows fallback, sends no queued request, and recovers online', async ({
    page,
    context,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await startAppWithProfile(page, PROFILE_MALE);
    await configureAi(page);
    await navigate(page, 'today');
    await waitForServiceWorker(page);

    await setOffline(context, page, true);
    await expect(page.getByTestId('ai-unavailable')).toHaveText(
      'Du bist offline. Die KI ist nicht erreichbar; du kannst Einträge manuell erfassen.',
    );
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('ai-unavailable')).toHaveText(
      'Du bist offline. Die KI ist nicht erreichbar; du kannst Einträge manuell erfassen.',
    );
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    expect(stub.requests).toHaveLength(0);

    await page.getByTestId('manual-description').fill('Offline Brot');
    await page.getByTestId('manual-kcal').fill('210');
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('food-list')).toContainText('Offline Brot');
    // No background queue or automatic retry while offline.
    await page.clock.fastForward(45000);
    await page.waitForTimeout(300);
    expect(stub.requests).toHaveLength(0);

    await setOffline(context, page, false);
    await expect(page.getByTestId('network-status')).toHaveText('Online');
    await expect(page.getByTestId('ai-unavailable')).toBeHidden();
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await page.waitForTimeout(300);
    expect(stub.requests).toHaveLength(0);

    await sendChatMessage(page, 'Ich hatte ein Brot');
    await waitForChatMessages(page, 2);
    expect(stub.requests).toHaveLength(1);
    await expect(page.getByTestId('food-list')).toContainText('Offline Brot');
  });

  test('FR-15/FR-2/NFR-1: AI OAuth and router requests are never cached or intercepted by the service worker', async ({
    page,
    context,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await startAppWithProfile(page, PROFILE_MALE);
    await configureAi(page);
    await navigate(page, 'today');
    await waitForServiceWorker(page);

    await sendChatMessage(page, 'Ich hatte einen Apfel');
    await waitForChatMessages(page, 2);
    expect(stub.requests).toHaveLength(1);

    const stored = await getStoredCacheUrls(page);
    for (const urls of Object.values(stored.entries)) {
      for (const url of urls) {
        expect(url).not.toContain('router.huggingface.co');
        expect(url).not.toContain('huggingface.co/oauth');
        expect(url).not.toMatch(/\/chat\/completions/);
        expect(url).not.toContain(TEST_ACCESS_TOKEN);
        expect(url.startsWith('http://127.0.0.1:4173/smarter-eat/')).toBe(true);
      }
    }
    expect(await scanCachesForStrings(page, [TEST_ACCESS_TOKEN])).toEqual([]);

    // Remove the Playwright route stub so the offline request hits the real
    // service-worker/network path instead of being fulfilled by test tooling.
    await page.unroute(
      /^https:\/\/router\.huggingface\.co\/v1\/chat\/completions(?:\?.*)?$/,
    );
    await setOffline(context, page, true);

    // Cross-origin router POST is not served from cache offline.
    const directRouterPost = await page.evaluate(async () => {
      try {
        const response = await fetch(
          'https://router.huggingface.co/v1/chat/completions',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          },
        );
        return { resolved: true, status: response.status };
      } catch (error) {
        return { resolved: false, error: String(error) };
      }
    });
    expect(directRouterPost.resolved).toBe(false);

    // Non-GET requests are bypassed by the service worker even for a cached
    // same-origin path, while a GET of the same cached asset still works.
    const directGet = await page.evaluate(async () => {
      const response = await fetch(
        './src/smarter-eat/app-shell/boundary/app-shell.js',
      );
      return { ok: response.ok, status: response.status };
    });
    expect(directGet.ok).toBe(true);

    const directSameOriginPost = await page.evaluate(async () => {
      try {
        const response = await fetch(
          './src/smarter-eat/app-shell/boundary/app-shell.js',
          { method: 'POST', body: '{}' },
        );
        return { resolved: true, status: response.status };
      } catch (error) {
        return { resolved: false, error: String(error) };
      }
    });
    expect(directSameOriginPost.resolved).toBe(false);

    // The cached index is still served for navigation fallback.
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(2);
  });
});
