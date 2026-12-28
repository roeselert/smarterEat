import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  FIXED_INFERENCE_URL,
  PROFILE_MALE,
  addManualTodayEntry,
  addPastEntry,
  completeProfileGate,
  configureAi,
  fillManualFallback,
  horizontalOverflow,
  installAiStub,
  installDiagnostics,
  installSettingsLoadWatcher,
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
  waitForSettingsLoaded,
} from '../helpers/app.js';
import {
  OAUTH_AUTHORIZE_RE,
  openLoginGate,
  setupTestAuth,
} from '../helpers/auth.js';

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
  test('NFR-5/FR-2: login gate idle/loading states pass axe, keyboard login/logout works and 360px has no overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openLoginGate(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(
      page.getByRole('heading', { name: 'Anmeldung erforderlich' }),
    ).toBeVisible();
    await expect(page.getByTestId('login-button')).toHaveText(
      'Mit Hugging Face anmelden',
    );
    expect(
      (await horizontalOverflow(page)).overflow,
      'Horizontaler Überlauf am Login-Gate',
    ).toBeLessThanOrEqual(0);
    expect(
      await seriousViolations(page),
      'Axe serious/critical Verstöße am Login-Gate',
    ).toEqual([]);

    // Intercept the authorize navigation with 204 so the loading state stays
    // observable while the document remains alive; the second attempt follows
    // the mocked OAuth redirect.
    const authorizeUrls = [];
    await page.route(OAUTH_AUTHORIZE_RE, async (route) => {
      if (authorizeUrls.length === 0) {
        authorizeUrls.push(route.request().url());
        await route.fulfill({ status: 204, body: '' });
        return;
      }
      await route.fallback();
    });

    await tabToTestId(page, 'login-button');
    await page.keyboard.press('Enter');
    await expect
      .poll(() => authorizeUrls.length, {
        message: 'Authorize-Anfrage nicht beobachtet',
      })
      .toBe(1);
    await expect(page.getByTestId('login-status')).toHaveText(
      'Anmeldung mit Hugging Face läuft …',
    );
    await expect(page.getByTestId('login-button')).toBeDisabled();
    expect(
      await seriousViolations(page),
      'Axe serious/critical Verstöße im Ladezustand',
    ).toEqual([]);
    await page.goto(authorizeUrls[0]);

    await expect(page.getByTestId('today-view')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('account-status')).toHaveText(
      'Angemeldet als testnutzer',
    );
    await expect(page.getByTestId('logout-button')).toHaveText('Abmelden');
    expect(
      await seriousViolations(page),
      'Axe serious/critical Verstöße nach Anmeldung',
    ).toEqual([]);

    await page.setViewportSize({ width: 1280, height: 900 });
    await tabToTestId(page, 'logout-button');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('login-gate')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('login-button')).toBeEnabled();
    await expect(page.getByTestId('today-view')).toHaveCount(0);
  });

  test('NFR-5/FR-2: login gate error and framed states are accessible and framed gate offers direct-tab link only', async ({
    page,
  }) => {
    const { oauth } = await setupTestAuth(page, {
      authenticated: false,
      oauthOptions: { authorizeError: 'access_denied' },
    });
    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();
    await page.getByTestId('login-button').click();
    await expect(page.getByTestId('login-error')).toHaveText(
      'Die Anmeldung wurde abgebrochen.',
    );
    await expect(page.getByTestId('login-gate')).toBeVisible();
    expect(oauth.authorizeRequests).toHaveLength(1);
    expect(
      await seriousViolations(page),
      'Axe serious/critical Verstöße am Login-Gate mit Fehler',
    ).toEqual([]);

    const framedPage = await page.context().newPage();
    try {
      await setupTestAuth(framedPage, { authenticated: false });
      await framedPage.goto(
        'http://127.0.0.1:4173/__test__/iframe-wrapper.html',
      );
      const frame = framedPage.frameLocator('iframe[data-testid="app-frame"]');
      await expect(frame.getByTestId('login-gate')).toBeVisible();
      await expect(frame.getByTestId('login-framed-guidance')).toHaveText(
        'Bitte öffne smarterEat in einem neuen Tab, um dich anzumelden.',
      );
      const directLink = frame.getByTestId('login-open-direct');
      await expect(directLink).toHaveText('In neuem Tab öffnen');
      await expect(directLink).toHaveAttribute('target', '_blank');
      await expect(directLink).toHaveAttribute('rel', 'noopener');
      await expect(directLink).toHaveAttribute(
        'href',
        'http://127.0.0.1:4173/smarter-eat/',
      );
      await expect(frame.getByTestId('login-button')).toHaveCount(0);
      expect(
        await seriousViolations(framedPage),
        'Axe serious/critical Verstöße im iframe-Login-Gate',
      ).toEqual([]);
    } finally {
      await framedPage.close();
    }
  });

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

  test('NFR-5: keyboard-only model settings save, entry edit/delete and chat review actions', async ({
    page,
  }) => {
    // Settings save via keyboard navigation (model-only form, fixed URL).
    await startAppWithProfile(page);
    await installSettingsLoadWatcher(page);
    await tabToSelector(page, '[data-route="settings"]');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('inference-settings-form')).toBeVisible();
    await expect(page.getByTestId('inference-fixed-url')).toHaveText(
      FIXED_INFERENCE_URL,
    );
    await waitForSettingsLoaded(page);
    await tabToTestId(page, 'inference-model');
    await page.keyboard.type('kb-model');
    await page.keyboard.press('Tab');
    expect(await activeTestId(page)).toBe('inference-save');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );
    await expect(page.getByTestId('inference-model')).toHaveValue('kb-model');

    // Navigate to Today and review/confirm a proposal purely via keyboard.
    await tabToSelector(page, '[data-route="today"]');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('today-view')).toBeVisible();
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await tabToTestId(page, 'chat-input');
    await page.keyboard.type('Haferflocken und Joggen');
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
