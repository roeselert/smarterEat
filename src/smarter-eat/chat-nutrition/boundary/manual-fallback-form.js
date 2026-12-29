const ERROR_MESSAGES = Object.freeze({
  INVALID_MESSAGE: 'Bitte gib eine Nachricht mit 1 bis 2000 Zeichen ein.',
  INVALID_PHOTO: 'Bitte wähle zuerst ein Foto aus.',
  PHOTO_UNSUPPORTED: 'Bitte wähle ein Foto im Format JPEG, PNG oder WebP.',
  PHOTO_TOO_LARGE: 'Das Foto ist zu groß. Bitte wähle ein Foto mit höchstens 10 MB.',
  PHOTO_READ_FAILED: 'Das Foto konnte nicht gelesen werden. Bitte wähle ein anderes Foto.',
  PHOTO_PROCESS_FAILED: 'Das Foto konnte nicht verarbeitet werden. Bitte wähle ein anderes Foto.',
  CHAT_TURN_UNRESOLVED:
    'Bitte schließe zuerst den aktuellen Durchlauf ab (erneut versuchen, manuell erfassen oder ausblenden).',
  TURN_NOT_FOUND: 'Der Chat-Durchlauf wurde nicht gefunden.',
  TURN_NOT_RETRYABLE: 'Dieser Durchlauf kann nicht erneut versucht werden.',
  TURN_MESSAGE_MISSING:
    'Die ursprüngliche Nachricht wurde gelöscht. Dieser Durchlauf kann nicht erneut versucht werden.',
  CHAT_BUSY: 'Der Chat-Verlauf kann nicht gelöscht werden, solange eine KI-Anfrage läuft.',
  PROPOSAL_NOT_FOUND: 'Der Vorschlag wurde nicht gefunden.',
  PROPOSAL_ALREADY_RESOLVED: 'Der Vorschlag ist bereits abgeschlossen.',
  MANUAL_ENTRY_NOT_ALLOWED: 'Eine manuelle Erfassung ist derzeit nicht möglich.',
  INFERENCE_UNCONFIGURED:
    'Die KI ist nicht konfiguriert. Bitte URL, Token und Modell in den Einstellungen speichern oder Einträge manuell erfassen.',
  INFERENCE_OFFLINE:
    'Du bist offline. Die KI ist nicht erreichbar; du kannst Einträge manuell erfassen.',
  INFERENCE_NETWORK:
    'Die KI-Anfrage ist fehlgeschlagen. Bitte erneut versuchen oder Einträge manuell erfassen.',
  INFERENCE_TIMEOUT:
    'Die KI-Anfrage hat zu lange gedauert. Bitte erneut versuchen oder Einträge manuell erfassen.',
  INFERENCE_HTTP:
    'Die KI-Anfrage ist fehlgeschlagen. Bitte erneut versuchen oder Einträge manuell erfassen.',
  INFERENCE_INVALID_RESPONSE:
    'Die KI-Anfrage ist fehlgeschlagen. Bitte erneut versuchen oder Einträge manuell erfassen.',
  INVALID_DATE: 'Bitte wähle ein gültiges Datum.',
  FUTURE_DATE: 'Zukünftige Tage können nicht bearbeitet werden.',
  INVALID_DESCRIPTION: 'Bitte gib eine Beschreibung mit 1 bis 200 Zeichen ein.',
  INVALID_KCAL: 'Bitte gib einen ganzen Wert zwischen 0 und 20000 kcal ein.',
  INVALID_ENTRY_KIND: 'Bitte wähle Essen oder Bewegung.',
  INVALID_SOURCE: 'Ungültige Quelle des Eintrags.',
  INVALID_ITEMS: 'Bitte füge zwischen 1 und 50 Einträgen hinzu.',
  ENTRY_NOT_FOUND: 'Der Eintrag wurde nicht gefunden.',
  DAY_NOT_FOUND: 'Der Tag wurde nicht gefunden.',
  PROFILE_REQUIRED: 'Bitte lege zuerst dein Profil an.',
});

export function chatErrorMessage(error) {
  if (!error) {
    return 'Die Aktion ist fehlgeschlagen. Bitte erneut versuchen.';
  }
  if (typeof error === 'string') {
    return error;
  }
  if (ERROR_MESSAGES[error.code]) {
    return ERROR_MESSAGES[error.code];
  }
  if (error.kind === 'offline') {
    return ERROR_MESSAGES.INFERENCE_OFFLINE;
  }
  if (error.kind === 'unconfigured') {
    return ERROR_MESSAGES.INFERENCE_UNCONFIGURED;
  }
  if (error.kind === 'timeout') {
    return ERROR_MESSAGES.INFERENCE_TIMEOUT;
  }
  if (error.kind === 'http' || error.kind === 'network' || error.kind === 'invalid_response') {
    return ERROR_MESSAGES.INFERENCE_NETWORK;
  }
  return 'Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.';
}

export function turnFailureMessage(turn) {
  if (!turn) {
    return '';
  }
  const codeByKind = {
    unconfigured: 'INFERENCE_UNCONFIGURED',
    offline: 'INFERENCE_OFFLINE',
    timeout: 'INFERENCE_TIMEOUT',
    network: 'INFERENCE_NETWORK',
    http: 'INFERENCE_HTTP',
    invalid_response: 'INFERENCE_INVALID_RESPONSE',
  };
  const code = codeByKind[turn.errorKind];
  return code ? ERROR_MESSAGES[code] : ERROR_MESSAGES.INFERENCE_NETWORK;
}

function createLabeledField(labelText, input) {
  const wrapper = document.createElement('div');
  wrapper.className = 'field';
  const label = document.createElement('label');
  label.textContent = labelText;
  if (input.id) {
    label.htmlFor = input.id;
  }
  wrapper.append(label, input);
  return wrapper;
}

let fallbackCounter = 0;

export function createManualFallbackForm({
  showDismiss = false,
  onSubmit,
  onDismiss = null,
  submitLabel = 'Speichern',
} = {}) {
  if (typeof onSubmit !== 'function') {
    throw new TypeError('onSubmit ist erforderlich');
  }
  fallbackCounter += 1;
  const suffix = String(fallbackCounter);
  let busy = false;

  const form = document.createElement('form');
  form.className = 'manual-fallback';
  form.dataset.testid = 'manual-fallback';
  form.noValidate = true;

  const heading = document.createElement('h4');
  heading.textContent = 'Manuell erfassen';
  form.append(heading);

  const kindSelect = document.createElement('select');
  kindSelect.id = `manual-kind-${suffix}`;
  kindSelect.dataset.testid = 'manual-kind';
  const foodOption = document.createElement('option');
  foodOption.value = 'food';
  foodOption.textContent = 'Essen';
  const movementOption = document.createElement('option');
  movementOption.value = 'movement';
  movementOption.textContent = 'Bewegung';
  kindSelect.append(foodOption, movementOption);

  const descriptionInput = document.createElement('input');
  descriptionInput.id = `manual-description-${suffix}`;
  descriptionInput.type = 'text';
  descriptionInput.autocomplete = 'off';
  descriptionInput.dataset.testid = 'manual-description';

  const kcalInput = document.createElement('input');
  kcalInput.id = `manual-kcal-${suffix}`;
  kcalInput.type = 'text';
  kcalInput.inputMode = 'numeric';
  kcalInput.autocomplete = 'off';
  kcalInput.dataset.testid = 'manual-kcal';

  form.append(
    createLabeledField('Art', kindSelect),
    createLabeledField('Beschreibung', descriptionInput),
    createLabeledField('Kalorien (kcal)', kcalInput),
  );

  const actions = document.createElement('div');
  actions.className = 'form-actions';
  const saveButton = document.createElement('button');
  saveButton.type = 'submit';
  saveButton.textContent = submitLabel;
  saveButton.dataset.testid = 'manual-save';
  actions.append(saveButton);

  if (showDismiss && typeof onDismiss === 'function') {
    const dismissButton = document.createElement('button');
    dismissButton.type = 'button';
    dismissButton.textContent = 'Ausblenden';
    dismissButton.dataset.testid = 'manual-dismiss';
    dismissButton.addEventListener('click', async () => {
      if (busy) {
        return;
      }
      busy = true;
      saveButton.disabled = true;
      dismissButton.disabled = true;
      errorOutput.textContent = '';
      try {
        await onDismiss();
      } catch (error) {
        errorOutput.textContent = chatErrorMessage(error);
      } finally {
        busy = false;
        saveButton.disabled = false;
        dismissButton.disabled = false;
      }
    });
    actions.append(dismissButton);
  }
  form.append(actions);

  const errorOutput = document.createElement('p');
  errorOutput.className = 'error';
  errorOutput.dataset.testid = 'manual-error';
  errorOutput.setAttribute('role', 'alert');
  form.append(errorOutput);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    busy = true;
    saveButton.disabled = true;
    errorOutput.textContent = '';
    try {
      await onSubmit({
        kind: kindSelect.value,
        description: descriptionInput.value,
        kcal: kcalInput.value,
      });
      descriptionInput.value = '';
      kcalInput.value = '';
      errorOutput.textContent = '';
    } catch (error) {
      errorOutput.textContent = chatErrorMessage(error);
    } finally {
      busy = false;
      saveButton.disabled = false;
    }
  });

  return {
    element: form,
    clearError() {
      errorOutput.textContent = '';
    },
  };
}

export default createManualFallbackForm;
