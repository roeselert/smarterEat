import { test, expect } from '@playwright/test';
import {
  FIXED_NEXT_DAY,
  PAST_DAY,
  PREVIOUS_DAY,
  PROFILE_MALE,
  addManualTodayEntry,
  addPastEntry,
  fillProfileForm,
  installAiStub,
  installDiagnostics,
  navigate,
  openConfiguredChat,
  openPastDay,
  openProfileEdit,
  selectHistoryDate,
  setClockDate,
  startAppWithProfile,
} from '../helpers/app.js';

async function setProfile(page, profile) {
  await openProfileEdit(page);
  await fillProfileForm(page, profile);
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-status')).toHaveText('Profil gespeichert.');
}

test.describe('History, past-day editing and snapshot stability', () => {
  test('FR-6/FR-14: backfill past day creates snapshot, validates entries, edits/deletes and lists newest first', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await navigate(page, 'history');
    await expect(page.getByTestId('history-list').locator('li')).toHaveCount(0);
    await expect(page.getByText('Noch keine vergangenen Tage.')).toBeVisible();

    await selectHistoryDate(page, PAST_DAY);
    await expect(page.getByTestId('day-date')).toHaveText('14.05.2026');
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    await expect(page.getByText('Für diesen Tag gibt es noch keine Einträge.')).toBeVisible();

    const addForm = page.getByTestId('past-entry-form');
    await addForm.getByTestId('past-entry-description').fill('');
    await addForm.getByTestId('past-entry-kcal').fill('100');
    await addForm.getByTestId('past-entry-add').click();
    await expect(addForm.getByTestId('past-entry-error')).toHaveText(
      'Bitte gib eine Beschreibung mit 1 bis 200 Zeichen ein.',
    );

    await addForm.getByTestId('past-entry-description').fill('Suppe');
    await addForm.getByTestId('past-entry-kcal').fill('20001');
    await addForm.getByTestId('past-entry-add').click();
    await expect(addForm.getByTestId('past-entry-error')).toHaveText(
      'Bitte gib einen ganzen Wert zwischen 0 und 20000 kcal ein.',
    );
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(0);

    await addPastEntry(page, { kind: 'food', description: 'Suppe', kcal: 600 });
    await addPastEntry(page, { kind: 'movement', description: 'Radfahren', kcal: 250 });

    await expect(page.getByTestId('past-food-list')).toContainText('600 kcal');
    await expect(page.getByTestId('past-food-list')).toContainText('Manuell');
    await expect(page.getByTestId('past-movement-list')).toContainText('250 kcal');
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('2030 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2030 kcal');
    await expect(page.getByTestId('intake')).toHaveText('600 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1430 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Grün');

    // Add a newer past day so ordering is observable.
    await selectHistoryDate(page, '2026-05-12');
    await addPastEntry(page, { kind: 'food', description: 'Toast', kcal: 150 });

    const links = page.getByTestId('history-day-link');
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toHaveAttribute('data-date', PAST_DAY);
    await expect(links.nth(0)).toContainText('14.05.2026');
    await expect(links.nth(0)).toContainText('Aufnahme: 600 kcal');
    await expect(links.nth(0)).toContainText('Tagesbudget: 2030 kcal');
    await expect(links.nth(0)).toContainText('Rest-Budget: 1430 kcal');
    await expect(links.nth(0)).toContainText('Ampel: Grün');
    await expect(links.nth(1)).toHaveAttribute('data-date', '2026-05-12');
    await expect(links.nth(1)).toContainText('12.05.2026');
    await expect(links.nth(1)).toContainText('Aufnahme: 150 kcal');
    // A day with entries is never listed as today.
    await expect(links.filter({ hasText: '15.05.2026' })).toHaveCount(0);

    await links.nth(0).click();
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', PAST_DAY);
    await expect(page.getByTestId('past-food-list')).toContainText('Suppe');

    // Edit past food with validation then valid update.
    await page
      .getByTestId('past-food-list')
      .locator('li')
      .first()
      .getByTestId('past-entry-edit')
      .click();
    await page.getByTestId('entry-description').fill('');
    await page.getByTestId('entry-save').click();
    await expect(page.getByTestId('entry-error')).toHaveText(
      'Bitte gib eine Beschreibung mit 1 bis 200 Zeichen ein.',
    );
    await expect(page.getByTestId('past-food-list')).toContainText('Suppe');
    await page.getByTestId('entry-description').fill('Suppe groß');
    await page.getByTestId('entry-kcal').fill('900');
    await page.getByTestId('entry-save').click();

    await expect(page.getByTestId('past-food-list')).toContainText('Suppe groß');
    await expect(page.getByTestId('past-food-list')).toContainText('900 kcal');
    await expect(page.getByTestId('intake')).toHaveText('900 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1130 kcal');

    // Edit movement recalculates expenditure/budget/remaining with fixed snapshot.
    await page
      .getByTestId('past-movement-list')
      .locator('li')
      .first()
      .getByTestId('past-entry-edit')
      .click();
    await page.getByTestId('entry-kcal').fill('500');
    await page.getByTestId('entry-save').click();
    await expect(page.getByTestId('movement-total')).toHaveText('500 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('2280 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2280 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1380 kcal');

    await page
      .getByTestId('past-movement-list')
      .locator('li')
      .first()
      .getByTestId('past-entry-delete')
      .click();
    await expect(page.getByTestId('past-movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('expenditure')).toHaveText('1780 kcal');

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await navigate(page, 'history');
    await expect(page.getByTestId('history-day-link').nth(0)).toContainText(
      'Aufnahme: 900 kcal',
    );
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-7/FR-3: past snapshots stay immutable when profile/goal change while Today refreshes', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDay(page, PAST_DAY);
    await addPastEntry(page, { kind: 'food', description: 'Pasta', kcal: 800 });
    await addPastEntry(page, { kind: 'movement', description: 'Schwimmen', kcal: 300 });
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2080 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1280 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveCount(0);

    // Profile + goal change: female BMR 1320, offset -100.
    await setProfile(page, {
      sex: 'female',
      ageYears: '30',
      heightCm: '165',
      weightKg: '60',
      goalOffset: '-100',
    });
    await navigate(page, 'today');
    await expect(page.getByTestId('resting-energy')).toHaveText('1320 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveText('-100 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1220 kcal');

    await navigate(page, 'history');
    const link = page.getByTestId('history-day-link', { hasText: '14.05.2026' });
    await expect(link).toContainText('Tagesbudget: 2080 kcal');
    await expect(link).toContainText('Rest-Budget: 1280 kcal');
    await link.click();

    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveCount(0);
    await expect(page.getByTestId('effective-budget')).toHaveText('2080 kcal');
    await expect(page.getByTestId('intake')).toHaveText('800 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1280 kcal');

    // Future backfill captures the *current* profile and goal at creation.
    await selectHistoryDate(page, PREVIOUS_DAY);
    await addPastEntry(page, { kind: 'food', description: 'Joghurt', kcal: 120 });
    await expect(page.getByTestId('resting-energy')).toHaveText('1320 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveText('-100 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('1320 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1220 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1100 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Grün');

    // The older day keeps its original snapshot.
    await selectHistoryDate(page, PAST_DAY);
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveCount(0);
  });

  test('FR-7/FR-8/FR-14: days with all entries deleted leave History but keep their snapshot for later backfill', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await openPastDay(page, PAST_DAY);
    await addPastEntry(page, { kind: 'food', description: 'Nudeln', kcal: 500 });
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');

    await page
      .getByTestId('past-food-list')
      .locator('li')
      .first()
      .getByTestId('past-entry-delete')
      .click();
    await expect(page.getByTestId('past-food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('history-day-link')).toHaveCount(0);
    await expect(page.getByText('Noch keine vergangenen Tage.')).toBeVisible();

    // Change profile; existing (empty) day row must retain the old snapshot.
    await setProfile(page, {
      sex: 'female',
      ageYears: '30',
      heightCm: '165',
      weightKg: '60',
      goalOffset: '-200',
    });

    await selectHistoryDate(page, PAST_DAY);
    await addPastEntry(page, { kind: 'food', description: 'Reis', kcal: 300 });
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveCount(0);
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1480 kcal');

    const links = page.getByTestId('history-day-link');
    await expect(links).toHaveCount(1);
    await expect(links.first()).toContainText('14.05.2026');
    await expect(links.first()).toContainText('Tagesbudget: 1780 kcal');
  });

  test('FR-14: future dates are rejected and selecting today routes to Today view', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Heute', kcal: 200 });
    await navigate(page, 'history');

    const input = page.getByTestId('day-date-input');
    await input.fill('2026-05-16');
    await page.getByTestId('day-open').click();
    await expect(page.getByTestId('history-error')).toHaveText(
      'Zukünftige Tage können nicht bearbeitet werden.',
    );
    await expect(page.getByTestId('day-view')).toHaveCount(0);
    await expect(page.getByTestId('history-day-link')).toHaveCount(0);
    await expect(page.getByTestId('history-list').locator('li')).toHaveCount(0);

    await input.fill('');
    await page.getByTestId('day-open').click();
    await expect(page.getByTestId('history-error')).toHaveText(
      'Bitte wähle ein gültiges Datum.',
    );
    await expect(page.getByTestId('day-view')).toHaveCount(0);

    await input.fill('2026-05-15');
    await page.getByTestId('day-open').click();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('today-date')).toHaveText('15.05.2026');
    await expect(page.getByTestId('food-list')).toContainText('Heute');
    await expect(page.getByTestId('history-view')).toHaveCount(0);
    await expect(page.getByTestId('day-view')).toHaveCount(0);

    // Reload still proves no future or today row leaked into history.
    await navigate(page, 'history');
    await expect(page.getByTestId('history-day-link')).toHaveCount(0);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-7/FR-14: midnight rollover freezes the prior day snapshot at the old profile', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Tag eins', kcal: 300 });
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');

    await setClockDate(page, FIXED_NEXT_DAY);
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByTestId('today-date')).toHaveText('16.05.2026');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    await setProfile(page, {
      sex: 'female',
      ageYears: '30',
      heightCm: '165',
      weightKg: '60',
      goalOffset: '',
    });
    await navigate(page, 'today');
    await expect(page.getByTestId('resting-energy')).toHaveText('1320 kcal');

    await navigate(page, 'history');
    const link = page.getByTestId('history-day-link');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('data-date', '2026-05-15');
    await expect(link).toContainText('Aufnahme: 300 kcal');
    await expect(link).toContainText('Tagesbudget: 1780 kcal');
    await expect(link).toContainText('Rest-Budget: 1480 kcal');
    await link.click();
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('intake')).toHaveText('300 kcal');
  });

  test('FR-11/FR-7: AI-confirmed entries on a past target date respect that day snapshot in History', async ({
    page,
  }) => {
    await openConfiguredChat(page);
    const stub = await installAiStub(page);

    // Hold the request, cross midnight, then confirm to yesterday.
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
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    await navigate(page, 'history');
    const link = page.getByTestId('history-day-link');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('data-date', '2026-05-15');
    await expect(link).toContainText('Aufnahme: 350 kcal');
    await link.click();
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('past-food-list')).toContainText('KI');
    await expect(page.getByTestId('past-movement-list')).toContainText('30 Minuten Joggen');
    await expect(page.getByTestId('intake')).toHaveText('350 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('300 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('2080 kcal');
  });
});
