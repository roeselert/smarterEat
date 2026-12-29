import { test, expect } from '@playwright/test';
import {
  PAST_DAY,
  PROFILE_MALE,
  TEST_AI_MODEL,
  TEST_AI_TOKEN,
  TODAY,
  addManualTodayEntry,
  addPastEntry,
  aiBaseUrl,
  configureAi,
  getCspViolations,
  installAiStub,
  installDiagnostics,
  navigate,
  openPastDay,
  openSettings,
  setOffline,
  startAppWithProfile,
  waitForServiceWorker,
} from '../helpers/app.js';
import {
  BACKUP_AI_BASE_URL,
  createLegacySchema2Backup,
  downloadBackup,
  selectBackupFile,
  tokenLeakReport,
} from '../helpers/backup.js';

const PRIVACY_NOTE =
  'Wenn aktiviert, erstellt die konfigurierte KI für eine hochkalorische Mahlzeit (ab 500 kcal) eine konkrete Empfehlung zur Kalorienreduktion. Dabei werden nur Beschreibung und Kalorienzahl der Mahlzeit an den KI-Anbieter gesendet; Profil, Chat-Verlauf und Tagesbudget werden nicht übermittelt. Ohne KI-Konfiguration, offline oder bei einem Fehler wird keine Empfehlung angezeigt.';
const SETTINGS_ERROR =
  'Die Einstellung konnte nicht gespeichert werden. Bitte versuche es erneut.';
const RECOMMENDATION_TEXT =
  'Nächstes Mal bei Pizza Salami die Portion halbieren und so 500 kcal sparen.';
const FULL_BACKUP_SUMMARY =
  'Profil: vorhanden · Tage: 2 · Essenseinträge: 2 · Bewegungseinträge: 1 · Chat-Nachrichten: 4 · Chat-Durchläufe: 2 · Vorschläge: 1 · Vorschlagseinträge: 2';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function expectIsoTimestamp(value) {
  expect(typeof value).toBe('string');
  expect(new Date(value).toISOString()).toBe(value);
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

async function flushUi(page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  });
}

async function fulfillContent(route, content, { status = 200 } = {}) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({
      choices: [{ message: { role: 'assistant', content } }],
    }),
  });
}

async function enableRecommendation(page) {
  const switchInput = page.getByTestId('recommendation-enabled-switch');
  await expect(switchInput).toBeVisible();
  if (!(await switchInput.isChecked())) {
    await switchInput.click();
    await expect(switchInput).toBeChecked();
    await expect(page.getByTestId('recommendation-settings-status')).toHaveText(
      'Empfehlung ist aktiviert.',
    );
  }
}

async function expectNoRecommendationUi(page) {
  await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);
  await expect(page.getByText('Tipp für das nächste Mal')).toHaveCount(0);
  const host = page.locator('.calorie-recommendation-host');
  await expect(host).toHaveCount(1);
  await expect(host.locator('[role="alert"]')).toHaveCount(0);
  await expect(host.locator('.error')).toHaveCount(0);
  await expect(host).toHaveText(/^\s*$/);
  await expect(page.getByTestId('today-view')).not.toContainText(
    /Empfehlung konnte nicht|Empfehlungsfehler/i,
  );
  await expect(page.getByTestId('today-error')).toHaveText('');
}

function installEchoRecommendationHandler(stub) {
  const handler = async ({ route, record }) => {
    const userContent = record.body?.messages?.[1]?.content ?? '';
    const match = /^Mahlzeit: „(.+)“ \((\d+) kcal\)$/.exec(userContent);
    const text = match
      ? `Empfehlung für ${match[1]} mit ${match[2]} kcal: Portion halbieren und 200 kcal sparen.`
      : 'Allgemeine Empfehlung zur Portionsreduktion.';
    await fulfillContent(route, JSON.stringify({ recommendation: text }));
  };
  stub.setHandler(handler);
  return handler;
}

function installGatedAiHandler(stub) {
  const gates = new Map();
  const receivedRecords = new Map();
  const waiters = new Map();
  let count = 0;

  stub.setHandler(async ({ route, record }) => {
    const index = count;
    count += 1;
    const gate = deferred();
    gates.set(index, gate);
    receivedRecords.set(index, record);
    if (waiters.has(index)) {
      waiters.get(index)(record);
    }
    const text = await gate.promise;
    await fulfillContent(route, JSON.stringify({ recommendation: text }));
  });

  return {
    waitForRequest(index) {
      if (receivedRecords.has(index)) {
        return Promise.resolve(receivedRecords.get(index));
      }
      return new Promise((resolve) => {
        waiters.set(index, resolve);
      });
    },
    release(index, text) {
      const gate = gates.get(index);
      if (!gate) {
        throw new Error(`Keine offene Anfrage mit Index ${index}`);
      }
      gate.resolve(text);
    },
  };
}

async function editFoodEntry(page, { matchText, description, kcal }) {
  const item = matchText
    ? page.getByTestId('food-list').locator('li', { hasText: matchText })
    : page.getByTestId('food-list').locator('li').first();
  await item.getByTestId('entry-edit').click();
  if (description !== undefined) {
    await page.getByTestId('entry-description').fill(description);
  }
  if (kcal !== undefined) {
    await page.getByTestId('entry-kcal').fill(String(kcal));
  }
  await page.getByTestId('entry-save').click();
}

async function deleteFoodEntry(page, matchText) {
  await page
    .getByTestId('food-list')
    .locator('li', { hasText: matchText })
    .getByTestId('entry-delete')
    .click();
}

async function confirmImportAndReload(page) {
  await expect(page.getByTestId('data-import-confirmation')).toBeVisible();
  const loadPromise = page.waitForEvent('load');
  await page.getByTestId('data-import-confirm').click();
  await loadPromise;
  await expect(page.getByTestId('startup-error')).toHaveCount(0);
  await expect(page.getByTestId('today-view')).toBeVisible();
}

async function installRecommendationSettingFailureHarness(page) {
  await page.route('**/vendor/pglite/index.js', async (route) => {
    const response = await route.fetch();
    const original = await response.text();
    const patch = `
;const __e2eOriginalPGliteQuery = Object.getPrototypeOf(y.prototype).query;
y.prototype.query = async function __e2ePGliteQuery(sql, ...args) {
  if (
    globalThis.__failRecommendationSetting === true &&
    typeof sql === 'string' &&
    sql.includes('INSERT INTO app_settings') &&
    !this.isInTransaction()
  ) {
    throw new Error('simulierter Einstellungsfehler mit internem Detail');
  }
  return __e2eOriginalPGliteQuery.call(this, sql, ...args);
};
`;
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'content-type': 'text/javascript; charset=utf-8' },
      body: `${original}\n${patch}`,
    });
  });
}

test.describe('Konfigurierbare LLM-Kalorienempfehlung', () => {
  test('FR-1/NFR-4/NFR-5: settings switch defaults Off, persists across reloads, works keyboard/offline and shows privacy note/roles', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await openSettings(page);

    const section = page.getByTestId('recommendation-settings-section');
    await expect(section).toBeVisible();
    await expect(section.locator('h2')).toHaveText('Kalorien-Empfehlung');
    const switchInput = page.getByTestId('recommendation-enabled-switch');
    await expect(switchInput).toHaveAttribute('role', 'switch');
    await expect(switchInput).toHaveAttribute('type', 'checkbox');
    await expect(switchInput).not.toBeChecked();
    await expect(
      page.getByLabel('Empfehlung zur Kalorienreduktion anzeigen'),
    ).toHaveAttribute('data-testid', 'recommendation-enabled-switch');
    await expect(
      page.getByLabel('Empfehlung zur Kalorienreduktion anzeigen'),
    ).toHaveAttribute('role', 'switch');
    await expect(section).toContainText(PRIVACY_NOTE);
    const status = page.getByTestId('recommendation-settings-status');
    const error = page.getByTestId('recommendation-settings-error');
    await expect(status).toHaveAttribute('role', 'status');
    await expect(error).toHaveAttribute('role', 'alert');

    // Keyboard activation with visible focus and immediate persistence.
    await tabToTestId(page, 'recommendation-enabled-switch');
    const focusStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(focusStyle.outlineWidth).not.toBe('0px');
    const toggleStart = Date.now();
    await page.keyboard.press('Space');
    await expect(switchInput).toBeChecked();
    await expect(status).toHaveText('Empfehlung ist aktiviert.');
    expect(Date.now() - toggleStart).toBeLessThan(1000);
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await openSettings(page);
    await expect(page.getByTestId('recommendation-enabled-switch')).toBeChecked();

    // Enter toggles too and persists Off.
    await tabToTestId(page, 'recommendation-enabled-switch');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('recommendation-enabled-switch')).not.toBeChecked();
    await expect(page.getByTestId('recommendation-settings-status')).toHaveText(
      'Empfehlung ist deaktiviert.',
    );
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await openSettings(page);
    await expect(page.getByTestId('recommendation-enabled-switch')).not.toBeChecked();

    // Offline toggle and offline reload keep the setting.
    await waitForServiceWorker(page);
    await setOffline(context, page, true);
    const offlineToggleStart = Date.now();
    await page.getByTestId('recommendation-enabled-switch').click();
    await expect(page.getByTestId('recommendation-enabled-switch')).toBeChecked();
    await expect(page.getByTestId('recommendation-settings-status')).toHaveText(
      'Empfehlung ist aktiviert.',
    );
    expect(Date.now() - offlineToggleStart).toBeLessThan(1000);
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await openSettings(page);
    await expect(page.getByTestId('recommendation-enabled-switch')).toBeChecked();
    await setOffline(context, page, false);
    await expect(page.getByTestId('network-status')).toHaveText('Online');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-1/NFR-2/NFR-4: failed switch save reverts the switch, shows the German alert and keeps the app usable', async ({
    page,
  }) => {
    await installRecommendationSettingFailureHarness(page);
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await openSettings(page);
    const switchInput = page.getByTestId('recommendation-enabled-switch');
    const status = page.getByTestId('recommendation-settings-status');
    const error = page.getByTestId('recommendation-settings-error');

    await page.evaluate(() => {
      globalThis.__failRecommendationSetting = true;
    });
    await switchInput.click();
    await expect(switchInput).not.toBeChecked();
    await expect(error).toHaveText(SETTINGS_ERROR);
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(error).not.toContainText('simulierter Einstellungsfehler');
    await expect(status).toHaveText('');
    await expect(switchInput).toBeEnabled();
    await expect(page.getByTestId('startup-error')).toHaveCount(0);
    expect(diagnostics.pageErrors).toEqual([]);

    await page.evaluate(() => {
      globalThis.__failRecommendationSetting = false;
    });
    await switchInput.click();
    await expect(switchInput).toBeChecked();
    await expect(status).toHaveText('Empfehlung ist aktiviert.');
    await expect(error).toHaveText('');
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await openSettings(page);
    await expect(page.getByTestId('recommendation-enabled-switch')).toBeChecked();
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-1/NFR-2/NFR-5: Today generates the recommendation non-blockingly, sends meal data only, renders it and reuses cache on reload without timers', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const gates = installGatedAiHandler(stub);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 300 });
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page, { token: TEST_AI_TOKEN, model: TEST_AI_MODEL });
    await enableRecommendation(page);

    await navigate(page, 'today');
    const record = await gates.waitForRequest(0);

    // While the AI request is held, Today date/metrics/entries are already rendered.
    await expect(page.getByTestId('today-date')).toHaveText('15.05.2026');
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).toContainText('Pizza Salami');
    await expect(page.getByTestId('intake')).toHaveText('1300 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('480 kcal');
    await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);
    await expect(page.getByTestId('today-error')).toHaveText('');

    gates.release(0, RECOMMENDATION_TEXT);
    const suggestion = page.getByTestId('calorie-suggestion');
    await expect(suggestion).toBeVisible();
    await expect(suggestion).toHaveAttribute('aria-label', 'Tipp zur Kalorienreduktion');
    await expect(suggestion.locator('h4')).toHaveText('Tipp für das nächste Mal');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(
      RECOMMENDATION_TEXT,
    );
    expect(stub.requests).toHaveLength(1);

    expect(record.method).toBe('POST');
    expect(record.url).toBe(`${aiBaseUrl(page)}/chat/completions`);
    expect(record.headers.authorization).toBe(`Bearer ${TEST_AI_TOKEN}`);
    expect(record.body.model).toBe(TEST_AI_MODEL);
    expect(record.body.stream).toBe(false);
    expect(record.body.messages).toHaveLength(2);
    expect(record.body.messages[0].role).toBe('system');
    expect(record.body.messages[1]).toEqual({
      role: 'user',
      content: 'Mahlzeit: „Pizza Salami“ (1000 kcal)',
    });
    const bodyText = record.bodyText;
    expect(bodyText).not.toContain(TEST_AI_TOKEN);
    expect(bodyText).not.toContain('Apfel');
    expect(bodyText).not.toContain('300 kcal');
    for (const privateValue of ['male', '180', '80', '1780', 'Tagesbudget', 'Profil']) {
      expect(bodyText, `Empfehlungsanfrage enthält ${privateValue}`).not.toContain(
        privateValue,
      );
    }

    // No timers/background polling issue additional requests.
    await page.clock.fastForward(45000);
    await flushUi(page);
    expect(stub.requests).toHaveLength(1);

    // Reload uses the per-day cache and makes no new AI request.
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(
      RECOMMENDATION_TEXT,
    );
    await flushUi(page);
    expect(stub.requests).toHaveLength(1);

    expect(await tokenLeakReport(page, TEST_AI_TOKEN)).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
    const appOrigin = new URL(page.url()).origin;
    for (const request of diagnostics.requests) {
      expect(new URL(request.url).origin).toBe(appOrigin);
    }
    expect(diagnostics.consoleText()).not.toContain(TEST_AI_TOKEN);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-2/FR-6: switch Off suppresses requests and display with configured AI and a qualifying meal', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondContent(JSON.stringify({ recommendation: RECOMMENDATION_TEXT }));
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page);
    await navigate(page, 'today');
    await flushUi(page);

    expect(stub.requests).toHaveLength(0);
    await expectNoRecommendationUi(page);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/FR-3: unconfigured and offline skip silently and retry when configuration/online becomes available', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondContent(JSON.stringify({ recommendation: 'Erste Empfehlung.' }));
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await openSettings(page);
    await enableRecommendation(page);
    await navigate(page, 'today');
    await flushUi(page);

    // Unconfigured: no request, no suggestion, no error box.
    expect(stub.requests).toHaveLength(0);
    await expectNoRecommendationUi(page);

    // Configuring AI and remounting Today retries successfully.
    await configureAi(page);
    await navigate(page, 'today');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(
      'Erste Empfehlung.',
    );
    expect(stub.requests).toHaveLength(1);

    // Offline: changed snapshot clears display, makes no request and shows no error.
    await setOffline(context, page, true);
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await editFoodEntry(page, { matchText: 'Pizza Salami', kcal: 1100 });
    await expect(page.getByTestId('food-list')).toContainText('1100 kcal');
    await flushUi(page);
    expect(stub.requests).toHaveLength(1);
    await expectNoRecommendationUi(page);

    // Online event retries for the new snapshot.
    stub.respondContent(
      JSON.stringify({ recommendation: 'Zweite Empfehlung nach Online.' }),
    );
    await setOffline(context, page, false);
    await expect(page.getByTestId('network-status')).toHaveText('Online');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(
      'Zweite Empfehlung nach Online.',
    );
    expect(stub.requests).toHaveLength(2);
    expect(stub.requests[1].body.messages[1].content).toBe(
      'Mahlzeit: „Pizza Salami“ (1100 kcal)',
    );
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-2/NFR-4: HTTP, network and invalid response failures show nothing, never error boxes or provider details, cache nothing and retry on config change', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page);
    await enableRecommendation(page);

    const RAW_PROVIDER_SECRET = 'RAW_PROVIDER_SECRET_RECOMMENDATION_500';
    const modes = [
      {
        name: 'http500',
        secret: RAW_PROVIDER_SECRET,
        respond: (route) =>
          route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({
              error: RAW_PROVIDER_SECRET,
              stack: 'interner Stacktrace',
            }),
          }),
      },
      {
        name: 'abort',
        respond: (route) => route.abort('failed'),
      },
      {
        name: 'invalid-json',
        respond: (route) => fulfillContent(route, 'das ist kein JSON'),
      },
      {
        name: 'extra-key',
        respond: (route) =>
          fulfillContent(
            route,
            JSON.stringify({
              recommendation: 'Gültiger Text mit verbotenem Zusatzschlüssel.',
              extra: 'x',
            }),
          ),
      },
      {
        name: 'missing-key',
        respond: (route) => fulfillContent(route, JSON.stringify({ text: 'falsch' })),
      },
      {
        name: 'empty',
        respond: (route) =>
          fulfillContent(route, JSON.stringify({ recommendation: '   ' })),
      },
      {
        name: 'too-long',
        respond: (route) =>
          fulfillContent(route, JSON.stringify({ recommendation: 'x'.repeat(501) })),
      },
    ];

    for (let index = 0; index < modes.length; index += 1) {
      const mode = modes[index];
      const done = deferred();
      stub.setHandler(async ({ route }) => {
        try {
          await mode.respond(route);
        } finally {
          done.resolve();
        }
      });
      if (index === 0) {
        await navigate(page, 'today');
      } else {
        await editFoodEntry(page, {
          matchText: 'Pizza Salami',
          description: `Pizza Salami ${mode.name}`,
        });
      }
      await done.promise;
      await flushUi(page);
      expect(stub.requests).toHaveLength(index + 1);
      await expectNoRecommendationUi(page);
      if (mode.secret) {
        const bodyText = await page.evaluate(() => document.body.innerText);
        const html = await page.locator('html').innerHTML();
        expect(bodyText).not.toContain(mode.secret);
        expect(html).not.toContain(mode.secret);
        expect(html).not.toContain('interner Stacktrace');
        expect(diagnostics.consoleText()).not.toContain(mode.secret);
      }
      expect(diagnostics.pageErrors).toEqual([]);
    }

    // A later relevant retry (config-changed event) succeeds and only then caches.
    const SUCCESS_TEXT = 'Erfolgreiche Empfehlung nach Fehlerkette.';
    stub.respondContent(JSON.stringify({ recommendation: SUCCESS_TEXT }));
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('smarter-eat:config-changed'));
    });
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(SUCCESS_TEXT);
    expect(stub.requests).toHaveLength(modes.length + 1);

    const lastMeal = `Pizza Salami ${modes[modes.length - 1].name}`;
    await openSettings(page);
    const backup = await downloadBackup(page);
    expect(backup.json.schemaVersion).toBe(3);
    expect(backup.json.data.appSettings.calorieRecommendationEnabled).toBe(true);
    expect(backup.json.data.calorieRecommendations).toHaveLength(1);
    expect(backup.json.data.calorieRecommendations[0]).toMatchObject({
      mealDescription: lastMeal,
      mealKcal: 1000,
      recommendationText: SUCCESS_TEXT,
    });
    expect(backup.text).not.toContain(RAW_PROVIDER_SECRET);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-3/NFR-2: regenerates on meal snapshot change, preserves prior cache on failure and removes cache when no meal qualifies', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const echoHandler = installEchoRecommendationHandler(stub);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 300 });
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await addManualTodayEntry(page, { kind: 'food', description: 'Burger', kcal: 1200 });
    await configureAi(page);
    await enableRecommendation(page);
    await navigate(page, 'today');

    await expect(page.getByTestId('calorie-suggestion-text')).toContainText('Burger');
    await expect(page.getByTestId('calorie-suggestion-text')).toContainText('1200 kcal');
    expect(stub.requests).toHaveLength(1);

    // Lowering the highest meal makes another meal qualify.
    await editFoodEntry(page, { matchText: 'Burger', kcal: 400 });
    await expect(page.getByTestId('food-list')).toContainText('400 kcal');
    await expect(page.getByTestId('calorie-suggestion-text')).toContainText(
      'Pizza Salami',
    );
    await expect(page.getByTestId('calorie-suggestion-text')).toContainText('1000 kcal');
    expect(stub.requests).toHaveLength(2);

    // Editing the qualifying meal snapshot regenerates.
    await editFoodEntry(page, { matchText: 'Pizza Salami', kcal: 1100 });
    await expect(page.getByTestId('calorie-suggestion-text')).toContainText('1100 kcal');
    expect(stub.requests).toHaveLength(3);

    // Failure for changed snapshot clears display, shows no error and preserves prior cache row.
    const failDone = deferred();
    stub.setHandler(async ({ route }) => {
      try {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'FEHLER_SECRET_CACHE' }),
        });
      } finally {
        failDone.resolve();
      }
    });
    await editFoodEntry(page, { matchText: 'Pizza Salami', kcal: 1200 });
    await failDone.promise;
    await flushUi(page);
    expect(stub.requests).toHaveLength(4);
    await expectNoRecommendationUi(page);

    await openSettings(page);
    const preserved = await downloadBackup(page);
    expect(preserved.json.data.calorieRecommendations).toHaveLength(1);
    expect(preserved.json.data.calorieRecommendations[0]).toMatchObject({
      mealDescription: 'Pizza Salami',
      mealKcal: 1100,
    });
    expect(preserved.json.data.calorieRecommendations[0].recommendationText).toContain(
      '1100 kcal',
    );

    // Retrying with success updates the cache; deleting the meal cleans it.
    stub.setHandler(echoHandler);
    await navigate(page, 'today');
    await expect(page.getByTestId('calorie-suggestion-text')).toContainText('1200 kcal');
    expect(stub.requests).toHaveLength(5);

    await deleteFoodEntry(page, 'Pizza Salami');
    await expect(page.getByTestId('food-list')).not.toContainText('Pizza Salami');
    await expectNoRecommendationUi(page);
    await flushUi(page);
    expect(stub.requests).toHaveLength(5);

    await openSettings(page);
    const cleaned = await downloadBackup(page);
    expect(cleaned.json.data.calorieRecommendations).toEqual([]);

    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-3/NFR-3: cached recommendation displays offline after reload with no AI request', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const CACHED_TEXT = 'Offline gespeicherte Empfehlung für Pizza Salami.';
    stub.respondContent(JSON.stringify({ recommendation: CACHED_TEXT }));
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page);
    await enableRecommendation(page);
    await navigate(page, 'today');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(CACHED_TEXT);
    expect(stub.requests).toHaveLength(1);

    await waitForServiceWorker(page);
    await setOffline(context, page, true);
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('food-list')).toContainText('Pizza Salami');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(CACHED_TEXT);
    await flushUi(page);
    expect(stub.requests).toHaveLength(1);
    await setOffline(context, page, false);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/FR-6: past-day view shows metrics/entries but no recommendation and makes no AI request', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const TODAY_TEXT = 'Heutige Empfehlung für Pizza Salami.';
    stub.respondContent(JSON.stringify({ recommendation: TODAY_TEXT }));
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page);
    await enableRecommendation(page);
    await navigate(page, 'today');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(TODAY_TEXT);
    expect(stub.requests).toHaveLength(1);

    await openPastDay(page, PAST_DAY);
    await addPastEntry(page, { kind: 'food', description: 'Past Pizza', kcal: 1000 });
    await expect(page.getByTestId('past-food-list')).toContainText('Past Pizza');
    await expect(page.getByTestId('intake')).toHaveText('1000 kcal');
    await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);
    await expect(page.locator('.calorie-recommendation-host')).toHaveCount(0);
    await expect(page.getByText('Tipp für das nächste Mal')).toHaveCount(0);
    await flushUi(page);
    expect(stub.requests).toHaveLength(1);

    await navigate(page, 'today');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(TODAY_TEXT);
    expect(stub.requests).toHaveLength(1);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/FR-3/NFR-2/NFR-5: repeated refreshes dedupe one held request and older stale snapshot results are discarded from display and cache', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const gates = installGatedAiHandler(stub);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page);
    await enableRecommendation(page);
    await navigate(page, 'today');
    const recordA = await gates.waitForRequest(0);
    expect(recordA.body.messages[1].content).toBe(
      'Mahlzeit: „Pizza Salami“ (1000 kcal)',
    );

    // Repeated refresh triggers while the identical request is in flight.
    for (let index = 0; index < 3; index += 1) {
      await page.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }
    await page.waitForTimeout(200);
    expect(stub.requests).toHaveLength(1);
    await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);

    // Change the snapshot while request A is still held: request B starts.
    await editFoodEntry(page, { matchText: 'Pizza Salami', kcal: 1200 });
    const recordB = await gates.waitForRequest(1);
    expect(recordB.body.messages[1].content).toBe(
      'Mahlzeit: „Pizza Salami“ (1200 kcal)',
    );
    await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);
    expect(stub.requests).toHaveLength(2);

    const TEXT_B = 'Empfehlung für Pizza Salami mit 1200 kcal.';
    const TEXT_A = 'Veraltete Empfehlung für Pizza Salami mit 1000 kcal.';
    gates.release(1, TEXT_B);
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(TEXT_B);

    gates.release(0, TEXT_A);
    await flushUi(page);
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(TEXT_B);
    expect(stub.requests).toHaveLength(2);

    await openSettings(page);
    const backup = await downloadBackup(page);
    expect(backup.json.data.calorieRecommendations).toHaveLength(1);
    expect(backup.json.data.calorieRecommendations[0]).toMatchObject({
      mealDescription: 'Pizza Salami',
      mealKcal: 1200,
      recommendationText: TEXT_B,
    });
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-3/NFR-2: turning the switch off during an in-flight request invalidates the stale result and prevents caching/display', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const gates = installGatedAiHandler(stub);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page);
    await enableRecommendation(page);
    await navigate(page, 'today');
    const recordA = await gates.waitForRequest(0);
    expect(recordA.body.messages[1].content).toBe(
      'Mahlzeit: „Pizza Salami“ (1000 kcal)',
    );

    await openSettings(page);
    const switchInput = page.getByTestId('recommendation-enabled-switch');
    await expect(switchInput).toBeChecked();
    await switchInput.click();
    await expect(switchInput).not.toBeChecked();
    await expect(page.getByTestId('recommendation-settings-status')).toHaveText(
      'Empfehlung ist deaktiviert.',
    );

    const staleResponse = page.waitForResponse((response) =>
      response.url().includes('/ai/v1/chat/completions'),
    );
    gates.release(0, 'Veraltete Empfehlung nach Ausschalten.');
    await staleResponse;
    await flushUi(page);

    const afterOff = await downloadBackup(page);
    expect(afterOff.json.schemaVersion).toBe(3);
    expect(afterOff.json.data.appSettings.calorieRecommendationEnabled).toBe(false);
    expect(afterOff.json.data.calorieRecommendations).toEqual([]);

    // Re-enabling must trigger a fresh request instead of reusing the stale response.
    await enableRecommendation(page);
    await navigate(page, 'today');
    const recordB = await gates.waitForRequest(1);
    expect(recordB.body.messages[1].content).toBe(
      'Mahlzeit: „Pizza Salami“ (1000 kcal)',
    );
    await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);
    const FRESH_TEXT = 'Frische Empfehlung nach erneutem Aktivieren.';
    gates.release(1, FRESH_TEXT);
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(FRESH_TEXT);

    await openSettings(page);
    const afterOn = await downloadBackup(page);
    expect(afterOn.json.data.calorieRecommendations).toHaveLength(1);
    expect(afterOn.json.data.calorieRecommendations[0]).toMatchObject({
      mealDescription: 'Pizza Salami',
      mealKcal: 1000,
      recommendationText: FRESH_TEXT,
    });
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-3/NFR-2: removing the qualifying meal during an in-flight request invalidates the stale result and deletes the cache', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const gates = installGatedAiHandler(stub);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page);
    await enableRecommendation(page);
    await navigate(page, 'today');
    const recordA = await gates.waitForRequest(0);
    expect(recordA.body.messages[1].content).toBe(
      'Mahlzeit: „Pizza Salami“ (1000 kcal)',
    );

    // Lowering the meal below the threshold triggers a no-meal cleanup while A is held.
    await editFoodEntry(page, { matchText: 'Pizza Salami', kcal: 400 });
    await expect(page.getByTestId('food-list')).toContainText('400 kcal');
    await expectNoRecommendationUi(page);
    await page.waitForTimeout(200);

    await openSettings(page);
    const beforeRelease = await downloadBackup(page);
    expect(beforeRelease.json.data.appSettings.calorieRecommendationEnabled).toBe(true);
    expect(beforeRelease.json.data.calorieRecommendations).toEqual([]);

    const staleResponse = page.waitForResponse((response) =>
      response.url().includes('/ai/v1/chat/completions'),
    );
    gates.release(0, 'Veraltete Empfehlung nach No-Meal.');
    await staleResponse;
    await flushUi(page);
    const afterRelease = await downloadBackup(page);
    expect(afterRelease.json.data.calorieRecommendations).toEqual([]);

    // Raising the meal back above the threshold must start a new request.
    await navigate(page, 'today');
    await editFoodEntry(page, { matchText: 'Pizza Salami', kcal: 1000 });
    const recordB = await gates.waitForRequest(1);
    expect(recordB.body.messages[1].content).toBe(
      'Mahlzeit: „Pizza Salami“ (1000 kcal)',
    );
    const FRESH_TEXT = 'Frische Empfehlung nach Mahlzeitwechsel.';
    gates.release(1, FRESH_TEXT);
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(FRESH_TEXT);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-5/NFR-1/NFR-2: schema 3 backup restores switch and cached recommendation with token preserved and no AI request', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const BACKUP_TEXT = 'Gesicherte Empfehlung für Pizza Salami.';
    stub.respondContent(JSON.stringify({ recommendation: BACKUP_TEXT }));
    const tokenA = 'hf_recommendation_backup_token_A';
    const modelA = 'model-A-rec';
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page, { token: tokenA, model: modelA });
    await enableRecommendation(page);
    await navigate(page, 'today');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(BACKUP_TEXT);
    expect(stub.requests).toHaveLength(1);

    await openSettings(page);
    const exported = await downloadBackup(page);
    expect(exported.json.schemaVersion).toBe(3);
    expect(exported.json.formatVersion).toBe(1);
    expect(exported.json.data.appSettings).toEqual({
      calorieRecommendationEnabled: true,
      updatedAt: expect.any(String),
    });
    expectIsoTimestamp(exported.json.data.appSettings.updatedAt);
    const todayDay = exported.json.data.days.find((day) => day.dayDate === TODAY);
    expect(todayDay).toBeTruthy();
    expect(exported.json.data.calorieRecommendations).toHaveLength(1);
    expect(exported.json.data.calorieRecommendations[0]).toMatchObject({
      dayId: todayDay.id,
      mealDescription: 'Pizza Salami',
      mealKcal: 1000,
      recommendationText: BACKUP_TEXT,
    });
    expectIsoTimestamp(exported.json.data.calorieRecommendations[0].createdAt);
    expectIsoTimestamp(exported.json.data.calorieRecommendations[0].updatedAt);
    expect(exported.text).not.toContain(tokenA);
    expect(exported.text).not.toContain('apiToken');
    expect(exported.text).not.toContain('api_token');

    // Mutate local state: switch off, new token/model and meal removed.
    const switchInput = page.getByTestId('recommendation-enabled-switch');
    await expect(switchInput).toBeChecked();
    await switchInput.click();
    await expect(switchInput).not.toBeChecked();
    const tokenB = 'hf_local_token_B_preserved';
    await configureAi(page, {
      token: tokenB,
      model: 'model-B-local',
      navigateToSettings: false,
    });
    await navigate(page, 'today');
    await deleteFoodEntry(page, 'Pizza Salami');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    // Set stub to abort so any unexpected request is observable.
    stub.abort();
    await openSettings(page);
    await selectBackupFile(page, {
      name: 'recommendation-backup.json',
      content: exported.text,
    });
    await confirmImportAndReload(page);
    await expect(page.getByTestId('food-list')).toContainText('Pizza Salami');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(BACKUP_TEXT);
    await flushUi(page);
    expect(stub.requests).toHaveLength(1);

    await openSettings(page);
    await expect(page.getByTestId('recommendation-enabled-switch')).toBeChecked();
    await expect(page.getByTestId('inference-base-url')).toHaveValue(
      aiBaseUrl(page),
    );
    await expect(page.getByTestId('inference-model')).toHaveValue(modelA);
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'Token gespeichert – leer lassen zum Beibehalten',
    );
    await expect(page.getByTestId('inference-status')).toHaveText('KI ist konfiguriert.');

    // New recommendation request uses the preserved token and restored model.
    stub.respondContent(
      JSON.stringify({ recommendation: 'Nach Import neu erzeugte Empfehlung.' }),
    );
    await navigate(page, 'today');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(BACKUP_TEXT);
    await editFoodEntry(page, { matchText: 'Pizza Salami', kcal: 1200 });
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(
      'Nach Import neu erzeugte Empfehlung.',
    );
    await flushUi(page);
    expect(stub.requests).toHaveLength(2);
    expect(stub.requests[1].headers.authorization).toBe(`Bearer ${tokenB}`);
    expect(stub.requests[1].body.model).toBe(modelA);
    expect(stub.requests[1].body.messages[1].content).toBe(
      'Mahlzeit: „Pizza Salami“ (1200 kcal)',
    );

    for (const secret of [tokenA, tokenB]) {
      expect(await tokenLeakReport(page, secret)).toEqual({
        dom: false,
        text: false,
        storage: false,
        cookie: false,
        cacheLeaks: [],
      });
    }
    expect(diagnostics.consoleText()).not.toContain(tokenA);
    expect(diagnostics.consoleText()).not.toContain(tokenB);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-5/NFR-2: legacy schema 2 import resets switch Off, clears cached recommendations, restores v2 data and preserves token', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondContent(
      JSON.stringify({ recommendation: 'Empfehlung vor Legacy-Import.' }),
    );
    const token = 'hf_legacy_token_kept';
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page, { token, model: 'legacy-old-model' });
    await enableRecommendation(page);
    await navigate(page, 'today');
    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(
      'Empfehlung vor Legacy-Import.',
    );

    await openSettings(page);
    await expect(page.getByTestId('recommendation-enabled-switch')).toBeChecked();
    const legacy = createLegacySchema2Backup();
    await selectBackupFile(page, { name: 'legacy-v2.json', content: legacy });
    await expect(page.getByTestId('data-import-confirmation')).toBeVisible();
    await expect(page.getByTestId('data-import-summary')).toHaveText(
      FULL_BACKUP_SUMMARY,
    );
    await confirmImportAndReload(page);

    await expect(page.getByTestId('food-list')).toContainText('Backup Frühstück');
    await expect(page.getByTestId('food-list')).not.toContainText('Pizza Salami');
    await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);

    await openSettings(page);
    await expect(page.getByTestId('recommendation-enabled-switch')).not.toBeChecked();
    await expect(page.getByTestId('inference-base-url')).toHaveValue(
      BACKUP_AI_BASE_URL,
    );
    await expect(page.getByTestId('inference-model')).toHaveValue('backup-model');
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'Token gespeichert – leer lassen zum Beibehalten',
    );
    await expect(page.getByTestId('inference-status')).toHaveText('KI ist konfiguriert.');

    const exported = await downloadBackup(page);
    expect(exported.json.schemaVersion).toBe(3);
    expect(exported.json.data.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: legacy.exportedAt,
    });
    expect(exported.json.data.calorieRecommendations).toEqual([]);
    expect(exported.json.data.foodEntries.map((entry) => entry.description)).toEqual(
      expect.arrayContaining(['Backup Abendessen', 'Backup Frühstück']),
    );
    expect(exported.text).not.toContain(token);
    expect(exported.text).not.toContain('Pizza Salami');

    await openPastDay(page, '2026-05-14');
    await expect(page.getByTestId('past-food-list')).toContainText('Backup Abendessen');
    await expect(page.getByTestId('calorie-suggestion')).toHaveCount(0);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/NFR-1: recommendation request sends only meal data, token never leaks and HTML in generated text renders literally', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const payload =
      '<img src=x onerror="window.__xss=1"> Pizza Salami halbieren spart 250 kcal.';
    stub.respondContent(JSON.stringify({ recommendation: payload }));
    const token = 'hf_recommendation_security_97531';
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 300 });
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Pizza Salami',
      kcal: 1000,
    });
    await configureAi(page, { token, model: 'secure-model' });
    await enableRecommendation(page);
    await navigate(page, 'today');

    await expect(page.getByTestId('calorie-suggestion-text')).toHaveText(payload);
    await expect(
      page.locator('img:not([data-testid="chat-photo-image"])'),
    ).toHaveCount(0);
    expect(await page.evaluate(() => window.__xss ?? null)).toBeNull();
    expect(stub.requests).toHaveLength(1);
    const request = stub.requests[0];
    expect(request.headers.authorization).toBe(`Bearer ${token}`);
    expect(request.bodyText).not.toContain(token);
    expect(request.body.messages).toHaveLength(2);
    expect(request.body.messages[1]).toEqual({
      role: 'user',
      content: 'Mahlzeit: „Pizza Salami“ (1000 kcal)',
    });
    expect(request.bodyText).not.toContain('Apfel');
    expect(request.bodyText).not.toContain('300 kcal');
    for (const privateValue of ['male', '180', '80', '1780', 'Tagesbudget']) {
      expect(request.bodyText).not.toContain(privateValue);
    }

    expect(await tokenLeakReport(page, token)).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
    const appOrigin = new URL(page.url()).origin;
    for (const recorded of diagnostics.requests) {
      expect(new URL(recorded.url).origin).toBe(appOrigin);
    }
    expect(diagnostics.consoleText()).not.toContain(token);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });
});
