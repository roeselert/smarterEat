import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  FIXED_NEXT_DAY,
  PAST_DAY,
  PREVIOUS_DAY,
  PROFILE_MALE,
  addManualTodayEntry,
  addPastEntry,
  configureAi,
  fillProfileForm,
  getCspViolations,
  getStoredCacheUrls,
  horizontalOverflow,
  installAiStub,
  installDiagnostics,
  navigate,
  openConfiguredChat,
  openPastDay,
  openProfileEdit,
  reloadApp,
  selectHistoryDate,
  setClockDate,
  setOffline,
  startAppWithProfile,
  waitForServiceWorker,
} from '../helpers/app.js';
import {
  listRepoFiles,
  readRepoText,
  serviceWorkerCacheName,
} from '../helpers/repo.js';

const COPY_LABEL = 'Einträge in heute übernehmen';
const TODAY_FOR_MAIN = '15.05.2026';

async function setProfile(page, profile) {
  await openProfileEdit(page);
  await fillProfileForm(page, profile);
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-status')).toHaveText('Profil gespeichert.');
}

/**
 * Test harness: patches only the served copy of day-log.js for this page so
 * e2e tests can deterministically pause a copy, count calls, and inject typed
 * or mid-transaction failures without touching production files.
 */
async function installCopyHarness(page) {
  await page.route('**/src/smarter-eat/daily-log/control/day-log.js', async (route) => {
    const response = await route.fetch();
    let body = await response.text();

    const startMarker = `  async function copyEntriesToToday(sourceDateKey) {
    const { today, isToday } = validateDateKey(sourceDateKey);`;
    const startPatch = `  async function copyEntriesToToday(sourceDateKey) {
    globalThis.__e2eCopyCalls = (globalThis.__e2eCopyCalls ?? 0) + 1;
    if (globalThis.__e2eCopyGate) {
      const gate = globalThis.__e2eCopyGate;
      globalThis.__e2eCopyGate = null;
      await gate;
    }
    if (globalThis.__e2eCopyFailure) {
      const failure = globalThis.__e2eCopyFailure;
      globalThis.__e2eCopyFailure = null;
      if (failure === 'GENERIC') {
        throw new Error('simulierter interner Kopierfehler');
      }
      throw dayLogError(failure, 'simulierter Kopierfehler');
    }
    const { today, isToday } = validateDateKey(sourceDateKey);`;
    if (!body.includes(startMarker)) {
      throw new Error('copyEntriesToToday-Markierung nicht gefunden');
    }
    body = body.replace(startMarker, startPatch);

    const transactionMarker = `    return db.transaction(async (tx) => {
      const sourceDay = await loadDayByDate(tx, sourceDateKey);`;
    const transactionPatch = `    const __e2eTransaction = db.transaction(async (tx) => {
      const sourceDay = await loadDayByDate(tx, sourceDateKey);`;
    if (!body.includes(transactionMarker)) {
      throw new Error('copyEntriesToToday-Transaktionsmarkierung nicht gefunden');
    }
    body = body.replace(transactionMarker, transactionPatch);

    const insertMarker = `      await tx.query(COPY_SQL.food, [todayRow.id, 'manual', sourceDay.id]);
      await tx.query(COPY_SQL.movement, [todayRow.id, 'manual', sourceDay.id]);`;
    const insertPatch = `      await tx.query(COPY_SQL.food, [todayRow.id, 'manual', sourceDay.id]);
      if (globalThis.__e2eFailMidTransaction) {
        globalThis.__e2eFailMidTransaction = false;
        throw new Error('simulierter Fehler nach Einfügen');
      }
      await tx.query(COPY_SQL.movement, [todayRow.id, 'manual', sourceDay.id]);`;
    if (!body.includes(insertMarker)) {
      throw new Error('copyEntriesToToday-Insertmarkierung nicht gefunden');
    }
    body = body.replace(insertMarker, insertPatch);

    const settleMarker = `        day,
      };
    });
  }

  return {
    getToday,`;
    const settlePatch = `        day,
      };
    });
    globalThis.__e2eCopySettled = false;
    return __e2eTransaction.finally(() => {
      globalThis.__e2eCopySettled = true;
    });
  }

  return {
    getToday,`;
    if (!body.includes(settleMarker)) {
      throw new Error('copyEntriesToToday-Endmarkierung nicht gefunden');
    }
    body = body.replace(settleMarker, settlePatch);

    await route.fulfill({
      response,
      headers: { ...response.headers(), 'content-type': 'text/javascript; charset=utf-8' },
      body,
    });
  });
}

async function seriousViolations(page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.map((node) => ({
        target: node.target,
        summary: node.failureSummary,
      })),
    }));
}

async function activeTestId(page) {
  return page.evaluate(() => document.activeElement?.dataset?.testid ?? null);
}

async function tabToTestId(page, testId, { maxPresses = 200 } = {}) {
  for (let index = 0; index < maxPresses; index += 1) {
    await page.keyboard.press('Tab');
    if ((await activeTestId(page)) === testId) {
      return;
    }
  }
  throw new Error(`Konnte ${testId} nicht per Tab erreichen.`);
}

function parsePrecacheUrls() {
  const sw = readRepoText('sw.js');
  const match = sw.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
  if (!match) {
    throw new Error('PRECACHE_URLS nicht in sw.js gefunden');
  }
  return [...match[1].matchAll(/'(\.\/[^']+)'/g)].map((entry) => entry[1]);
}

async function openPastDayForCopy(page) {
  await openPastDay(page, PAST_DAY);
  await addPastEntry(page, { kind: 'food', description: 'Suppe', kcal: 600 });
  await addPastEntry(page, { kind: 'movement', description: 'Radfahren', kcal: 250 });
  await expect(page.getByTestId('copy-day-to-today')).toBeEnabled();
}

test.describe('Einträge vergangener Tage nach heute übernehmen', () => {
  test('FR-1/FR-2/NFR-2/NFR-5: past-day copy action placement, immediate append, status, Today metrics, source immutability and reload persistence', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 100 });
    await openPastDayForCopy(page);

    const placement = await page.evaluate(() => {
      const view = document.querySelector('[data-testid="day-view"]');
      const food = view?.querySelector('[data-testid="past-food-list"]');
      const movement = view?.querySelector('[data-testid="past-movement-list"]');
      const copy = view?.querySelector('[data-testid="copy-day-to-today"]');
      const following = (node) =>
        Boolean(copy && node && node.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING);
      return {
        insideDayView: Boolean(copy),
        afterFood: following(food),
        afterMovement: following(movement),
        inHistoryList: Boolean(
          document.querySelector('[data-testid="history-list"] [data-testid="copy-day-to-today"]'),
        ),
      };
    });
    expect(placement).toEqual({
      insideDayView: true,
      afterFood: true,
      afterMovement: true,
      inHistoryList: false,
    });

    const copyButton = page.getByTestId('copy-day-to-today');
    const status = page.getByTestId('copy-day-status');
    const error = page.getByTestId('copy-day-error');
    await expect(copyButton).toHaveText(COPY_LABEL);
    await expect(copyButton).toHaveAttribute('type', 'button');
    await expect(copyButton).toBeEnabled();
    await expect(status).toHaveAttribute('role', 'status');
    await expect(status).toHaveText('');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(error).toHaveText('');

    // Past-day baseline before copying.
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('250 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('2030 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2030 kcal');
    await expect(page.getByTestId('intake')).toHaveText('600 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1430 kcal');

    // NFR-5: copy is immediate for representative data.
    const clickStart = Date.now();
    await copyButton.click();
    await expect(status).toHaveText('2 Einträge wurden nach heute übernommen.');
    const copyMs = Date.now() - clickStart;
    console.log(`[perf] copy-to-status: ${copyMs} ms`);
    expect(copyMs).toBeLessThan(1000);

    await expect(error).toHaveText('');
    await expect(copyButton).toBeEnabled();
    // View remains on the past day and its entries/metrics are unchanged.
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('intake')).toHaveText('600 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1430 kcal');
    expect(dialogs).toBe(0);

    // Today has the existing entry preserved and copied entries appended as manual.
    await navigate(page, 'today');
    await expect(page.getByTestId('day-view')).toHaveCount(0);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).toContainText('100 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('food-list')).toContainText('600 kcal');
    await expect(page.getByTestId('movement-list')).toContainText('Radfahren');
    await expect(page.getByTestId('movement-list')).toContainText('250 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Manuell');
    await expect(page.getByTestId('movement-list')).toContainText('Manuell');
    await expect(page.getByTestId('intake')).toHaveText('700 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('250 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('2030 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2030 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1330 kcal');

    // Reload persistence: copied entries stay on Today and the source stays unchanged.
    await reloadApp(page);
    await expect(page.getByTestId('today-date')).toHaveText(TODAY_FOR_MAIN);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list')).toContainText('Radfahren');

    await openPastDay(page, PAST_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('intake')).toHaveText('600 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2030 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1430 kcal');
    await expect(page.getByTestId('copy-day-status')).toHaveText('');

    expect(dialogs).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(diagnostics.consoleErrors).toEqual([]);
  });

  test('FR-1/NFR-3: copy action is absent on Today, disabled on empty past days, and not in History list rows', async ({
    page,
  }) => {
    await installCopyHarness(page);
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);

    // Today exposes no copy control at all.
    await expect(page.getByTestId('copy-day-to-today')).toHaveCount(0);
    await expect(page.getByText(COPY_LABEL)).toHaveCount(0);

    // Never-created past day opened via date input: visible but disabled.
    await openPastDay(page, PREVIOUS_DAY);
    const emptyButton = page.getByTestId('copy-day-to-today');
    await expect(emptyButton).toBeVisible();
    await expect(emptyButton).toBeDisabled();
    await expect(page.getByTestId('copy-day-status')).toHaveText('');
    await expect(page.getByTestId('copy-day-error')).toHaveText('');
    await page.evaluate(() => {
      document.querySelector('[data-testid="copy-day-to-today"]')?.click();
    });
    await expect(emptyButton).toBeDisabled();
    await expect(page.getByTestId('copy-day-status')).toHaveText('');
    await expect(page.getByTestId('copy-day-error')).toHaveText('');
    expect(await page.evaluate(() => window.__e2eCopyCalls ?? 0)).toBe(0);
    expect(
      await page
        .getByTestId('history-list')
        .getByTestId('copy-day-to-today')
        .count(),
    ).toBe(0);

    // Day with an entry enables the button; deleting the last entry disables it again.
    await selectHistoryDate(page, PAST_DAY);
    await addPastEntry(page, { kind: 'food', description: 'Brot', kcal: 200 });
    await expect(page.getByTestId('copy-day-to-today')).toBeEnabled();
    await page
      .getByTestId('past-food-list')
      .locator('li')
      .first()
      .getByTestId('past-entry-delete')
      .click();
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('copy-day-to-today')).toBeDisabled();
    expect(await page.evaluate(() => window.__e2eCopyCalls ?? 0)).toBe(0);

    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-2: copying from a past day creates Today with the current profile/goal snapshot and singular status', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDay(page, PAST_DAY);
    await addPastEntry(page, { kind: 'food', description: 'Pasta', kcal: 800 });
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveCount(0);

    await setProfile(page, {
      sex: 'female',
      ageYears: '30',
      heightCm: '165',
      weightKg: '60',
      goalOffset: '-100',
    });
    await navigate(page, 'today');
    await expect(page.getByTestId('resting-energy')).toHaveText('1320 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1220 kcal');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    // Reopen the past day: its snapshot stays immutable.
    await openPastDay(page, PAST_DAY);
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveCount(0);
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('intake')).toHaveText('800 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('980 kcal');

    await page.getByTestId('copy-day-to-today').click();
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '1 Eintrag wurde nach heute übernommen.',
    );
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    // Source metrics/snapshot unchanged after copy.
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('980 kcal');

    // Today uses the current profile/goal snapshot rather than the source snapshot.
    await navigate(page, 'today');
    await expect(page.getByTestId('resting-energy')).toHaveText('1320 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveText('-100 kcal');
    await expect(page.getByTestId('intake')).toHaveText('800 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1220 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('420 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Pasta');
    await expect(page.getByTestId('food-list')).toContainText('Manuell');
  });

  test('FR-2/FR-3/NFR-5: busy state prevents concurrent double-click copies; deliberate repeat click appends duplicates', async ({
    page,
  }) => {
    await installCopyHarness(page);
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDayForCopy(page);

    await page.evaluate(() => {
      window.__e2eCopyCalls = 0;
      window.__e2eCopyGate = new Promise((resolve) => {
        window.__e2eReleaseCopy = resolve;
      });
    });
    await page.evaluate(() => {
      const button = document.querySelector('[data-testid="copy-day-to-today"]');
      button.click();
      button.click();
      // Synthetic click while busy must be ignored by the busy guard as well.
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const copyButton = page.getByTestId('copy-day-to-today');
    const status = page.getByTestId('copy-day-status');
    await expect(copyButton).toBeDisabled();
    expect(await page.evaluate(() => window.__e2eCopyCalls)).toBe(1);
    await expect(status).toHaveText('');

    await page.evaluate(() => window.__e2eReleaseCopy());
    await expect(status).toHaveText('2 Einträge wurden nach heute übernommen.');
    await expect(copyButton).toBeEnabled();
    expect(await page.evaluate(() => window.__e2eCopyCalls)).toBe(1);

    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list')).toContainText('Radfahren');

    // A deliberate second copy after completion appends duplicates.
    await openPastDay(page, PAST_DAY);
    await expect(page.getByTestId('copy-day-to-today')).toBeEnabled();
    await page.getByTestId('copy-day-to-today').click();
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '2 Einträge wurden nach heute übernommen.',
    );
    expect(await page.evaluate(() => window.__e2eCopyCalls)).toBe(2);

    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list')).toContainText('Radfahren');

    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-3/NFR-2/NFR-3: mid-transaction failure rolls back with German alert, typed errors map to German messages, and button stays usable', async ({
    page,
  }) => {
    await installCopyHarness(page);
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 100 });
    await openPastDayForCopy(page);

    const copyButton = page.getByTestId('copy-day-to-today');
    const status = page.getByTestId('copy-day-status');
    const error = page.getByTestId('copy-day-error');
    await expect(error).toHaveAttribute('role', 'alert');

    // Simulated failure after the first insert: transaction must roll back.
    await page.evaluate(() => {
      window.__e2eCopyCalls = 0;
      window.__e2eFailMidTransaction = true;
    });
    await copyButton.click();
    await expect(error).toHaveText(
      'Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.',
    );
    await expect(error).not.toContainText('simulierter Fehler');
    await expect(status).toHaveText('');
    await expect(copyButton).toBeEnabled();
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    // Source unchanged.
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);

    // Today has only the pre-existing entry (inserted food copy rolled back).
    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).not.toContainText('Suppe');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('100 kcal');

    // Typed error mapping through entryErrorMessage.
    await openPastDay(page, PAST_DAY);
    await expect(error).toHaveAttribute('role', 'alert');
    await page.evaluate(() => {
      window.__e2eCopyFailure = 'NO_ENTRIES_TO_COPY';
    });
    await copyButton.click();
    await expect(error).toHaveText(
      'Für diesen Tag gibt es keine Einträge zum Übernehmen.',
    );
    await expect(status).toHaveText('');
    await expect(copyButton).toBeEnabled();

    await page.evaluate(() => {
      window.__e2eCopyFailure = 'COPY_SOURCE_NOT_PAST';
    });
    await copyButton.click();
    await expect(error).toHaveText(
      'Nur Einträge vergangener Tage können nach heute übernommen werden.',
    );
    await expect(status).toHaveText('');
    await expect(copyButton).toBeEnabled();

    // A subsequent success clears the error and completes normally.
    await copyButton.click();
    await expect(status).toHaveText('2 Einträge wurden nach heute übernommen.');
    await expect(error).toHaveText('');
    await expect(copyButton).toBeEnabled();

    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list')).toContainText('Radfahren');
    await expect(page.getByTestId('intake')).toHaveText('700 kcal');
    expect(await page.evaluate(() => window.__e2eCopyCalls)).toBe(4);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-1/NFR-2: destroying the day view during a pending copy removes controls and never updates removed DOM', async ({
    page,
  }) => {
    await installCopyHarness(page);
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDayForCopy(page);

    await page.evaluate(() => {
      window.__e2eCopyGate = new Promise((resolve) => {
        window.__e2eReleaseCopy = resolve;
      });
    });
    await page.evaluate(() => {
      document.querySelector('[data-testid="copy-day-to-today"]').click();
    });
    await expect(page.getByTestId('copy-day-to-today')).toBeDisabled();

    // Navigate away: history/day view is destroyed while copy is still pending.
    await navigate(page, 'today');
    await expect(page.getByTestId('copy-day-to-today')).toHaveCount(0);
    await expect(page.getByTestId('copy-day-status')).toHaveCount(0);
    await expect(page.getByTestId('copy-day-error')).toHaveCount(0);

    await page.evaluate(() => window.__e2eReleaseCopy());
    await expect
      .poll(() => page.evaluate(() => window.__e2eCopySettled === true))
      .toBe(true);

    // Removed view is not re-created or updated; no error escapes.
    await expect(page.getByTestId('copy-day-to-today')).toHaveCount(0);
    await expect(page.getByTestId('copy-day-status')).toHaveCount(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await page.evaluate(() => window.__e2eCopyCalls)).toBe(1);

    // Copy still completed in the database once; source remains untouched.
    // A normal DB query (view navigation) lets PGlite flush the committed
    // transaction to IndexedDB before the hard reload assertions below.
    await navigate(page, 'history');
    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await reloadApp(page);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('movement-list')).toContainText('Radfahren');
    await openPastDay(page, PAST_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2: AI-created past-day entries subscribe to manual copies and show Manuell on Today', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    await openConfiguredChat(page, PROFILE_MALE);

    const held = stub.hold({ fixture: 'proposal.json' });
    const received = held.waitForRequest();
    await page.getByTestId('chat-input').fill('Nachtessen');
    await page.getByTestId('chat-send').click();
    await received;
    await setClockDate(page, FIXED_NEXT_DAY);
    held.release();

    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await page.getByTestId('proposal-confirm').click();
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);

    await navigate(page, 'history');
    const link = page.getByTestId('history-day-link');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('data-date', '2026-05-15');
    await link.click();
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', '2026-05-15');
    await expect(page.getByTestId('past-food-list')).toContainText('Haferflocken mit Milch');
    await expect(page.getByTestId('past-food-list')).toContainText('KI');
    await expect(page.getByTestId('past-movement-list')).toContainText('30 Minuten Joggen');
    await expect(page.getByTestId('past-movement-list')).toContainText('KI');

    await page.getByTestId('copy-day-to-today').click();
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '2 Einträge wurden nach heute übernommen.',
    );
    // Source entries stay AI-tagged on the past day.
    await expect(page.getByTestId('past-food-list')).toContainText('KI');
    await expect(page.getByTestId('past-movement-list')).toContainText('KI');
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', '2026-05-15');

    await navigate(page, 'today');
    await expect(page.getByTestId('today-date')).toHaveText('16.05.2026');
    await expect(page.getByTestId('food-list')).toContainText('Haferflocken mit Milch');
    await expect(page.getByTestId('movement-list')).toContainText('30 Minuten Joggen');
    await expect(page.getByTestId('food-list')).toContainText('Manuell');
    await expect(page.getByTestId('movement-list')).toContainText('Manuell');
    await expect(page.getByTestId('food-list')).not.toContainText('KI');
    await expect(page.getByTestId('movement-list')).not.toContainText('KI');
    await expect(page.getByTestId('intake')).toHaveText('350 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('300 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2080 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1730 kcal');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-4/NFR-1/NFR-4: offline copy after service worker activation persists across reload without external requests', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 100 });
    await openPastDayForCopy(page);
    await waitForServiceWorker(page);
    await expect(page.getByTestId('pwa-status')).toHaveText(
      'App ist offline verfügbar.',
    );
    const storedBefore = await getStoredCacheUrls(page);
    expect(storedBefore.names).toContain('smarter-eat-shell-v6');

    await setOffline(context, page, true);
    await expect(page.getByTestId('network-status')).toHaveText('Offline');

    await openPastDay(page, PAST_DAY);
    await expect(page.getByTestId('copy-day-to-today')).toBeEnabled();
    const appOrigin = new URL(page.url()).origin;
    const requestsBeforeCopy = diagnostics.requests.length;
    await page.getByTestId('copy-day-to-today').click();
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '2 Einträge wurden nach heute übernommen.',
    );
    const newRequests = diagnostics.requests.slice(requestsBeforeCopy);
    for (const request of newRequests) {
      expect(new URL(request.url).origin).toBe(appOrigin);
      expect(request.url).not.toContain('/ai/');
    }

    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list')).toContainText('Radfahren');
    await expect(page.getByTestId('intake')).toHaveText('700 kcal');

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('today-date')).toHaveText(TODAY_FOR_MAIN);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('movement-list')).toContainText('Radfahren');
    await expect(page.getByTestId('intake')).toHaveText('700 kcal');

    // Source day still intact offline and after reload.
    await openPastDay(page, PAST_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('intake')).toHaveText('600 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2030 kcal');

    await setOffline(context, page, false);
    await expect(page.getByTestId('network-status')).toHaveText('Online');
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('NFR-1: copy performs no network request, leaks no token to DOM/storage/cache/console, and keeps CSP clean', async ({
    page,
  }) => {
    const token = 'hf_copy_security_secret_24680';
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await configureAi(page, { token });
    await waitForServiceWorker(page);
    await openPastDayForCopy(page);

    const requestsBeforeCopy = diagnostics.requests.length;
    await page.getByTestId('copy-day-to-today').click();
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '2 Einträge wurden nach heute übernommen.',
    );
    const copyRequests = diagnostics.requests.slice(requestsBeforeCopy);
    expect(copyRequests.map((request) => request.url)).toEqual([]);

    for (const request of diagnostics.requests) {
      expect(request.url).not.toContain(token);
      expect(request.url).not.toContain('/ai/v1/');
      for (const [name, value] of Object.entries(request.headers)) {
        expect(name.toLowerCase()).not.toContain(token);
        expect(String(value)).not.toContain(token);
      }
    }

    const htmlContent = await page.locator('html').innerHTML();
    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(htmlContent).not.toContain(token);
    expect(bodyText).not.toContain(token);
    await expect(page.getByTestId('copy-day-status')).not.toContainText(token);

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
    expect(await getCspViolations(page)).toEqual([]);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(diagnostics.consoleErrors).toEqual([]);
  });

  test('NFR-3: accessible German controls, keyboard activation with visible focus, axe-clean past-day view and no 360px overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDayForCopy(page);

    const copyButton = page.getByRole('button', { name: COPY_LABEL });
    await expect(copyButton).toBeVisible();
    await expect(copyButton).toBeEnabled();
    await expect(page.getByTestId('copy-day-status')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('copy-day-error')).toHaveAttribute('role', 'alert');
    expect(await seriousViolations(page)).toEqual([]);

    const overflowBefore = await horizontalOverflow(page);
    expect(overflowBefore.overflow).toBeLessThanOrEqual(0);

    // Keyboard-only: tab to button, verify visible focus, activate with Enter.
    await tabToTestId(page, 'copy-day-to-today');
    const focusStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
      };
    });
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(focusStyle.outlineWidth).not.toBe('0px');

    await page.keyboard.press('Enter');
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '2 Einträge wurden nach heute übernommen.',
    );
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    // No automatic focus jump to another control. Natively disabling the busy
    // button may move focus to the document body while busy, so either the copy
    // button itself or the body is acceptable; no other control may receive focus.
    const focusAfterCopy = await page.evaluate(() => ({
      tag: document.activeElement?.tagName ?? null,
      testid: document.activeElement?.dataset?.testid ?? null,
      route: document.activeElement?.dataset?.route ?? null,
    }));
    expect(focusAfterCopy.route).toBeNull();
    expect(focusAfterCopy.testid === null || focusAfterCopy.testid === 'copy-day-to-today').toBe(
      true,
    );
    expect(['BODY', 'BUTTON']).toContain(focusAfterCopy.tag);
    await expect(page.getByTestId('copy-day-error')).toHaveText('');

    expect(await seriousViolations(page)).toEqual([]);
    const overflowAfter = await horizontalOverflow(page);
    expect(overflowAfter.overflow).toBeLessThanOrEqual(0);
  });

  test('FR-4/NFR-1/NFR-2/NFR-6: cache v6, complete precache, schema v2, README docs and static parameterized SQL contracts', async () => {
    const sw = readRepoText('sw.js');
    expect(sw).toContain("const CACHE_VERSION = 'v6';");
    expect(sw).toContain('const CACHE_NAME = `smarter-eat-shell-${CACHE_VERSION}`;');
    expect(serviceWorkerCacheName()).toBe('smarter-eat-shell-v6');

    const precacheUrls = parsePrecacheUrls();
    const precachePaths = precacheUrls
      .map((relative) => relative.replace(/^\.\//, ''))
      .sort();
    const runtimePaths = [
      'index.html',
      'manifest.webmanifest',
      ...listRepoFiles('styles'),
      ...listRepoFiles('icons'),
      ...listRepoFiles('src'),
      ...listRepoFiles('vendor/pglite'),
    ].sort();
    expect(precachePaths).toEqual(runtimePaths);

    const migrations = readRepoText('src/smarter-eat/local-store/boundary/migrations.js');
    expect(migrations).toContain('export const SCHEMA_VERSION = 2;');
    expect(
      [...migrations.matchAll(/version:\s*(\d+)/g)].map((match) => Number(match[1])),
    ).toEqual([1, 2]);

    const readme = readRepoText('README.md');
    expect(readme).toContain('Einträge in heute übernehmen');
    expect(readme).toContain("source = 'manual'");
    expect(readme).toMatch(/hängt sie an/);
    expect(readme).toMatch(/Duplikate/);
    expect(readme).toContain("'v6'");

    const dayLog = readRepoText('src/smarter-eat/daily-log/control/day-log.js');
    const copyFoodSql =
      'INSERT INTO food_entry (day_id, description, kcal, source) SELECT $1, description, kcal, $2 FROM food_entry WHERE day_id = $3 ORDER BY id ASC';
    const copyMovementSql =
      'INSERT INTO movement_entry (day_id, description, kcal, source) SELECT $1, description, kcal, $2 FROM movement_entry WHERE day_id = $3 ORDER BY id ASC';
    expect(dayLog).toContain(copyFoodSql);
    expect(dayLog).toContain(copyMovementSql);
    expect(dayLog).toContain('copyEntriesToToday');

    for (const file of [
      'src/smarter-eat/daily-log/control/day-log.js',
      'src/smarter-eat/daily-log/boundary/day-view.js',
      'src/smarter-eat/daily-log/boundary/entry-form.js',
    ]) {
      const source = readRepoText(file);
      expect(source, `${file} nutzt unsichere DOM-Senken`).not.toMatch(
        /\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML\s*\(|document\.write\s*\(/,
      );
      expect(source, `${file} nutzt eval/new Function`).not.toMatch(
        /\beval\s*\(|new\s+Function\s*\(/,
      );
      expect(source, `${file} loggt in die Konsole`).not.toMatch(/console\.\w+\s*\(/);
      for (const line of source.split('\n')) {
        if (/\b(SELECT|INSERT|UPDATE|DELETE|CREATE TABLE|ALTER TABLE)\b/.test(line)) {
          expect(line, `${file} interpoliert SQL`).not.toContain('${');
        }
      }
    }

    const pkg = JSON.parse(readRepoText('package.json'));
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.scripts.build).toBeUndefined();
  });
});
