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
import { downloadBackup } from '../helpers/backup.js';
import {
  listRepoFiles,
  readRepoText,
  serviceWorkerCacheName,
} from '../helpers/repo.js';

const COPY_LABEL = 'Nach heute übernehmen';
const OLD_COPY_LABEL = 'Einträge in heute übernehmen';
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

    const startMarker = `  async function copyEntry(kind, id) {
    const entryId = parseEntryId(id);`;
    const startPatch = `  async function copyEntry(kind, id) {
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
    const entryId = parseEntryId(id);`;
    if (!body.includes(startMarker)) {
      throw new Error('copyEntry-Markierung nicht gefunden');
    }
    body = body.replace(startMarker, startPatch);

    const transactionMarker = `    return db.transaction(async (tx) => {
      const existing = await tx.one(queries.selectWithDay, [entryId]);`;
    const transactionPatch = `    const __e2eTransaction = db.transaction(async (tx) => {
      const existing = await tx.one(queries.selectWithDay, [entryId]);`;
    if (!body.includes(transactionMarker)) {
      throw new Error('copyEntry-Transaktionsmarkierung nicht gefunden');
    }
    body = body.replace(transactionMarker, transactionPatch);

    const insertMarker = `      const inserted = await tx.one(queries.insert, [
        todayRow.id,
        existing.description,
        existing.kcal,
        'manual',
      ]);
      const day = await loadDayByDate(tx, today);`;
    const insertPatch = `      const inserted = await tx.one(queries.insert, [
        todayRow.id,
        existing.description,
        existing.kcal,
        'manual',
      ]);
      if (globalThis.__e2eFailMidTransaction) {
        globalThis.__e2eFailMidTransaction = false;
        throw new Error('simulierter Fehler nach Einfügen');
      }
      const day = await loadDayByDate(tx, today);`;
    if (!body.includes(insertMarker)) {
      throw new Error('copyEntry-Insertmarkierung nicht gefunden');
    }
    body = body.replace(insertMarker, insertPatch);

    const settleMarker = `      return {
        sourceDateKey: existing.day_date,
        targetDateKey: today,
        kind,
        copiedEntry: makeEntity(inserted),
        day,
      };
    });
  }

  function copyFoodEntryToToday(id) {`;
    const settlePatch = `      return {
        sourceDateKey: existing.day_date,
        targetDateKey: today,
        kind,
        copiedEntry: makeEntity(inserted),
        day,
      };
    });
    globalThis.__e2eCopySettled = false;
    return __e2eTransaction.finally(() => {
      globalThis.__e2eCopySettled = true;
    });
  }

  function copyFoodEntryToToday(id) {`;
    if (!body.includes(settleMarker)) {
      throw new Error('copyEntry-Endmarkierung nicht gefunden');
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

async function tabToSelector(page, selector, { maxPresses = 200 } = {}) {
  for (let index = 0; index < maxPresses; index += 1) {
    await page.keyboard.press('Tab');
    const matches = await page.evaluate(
      (target) => document.activeElement?.matches(target) ?? false,
      selector,
    );
    if (matches) {
      return;
    }
  }
  throw new Error(`Konnte ${selector} nicht per Tab erreichen.`);
}

function parsePrecacheUrls() {
  const sw = readRepoText('sw.js');
  const match = sw.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
  if (!match) {
    throw new Error('PRECACHE_URLS nicht in sw.js gefunden');
  }
  return [...match[1].matchAll(/'(\.\/[^']+)'/g)].map((entry) => entry[1]);
}

async function copyFeedbackPlacement(page) {
  return page.evaluate(() => {
    const view = document.querySelector('[data-testid="day-view"]');
    const copySection = view?.querySelector('.day-copy-action') ?? null;
    const status = view?.querySelector('[data-testid="copy-day-status"]') ?? null;
    const error = view?.querySelector('[data-testid="copy-day-error"]') ?? null;
    const metrics = view?.querySelector('.metrics-host') ?? null;
    const foodList = view?.querySelector('[data-testid="past-food-list"]') ?? null;
    const movementList = view?.querySelector('[data-testid="past-movement-list"]') ?? null;
    const foodSection = foodList?.closest('.entry-section') ?? null;
    const movementSection = movementList?.closest('.entry-section') ?? null;
    const precedes = (first, second) =>
      Boolean(
        first &&
          second &&
          (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING),
      );
    const rectTop = (element) => (element ? element.getBoundingClientRect().top : null);
    return {
      hasCopySection: Boolean(copySection),
      copySectionClass: copySection?.className ?? null,
      statusInCopySection: Boolean(status && copySection?.contains(status)),
      errorInCopySection: Boolean(error && copySection?.contains(error)),
      statusRole: status?.getAttribute('role') ?? null,
      errorRole: error?.getAttribute('role') ?? null,
      metricsBeforeCopySection: precedes(metrics, copySection),
      copySectionBeforeFoodSection: precedes(copySection, foodSection),
      copySectionBeforeMovementSection: precedes(copySection, movementSection),
      statusBeforeFoodList: precedes(status, foodList),
      statusBeforeMovementList: precedes(status, movementList),
      errorBeforeFoodList: precedes(error, foodList),
      errorBeforeMovementList: precedes(error, movementList),
      copySectionTop: rectTop(copySection),
      foodSectionTop: rectTop(foodSection),
      movementSectionTop: rectTop(movementSection),
    };
  });
}

async function expectCopyFeedbackAboveEntryLists(page) {
  const placement = await copyFeedbackPlacement(page);
  expect(placement.hasCopySection, '.day-copy-action vorhanden').toBe(true);
  expect(placement.copySectionClass).toContain('day-copy-action');
  expect(placement.statusInCopySection).toBe(true);
  expect(placement.errorInCopySection).toBe(true);
  expect(placement.statusRole).toBe('status');
  expect(placement.errorRole).toBe('alert');
  expect(placement.metricsBeforeCopySection).toBe(true);
  expect(placement.copySectionBeforeFoodSection).toBe(true);
  expect(placement.copySectionBeforeMovementSection).toBe(true);
  expect(placement.statusBeforeFoodList).toBe(true);
  expect(placement.statusBeforeMovementList).toBe(true);
  expect(placement.errorBeforeFoodList).toBe(true);
  expect(placement.errorBeforeMovementList).toBe(true);
  expect(placement.copySectionTop).toBeLessThan(placement.foodSectionTop);
  expect(placement.copySectionTop).toBeLessThan(placement.movementSectionTop);
}

function entryRow(page, listTestId, description) {
  return page.getByTestId(listTestId).locator('li.entry-item', { hasText: description });
}

function copyButtonFor(page, listTestId, description) {
  return entryRow(page, listTestId, description).getByTestId('copy-entry-to-today');
}

async function expectAllCopyButtonsEnabled(page) {
  const states = await page
    .locator('[data-testid="copy-entry-to-today"]')
    .evaluateAll((buttons) => buttons.map((button) => button.disabled));
  expect(states.length).toBeGreaterThan(0);
  expect(states.every((disabled) => disabled === false)).toBe(true);
}

async function openPastDayWithEntries(page, { foods = [], movements = [] } = {}) {
  await openPastDay(page, PAST_DAY);
  for (const food of foods) {
    await addPastEntry(page, { kind: 'food', ...food });
  }
  for (const movement of movements) {
    await addPastEntry(page, { kind: 'movement', ...movement });
  }
}

test.describe('Einzelnen Eintrag nach heute übernehmen', () => {
  test('FR-1/NFR-3: per-entry copy controls, labels, accessible names, action order and old day-level removal', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDayWithEntries(page, {
      foods: [
        { description: 'Suppe', kcal: 600 },
        { description: 'Toast', kcal: 150 },
      ],
      movements: [{ description: 'Radfahren', kcal: 250 }],
    });
    await expectCopyFeedbackAboveEntryLists(page);

    const placement = await page.evaluate(() => {
      const view = document.querySelector('[data-testid="day-view"]');
      const rows = [
        ...(view?.querySelectorAll(
          '[data-testid="past-food-list"] li.entry-item, [data-testid="past-movement-list"] li.entry-item',
        ) ?? []),
      ];
      return {
        rows: rows.map((row) => {
          const actions = row.querySelector('.entry-actions');
          const copy = row.querySelector('[data-testid="copy-entry-to-today"]');
          return {
            description: row.querySelector('.entry-description')?.textContent ?? null,
            actionLabels: [...(actions?.querySelectorAll('button') ?? [])].map(
              (button) => button.textContent,
            ),
            copy: copy
              ? {
                  tag: copy.tagName,
                  type: copy.getAttribute('type'),
                  text: copy.textContent,
                  ariaLabel: copy.getAttribute('aria-label'),
                  testId: copy.dataset.testid,
                  inActions: copy.parentElement === actions,
                  disabled: copy.disabled,
                }
              : null,
          };
        }),
        oldDayButtonCount: document.querySelectorAll('[data-testid="copy-day-to-today"]').length,
        oldDayLabelCount: [...document.querySelectorAll('button')].filter(
          (button) => button.textContent.trim() === 'Einträge in heute übernehmen',
        ).length,
      };
    });

    expect(placement.oldDayButtonCount).toBe(0);
    expect(placement.oldDayLabelCount).toBe(0);
    expect(placement.rows).toHaveLength(3);
    const expectedNames = {
      Suppe: '„Suppe“ nach heute übernehmen',
      Toast: '„Toast“ nach heute übernehmen',
      Radfahren: '„Radfahren“ nach heute übernehmen',
    };
    for (const row of placement.rows) {
      expect(row.actionLabels).toEqual([
        'Nach heute übernehmen',
        'Bearbeiten',
        'Löschen',
      ]);
      expect(row.copy).toEqual({
        tag: 'BUTTON',
        type: 'button',
        text: 'Nach heute übernehmen',
        ariaLabel: expectedNames[row.description],
        testId: 'copy-entry-to-today',
        inActions: true,
        disabled: false,
      });
    }

    const status = page.getByTestId('copy-day-status');
    const error = page.getByTestId('copy-day-error');
    await expect(status).toHaveAttribute('role', 'status');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(status).toHaveText('');
    await expect(error).toHaveText('');

    // Today view exposes no per-entry or old day-level copy controls.
    await navigate(page, 'today');
    await expect(page.getByTestId('copy-entry-to-today')).toHaveCount(0);
    await expect(page.getByTestId('copy-day-to-today')).toHaveCount(0);
    await expect(page.getByText(OLD_COPY_LABEL)).toHaveCount(0);
    await expect(page.getByText(COPY_LABEL)).toHaveCount(0);

    // History list summaries expose no copy controls; row click still only opens the day.
    await navigate(page, 'history');
    const link = page.getByTestId('history-day-link');
    await expect(link).toHaveCount(1);
    await expect(page.getByTestId('history-list').getByTestId('copy-entry-to-today')).toHaveCount(0);
    await expect(page.getByTestId('history-list').getByTestId('copy-day-to-today')).toHaveCount(0);
    await expect(page.getByTestId('history-list')).not.toContainText(COPY_LABEL);
    await link.click();
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    await expect(page.getByTestId('copy-entry-to-today')).toHaveCount(3);
    await expect(page.getByTestId('copy-day-to-today')).toHaveCount(0);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-2/NFR-5: copying food appends only that entry as manual, names it, recalculates Today and persists', async ({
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
    await openPastDayWithEntries(page, {
      foods: [
        { description: 'Suppe', kcal: 600 },
        { description: 'Toast', kcal: 150 },
      ],
      movements: [{ description: 'Radfahren', kcal: 250 }],
    });

    const status = page.getByTestId('copy-day-status');
    const error = page.getByTestId('copy-day-error');
    await expect(error).toHaveText('');
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('250 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('2030 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2030 kcal');
    await expect(page.getByTestId('intake')).toHaveText('750 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1280 kcal');

    const clickStart = Date.now();
    await copyButtonFor(page, 'past-food-list', 'Suppe').click();
    await expect(status).toHaveText('„Suppe“ wurde nach heute übernommen.');
    const copyMs = Date.now() - clickStart;
    console.log(`[perf] single-entry copy-to-status: ${copyMs} ms`);
    expect(copyMs).toBeLessThan(1000);
    await expect(status).toBeVisible();
    await expectCopyFeedbackAboveEntryLists(page);

    await expect(error).toHaveText('');
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('past-food-list')).toContainText('Suppe');
    await expect(page.getByTestId('past-food-list')).toContainText('Toast');
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('intake')).toHaveText('750 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('250 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('2030 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2030 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1280 kcal');
    await expectAllCopyButtonsEnabled(page);
    expect(dialogs).toBe(0);

    await navigate(page, 'today');
    await expect(page.getByTestId('day-view')).toHaveCount(0);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    const apfelRow = page.getByTestId('food-list').locator('li', { hasText: 'Apfel' });
    await expect(apfelRow).toContainText('100 kcal');
    await expect(apfelRow).toContainText('Manuell');
    const suppeRow = page.getByTestId('food-list').locator('li', { hasText: 'Suppe' });
    await expect(suppeRow).toContainText('600 kcal');
    await expect(suppeRow).toContainText('Manuell');
    await expect(page.getByTestId('food-list')).not.toContainText('Toast');
    await expect(page.getByTestId('movement-list')).not.toContainText('Radfahren');
    await expect(page.getByTestId('intake')).toHaveText('700 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('0 kcal');
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('1780 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1080 kcal');

    // Reload persistence: copied entry stays on Today and source stays unchanged.
    await reloadApp(page);
    await expect(page.getByTestId('today-date')).toHaveText(TODAY_FOR_MAIN);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('700 kcal');

    await openPastDay(page, PAST_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('intake')).toHaveText('750 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2030 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1280 kcal');
    await expect(page.getByTestId('copy-day-status')).toHaveText('');
    expect(dialogs).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(diagnostics.consoleErrors).toEqual([]);
  });

  test('FR-2/NFR-2: copying a movement entry appends a manual movement row to Today and names it', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 100 });
    await openPastDayWithEntries(page, {
      foods: [{ description: 'Suppe', kcal: 600 }],
      movements: [{ description: 'Radfahren', kcal: 250 }],
    });

    const status = page.getByTestId('copy-day-status');
    const error = page.getByTestId('copy-day-error');
    await copyButtonFor(page, 'past-movement-list', 'Radfahren').click();
    await expect(status).toHaveText('„Radfahren“ wurde nach heute übernommen.');
    await expect(status).toBeVisible();
    await expectCopyFeedbackAboveEntryLists(page);
    await expect(error).toHaveText('');
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);
    await expectAllCopyButtonsEnabled(page);

    await navigate(page, 'today');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(1);
    const radRow = page.getByTestId('movement-list').locator('li', { hasText: 'Radfahren' });
    await expect(radRow).toContainText('250 kcal');
    await expect(radRow).toContainText('Manuell');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('intake')).toHaveText('100 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('250 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('2030 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2030 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1930 kcal');

    await openPastDay(page, PAST_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-2: AI-created past-day entry is copied as manual and shows Manuell on Today', async ({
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

    await copyButtonFor(page, 'past-food-list', 'Haferflocken mit Milch').click();
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '„Haferflocken mit Milch“ wurde nach heute übernommen.',
    );
    await expect(page.getByTestId('copy-day-error')).toHaveText('');
    // Source entries stay AI-tagged and unchanged on the past day.
    await expect(page.getByTestId('past-food-list')).toContainText('KI');
    await expect(page.getByTestId('past-movement-list')).toContainText('KI');
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', '2026-05-15');

    await navigate(page, 'today');
    await expect(page.getByTestId('today-date')).toHaveText('16.05.2026');
    await expect(page.getByTestId('food-list')).toContainText('Haferflocken mit Milch');
    await expect(page.getByTestId('food-list')).toContainText('Manuell');
    await expect(page.getByTestId('food-list')).not.toContainText('KI');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('350 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('0 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1430 kcal');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-2: Today uses the current profile/goal snapshot after copy while the past day keeps its original snapshot', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDayWithEntries(page, {
      foods: [{ description: 'Pasta', kcal: 800 }],
    });
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveCount(0);
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('intake')).toHaveText('800 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('980 kcal');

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

    await copyButtonFor(page, 'past-food-list', 'Pasta').click();
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '„Pasta“ wurde nach heute übernommen.',
    );
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('980 kcal');

    await navigate(page, 'today');
    await expect(page.getByTestId('resting-energy')).toHaveText('1320 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveText('-100 kcal');
    await expect(page.getByTestId('intake')).toHaveText('800 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1220 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('420 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Pasta');
    await expect(page.getByTestId('food-list')).toContainText('Manuell');
  });

  test('FR-1/NFR-2: empty past days render no copy controls and deleting the last entry removes them', async ({
    page,
  }) => {
    await installCopyHarness(page);
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);

    await openPastDay(page, PREVIOUS_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(0);
    await expectCopyFeedbackAboveEntryLists(page);
    await expect(page.getByTestId('copy-entry-to-today')).toHaveCount(0);
    await expect(page.getByTestId('copy-day-to-today')).toHaveCount(0);
    await expect(page.getByText(COPY_LABEL)).toHaveCount(0);
    await expect(page.getByTestId('copy-day-status')).toHaveText('');
    await expect(page.getByTestId('copy-day-error')).toHaveText('');
    expect(await page.evaluate(() => window.__e2eCopyCalls ?? 0)).toBe(0);

    await selectHistoryDate(page, PAST_DAY);
    await addPastEntry(page, { kind: 'food', description: 'Brot', kcal: 200 });
    await expect(page.getByTestId('copy-entry-to-today')).toHaveCount(1);
    await page
      .getByTestId('past-food-list')
      .locator('li')
      .first()
      .getByTestId('past-entry-delete')
      .click();
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('copy-entry-to-today')).toHaveCount(0);
    await expect(page.getByTestId('copy-day-status')).toHaveText('');
    await expect(page.getByTestId('copy-day-error')).toHaveText('');
    expect(await page.evaluate(() => window.__e2eCopyCalls ?? 0)).toBe(0);

    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/FR-3/NFR-5: busy state disables all copy buttons, ignores concurrent clicks and sequential clicks append duplicates', async ({
    page,
  }) => {
    await installCopyHarness(page);
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDayWithEntries(page, {
      foods: [{ description: 'Suppe', kcal: 600 }],
      movements: [{ description: 'Radfahren', kcal: 250 }],
    });

    await page.evaluate(() => {
      window.__e2eCopyCalls = 0;
      window.__e2eCopyGate = new Promise((resolve) => {
        window.__e2eReleaseCopy = resolve;
      });
    });
    await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('[data-testid="copy-entry-to-today"]')];
      buttons[0].click();
      buttons[0].click();
      buttons[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
      buttons[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const status = page.getByTestId('copy-day-status');
    const error = page.getByTestId('copy-day-error');
    const copyButtons = page.locator('[data-testid="copy-entry-to-today"]');
    await expect(copyButtons).toHaveCount(2);
    await expect
      .poll(() => copyButtons.evaluateAll((buttons) => buttons.map((button) => button.disabled)))
      .toEqual([true, true]);
    expect(await page.evaluate(() => window.__e2eCopyCalls)).toBe(1);
    await expect(status).toHaveText('');
    await expect(error).toHaveText('');

    await page.evaluate(() => window.__e2eReleaseCopy());
    await expect(status).toHaveText('„Suppe“ wurde nach heute übernommen.');
    await expect(error).toHaveText('');
    await expect
      .poll(() => copyButtons.evaluateAll((buttons) => buttons.map((button) => button.disabled)))
      .toEqual([false, false]);
    expect(await page.evaluate(() => window.__e2eCopyCalls)).toBe(1);

    // A deliberate second copy after completion appends a duplicate.
    await copyButtonFor(page, 'past-food-list', 'Suppe').click();
    await expect(status).toHaveText('„Suppe“ wurde nach heute übernommen.');
    expect(await page.evaluate(() => window.__e2eCopyCalls)).toBe(2);

    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('food-list').locator('li', { hasText: 'Suppe' })).toHaveCount(2);
    await expect(page.getByTestId('intake')).toHaveText('1200 kcal');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-3/NFR-2/NFR-3: mid-transaction failure rolls back with German alert, typed errors map to German messages, and buttons stay usable', async ({
    page,
  }) => {
    await installCopyHarness(page);
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 100 });
    await openPastDayWithEntries(page, {
      foods: [{ description: 'Suppe', kcal: 600 }],
      movements: [{ description: 'Radfahren', kcal: 250 }],
    });

    const status = page.getByTestId('copy-day-status');
    const error = page.getByTestId('copy-day-error');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(status).toHaveAttribute('role', 'status');

    await page.evaluate(() => {
      window.__e2eCopyCalls = 0;
      window.__e2eFailMidTransaction = true;
    });
    await copyButtonFor(page, 'past-food-list', 'Suppe').click();
    await expect(error).toHaveText('Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.');
    await expect(error).not.toContainText('simulierter Fehler');
    await expect(error).toBeVisible();
    await expectCopyFeedbackAboveEntryLists(page);
    await expect(status).toHaveText('');
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);
    await expectAllCopyButtonsEnabled(page);

    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).not.toContainText('Suppe');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('100 kcal');

    await openPastDay(page, PAST_DAY);
    await expect(error).toHaveAttribute('role', 'alert');
    await page.evaluate(() => {
      window.__e2eCopyFailure = 'COPY_SOURCE_NOT_PAST';
    });
    await copyButtonFor(page, 'past-food-list', 'Suppe').click();
    await expect(error).toHaveText(
      'Nur Einträge vergangener Tage können nach heute übernommen werden.',
    );
    await expect(status).toHaveText('');
    await expectAllCopyButtonsEnabled(page);

    await page.evaluate(() => {
      window.__e2eCopyFailure = 'ENTRY_NOT_FOUND';
    });
    await copyButtonFor(page, 'past-food-list', 'Suppe').click();
    await expect(error).toHaveText('Der Eintrag wurde nicht gefunden.');
    await expect(status).toHaveText('');
    await expectAllCopyButtonsEnabled(page);

    // NO_ENTRIES_TO_COPY is no longer mapped and falls back to the generic message.
    await page.evaluate(() => {
      window.__e2eCopyFailure = 'NO_ENTRIES_TO_COPY';
    });
    await copyButtonFor(page, 'past-food-list', 'Suppe').click();
    await expect(error).toHaveText('Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.');
    await expect(status).toHaveText('');
    await expectAllCopyButtonsEnabled(page);

    // A subsequent success clears the error and completes normally.
    await copyButtonFor(page, 'past-food-list', 'Suppe').click();
    await expect(status).toHaveText('„Suppe“ wurde nach heute übernommen.');
    await expect(error).toHaveText('');
    await expectAllCopyButtonsEnabled(page);
    expect(await page.evaluate(() => window.__e2eCopyCalls)).toBe(5);

    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('700 kcal');
    expect(diagnostics.pageErrors).toEqual([]);
    expect(diagnostics.consoleErrors).toEqual([]);
  });

  test('FR-1/NFR-2: destroying the day view during a pending copy removes controls and never updates removed DOM', async ({
    page,
  }) => {
    await installCopyHarness(page);
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDayWithEntries(page, {
      foods: [{ description: 'Suppe', kcal: 600 }],
      movements: [{ description: 'Radfahren', kcal: 250 }],
    });

    await page.evaluate(() => {
      window.__e2eCopyCalls = 0;
      window.__e2eCopyGate = new Promise((resolve) => {
        window.__e2eReleaseCopy = resolve;
      });
    });
    await page.evaluate(() => {
      document
        .querySelector(
          '[data-testid="past-food-list"] [data-testid="copy-entry-to-today"]',
        )
        .click();
    });
    await expect(page.locator('[data-testid="copy-entry-to-today"]').first()).toBeDisabled();

    // Navigate away: history/day view is destroyed while copy is still pending.
    await navigate(page, 'today');
    await expect(page.getByTestId('copy-entry-to-today')).toHaveCount(0);
    await expect(page.getByTestId('copy-day-status')).toHaveCount(0);
    await expect(page.getByTestId('copy-day-error')).toHaveCount(0);

    await page.evaluate(() => window.__e2eReleaseCopy());
    await expect
      .poll(() => page.evaluate(() => window.__e2eCopySettled === true))
      .toBe(true);

    await expect(page.getByTestId('copy-entry-to-today')).toHaveCount(0);
    await expect(page.getByTestId('copy-day-status')).toHaveCount(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await page.evaluate(() => window.__e2eCopyCalls)).toBe(1);

    // Copy still completed in the database once; source remains untouched.
    await navigate(page, 'history');
    await navigate(page, 'today');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await reloadApp(page);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await openPastDay(page, PAST_DAY);
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(1);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-4/NFR-1/NFR-4: offline copy after service worker activation persists across reload without external requests', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 100 });
    await openPastDayWithEntries(page, {
      foods: [{ description: 'Suppe', kcal: 600 }],
      movements: [{ description: 'Radfahren', kcal: 250 }],
    });
    await waitForServiceWorker(page);
    await expect(page.getByTestId('pwa-status')).toHaveText(
      'App ist offline verfügbar.',
    );
    const storedBefore = await getStoredCacheUrls(page);
    expect(storedBefore.names).toContain('smarter-eat-shell-v9');

    await setOffline(context, page, true);
    await expect(page.getByTestId('network-status')).toHaveText('Offline');

    await openPastDay(page, PAST_DAY);
    await expect(copyButtonFor(page, 'past-food-list', 'Suppe')).toBeEnabled();
    const appOrigin = new URL(page.url()).origin;
    const requestsBeforeCopy = diagnostics.requests.length;
    await copyButtonFor(page, 'past-food-list', 'Suppe').click();
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '„Suppe“ wurde nach heute übernommen.',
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
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('700 kcal');

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('today-date')).toHaveText(TODAY_FOR_MAIN);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).toContainText('Suppe');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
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
    await openPastDayWithEntries(page, {
      foods: [{ description: 'Suppe', kcal: 600 }],
      movements: [{ description: 'Radfahren', kcal: 250 }],
    });

    const requestsBeforeCopy = diagnostics.requests.length;
    await copyButtonFor(page, 'past-food-list', 'Suppe').click();
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '„Suppe“ wurde nach heute übernommen.',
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
    const longDescription =
      'Sehr langes Frühstück mit Haferflocken, Joghurt, Beeren und Nüssen für einen langen Tag';
    await page.setViewportSize({ width: 360, height: 800 });
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDayWithEntries(page, {
      foods: [
        { description: 'Suppe', kcal: 600 },
        { description: longDescription, kcal: 420 },
      ],
      movements: [{ description: 'Radfahren', kcal: 250 }],
    });
    await expectCopyFeedbackAboveEntryLists(page);

    const labels = await page
      .locator('[data-testid="copy-entry-to-today"]')
      .evaluateAll((buttons) =>
        buttons.map((button) => ({
          text: button.textContent.trim(),
          type: button.getAttribute('type'),
          ariaLabel: button.getAttribute('aria-label'),
          disabled: button.disabled,
          inActions: button.parentElement?.classList.contains('entry-actions') ?? false,
        })),
      );
    expect(labels).toHaveLength(3);
    for (const label of labels) {
      expect(label.text).toBe(COPY_LABEL);
      expect(label.type).toBe('button');
      expect(label.disabled).toBe(false);
      expect(label.inActions).toBe(true);
    }
    expect(new Set(labels.map((label) => label.ariaLabel)).size).toBe(3);
    expect(labels.map((label) => label.ariaLabel).sort()).toEqual(
      [
        `„${longDescription}“ nach heute übernehmen`,
        '„Radfahren“ nach heute übernehmen',
        '„Suppe“ nach heute übernehmen',
      ].sort(),
    );
    await expect(
      page.getByRole('button', { name: '„Suppe“ nach heute übernehmen' }),
    ).toBeVisible();
    await expect(page.getByTestId('copy-day-status')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('copy-day-error')).toHaveAttribute('role', 'alert');
    expect(await seriousViolations(page)).toEqual([]);

    const overflowBefore = await horizontalOverflow(page);
    expect(overflowBefore.overflow).toBeLessThanOrEqual(0);

    // Keyboard-only: tab to the first per-entry copy button, verify visible focus, activate with Enter.
    await tabToSelector(
      page,
      '[data-testid="past-food-list"] li.entry-item [data-testid="copy-entry-to-today"]',
    );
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
      '„Suppe“ wurde nach heute übernommen.',
    );
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    await expect(page.getByTestId('copy-day-error')).toHaveText('');
    const focusAfterCopy = await page.evaluate(() => ({
      tag: document.activeElement?.tagName ?? null,
      testid: document.activeElement?.dataset?.testid ?? null,
      route: document.activeElement?.dataset?.route ?? null,
    }));
    expect(focusAfterCopy.route).toBeNull();
    expect(
      focusAfterCopy.testid === null || focusAfterCopy.testid === 'copy-entry-to-today',
    ).toBe(true);
    expect(['BODY', 'BUTTON']).toContain(focusAfterCopy.tag);

    expect(await seriousViolations(page)).toEqual([]);
    const overflowAfter = await horizontalOverflow(page);
    expect(overflowAfter.overflow).toBeLessThanOrEqual(0);
  });

  test('FR-4/NFR-1/NFR-2/NFR-4/NFR-6: cache v9, complete precache, schema v3, README docs, contract removal and static parameterized SQL', async () => {
    const sw = readRepoText('sw.js');
    expect(sw).toContain("const CACHE_VERSION = 'v9';");
    expect(sw).toContain('const CACHE_NAME = `smarter-eat-shell-${CACHE_VERSION}`;');
    expect(serviceWorkerCacheName()).toBe('smarter-eat-shell-v9');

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
    expect(migrations).toContain('export const SCHEMA_VERSION = 3;');
    expect(
      [...migrations.matchAll(/version:\s*(\d+)/g)].map((match) => Number(match[1])),
    ).toEqual([1, 2, 3]);

    const readme = readRepoText('README.md');
    expect(readme).toContain('Nach heute übernehmen');
    expect(readme).toContain("source = 'manual'");
    expect(readme).toMatch(/hängt/);
    expect(readme).toMatch(/Duplikate/);
    expect(readme).toContain('oberhalb der Eintragslisten');
    expect(readme).toContain("'v9'");
    expect(readme).toContain('smarter-eat-shell-v9');
    expect(readme).toContain('schemaVersion: 3');
    expect(readme).not.toContain('Einträge in heute übernehmen');
    expect(readme).not.toContain('Foto senden');

    const dayLog = readRepoText('src/smarter-eat/daily-log/control/day-log.js');
    expect(dayLog).toContain('copyFoodEntryToToday');
    expect(dayLog).toContain('copyMovementEntryToToday');
    expect(dayLog).not.toContain('copyEntriesToToday');
    expect(dayLog).not.toContain('COPY_SQL');
    expect(dayLog).not.toContain('NO_ENTRIES_TO_COPY');
    const insertFoodSql =
      'INSERT INTO food_entry (day_id, description, kcal, source) VALUES ($1, $2, $3, $4) RETURNING *';
    const insertMovementSql =
      'INSERT INTO movement_entry (day_id, description, kcal, source) VALUES ($1, $2, $3, $4) RETURNING *';
    expect(dayLog).toContain(insertFoodSql);
    expect(dayLog).toContain(insertMovementSql);
    expect(dayLog).not.toContain(
      'INSERT INTO food_entry (day_id, description, kcal, source) SELECT',
    );
    expect(dayLog).not.toContain(
      'INSERT INTO movement_entry (day_id, description, kcal, source) SELECT',
    );

    const dayView = readRepoText('src/smarter-eat/daily-log/boundary/day-view.js');
    expect(dayView).not.toContain('copy-day-to-today');
    expect(dayView).not.toContain('Einträge in heute übernehmen');
    expect(dayView).toContain('copy-entry-to-today');
    expect(dayView).toContain('copy-day-status');
    expect(dayView).toContain('copy-day-error');
    expect(dayView).toContain('copyFoodEntryToToday');
    expect(dayView).toContain('copyMovementEntryToToday');
    // FR-1: feedback section is appended after metrics and before both entry lists.
    const appendBlock = dayView.match(/section\.append\(([\s\S]*?)\);/);
    expect(appendBlock, 'section.append in day-view.js').not.toBeNull();
    const appendOrder = appendBlock[1]
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    expect(appendOrder.indexOf('metricsHost')).toBeGreaterThanOrEqual(0);
    expect(appendOrder.indexOf('copySection')).toBeGreaterThan(
      appendOrder.indexOf('metricsHost'),
    );
    expect(appendOrder.indexOf('copySection')).toBeLessThan(
      appendOrder.indexOf('foodSection'),
    );
    expect(appendOrder.indexOf('copySection')).toBeLessThan(
      appendOrder.indexOf('movementSection'),
    );

    const entryForm = readRepoText('src/smarter-eat/daily-log/boundary/entry-form.js');
    expect(entryForm).not.toContain('NO_ENTRIES_TO_COPY');
    expect(entryForm).toContain('COPY_SOURCE_NOT_PAST');
    expect(entryForm).toContain('Nach heute übernehmen');
    expect(entryForm).toContain('nach heute übernehmen');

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

  test('FR-2/NFR-2/NFR-6: backup export includes copied entries as ordinary manual rows', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 100 });
    await openPastDayWithEntries(page, {
      foods: [{ description: 'Suppe', kcal: 600 }],
    });
    await copyButtonFor(page, 'past-food-list', 'Suppe').click();
    await expect(page.getByTestId('copy-day-status')).toHaveText(
      '„Suppe“ wurde nach heute übernommen.',
    );

    await navigate(page, 'settings');
    await expect(page.getByTestId('data-section')).toBeVisible();
    const exported = await downloadBackup(page);
    const { days, foodEntries } = exported.json.data;
    const todayDay = days.find((day) => day.dayDate === '2026-05-15');
    const pastDay = days.find((day) => day.dayDate === PAST_DAY);
    expect(todayDay).toBeTruthy();
    expect(pastDay).toBeTruthy();
    expect(foodEntries.map((entry) => entry.description)).toEqual(
      expect.arrayContaining(['Apfel', 'Suppe']),
    );
    const suppeEntries = foodEntries.filter((entry) => entry.description === 'Suppe');
    expect(suppeEntries).toHaveLength(2);
    expect(suppeEntries.every((entry) => entry.source === 'manual')).toBe(true);
    expect(suppeEntries.some((entry) => entry.dayId === pastDay.id)).toBe(true);
    expect(suppeEntries.some((entry) => entry.dayId === todayDay.id)).toBe(true);
  });
});
