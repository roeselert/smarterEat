const ERROR_MESSAGES = Object.freeze({
  INVALID_BASE_URL: 'Bitte gib eine gültige HTTP- oder HTTPS-Basis-URL ein.',
  INVALID_MODEL: 'Bitte gib ein Modell an (maximal 200 Zeichen).',
  INVALID_TOKEN: 'Der API-Token ist zu lang (maximal 4096 Zeichen).',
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
  let clearTokenFlag = false;
  container.replaceChildren();

  const section = document.createElement('section');
  section.className = 'settings-section';

  const heading = document.createElement('h2');
  heading.textContent = 'Einstellungen';
  section.append(heading);

  const privacyNote = document.createElement('p');
  privacyNote.textContent =
    'Basis-URL, Token und Modell werden nur lokal gespeichert und nur für KI-Anfragen an die konfigurierte Basis-URL verwendet.';
  section.append(privacyNote);

  const form = document.createElement('form');
  form.dataset.testid = 'inference-settings-form';
  form.noValidate = true;

  const baseUrlInput = document.createElement('input');
  baseUrlInput.id = 'inference-base-url';
  baseUrlInput.type = 'url';
  baseUrlInput.autocomplete = 'off';
  baseUrlInput.dataset.testid = 'inference-base-url';

  const tokenInput = document.createElement('input');
  tokenInput.id = 'inference-token';
  tokenInput.type = 'password';
  tokenInput.autocomplete = 'off';
  tokenInput.dataset.testid = 'inference-token';

  const modelInput = document.createElement('input');
  modelInput.id = 'inference-model';
  modelInput.type = 'text';
  modelInput.autocomplete = 'off';
  modelInput.dataset.testid = 'inference-model';

  form.append(
    field('Basis-URL', baseUrlInput),
    field('API-Token', tokenInput),
    field('Modell', modelInput),
  );

  const actions = document.createElement('div');
  actions.className = 'form-actions';
  const saveButton = document.createElement('button');
  saveButton.type = 'submit';
  saveButton.textContent = 'Speichern';
  saveButton.dataset.testid = 'inference-save';

  const clearTokenButton = document.createElement('button');
  clearTokenButton.type = 'button';
  clearTokenButton.textContent = 'Token löschen';
  clearTokenButton.dataset.testid = 'inference-clear-token';

  actions.append(saveButton, clearTokenButton);
  form.append(actions);

  const status = document.createElement('p');
  status.dataset.testid = 'inference-status';
  status.setAttribute('role', 'status');

  const errorOutput = document.createElement('p');
  errorOutput.dataset.testid = 'inference-error';
  errorOutput.className = 'error';
  errorOutput.setAttribute('role', 'alert');

  section.append(form, status, errorOutput);
  container.append(section);

  function applyDisplay(display, configured) {
    baseUrlInput.value = display.baseUrl;
    modelInput.value = display.model;
    tokenInput.value = '';
    clearTokenFlag = false;
    tokenInput.placeholder = display.hasToken
      ? 'Token gespeichert – leer lassen zum Beibehalten'
      : 'API-Token';
    status.textContent = configured ? 'KI ist konfiguriert.' : 'KI ist nicht konfiguriert.';
  }

  tokenInput.addEventListener('input', () => {
    if (tokenInput.value.trim().length > 0) {
      clearTokenFlag = false;
      tokenInput.placeholder = 'Neuer Token wird beim Speichern übernommen';
    }
  });

  clearTokenButton.addEventListener('click', () => {
    clearTokenFlag = true;
    tokenInput.value = '';
    tokenInput.placeholder = 'Token wird beim Speichern gelöscht';
    errorOutput.textContent = '';
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (disposed) {
      return;
    }
    errorOutput.textContent = '';
    try {
      const saved = await providerConfiguration.saveConfiguration({
        baseUrl: baseUrlInput.value,
        model: modelInput.value,
        token: tokenInput.value,
        clearToken: clearTokenFlag,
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
