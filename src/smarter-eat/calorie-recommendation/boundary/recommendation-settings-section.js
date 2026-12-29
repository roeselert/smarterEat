const ERROR_MESSAGES = Object.freeze({
  INVALID_SETTING:
    'Die Einstellung konnte nicht gespeichert werden. Bitte versuche es erneut.',
});

const FALLBACK_ERROR =
  'Die Einstellung konnte nicht gespeichert werden. Bitte versuche es erneut.';

const PRIVACY_NOTE =
  'Wenn aktiviert, erstellt die konfigurierte KI für eine hochkalorische Mahlzeit (ab 500 kcal) eine konkrete Empfehlung zur Kalorienreduktion. Dabei werden nur Beschreibung und Kalorienzahl der Mahlzeit an den KI-Anbieter gesendet; Profil, Chat-Verlauf und Tagesbudget werden nicht übermittelt. Ohne KI-Konfiguration, offline oder bei einem Fehler wird keine Empfehlung angezeigt.';

export function settingsErrorMessage(error) {
  return ERROR_MESSAGES[error?.code] ?? FALLBACK_ERROR;
}

export function mountCalorieRecommendationSettings(
  container,
  { calorieRecommendation } = {},
) {
  let disposed = false;
  let busy = false;
  let previousChecked = false;
  container.replaceChildren();

  const section = document.createElement('section');
  section.className = 'settings-section calorie-recommendation-settings';
  section.dataset.testid = 'recommendation-settings-section';

  const heading = document.createElement('h2');
  heading.textContent = 'Kalorien-Empfehlung';

  const privacyNote = document.createElement('p');
  privacyNote.id = 'calorie-recommendation-privacy-note';
  privacyNote.textContent = PRIVACY_NOTE;

  const switchField = document.createElement('div');
  switchField.className = 'switch-field';

  const switchInput = document.createElement('input');
  switchInput.type = 'checkbox';
  switchInput.id = 'calorie-recommendation-enabled';
  switchInput.dataset.testid = 'recommendation-enabled-switch';
  switchInput.setAttribute('role', 'switch');
  switchInput.setAttribute('aria-describedby', privacyNote.id);
  switchInput.checked = false;

  const switchLabel = document.createElement('label');
  switchLabel.htmlFor = 'calorie-recommendation-enabled';
  switchLabel.textContent = 'Empfehlung zur Kalorienreduktion anzeigen';

  switchField.append(switchInput, switchLabel);

  const status = document.createElement('p');
  status.dataset.testid = 'recommendation-settings-status';
  status.setAttribute('role', 'status');

  const errorOutput = document.createElement('p');
  errorOutput.className = 'error';
  errorOutput.dataset.testid = 'recommendation-settings-error';
  errorOutput.setAttribute('role', 'alert');

  section.append(heading, privacyNote, switchField, status, errorOutput);
  container.append(section);

  switchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      if (
        !switchInput.disabled &&
        typeof switchInput.click === 'function'
      ) {
        switchInput.click();
      }
    }
  });

  switchInput.addEventListener('change', async () => {
    if (disposed || busy) {
      return;
    }
    const nextChecked = switchInput.checked;
    const previousValue = previousChecked;
    const hadFocus =
      typeof document !== 'undefined' && document.activeElement === switchInput;
    busy = true;
    switchInput.disabled = true;
    status.textContent = '';
    errorOutput.textContent = '';
    try {
      const result = await calorieRecommendation.setEnabled(nextChecked);
      if (disposed) {
        return;
      }
      const enabled = Boolean(result?.enabled ?? nextChecked);
      switchInput.checked = enabled;
      previousChecked = enabled;
      status.textContent = enabled
        ? 'Empfehlung ist aktiviert.'
        : 'Empfehlung ist deaktiviert.';
    } catch (error) {
      if (disposed) {
        return;
      }
      switchInput.checked = previousValue;
      errorOutput.textContent = settingsErrorMessage(error);
    } finally {
      if (!disposed) {
        busy = false;
        switchInput.disabled = false;
        if (hadFocus && typeof switchInput.focus === 'function') {
          switchInput.focus();
        }
      }
    }
  });

  const ready = (async () => {
    try {
      const settings = await calorieRecommendation.getSettings();
      if (disposed) {
        return;
      }
      const enabled = Boolean(settings?.enabled);
      switchInput.checked = enabled;
      previousChecked = enabled;
    } catch (error) {
      if (!disposed) {
        errorOutput.textContent = settingsErrorMessage(error);
      }
    }
  })();

  return {
    element: section,
    ready,
    destroy() {
      disposed = true;
      container.replaceChildren();
    },
  };
}

export default mountCalorieRecommendationSettings;
