const MAX_IMPORT_FILE_BYTES = 20 * 1024 * 1024;
const DEFAULT_FILENAME_PREFIX = 'smarter-eat-backup-';

const ERROR_MESSAGES = Object.freeze({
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
});

const FALLBACK_ERROR_MESSAGE = 'Der Vorgang ist fehlgeschlagen. Bitte versuche es erneut.';

const TOKEN_NOTE =
  'API-Token und Basis-URL werden in dieser App nicht gespeichert und sind nicht Teil der Sicherung. Die Sicherung enthält nur das gespeicherte KI-Modell; der Sitzungs-Token deines Hugging-Face-Kontos wird weder exportiert noch importiert. Auf einem anderen Gerät musst du dich erneut bei Hugging Face anmelden.';

const CONFIRMATION_WARNING =
  'Alle vorhandenen Daten werden durch die Sicherung ersetzt. API-Token und Basis-URL sind nicht Teil der Sicherung; der Sitzungs-Token deines Hugging-Face-Kontos bleibt erhalten.';

function fileError(code) {
  const error = new Error(ERROR_MESSAGES[code] ?? FALLBACK_ERROR_MESSAGE);
  error.code = code;
  return error;
}

export function backupErrorMessage(error) {
  const code = error?.code;
  if (
    typeof code === 'string' &&
    Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, code)
  ) {
    return ERROR_MESSAGES[code];
  }
  return FALLBACK_ERROR_MESSAGE;
}

function downloadJsonFile(filename, text) {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = globalThis.URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    if (document.body && typeof document.body.append === 'function') {
      document.body.append(link);
    }
    link.click();
    if (typeof link.remove === 'function') {
      link.remove();
    } else if (document.body && typeof document.body.removeChild === 'function') {
      document.body.removeChild(link);
    }
  } finally {
    globalThis.URL.revokeObjectURL(url);
  }
}

function buildImportSummary(prepared) {
  const data = prepared?.data ?? {};
  const count = (key) => (Array.isArray(data[key]) ? data[key].length : 0);
  const profileLabel = data.profile === null || data.profile === undefined ? 'keines' : 'vorhanden';
  return [
    `Profil: ${profileLabel}`,
    `Tage: ${count('days')}`,
    `Essenseinträge: ${count('foodEntries')}`,
    `Bewegungseinträge: ${count('movementEntries')}`,
    `Chat-Nachrichten: ${count('chatMessages')}`,
    `Chat-Durchläufe: ${count('chatTurns')}`,
    `Vorschläge: ${count('foodProposals')}`,
    `Vorschlagseinträge: ${count('proposalItems')}`,
  ].join(' · ');
}

function firstFileFrom(event, fileInput) {
  const fromEvent = event?.target?.files;
  const files = fromEvent ?? fileInput.files;
  if (!files) {
    return null;
  }
  if (Array.isArray(files)) {
    return files[0] ?? null;
  }
  if (typeof files.length === 'number' && files.length > 0) {
    return files[0] ?? null;
  }
  return null;
}

export function mountDataBackupSection(
  container,
  {
    dataBackup,
    reload = () => globalThis.location.reload(),
    download = downloadJsonFile,
  } = {},
) {
  let disposed = false;
  let busy = false;
  let pending = null;

  const section = document.createElement('section');
  section.className = 'data-section';
  section.dataset.testid = 'data-section';
  section.setAttribute('aria-labelledby', 'data-section-heading');

  const heading = document.createElement('h2');
  heading.id = 'data-section-heading';
  heading.textContent = 'Daten';

  const description = document.createElement('p');
  description.textContent =
    'Hier kannst du alle lokal gespeicherten Daten als Sicherung exportieren oder eine Sicherung wiederherstellen.';

  const tokenNote = document.createElement('p');
  tokenNote.className = 'data-token-note';
  tokenNote.dataset.testid = 'data-token-note';
  tokenNote.textContent = TOKEN_NOTE;

  const exportBlock = document.createElement('div');
  exportBlock.className = 'data-block';

  const exportButton = document.createElement('button');
  exportButton.type = 'button';
  exportButton.textContent = 'Daten exportieren';
  exportButton.dataset.testid = 'data-export';

  const exportStatus = document.createElement('p');
  exportStatus.dataset.testid = 'data-export-status';
  exportStatus.setAttribute('role', 'status');

  const exportError = document.createElement('p');
  exportError.className = 'error';
  exportError.dataset.testid = 'data-export-error';
  exportError.setAttribute('role', 'alert');

  exportBlock.append(exportButton, exportStatus, exportError);

  const importBlock = document.createElement('div');
  importBlock.className = 'data-block';

  const fileField = document.createElement('div');
  fileField.className = 'field';

  const fileLabel = document.createElement('label');
  fileLabel.textContent = 'Daten importieren';
  fileLabel.htmlFor = 'data-import-file-input';
  fileLabel.setAttribute('for', 'data-import-file-input');

  const fileInput = document.createElement('input');
  fileInput.id = 'data-import-file-input';
  fileInput.type = 'file';
  fileInput.setAttribute('type', 'file');
  fileInput.accept = '.json,application/json';
  fileInput.setAttribute('accept', '.json,application/json');
  fileInput.dataset.testid = 'data-import-file';
  fileInput.setAttribute('aria-describedby', 'data-import-file-hint');

  const fileHint = document.createElement('p');
  fileHint.id = 'data-import-file-hint';
  fileHint.className = 'data-hint';
  fileHint.textContent = 'Backup-Datei (.json) auswählen';

  fileField.append(fileLabel, fileInput, fileHint);

  const confirmation = document.createElement('div');
  confirmation.className = 'data-import-confirmation';
  confirmation.dataset.testid = 'data-import-confirmation';
  confirmation.hidden = true;
  confirmation.setAttribute('aria-labelledby', 'data-import-confirmation-heading');

  const confirmButton = document.createElement('button');
  confirmButton.type = 'button';
  confirmButton.textContent = 'Import bestätigen';
  confirmButton.dataset.testid = 'data-import-confirm';

  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.className = 'secondary';
  cancelButton.textContent = 'Abbrechen';
  cancelButton.dataset.testid = 'data-import-cancel';

  const importStatus = document.createElement('p');
  importStatus.dataset.testid = 'data-import-status';
  importStatus.setAttribute('role', 'status');

  const importError = document.createElement('p');
  importError.className = 'error';
  importError.dataset.testid = 'data-import-error';
  importError.setAttribute('role', 'alert');

  importBlock.append(fileField, confirmation, importStatus, importError);
  section.append(heading, description, tokenNote, exportBlock, importBlock);
  container.replaceChildren(section);

  function resetFileInput() {
    fileInput.value = '';
  }

  function hideConfirmation() {
    confirmation.hidden = true;
    confirmation.replaceChildren();
  }

  function renderConfirmation(prepared) {
    const confirmationHeading = document.createElement('h3');
    confirmationHeading.id = 'data-import-confirmation-heading';
    confirmationHeading.textContent = 'Import bestätigen';
    confirmationHeading.tabIndex = -1;
    confirmationHeading.setAttribute('tabindex', '-1');

    const warning = document.createElement('p');
    warning.textContent = CONFIRMATION_WARNING;

    const summary = document.createElement('p');
    summary.className = 'data-import-summary';
    summary.dataset.testid = 'data-import-summary';
    summary.textContent = buildImportSummary(prepared);

    const actions = document.createElement('div');
    actions.className = 'form-actions';
    confirmButton.disabled = false;
    cancelButton.disabled = false;
    actions.append(confirmButton, cancelButton);

    confirmation.replaceChildren();
    confirmation.hidden = false;
    confirmation.append(confirmationHeading, warning, summary, actions);

    if (typeof confirmationHeading.focus === 'function') {
      confirmationHeading.focus();
    } else if (typeof confirmButton.focus === 'function') {
      confirmButton.focus();
    }
  }

  exportButton.addEventListener('click', async () => {
    if (disposed || busy) {
      return;
    }
    exportError.textContent = '';
    exportStatus.textContent = '';
    busy = true;
    exportButton.disabled = true;
    fileInput.disabled = true;
    try {
      const envelope = await dataBackup.exportData();
      if (disposed) {
        return;
      }
      const json = `${JSON.stringify(envelope, null, 2)}\n`;
      const filename = `${DEFAULT_FILENAME_PREFIX}${envelope.exportedAt.slice(0, 10)}.json`;
      download(filename, json);
      exportStatus.textContent = 'Sicherung wurde exportiert.';
    } catch (error) {
      if (!disposed) {
        exportError.textContent = backupErrorMessage(error);
      }
    } finally {
      busy = false;
      if (!disposed) {
        exportButton.disabled = false;
        fileInput.disabled = false;
      }
    }
  });

  fileInput.addEventListener('change', async (event) => {
    if (disposed) {
      return;
    }
    if (busy) {
      resetFileInput();
      return;
    }
    pending = null;
    hideConfirmation();
    importStatus.textContent = '';
    importError.textContent = '';

    const file = firstFileFrom(event, fileInput);
    if (!file) {
      resetFileInput();
      return;
    }

    busy = true;
    fileInput.disabled = true;
    exportButton.disabled = true;
    try {
      const fileName = typeof file.name === 'string' ? file.name : '';
      if (!fileName.toLowerCase().endsWith('.json')) {
        throw fileError('BACKUP_FILE_TYPE');
      }
      const fileSize = typeof file.size === 'number' ? file.size : 0;
      if (fileSize > MAX_IMPORT_FILE_BYTES) {
        throw fileError('BACKUP_FILE_TOO_LARGE');
      }

      let text;
      try {
        if (typeof file.text !== 'function') {
          throw new Error('Datei nicht lesbar.');
        }
        text = await file.text();
        if (typeof text !== 'string') {
          throw new Error('Datei nicht lesbar.');
        }
      } catch {
        throw fileError('BACKUP_FILE_READ_FAILED');
      }

      const prepared = dataBackup.prepareImport(text);
      if (disposed) {
        return;
      }
      pending = prepared;
      renderConfirmation(prepared);
    } catch (error) {
      if (disposed) {
        return;
      }
      pending = null;
      hideConfirmation();
      importError.textContent = backupErrorMessage(error);
      resetFileInput();
    } finally {
      busy = false;
      if (!disposed) {
        fileInput.disabled = false;
        exportButton.disabled = false;
      }
    }
  });

  cancelButton.addEventListener('click', () => {
    if (disposed || busy) {
      return;
    }
    pending = null;
    hideConfirmation();
    importError.textContent = '';
    importStatus.textContent = '';
    resetFileInput();
    if (typeof fileInput.focus === 'function') {
      fileInput.focus();
    }
  });

  confirmButton.addEventListener('click', async () => {
    if (disposed || busy || pending === null) {
      return;
    }
    const prepared = pending;
    busy = true;
    importError.textContent = '';
    importStatus.textContent = '';
    exportButton.disabled = true;
    fileInput.disabled = true;
    confirmButton.disabled = true;
    cancelButton.disabled = true;
    try {
      await dataBackup.importData(prepared);
      if (disposed) {
        return;
      }
      pending = null;
      hideConfirmation();
      importStatus.textContent = 'Daten importiert. Seite wird neu geladen …';
      reload();
    } catch (error) {
      if (!disposed) {
        importError.textContent = backupErrorMessage(error);
      }
    } finally {
      busy = false;
      if (!disposed) {
        exportButton.disabled = false;
        fileInput.disabled = false;
        confirmButton.disabled = false;
        cancelButton.disabled = false;
      }
    }
  });

  return {
    element: section,
    ready: Promise.resolve(),
    destroy() {
      disposed = true;
      pending = null;
      container.replaceChildren();
    },
  };
}

export default mountDataBackupSection;
