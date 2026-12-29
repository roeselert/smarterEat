import { describe, expect, it, vi } from 'vitest';
import {
  backupErrorMessage,
  mountDataBackupSection,
} from '../../../src/smarter-eat/data-backup/boundary/backup-section.js';

const TOKEN_NOTE =
  'Der API-Token wird aus Sicherheitsgründen nicht exportiert. Beim Import bleibt der aktuell gespeicherte Token erhalten, während Basis-URL und Modell aus der Sicherung übernommen werden. Auf einem anderen Gerät musst du den Token in den Einstellungen erneut eingeben.';
const CONFIRMATION_WARNING =
  'Alle vorhandenen Daten werden durch die Sicherung ersetzt. Der aktuelle API-Token bleibt erhalten.';
const EXPORT_STATUS = 'Sicherung wurde exportiert.';
const IMPORT_STATUS = 'Daten importiert. Seite wird neu geladen …';
const FALLBACK_ERROR = 'Der Vorgang ist fehlgeschlagen. Bitte versuche es erneut.';

const ERROR_MESSAGES = {
  BACKUP_FILE_TYPE: 'Bitte wähle eine JSON-Datei (.json) aus.',
  BACKUP_FILE_TOO_LARGE: 'Die ausgewählte Datei ist zu groß für den Import.',
  BACKUP_FILE_READ_FAILED: 'Die ausgewählte Datei konnte nicht gelesen werden.',
  INVALID_BACKUP_JSON: 'Die ausgewählte Datei ist keine gültige JSON-Datei.',
  UNSUPPORTED_BACKUP_VERSION:
    'Diese Sicherungsdatei wird von dieser App-Version nicht unterstützt.',
  INVALID_BACKUP:
    'Die Sicherungsdatei ist ungültig oder beschädigt. Es wurden keine Daten verändert.',
  BACKUP_IMPORT_FAILED:
    'Der Import ist fehlgeschlagen. Deine vorhandenen Daten wurden nicht verändert.',
  BACKUP_FLUSH_FAILED:
    'Die Daten wurden importiert, konnten aber nicht sicher gespeichert werden. Beim Neuladen der Seite gehen sie möglicherweise verloren. Die Seite wird nicht automatisch neu geladen.',
  BACKUP_EXPORT_FAILED: 'Der Export ist fehlgeschlagen. Bitte versuche es erneut.',
};

const MAX_SIZE = 20 * 1024 * 1024;

function createFakeElement(tagName) {
  const listeners = new Map();
  const attributes = new Map();
  const element = {
    tagName: String(tagName).toUpperCase(),
    className: '',
    dataset: {},
    children: [],
    textContent: '',
    disabled: false,
    hidden: false,
    type: '',
    id: '',
    value: '',
    accept: '',
    tabIndex: 0,
    files: [],
    parent: null,
    clickCount: 0,
    removed: false,
    focused: false,
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    hasAttribute(name) {
      return attributes.has(name);
    },
    append(...nodes) {
      for (const node of nodes) {
        if (node && typeof node === 'object') {
          node.parent = this;
          this.children.push(node);
        }
      }
    },
    replaceChildren(...nodes) {
      for (const child of this.children) {
        child.parent = null;
      }
      this.children = [];
      this.append(...nodes);
    },
    remove() {
      this.removed = true;
      if (this.parent) {
        const index = this.parent.children.indexOf(this);
        if (index >= 0) {
          this.parent.children.splice(index, 1);
        }
        this.parent = null;
      }
    },
    removeChild(node) {
      const index = this.children.indexOf(node);
      if (index >= 0) {
        this.children.splice(index, 1);
        node.parent = null;
      }
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
      listeners.get(type).push(handler);
    },
    async dispatch(type, event = {}, options = {}) {
      if (this.disabled && !options.force) {
        return;
      }
      const handlers = listeners.get(type) ?? [];
      const fullEvent = { target: this, ...event };
      await Promise.all(handlers.map((handler) => handler(fullEvent)));
    },
    click() {
      this.clickCount += 1;
      const handlers = listeners.get('click') ?? [];
      for (const handler of handlers) {
        handler({ target: this });
      }
    },
    focus() {
      this.focused = true;
      const active = globalThis.document?.activeElement ?? null;
      if (active && active !== this) {
        active.focused = false;
      }
      if (globalThis.document) {
        globalThis.document.activeElement = this;
      }
    },
  };
  return element;
}

function installFakeDocument() {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const body = createFakeElement('body');
  const createdElements = [];
  const fakeDocument = {
    body,
    activeElement: null,
    createElement: (tagName) => {
      const element = createFakeElement(tagName);
      createdElements.push(element);
      return element;
    },
  };
  Object.defineProperty(globalThis, 'document', {
    value: fakeDocument,
    configurable: true,
    writable: true,
  });
  return {
    body,
    createdElements,
    restore() {
      if (previous) {
        Object.defineProperty(globalThis, 'document', previous);
      } else {
        delete globalThis.document;
      }
    },
  };
}

function find(root, predicate) {
  if (!root) {
    return null;
  }
  if (predicate(root)) {
    return root;
  }
  for (const child of root.children ?? []) {
    const found = find(child, predicate);
    if (found) {
      return found;
    }
  }
  return null;
}

function findByTestId(root, testId) {
  return find(root, (node) => node.dataset?.testid === testId);
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeFile({ name = 'backup.json', size = 10, text = '{}', textImpl } = {}) {
  const file = { name, size };
  if (textImpl !== undefined) {
    file.text = textImpl;
  } else if (text !== undefined) {
    file.text = async () => text;
  }
  return file;
}

function preparedEnvelope({ profile = true, counts = {} } = {}) {
  const makeRows = (count) => Array.from({ length: count }, (_, index) => ({ id: index + 1 }));
  const {
    days = 2,
    foodEntries = 3,
    movementEntries = 1,
    chatMessages = 4,
    chatTurns = 2,
    foodProposals = 1,
    proposalItems = 5,
  } = counts;
  return {
    format: 'smarter-eat-backup',
    formatVersion: 1,
    schemaVersion: 3,
    exportedAt: '2026-05-15T10:00:00.000Z',
    data: {
      profile: profile
        ? { sex: 'male', ageYears: 30, heightCm: 180, weightKg: 80, goalOffsetKcal: null }
        : null,
      days: makeRows(days),
      foodEntries: makeRows(foodEntries),
      movementEntries: makeRows(movementEntries),
      chatMessages: makeRows(chatMessages),
      chatTurns: makeRows(chatTurns),
      foodProposals: makeRows(foodProposals),
      proposalItems: makeRows(proposalItems),
      inferenceConfig: {
        baseUrl: 'https://router.huggingface.co/v1',
        model: 'test-model',
        updatedAt: '2026-05-15T08:30:00.000Z',
      },
      appSettings: {
        calorieRecommendationEnabled: true,
        updatedAt: '2026-05-15T09:55:00.000Z',
      },
      calorieRecommendations: [],
    },
  };
}

const FULL_SUMMARY =
  'Profil: vorhanden · Tage: 2 · Essenseinträge: 3 · Bewegungseinträge: 1 · Chat-Nachrichten: 4 · Chat-Durchläufe: 2 · Vorschläge: 1 · Vorschlagseinträge: 5';

function mountSection(container, overrides = {}) {
  const dataBackup = {
    exportData: vi.fn(async () => preparedEnvelope()),
    prepareImport: vi.fn(() => preparedEnvelope()),
    importData: vi.fn(async () => {}),
    ...overrides.dataBackup,
  };
  const reload = overrides.reload ?? vi.fn();
  const hasDownload = Object.prototype.hasOwnProperty.call(overrides, 'download');
  const download = hasDownload ? overrides.download : vi.fn();
  const options = { dataBackup, reload };
  if (!hasDownload || download !== undefined) {
    options.download = download;
  }
  Object.assign(options, overrides.options);
  const controller = mountDataBackupSection(container, options);
  return { dataBackup, reload, download, controller };
}

async function selectFile(fileInput, file) {
  fileInput.files = file ? [file] : [];
  await fileInput.dispatch('change', { target: { files: fileInput.files } });
}

describe('data-backup boundary (FR-1, FR-2, FR-3, NFR-1, NFR-4)', () => {
  it('maps all error codes to stable German messages (including exact BACKUP_FLUSH_FAILED) and falls back for unknown errors', () => {
    for (const [code, message] of Object.entries(ERROR_MESSAGES)) {
      expect(backupErrorMessage({ code })).toBe(message);
      expect(backupErrorMessage(Object.assign(new Error('raw'), { code }))).toBe(message);
    }
    expect(backupErrorMessage({ code: 'BACKUP_FLUSH_FAILED' })).toBe(
      'Die Daten wurden importiert, konnten aber nicht sicher gespeichert werden. Beim Neuladen der Seite gehen sie möglicherweise verloren. Die Seite wird nicht automatisch neu geladen.',
    );
    for (const error of [null, undefined, new Error('raw'), { code: 'UNKNOWN' }, { code: 42 }]) {
      expect(backupErrorMessage(error)).toBe(FALLBACK_ERROR);
    }
  });

  it('mounts the German Daten section with labels, roles, token note and test hooks', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const { controller, dataBackup } = mountSection(container);
      await expect(controller.ready).resolves.toBeUndefined();

      const section = findByTestId(container, 'data-section');
      expect(section).toBe(controller.element);
      expect(section.className).toBe('data-section');
      expect(section.getAttribute('aria-labelledby')).toBe('data-section-heading');

      const heading = find(section, (node) => node.tagName === 'H2');
      expect(heading.textContent).toBe('Daten');
      expect(heading.id).toBe('data-section-heading');

      expect(findByTestId(container, 'data-token-note').textContent).toBe(TOKEN_NOTE);
      expect(section.children.some((child) => child.textContent.includes('Sicherung exportieren'))).toBe(
        true,
      );

      const exportButton = findByTestId(container, 'data-export');
      expect(exportButton.tagName).toBe('BUTTON');
      expect(exportButton.type).toBe('button');
      expect(exportButton.textContent).toBe('Daten exportieren');
      expect(exportButton.disabled).toBe(false);
      expect(findByTestId(container, 'data-export-status').getAttribute('role')).toBe('status');
      const exportError = findByTestId(container, 'data-export-error');
      expect(exportError.getAttribute('role')).toBe('alert');
      expect(exportError.className).toBe('error');

      const fileInput = findByTestId(container, 'data-import-file');
      expect(fileInput.tagName).toBe('INPUT');
      expect(fileInput.type).toBe('file');
      expect(fileInput.accept).toBe('.json,application/json');
      expect(fileInput.getAttribute('aria-describedby')).toBe('data-import-file-hint');
      const label = find(container, (node) => node.tagName === 'LABEL');
      expect(label.textContent).toBe('Daten importieren');
      expect(label.htmlFor ?? label.getAttribute('for')).toBe(fileInput.id);
      const hint = find(container, (node) => node.id === 'data-import-file-hint');
      expect(hint.textContent).toBe('Backup-Datei (.json) auswählen');

      const confirmation = findByTestId(container, 'data-import-confirmation');
      expect(confirmation.hidden).toBe(true);
      expect(confirmation.children).toEqual([]);
      expect(findByTestId(container, 'data-import-summary')).toBeNull();
      expect(findByTestId(container, 'data-import-confirm')).toBeNull();
      expect(findByTestId(container, 'data-import-cancel')).toBeNull();

      expect(findByTestId(container, 'data-import-status').getAttribute('role')).toBe('status');
      const importError = findByTestId(container, 'data-import-error');
      expect(importError.getAttribute('role')).toBe('alert');
      expect(importError.className).toBe('error');
      expect(dataBackup.exportData).not.toHaveBeenCalled();
      expect(dataBackup.prepareImport).not.toHaveBeenCalled();

      controller.destroy();
      expect(container.children).toEqual([]);
    } finally {
      fake.restore();
    }
  });

  it('exports with injected download, correct filename/JSON/status and busy guard', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const envelope = preparedEnvelope();
      const gate = deferred();
      const exportData = vi.fn(() => gate.promise);
      const download = vi.fn();
      const { controller } = mountSection(container, { dataBackup: { exportData }, download });
      const exportButton = findByTestId(container, 'data-export');
      const fileInput = findByTestId(container, 'data-import-file');
      const status = findByTestId(container, 'data-export-status');
      const error = findByTestId(container, 'data-export-error');

      const clickPromise = exportButton.dispatch('click');
      expect(exportData).toHaveBeenCalledTimes(1);
      expect(exportButton.disabled).toBe(true);
      expect(fileInput.disabled).toBe(true);
      expect(download).not.toHaveBeenCalled();
      await exportButton.dispatch('click');
      expect(exportData).toHaveBeenCalledTimes(1);

      gate.resolve(envelope);
      await clickPromise;
      expect(download).toHaveBeenCalledTimes(1);
      expect(download).toHaveBeenCalledWith(
        'smarter-eat-backup-2026-05-15.json',
        `${JSON.stringify(envelope, null, 2)}\n`,
      );
      expect(status.textContent).toBe(EXPORT_STATUS);
      expect(error.textContent).toBe('');
      expect(exportButton.disabled).toBe(false);
      expect(fileInput.disabled).toBe(false);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('shows mapped German export errors, re-enables the button, allows retry and never downloads', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const exportData = vi
        .fn()
        .mockRejectedValueOnce({ code: 'BACKUP_EXPORT_FAILED' })
        .mockRejectedValueOnce(new Error('raw database detail'))
        .mockResolvedValueOnce(preparedEnvelope());
      const download = vi.fn();
      const { controller } = mountSection(container, { dataBackup: { exportData }, download });
      const exportButton = findByTestId(container, 'data-export');
      const fileInput = findByTestId(container, 'data-import-file');
      const status = findByTestId(container, 'data-export-status');
      const error = findByTestId(container, 'data-export-error');

      await exportButton.dispatch('click');
      expect(download).not.toHaveBeenCalled();
      expect(error.textContent).toBe(ERROR_MESSAGES.BACKUP_EXPORT_FAILED);
      expect(status.textContent).toBe('');
      expect(exportButton.disabled).toBe(false);
      expect(fileInput.disabled).toBe(false);

      await exportButton.dispatch('click');
      expect(error.textContent).toBe(FALLBACK_ERROR);
      expect(error.textContent).not.toContain('raw database detail');
      expect(download).not.toHaveBeenCalled();
      expect(exportButton.disabled).toBe(false);
      expect(fileInput.disabled).toBe(false);

      await exportButton.dispatch('click');
      expect(error.textContent).toBe('');
      expect(status.textContent).toBe(EXPORT_STATUS);
      expect(download).toHaveBeenCalledTimes(1);
      expect(exportButton.disabled).toBe(false);
      expect(fileInput.disabled).toBe(false);

      exportButton.disabled = true;
      await exportButton.dispatch('click');
      expect(exportData).toHaveBeenCalledTimes(3);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('default download helper creates a UTF-8 JSON Blob, clicks a temporary anchor and revokes the URL', async () => {
    const fake = installFakeDocument();
    const originalUrl = Object.getOwnPropertyDescriptor(globalThis, 'URL');
    const originalBlob = Object.getOwnPropertyDescriptor(globalThis, 'Blob');
    try {
      const blobCalls = [];
      const created = [];
      const revoked = [];
      globalThis.Blob = class FakeBlob {
        constructor(parts, options) {
          blobCalls.push({ parts, options });
        }
      };
      globalThis.URL = {
        createObjectURL: (blob) => {
          created.push(blob);
          return 'blob:fake-download-url';
        },
        revokeObjectURL: (url) => {
          revoked.push(url);
        },
      };
      const container = createFakeElement('div');
      const envelope = preparedEnvelope();
      const { controller } = mountSection(container, {
        dataBackup: { exportData: vi.fn(async () => envelope) },
        download: undefined,
      });
      const exportButton = findByTestId(container, 'data-export');
      await exportButton.dispatch('click');

      expect(blobCalls).toHaveLength(1);
      expect(blobCalls[0].parts).toEqual([`${JSON.stringify(envelope, null, 2)}\n`]);
      expect(blobCalls[0].options).toEqual({ type: 'application/json;charset=utf-8' });
      expect(created).toHaveLength(1);
      expect(revoked).toEqual(['blob:fake-download-url']);
      const anchor = fake.createdElements.find((element) => element.tagName === 'A');
      expect(anchor.href).toBe('blob:fake-download-url');
      expect(anchor.download).toBe('smarter-eat-backup-2026-05-15.json');
      expect(anchor.clickCount).toBe(1);
      expect(anchor.removed).toBe(true);
      expect(fake.body.children).toEqual([]);
      expect(findByTestId(container, 'data-export-status').textContent).toBe(EXPORT_STATUS);
      controller.destroy();
    } finally {
      if (originalUrl) {
        Object.defineProperty(globalThis, 'URL', originalUrl);
      }
      if (originalBlob) {
        Object.defineProperty(globalThis, 'Blob', originalBlob);
      }
      fake.restore();
    }
  });

  it('rejects wrong file extensions case-insensitively and allows .JSON', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const prepareImport = vi.fn(() => preparedEnvelope());
      const { controller } = mountSection(container, { dataBackup: { prepareImport } });
      const fileInput = findByTestId(container, 'data-import-file');
      const error = findByTestId(container, 'data-import-error');
      const confirmation = findByTestId(container, 'data-import-confirmation');

      const invalidFiles = ['backup.txt', 'backup.csv', 'backup.json.txt', 'json', ''].map((name) =>
        makeFile({ name, text: '{}' }),
      );
      const namelessFile = makeFile({ text: '{}' });
      namelessFile.name = undefined;
      const numericName = makeFile({ text: '{}' });
      numericName.name = 42;
      invalidFiles.push(namelessFile, numericName);
      for (const file of invalidFiles) {
        await selectFile(fileInput, file);
        expect(prepareImport).not.toHaveBeenCalled();
        expect(error.textContent).toBe(ERROR_MESSAGES.BACKUP_FILE_TYPE);
        expect(error.getAttribute('role')).toBe('alert');
        expect(confirmation.hidden).toBe(true);
        expect(fileInput.value).toBe('');
        expect(fileInput.disabled).toBe(false);
      }

      await selectFile(fileInput, makeFile({ name: 'BACKUP.JSON', text: '{"valid":true}' }));
      expect(prepareImport).toHaveBeenCalledWith('{"valid":true}');
      expect(error.textContent).toBe('');
      expect(confirmation.hidden).toBe(false);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('enforces the 20 MiB import size limit with inclusive 20 MiB boundary', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const prepareImport = vi.fn(() => preparedEnvelope());
      const { controller } = mountSection(container, { dataBackup: { prepareImport } });
      const fileInput = findByTestId(container, 'data-import-file');
      const error = findByTestId(container, 'data-import-error');

      await selectFile(fileInput, makeFile({ size: MAX_SIZE + 1 }));
      expect(prepareImport).not.toHaveBeenCalled();
      expect(error.textContent).toBe(ERROR_MESSAGES.BACKUP_FILE_TOO_LARGE);
      expect(fileInput.value).toBe('');

      await selectFile(fileInput, makeFile({ size: MAX_SIZE }));
      expect(prepareImport).toHaveBeenCalledTimes(1);
      expect(error.textContent).toBe('');
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('maps unreadable file failures to BACKUP_FILE_READ_FAILED without preparing import', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const prepareImport = vi.fn();
      const { controller } = mountSection(container, { dataBackup: { prepareImport } });
      const fileInput = findByTestId(container, 'data-import-file');
      const error = findByTestId(container, 'data-import-error');

      const failures = [
        makeFile({ textImpl: undefined, text: undefined }),
        makeFile({ textImpl: async () => { throw new Error('read failed'); } }),
        makeFile({ textImpl: async () => 42 }),
        makeFile({ textImpl: () => { throw new Error('sync read failure'); } }),
      ];
      delete failures[0].text;
      for (const file of failures) {
        await selectFile(fileInput, file);
        expect(prepareImport).not.toHaveBeenCalled();
        expect(error.textContent).toBe(ERROR_MESSAGES.BACKUP_FILE_READ_FAILED);
        expect(fileInput.value).toBe('');
        expect(fileInput.disabled).toBe(false);
      }
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('disables the file input and export button while reading/validating and maps validation errors', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const gate = deferred();
      const prepareImport = vi
        .fn()
        .mockImplementationOnce(() => {
          throw Object.assign(new Error('bad'), { code: 'INVALID_BACKUP' });
        })
        .mockImplementationOnce(() => {
          throw Object.assign(new Error('version'), { code: 'UNSUPPORTED_BACKUP_VERSION' });
        })
        .mockName('prepareImport');
      const { controller } = mountSection(container, { dataBackup: { prepareImport } });
      const fileInput = findByTestId(container, 'data-import-file');
      const exportButton = findByTestId(container, 'data-export');
      const error = findByTestId(container, 'data-import-error');
      const confirmation = findByTestId(container, 'data-import-confirmation');

      const readPromise = selectFile(
        fileInput,
        makeFile({
          textImpl: async () => {
            await gate.promise;
            return '{}';
          },
        }),
      );
      expect(fileInput.disabled).toBe(true);
      expect(exportButton.disabled).toBe(true);
      gate.resolve();
      await readPromise;
      expect(fileInput.disabled).toBe(false);
      expect(exportButton.disabled).toBe(false);
      expect(prepareImport).toHaveBeenCalledWith('{}');
      expect(error.textContent).toBe(ERROR_MESSAGES.INVALID_BACKUP);
      expect(confirmation.hidden).toBe(true);
      expect(fileInput.value).toBe('');

      await selectFile(fileInput, makeFile());
      expect(error.textContent).toBe(ERROR_MESSAGES.UNSUPPORTED_BACKUP_VERSION);
      expect(confirmation.hidden).toBe(true);
      expect(fileInput.value).toBe('');
      expect(fileInput.disabled).toBe(false);
      expect(exportButton.disabled).toBe(false);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('validates without mutating, renders the inline confirmation summary, warning and focus, then cancels cleanly', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const prepared = preparedEnvelope();
      const prepareImport = vi.fn(() => prepared);
      const importData = vi.fn(async () => {});
      const { controller } = mountSection(container, { dataBackup: { prepareImport, importData } });
      const fileInput = findByTestId(container, 'data-import-file');
      const error = findByTestId(container, 'data-import-error');
      const status = findByTestId(container, 'data-import-status');
      const confirmation = findByTestId(container, 'data-import-confirmation');

      await selectFile(fileInput, makeFile({ text: '{"backup":true}' }));
      expect(prepareImport).toHaveBeenCalledWith('{"backup":true}');
      expect(importData).not.toHaveBeenCalled();
      expect(confirmation.hidden).toBe(false);
      expect(findByTestId(container, 'data-import-summary').textContent).toBe(FULL_SUMMARY);
      const confirmationHeading = find(
        container,
        (node) => node.id === 'data-import-confirmation-heading',
      );
      expect(confirmationHeading.textContent).toBe('Import bestätigen');
      expect(confirmationHeading.tabIndex).toBe(-1);
      expect(confirmationHeading.focused).toBe(true);
      expect(globalThis.document.activeElement).toBe(confirmationHeading);
      expect(confirmation.children.some((node) => node.textContent === CONFIRMATION_WARNING)).toBe(
        true,
      );
      expect(findByTestId(container, 'data-import-confirm').textContent).toBe('Import bestätigen');
      expect(findByTestId(container, 'data-import-cancel').textContent).toBe('Abbrechen');
      expect(error.textContent).toBe('');
      expect(status.textContent).toBe('');

      // Re-selecting a different file replaces the pending confirmation.
      const emptyPrepared = preparedEnvelope({
        profile: false,
        counts: {
          days: 0,
          foodEntries: 0,
          movementEntries: 0,
          chatMessages: 0,
          chatTurns: 0,
          foodProposals: 0,
          proposalItems: 0,
        },
      });
      prepareImport.mockReturnValueOnce(emptyPrepared);
      await selectFile(fileInput, makeFile({ name: 'empty.json', text: '{}' }));
      expect(findByTestId(container, 'data-import-summary').textContent).toBe(
        'Profil: keines · Tage: 0 · Essenseinträge: 0 · Bewegungseinträge: 0 · Chat-Nachrichten: 0 · Chat-Durchläufe: 0 · Vorschläge: 0 · Vorschlagseinträge: 0',
      );
      expect(importData).not.toHaveBeenCalled();

      const confirmButton = findByTestId(container, 'data-import-confirm');
      const cancelButton = findByTestId(container, 'data-import-cancel');
      fileInput.value = 'C:\\fakepath\\empty.json';
      await cancelButton.dispatch('click');
      expect(confirmation.hidden).toBe(true);
      expect(confirmation.children).toEqual([]);
      expect(findByTestId(container, 'data-import-summary')).toBeNull();
      expect(fileInput.value).toBe('');
      expect(error.textContent).toBe('');
      expect(status.textContent).toBe('');
      expect(globalThis.document.activeElement).toBe(fileInput);
      expect(fileInput.focused).toBe(true);

      // Confirming from the cancelled state does nothing (pending data cleared).
      await confirmButton.dispatch('click');
      expect(importData).not.toHaveBeenCalled();

      // Re-selecting the same file afterwards shows the confirmation again.
      await selectFile(fileInput, makeFile({ name: 'empty.json', text: '{}' }));
      expect(prepareImport).toHaveBeenCalledTimes(3);
      expect(confirmation.hidden).toBe(false);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('ignores empty file selections and clears a previous error', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const prepareImport = vi
        .fn()
        .mockImplementationOnce(() => {
          throw Object.assign(new Error('bad'), { code: 'INVALID_BACKUP' });
        })
        .mockReturnValueOnce(preparedEnvelope());
      const { controller } = mountSection(container, { dataBackup: { prepareImport } });
      const fileInput = findByTestId(container, 'data-import-file');
      const error = findByTestId(container, 'data-import-error');
      const confirmation = findByTestId(container, 'data-import-confirmation');

      await selectFile(fileInput, makeFile());
      expect(error.textContent).toBe(ERROR_MESSAGES.INVALID_BACKUP);

      await selectFile(fileInput, null);
      expect(error.textContent).toBe('');
      expect(confirmation.hidden).toBe(true);
      expect(fileInput.value).toBe('');
      expect(prepareImport).toHaveBeenCalledTimes(1);

      await selectFile(fileInput, makeFile());
      expect(error.textContent).toBe('');
      expect(confirmation.hidden).toBe(false);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('confirms once while busy, disables controls, shows status before reload and reloads once', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const prepared = preparedEnvelope();
      const gate = deferred();
      const importData = vi.fn(() => gate.promise);
      const prepareImport = vi.fn(() => prepared);
      const statusAtReload = [];
      const reload = vi.fn(() => {
        statusAtReload.push(findByTestId(container, 'data-import-status').textContent);
      });
      const { controller } = mountSection(container, {
        dataBackup: { prepareImport, importData },
        reload,
      });
      const fileInput = findByTestId(container, 'data-import-file');
      const exportButton = findByTestId(container, 'data-export');
      const status = findByTestId(container, 'data-import-status');
      const error = findByTestId(container, 'data-import-error');
      const confirmation = findByTestId(container, 'data-import-confirmation');

      await selectFile(fileInput, makeFile());
      const confirmButton = findByTestId(container, 'data-import-confirm');
      const cancelButton = findByTestId(container, 'data-import-cancel');
      expect(confirmButton.disabled).toBe(false);
      expect(cancelButton.disabled).toBe(false);

      const confirmPromise = confirmButton.dispatch('click');
      expect(importData).toHaveBeenCalledTimes(1);
      expect(importData).toHaveBeenCalledWith(prepared);
      expect(confirmButton.disabled).toBe(true);
      expect(cancelButton.disabled).toBe(true);
      expect(exportButton.disabled).toBe(true);
      expect(fileInput.disabled).toBe(true);
      expect(status.textContent).toBe('');
      expect(error.textContent).toBe('');
      expect(reload).not.toHaveBeenCalled();

      // Second click and cancel while busy are ignored even if the disabled
      // attribute is bypassed (busy guard).
      confirmButton.disabled = false;
      cancelButton.disabled = false;
      await confirmButton.dispatch('click');
      await cancelButton.dispatch('click');
      expect(importData).toHaveBeenCalledTimes(1);
      expect(confirmation.hidden).toBe(false);
      expect(reload).not.toHaveBeenCalled();

      // A file change received while import is busy is ignored and clears the input.
      fileInput.value = 'C:\\fakepath\\busy-import.json';
      fileInput.files = [makeFile({ name: 'busy-import.json' })];
      await fileInput.dispatch(
        'change',
        { target: { files: fileInput.files } },
        { force: true },
      );
      expect(fileInput.value).toBe('');
      expect(prepareImport).toHaveBeenCalledTimes(1);
      expect(importData).toHaveBeenCalledTimes(1);
      expect(confirmation.hidden).toBe(false);

      gate.resolve();
      await confirmPromise;
      expect(reload).toHaveBeenCalledTimes(1);
      expect(statusAtReload).toEqual([IMPORT_STATUS]);
      expect(status.textContent).toBe(IMPORT_STATUS);
      expect(confirmation.hidden).toBe(true);
      expect(exportButton.disabled).toBe(false);
      expect(fileInput.disabled).toBe(false);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('shows mapped import errors, keeps confirmation for retry, never reloads and re-enables controls', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const prepared = preparedEnvelope();
      const importData = vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('sql detail'), { code: 'BACKUP_IMPORT_FAILED' }))
        .mockRejectedValueOnce(new Error('raw database error'))
        .mockResolvedValueOnce(undefined);
      const reload = vi.fn();
      const { controller } = mountSection(container, {
        dataBackup: { prepareImport: vi.fn(() => prepared), importData },
        reload,
      });
      const fileInput = findByTestId(container, 'data-import-file');
      const exportButton = findByTestId(container, 'data-export');
      const status = findByTestId(container, 'data-import-status');
      const error = findByTestId(container, 'data-import-error');
      const confirmation = findByTestId(container, 'data-import-confirmation');

      await selectFile(fileInput, makeFile());
      const confirmButton = findByTestId(container, 'data-import-confirm');
      const cancelButton = findByTestId(container, 'data-import-cancel');

      await confirmButton.dispatch('click');
      expect(reload).not.toHaveBeenCalled();
      expect(error.textContent).toBe(ERROR_MESSAGES.BACKUP_IMPORT_FAILED);
      expect(error.textContent).not.toContain('sql detail');
      expect(status.textContent).toBe('');
      expect(confirmation.hidden).toBe(false);
      expect(confirmButton.disabled).toBe(false);
      expect(cancelButton.disabled).toBe(false);
      expect(exportButton.disabled).toBe(false);
      expect(fileInput.disabled).toBe(false);

      await confirmButton.dispatch('click');
      expect(reload).not.toHaveBeenCalled();
      expect(error.textContent).toBe(FALLBACK_ERROR);
      expect(error.textContent).not.toContain('raw database error');

      await confirmButton.dispatch('click');
      expect(reload).toHaveBeenCalledTimes(1);
      expect(error.textContent).toBe('');
      expect(status.textContent).toBe(IMPORT_STATUS);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('FR-3/NFR-2: BACKUP_FLUSH_FAILED shows the exact alert without reload, keeps confirmation and enabled controls, and retry confirm works', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const prepared = preparedEnvelope();
      const importData = vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('raw flush detail token-must-not-leak'), {
            code: 'BACKUP_FLUSH_FAILED',
          }),
        )
        .mockResolvedValueOnce(undefined);
      const reload = vi.fn();
      const { controller } = mountSection(container, {
        dataBackup: { prepareImport: vi.fn(() => prepared), importData },
        reload,
      });
      const fileInput = findByTestId(container, 'data-import-file');
      const exportButton = findByTestId(container, 'data-export');
      const status = findByTestId(container, 'data-import-status');
      const error = findByTestId(container, 'data-import-error');
      const confirmation = findByTestId(container, 'data-import-confirmation');

      await selectFile(fileInput, makeFile());
      const confirmButton = findByTestId(container, 'data-import-confirm');
      const cancelButton = findByTestId(container, 'data-import-cancel');

      await confirmButton.dispatch('click');
      expect(reload).not.toHaveBeenCalled();
      expect(error.textContent).toBe(ERROR_MESSAGES.BACKUP_FLUSH_FAILED);
      expect(error.textContent).toBe(
        'Die Daten wurden importiert, konnten aber nicht sicher gespeichert werden. Beim Neuladen der Seite gehen sie möglicherweise verloren. Die Seite wird nicht automatisch neu geladen.',
      );
      expect(error.getAttribute('role')).toBe('alert');
      expect(error.textContent).not.toContain('raw flush detail');
      expect(error.textContent).not.toContain('token-must-not-leak');
      expect(status.textContent).toBe('');
      expect(confirmation.hidden).toBe(false);
      expect(findByTestId(container, 'data-import-summary').textContent).toBe(FULL_SUMMARY);
      expect(exportButton.disabled).toBe(false);
      expect(fileInput.disabled).toBe(false);
      expect(confirmButton.disabled).toBe(false);
      expect(cancelButton.disabled).toBe(false);

      // Retrying confirm re-runs importData with the retained pending envelope.
      await confirmButton.dispatch('click');
      expect(importData).toHaveBeenCalledTimes(2);
      expect(importData).toHaveBeenNthCalledWith(2, prepared);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(status.textContent).toBe(IMPORT_STATUS);
      expect(error.textContent).toBe('');
      expect(confirmation.hidden).toBe(true);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('FR-3/NFR-2: cancel after BACKUP_FLUSH_FAILED clears pending confirmation and error without importing again', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const prepared = preparedEnvelope();
      const importData = vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('flush'), { code: 'BACKUP_FLUSH_FAILED' }));
      const reload = vi.fn();
      const { controller } = mountSection(container, {
        dataBackup: { prepareImport: vi.fn(() => prepared), importData },
        reload,
      });
      const fileInput = findByTestId(container, 'data-import-file');
      const status = findByTestId(container, 'data-import-status');
      const error = findByTestId(container, 'data-import-error');
      const confirmation = findByTestId(container, 'data-import-confirmation');

      await selectFile(fileInput, makeFile());
      const confirmButton = findByTestId(container, 'data-import-confirm');
      const cancelButton = findByTestId(container, 'data-import-cancel');
      await confirmButton.dispatch('click');
      expect(error.textContent).toBe(ERROR_MESSAGES.BACKUP_FLUSH_FAILED);
      expect(confirmation.hidden).toBe(false);
      expect(reload).not.toHaveBeenCalled();

      fileInput.value = 'C:\\fakepath\\backup.json';
      await cancelButton.dispatch('click');
      expect(confirmation.hidden).toBe(true);
      expect(confirmation.children).toEqual([]);
      expect(findByTestId(container, 'data-import-summary')).toBeNull();
      expect(error.textContent).toBe('');
      expect(status.textContent).toBe('');
      expect(fileInput.value).toBe('');
      expect(globalThis.document.activeElement).toBe(fileInput);
      expect(fileInput.focused).toBe(true);

      // Confirming from the cancelled state does nothing (pending data cleared).
      await confirmButton.dispatch('click');
      expect(importData).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();

      // The same file can be selected again after cancel.
      await selectFile(fileInput, makeFile());
      expect(confirmation.hidden).toBe(false);
      expect(findByTestId(container, 'data-import-summary').textContent).toBe(FULL_SUMMARY);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('FR-2/NFR-5: ignores a synthetic file change while export is busy and clears the input value', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const exportGate = deferred();
      const prepared = preparedEnvelope();
      const exportData = vi.fn(() => exportGate.promise);
      const prepareImport = vi.fn(() => prepared);
      const importData = vi.fn(async () => {});
      const download = vi.fn();
      const { controller } = mountSection(container, {
        dataBackup: { exportData, prepareImport, importData },
        download,
      });
      const exportButton = findByTestId(container, 'data-export');
      const fileInput = findByTestId(container, 'data-import-file');
      const confirmation = findByTestId(container, 'data-import-confirmation');
      const error = findByTestId(container, 'data-import-error');

      const exportPromise = exportButton.dispatch('click');
      expect(exportButton.disabled).toBe(true);
      expect(fileInput.disabled).toBe(true);

      fileInput.value = 'C:\\fakepath\\stale.json';
      fileInput.files = [makeFile({ name: 'stale.json' })];
      await fileInput.dispatch(
        'change',
        { target: { files: fileInput.files } },
        { force: true },
      );
      expect(prepareImport).not.toHaveBeenCalled();
      expect(importData).not.toHaveBeenCalled();
      expect(fileInput.value).toBe('');
      expect(confirmation.hidden).toBe(true);
      expect(error.textContent).toBe('');
      expect(exportData).toHaveBeenCalledTimes(1);

      exportGate.resolve(prepared);
      await exportPromise;
      expect(exportButton.disabled).toBe(false);
      expect(fileInput.disabled).toBe(false);
      expect(download).toHaveBeenCalledTimes(1);
      expect(confirmation.hidden).toBe(true);
      expect(error.textContent).toBe('');
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('FR-2/NFR-5: disables export/file input and ignores-with-reset a file change while validation is busy', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const readGate = deferred();
      const prepared = preparedEnvelope();
      const prepareImport = vi.fn((text) => {
        if (text === '{"first":true}') {
          return prepared;
        }
        throw Object.assign(new Error('unexpected file processed'), { code: 'INVALID_BACKUP' });
      });
      const importData = vi.fn(async () => {});
      const { controller } = mountSection(container, {
        dataBackup: { prepareImport, importData },
      });
      const fileInput = findByTestId(container, 'data-import-file');
      const exportButton = findByTestId(container, 'data-export');
      const confirmation = findByTestId(container, 'data-import-confirmation');
      const error = findByTestId(container, 'data-import-error');

      const readPromise = selectFile(
        fileInput,
        makeFile({
          name: 'first.json',
          textImpl: async () => {
            await readGate.promise;
            return '{"first":true}';
          },
        }),
      );
      expect(fileInput.disabled).toBe(true);
      expect(exportButton.disabled).toBe(true);

      fileInput.value = 'C:\\fakepath\\first.json';
      fileInput.files = [makeFile({ name: 'stale.json', text: '{"stale":true}' })];
      await fileInput.dispatch(
        'change',
        { target: { files: fileInput.files } },
        { force: true },
      );
      expect(fileInput.value).toBe('');
      expect(prepareImport).not.toHaveBeenCalled();
      expect(importData).not.toHaveBeenCalled();
      expect(confirmation.hidden).toBe(true);
      expect(error.textContent).toBe('');

      readGate.resolve();
      await readPromise;
      expect(prepareImport).toHaveBeenCalledTimes(1);
      expect(prepareImport).toHaveBeenCalledWith('{"first":true}');
      expect(importData).not.toHaveBeenCalled();
      expect(error.textContent).toBe('');
      expect(confirmation.hidden).toBe(false);
      expect(findByTestId(container, 'data-import-summary').textContent).toBe(FULL_SUMMARY);
      expect(fileInput.disabled).toBe(false);
      expect(exportButton.disabled).toBe(false);
      controller.destroy();
    } finally {
      fake.restore();
    }
  });

  it('does not reload or update DOM when destroyed while export/import is pending', async () => {
    const fake = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const exportGate = deferred();
      const importGate = deferred();
      const reload = vi.fn();
      const download = vi.fn();
      const { controller } = mountSection(container, {
        dataBackup: {
          exportData: vi.fn(() => exportGate.promise),
          prepareImport: vi.fn(() => preparedEnvelope()),
          importData: vi.fn(() => importGate.promise),
        },
        reload,
        download,
      });
      const exportButton = findByTestId(container, 'data-export');
      const fileInput = findByTestId(container, 'data-import-file');

      const exportPromise = exportButton.dispatch('click');
      const readGate = deferred();
      const selectPromise = selectFile(
        fileInput,
        makeFile({
          textImpl: async () => {
            await readGate.promise;
            return '{}';
          },
        }),
      );
      controller.destroy();
      exportGate.resolve(preparedEnvelope());
      readGate.resolve();
      await Promise.all([exportPromise, selectPromise]);
      expect(download).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
      expect(container.children).toEqual([]);

      // A destroyed section also ignores pending import completion.
      const container2 = createFakeElement('div');
      const importGate2 = deferred();
      const reload2 = vi.fn();
      const { controller: controller2 } = mountSection(container2, {
        dataBackup: {
          prepareImport: vi.fn(() => preparedEnvelope()),
          importData: vi.fn(() => importGate2.promise),
        },
        reload: reload2,
      });
      const fileInput2 = findByTestId(container2, 'data-import-file');
      await selectFile(fileInput2, makeFile());
      const confirmButton2 = findByTestId(container2, 'data-import-confirm');
      const confirmPromise = confirmButton2.dispatch('click');
      controller2.destroy();
      importGate2.resolve();
      await confirmPromise;
      expect(reload2).not.toHaveBeenCalled();
      expect(container2.children).toEqual([]);
      controller2.destroy();
    } finally {
      fake.restore();
    }
  });
});
