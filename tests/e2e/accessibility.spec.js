import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  PROFILE_MALE,
  addManualTodayEntry,
  addPastEntry,
  aiBaseUrl,
  completeProfileGate,
  configureAi,
  fillManualFallback,
  horizontalOverflow,
  installAiStub,
  installDiagnostics,
  navigate,
  openApp,
  openConfiguredChat,
  openPastDay,
  openProfileEdit,
  openSettings,
  sendChatMessage,
  startAppWithProfile,
  waitForChatMessages,
  waitForServiceWorker,
} from '../helpers/app.js';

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

async function tabToTestId(page, testId, { maxPresses = 160 } = {}) {
  for (let index = 0; index < maxPresses; index += 1) {
    await page.keyboard.press('Tab');
    if ((await activeTestId(page)) === testId) {
      return;
    }
  }
  const current = await page.evaluate(() => ({
    tag: document.activeElement?.tagName ?? null,
    testid: document.activeElement?.dataset?.testid ?? null,
    route: document.activeElement?.dataset?.route ?? null,
  }));
  throw new Error(
    `Konnte ${testId} nicht per Tab erreichen (max ${maxPresses}); aktuell: ${JSON.stringify(current)}`,
  );
}

async function tabToSelector(page, selector, { maxPresses = 160 } = {}) {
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
  throw new Error(`Konnte ${selector} nicht per Tab erreichen`);
}

test.describe('Accessibility (WCAG 2.2 AA oriented)', () => {
  test('NFR-5: German language, landmarks, labeled controls and no serious/critical axe violations across views', async ({
    page,
  }) => {
    await openApp(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    const landmarks = await page.evaluate(() => ({
      header: Boolean(document.querySelector('header')),
      navLabel: document.querySelector('nav')?.getAttribute('aria-label'),
      main: Boolean(document.querySelector('main')),
      h1: document.querySelectorAll('h1').length,
    }));
    expect(landmarks.header).toBe(true);
    expect(landmarks.navLabel).toBe('Hauptnavigation');
    expect(landmarks.main).toBe(true);
    expect(landmarks.h1).toBe(1);
    const violations = [];
    const record = async (label) => {
      const found = await seriousViolations(page);
      if (found.length > 0) {
        violations.push({ label, violations: found });
      }
    };
    await record('Profil-Gate');

    await completeProfileGate(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Haferflocken mit Milch und Banane',
      kcal: 420,
    });
    await addManualTodayEntry(page, {
      kind: 'movement',
      description: '30 Minuten Joggen',
      kcal: 300,
    });
    await record('Heute mit Einträgen');

    // Empty/invalid state also stays accessible.
    await fillManualFallback(page, { kind: 'food', description: '', kcal: 'abc' });
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('manual-error')).not.toHaveText('');
    await record('Heute mit Fehlermeldung');

    await navigate(page, 'history');
    await record('Verlauf');
    await openPastDay(page, '2026-05-14');
    await addPastEntry(page, {
      kind: 'food',
      description: 'Abendessen',
      kcal: 600,
    });
    await record('Vergangener Tag');

    await openProfileEdit(page);
    await record('Profil bearbeiten');

    await openSettings(page);
    await record('Einstellungen');

    expect(
      violations,
      `Axe serious/critical Verstöße: ${JSON.stringify(violations, null, 2)}`,
    ).toEqual([]);
  });

  test('NFR-5: chat proposal review and failed-turn fallback have no serious/critical axe violations', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);
    await sendChatMessage(page, 'Haferflocken und Joggen');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    const violations = [];
    const record = async (label) => {
      const found = await seriousViolations(page);
      if (found.length > 0) {
        violations.push({ label, violations: found });
      }
    };
    await record('Vorschlag prüfen');

    stub.respondStatus(500, '{"error":"kaputt"}');
    await page.getByTestId('proposal-discard').click();
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await sendChatMessage(page, 'Noch etwas');
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await record('KI-Fehler mit manuellem Fallback');
    expect(
      violations,
      `Axe serious/critical Verstöße: ${JSON.stringify(violations, null, 2)}`,
    ).toEqual([]);
  });

  test('NFR-5: keyboard-only profile setup saves profile and shows visible focus', async ({
    page,
  }) => {
    await openApp(page);
    await tabToTestId(page, 'profile-sex');
    const focusStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        outlineColor: style.outlineColor,
      };
    });
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(focusStyle.outlineWidth).not.toBe('0px');

    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('profile-sex')).toHaveValue('male');
    await page.keyboard.press('Tab');
    await page.keyboard.type('30');
    await page.keyboard.press('Tab');
    await page.keyboard.type('180');
    await page.keyboard.press('Tab');
    await page.keyboard.type('80');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    expect(await activeTestId(page)).toBe('profile-save');
    await page.keyboard.press('Enter');

    await expect(page.getByTestId('today-date')).toHaveText('15.05.2026');
    await expect(page.getByTestId('profile-gate')).toBeHidden();
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
  });

  test('NFR-5: keyboard-only settings save, entry edit/delete and chat review actions', async ({
    page,
  }) => {
    // Settings save via keyboard navigation.
    await startAppWithProfile(page);
    await tabToSelector(page, '[data-route="settings"]');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('inference-settings-form')).toBeVisible();
    // Wait for the stored/default configuration to load before typing.
    await expect(page.getByTestId('inference-base-url')).not.toHaveValue('');
    const configuredBaseUrl = aiBaseUrl(page);
    await tabToTestId(page, 'inference-base-url');
    await page.keyboard.press('Control+A');
    await page.keyboard.type(configuredBaseUrl);
    await page.keyboard.press('Tab');
    await page.keyboard.type('kb-token');
    await page.keyboard.press('Tab');
    await page.keyboard.type('kb-model');
    await page.keyboard.press('Tab');
    expect(await activeTestId(page)).toBe('inference-save');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );
    await expect(page.getByTestId('inference-base-url')).toHaveValue(
      configuredBaseUrl,
    );

    // Navigate to Today and review/confirm a proposal purely via keyboard.
    await tabToSelector(page, '[data-route="today"]');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('today-view')).toBeVisible();
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await tabToTestId(page, 'chat-input');
    await page.keyboard.type('Haferflocken und Joggen');
    await page.keyboard.press('Tab');
    expect(await activeTestId(page)).toBe('chat-photo-select');
    await page.keyboard.press('Tab');
    expect(await activeTestId(page)).toBe('chat-send');
    await page.keyboard.press('Enter');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();

    await tabToTestId(page, 'proposal-item-description');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Haferflocken groß');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('420');
    await tabToTestId(page, 'proposal-confirm');
    await page.keyboard.press('Enter');

    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list')).toContainText('Haferflocken groß');
    await expect(page.getByTestId('food-list')).toContainText('420 kcal');

    // Edit and delete the created entry entirely with the keyboard.
    await tabToTestId(page, 'entry-edit');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('entry-form')).toBeVisible();
    expect(await activeTestId(page)).toBe('entry-description');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Haferflocken noch größer');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('500');
    await page.keyboard.press('Tab');
    expect(await activeTestId(page)).toBe('entry-save');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('food-list')).toContainText(
      'Haferflocken noch größer',
    );
    await expect(page.getByTestId('intake')).toHaveText('500 kcal');

    await tabToTestId(page, 'entry-delete');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
  });

  test('NFR-5: profile edit and manual fallback entry edit/delete are keyboard operable without configured AI', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Keyboard Apfel',
      kcal: 100,
    });

    // Edit the manual entry with the keyboard.
    await tabToTestId(page, 'entry-edit');
    await page.keyboard.press('Enter');
    expect(await activeTestId(page)).toBe('entry-description');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Keyboard Apfel groß');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('150');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('food-list')).toContainText('Keyboard Apfel groß');
    await expect(page.getByTestId('intake')).toHaveText('150 kcal');

    await tabToTestId(page, 'entry-delete');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    // Edit profile via keyboard navigation and save.
    await tabToSelector(page, '[data-route="profile"]');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('profile-form')).toBeVisible();
    // Wait for the asynchronously loaded existing profile before editing.
    await expect(page.getByTestId('profile-weight')).toHaveValue('80');
    await tabToTestId(page, 'profile-weight');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('70');
    await tabToTestId(page, 'profile-save');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('profile-status')).toHaveText('Profil gespeichert.');
    await expect(page.getByTestId('profile-bmr')).toHaveText('Grundumsatz: 1680 kcal');
    await expect(page.getByTestId('profile-weight')).toHaveValue('70');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('NFR-5: 360px viewport has no horizontal overflow across views, entries and chat review', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await startAppWithProfile(page);
    const longDescription = 'SehrLangeBeschreibungOhneLeerzeichen'.repeat(4).slice(0, 180);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: longDescription,
      kcal: 400,
    });
    await addManualTodayEntry(page, {
      kind: 'movement',
      description: 'Bewegung mit langem Text '.repeat(5).trim(),
      kcal: 120,
    });
    const assertNoOverflow = async (label) => {
      const metrics = await horizontalOverflow(page);
      expect(
        metrics.overflow,
        `Horizontaler Überlauf bei ${label}: ${JSON.stringify(metrics)}`,
      ).toBeLessThanOrEqual(0);
    };

    await assertNoOverflow('Heute');

    await navigate(page, 'history');
    await openPastDay(page, '2026-05-14');
    await addPastEntry(page, {
      kind: 'food',
      description: longDescription,
      kcal: 300,
    });
    await assertNoOverflow('Verlauf/Tag');

    await openProfileEdit(page);
    await assertNoOverflow('Profil');

    await openSettings(page);
    await assertNoOverflow('Einstellungen');

    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await navigate(page, 'today');
    await configureAi(page);
    await navigate(page, 'today');
    await sendChatMessage(page, 'Haferflocken und Joggen');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await assertNoOverflow('Chat-Vorschlag');
  });

  test('FR-1/NFR-3: App-Cache section is accessible, keyboard operable, German and has no 360px overflow', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await waitForServiceWorker(page);
    await openSettings(page);

    const section = page.getByTestId('app-cache-section');
    await expect(section).toBeVisible();
    await expect(section.locator('h2')).toHaveText('App-Cache');
    await expect(section).toContainText('PGlite');
    const button = page.getByTestId('app-cache-clear');
    await expect(button).toHaveText('Cache leeren und neu laden');
    await expect(button).toBeEnabled();
    await expect(page.getByTestId('app-cache-status')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('app-cache-error')).toHaveAttribute('role', 'alert');
    expect(await seriousViolations(page)).toEqual([]);

    await page.setViewportSize({ width: 360, height: 800 });
    const metrics = await horizontalOverflow(page);
    expect(
      metrics.overflow,
      `Horizontaler Überlauf Einstellungen/App-Cache: ${JSON.stringify(metrics)}`,
    ).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1280, height: 900 });

    await tabToTestId(page, 'app-cache-clear');
    const focusStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
      };
    });
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(focusStyle.outlineWidth).not.toBe('0px');

    const loadPromise = page.waitForEvent('load');
    await page.keyboard.press('Enter');
    await loadPromise;
    await expect(page.getByTestId('today-view')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/smarter-eat/');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-1/FR-2/NFR-4: Kalorien-Empfehlung switch and Today recommendation are axe-clean, keyboard operable, German and 360px-safe', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const recommendationText =
      'Nächstes Mal bei Pizza Salami die Portion halbieren und so 500 kcal sparen.';
    stub.respondContent(JSON.stringify({ recommendation: recommendationText }));
    await page.setViewportSize({ width: 360, height: 800 });
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page);

    const section = page.getByTestId('recommendation-settings-section');
    await expect(section).toBeVisible();
    await expect(section.locator('h2')).toHaveText('Kalorien-Empfehlung');
    const switchInput = page.getByTestId('recommendation-enabled-switch');
    await expect(switchInput).toHaveAttribute('role', 'switch');
    await expect(switchInput).not.toBeChecked();
    await expect(
      page.getByLabel('Empfehlung zur Kalorienreduktion anzeigen'),
    ).toHaveAttribute('data-testid', 'recommendation-enabled-switch');
    await expect(
      page.getByLabel('Empfehlung zur Kalorienreduktion anzeigen'),
    ).toHaveAttribute('role', 'switch');
    await expect(section).toContainText(
      'Dabei werden nur Beschreibung und Kalorienzahl der Mahlzeit an den KI-Anbieter gesendet; Profil, Chat-Verlauf und Tagesbudget werden nicht übermittelt.',
    );
    await expect(page.getByTestId('recommendation-settings-status')).toHaveAttribute(
      'role',
      'status',
    );
    await expect(page.getByTestId('recommendation-settings-error')).toHaveAttribute(
      'role',
      'alert',
    );
    expect(await seriousViolations(page)).toEqual([]);
    let overflow = await horizontalOverflow(page);
    expect(
      overflow.overflow,
      `Horizontaler Überlauf Einstellungen/Kalorien-Empfehlung: ${JSON.stringify(overflow)}`,
    ).toBeLessThanOrEqual(0);

    await tabToTestId(page, 'recommendation-enabled-switch');
    const focusStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(focusStyle.outlineWidth).not.toBe('0px');

    await page.keyboard.press('Space');
    await expect(switchInput).toBeChecked();
    await expect(page.getByTestId('recommendation-settings-status')).toHaveText(
      'Empfehlung ist aktiviert.',
    );

    overflow = await horizontalOverflow(page);
    expect(overflow.overflow).toBeLessThanOrEqual(0);

    await navigate(page, 'today');
    const suggestion = page.getByTestId('calorie-suggestion');
    await expect(suggestion).toBeVisible();
    await expect(suggestion).toHaveAttribute('aria-label', 'Tipp zur Kalorienreduktion');
    await expect(suggestion.locator('h4')).toHaveText('Tipp für das nächste Mal');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(
      recommendationText,
    );
    await expect(page.locator('.calorie-recommendation-view')).toHaveAttribute(
      'aria-live',
      'polite',
    );
    expect(await seriousViolations(page)).toEqual([]);
    overflow = await horizontalOverflow(page);
    expect(
      overflow.overflow,
      `Horizontaler Überlauf Heute/Kalorien-Empfehlung: ${JSON.stringify(overflow)}`,
    ).toBeLessThanOrEqual(0);
    expect(stub.requests).toHaveLength(1);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-1/NFR-4: keyboard activation of the recommendation switch preserves visible focus', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await openSettings(page);
    const switchInput = page.getByTestId('recommendation-enabled-switch');
    await tabToTestId(page, 'recommendation-enabled-switch');
    await expect(switchInput).toBeFocused();
    const beforeStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(beforeStyle.outlineStyle).not.toBe('none');
    expect(beforeStyle.outlineWidth).not.toBe('0px');

    await page.keyboard.press('Enter');
    await expect(switchInput).toBeChecked();
    await expect(page.getByTestId('recommendation-settings-status')).toHaveText(
      'Empfehlung ist aktiviert.',
    );
    await expect(switchInput).toBeFocused();
    const afterStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(afterStyle.outlineStyle).not.toBe('none');
    expect(afterStyle.outlineWidth).not.toBe('0px');
  });

  test('FR-2/NFR-3: chat clear control is accessible, keyboard operable, German and has no 360px overflow', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await page.setViewportSize({ width: 360, height: 800 });
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Haferflocken und Joggen');
    await waitForChatMessages(page, 2);
    const clearButton = page.getByTestId('chat-clear-history');
    await expect(clearButton).toBeVisible();
    await expect(clearButton).toHaveText('Chat-Verlauf löschen');
    await expect(clearButton).toBeEnabled();
    await expect(page.getByTestId('chat-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('proposal-review')).toHaveCount(1);
    expect(await seriousViolations(page)).toEqual([]);

    const metrics = await horizontalOverflow(page);
    expect(
      metrics.overflow,
      `Horizontaler Überlauf Heute/Chat-Verlauf löschen: ${JSON.stringify(metrics)}`,
    ).toBeLessThanOrEqual(0);

    await tabToTestId(page, 'chat-clear-history');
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
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(clearButton).toBeDisabled();
    await expect(page.getByTestId('proposal-review')).toHaveCount(1);
    expect(await seriousViolations(page)).toEqual([]);
    expect(diagnostics.pageErrors).toEqual([]);
  });
});
