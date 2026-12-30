import { test, expect } from '@playwright/test';
import {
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
  listRepoFiles,
  readPngDimensions,
  readRepoText,
  repoFileExists,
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
  test('FR-15/NFR-6: manifest, PNG icons and precache list cover all runtime assets', async ({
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

    // Every runtime asset is listed for atomic precache.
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
    // _headers ist Cloudflare-Deployment-Konfiguration und kein Runtime-Asset.
    expect(precachePaths).not.toContain('_headers');
    expect(precacheUrls).not.toContain('./_headers');
    expect(repoFileExists('_headers')).toBe(true);

    const sw = readRepoText('sw.js');
    expect(sw).toMatch(/const CACHE_VERSION = 'v\d+';/);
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
    expect(readRepoText('README.md')).toMatch(/CACHE_VERSION|cache version|Cache-Version/i);

    await installClock(page, FIXED_NOW);
    await page.goto('./');
    await waitForServiceWorker(page);
    await expect(page.getByTestId('pwa-status')).toHaveText(
      'App ist offline verfügbar.',
    );

    const cacheName = serviceWorkerCacheName();
    const stored = await getStoredCacheUrls(page);
    expect(stored.names).toContain(cacheName);
    const cachedPaths = stored.entries[cacheName]
      .map((url) => new URL(url).pathname)
      .sort();
    expect(cachedPaths).toEqual(
      precacheUrls
        .map((relative) => new URL(relative, page.url()).pathname)
        .sort(),
    );
    expect(stored.entries[cacheName].every((url) =>
      url.startsWith('http://127.0.0.1:4173/smarter-eat/'),
    )).toBe(true);
  });

  test('FR-15/FR-2: after SW activation offline reload and local data/history/profile work', async ({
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

    // Settings open offline and show saved config.
    await openSettings(page);
    await expect(page.getByTestId('inference-base-url')).toHaveValue(
      'https://router.huggingface.co/v1',
    );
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

  test('FR-15/NFR-1: AI endpoint requests are never cached or intercepted by the service worker', async ({
    page,
    context,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await startAppWithProfile(page, PROFILE_MALE);
    await configureAi(page, { token: 'hf_offline_cache_secret_123' });
    await navigate(page, 'today');
    await waitForServiceWorker(page);

    await sendChatMessage(page, 'Ich hatte einen Apfel');
    await waitForChatMessages(page, 2);
    expect(stub.requests).toHaveLength(1);

    const stored = await getStoredCacheUrls(page);
    for (const urls of Object.values(stored.entries)) {
      for (const url of urls) {
        expect(url).not.toMatch(/\/ai\/v1\//);
        expect(url).not.toContain('/chat/completions');
        expect(url).not.toContain('hf_offline_cache_secret_123');
      }
    }

    // Remove the Playwright route stub so the offline request hits the real
    // service-worker/network path instead of being fulfilled by test tooling.
    await page.unroute('**/ai/v1/chat/completions');
    // A direct non-GET fetch to the AI endpoint is not served from cache offline.
    await setOffline(context, page, true);
    const directPost = await page.evaluate(async () => {
      try {
        const response = await fetch('./ai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        return { resolved: true, status: response.status };
      } catch (error) {
        return { resolved: false, error: String(error) };
      }
    });
    expect(directPost.resolved).toBe(false);

    // The cached index is still served for navigation fallback.
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(2);
  });
});
