import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  TEST_AI_MODEL,
  TEST_AI_TOKEN,
  aiBaseUrl,
  configureAi,
  getCspViolations,
  getStoredCacheUrls,
  gotoChatReady,
  headerValue,
  horizontalOverflow,
  installAiStub,
  installDiagnostics,
  navigate,
  openConfiguredChat,
  openPastDay,
  sendChatMessage,
  setOffline,
  startAppWithProfile,
  waitForChatMessages,
  waitForServiceWorker,
} from '../helpers/app.js';
import {
  createValidBackup,
  downloadBackup,
  selectBackupFile,
  tokenLeakReport,
} from '../helpers/backup.js';
import { createCanvasImageBuffer, createPngBuffer } from '../helpers/images.js';
import {
  listRepoFiles,
  readAiFixture,
  readRepoText,
  serviceWorkerCacheName,
} from '../helpers/repo.js';

const PROPOSAL = JSON.parse(readAiFixture('proposal.json'));
const CLARIFICATION = JSON.parse(readAiFixture('clarification.json'));

const PHOTO_NOTE =
  'Das Foto wird an den in den Einstellungen konfigurierten KI-Anbieter gesendet und nicht lokal gespeichert. Das Modell muss Bilder unterstützen.';
const PHOTO_ALT = 'Vorschau des ausgewählten Fotos';
const PHOTO_EVALUATING = 'Foto wird ausgewertet …';
const PHOTO_INSTRUCTION = 'Bitte schätze die Mahlzeit auf diesem Foto.';
const RAW_PROVIDER_SECRET = 'RAW_PROVIDER_SECRET_PHOTO_4711';

const ERROR_MESSAGES = Object.freeze({
  invalidPhoto: 'Bitte wähle zuerst ein Foto aus.',
  unsupported: 'Bitte wähle ein Foto im Format JPEG, PNG oder WebP.',
  tooLarge: 'Das Foto ist zu groß. Bitte wähle ein Foto mit höchstens 10 MB.',
  processFailed: 'Das Foto konnte nicht verarbeitet werden. Bitte wähle ein anderes Foto.',
  invalidMessage: 'Bitte gib eine Nachricht mit 1 bis 2000 Zeichen ein.',
  inferenceFailed:
    'Die KI-Anfrage ist fehlgeschlagen. Bitte erneut versuchen oder Einträge manuell erfassen.',
});

async function choosePhoto(page, { name, mimeType, buffer }) {
  await page.getByTestId('chat-photo-input').setInputFiles({ name, mimeType, buffer });
}

async function chooseSyntheticPhoto(
  page,
  { name = 'synthetisch.png', mimeType = 'image/png', content = 'x', size } = {},
) {
  await page.evaluate(
    ({ fileName, type, payload, fakeSize }) => {
      const input = document.querySelector('[data-testid="chat-photo-input"]');
      const file = new File([payload], fileName, { type });
      if (typeof fakeSize === 'number') {
        Object.defineProperty(file, 'size', { value: fakeSize });
      }
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    { fileName: name, type: mimeType, payload: content, fakeSize: size },
  );
}

function photoMarker(dataUrl) {
  const prefix = 'data:image/jpeg;base64,';
  const payload = dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : dataUrl;
  const clean = payload.replace(/=+$/, '');
  const start = Math.max(0, Math.floor(clean.length / 3));
  return clean.slice(start, start + 120);
}

async function previewState(page) {
  const result = await page.evaluate(() => {
    const preview = document.querySelector('[data-testid="chat-photo-preview"]');
    const image = document.querySelector('[data-testid="chat-photo-image"]');
    return {
      previewHidden: preview?.hidden ?? null,
      src: image?.getAttribute('src') ?? null,
      naturalWidth: image?.naturalWidth ?? 0,
      naturalHeight: image?.naturalHeight ?? 0,
    };
  });
  return result;
}

function collectKeys(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectKeys(item, out);
    }
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      out.push(key);
      collectKeys(nested, out);
    }
  }
  return out;
}

function expectNoPhotoInBackup(backup, needles = []) {
  const keys = collectKeys(backup.json);
  expect(
    keys.filter((key) => /photo|image|base64|dataurl/i.test(key)),
    'Sicherung enthält Foto-/Bildschlüssel',
  ).toEqual([]);
  expect(backup.text).not.toContain('data:image');
  for (const needle of needles.filter(Boolean)) {
    expect(backup.text).not.toContain(needle);
  }
}

async function transientFindings(page, needles, { includeDom = true } = {}) {
  return page.evaluate(
    async ({ searchNeedles, checkDom }) => {
      const cleanNeedles = searchNeedles.filter(
        (value) => typeof value === 'string' && value.length > 0,
      );
      const findings = new Set();
      const checkText = (text, where) => {
        if (typeof text !== 'string') {
          return;
        }
        for (const needle of cleanNeedles) {
          if (text.includes(needle)) {
            findings.add(where);
          }
        }
      };
      const decoder = new TextDecoder('latin1');
      const checkBytes = (bytes, where) => {
        if (!bytes || bytes.byteLength === 0) {
          return;
        }
        checkText(decoder.decode(bytes), where);
      };

      if (checkDom) {
        checkText(document.documentElement.innerHTML, 'dom:html');
        checkText(document.body.innerText, 'dom:text');
      }
      for (const [label, storage] of [
        ['localStorage', window.localStorage],
        ['sessionStorage', window.sessionStorage],
      ]) {
        for (const [key, value] of Object.entries({ ...storage })) {
          checkText(`${key}=${value}`, `storage:${label}`);
        }
      }
      checkText(document.cookie, 'cookie');

      if (typeof caches !== 'undefined') {
        for (const name of await caches.keys()) {
          checkText(name, 'cache:name');
          const cache = await caches.open(name);
          for (const request of await cache.keys()) {
            checkText(request.url, 'cache:url');
            const response = await cache.match(request);
            if (response) {
              const bytes = new Uint8Array(await response.clone().arrayBuffer());
              checkBytes(bytes, `cache:body:${request.url}`);
            }
          }
        }
      }

      const scanValue = async (value, where, seen) => {
        if (value === null || value === undefined) {
          return;
        }
        if (typeof value === 'string') {
          checkText(value, where);
          return;
        }
        if (typeof value !== 'object') {
          checkText(String(value), where);
          return;
        }
        if (seen.has(value)) {
          return;
        }
        seen.add(value);
        if (value instanceof Blob) {
          if (value.size <= 64 * 1024 * 1024) {
            checkBytes(new Uint8Array(await value.arrayBuffer()), `${where}:blob`);
          }
          return;
        }
        if (ArrayBuffer.isView(value)) {
          checkBytes(new Uint8Array(value.buffer, value.byteOffset, value.byteLength), where);
          return;
        }
        if (value instanceof ArrayBuffer) {
          checkBytes(new Uint8Array(value), where);
          return;
        }
        if (Array.isArray(value)) {
          for (let index = 0; index < value.length; index += 1) {
            await scanValue(value[index], `${where}[${index}]`, seen);
          }
          return;
        }
        for (const [key, nested] of Object.entries(value)) {
          checkText(String(key), `${where}:key`);
          await scanValue(nested, `${where}.${key}`, seen);
        }
      };

      if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
        for (const info of await indexedDB.databases()) {
          if (!info.name) {
            continue;
          }
          checkText(info.name, 'idb:name');
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(info.name);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          try {
            const storeNames = Array.from(db.objectStoreNames);
            if (storeNames.length === 0) {
              continue;
            }
            const transaction = db.transaction(storeNames, 'readonly');
            const seen = new WeakSet();
            for (const storeName of storeNames) {
              checkText(storeName, `idb:${info.name}:store`);
              const store = transaction.objectStore(storeName);
              const entries = await new Promise((resolve, reject) => {
                const request = store.openCursor();
                const items = [];
                request.onsuccess = () => {
                  const cursor = request.result;
                  if (!cursor) {
                    resolve(items);
                    return;
                  }
                  items.push({ key: cursor.key, value: cursor.value });
                  cursor.continue();
                };
                request.onerror = () => reject(request.error);
              });
              for (const entry of entries) {
                await scanValue(entry.key, `idb:${info.name}:${storeName}:key`, seen);
                await scanValue(entry.value, `idb:${info.name}:${storeName}:value`, seen);
              }
            }
          } finally {
            db.close();
          }
        }
      }
      return [...findings];
    },
    { searchNeedles: needles, checkDom: includeDom },
  );
}

async function storageSnapshot(page) {
  return page.evaluate(() => ({
    localStorage: Object.entries({ ...localStorage }).sort(),
    sessionStorage: Object.entries({ ...sessionStorage }).sort(),
    cookie: document.cookie,
  }));
}

function expectDiagnosticsNoPhotoLeaks(diagnostics, needles) {
  const consoleText = diagnostics.consoleText();
  const pageErrors = JSON.stringify(diagnostics.pageErrors);
  for (const needle of needles.filter(Boolean)) {
    expect(consoleText, 'Fotoinhalt in Konsole').not.toContain(needle);
    expect(pageErrors, 'Fotoinhalt in pageerror').not.toContain(needle);
    for (const request of diagnostics.requests) {
      expect(request.url, 'Fotoinhalt in Request-URL').not.toContain(needle);
      for (const [name, value] of Object.entries(request.headers ?? {})) {
        if (name.toLowerCase() === 'authorization') {
          continue;
        }
        expect(String(value), `Fotoinhalt im Header ${name}`).not.toContain(needle);
      }
    }
    for (const failed of diagnostics.failedRequests) {
      expect(failed.url, 'Fotoinhalt in fehlgeschlagenem Request').not.toContain(needle);
    }
  }
  expect(diagnostics.pageErrors).toEqual([]);
}

async function exportBackupFromSettings(page) {
  await navigate(page, 'settings');
  await expect(page.getByTestId('data-export')).toBeEnabled();
  return downloadBackup(page);
}

async function importBackupAndReload(page, backup, name = 'backup.json') {
  await selectBackupFile(page, { name, content: backup });
  await expect(page.getByTestId('data-import-confirmation')).toBeVisible();
  const loadPromise = page.waitForEvent('load');
  await page.getByTestId('data-import-confirm').click();
  await loadPromise;
  await expect(page.getByTestId('startup-error')).toHaveCount(0);
  await expect(page.getByTestId('today-view')).toBeVisible();
}

async function activeTestId(page) {
  return page.evaluate(() => document.activeElement?.dataset?.testid ?? null);
}

async function tabToTestId(page, testId, { maxPresses = 200 } = {}) {
  for (let index = 0; index < maxPresses; index += 1) {
    if ((await activeTestId(page)) === testId) {
      return;
    }
    await page.keyboard.press('Tab');
  }
  throw new Error(`Konnte ${testId} nicht per Tab erreichen.`);
}

async function expectNoSeparatePhotoSend(page) {
  await expect(page.getByTestId('chat-photo-send')).toHaveCount(0);
  await expect(page.getByText('Foto senden')).toHaveCount(0);
  await expect(page.getByTestId('chat-send')).toHaveText('Senden');
}

async function seriousViolations(page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    )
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

test.describe('Mahlzeiten per Foto erfassen', () => {
  test('FR-1: photo action placement, attributes and absence in fallback and past-day forms', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);

    // Unconfigured fallback stays text-based and disables the photo action.
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-select')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-input')).toBeDisabled();
    await expectNoSeparatePhotoSend(page);
    await expect(page.getByTestId('manual-fallback').locator('input[type="file"]')).toHaveCount(
      0,
    );
    await expect(
      page.getByTestId('manual-fallback').locator('[data-testid^="chat-photo"]'),
    ).toHaveCount(0);

    // Past-day history view has no photo action either.
    await openPastDay(page, '2026-05-14');
    await expect(page.getByTestId('past-entry-form')).toBeVisible();
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="chat-photo"]')).toHaveCount(0);
    await expect(page.getByTestId('past-entry-description')).toBeVisible();

    // Configure AI and return to Today: placement and exact control attributes.
    await configureAi(page);
    await gotoChatReady(page);
    const select = page.getByTestId('chat-photo-select');
    const input = page.getByTestId('chat-photo-input');
    await expect(select).toBeVisible();
    await expect(select).toHaveText('Foto hinzufügen');
    await expect(select).toBeEnabled();
    await expect(input).toHaveAttribute('type', 'file');
    await expect(input).toHaveAttribute('accept', 'image/*');
    await expect(input).toHaveAttribute('capture', 'environment');
    expect(await input.getAttribute('multiple')).toBeNull();
    await expect(input).toBeHidden();
    const inputId = await input.getAttribute('id');
    expect(inputId).toBeTruthy();
    await expect(select).toHaveAttribute('aria-controls', inputId);

    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    await expect(page.getByTestId('chat-photo-image')).toHaveAttribute('alt', PHOTO_ALT);
    await expect(page.getByTestId('chat-photo-note')).toHaveText(PHOTO_NOTE);
    await expect(page.getByTestId('chat-photo-status')).toHaveAttribute('role', 'status');
    await expectNoSeparatePhotoSend(page);
    await expect(page.getByTestId('chat-photo-remove')).toHaveText('Foto entfernen');
    await expect(page.getByTestId('chat-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-1/FR-3: valid JPEG/PNG/WebP preview, privacy note, reselect, remove, navigation and reload discard without upload', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);

    const select = page.getByTestId('chat-photo-select');
    const input = page.getByTestId('chat-photo-input');
    const preview = page.getByTestId('chat-photo-preview');
    const image = page.getByTestId('chat-photo-image');
    const send = page.getByTestId('chat-send');
    const remove = page.getByTestId('chat-photo-remove');
    await expectNoSeparatePhotoSend(page);

    const jpeg = await createCanvasImageBuffer(page, {
      mimeType: 'image/jpeg',
      width: 96,
      height: 72,
    });
    const png = createPngBuffer({ width: 64, height: 48, pattern: 'gradient', seed: 7 });
    const webp = await createCanvasImageBuffer(page, {
      mimeType: 'image/webp',
      width: 110,
      height: 70,
    });

    const cases = [
      { name: 'fruehstueck.jpg', mimeType: 'image/jpeg', buffer: jpeg },
      { name: 'mittagessen.png', mimeType: 'image/png', buffer: png },
      { name: 'abendessen.webp', mimeType: 'image/webp', buffer: webp },
    ];

    for (const entry of cases) {
      await choosePhoto(page, entry);
      await expect(preview).toBeVisible();
      await expect(image).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
      await expect(image).toHaveAttribute('alt', PHOTO_ALT);
      await expect(page.getByTestId('chat-photo-note')).toBeVisible();
      await expect(page.getByTestId('chat-photo-note')).toHaveText(PHOTO_NOTE);
      await expect(send).toBeVisible();
      await expect(send).toBeEnabled();
      await expect(remove).toBeVisible();
      await expect(remove).toBeEnabled();
      await expect(select).toBeEnabled();
      expect(await input.inputValue()).toBe('');
      // FR-2: shared send button stays enabled while a valid preview is active.
      await expect(send).toBeEnabled();
      await expect(page.getByTestId('chat-photo-send')).toHaveCount(0);
      const state = await previewState(page);
      expect(state.src.startsWith('data:image/jpeg;base64,')).toBe(true);
      expect(state.naturalWidth).toBeGreaterThan(0);
      expect(state.naturalHeight).toBeGreaterThan(0);
      expect(await getCspViolations(page)).toEqual([]);

      // Selecting and removing a photo must not trigger any AI request.
      expect(stub.requests).toHaveLength(0);
      await remove.click();
      await expect(preview).toBeHidden();
      expect(await image.getAttribute('src')).toBeNull();
      expect(await input.inputValue()).toBe('');
      await expect(send).toBeEnabled();
      await expect(select).toBeFocused();
      expect(stub.requests).toHaveLength(0);
    }

    // Reselecting the same PNG file works after removal.
    await choosePhoto(page, cases[1]);
    await expect(preview).toBeVisible();
    expect(await input.inputValue()).toBe('');
    await remove.click();
    await expect(preview).toBeHidden();
    await choosePhoto(page, cases[1]);
    await expect(preview).toBeVisible();

    // Navigating away destroys the preview and never sends.
    await navigate(page, 'profile');
    await expect(page.getByTestId('chat-photo-preview')).toHaveCount(0);
    expect(stub.requests).toHaveLength(0);
    await navigate(page, 'today');
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();

    // Reloading also discards the preview without any request or page error.
    await choosePhoto(page, cases[2]);
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();
    expect(stub.requests).toHaveLength(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expectDiagnosticsNoPhotoLeaks(diagnostics, []);
  });

  test('FR-1/FR-3/NFR-1: invalid file matrix shows German alerts, keeps preview hidden and writes nothing', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    await openConfiguredChat(page);

    const preview = page.getByTestId('chat-photo-preview');
    const image = page.getByTestId('chat-photo-image');
    const error = page.getByTestId('chat-error');
    const input = page.getByTestId('chat-photo-input');

    const invalidCases = [
      {
        name: 'notiz.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('kein Bild'),
        message: ERROR_MESSAGES.unsupported,
      },
      {
        name: 'bild.svg',
        mimeType: 'image/svg+xml',
        buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
        message: ERROR_MESSAGES.unsupported,
      },
      {
        name: 'leer.png',
        mimeType: 'image/png',
        buffer: Buffer.alloc(0),
        message: ERROR_MESSAGES.invalidPhoto,
      },
      {
        name: 'kaputt.png',
        mimeType: 'image/png',
        buffer: Buffer.from('KEINE_GUELTIGEN_BILDDATEN_9999'),
        message: ERROR_MESSAGES.processFailed,
      },
    ];

    const assertRejected = async (message) => {
      await expect(error).toBeVisible();
      await expect(error).toHaveText(message);
      await expect(error).toHaveAttribute('role', 'alert');
      await expect(error).not.toContainText('PHOTO_');
      await expect(preview).toBeHidden();
      expect(await image.getAttribute('src')).toBeNull();
      expect(await input.inputValue()).toBe('');
      await expectNoSeparatePhotoSend(page);
      await expect(page.getByTestId('chat-send')).toBeEnabled();
      expect(stub.requests).toHaveLength(0);
      await expect(page.getByTestId('chat-message')).toHaveCount(0);
    };

    for (const entry of invalidCases) {
      await choosePhoto(page, entry);
      await assertRejected(entry.message);
    }

    await chooseSyntheticPhoto(page, {
      name: 'ohne-typ.png',
      mimeType: '',
      content: 'x',
    });
    await assertRejected(ERROR_MESSAGES.unsupported);

    await chooseSyntheticPhoto(page, {
      name: 'riesig.png',
      mimeType: 'image/png',
      content: 'x',
      size: 10 * 1024 * 1024 + 1,
    });
    await assertRejected(ERROR_MESSAGES.tooLarge);

    // A valid selection clears the previous error and previews correctly.
    const validPng = createPngBuffer({ width: 60, height: 40, pattern: 'solid' });
    await choosePhoto(page, { name: 'gueltig.png', mimeType: 'image/png', buffer: validPng });
    await expect(error).toHaveText('');
    await expect(preview).toBeVisible();
    await expect(image).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
    await expectNoSeparatePhotoSend(page);
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await page.getByTestId('chat-photo-remove').click();
    await expect(preview).toBeHidden();

    const backup = await exportBackupFromSettings(page);
    for (const key of [
      'foodEntries',
      'movementEntries',
      'chatMessages',
      'chatTurns',
      'foodProposals',
      'proposalItems',
    ]) {
      expect(backup.json.data[key]).toEqual([]);
    }
    expectNoPhotoInBackup(backup, ['notiz.txt', 'bild.svg', 'kaputt.png', 'riesig.png']);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-2/NFR-1/FR-4: explicit photo send builds multimodal request, uses proposal/confirm flow and leaves no photo in storage or backup', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    let dialogs = 0;
    page.on('dialog', async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);
    await waitForServiceWorker(page);

    const filename = 'meal-photo-secret-4711.jpg';
    const jpeg = await createCanvasImageBuffer(page, {
      mimeType: 'image/jpeg',
      width: 120,
      height: 90,
    });
    await choosePhoto(page, { name: filename, mimeType: 'image/jpeg', buffer: jpeg });
    const preview = page.getByTestId('chat-photo-preview');
    const image = page.getByTestId('chat-photo-image');
    await expect(preview).toBeVisible();
    await expect(image).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
    const dataUrl = await image.getAttribute('src');
    const marker = photoMarker(dataUrl);

    await expect(stub.requests).toHaveLength(0);
    expect(await transientFindings(page, [marker, filename], { includeDom: false })).toEqual([]);

    await page.getByTestId('chat-input').fill('  Mein Mittagessen  ');
    await expectNoSeparatePhotoSend(page);
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 2);

    await expect(preview).toBeHidden();
    expect(await image.getAttribute('src')).toBeNull();
    expect(await page.getByTestId('chat-photo-input').inputValue()).toBe('');
    expect(await page.getByTestId('chat-input').inputValue()).toBe('');
    await expect(page.getByTestId('chat-photo-status')).toHaveText('');
    await expect(page.getByTestId('chat-error')).toHaveText('');
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(page.getByTestId('chat-photo-select')).toBeEnabled();
    await expectNoSeparatePhotoSend(page);

    const messages = page.getByTestId('chat-message');
    await expect(messages.nth(0)).toHaveAttribute('data-role', 'user');
    await expect(messages.nth(0).locator('.chat-content')).toHaveText('Mein Mittagessen');
    await expect(messages.nth(1)).toHaveAttribute('data-role', 'assistant');
    await expect(messages.nth(1)).toContainText(PROPOSAL.message);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(page.getByTestId('proposal-item')).toHaveCount(2);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');

    expect(stub.requests).toHaveLength(1);
    const request = stub.requests[0];
    expect(request.url).toBe(`${aiBaseUrl(page)}/chat/completions`);
    expect(request.method).toBe('POST');
    expect(headerValue(request, 'authorization')).toBe(`Bearer ${TEST_AI_TOKEN}`);
    expect(headerValue(request, 'content-type')).toBe('application/json');
    expect(request.body.model).toBe(TEST_AI_MODEL);
    expect(request.body.stream).toBe(false);
    expect(request.body.messages).toHaveLength(2);
    expect(request.body.messages[0].role).toBe('system');
    expect(request.body.messages[0].content).toContain(
      '- Wenn ein Foto beigefügt ist, schätze die abgebildete Mahlzeit und beschreibe sie auf Deutsch.',
    );
    expect(request.body.messages[1]).toEqual({
      role: 'user',
      content: [
        {
          type: 'text',
          text: `${PHOTO_INSTRUCTION} Zusätzliche Beschreibung des Nutzers: Mein Mittagessen`,
        },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    });
    expect(request.bodyText).not.toContain(TEST_AI_TOKEN);
    expect(request.bodyText).toContain(marker);
    expectDiagnosticsNoPhotoLeaks(diagnostics, [marker, filename]);
    expect(await transientFindings(page, [marker, filename])).toEqual([]);
    expect(await tokenLeakReport(page, TEST_AI_TOKEN)).toEqual({
      dom: false,
      text: false,
      storage: false,
      cookie: false,
      cacheLeaks: [],
    });
    expect(await getCspViolations(page)).toEqual([]);

    // Reload keeps the stored text/proposal but never the transient preview.
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();
    await expect(page.getByTestId('chat-message').nth(0)).toContainText('Mein Mittagessen');

    // Confirm proposal: entries use the existing AI source and update metrics.
    await page.getByTestId('proposal-confirm').click();
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list')).toContainText('Haferflocken mit Milch');
    await expect(page.getByTestId('food-list')).toContainText('350 kcal');
    await expect(page.getByTestId('food-list')).toContainText('KI');
    await expect(page.getByTestId('movement-list')).toContainText('30 Minuten Joggen');
    await expect(page.getByTestId('movement-list')).toContainText('300 kcal');
    await expect(page.getByTestId('movement-list')).toContainText('KI');
    await expect(page.getByTestId('intake')).toHaveText('350 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('300 kcal');

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list')).toContainText('Haferflocken mit Milch');
    await expect(page.getByTestId('movement-list')).toContainText('30 Minuten Joggen');
    await expect(page.getByTestId('intake')).toHaveText('350 kcal');
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();

    const backup = await exportBackupFromSettings(page);
    expect(backup.json.schemaVersion).toBe(3);
    expect(backup.json.data.chatMessages.map((message) => message.content)).toEqual([
      'Mein Mittagessen',
      PROPOSAL.message,
    ]);
    expect(backup.json.data.chatTurns).toHaveLength(1);
    expect(backup.json.data.chatTurns[0].status).toBe('answered');
    expect(backup.json.data.foodProposals).toHaveLength(1);
    expect(backup.json.data.foodProposals[0].status).toBe('confirmed');
    expect(backup.json.data.foodEntries).toHaveLength(1);
    expect(backup.json.data.foodEntries[0]).toMatchObject({
      description: 'Haferflocken mit Milch',
      kcal: 350,
      source: 'ai',
    });
    expect(backup.json.data.movementEntries).toHaveLength(1);
    expect(backup.json.data.movementEntries[0]).toMatchObject({
      description: '30 Minuten Joggen',
      kcal: 300,
      source: 'ai',
    });
    expect(backup.text).not.toContain(TEST_AI_TOKEN);
    expectNoPhotoInBackup(backup, [marker, filename]);
    expect(dialogs).toBe(0);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-2: empty caption persists as Foto, clarification allows text follow-up without resending the image', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openConfiguredChat(page);

    const png = createPngBuffer({ width: 72, height: 54, pattern: 'gradient', seed: 11 });
    await choosePhoto(page, { name: 'foto-ohne-caption.png', mimeType: 'image/png', buffer: png });
    const dataUrl = await page.getByTestId('chat-photo-image').getAttribute('src');
    const marker = photoMarker(dataUrl);
    await expectNoSeparatePhotoSend(page);
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 2);

    const messages = page.getByTestId('chat-message');
    await expect(messages.nth(0).locator('.chat-content')).toHaveText('Foto');
    await expect(messages.nth(1).locator('.chat-content')).toHaveText(CLARIFICATION.message);
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();

    expect(stub.requests).toHaveLength(1);
    const first = stub.requests[0];
    expect(first.body.messages).toHaveLength(2);
    expect(first.body.messages[1]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: PHOTO_INSTRUCTION },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    });
    expect(first.bodyText).toContain(marker);

    stub.respondFixture('proposal.json');
    await sendChatMessage(page, 'Ein halber Teller');
    await waitForChatMessages(page, 4);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    expect(stub.requests).toHaveLength(2);
    const second = stub.requests[1];
    expect(second.body.messages).toHaveLength(4);
    expect(second.body.messages.map((message) => message.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ]);
    expect(second.body.messages[1].content).toBe('Foto');
    expect(second.body.messages[2].content).toBe(CLARIFICATION.message);
    expect(second.body.messages[3].content).toBe('Ein halber Teller');
    expect(JSON.stringify(second.body)).not.toContain('image_url');
    expect(second.bodyText).not.toContain(marker);
    expect(second.bodyText).not.toContain('data:image');

    expect(await transientFindings(page, [marker, 'foto-ohne-caption.png'])).toEqual([]);
    expectDiagnosticsNoPhotoLeaks(diagnostics, [marker, 'foto-ohne-caption.png']);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-2: shared chat-send routes text without photo, photo with preview and text after removing preview', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openConfiguredChat(page);

    // Empty text without a photo keeps the existing German validation error.
    await expectNoSeparatePhotoSend(page);
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('chat-error')).toHaveText(ERROR_MESSAGES.invalidMessage);
    await expect(page.getByTestId('chat-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    expect(stub.requests).toHaveLength(0);

    // Plain text without a photo uses the existing text send path, no image payload.
    await page.getByTestId('chat-input').fill('Nur eine Nachricht');
    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('chat-error')).toHaveText('');
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0].body.messages).toHaveLength(2);
    expect(stub.requests[0].body.messages[1]).toEqual({
      role: 'user',
      content: 'Nur eine Nachricht',
    });
    expect(JSON.stringify(stub.requests[0].body)).not.toContain('image_url');
    expect(stub.requests[0].bodyText).not.toContain('data:image');

    // With an active preview, chat-send sends the photo (+ caption), never text only.
    const png = createPngBuffer({ width: 52, height: 40, pattern: 'solid', seed: 3 });
    await choosePhoto(page, { name: 'text-oder-foto.png', mimeType: 'image/png', buffer: png });
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();
    const dataUrl = await page.getByTestId('chat-photo-image').getAttribute('src');
    await page.getByTestId('chat-input').fill('Mit Foto');
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(page.getByTestId('chat-photo-send')).toHaveCount(0);
    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 4);
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(stub.requests).toHaveLength(2);
    const photoUserMessage = stub.requests[1].body.messages.at(-1);
    expect(photoUserMessage.role).toBe('user');
    expect(Array.isArray(photoUserMessage.content)).toBe(true);
    expect(photoUserMessage.content[0].text).toContain('Mit Foto');
    expect(photoUserMessage.content).toContainEqual({
      type: 'image_url',
      image_url: { url: dataUrl },
    });
    expect(
      stub.requests[1].body.messages.filter(
        (message) => typeof message.content === 'string' && message.content === 'Mit Foto',
      ),
    ).toEqual([]);

    // Removing the preview discards the photo; chat-send then sends text only.
    await choosePhoto(page, { name: 'entfernt.png', mimeType: 'image/png', buffer: png });
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();
    await expect(page.getByTestId('chat-photo-send')).toHaveCount(0);
    await page.getByTestId('chat-photo-remove').click();
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    await page.getByTestId('chat-input').fill('Ohne Foto');
    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 6);
    expect(stub.requests).toHaveLength(3);
    const afterRemoveUserMessage = stub.requests[2].body.messages.at(-1);
    expect(afterRemoveUserMessage).toEqual({ role: 'user', content: 'Ohne Foto' });
    expect(JSON.stringify(stub.requests[2].body)).not.toContain('image_url');
    expect(JSON.stringify(stub.requests[2].body)).not.toContain('data:image');
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-2/FR-3: caption boundaries 2000 accepted and 2001 rejected without request or persistence', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openConfiguredChat(page);

    const png = createPngBuffer({ width: 56, height: 42, pattern: 'solid' });
    await choosePhoto(page, { name: 'caption-grenze.png', mimeType: 'image/png', buffer: png });
    const caption2000 = 'a'.repeat(2000);
    await page.getByTestId('chat-input').fill(caption2000);
    await expectNoSeparatePhotoSend(page);
    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('chat-message').nth(0).locator('.chat-content')).toHaveText(
      caption2000,
    );
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0].body.messages[1].content[0].text).toBe(
      `${PHOTO_INSTRUCTION} Zusätzliche Beschreibung des Nutzers: ${caption2000}`,
    );
    await expect(page.getByTestId('chat-error')).toHaveText('');

    await choosePhoto(page, { name: 'caption-zu-lang.png', mimeType: 'image/png', buffer: png });
    const caption2001 = 'b'.repeat(2001);
    await page.getByTestId('chat-input').fill(caption2001);
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('chat-error')).toHaveText(ERROR_MESSAGES.invalidMessage);
    await expect(page.getByTestId('chat-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();
    await expect(page.getByTestId('chat-photo-image')).toHaveAttribute(
      'src',
      /^data:image\/jpeg;base64,/,
    );
    await expect(page.getByTestId('chat-message')).toHaveCount(2);
    await expect(page.getByTestId('chat-input')).toHaveValue(caption2001);
    expect(stub.requests).toHaveLength(1);

    await page.getByTestId('chat-photo-remove').click();
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    await expect(page.getByTestId('chat-error')).toHaveText('');

    const backup = await exportBackupFromSettings(page);
    expect(backup.json.data.chatMessages).toHaveLength(2);
    expect(backup.json.data.chatMessages[0].content).toBe(caption2000);
    expect(backup.text).not.toContain(caption2001);
    expectNoPhotoInBackup(backup, ['caption-zu-lang.png']);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-3/NFR-1/NFR-2: inference failures retain preview/caption with German alert, write nothing and remove discards', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    await openConfiguredChat(page);

    const preview = page.getByTestId('chat-photo-preview');
    const image = page.getByTestId('chat-photo-image');
    const error = page.getByTestId('chat-error');
    const markers = [];

    const scenarios = [
      {
        name: 'server-fehler.png',
        setup: () =>
          stub.respondStatus(
            500,
            JSON.stringify({ error: RAW_PROVIDER_SECRET, token: TEST_AI_TOKEN }),
          ),
      },
      {
        name: 'kaputtes-json.png',
        setup: () => stub.respondRaw('{"choices":[', { status: 200 }),
      },
      {
        name: 'ungueltiger-vertrag.png',
        setup: () =>
          stub.respondRaw(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: JSON.stringify({
                      kind: 'proposal',
                      message: 'Leerer Vorschlag',
                      items: [],
                    }),
                  },
                },
              ],
            }),
            { status: 200 },
          ),
      },
    ];

    let expectedRequests = 0;
    for (const [index, scenario] of scenarios.entries()) {
      scenario.setup();
      const png = createPngBuffer({
        width: 64 + index,
        height: 48,
        pattern: 'gradient',
        seed: 20 + index,
      });
      await choosePhoto(page, {
        name: scenario.name,
        mimeType: 'image/png',
        buffer: png,
      });
      await expect(preview).toBeVisible();
      const dataUrl = await image.getAttribute('src');
      const marker = photoMarker(dataUrl);
      markers.push(marker, scenario.name);

      await page.getByTestId('chat-input').fill('Fehlerfall');
      await expectNoSeparatePhotoSend(page);
      await page.getByTestId('chat-send').click();
      await expect(error).toHaveText(ERROR_MESSAGES.inferenceFailed);
      await expect(error).toHaveAttribute('role', 'alert');
      await expect(error).not.toContainText('POST');
      expectedRequests += 1;
      expect(stub.requests).toHaveLength(expectedRequests);

      await expect(preview).toBeVisible();
      expect(await image.getAttribute('src')).toBe(dataUrl);
      await expect(page.getByTestId('chat-input')).toHaveValue('Fehlerfall');
      await expect(page.getByTestId('chat-input')).toBeEnabled();
      await expect(page.getByTestId('chat-send')).toBeEnabled();
      await expect(page.getByTestId('chat-photo-remove')).toBeEnabled();
      await expect(page.getByTestId('chat-message')).toHaveCount(0);
      await expect(page.getByTestId('ai-error')).toHaveCount(0);
      await expect(page.getByTestId('ai-retry')).toHaveCount(0);
      await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
      await expect(page.getByTestId('proposal-review')).toHaveCount(0);
      await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
      await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);

      expect(
        await transientFindings(page, [marker, scenario.name], { includeDom: false }),
      ).toEqual([]);
      const html = await page.locator('html').innerHTML();
      expect(html).not.toContain(RAW_PROVIDER_SECRET);
      expect(html).not.toContain(TEST_AI_TOKEN);

      // Remove after failure discards preview/caption and sends no further request.
      await page.getByTestId('chat-photo-remove').click();
      await expect(preview).toBeHidden();
      expect(await image.getAttribute('src')).toBeNull();
      await expect(error).toHaveText('');
      expect(stub.requests).toHaveLength(expectedRequests);
      expect(await transientFindings(page, [marker, scenario.name])).toEqual([]);
    }

    const backup = await exportBackupFromSettings(page);
    for (const key of [
      'foodEntries',
      'movementEntries',
      'chatMessages',
      'chatTurns',
      'foodProposals',
      'proposalItems',
    ]) {
      expect(backup.json.data[key]).toEqual([]);
    }
    expectNoPhotoInBackup(backup, [...markers, RAW_PROVIDER_SECRET, TEST_AI_TOKEN]);
    expect(diagnostics.consoleText()).not.toContain(RAW_PROVIDER_SECRET);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-3/NFR-2: retry after inference failure clears preview and persists exactly one success turn', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondStatus(500, '{"error":"kaputt"}');
    await openConfiguredChat(page);

    const filename = 'retry-foto-5555.png';
    const png = createPngBuffer({ width: 80, height: 60, pattern: 'gradient', seed: 41 });
    await choosePhoto(page, { name: filename, mimeType: 'image/png', buffer: png });
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();
    const dataUrl = await page.getByTestId('chat-photo-image').getAttribute('src');
    const marker = photoMarker(dataUrl);

    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('chat-error')).toHaveText(ERROR_MESSAGES.inferenceFailed);
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(page.getByTestId('chat-photo-remove')).toBeEnabled();
    expect(stub.requests).toHaveLength(1);

    stub.respondFixture('proposal.json');
    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();
    await expect(page.getByTestId('chat-error')).toHaveText('');
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
    expect(stub.requests).toHaveLength(2);
    const retried = stub.requests[1];
    expect(retried.body.messages).toHaveLength(2);
    expect(retried.body.messages[1]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: PHOTO_INSTRUCTION },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    });
    expect(marker.length).toBeGreaterThan(20);
    expect(await transientFindings(page, [marker, filename])).toEqual([]);
    expectDiagnosticsNoPhotoLeaks(diagnostics, [marker, filename]);

    const backup = await exportBackupFromSettings(page);
    expect(backup.json.data.chatMessages).toHaveLength(2);
    expect(backup.json.data.chatTurns).toHaveLength(1);
    expect(backup.json.data.chatTurns[0].status).toBe('answered');
    expect(backup.json.data.foodProposals).toHaveLength(1);
    expect(backup.json.data.proposalItems).toHaveLength(2);
    expect(backup.json.data.foodEntries).toEqual([]);
    expect(backup.json.data.movementEntries).toEqual([]);
    expectNoPhotoInBackup(backup, [marker, filename]);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-3/NFR-2: delayed send disables controls, ignores stale change, double click sends once and status is announced', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    const held = stub.hold({ fixture: 'proposal.json' });
    const received = held.waitForRequest();
    await openConfiguredChat(page);

    const filename = 'busy-foto-7777.png';
    const png = createPngBuffer({ width: 76, height: 56, pattern: 'gradient', seed: 51 });
    await choosePhoto(page, { name: filename, mimeType: 'image/png', buffer: png });
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();
    const dataUrl = await page.getByTestId('chat-photo-image').getAttribute('src');
    const marker = photoMarker(dataUrl);
    await page.getByTestId('chat-input').fill('Doppelklick');

    await expectNoSeparatePhotoSend(page);
    await page.evaluate(() => {
      const button = document.querySelector('[data-testid="chat-send"]');
      button.click();
      button.click();
    });
    const requestRecord = await received;

    await expect(page.getByTestId('chat-photo-status')).toHaveText(PHOTO_EVALUATING);
    await expect(page.getByTestId('chat-photo-status')).toHaveAttribute('role', 'status');
    expect(stub.requests).toHaveLength(1);
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-select')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-input')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-send')).toHaveCount(0);
    await expect(page.getByTestId('chat-photo-remove')).toBeDisabled();
    await expect(page.getByTestId('chat-clear-history')).toBeDisabled();

    // A stale change event while busy is ignored and resets the file input.
    await chooseSyntheticPhoto(page, {
      name: 'stale-change.png',
      mimeType: 'image/png',
      content: 'x',
    });
    expect(await page.getByTestId('chat-photo-input').inputValue()).toBe('');
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBe(dataUrl);
    await expect(page.getByTestId('chat-error')).toHaveText('');
    await expect(page.getByTestId('chat-photo-status')).toHaveText(PHOTO_EVALUATING);
    expect(stub.requests).toHaveLength(1);

    held.release();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();
    await expect(page.getByTestId('chat-photo-status')).toHaveText('');
    await expect(page.getByTestId('chat-error')).toHaveText('');
    await expect(page.getByTestId('chat-photo-select')).toBeEnabled();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(page.getByTestId('chat-photo-send')).toHaveCount(0);
    expect(stub.requests).toHaveLength(1);
    expect(requestRecord.body.messages[1].content[1].image_url.url).toBe(dataUrl);
    expect(stub.requests[0].bodyText).toContain(marker);
    expect(await transientFindings(page, [marker, 'stale-change.png'])).toEqual([]);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-3/FR-4: offline disables select/send, keeps remove usable, preserves preview and recovers online', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openConfiguredChat(page);

    const preview = page.getByTestId('chat-photo-preview');
    const select = page.getByTestId('chat-photo-select');
    const input = page.getByTestId('chat-photo-input');
    const filename = 'offline-foto-8888.png';
    const png = createPngBuffer({ width: 68, height: 52, pattern: 'gradient', seed: 61 });

    await choosePhoto(page, { name: filename, mimeType: 'image/png', buffer: png });
    await expect(preview).toBeVisible();

    await setOffline(context, page, true);
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('ai-unavailable')).toBeVisible();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(select).toBeDisabled();
    await expect(input).toBeDisabled();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-send')).toHaveCount(0);
    await expect(page.getByTestId('chat-photo-remove')).toBeEnabled();
    await expect(preview).toBeVisible();
    expect(stub.requests).toHaveLength(0);

    // Removing the preview works while offline and sends nothing.
    await page.getByTestId('chat-photo-remove').click();
    await expect(preview).toBeHidden();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();
    expect(await input.inputValue()).toBe('');
    expect(stub.requests).toHaveLength(0);

    await setOffline(context, page, false);
    await expect(page.getByTestId('network-status')).toHaveText('Online');
    await expect(select).toBeEnabled();
    await expect(input).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();

    // Selecting again, going offline and back keeps the preview and allows send.
    await choosePhoto(page, { name: filename, mimeType: 'image/png', buffer: png });
    await expect(preview).toBeVisible();
    const dataUrl = await page.getByTestId('chat-photo-image').getAttribute('src');
    const marker = photoMarker(dataUrl);

    await setOffline(context, page, true);
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-remove')).toBeEnabled();
    await expect(preview).toBeVisible();
    await setOffline(context, page, false);
    await expect(select).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(preview).toBeVisible();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBe(dataUrl);

    await page.getByTestId('chat-input').fill('Offline dann online');
    await expectNoSeparatePhotoSend(page);
    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 2);
    await expect(preview).toBeHidden();
    await expect(page.getByTestId('chat-message').nth(0)).toContainText('Offline dann online');
    expect(stub.requests).toHaveLength(1);
    expect(await transientFindings(page, [marker, filename])).toEqual([]);
    expectDiagnosticsNoPhotoLeaks(diagnostics, [marker, filename]);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-3: failed latest turn disables photo actions and keeps fallback text-only until retry resolves', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondStatus(500, '{"error":"kaputt"}');
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Fehlerhafte Anfrage');
    await expect(page.getByTestId('ai-error')).toHaveText(ERROR_MESSAGES.inferenceFailed);
    await expect(page.getByTestId('ai-retry')).toBeVisible();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(
      page.getByTestId('manual-fallback').locator('input[type="file"]'),
    ).toHaveCount(0);
    await expect(
      page.getByTestId('manual-fallback').locator('[data-testid^="chat-photo"]'),
    ).toHaveCount(0);
    await expect(page.getByTestId('chat-photo-select')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-input')).toBeDisabled();
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('ai-retry')).toBeVisible();
    await expect(page.getByTestId('chat-photo-select')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-input')).toBeDisabled();

    stub.respondFixture('proposal.json');
    await page.getByTestId('ai-retry').click();
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(page.getByTestId('chat-photo-select')).toBeEnabled();
    await expect(page.getByTestId('chat-photo-input')).toBeEnabled();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-3: persisted pending turn disables photo actions after backup restore', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    await openConfiguredChat(page);

    const pendingBackup = createValidBackup((backup) => {
      backup.data.chatMessages = [
        {
          id: 1,
          role: 'user',
          content: 'Offene Anfrage',
          createdAt: '2026-05-15T09:00:00.000Z',
        },
      ];
      backup.data.chatTurns = [
        {
          id: 1,
          userMessageId: 1,
          assistantMessageId: null,
          targetDate: '2026-05-15',
          status: 'pending',
          errorKind: null,
          errorStatus: null,
          createdAt: '2026-05-15T09:00:00.100Z',
          updatedAt: '2026-05-15T09:00:00.100Z',
        },
      ];
      backup.data.foodProposals = [];
      backup.data.proposalItems = [];
      backup.data.foodEntries = [];
      backup.data.movementEntries = [];
    });

    await navigate(page, 'settings');
    await importBackupAndReload(page, pendingBackup, 'pending-backup.json');
    await waitForChatMessages(page, 1);
    await expect(page.getByTestId('chat-message').nth(0)).toContainText('Offene Anfrage');
    await expect(page.getByTestId('chat-photo-select')).toBeDisabled();
    await expect(page.getByTestId('chat-photo-input')).toBeDisabled();
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('chat-input')).toHaveAttribute(
      'placeholder',
      'Bitte aktuellen Durchlauf abschließen',
    );
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    expect(stub.requests).toHaveLength(0);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-1/FR-4/NFR-1: active preview stays in memory only; remove, navigation and reload discard it without requests or persistent changes', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    await openConfiguredChat(page);
    await waitForServiceWorker(page);

    const normalizeCaches = (snapshot) => ({
      names: [...snapshot.names].sort(),
      entries: Object.fromEntries(
        Object.entries(snapshot.entries).map(([name, urls]) => [name, [...urls].sort()]),
      ),
    });
    const storageBefore = await storageSnapshot(page);
    const cachesBefore = normalizeCaches(await getStoredCacheUrls(page));
    const databasesBefore = await page.evaluate(async () =>
      (await indexedDB.databases()).map((entry) => entry.name).sort(),
    );

    const filename = 'transient-preview-9001.png';
    const png = createPngBuffer({ width: 70, height: 50, pattern: 'gradient', seed: 31 });
    await choosePhoto(page, { name: filename, mimeType: 'image/png', buffer: png });
    const preview = page.getByTestId('chat-photo-preview');
    const image = page.getByTestId('chat-photo-image');
    await expect(preview).toBeVisible();
    const dataUrl = await image.getAttribute('src');
    const marker = photoMarker(dataUrl);

    const matchingAttributes = await page.evaluate(
      ({ needle }) =>
        [...document.querySelectorAll('*')].flatMap((element) =>
          [...element.attributes]
            .filter((attribute) => attribute.value.includes(needle))
            .map(
              (attribute) =>
                `${element.dataset?.testid ?? element.tagName}:${attribute.name}`,
            ),
        ),
      { needle: marker },
    );
    expect(matchingAttributes).toEqual(['chat-photo-image:src']);
    expect(
      await transientFindings(page, [marker, filename], { includeDom: false }),
    ).toEqual([]);
    expect(await storageSnapshot(page)).toEqual(storageBefore);
    expect(normalizeCaches(await getStoredCacheUrls(page))).toEqual(cachesBefore);
    expect(
      await page.evaluate(async () =>
        (await indexedDB.databases()).map((entry) => entry.name).sort(),
      ),
    ).toEqual(databasesBefore);
    expect(stub.requests).toHaveLength(0);
    expect(
      diagnostics.requests.filter((request) => request.url.endsWith('/chat/completions')),
    ).toEqual([]);

    await page.getByTestId('chat-photo-remove').click();
    await expect(preview).toBeHidden();
    expect(await image.getAttribute('src')).toBeNull();
    expect(await transientFindings(page, [marker, filename])).toEqual([]);
    expect(await storageSnapshot(page)).toEqual(storageBefore);
    expect(normalizeCaches(await getStoredCacheUrls(page))).toEqual(cachesBefore);
    expect(stub.requests).toHaveLength(0);

    await choosePhoto(page, { name: filename, mimeType: 'image/png', buffer: png });
    await expect(preview).toBeVisible();
    const secondDataUrl = await image.getAttribute('src');
    const secondMarker = photoMarker(secondDataUrl);
    await navigate(page, 'profile');
    await expect(page.getByTestId('chat-photo-preview')).toHaveCount(0);
    expect(await transientFindings(page, [secondMarker, filename])).toEqual([]);
    await navigate(page, 'today');
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();
    expect(stub.requests).toHaveLength(0);

    await choosePhoto(page, { name: filename, mimeType: 'image/png', buffer: png });
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();
    const thirdDataUrl = await page.getByTestId('chat-photo-image').getAttribute('src');
    const thirdMarker = photoMarker(thirdDataUrl);
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();
    expect(await transientFindings(page, [marker, secondMarker, thirdMarker, filename])).toEqual(
      [],
    );
    expect(stub.requests).toHaveLength(0);
    expect(
      diagnostics.requests.filter((request) => request.url.endsWith('/chat/completions')),
    ).toEqual([]);
    for (const request of diagnostics.requests) {
      const url = new URL(request.url);
      expect(url.origin).toBe(new URL(page.url()).origin);
      expect(url.pathname.startsWith('/smarter-eat/')).toBe(true);
    }
    expectDiagnosticsNoPhotoLeaks(diagnostics, [marker, secondMarker, thirdMarker, filename]);
    expect(await getCspViolations(page)).toEqual([]);

    const backup = await exportBackupFromSettings(page);
    for (const key of [
      'foodEntries',
      'movementEntries',
      'chatMessages',
      'chatTurns',
      'foodProposals',
      'proposalItems',
    ]) {
      expect(backup.json.data[key]).toEqual([]);
    }
    expectNoPhotoInBackup(backup, [marker, secondMarker, thirdMarker, filename]);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-4/NFR-2/NFR-4: photo backup contains only text, import restores text without image, schema remains v3', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);

    const filename = 'backup-foto-1234.png';
    const png = createPngBuffer({ width: 78, height: 58, pattern: 'gradient', seed: 71 });
    await choosePhoto(page, { name: filename, mimeType: 'image/png', buffer: png });
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();
    const dataUrl = await page.getByTestId('chat-photo-image').getAttribute('src');
    const marker = photoMarker(dataUrl);
    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();

    const backup = await exportBackupFromSettings(page);
    expect(backup.json.format).toBe('smarter-eat-backup');
    expect(backup.json.formatVersion).toBe(1);
    expect(backup.json.schemaVersion).toBe(3);
    expect(backup.json.data.chatMessages.map((message) => message.content)).toEqual([
      'Foto',
      PROPOSAL.message,
    ]);
    expect(backup.json.data.chatTurns).toHaveLength(1);
    expect(backup.json.data.chatTurns[0].status).toBe('answered');
    expect(backup.json.data.foodProposals).toHaveLength(1);
    expect(backup.json.data.foodProposals[0].status).toBe('pending');
    expect(backup.json.data.proposalItems).toHaveLength(2);
    expect(backup.json.data.foodEntries).toEqual([]);
    expect(backup.json.data.movementEntries).toEqual([]);
    expectNoPhotoInBackup(backup, [marker, filename]);

    // Importing the backup restores plain text/proposal without any image.
    await importBackupAndReload(page, backup.text, 'photo-backup.json');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('chat-message').nth(0).locator('.chat-content')).toHaveText(
      'Foto',
    );
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(page.getByTestId('proposal-item')).toHaveCount(2);
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(await page.getByTestId('chat-photo-image').getAttribute('src')).toBeNull();
    expect(await transientFindings(page, [marker, filename])).toEqual([]);
    await page.getByTestId('proposal-confirm').click();
    await expect(page.getByTestId('food-list')).toContainText('Haferflocken mit Milch');
    await expect(page.getByTestId('movement-list')).toContainText('30 Minuten Joggen');

    const migrations = readRepoText('src/smarter-eat/local-store/boundary/migrations.js');
    expect(migrations).toContain('export const SCHEMA_VERSION = 3;');
    expect(migrations).not.toMatch(/photo|image|dataUrl|base64/i);
    const backupEntity = readRepoText(
      'src/smarter-eat/data-backup/entity/backup-document.js',
    );
    const backupControl = readRepoText(
      'src/smarter-eat/data-backup/control/backup-management.js',
    );
    expect(backupEntity).not.toMatch(/photo|image|dataUrl|base64/i);
    expect(backupControl).not.toMatch(/photo|image|dataUrl|base64/i);

    const schema = await page.evaluate(async () => {
      const base = `${location.origin}/smarter-eat/src/smarter-eat`;
      const { createLocalDatabase } = await import(
        `${base}/local-store/boundary/local-database.js`
      );
      const { loadPGliteClass } = await import(
        `${base}/local-store/boundary/pglite-loader.js`
      );
      const PGliteClass = await loadPGliteClass();
      const db = await createLocalDatabase({
        PGliteClass,
        dataDir: `idb://smarter-eat-photo-schema-${crypto.randomUUID()}`,
      });
      try {
        const migrationRows = await db.many(
          'SELECT version FROM schema_migration ORDER BY version',
        );
        const columnRows = await db.many(
          "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'",
        );
        const tableRows = await db.many(
          "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
        );
        return {
          versions: migrationRows.map((row) => Number(row.version)),
          columns: columnRows.map((row) => `${row.table_name}.${row.column_name}`),
          tables: tableRows.map((row) => row.tablename),
        };
      } finally {
        await db.close();
      }
    });
    expect(schema.versions).toEqual([1, 2, 3]);
    expect(schema.columns.filter((column) => /photo|image|base64|data_url/i.test(column))).toEqual(
      [],
    );
    expect(schema.tables).toEqual([
      'app_settings',
      'calorie_recommendation',
      'chat_message',
      'chat_turn',
      'day',
      'food_entry',
      'food_proposal',
      'inference_config',
      'movement_entry',
      'profile',
      'proposal_item',
      'schema_migration',
    ]);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('NFR-3/FR-1: photo preview has no serious axe violations and is keyboard operable', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);

    const select = page.getByTestId('chat-photo-select');
    const preview = page.getByTestId('chat-photo-preview');
    const image = page.getByTestId('chat-photo-image');
    const png = createPngBuffer({ width: 84, height: 64, pattern: 'gradient', seed: 81 });

    await tabToTestId(page, 'chat-photo-select');
    await expect(select).toBeFocused();
    const focusStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(focusStyle.outlineWidth).not.toBe('0px');
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.keyboard.press('Enter'),
    ]);
    await chooser.setFiles({ name: 'tastatur.png', mimeType: 'image/png', buffer: png });
    await expect(preview).toBeVisible();
    await expect(image).toHaveAttribute('alt', PHOTO_ALT);
    await expect(page.getByTestId('chat-photo-note')).toHaveText(PHOTO_NOTE);
    await expect(page.getByTestId('chat-photo-status')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('chat-error')).toHaveAttribute('role', 'alert');
    await expectNoSeparatePhotoSend(page);
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(page.getByTestId('chat-photo-remove')).toHaveText('Foto entfernen');

    const previewViolations = await seriousViolations(page);
    expect(
      previewViolations,
      `Axe serious/critical im Foto-Vorschauzustand: ${JSON.stringify(previewViolations, null, 2)}`,
    ).toEqual([]);

    await tabToTestId(page, 'chat-photo-remove');
    await page.keyboard.press('Enter');
    await expect(preview).toBeHidden();
    await expect(select).toBeFocused();

    await tabToTestId(page, 'chat-photo-select');
    await expect(select).toBeFocused();
    const [secondChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.keyboard.press('Enter'),
    ]);
    await secondChooser.setFiles({
      name: 'tastatur.png',
      mimeType: 'image/png',
      buffer: png,
    });
    await expect(preview).toBeVisible();
    await tabToTestId(page, 'chat-send');
    await expect(page.getByTestId('chat-send')).toBeFocused();
    await page.keyboard.press('Enter');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(preview).toBeHidden();

    const resultViolations = await seriousViolations(page);
    expect(
      resultViolations,
      `Axe serious/critical nach Foto-Vorschlag: ${JSON.stringify(resultViolations, null, 2)}`,
    ).toEqual([]);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('NFR-3/NFR-5: 360px viewport shows photo preview and proposal without horizontal overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);

    const png = createPngBuffer({ width: 900, height: 600, pattern: 'gradient', seed: 91 });
    await choosePhoto(page, { name: 'mobil-foto.png', mimeType: 'image/png', buffer: png });
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();

    let metrics = await horizontalOverflow(page);
    expect(
      metrics.overflow,
      `Horizontaler Überlauf bei Foto-Vorschau 360px: ${JSON.stringify(metrics)}`,
    ).toBeLessThanOrEqual(0);
    await expectNoSeparatePhotoSend(page);
    const controlBoxes = await page
      .locator(
        '[data-testid="chat-photo-select"], [data-testid="chat-send"], [data-testid="chat-photo-remove"]',
      )
      .evaluateAll((elements) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, width: rect.width };
        }),
      );
    expect(controlBoxes).toHaveLength(3);
    for (const box of controlBoxes) {
      expect(box.width).toBeGreaterThan(0);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(360.5);
    }

    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    metrics = await horizontalOverflow(page);
    expect(
      metrics.overflow,
      `Horizontaler Überlauf bei Foto-Vorschlag 360px: ${JSON.stringify(metrics)}`,
    ).toBeLessThanOrEqual(0);
  });

  test('NFR-5: 1-2 MiB photo previews within 2s, downscales to 1024px, sends within 2s and oversized is rejected without decode', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await page.goto('./');
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await page.getByTestId('profile-sex').selectOption('male');
    await page.getByTestId('profile-age').fill('30');
    await page.getByTestId('profile-height').fill('180');
    await page.getByTestId('profile-weight').fill('80');
    await page.getByTestId('profile-goal-offset').fill('');
    await page.getByTestId('profile-save').click();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await configureAi(page);
    await gotoChatReady(page);

    const png = createPngBuffer({
      width: 1100,
      height: 450,
      pattern: 'noise',
      seed: 99,
    });
    expect(png.length).toBeGreaterThan(1024 * 1024);
    expect(png.length).toBeLessThan(2 * 1024 * 1024);

    const previewStart = Date.now();
    await choosePhoto(page, {
      name: 'performance-foto.png',
      mimeType: 'image/png',
      buffer: png,
    });
    await expect(page.getByTestId('chat-photo-preview')).toBeVisible();
    await expect(page.getByTestId('chat-photo-image')).toHaveAttribute(
      'src',
      /^data:image\/jpeg;base64,/,
    );
    const previewMs = Date.now() - previewStart;
    const state = await previewState(page);
    expect(state.src.length).toBeLessThanOrEqual(4 * 1024 * 1024);
    expect(Math.max(state.naturalWidth, state.naturalHeight)).toBeLessThanOrEqual(1024);
    expect(Math.max(state.naturalWidth, state.naturalHeight)).toBe(1024);
    expect(previewMs).toBeLessThan(2000);

    await page.getByTestId('chat-input').fill('Performance Foto');
    const sendStart = Date.now();
    await page.getByTestId('chat-send').click();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    const sendMs = Date.now() - sendStart;
    expect(sendMs).toBeLessThan(2000);
    console.log(
      `[perf photo] input=${png.length}B preview=${previewMs}ms send=${sendMs}ms output=${state.src.length}B outputDims=${state.naturalWidth}x${state.naturalHeight}`,
    );

    const oversizedStart = Date.now();
    await chooseSyntheticPhoto(page, {
      name: 'zu-gross.png',
      mimeType: 'image/png',
      content: 'x',
      size: 10 * 1024 * 1024 + 1,
    });
    await expect(page.getByTestId('chat-error')).toHaveText(ERROR_MESSAGES.tooLarge);
    const oversizedMs = Date.now() - oversizedStart;
    expect(oversizedMs).toBeLessThan(2000);
    await expect(page.getByTestId('chat-photo-preview')).toBeHidden();
    expect(stub.requests).toHaveLength(1);
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });

  test('FR-5/NFR-4/NFR-6: PWA v9 precaches photo modules, offline reload works and README/package docs are updated', async ({
    page,
    context,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const sw = readRepoText('sw.js');
    expect(sw).toContain("const CACHE_VERSION = 'v9';");
    expect(sw).toContain('const CACHE_NAME = `smarter-eat-shell-${CACHE_VERSION}`;');
    expect(sw).toContain(
      "'./src/smarter-eat/chat-nutrition/entity/meal-photo.js'",
    );
    expect(sw).toContain(
      "'./src/smarter-eat/chat-nutrition/boundary/photo-input.js'",
    );

    const precacheMatch = sw.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
    expect(precacheMatch, 'PRECACHE_URLS in sw.js').not.toBeNull();
    const precacheUrls = [...precacheMatch[1].matchAll(/'(\.\/[^']+)'/g)].map(
      (entry) => entry[1],
    );
    const runtimePaths = [
      'index.html',
      'manifest.webmanifest',
      ...listRepoFiles('styles'),
      ...listRepoFiles('icons'),
      ...listRepoFiles('src'),
      ...listRepoFiles('vendor/pglite'),
    ].sort();
    expect(
      precacheUrls.map((relative) => relative.replace(/^\.\//, '')).sort(),
    ).toEqual(runtimePaths);

    const readme = readRepoText('README.md');
    for (const expectedText of [
      "'v9'",
      'smarter-eat-shell-v9',
      'Foto hinzufügen',
      '„Senden“',
      'accept="image/*"',
      'capture="environment"',
      'maximal 10 MB',
      '1024 px',
      'nicht lokal gespeichert',
      'Bilder unterstützen',
      'flüchtig',
      'nie in PGlite/IndexedDB/localStorage/sessionStorage/Cache Storage/Sicherungen',
    ]) {
      expect(readme, `README enthält ${expectedText}`).toContain(expectedText);
    }
    // FR-2/FR-4: no separate "Foto senden" UI instruction remains.
    expect(readme, 'README enthält kein separates „Foto senden“ mehr').not.toContain(
      'Foto senden',
    );

    // FR-2/FR-4: runtime source contains no removed photo-send control or hook.
    for (const file of listRepoFiles('src')) {
      const source = readRepoText(file);
      expect(source, `${file} enthält chat-photo-send`).not.toContain('chat-photo-send');
      expect(source, `${file} enthält photoSendButton`).not.toContain('photoSendButton');
      expect(source, `${file} enthält „Foto senden“`).not.toContain('Foto senden');
    }
    const chatView = readRepoText('src/smarter-eat/chat-nutrition/boundary/chat-view.js');
    expect(chatView).toContain("sendButton.textContent = 'Senden';");
    expect(chatView).toContain('sendButton.disabled = !canInteract;');
    expect(chatView).toContain('chatConversation.sendPhotoMessage({');
    expect(chatView).toContain('chatConversation.sendMessage(chatInput.value');

    const pkg = JSON.parse(readRepoText('package.json'));
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.scripts.build).toBeUndefined();
    expect(
      Object.keys(pkg.devDependencies ?? {}).filter((name) =>
        /^(?:vite|webpack|rollup|esbuild|parcel|browserify)$/i.test(name),
      ),
    ).toEqual([]);

    const html = readRepoText('index.html');
    expect(html).toContain("img-src 'self' data:");
    expect(html).not.toContain('blob:');

    await startAppWithProfile(page);
    await waitForServiceWorker(page);
    const cacheName = serviceWorkerCacheName();
    expect(cacheName).toBe('smarter-eat-shell-v9');
    const stored = await getStoredCacheUrls(page);
    expect(stored.names).toContain(cacheName);
    expect(
      stored.names.filter((name) => name.startsWith('smarter-eat-shell-')),
    ).toEqual([cacheName]);
    const cachedPaths = stored.entries[cacheName]
      .map((url) => new URL(url).pathname)
      .sort();
    const expectedPaths = precacheUrls
      .map((relative) => new URL(relative, page.url()).pathname)
      .sort();
    expect(cachedPaths).toEqual(expectedPaths);
    for (const modulePath of [
      '/smarter-eat/src/smarter-eat/chat-nutrition/entity/meal-photo.js',
      '/smarter-eat/src/smarter-eat/chat-nutrition/boundary/photo-input.js',
    ]) {
      expect(cachedPaths).toContain(modulePath);
    }
    expect(
      stored.entries[cacheName].every((url) =>
        url.startsWith('http://127.0.0.1:4173/smarter-eat/'),
      ),
    ).toBe(true);

    for (const request of diagnostics.requests) {
      const url = new URL(request.url);
      expect(url.origin).toBe(new URL(page.url()).origin);
      expect(url.pathname.startsWith('/smarter-eat/')).toBe(true);
      expect(request.url).not.toMatch(/huggingface|cdn|unpkg|jsdelivr|googleapis/i);
    }

    await setOffline(context, page, true);
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('network-status')).toHaveText('Offline');
    await expect(page.getByTestId('chat-photo-select')).toContainText('Foto hinzufügen');
    await expect(page.getByTestId('chat-photo-input')).toHaveAttribute('accept', 'image/*');
    expect(diagnostics.pageErrors).toEqual([]);
    expect(await getCspViolations(page)).toEqual([]);
  });
});
