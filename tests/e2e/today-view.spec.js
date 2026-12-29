import { test, expect } from '@playwright/test';
import {
  FIXED_NEXT_DAY,
  PROFILE_MALE,
  TODAY_GERMAN,
  addManualTodayEntry,
  configureAi,
  installAiStub,
  installDiagnostics,
  navigate,
  setClockDate,
  openApp,
  startAppWithProfile,
} from '../helpers/app.js';

test.describe('Today view presentation and entry management', () => {
  test('FR-13: without profile Today shows setup guidance and no logging controls', async ({
    page,
  }) => {
    await openApp(page);
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await expect(
      page.getByText(
        'Bitte lege zuerst dein Profil an. Danach kannst du deinen heutigen Tag erfassen und auswerten.',
      ),
    ).toBeVisible();
    await expect(page.getByTestId('food-list')).toBeHidden();
    await expect(page.getByTestId('movement-list')).toBeHidden();
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('chat-input')).toHaveCount(0);
    await expect(page.getByTestId('chat-send')).toHaveCount(0);
  });

  test('FR-6/FR-13: configured+online Today has no manual add control and enables chat', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await configureAi(page);
    await navigate(page, 'today');

    await expect(page.getByTestId('today-date')).toHaveText(TODAY_GERMAN);
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('ai-unavailable')).toBeHidden();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(page.getByText('Noch keine Essenseinträge.')).toBeVisible();
    await expect(page.getByText('Noch keine Bewegungseinträge.')).toBeVisible();
    await expect(page.getByTestId('traffic-light')).toHaveText('Grün');
  });

  test('FR-6/FR-13: edit and delete today food/movement entries updates lists and totals and persists', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Apfel',
      kcal: 500,
    });
    await addManualTodayEntry(page, {
      kind: 'movement',
      description: 'Joggen',
      kcal: 200,
    });

    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).toContainText('500 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Manuell');
    await expect(page.getByTestId('movement-list')).toContainText('Joggen');
    await expect(page.getByTestId('movement-list')).toContainText('200 kcal');
    await expect(page.getByTestId('intake')).toHaveText('500 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('200 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('1980 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1980 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1480 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Grün');

    await page.reload();
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('movement-list')).toContainText('Joggen');
    await expect(page.getByTestId('intake')).toHaveText('500 kcal');

    const foodEdit = page
      .getByTestId('food-list')
      .locator('li')
      .first()
      .getByTestId('entry-edit');
    await foodEdit.click();
    await page.getByTestId('entry-description').fill('Apfel groß');
    await page.getByTestId('entry-kcal').fill('600');
    await page.getByTestId('entry-save').click();

    await expect(page.getByTestId('food-list')).toContainText('Apfel groß');
    await expect(page.getByTestId('food-list')).toContainText('600 kcal');
    await expect(page.getByTestId('intake')).toHaveText('600 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1380 kcal');

    const movementEdit = page
      .getByTestId('movement-list')
      .locator('li')
      .first()
      .getByTestId('entry-edit');
    await movementEdit.click();
    await page.getByTestId('entry-kcal').fill('300');
    await page.getByTestId('entry-save').click();

    await expect(page.getByTestId('movement-total')).toHaveText('300 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('2080 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1480 kcal');

    await page
      .getByTestId('food-list')
      .locator('li')
      .first()
      .getByTestId('entry-delete')
      .click();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('2080 kcal');
    await expect(page.getByText('Noch keine Essenseinträge.')).toBeVisible();

    await page
      .getByTestId('movement-list')
      .locator('li')
      .first()
      .getByTestId('entry-delete')
      .click();
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-total')).toHaveText('0 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('1780 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1780 kcal');
    await expect(page.getByText('Noch keine Bewegungseinträge.')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
  });

  test('FR-6/FR-8/NFR-8: invalid today entry edit is rejected, cancel discards, valid boundaries 0 and 20000 save', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Apfel',
      kcal: 500,
    });

    await page
      .getByTestId('food-list')
      .locator('li')
      .first()
      .getByTestId('entry-edit')
      .click();
    await page.getByTestId('entry-description').fill('Nicht speichern');
    await page.getByTestId('entry-cancel').click();
    await expect(page.getByTestId('entry-form')).toHaveCount(0);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');

    await page
      .getByTestId('food-list')
      .locator('li')
      .first()
      .getByTestId('entry-edit')
      .click();
    await page.getByTestId('entry-description').fill('');
    await page.getByTestId('entry-save').click();
    await expect(page.getByTestId('entry-error')).toHaveText(
      'Bitte gib eine Beschreibung mit 1 bis 200 Zeichen ein.',
    );
    await expect(page.getByTestId('intake')).toHaveText('500 kcal');

    for (const invalidKcal of ['abc', '-1', '20001']) {
      await page.getByTestId('entry-description').fill('Apfel');
      await page.getByTestId('entry-kcal').fill(invalidKcal);
      await page.getByTestId('entry-save').click();
      await expect(page.getByTestId('entry-error')).toHaveText(
        'Bitte gib einen ganzen Wert zwischen 0 und 20000 kcal ein.',
      );
      await expect(page.getByTestId('food-list')).toContainText('500 kcal');
    }

    await page.getByTestId('entry-kcal').fill('0');
    await page.getByTestId('entry-save').click();
    await expect(page.getByTestId('food-list')).toContainText('0 kcal');
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1780 kcal');

    await page
      .getByTestId('food-list')
      .locator('li')
      .first()
      .getByTestId('entry-edit')
      .click();
    await page.getByTestId('entry-description').fill('  Maximalwert  ');
    await page.getByTestId('entry-kcal').fill('20000');
    await page.getByTestId('entry-save').click();
    await expect(page.getByTestId('food-list')).toContainText('Maximalwert');
    await expect(page.getByTestId('food-list')).toContainText('20000 kcal');
    await expect(page.getByTestId('intake')).toHaveText('20000 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('-18220 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Rot');

    await page.reload();
    await expect(page.getByTestId('food-list')).toContainText('Maximalwert');
    await expect(page.getByTestId('intake')).toHaveText('20000 kcal');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-8/FR-13: traffic light follows green/yellow/red boundaries shown as German text', async ({
    page,
  }) => {
    await startAppWithProfile(page, { ...PROFILE_MALE, goalOffset: '220' });
    await expect(page.getByTestId('effective-budget')).toHaveText('2000 kcal');

    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Mahlzeit',
      kcal: 1600,
    });
    await expect(page.getByTestId('remaining-budget')).toHaveText('400 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Grün');
    await expect(page.getByTestId('traffic-light')).toHaveAttribute(
      'aria-label',
      'Ampel: Grün',
    );

    await page
      .getByTestId('food-list')
      .locator('li')
      .first()
      .getByTestId('entry-edit')
      .click();
    await page.getByTestId('entry-kcal').fill('1601');
    await page.getByTestId('entry-save').click();
    await expect(page.getByTestId('remaining-budget')).toHaveText('399 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Gelb');
    await expect(page.getByTestId('traffic-light')).toHaveAttribute(
      'aria-label',
      'Ampel: Gelb',
    );

    await page
      .getByTestId('food-list')
      .locator('li')
      .first()
      .getByTestId('entry-edit')
      .click();
    await page.getByTestId('entry-kcal').fill('2000');
    await page.getByTestId('entry-save').click();
    await expect(page.getByTestId('remaining-budget')).toHaveText('0 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Gelb');

    await page
      .getByTestId('food-list')
      .locator('li')
      .first()
      .getByTestId('entry-edit')
      .click();
    await page.getByTestId('entry-kcal').fill('2001');
    await page.getByTestId('entry-save').click();
    await expect(page.getByTestId('remaining-budget')).toHaveText('-1 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Rot');
    await expect(page.getByTestId('traffic-light')).toHaveAttribute(
      'aria-label',
      'Ampel: Rot',
    );
  });

  test('FR-1/FR-2/FR-6: high-calorie meal shows no suggestion by default (switch Off), and after enabling shows LLM text until deletion', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondContent(
      JSON.stringify({
        recommendation:
          'Nächstes Mal bei Pizza Salami die Portion halbieren und so 500 kcal sparen.',
      }),
    );
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Apfel',
      kcal: 300,
    });
    await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);

    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    // Switch defaults to Off: no recommendation, no LLM request, no fallback text.
    await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);
    await expect(page.getByText('Tipp für das nächste Mal')).toHaveCount(0);
    expect(stub.requests).toHaveLength(0);

    await configureAi(page);
    const switchInput = page.getByTestId('recommendation-enabled-switch');
    await switchInput.click();
    await expect(switchInput).toBeChecked();
    await expect(page.getByTestId('recommendation-settings-status')).toHaveText(
      'Empfehlung ist aktiviert.',
    );
    await navigate(page, 'today');

    const suggestion = page.getByTestId('calorie-suggestion');
    await expect(suggestion).toBeVisible();
    await expect(suggestion).toContainText('Tipp für das nächste Mal');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(
      'Nächstes Mal bei Pizza Salami die Portion halbieren und so 500 kcal sparen.',
    );
    expect(stub.requests).toHaveLength(1);

    await page.reload();
    await expect(page.getByTestId('calorie-suggestion')).toBeVisible();
    await expect(page.getByTestId('calorie-suggestion-text')).toContainText(
      'Pizza Salami',
    );
    expect(stub.requests).toHaveLength(1);

    await page
      .getByTestId('food-list')
      .locator('li', { hasText: 'Pizza Salami' })
      .getByTestId('entry-delete')
      .click();
    await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);
  });

  test('FR-6/FR-13: date rollover refreshes Today to the new local date and moves prior day into History', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Tag eins',
      kcal: 300,
    });
    await expect(page.getByTestId('today-date')).toHaveText('15.05.2026');
    await expect(page.getByTestId('food-list')).toContainText('Tag eins');

    await setClockDate(page, FIXED_NEXT_DAY);
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await expect(page.getByTestId('today-date')).toHaveText('16.05.2026');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');

    await navigate(page, 'history');
    const links = page.getByTestId('history-day-link');
    await expect(links).toHaveCount(1);
    await expect(links.first()).toHaveAttribute('data-date', '2026-05-15');
    await expect(links.first()).toContainText('15.05.2026');
    await expect(links.first()).toContainText('Aufnahme: 300 kcal');
    await expect(links.first()).toContainText('Ampel: Grün');
  });
});
