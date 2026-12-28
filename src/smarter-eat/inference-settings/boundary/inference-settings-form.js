import { INFERENCE_BASE_URL } from '../entity/inference-config.js';

const ERROR_MESSAGES = Object.freeze({
  INVALID_MODEL: 'Bitte gib ein Modell an (maximal 200 Zeichen).',
});

export function settingsErrorMessage(error) {
  return (
    ERROR_MESSAGES[error?.code] ??
    'Speichern der KI-Einstellungen ist fehlgeschlagen. Bitte Eingaben prüfen.'
  );
}

function field(labelText, input) {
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

export function mountInferenceSettingsForm(
  container,
  { providerConfiguration, onSaved = async () => {} } = {},
) {
  let disposed = false;
  container.replaceChildren();

  const section = document.createElement('section');
  section.className = 'settings-section';

  const heading = document.createElement('h2');
  heading.textContent = 'Einstellungen';
  section.append(heading);

  const privacyNote = document.createElement('p');
  privacyNote.textContent =
    'Die Basis-URL ist fest auf den Hugging Face Router eingestellt. KI-Anfragen verwenden das angemeldete Hugging-Face-Konto (Sitzungs-Token); nur das Modell wird lokal gespeichert.';
  section.append(privacyNote);

  const fixedUrlRow = document.createElement('p');
  fixedUrlRow.className = 'fixed-url-row';
  const fixedUrlLabel = document.createElement('span');
  fixedUrlLabel.textContent = 'Basis-URL (fest): ';
  const fixedUrlValue = document.createElement('code');
  fixedUrlValue.dataset.testid = 'inference-fixed-url';
  fixedUrlValue.textContent = INFERENCE_BASE_URL;
  fixedUrlRow.append(fixedUrlLabel, fixedUrlValue);
  section.append(fixedUrlRow);

  const form = document.createElement('form');
  form.dataset.testid = 'inference-settings-form';
  form.noValidate = true;

  const modelInput = document.createElement('input');
  modelInput.id = 'inference-model';
  modelInput.type = 'text';
  modelInput.autocomplete = 'off';
  modelInput.dataset.testid = 'inference-model';

  form.append(field('Modell', modelInput));

  const actions = document.createElement('div');
  actions.className = 'form-actions';
  const saveButton = document.createElement('button');
  saveButton.type = 'submit';
  saveButton.textContent = 'Speichern';
  saveButton.dataset.testid = 'inference-save';
  actions.append(saveButton);
  form.append(actions);

  const status = document.createElement('p');
  status.dataset.testid = 'inference-status';
  status.setAttribute('role', 'status');
  status.textContent = 'KI ist nicht konfiguriert.';

  const errorOutput = document.createElement('p');
  errorOutput.dataset.testid = 'inference-error';
  errorOutput.className = 'error';
  errorOutput.setAttribute('role', 'alert');

  section.append(form, status, errorOutput);
  container.append(section);

  function applyDisplay(display, configured) {
    modelInput.value = display.model;
    status.textContent = configured ? 'KI ist konfiguriert.' : 'KI ist nicht konfiguriert.';
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (disposed) {
      return;
    }
    errorOutput.textContent = '';
    try {
      const saved = await providerConfiguration.saveConfiguration({
        model: modelInput.value,
      });
      if (disposed) {
        return;
      }
      const display = await providerConfiguration.getForDisplay();
      if (disposed) {
        return;
      }
      applyDisplay(display, saved.isConfigured());
      status.textContent = saved.isConfigured()
        ? 'Gespeichert. KI ist konfiguriert.'
        : 'Gespeichert. KI ist nicht konfiguriert.';
      await onSaved(saved);
    } catch (error) {
      if (!disposed) {
        errorOutput.textContent = settingsErrorMessage(error);
      }
    }
  });

  const loadPromise = (async () => {
    try {
      const display = await providerConfiguration.getForDisplay();
      const configured = await providerConfiguration.isConfigured();
      if (!disposed) {
        applyDisplay(display, configured);
      }
    } catch (error) {
      if (!disposed) {
        errorOutput.textContent = settingsErrorMessage(error);
      }
    }
  })();

  return {
    element: section,
    ready: loadPromise,
    destroy() {
      disposed = true;
      container.replaceChildren();
    },
  };
}

export default mountInferenceSettingsForm;
