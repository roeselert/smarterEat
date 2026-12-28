import { test, expect } from '@playwright/test';
import {
  PROFILE_MALE,
  configureAi,
  getCspViolations,
  gotoChatReady,
  installAiStub,
  installDiagnostics,
  navigate,
  selectHistoryDate,
  startAppWithProfile,
} from '../helpers/app.js';
import {
  ensureTestAuth,
  installIdbJournal,
  listIndexedDbNames,
  readIdbJournal,
  setupTestAuth,
  signInThroughUi,
} from '../helpers/auth.js';

test.describe('Performance and responsiveness', () => {
  test('NFR-3/FR-1/FR-2: login gate renders within 5s without PGlite or IndexedDB initialization', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await installIdbJournal(page);
    await setupTestAuth(page, { authenticated: false });

    const gateStart = Date.now();
    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();
    await expect(page.getByTestId('login-button')).toBeEnabled();
    const gateMs = Date.now() - gateStart;
    console.log(`[perf] login-gate-to-usable: ${gateMs} ms`);

    expect(gateMs).toBeLessThan(5000);
    expect(
      diagnostics.requests.filter((request) =>
        request.url.includes('/vendor/pglite/'),
      ),
    ).toEqual([]);
    expect(await listIndexedDbNames(page)).toEqual([]);
    expect(await readIdbJournal(page)).toEqual([]);
    await expect(page.getByTestId('today-view')).toHaveCount(0);
    await expect(page.getByTestId('profile-gate')).toHaveCount(0);
  });

  test('NFR-3/FR-4: authenticated startup is interactive within 5s and DB init/migrations finish within 3s', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await ensureTestAuth(page);

    const startupStart = Date.now();
    await page.goto('./');
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await expect(page.getByTestId('profile-form')).toBeVisible();
    const startupMs = Date.now() - startupStart;
    console.log(`[perf] startup-to-interactive: ${startupMs} ms`);

    const dbInit = await page.evaluate(async () => {
      const base = `${location.origin}/smarter-eat/src/smarter-eat`;
      const { createLocalDatabase } = await import(
        `${base}/local-store/boundary/local-database.js`
      );
      const { loadPGliteClass } = await import(
        `${base}/local-store/boundary/pglite-loader.js`
      );
      const PGliteClass = await loadPGliteClass();
      const start = performance.now();
      const db = await createLocalDatabase({
        PGliteClass,
        dataDir: `idb://smarter-eat-perf-${crypto.randomUUID()}`,
      });
      const migrations = await db.many(
        'SELECT version FROM schema_migration ORDER BY version',
      );
      const legacyColumns = await db.one(
        `SELECT count(*)::int AS count
         FROM information_schema.columns
         WHERE table_name = 'inference_config'
           AND column_name IN ('base_url', 'api_token')`,
      );
      const elapsed = performance.now() - start;
      await db.close();
      return {
        elapsed,
        versions: migrations.map((row) => Number(row.version)),
        legacyColumnCount: Number(legacyColumns.count),
      };
    });
    console.log(`[perf] db-init+migrations: ${dbInit.elapsed.toFixed(1)} ms`);

    expect(startupMs).toBeLessThan(5000);
    expect(dbInit.elapsed).toBeLessThan(3000);
    expect(dbInit.versions).toEqual([1, 2]);
    expect(dbInit.legacyColumnCount).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('NFR-3: entry mutations and history refresh reflect within 1s', async ({ page }) => {
    // Fake clock keeps the day deterministic; test-runner wall-clock timings
    // still measure the real UI mutation latency.
    await startAppWithProfile(page, PROFILE_MALE);
    await expect(page.getByTestId('manual-fallback')).toBeVisible();

    await page.getByTestId('manual-kind').selectOption('food');
    await page.getByTestId('manual-description').fill('Performance Apfel');
    await page.getByTestId('manual-kcal').fill('120');
    const addStart = Date.now();
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('food-list')).toContainText('Performance Apfel');
    const addMs = Date.now() - addStart;

    await page
      .getByTestId('food-list')
      .locator('li')
      .first()
      .getByTestId('entry-edit')
      .click();
    await page.getByTestId('entry-description').fill('Performance Apfel groß');
    await page.getByTestId('entry-kcal').fill('180');
    const editStart = Date.now();
    await page.getByTestId('entry-save').click();
    await expect(page.getByTestId('food-list')).toContainText('Performance Apfel groß');
    await expect(page.getByTestId('intake')).toHaveText('180 kcal');
    const editMs = Date.now() - editStart;

    await page
      .getByTestId('food-list')
      .locator('li')
      .first()
      .getByTestId('entry-delete')
      .click();
    const deleteStart = Date.now();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
    const deleteMs = Date.now() - deleteStart;

    // Past-day add refreshes the History list while the day view stays open.
    await navigate(page, 'history');
    await selectHistoryDate(page, '2026-05-14');
    await page.getByTestId('past-entry-form').getByTestId('past-entry-description').fill(
      'Performance Suppe',
    );
    await page.getByTestId('past-entry-form').getByTestId('past-entry-kcal').fill('250');
    const historyStart = Date.now();
    await page.getByTestId('past-entry-add').click();
    await expect(page.getByTestId('history-day-link')).toHaveCount(1);
    const historyMs = Date.now() - historyStart;

    console.log(
      `[perf] mutation add=${addMs}ms edit=${editMs}ms delete=${deleteMs}ms history=${historyMs}ms`,
    );
    expect(addMs).toBeLessThan(1000);
    expect(editMs).toBeLessThan(1000);
    expect(deleteMs).toBeLessThan(1000);
    expect(historyMs).toBeLessThan(1000);
  });

  test('NFR-3/FR-12: UI remains responsive while an AI request is pending', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    const stub = await installAiStub(page);
    await configureAi(page);
    await gotoChatReady(page);
    const held = stub.hold();
    const received = held.waitForRequest();

    await page.getByTestId('chat-input').fill('Langsame Anfrage');
    await page.getByTestId('chat-send').click();
    await received;
    await expect(page.getByTestId('chat-input')).toBeDisabled();

    const eventLoopStart = Date.now();
    const frameLatency = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const start = performance.now();
          requestAnimationFrame(() => resolve(performance.now() - start));
        }),
    );
    const eventLoopMs = Date.now() - eventLoopStart;

    const navStart = Date.now();
    await navigate(page, 'profile');
    await expect(page.getByTestId('profile-form')).toBeVisible();
    await expect(page.getByTestId('profile-bmr')).toHaveText(/^Grundumsatz: \d+ kcal$/);
    const navigationMs = Date.now() - navStart;

    await navigate(page, 'today');
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await navigate(page, 'history');
    await expect(page.getByTestId('history-view')).toBeVisible();

    console.log(
      `[perf] pending-ai responsiveness rAF=${frameLatency.toFixed(1)}ms eventLoop=${eventLoopMs}ms navigation=${navigationMs}ms`,
    );
    expect(eventLoopMs).toBeLessThan(500);
    expect(navigationMs).toBeLessThan(1000);
    expect(diagnostics.pageErrors).toEqual([]);

    // The pending request completes after navigation; returning to Today
    // must show the persisted answer without blocking other views.
    await navigate(page, 'today');
    await expect(page.getByTestId('chat-view')).toBeVisible();
    held.release();
    await expect
      .poll(async () => {
        await page.evaluate(() => {
          window.dispatchEvent(new Event('online'));
        });
        return page.getByTestId('chat-message').count();
      })
      .toBe(2);
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-message').nth(1)).toHaveAttribute(
      'data-role',
      'assistant',
    );
    expect(stub.requests).toHaveLength(1);
  });

  test('NFR-3/FR-2: sign-in makes exactly one token and userinfo request and later navigation triggers no OAuth calls', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const { oauth } = await setupTestAuth(page, { authenticated: false });

    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();
    await signInThroughUi(page);
    await expect(page.getByTestId('profile-gate')).toBeVisible();

    expect(oauth.authorizeRequests).toHaveLength(1);
    expect(oauth.tokenRequests).toHaveLength(1);
    expect(oauth.userinfoRequests).toHaveLength(1);
    expect(oauth.revokeRequests).toHaveLength(0);

    for (const route of ['history', 'profile', 'settings', 'today']) {
      await navigate(page, route);
      await expect(page.getByTestId(
        {
          today: 'today-view',
          history: 'history-view',
          profile: 'profile-form',
          settings: 'inference-settings-form',
        }[route],
      )).toBeVisible();
    }

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    expect(oauth.authorizeRequests).toHaveLength(1);
    expect(oauth.tokenRequests).toHaveLength(1);
    expect(oauth.userinfoRequests).toHaveLength(1);
    expect(oauth.revokeRequests).toHaveLength(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });
});
