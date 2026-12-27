import { test, expect } from '@playwright/test';
import {
  PROFILE_MALE,
  configureAi,
  fillProfileForm,
  gotoChatReady,
  installAiStub,
  installDiagnostics,
  navigate,
  selectHistoryDate,
} from '../helpers/app.js';

async function startAppRealClock(page) {
  await page.goto('./');
  await expect(page.getByTestId('profile-gate')).toBeVisible();
  await fillProfileForm(page, PROFILE_MALE);
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('today-view')).toBeVisible();
  await expect(page.getByTestId('today-date')).toHaveText(/^\d{2}\.\d{2}\.\d{4}$/);
}

test.describe('Performance and responsiveness', () => {
  test('NFR-3: cold-cache startup is interactive within 5s and DB init/migrations finish within 3s', async ({
    page,
  }) => {
    const startupStart = Date.now();
    await page.goto('./');
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await expect(page.getByTestId('profile-form')).toBeVisible();
    const startupMs = Date.now() - startupStart;
    console.log(`[perf] startup-to-interactive: ${startupMs} ms`);

    const dbInitMs = await page.evaluate(async () => {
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
      const migrations = await db.many('SELECT version FROM schema_migration');
      const elapsed = performance.now() - start;
      await db.close();
      return { elapsed, migrationCount: migrations.length };
    });
    console.log(`[perf] db-init+migrations: ${dbInitMs.elapsed.toFixed(1)} ms`);

    expect(startupMs).toBeLessThan(5000);
    expect(dbInitMs.elapsed).toBeLessThan(3000);
    expect(dbInitMs.migrationCount).toBeGreaterThanOrEqual(1);
  });

  test('NFR-3: entry mutations and history refresh reflect within 1s', async ({ page }) => {
    await startAppRealClock(page);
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

  test('NFR-3: UI remains responsive while an AI request is pending', async ({ page }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppRealClock(page);
    await configureAi(page);
    const stub = await installAiStub(page);
    const held = stub.hold();
    const received = held.waitForRequest();
    await gotoChatReady(page);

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
    await navigate(page, 'history');
    await expect(page.getByTestId('history-view')).toBeVisible();

    console.log(
      `[perf] pending-ai responsiveness rAF=${frameLatency.toFixed(1)}ms eventLoop=${eventLoopMs}ms navigation=${navigationMs}ms`,
    );
    expect(eventLoopMs).toBeLessThan(500);
    expect(navigationMs).toBeLessThan(1000);
    expect(diagnostics.pageErrors).toEqual([]);
    held.release();
    await page.waitForTimeout(100);
  });
});
