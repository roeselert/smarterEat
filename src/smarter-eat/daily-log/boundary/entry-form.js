import { trafficLightLabel } from '../entity/traffic-light.js';

const ERROR_MESSAGES = Object.freeze({
  INVALID_DATE: 'Bitte wähle ein gültiges Datum.',
  FUTURE_DATE: 'Zukünftige Tage können nicht bearbeitet werden.',
  COPY_SOURCE_NOT_PAST: 'Nur Einträge vergangener Tage können nach heute übernommen werden.',
  INVALID_DESCRIPTION: 'Bitte gib eine Beschreibung mit 1 bis 200 Zeichen ein.',
  INVALID_KCAL: 'Bitte gib einen ganzen Wert zwischen 0 und 20000 kcal ein.',
  INVALID_ENTRY_KIND: 'Bitte wähle Essen oder Bewegung.',
  INVALID_SOURCE: 'Ungültige Quelle des Eintrags.',
  INVALID_ITEMS: 'Bitte füge zwischen 1 und 50 Einträgen hinzu.',
  ENTRY_NOT_FOUND: 'Der Eintrag wurde nicht gefunden.',
  DAY_NOT_FOUND: 'Der Tag wurde nicht gefunden.',
  PROFILE_REQUIRED: 'Bitte lege zuerst dein Profil an.',
  INVALID_GOAL_OFFSET: 'Ungültige Zielanpassung.',
  TRAFFIC_LIGHT: 'Ampel konnte nicht berechnet werden.',
});

export function entryErrorMessage(error) {
  return ERROR_MESSAGES[error?.code] ?? 'Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.';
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

let formCounter = 0;

export function formatKcal(value) {
  return `${value} kcal`;
}

function goalAdjustmentText(value) {
  if (value === null || value === undefined) {
    return '';
  }
  if (value > 0) {
    return `+${value} kcal`;
  }
  return `${value} kcal`;
}

function createMetric(labelText, testId, valueText) {
  const wrapper = document.createElement('div');
  wrapper.className = 'metric';
  const dt = document.createElement('dt');
  dt.textContent = labelText;
  const dd = document.createElement('dd');
  dd.dataset.testid = testId;
  dd.textContent = valueText;
  wrapper.append(dt, dd);
  return wrapper;
}

export function renderDayMetrics(host, day) {
  host.replaceChildren();
  if (!day) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'Für diesen Tag gibt es noch keine Einträge.';
    host.append(empty);
    return;
  }
  const traffic = day.trafficLight();
  const label = trafficLightLabel(traffic);
  const trafficBox = document.createElement('div');
  trafficBox.className = `traffic-light traffic-${traffic}`;
  trafficBox.dataset.testid = 'traffic-light';
  trafficBox.dataset.light = traffic;
  trafficBox.setAttribute('role', 'status');
  trafficBox.setAttribute('aria-label', `Ampel: ${label}`);
  const dot = document.createElement('span');
  dot.className = 'traffic-dot';
  dot.setAttribute('aria-hidden', 'true');
  const labelSpan = document.createElement('span');
  labelSpan.textContent = label;
  trafficBox.append(dot, labelSpan);
  host.append(trafficBox);

  const list = document.createElement('dl');
  list.className = 'metrics-grid';
  list.append(
    createMetric('Rest-Budget', 'remaining-budget', formatKcal(day.remainingKcal())),
    createMetric('Tagesbudget', 'effective-budget', formatKcal(day.effectiveBudgetKcal())),
    createMetric('Verbrauch', 'expenditure', formatKcal(day.expenditureKcal())),
    createMetric('Grundumsatz', 'resting-energy', formatKcal(day.snapshot.restingEnergyKcal)),
    createMetric('Bewegung', 'movement-total', formatKcal(day.movementKcal())),
    createMetric('Aufnahme', 'intake', formatKcal(day.intakeKcal())),
  );
  if (day.goalOffsetKcal !== null) {
    list.append(
      createMetric('Zielanpassung', 'goal-adjustment', goalAdjustmentText(day.goalOffsetKcal)),
    );
  }
  host.append(list);

  const suggestion = day.calorieReductionSuggestion();
  if (suggestion) {
    const box = document.createElement('aside');
    box.className = 'calorie-suggestion';
    box.dataset.testid = 'calorie-suggestion';
    box.setAttribute('aria-label', 'Tipp zur Kalorienreduktion');

    const heading = document.createElement('h4');
    heading.textContent = 'Tipp für das nächste Mal';
    const text = document.createElement('p');
    text.dataset.testid = 'calorie-suggestion-text';
    text.textContent = suggestion.message;
    box.append(heading, text);
    host.append(box);
  }
}

export function renderEntryList({
  listElement,
  emptyElement,
  entries,
  type,
  editTestId = 'entry-edit',
  deleteTestId = 'entry-delete',
  copyTestId = 'entry-copy',
  onCopy = null,
  onEdit,
  onDelete,
}) {
  listElement.replaceChildren();
  if (emptyElement) {
    emptyElement.hidden = entries.length > 0;
  }
  for (const entry of entries) {
    const item = document.createElement('li');
    item.className = 'entry-item';
    item.dataset.entryId = String(entry.id);
    item.dataset.entryType = type;

    const description = document.createElement('span');
    description.className = 'entry-description';
    description.textContent = entry.description;

    const kcal = document.createElement('span');
    kcal.className = 'entry-kcal';
    kcal.textContent = formatKcal(entry.kcal);

    const source = document.createElement('span');
    source.className = 'entry-source';
    source.textContent = entry.source === 'ai' ? 'KI' : 'Manuell';

    const actions = document.createElement('span');
    actions.className = 'entry-actions';

    if (typeof onCopy === 'function') {
      const copyButton = document.createElement('button');
      copyButton.type = 'button';
      copyButton.textContent = 'Nach heute übernehmen';
      copyButton.dataset.testid = copyTestId;
      copyButton.setAttribute('aria-label', `„${entry.description}“ nach heute übernehmen`);
      copyButton.addEventListener('click', () => onCopy(type, entry));
      actions.append(copyButton);
    }

    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.textContent = 'Bearbeiten';
    editButton.dataset.testid = editTestId;
    editButton.addEventListener('click', () => onEdit(type, entry));

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.textContent = 'Löschen';
    deleteButton.dataset.testid = deleteTestId;
    deleteButton.addEventListener('click', () => onDelete(type, entry));

    actions.append(editButton, deleteButton);
    item.append(description, kcal, source, actions);
    listElement.append(item);
  }
}

export function createEntryForm({
  kind = null,
  allowKind = false,
  initial = {},
  onSubmit,
  onCancel = null,
  submitLabel = 'Speichern',
  resetOnSuccess = false,
  testIds = {},
} = {}) {
  if (typeof onSubmit !== 'function') {
    throw new TypeError('onSubmit ist erforderlich');
  }
  formCounter += 1;
  const suffix = String(formCounter);
  const ids = {
    kind: testIds.kind ?? 'entry-kind',
    description: testIds.description ?? 'entry-description',
    kcal: testIds.kcal ?? 'entry-kcal',
    submit: testIds.submit ?? 'entry-save',
    cancel: testIds.cancel ?? 'entry-cancel',
    error: testIds.error ?? 'entry-error',
  };

  const form = document.createElement('form');
  form.dataset.testid = testIds.form ?? 'entry-form';
  form.noValidate = true;
  form.className = 'entry-form';

  const kindSelect = document.createElement('select');
  kindSelect.id = `${ids.kind}-${suffix}`;
  kindSelect.dataset.testid = ids.kind;
  const foodOption = document.createElement('option');
  foodOption.value = 'food';
  foodOption.textContent = 'Essen';
  const movementOption = document.createElement('option');
  movementOption.value = 'movement';
  movementOption.textContent = 'Bewegung';
  kindSelect.append(foodOption, movementOption);
  kindSelect.value = kind === 'movement' ? 'movement' : 'food';
  if (initial.kind === 'movement') {
    kindSelect.value = 'movement';
  }

  const descriptionInput = document.createElement('input');
  descriptionInput.id = `${ids.description}-${suffix}`;
  descriptionInput.type = 'text';
  descriptionInput.autocomplete = 'off';
  descriptionInput.maxLength = 200;
  descriptionInput.dataset.testid = ids.description;
  descriptionInput.value = initial.description ?? '';

  const kcalInput = document.createElement('input');
  kcalInput.id = `${ids.kcal}-${suffix}`;
  kcalInput.type = 'text';
  kcalInput.inputMode = 'numeric';
  kcalInput.autocomplete = 'off';
  kcalInput.dataset.testid = ids.kcal;
  kcalInput.value =
    initial.kcal === undefined || initial.kcal === null ? '' : String(initial.kcal);

  if (allowKind) {
    form.append(createLabeledField('Art', kindSelect));
  }
  form.append(
    createLabeledField('Beschreibung', descriptionInput),
    createLabeledField('Kalorien (kcal)', kcalInput),
  );

  const actions = document.createElement('div');
  actions.className = 'form-actions';
  const submitButton = document.createElement('button');
  submitButton.type = 'submit';
  submitButton.textContent = submitLabel;
  submitButton.dataset.testid = ids.submit;
  actions.append(submitButton);

  if (typeof onCancel === 'function') {
    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.textContent = 'Abbrechen';
    cancelButton.dataset.testid = ids.cancel;
    cancelButton.addEventListener('click', () => onCancel());
    actions.append(cancelButton);
  }
  form.append(actions);

  const errorOutput = document.createElement('p');
  errorOutput.className = 'error';
  errorOutput.dataset.testid = ids.error;
  errorOutput.setAttribute('role', 'alert');
  form.append(errorOutput);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorOutput.textContent = '';
    const itemKind = allowKind ? kindSelect.value : kind;
    try {
      await onSubmit({
        kind: itemKind,
        description: descriptionInput.value,
        kcal: kcalInput.value,
      });
      if (resetOnSuccess) {
        descriptionInput.value = '';
        kcalInput.value = '';
        errorOutput.textContent = '';
      }
    } catch (error) {
      errorOutput.textContent = entryErrorMessage(error);
    }
  });

  return {
    element: form,
    kindSelect,
    descriptionInput,
    kcalInput,
    submitButton,
    errorOutput,
    setValues(values = {}) {
      if (allowKind && values.kind) {
        kindSelect.value = values.kind;
      }
      if (values.description !== undefined) {
        descriptionInput.value = values.description ?? '';
      }
      if (values.kcal !== undefined) {
        kcalInput.value = values.kcal === null ? '' : String(values.kcal);
      }
    },
    clearError() {
      errorOutput.textContent = '';
    },
  };
}

export default createEntryForm;
