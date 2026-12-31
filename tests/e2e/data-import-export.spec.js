import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  PROFILE_MALE,
  TEST_AI_MODEL,
  addManualTodayEntry,
  addPastEntry,
  aiBaseUrl,
  configureAi,
  getCspViolations,
  gotoChatReady,
  horizontalOverflow,
  installAiStub,
  installDiagnostics,
  installExternalAiStub,
  navigate,
  openApp,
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
  BACKUP_AI_BASE_URL,
  createProfilelessBackup,
  createValidBackup,
  downloadBackup,
  selectBackupFile,
  selectSyntheticFile,
  tokenLeakReport,
} from '../helpers/backup.js';
import { readRepoText } from '../helpers/repo.js';

const TOKEN_NOTE =
  'Der API-Token wird aus Sicherheitsgründen nicht exportiert. Beim Import bleibt der aktuell gespeicherte Token erhalten, während Basis-URL und Modell aus der Sicherung übernommen werden. Auf einem anderen Gerät musst du den Token in den Einstellungen erneut eingeben.';
const CONFIRMATION_WARNING =
  'Alle vorhandenen Daten werden durch die Sicherung ersetzt. Der aktuelle API-Token bleibt erhalten.';
const EXPORT_STATUS = 'Sicherung wurde exportiert.';
const FULL_BACKUP_SUMMARY =
  'Profil: vorhanden · Tage: 2 · Essenseinträge: 2 · Bewegungseinträge: 1 · Chat-Nachrichten: 4 · Chat-Durchläufe: 2 · Vorschläge: 1 · Vorschlagseinträge: 2';
const PROFILELESS_SUMMARY =
  'Profil: keines · Tage: 0 · Essenseinträge: 0 · Bewegungseinträge: 0 · Chat-Nachrichten: 0 · Chat-Durchläufe: 0 · Vorschläge: 0 · Vorschlagseinträge: 0';

const ERROR_MESSAGES = {
  FILE_TYPE: 'Bitte wähle eine JSON-Datei (.json) aus.',
  TOO_LARGE: 'Die ausgewählte Datei ist zu groß für den Import.',
  READ_FAILED: 'Die ausgewählte Datei konnte nicht gelesen werden.',
  JSON: 'Die ausgewählte Datei ist keine gültige JSON-Datei.',
  UNSUPPORTED:
    'Diese Sicherungsdatei wird von dieser App-Version nicht unterstützt.',
  INVALID:
    'Die Sicherungsdatei ist ungültig oder beschädigt. Es wurden keine Daten verändert.',
  IMPORT_FAILED:
    'Der Import ist fehlgeschlagen. Deine vorhandenen Daten wurden nicht verändert.',
  FLUSH_FAILED:
    'Die Daten wurden importiert, konnten aber nicht sicher gespeichert werden. Beim Neuladen der Seite gehen sie möglicherweise verloren. Die Seite wird nicht automatisch neu geladen.',
  EXPORT_FAILED: 'Der Export ist fehlgeschlagen. Bitte versuche es erneut.',
};

function expectIsoTimestamp(value) {
  expect(typeof value).toBe('string');
  expect(new Date(value).toISOString()).toBe(value);
}

function mutatedBackup(mutate) {
  const backup = createValidBackup();
  mutate(backup);
  return backup;
}

function assertOnlyAppOriginRequests(diagnostics, appOrigin, allowedOrigins = []) {
  const allowed = new Set([appOrigin, ...allowedOrigins]);
  for (const request of diagnostics.requests) {
    expect(allowed.has(new URL(request.url).origin), `unerwarteter Request: ${request.url}`).toBe(
      true,
    );
  }
}

async function openDataSection(page) {
  await openSettings(page);
  await expect(page.getByTestId('data-section')).toBeVisible();
}

async function setupDeviceWithAi(page, options = {}) {
  const { baseUrl, token = 'token-A', model = 'model-A', navigateToSettings = true } = options;
  await startAppWithProfile(page, PROFILE_MALE);
  await addManualTodayEntry(page, {
    kind: 'food',
    description: 'Alt Apfel',
    kcal: 111,
  });
  if (navigateToSettings) {
    await openSettings(page);
    await configureAi(page, { baseUrl, token, model, navigateToSettings: false });
  } else {
    await configureAi(page, { baseUrl, token, model, navigateToSettings: true });
  }
}

async function selectValidBackup(page, backup, name = 'backup.json') {
  await selectBackupFile(page, { name, content: backup });
  await expect(page.getByTestId('data-import-confirmation')).toBeVisible();
}

async function confirmAndWaitForReload(page) {
  const loadPromise = page.waitForEvent('load');
  await page.getByTestId('data-import-confirm').click();
  await loadPromise;
  await expect(page.getByTestId('startup-error')).toHaveCount(0);
  await expect(page.getByTestId('today-view')).toBeVisible();
}

async function seriousViolations(page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
    }));
}

async function activeTestId(page) {
  return page.evaluate(() => document.activeElement?.dataset?.testid ?? null);
}

async function installFlushFailureHarness(page) {
  // Injects a controllable post-commit flush failure into the vendored PGlite
  // class for this page only, without touching production files.
  await page.route('**/vendor/pglite/index.js', async (route) => {
    const response = await route.fetch();
    const original = await response.text();
    const patch = `
;const __e2eOriginalSyncToFs = y.prototype.syncToFs;
y.prototype.syncToFs = function __e2eSyncToFs(...args) {
  if (globalThis.__failBackupFlush && !this.isInTransaction()) {
    globalThis.__failBackupFlush = false;
    return Promise.reject(new Error('simulierter Flush-Fehler mit internem Detail token-flush-secret'));
  }
  return __e2eOriginalSyncToFs.apply(this, args);
};
`;
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'content-type': 'text/javascript; charset=utf-8' },
      body: `${original}\n${patch}`,
    });
  });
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

test.describe('Daten exportieren und importieren', () => {
  test('FR-1/NFR-3/NFR-4/NFR-5: Daten section works offline without profile and exports an empty versioned backup', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });

    await openApp(page);
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await waitForServiceWorker(page);
    await openDataSection(page);

    // Other settings sections remain composed alongside Daten.
    await expect(page.getByTestId('inference-settings-form')).toBeVisible();
    await expect(page.getByTestId('app-cache-section')).toBeVisible();

    const section = page.getByTestId('data-section');
    await expect(section.locator('h2')).toHaveText('Daten');
    await expect(section).toContainText(
      'Hier kannst du alle lokal gespeicherten Daten als Sicherung exportieren oder eine Sicherung wiederherstellen.',
    );
    await expect(page.getByTestId('data-token-note')).toHaveText(TOKEN_NOTE);
    const exportButton = page.getByTestId('data-export');
    await expect(exportButton).toHaveText('Daten exportieren');
    await expect(exportButton).toBeEnabled();
    await expect(page.getByTestId('data-export-status')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('data-export-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('data-import-status')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('data-import-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('data-import-confirmation')).toBeHidden();
    await expect(page.getByLabel('Daten importieren')).toHaveCount(1);

    const fileInput = page.getByTestId('data-import-file');
    await expect(fileInput).toHaveAttribute('type', 'file');
    await expect(fileInput).toHaveAttribute('accept', '.json,application/json');
    await expect(fileInput).toHaveAttribute('aria-describedby', 'data-import-file-hint');
    await expect(page.locator('#data-import-file-hint')).toHaveText(
      'Backup-Datei (.json) auswählen',
    );

    await setOffline(context, page, true);
    const requestsBefore = diagnostics.requests.length;
    const started = Date.now();
    const result = await downloadBackup(page);
    const duration = Date.now() - started;

    expect(duration).toBeLessThan(2000);
    expect(result.filename).toMatch(/^smarter-eat-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(result.filename).toBe('smarter-eat-backup-2026-05-15.json');
    expect(result.json.format).toBe('smarter-eat-backup');
    expect(result.json.formatVersion).toBe(1);
    expect(result.json.schemaVersion).toBe(3);
    expectIsoTimestamp(result.json.exportedAt);
    expect(result.json.exportedAt.startsWith('2026-05-15')).toBe(true);
    expect(result.json.data.profile).toBeNull();
    for (const key of [
      'days',
      'foodEntries',
      'movementEntries',
      'chatMessages',
      'chatTurns',
      'foodProposals',
      'proposalItems',
    ]) {
      expect(result.json.data[key]).toEqual([]);
    }
    expect(result.json.data.inferenceConfig.baseUrl).toBe(
      'https://router.huggingface.co/v1',
    );
    expect(result.json.data.inferenceConfig.model).toBe('');
    expectIsoTimestamp(result.json.data.inferenceConfig.updatedAt);
    expect(result.json.data.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: expect.any(String),
    });
    expectIsoTimestamp(result.json.data.appSettings.updatedAt);
    expect(result.json.data.calorieRecommendations).toEqual([]);
    expect(result.text).not.toContain('api_token');
    expect(result.text).not.toContain('apiToken');
    expect(result.text).not.toContain('schema_migration');

    await expect(page.getByTestId('data-export-status')).toHaveText(EXPORT_STATUS);
    await expect(page.getByTestId('data-export-error')).toHaveText('');
    expect(diagnostics.requests.length).toBe(requestsBefore);

    expect(dialogs).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
    assertOnlyAppOriginRequests(diagnostics, new URL(page.url()).origin);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-1/NFR-2/NFR-4: export failure shows a German alert, makes no download and re-enables the action', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    let dialogs = 0;
    let downloads = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });
    page.on('download', () => {
      downloads += 1;
    });

    await startAppWithProfile(page, PROFILE_MALE);
    await openDataSection(page);
    await page.evaluate(() => {
      window.__originalCreateObjectURL = URL.createObjectURL;
      URL.createObjectURL = () => {
        throw new Error('Blob URL Fehler mit internem Detail');
      };
    });
    await page.getByTestId('data-export').click();
    await expect(page.getByTestId('data-export-error')).toHaveText(
      'Der Vorgang ist fehlgeschlagen. Bitte versuche es erneut.',
    );
    await expect(page.getByTestId('data-export-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('data-export-error')).not.toContainText(
      'Blob URL Fehler',
    );
    await expect(page.getByTestId('data-export-status')).toHaveText('');
    await expect(page.getByTestId('data-export')).toBeEnabled();
    expect(downloads).toBe(0);

    await page.evaluate(() => {
      URL.createObjectURL = window.__originalCreateObjectURL;
    });
    const recovered = await downloadBackup(page);
    expect(recovered.json.format).toBe('smarter-eat-backup');
    await expect(page.getByTestId('data-export-error')).toHaveText('');
    await expect(page.getByTestId('data-export-status')).toHaveText(EXPORT_STATUS);
    await expect(page.getByTestId('data-export')).toBeEnabled();
    expect(dialogs).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-1/FR-4/NFR-1/NFR-5: export contains complete ordered data, correct envelope contract, no token and no network', async ({
    page,
  }) => {
    const token = 'hf_export_e2e_secret_98765';
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });

    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, { kind: 'food', description: 'Apfel', kcal: 80 });
    await addManualTodayEntry(page, {
      kind: 'movement',
      description: 'Radfahren',
      kcal: 120,
    });
    await openPastDay(page, '2026-05-14');
    await addPastEntry(page, { kind: 'food', description: 'Suppe', kcal: 320 });

    await openSettings(page);
    await page.getByTestId('inference-base-url').fill(aiBaseUrl(page));
    await page.getByTestId('inference-token').fill(token);
    await page.getByTestId('inference-model').fill(TEST_AI_MODEL);
    await page.getByTestId('inference-save').click();
    await expect(page.getByTestId('inference-status')).toHaveText(
      'Gespeichert. KI ist konfiguriert.',
    );

    await navigate(page, 'today');
    await gotoChatReady(page);
    await sendChatMessage(page, 'Erster Vorschlag');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await page.getByTestId('proposal-confirm').click();
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);

    await sendChatMessage(page, 'Zweiter Vorschlag');
    await waitForChatMessages(page, 4);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await page.getByTestId('proposal-discard').click();
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);

    await sendChatMessage(page, 'Dritter Vorschlag');
    await waitForChatMessages(page, 6);
    await expect(page.getByTestId('proposal-review')).toBeVisible();

    await waitForServiceWorker(page);
    await openDataSection(page);
    const requestsBefore = diagnostics.requests.length;
    const started = Date.now();
    const result = await downloadBackup(page);
    const duration = Date.now() - started;

    expect(duration).toBeLessThan(2000);
    expect(result.filename).toBe('smarter-eat-backup-2026-05-15.json');
    const envelope = result.json;
    expect(Object.keys(envelope).sort()).toEqual([
      'data',
      'exportedAt',
      'format',
      'formatVersion',
      'schemaVersion',
    ]);
    expect(envelope.format).toBe('smarter-eat-backup');
    expect(envelope.formatVersion).toBe(1);
    expect(envelope.schemaVersion).toBe(3);
    expectIsoTimestamp(envelope.exportedAt);
    expect(Object.keys(envelope.data).sort()).toEqual([
      'appSettings',
      'calorieRecommendations',
      'chatMessages',
      'chatTurns',
      'days',
      'foodEntries',
      'foodProposals',
      'inferenceConfig',
      'movementEntries',
      'profile',
      'proposalItems',
    ]);
    expect(envelope.data.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: expect.any(String),
    });
    expectIsoTimestamp(envelope.data.appSettings.updatedAt);
    expect(envelope.data.calorieRecommendations).toEqual([]);

    const { data } = envelope;
    expect(data.profile).toMatchObject({
      sex: 'male',
      ageYears: 30,
      heightCm: 180,
      weightKg: 80,
      goalOffsetKcal: null,
    });
    expect(Object.keys(data.profile).sort()).toEqual([
      'ageYears',
      'goalOffsetKcal',
      'heightCm',
      'sex',
      'updatedAt',
      'weightKg',
    ]);
    expectIsoTimestamp(data.profile.updatedAt);

    expect(data.days).toHaveLength(2);
    expect(data.days.map((day) => day.id)).toEqual(
      [...data.days.map((day) => day.id)].sort((a, b) => a - b),
    );
    expect(data.days.map((day) => day.dayDate).sort()).toEqual([
      '2026-05-14',
      '2026-05-15',
    ]);
    for (const day of data.days) {
      expect(day.profileId).toBe(1);
      expect(day.snapshotSex).toBe('male');
      expect(day.snapshotAgeYears).toBe(30);
      expect(day.snapshotHeightCm).toBe(180);
      expect(day.snapshotWeightKg).toBe(80);
      expect(day.restingEnergyKcal).toBe(1780);
      expectIsoTimestamp(day.createdAt);
      expectIsoTimestamp(day.updatedAt);
    }

    expect(data.foodEntries).toHaveLength(3);
    expect(data.foodEntries.map((entry) => entry.id)).toEqual(
      [...data.foodEntries.map((entry) => entry.id)].sort((a, b) => a - b),
    );
    expect(
      data.foodEntries.map((entry) => ({
        description: entry.description,
        kcal: entry.kcal,
        source: entry.source,
      })),
    ).toEqual(
      expect.arrayContaining([
        { description: 'Apfel', kcal: 80, source: 'manual' },
        { description: 'Suppe', kcal: 320, source: 'manual' },
        { description: 'Haferflocken mit Milch', kcal: 350, source: 'ai' },
      ]),
    );
    for (const entry of data.foodEntries) {
      expectIsoTimestamp(entry.createdAt);
      expectIsoTimestamp(entry.updatedAt);
    }

    expect(data.movementEntries).toHaveLength(2);
    expect(data.movementEntries.map((entry) => entry.id)).toEqual(
      [...data.movementEntries.map((entry) => entry.id)].sort((a, b) => a - b),
    );
    expect(
      data.movementEntries.map((entry) => ({
        description: entry.description,
        kcal: entry.kcal,
        source: entry.source,
      })),
    ).toEqual(
      expect.arrayContaining([
        { description: 'Radfahren', kcal: 120, source: 'manual' },
        { description: '30 Minuten Joggen', kcal: 300, source: 'ai' },
      ]),
    );

    expect(data.chatMessages).toHaveLength(6);
    expect(data.chatMessages.map((message) => message.id)).toEqual(
      [...data.chatMessages.map((message) => message.id)].sort((a, b) => a - b),
    );
    expect(data.chatMessages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    for (const message of data.chatMessages) {
      expectIsoTimestamp(message.createdAt);
    }
    const messageIds = new Set(data.chatMessages.map((message) => message.id));
    expect(data.chatMessages[1].content).toContain('Ich habe deine Mahlzeit');

    expect(data.chatTurns).toHaveLength(3);
    expect(data.chatTurns.map((turn) => turn.id)).toEqual(
      [...data.chatTurns.map((turn) => turn.id)].sort((a, b) => a - b),
    );
    for (const turn of data.chatTurns) {
      expect(turn.targetDate).toBe('2026-05-15');
      expect(turn.status).toBe('answered');
      expect(turn.errorKind).toBeNull();
      expect(turn.errorStatus).toBeNull();
      expect(messageIds.has(turn.userMessageId)).toBe(true);
      expect(messageIds.has(turn.assistantMessageId)).toBe(true);
      expectIsoTimestamp(turn.createdAt);
      expectIsoTimestamp(turn.updatedAt);
    }
    const turnIds = new Set(data.chatTurns.map((turn) => turn.id));

    expect(data.foodProposals).toHaveLength(3);
    expect(data.foodProposals.map((proposal) => proposal.id)).toEqual(
      [...data.foodProposals.map((proposal) => proposal.id)].sort((a, b) => a - b),
    );
    expect(data.foodProposals.map((proposal) => proposal.status)).toEqual([
      'confirmed',
      'discarded',
      'pending',
    ]);
    expect(data.foodProposals.map((proposal) => turnIds.has(proposal.turnId))).toEqual([
      true,
      true,
      true,
    ]);
    expect(data.foodProposals[0].resolvedAt).not.toBeNull();
    expect(data.foodProposals[1].resolvedAt).not.toBeNull();
    expect(data.foodProposals[2].resolvedAt).toBeNull();
    for (const proposal of data.foodProposals) {
      expectIsoTimestamp(proposal.createdAt);
    }

    expect(data.proposalItems).toHaveLength(6);
    const proposalIds = new Set(data.foodProposals.map((proposal) => proposal.id));
    for (const item of data.proposalItems) {
      expect(proposalIds.has(item.proposalId)).toBe(true);
      expect(['food', 'movement']).toContain(item.kind);
      expect(item.kcal === 350 || item.kcal === 300).toBe(true);
    }
    for (const proposal of data.foodProposals) {
      const items = data.proposalItems.filter((item) => item.proposalId === proposal.id);
      expect(items.map((item) => item.position)).toEqual([0, 1]);
      expect(items.map((item) => item.description)).toEqual([
        'Haferflocken mit Milch',
        '30 Minuten Joggen',
      ]);
    }
    const orderedItems = [...data.proposalItems].sort(
      (left, right) =>
        left.proposalId - right.proposalId || left.position - right.position,
    );
    expect(data.proposalItems).toEqual(orderedItems);

    expect(data.inferenceConfig).toEqual({
      baseUrl: aiBaseUrl(page),
      model: TEST_AI_MODEL,
      updatedAt: expect.any(String),
    });
    expect(Object.keys(data.inferenceConfig).sort()).toEqual([
      'baseUrl',
      'model',
      'updatedAt',
    ]);
    expectIsoTimestamp(data.inferenceConfig.updatedAt);
    expect(result.text).not.toContain(token);
    expect(result.text).not.toContain('api_token');
    expect(result.text).not.toContain('apiToken');
    expect(result.text).not.toContain('schema_migration');

    await expect(page.getByTestId('data-export-status')).toHaveText(EXPORT_STATUS);
    await expect(page.getByTestId('data-export-error')).toHaveText('');
    expect(diagnostics.requests.length).toBe(requestsBefore);
    expect(dialogs).toBe(0);
    assertOnlyAppOriginRequests(diagnostics, new URL(page.url()).origin);
    expect(await tokenLeakReport(page, token)).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
    expect(diagnostics.consoleText()).not.toContain(token);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-2/NFR-2/NFR-4: valid file shows inline confirmation; cancel/reselect leaves data untouched and allows retry', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });
    await setupDeviceWithAi(page, { token: 'token-A', model: 'model-A' });
    const backup = createValidBackup();
    await page.evaluate(() => {
      window.__importNoReload = 'alive';
    });

    await selectValidBackup(page, backup, 'backup-b.json');
    const fileInput = page.getByTestId('data-import-file');
    const confirmation = page.getByTestId('data-import-confirmation');
    await expect(page.locator('#data-import-confirmation-heading')).toHaveText(
      'Import bestätigen',
    );
    await expect(confirmation).toContainText(CONFIRMATION_WARNING);
    await expect(page.getByTestId('data-import-summary')).toHaveText(FULL_BACKUP_SUMMARY);
    await expect(page.getByTestId('data-import-confirm')).toHaveText('Import bestätigen');
    await expect(page.getByTestId('data-import-cancel')).toHaveText('Abbrechen');
    await expect(page.locator('#data-import-confirmation-heading')).toBeFocused();
    await expect(page.getByTestId('data-import-error')).toHaveText('');
    await expect(page.getByTestId('data-import-status')).toHaveText('');
    expect(await page.evaluate(() => window.__importNoReload)).toBe('alive');
    expect(dialogs).toBe(0);

    await page.getByTestId('data-import-cancel').click();
    await expect(confirmation).toBeHidden();
    await expect(page.getByTestId('data-import-summary')).toHaveCount(0);
    await expect(page.getByTestId('data-import-error')).toHaveText('');
    await expect(page.getByTestId('data-import-status')).toHaveText('');
    await expect(fileInput).toBeFocused();
    await expect(fileInput).toHaveValue('');
    expect(await fileInput.evaluate((element) => element.files.length)).toBe(0);
    expect(await page.evaluate(() => window.__importNoReload)).toBe('alive');

    // Existing data is unchanged after cancel.
    await navigate(page, 'today');
    await expect(page.getByTestId('food-list')).toContainText('Alt Apfel');
    await expect(page.getByTestId('intake')).toHaveText('111 kcal');
    expect(await page.evaluate(() => window.__importNoReload)).toBe('alive');

    // Re-selecting the same file after cancel works.
    await openDataSection(page);
    await selectValidBackup(page, backup, 'backup-b.json');
    await expect(page.getByTestId('data-import-summary')).toHaveText(FULL_BACKUP_SUMMARY);
    expect(await page.evaluate(() => window.__importNoReload)).toBe('alive');
    await page.getByTestId('data-import-cancel').click();
    await expect(confirmation).toBeHidden();

    expect(dialogs).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-3/NFR-2/NFR-4/NFR-5: confirming replaces all data, preserves token, reloads and restores all views and IDs', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });
    await setupDeviceWithAi(page, { token: 'token-A', model: 'model-A' });
    const backup = createValidBackup();
    await selectValidBackup(page, backup, 'backup-b.json');

    const started = Date.now();
    const loadPromise = page.waitForEvent('load');
    const disabledDuringConfirm = await page.evaluate(() => {
      const confirm = document.querySelector('[data-testid="data-import-confirm"]');
      confirm.click();
      return {
        confirm: confirm.disabled,
        cancel: document.querySelector('[data-testid="data-import-cancel"]').disabled,
        exportButton: document.querySelector('[data-testid="data-export"]').disabled,
        fileInput: document.querySelector('[data-testid="data-import-file"]').disabled,
      };
    });
    expect(disabledDuringConfirm).toEqual({
      confirm: true,
      cancel: true,
      exportButton: true,
      fileInput: true,
    });
    await loadPromise;
    await expect(page.getByTestId('startup-error')).toHaveCount(0);
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('profile-gate')).toBeHidden();
    const reloadAndRenderDuration = Date.now() - started;
    expect(reloadAndRenderDuration).toBeLessThan(5000);

    // Today reflects backup B; data from A is gone.
    await expect(page.getByTestId('today-date')).toHaveText('15.05.2026');
    await expect(page.getByTestId('resting-energy')).toHaveText('1320 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveText('-200 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Backup Frühstück');
    await expect(page.getByTestId('food-list')).not.toContainText('Alt Apfel');
    await expect(page.getByTestId('movement-list')).toContainText('Backup Joggen');
    await expect(page.getByTestId('intake')).toHaveText('280 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('300 kcal');

    // Chat messages and pending proposal restored.
    await expect(page.getByTestId('chat-view')).toBeVisible();
    await waitForChatMessages(page, 4);
    await expect(page.getByTestId('chat-message').first()).toContainText('Backup Frage');
    await expect(page.getByTestId('chat-message').nth(2)).toContainText('Backup Vorschlag');
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    // Proposal item descriptions are editable inputs; assert their values, not row text.
    await expect(
      page
        .getByTestId('proposal-item')
        .first()
        .getByTestId('proposal-item-description'),
    ).toHaveValue('Backup Haferflocken');
    await expect(
      page.getByTestId('proposal-item').nth(1).getByTestId('proposal-item-description'),
    ).toHaveValue('Backup Spaziergang');

    // History restores past day with fixed snapshot (goalOffset null -> budget 1320).
    await navigate(page, 'history');
    const historyLink = page.getByTestId('history-day-link');
    await expect(historyLink).toHaveCount(1);
    await expect(historyLink).toHaveAttribute('data-date', '2026-05-14');
    await expect(historyLink).toContainText('Aufnahme: 420 kcal');
    await expect(historyLink).toContainText('Tagesbudget: 1320 kcal');
    await openPastDay(page, '2026-05-14');
    await expect(page.getByTestId('past-food-list')).toContainText('Backup Abendessen');
    await expect(page.getByTestId('movement-total')).toHaveText('0 kcal');

    // Profile restored from backup B.
    await openProfileEdit(page);
    await expect(page.getByTestId('profile-sex')).toHaveValue('female');
    await expect(page.getByTestId('profile-age')).toHaveValue('30');
    await expect(page.getByTestId('profile-height')).toHaveValue('165');
    await expect(page.getByTestId('profile-weight')).toHaveValue('60');
    await expect(page.getByTestId('profile-goal-offset')).toHaveValue('-200');
    await expect(page.getByTestId('profile-bmr')).toHaveText('Grundumsatz: 1320 kcal');

    // Inference config baseUrl/model restored, token A preserved.
    await openSettings(page);
    await expect(page.getByTestId('inference-base-url')).toHaveValue(BACKUP_AI_BASE_URL);
    await expect(page.getByTestId('inference-model')).toHaveValue('backup-model');
    await expect(page.getByTestId('inference-token')).toHaveValue('');
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'Token gespeichert – leer lassen zum Beibehalten',
    );
    await expect(page.getByTestId('inference-status')).toHaveText('KI ist konfiguriert.');
    await expect(page.getByTestId('data-token-note')).toHaveText(TOKEN_NOTE);

    // New rows after reload receive IDs above imported maxima (sequence reset);
    // imported food ids 2 and 3 would collide with an unreset sequence next=2.
    await navigate(page, 'history');
    await openPastDay(page, '2026-05-14');
    await addPastEntry(page, {
      kind: 'food',
      description: 'Neuer Eintrag nach Import',
      kcal: 50,
    });
    await expect(page.getByTestId('past-food-list')).toContainText(
      'Neuer Eintrag nach Import',
    );
    await expect(page.getByTestId('past-food-list')).toContainText('Backup Abendessen');

    expect(dialogs).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(diagnostics.consoleText()).not.toContain('token-A');
    expect(await tokenLeakReport(page, 'token-A')).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
  });

  test('FR-3/NFR-1: token preservation and token-free portability across three browser contexts', async ({
    page,
    browser,
    baseURL,
  }) => {
    const tokenA = 'token-A-cross-device-secret';
    const diagnosticsA = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Geraet A Eintrag',
      kcal: 222,
    });
    await openSettings(page);
    await configureAi(page, {
      baseUrl: BACKUP_AI_BASE_URL,
      token: tokenA,
      model: 'model-A',
      navigateToSettings: false,
    });
    await expect(page.getByTestId('data-section')).toBeVisible();
    const exported = await downloadBackup(page);
    expect(exported.text).not.toContain(tokenA);
    expect(exported.text).not.toContain('api_token');
    expect(exported.json.data.inferenceConfig).toEqual({
      baseUrl: BACKUP_AI_BASE_URL,
      model: 'model-A',
      updatedAt: expect.any(String),
    });
    expect(exported.json.data.foodEntries.map((entry) => entry.description)).toContain(
      'Geraet A Eintrag',
    );
    expect(await tokenLeakReport(page, tokenA)).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
    expect(diagnosticsA.consoleText()).not.toContain(tokenA);
    expect(diagnosticsA.pageErrors).toEqual([]);

    // Device B: fresh context without token imports A's backup -> baseUrl/model restored, token empty.
    const contextB = await browser.newContext({
      baseURL,
      locale: 'de-DE',
      timezoneId: 'UTC',
      serviceWorkers: 'allow',
    });
    try {
      const pageB = await contextB.newPage();
      await openApp(pageB);
      await expect(pageB.getByTestId('profile-gate')).toBeVisible();
      await openDataSection(pageB);
      await expect(pageB.getByTestId('data-token-note')).toHaveText(TOKEN_NOTE);
      await selectValidBackup(pageB, exported.text, 'device-a-backup.json');
      await confirmAndWaitForReload(pageB);
      await expect(pageB.getByTestId('profile-gate')).toBeHidden();
      await expect(pageB.getByTestId('food-list')).toContainText('Geraet A Eintrag');
      await openSettings(pageB);
      await expect(pageB.getByTestId('inference-base-url')).toHaveValue(BACKUP_AI_BASE_URL);
      await expect(pageB.getByTestId('inference-model')).toHaveValue('model-A');
      await expect(pageB.getByTestId('inference-token')).toHaveValue('');
      await expect(pageB.getByTestId('inference-token')).toHaveAttribute(
        'placeholder',
        'API-Token',
      );
      await expect(pageB.getByTestId('inference-status')).toHaveText(
        'KI ist nicht konfiguriert.',
      );

      await pageB.getByTestId('inference-token').fill('token-B-manual');
      await pageB.getByTestId('inference-save').click();
      await expect(pageB.getByTestId('inference-status')).toHaveText(
        'Gespeichert. KI ist konfiguriert.',
      );
      await expect(pageB.getByTestId('inference-token')).toHaveAttribute(
        'placeholder',
        'Token gespeichert – leer lassen zum Beibehalten',
      );
    } finally {
      await contextB.close();
    }

    // Device C: existing token survives import; base URL/model come from backup.
    const contextC = await browser.newContext({
      baseURL,
      locale: 'de-DE',
      timezoneId: 'UTC',
      serviceWorkers: 'allow',
    });
    try {
      const pageC = await contextC.newPage();
      const diagnosticsC = await installDiagnostics(pageC);
      await startAppWithProfile(pageC, PROFILE_MALE);
      await openSettings(pageC);
      await configureAi(pageC, {
        baseUrl: 'https://device-c.example.test/v1',
        token: 'token-C-kept',
        model: 'model-C',
        navigateToSettings: false,
      });
      await expect(pageC.getByTestId('data-section')).toBeVisible();
      await selectValidBackup(pageC, exported.text, 'device-a-backup.json');
      await confirmAndWaitForReload(pageC);
      await expect(pageC.getByTestId('food-list')).toContainText('Geraet A Eintrag');
      await openSettings(pageC);
      await expect(pageC.getByTestId('inference-base-url')).toHaveValue(BACKUP_AI_BASE_URL);
      await expect(pageC.getByTestId('inference-model')).toHaveValue('model-A');
      await expect(pageC.getByTestId('inference-token')).toHaveValue('');
      await expect(pageC.getByTestId('inference-token')).toHaveAttribute(
        'placeholder',
        'Token gespeichert – leer lassen zum Beibehalten',
      );
      await expect(pageC.getByTestId('inference-status')).toHaveText('KI ist konfiguriert.');

      const externalStub = await installExternalAiStub(pageC, {
        origin: 'https://ai.example.test',
      });
      await gotoChatReady(pageC);
      await sendChatMessage(pageC, 'Token bleibt erhalten');
      await waitForChatMessages(pageC, 2);
      expect(externalStub.requests).toHaveLength(1);
      expect(externalStub.requests[0].url).toBe(
        'https://ai.example.test/v1/chat/completions',
      );
      expect(externalStub.requests[0].headers.authorization).toBe('Bearer token-C-kept');
      expect(externalStub.requests[0].body.model).toBe('model-A');
      expect(externalStub.requests[0].bodyText).not.toContain('token-C-kept');
      expect(await tokenLeakReport(pageC, 'token-C-kept')).toEqual({
        dom: false,
        text: false,
        storage: false,
        cookie: false,
        cacheLeaks: [],
      });
      expect(diagnosticsC.consoleText()).not.toContain('token-C-kept');
      assertOnlyAppOriginRequests(
        diagnosticsC,
        new URL(pageC.url()).origin,
        ['https://ai.example.test'],
      );
      expect(diagnosticsC.pageErrors).toEqual([]);
    } finally {
      await contextC.close();
    }
  });

  test('FR-3/NFR-4: importing a profile-less empty backup clears user data and shows the profile gate while keeping config/token', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await setupDeviceWithAi(page, { token: 'token-keep-empty', model: 'model-old' });
    const emptyBackup = createProfilelessBackup((backup) => {
      backup.data.inferenceConfig = {
        baseUrl: BACKUP_AI_BASE_URL,
        model: 'empty-model',
        updatedAt: '2026-05-15T09:40:00.000Z',
      };
    });
    await selectValidBackup(page, emptyBackup, 'empty-backup.json');
    await expect(page.getByTestId('data-import-summary')).toHaveText(PROFILELESS_SUMMARY);
    await confirmAndWaitForReload(page);
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await expect(page.getByTestId('food-list')).toBeHidden();

    await navigate(page, 'history');
    await expect(page.getByTestId('history-day-link')).toHaveCount(0);
    await openSettings(page);
    await expect(page.getByTestId('inference-base-url')).toHaveValue(BACKUP_AI_BASE_URL);
    await expect(page.getByTestId('inference-model')).toHaveValue('empty-model');
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'Token gespeichert – leer lassen zum Beibehalten',
    );
    await expect(page.getByTestId('inference-status')).toHaveText('KI ist konfiguriert.');
    await expect(page.getByTestId('data-section')).toBeVisible();

    const exported = await downloadBackup(page);
    expect(exported.json.data.profile).toBeNull();
    for (const key of [
      'days',
      'foodEntries',
      'movementEntries',
      'chatMessages',
      'chatTurns',
      'foodProposals',
      'proposalItems',
    ]) {
      expect(exported.json.data[key]).toEqual([]);
    }
    expect(exported.json.data.inferenceConfig.baseUrl).toBe(BACKUP_AI_BASE_URL);
    expect(exported.json.data.inferenceConfig.model).toBe('empty-model');
    expect(exported.text).not.toContain('token-keep-empty');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-2/FR-4/NFR-2/NFR-4: invalid/unsupported file matrix shows German alerts, no confirmation, no reload and no data change', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });
    await setupDeviceWithAi(page, { token: 'token-matrix', model: 'model-matrix' });
    const baseline = await downloadBackup(page);
    await page.evaluate(() => {
      window.__matrixNoReload = 'alive';
    });
    const fileInput = page.getByTestId('data-import-file');
    const error = page.getByTestId('data-import-error');
    const confirmation = page.getByTestId('data-import-confirmation');

    const assertRejected = async (expectedMessage) => {
      await expect(fileInput).toBeEnabled();
      await expect(error).toHaveText(expectedMessage);
      await expect(error).toHaveAttribute('role', 'alert');
      await expect(confirmation).toBeHidden();
      await expect(page.getByTestId('data-import-status')).toHaveText('');
      await expect(page.getByTestId('data-import-summary')).toHaveCount(0);
      expect(await page.evaluate(() => window.__matrixNoReload)).toBe('alive');
      expect(await fileInput.evaluate((element) => element.value)).toBe('');
      expect(await fileInput.evaluate((element) => element.files.length)).toBe(0);
    };

    await selectSyntheticFile(page, {
      name: 'oversized.json',
      size: 20 * 1024 * 1024 + 1,
    });
    await assertRejected(ERROR_MESSAGES.TOO_LARGE);

    await selectSyntheticFile(page, { name: 'unreadable.json', failRead: true });
    await assertRejected(ERROR_MESSAGES.READ_FAILED);

    const valid = createValidBackup();
    const cases = [
      { file: { name: 'backup.txt', content: valid }, message: ERROR_MESSAGES.FILE_TYPE },
      { file: { name: 'invalid.json', content: '{' }, message: ERROR_MESSAGES.JSON },
      { file: { name: 'empty.json', content: '' }, message: ERROR_MESSAGES.JSON },
      {
        file: { name: 'wrong-format.json', content: mutatedBackup((b) => { b.format = 'other'; }) },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: { name: 'format-v2.json', content: mutatedBackup((b) => { b.formatVersion = 2; }) },
        message: ERROR_MESSAGES.UNSUPPORTED,
      },
      {
        file: { name: 'format-v0.json', content: mutatedBackup((b) => { b.formatVersion = 0; }) },
        message: ERROR_MESSAGES.UNSUPPORTED,
      },
      {
        file: { name: 'schema-v1.json', content: mutatedBackup((b) => { b.schemaVersion = 1; }) },
        message: ERROR_MESSAGES.UNSUPPORTED,
      },
      {
        file: { name: 'schema-v4.json', content: mutatedBackup((b) => { b.schemaVersion = 4; }) },
        message: ERROR_MESSAGES.UNSUPPORTED,
      },
      {
        file: {
          name: 'schema-v3-missing-settings.json',
          content: mutatedBackup((b) => { delete b.data.appSettings; }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'schema-v3-bad-setting.json',
          content: mutatedBackup((b) => {
            b.data.appSettings.calorieRecommendationEnabled = 'true';
          }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'schema-v3-unknown-day-recommendation.json',
          content: mutatedBackup((b) => {
            b.data.calorieRecommendations = [
              {
                dayId: 999,
                mealDescription: 'Unbekannt',
                mealKcal: 500,
                recommendationText: 'Empfehlung',
                createdAt: '2026-05-15T09:00:00.000Z',
                updatedAt: '2026-05-15T09:00:00.000Z',
              },
            ];
          }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'schema-string.json',
          content: mutatedBackup((b) => { b.schemaVersion = '2'; }),
        },
        message: ERROR_MESSAGES.UNSUPPORTED,
      },
      {
        file: {
          name: 'missing-data.json',
          content: mutatedBackup((b) => { delete b.data; }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'profile-null-with-days.json',
          content: mutatedBackup((b) => { b.data.profile = null; }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'dangling-day.json',
          content: mutatedBackup((b) => { b.data.foodEntries[0].dayId = 999; }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'duplicate-day-id.json',
          content: mutatedBackup((b) => { b.data.days[1].id = b.data.days[0].id; }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'duplicate-day-date.json',
          content: mutatedBackup((b) => { b.data.days[1].dayDate = b.data.days[0].dayDate; }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'duplicate-turn-message.json',
          content: mutatedBackup((b) => {
            b.data.chatTurns.push({
              ...b.data.chatTurns[0],
              id: 32,
              assistantMessageId: null,
            });
          }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'bad-source.json',
          content: mutatedBackup((b) => { b.data.foodEntries[0].source = 'other'; }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'bad-kcal.json',
          content: mutatedBackup((b) => { b.data.foodEntries[0].kcal = 20001; }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'bad-age.json',
          content: mutatedBackup((b) => { b.data.profile.ageYears = 0; }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
      {
        file: {
          name: 'bad-timestamp.json',
          content: mutatedBackup((b) => { b.exportedAt = 'not-a-date'; }),
        },
        message: ERROR_MESSAGES.INVALID,
      },
    ];
    for (const testCase of cases) {
      await selectBackupFile(page, testCase.file);
      await assertRejected(testCase.message);
    }

    // A valid file afterwards clears the error and works; cancel leaves data intact.
    await selectValidBackup(page, createValidBackup(), 'valid-after-errors.json');
    await expect(error).toHaveText('');
    await page.getByTestId('data-import-cancel').click();
    await expect(confirmation).toBeHidden();

    const after = await downloadBackup(page);
    expect(after.json.data).toEqual(baseline.json.data);
    expect(after.text).not.toContain('token-matrix');
    expect(dialogs).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-2/FR-3/NFR-1/NFR-2: metadata/SQL/HTML payloads render literally, apiToken fields are ignored and existing token is preserved', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const htmlPayload = '<img src=x onerror="window.__xss=1">';
    const sqlPayload = "'); DROP TABLE day; --";
    const unicodePayload = '🍎 Ünïcode "Zitat" 中文';
    const storedToken = 'token-stay-secret';
    const evilToken = 'evil-token-must-not-appear';

    await startAppWithProfile(page, PROFILE_MALE);
    await openSettings(page);
    await configureAi(page, {
      baseUrl: 'https://old.example.test/v1',
      token: storedToken,
      model: 'old-model',
      navigateToSettings: false,
    });
    await expect(page.getByTestId('data-section')).toBeVisible();

    const payloadBackup = mutatedBackup((backup) => {
      backup.apiToken = evilToken;
      backup.data.apiToken = evilToken;
      backup.data.inferenceConfig.apiToken = evilToken;
      backup.data.inferenceConfig.baseUrl = BACKUP_AI_BASE_URL;
      backup.data.inferenceConfig.model = 'payload-model';
      backup.data.foodEntries[0].description = htmlPayload;
      backup.data.foodEntries[1].description = sqlPayload;
      backup.data.movementEntries[0].description = unicodePayload;
      backup.data.chatMessages[1].content = htmlPayload;
      backup.data.chatMessages[3].content = sqlPayload;
      backup.data.proposalItems[0].description = htmlPayload;
    });
    await selectValidBackup(page, payloadBackup, 'payload-backup.json');
    await confirmAndWaitForReload(page);

    // foodEntries[1] (sqlPayload) is on Today; foodEntries[0] (htmlPayload) is on
    // the past day 2026-05-14 and is asserted after opening that day below.
    await expect(page.getByTestId('food-list')).toContainText(sqlPayload);
    await expect(page.getByTestId('food-list')).not.toContainText(htmlPayload);
    await expect(page.getByTestId('movement-list')).toContainText(unicodePayload);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(
      page
        .getByTestId('proposal-item')
        .first()
        .getByTestId('proposal-item-description'),
    ).toHaveValue(htmlPayload);
    await expect(page.getByTestId('chat-message')).toHaveCount(4);
    await expect(page.getByTestId('chat-message').nth(1)).toContainText(htmlPayload);
    await expect(page.getByTestId('chat-message').nth(3)).toContainText(sqlPayload);
    await expect(
      page.locator('img:not([data-testid="chat-photo-image"])'),
    ).toHaveCount(0);
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();
    expect(await page.evaluate(() => window.__xss ?? null)).toBeNull();
    expect(await getCspViolations(page)).toEqual([]);

    await openSettings(page);
    await expect(page.getByTestId('inference-base-url')).toHaveValue(BACKUP_AI_BASE_URL);
    await expect(page.getByTestId('inference-model')).toHaveValue('payload-model');
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'Token gespeichert – leer lassen zum Beibehalten',
    );
    await expect(page.getByTestId('inference-status')).toHaveText('KI ist konfiguriert.');
    const html = await page.locator('html').innerHTML();
    expect(html).not.toContain(storedToken);
    expect(html).not.toContain(evilToken);

    const externalStub = await installExternalAiStub(page, {
      origin: 'https://ai.example.test',
    });
    await gotoChatReady(page);
    await sendChatMessage(page, 'Payload Prüfung');
    await waitForChatMessages(page, 6);
    expect(externalStub.requests).toHaveLength(1);
    expect(externalStub.requests[0].headers.authorization).toBe(`Bearer ${storedToken}`);
    expect(externalStub.requests[0].body.model).toBe('payload-model');
    expect(externalStub.requests[0].bodyText).not.toContain(storedToken);

    await openDataSection(page);
    const exported = await downloadBackup(page);
    expect(exported.text).not.toContain(storedToken);
    expect(exported.text).not.toContain(evilToken);
    expect(exported.text).not.toContain('apiToken');
    expect(exported.text).not.toContain('api_token');
    const exportedFood = exported.json.data.foodEntries.find(
      (entry) => entry.description === htmlPayload,
    );
    expect(exportedFood).toBeTruthy();

    // Tables remain intact after SQL-like payloads; the past-day HTML payload
    // renders literally and does not execute.
    await navigate(page, 'history');
    await openPastDay(page, '2026-05-14');
    await expect(page.getByTestId('past-food-list')).toContainText(htmlPayload);
    await expect(page.locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => window.__xss ?? null)).toBeNull();
    expect(await getCspViolations(page)).toEqual([]);
    await addPastEntry(page, { kind: 'food', description: 'Nach XSS', kcal: 10 });
    await expect(page.getByTestId('past-food-list')).toContainText('Nach XSS');

    expect(await tokenLeakReport(page, storedToken)).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
    expect(await tokenLeakReport(page, evilToken)).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
    expect(diagnostics.consoleText()).not.toContain(storedToken);
    expect(diagnostics.consoleText()).not.toContain(evilToken);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-1/FR-3/NFR-3: service worker precache/version updated and offline export, import and reload work', async ({
    page,
    context,
  }) => {
    const sw = readRepoText('sw.js');
    expect(sw).toContain("const CACHE_VERSION = 'v9';");
    expect(sw).toContain('const CACHE_NAME = `smarter-eat-shell-${CACHE_VERSION}`;');
    for (const file of [
      'src/smarter-eat/data-backup/boundary/backup-section.js',
      'src/smarter-eat/data-backup/control/backup-management.js',
      'src/smarter-eat/data-backup/entity/backup-document.js',
    ]) {
      expect(sw).toContain(`'./${file}'`);
    }
    const readme = readRepoText('README.md');
    expect(readme).toContain('Daten exportieren');
    expect(readme).toContain('data-backup');

    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Offline Sicherung Eintrag',
      kcal: 150,
    });
    await waitForServiceWorker(page);
    await openDataSection(page);
    await setOffline(context, page, true);
    const exported = await downloadBackup(page);
    expect(exported.json.data.foodEntries.map((entry) => entry.description)).toContain(
      'Offline Sicherung Eintrag',
    );
    await expect(page.getByTestId('data-export-status')).toHaveText(EXPORT_STATUS);

    // Change local data while still offline, then restore the earlier backup.
    await navigate(page, 'today');
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Wird beim Import ersetzt',
      kcal: 999,
    });
    await expect(page.getByTestId('food-list')).toContainText('Wird beim Import ersetzt');
    await openDataSection(page);
    await selectValidBackup(page, exported.text, 'offline-backup.json');
    await confirmAndWaitForReload(page);

    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('today-date')).toHaveText('15.05.2026');
    await expect(page.getByTestId('food-list')).toContainText('Offline Sicherung Eintrag');
    await expect(page.getByTestId('food-list')).not.toContainText('Wird beim Import ersetzt');
    await expect(page.getByTestId('intake')).toHaveText('150 kcal');
    await expect(page.getByTestId('profile-gate')).toBeHidden();
    expect(diagnostics.pageErrors).toEqual([]);
    assertOnlyAppOriginRequests(diagnostics, new URL(page.url()).origin);
  });

  test('NFR-4: Daten section and confirmation are axe-clean, keyboard operable, focused correctly and overflow-free at 360px', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });
    await startAppWithProfile(page, PROFILE_MALE);
    await openDataSection(page);

    expect(await seriousViolations(page)).toEqual([]);
    await expect(page.getByTestId('data-token-note')).toHaveText(TOKEN_NOTE);
    await expect(page.getByTestId('data-import-status')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('data-import-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('data-export-status')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('data-export-error')).toHaveAttribute('role', 'alert');

    await page.setViewportSize({ width: 360, height: 800 });
    const initialOverflow = await horizontalOverflow(page);
    expect(
      initialOverflow.overflow,
      `Horizontaler Überlauf Einstellungen/Daten: ${JSON.stringify(initialOverflow)}`,
    ).toBeLessThanOrEqual(0);

    await tabToTestId(page, 'data-export');
    const focusStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(focusStyle.outlineWidth).not.toBe('0px');
    await tabToTestId(page, 'data-import-file');
    await expect(page.getByTestId('data-import-file')).toBeFocused();

    const backup = createValidBackup();
    await selectBackupFile(page, { name: 'keyboard-backup.json', content: backup });
    const confirmation = page.getByTestId('data-import-confirmation');
    await expect(confirmation).toBeVisible();
    await expect(page.locator('#data-import-confirmation-heading')).toBeFocused();

    expect(await seriousViolations(page)).toEqual([]);
    const confirmationOverflow = await horizontalOverflow(page);
    expect(
      confirmationOverflow.overflow,
      `Horizontaler Überlauf Bestätigung: ${JSON.stringify(confirmationOverflow)}`,
    ).toBeLessThanOrEqual(0);

    await page.keyboard.press('Tab');
    expect(await activeTestId(page)).toBe('data-import-confirm');
    const confirmFocusStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(confirmFocusStyle.outlineStyle).not.toBe('none');
    expect(confirmFocusStyle.outlineWidth).not.toBe('0px');
    await page.keyboard.press('Tab');
    expect(await activeTestId(page)).toBe('data-import-cancel');
    await page.keyboard.press('Enter');
    await expect(confirmation).toBeHidden();
    await expect(page.getByTestId('data-import-file')).toBeFocused();

    // Re-select and confirm via keyboard.
    await selectBackupFile(page, { name: 'keyboard-backup.json', content: backup });
    await expect(confirmation).toBeVisible();
    await expect(page.locator('#data-import-confirmation-heading')).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await activeTestId(page)).toBe('data-import-confirm');
    const loadPromise = page.waitForEvent('load');
    await page.keyboard.press('Enter');
    await loadPromise;
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('profile-gate')).toBeHidden();
    await expect(page.getByTestId('food-list')).toContainText('Backup Frühstück');

    expect(dialogs).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-2/NFR-5: export and validation busy states disable conflicting controls, ignore busy file changes and re-enable controls', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await openDataSection(page);
    const exportButton = page.getByTestId('data-export');
    const fileInput = page.getByTestId('data-import-file');
    const confirmation = page.getByTestId('data-import-confirmation');
    const error = page.getByTestId('data-import-error');
    const backup = createValidBackup();

    // Export busy state: export and file input disabled; synthetic change ignored and cleared.
    const downloadPromise = page.waitForEvent('download');
    const exportBusy = await page.evaluate((backupPayload) => {
      const exportEl = document.querySelector('[data-testid="data-export"]');
      const input = document.querySelector('[data-testid="data-import-file"]');
      const file = new File([JSON.stringify(backupPayload)], 'during-export.json', {
        type: 'application/json',
      });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      exportEl.click();
      const states = {
        exportDisabled: exportEl.disabled,
        fileInputDisabled: input.disabled,
      };
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        ...states,
        valueAfter: input.value,
        filesAfter: input.files.length,
      };
    }, backup);
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^smarter-eat-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(exportBusy.exportDisabled).toBe(true);
    expect(exportBusy.fileInputDisabled).toBe(true);
    expect(exportBusy.valueAfter).toBe('');
    expect(exportBusy.filesAfter).toBe(0);
    await expect(page.getByTestId('data-export-status')).toHaveText(EXPORT_STATUS);
    await expect(exportButton).toBeEnabled();
    await expect(fileInput).toBeEnabled();
    await expect(confirmation).toBeHidden();
    await expect(error).toHaveText('');
    await expect(page.getByTestId('data-import-status')).toHaveText('');

    // Validation busy state: defer File#text() so busy controls can be observed deterministically.
    await page.evaluate((backupPayload) => {
      const originalText = File.prototype.text;
      window.__restoreFileText = () => {
        File.prototype.text = originalText;
      };
      window.__pendingBackupText = JSON.stringify(backupPayload);
      window.__releaseSlowFile = null;
      File.prototype.text = function patchedText() {
        if (this.name === 'slow-validation.json') {
          return new Promise((resolve) => {
            window.__releaseSlowFile = () => {
              File.prototype.text = originalText;
              resolve(window.__pendingBackupText);
            };
          });
        }
        return originalText.call(this);
      };
    }, backup);
    await selectBackupFile(page, { name: 'slow-validation.json', content: backup });
    await expect(fileInput).toBeDisabled();
    await expect(exportButton).toBeDisabled();

    const duringValidation = await page.evaluate(() => {
      const input = document.querySelector('[data-testid="data-import-file"]');
      const valueBefore = input.value;
      const file = new File(['{"while":"busy"}'], 'while-busy.txt', {
        type: 'text/plain',
      });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        valueBefore,
        valueAfter: input.value,
        filesAfter: input.files.length,
      };
    });
    expect(duringValidation.valueBefore).toContain('slow-validation.json');
    expect(duringValidation.valueAfter).toBe('');
    expect(duringValidation.filesAfter).toBe(0);
    await expect(confirmation).toBeHidden();
    await expect(error).toHaveText('');
    await expect(page.getByTestId('data-import-confirm')).toHaveCount(0);

    // Releasing the original read completes the valid selection and re-enables controls.
    await page.evaluate(() => window.__releaseSlowFile?.());
    await expect(confirmation).toBeVisible();
    await expect(page.getByTestId('data-import-summary')).toHaveText(FULL_BACKUP_SUMMARY);
    await expect(error).toHaveText('');
    await expect(fileInput).toBeEnabled();
    await expect(exportButton).toBeEnabled();
    await expect(page.getByTestId('data-import-confirm')).toBeEnabled();
    await expect(page.getByTestId('data-import-cancel')).toBeEnabled();
    await expect(page.getByTestId('data-import-status')).toHaveText('');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-3/NFR-2/NFR-5: post-commit flush failure shows BACKUP_FLUSH_FAILED alert, keeps committed data and confirmation, no reload, and supports cancel and retry', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });
    await installFlushFailureHarness(page);

    const token = 'token-flush-failure-e2e-secret';
    await setupDeviceWithAi(page, { token, model: 'model-old' });
    const backup = createValidBackup();
    await page.evaluate(() => {
      window.__flushNoReload = 'alive';
    });
    await selectValidBackup(page, backup, 'flush-backup.json');

    // First failure followed by cancel.
    await page.evaluate(() => {
      window.__failBackupFlush = true;
    });
    await page.getByTestId('data-import-confirm').click();
    const error = page.getByTestId('data-import-error');
    await expect(error).toHaveText(ERROR_MESSAGES.FLUSH_FAILED);
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(error).not.toContainText('simulierter Flush-Fehler');
    await expect(error).not.toContainText(token);
    await expect(page.getByTestId('data-import-confirmation')).toBeVisible();
    await expect(page.getByTestId('data-import-summary')).toHaveText(FULL_BACKUP_SUMMARY);
    await expect(page.getByTestId('data-import-status')).toHaveText('');
    await expect(page.getByTestId('data-export')).toBeEnabled();
    await expect(page.getByTestId('data-import-file')).toBeEnabled();
    await expect(page.getByTestId('data-import-confirm')).toBeEnabled();
    await expect(page.getByTestId('data-import-cancel')).toBeEnabled();
    expect(await page.evaluate(() => window.__flushNoReload)).toBe('alive');
    expect(await page.evaluate(() => window.__failBackupFlush)).toBe(false);

    // No rollback: committed in-memory rows are visible via export without reload.
    const committed = await downloadBackup(page);
    expect(committed.json.data.profile).toMatchObject({ sex: 'female', ageYears: 30 });
    expect(committed.json.data.foodEntries.map((entry) => entry.description)).toEqual(
      expect.arrayContaining(['Backup Frühstück', 'Backup Abendessen']),
    );
    expect(committed.json.data.inferenceConfig.model).toBe('backup-model');
    expect(committed.text).not.toContain(token);
    expect(committed.text).not.toContain('simulierter Flush-Fehler');
    expect(await page.evaluate(() => window.__flushNoReload)).toBe('alive');

    await page.getByTestId('data-import-cancel').click();
    await expect(page.getByTestId('data-import-confirmation')).toBeHidden();
    await expect(error).toHaveText('');
    const fileInput = page.getByTestId('data-import-file');
    await expect(fileInput).toBeFocused();
    await expect(fileInput).toHaveValue('');

    // Second failure followed by a successful retry confirm that reloads with backup data.
    await selectValidBackup(page, backup, 'flush-backup.json');
    await page.evaluate(() => {
      window.__failBackupFlush = true;
    });
    await page.getByTestId('data-import-confirm').click();
    await expect(error).toHaveText(ERROR_MESSAGES.FLUSH_FAILED);
    await expect(page.getByTestId('data-import-confirmation')).toBeVisible();

    const loadPromise = page.waitForEvent('load');
    await page.getByTestId('data-import-confirm').click();
    await loadPromise;
    await expect(page.getByTestId('startup-error')).toHaveCount(0);
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('food-list')).toContainText('Backup Frühstück');
    await expect(page.getByTestId('food-list')).not.toContainText('Alt Apfel');

    await openSettings(page);
    await expect(page.getByTestId('inference-base-url')).toHaveValue(BACKUP_AI_BASE_URL);
    await expect(page.getByTestId('inference-model')).toHaveValue('backup-model');
    await expect(page.getByTestId('inference-token')).toHaveAttribute(
      'placeholder',
      'Token gespeichert – leer lassen zum Beibehalten',
    );
    await expect(page.getByTestId('inference-status')).toHaveText('KI ist konfiguriert.');

    expect(dialogs).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(diagnostics.consoleText()).not.toContain(token);
    expect(diagnostics.consoleText()).not.toContain('simulierter Flush-Fehler');
    expect(await tokenLeakReport(page, token)).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
  });
});
