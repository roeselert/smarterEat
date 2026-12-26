const ERROR_MESSAGES = Object.freeze({
  INVALID_SEX: 'Bitte wähle ein Geschlecht (männlich oder weiblich).',
  INVALID_AGE: 'Bitte gib ein ganzzahliges Alter zwischen 1 und 120 Jahren ein.',
  INVALID_HEIGHT: 'Bitte gib eine ganzzahlige Größe zwischen 50 und 250 cm ein.',
  INVALID_WEIGHT: 'Bitte gib ein Gewicht zwischen 20 und 400 kg ein.',
  INVALID_GOAL_OFFSET:
    'Bitte gib eine ganzzahlige Zielanpassung zwischen -5000 und 5000 kcal ein oder lasse das Feld leer.',
  PROFILE_REQUIRED: 'Bitte lege zuerst dein Profil an.',
});

export function profileErrorMessage(error) {
  return ERROR_MESSAGES[error?.code] ?? 'Speichern des Profils ist fehlgeschlagen. Bitte Eingaben prüfen.';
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

export function mountProfileForm(
  container,
  { profileManagement, mode = 'edit', onSaved = async () => {} } = {},
) {
  let disposed = false;
  container.replaceChildren();

  const section = document.createElement('section');
  section.className = 'profile-section';
  section.dataset.testid = 'profile-form-section';

  const heading = document.createElement('h2');
  heading.textContent = mode === 'setup' ? 'Profil einrichten' : 'Profil';
  section.append(heading);

  const intro = document.createElement('p');
  intro.textContent =
    'Dein Profil wird nur lokal auf diesem Gerät gespeichert. Alle Angaben werden für den Grundumsatz benötigt.';
  section.append(intro);

  const form = document.createElement('form');
  form.dataset.testid = 'profile-form';
  form.noValidate = true;

  const sexSelect = document.createElement('select');
  sexSelect.id = 'profile-sex';
  sexSelect.dataset.testid = 'profile-sex';
  const placeholderOption = document.createElement('option');
  placeholderOption.value = '';
  placeholderOption.textContent = 'Bitte wählen';
  const maleOption = document.createElement('option');
  maleOption.value = 'male';
  maleOption.textContent = 'Männlich';
  const femaleOption = document.createElement('option');
  femaleOption.value = 'female';
  femaleOption.textContent = 'Weiblich';
  sexSelect.append(placeholderOption, maleOption, femaleOption);

  const ageInput = document.createElement('input');
  ageInput.id = 'profile-age';
  ageInput.type = 'text';
  ageInput.inputMode = 'numeric';
  ageInput.autocomplete = 'off';
  ageInput.dataset.testid = 'profile-age';

  const heightInput = document.createElement('input');
  heightInput.id = 'profile-height';
  heightInput.type = 'text';
  heightInput.inputMode = 'numeric';
  heightInput.autocomplete = 'off';
  heightInput.dataset.testid = 'profile-height';

  const weightInput = document.createElement('input');
  weightInput.id = 'profile-weight';
  weightInput.type = 'text';
  weightInput.inputMode = 'decimal';
  weightInput.autocomplete = 'off';
  weightInput.dataset.testid = 'profile-weight';

  const goalInput = document.createElement('input');
  goalInput.id = 'profile-goal-offset';
  goalInput.type = 'text';
  goalInput.inputMode = 'numeric';
  goalInput.autocomplete = 'off';
  goalInput.placeholder = 'Optional, z. B. -500';
  goalInput.dataset.testid = 'profile-goal-offset';

  form.append(
    field('Geschlecht', sexSelect),
    field('Alter (Jahre)', ageInput),
    field('Größe (cm)', heightInput),
    field('Gewicht (kg)', weightInput),
    field('Zielanpassung (kcal, optional)', goalInput),
  );

  const actions = document.createElement('div');
  actions.className = 'form-actions';
  const saveButton = document.createElement('button');
  saveButton.type = 'submit';
  saveButton.textContent = 'Speichern';
  saveButton.dataset.testid = 'profile-save';
  actions.append(saveButton);
  form.append(actions);

  const bmrOutput = document.createElement('p');
  bmrOutput.dataset.testid = 'profile-bmr';
  bmrOutput.className = 'result';
  bmrOutput.textContent = 'Grundumsatz: noch nicht berechnet';

  const status = document.createElement('p');
  status.dataset.testid = 'profile-status';
  status.setAttribute('role', 'status');

  const errorOutput = document.createElement('p');
  errorOutput.dataset.testid = 'profile-error';
  errorOutput.className = 'error';
  errorOutput.setAttribute('role', 'alert');

  section.append(form, bmrOutput, status, errorOutput);
  container.append(section);

  function clearMessages() {
    errorOutput.textContent = '';
    status.textContent = '';
  }

  function showBmr(profile) {
    if (profile && typeof profile.restingEnergyKcal === 'function') {
      bmrOutput.textContent = `Grundumsatz: ${profile.restingEnergyKcal()} kcal`;
    } else {
      bmrOutput.textContent = 'Grundumsatz: noch nicht berechnet';
    }
  }

  function fillProfile(profile) {
    if (!profile) {
      return;
    }
    sexSelect.value = profile.sex;
    ageInput.value = String(profile.ageYears);
    heightInput.value = String(profile.heightCm);
    weightInput.value = String(profile.weightKg);
    goalInput.value = profile.goalOffsetKcal === null ? '' : String(profile.goalOffsetKcal);
    showBmr(profile);
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (disposed) {
      return;
    }
    clearMessages();
    try {
      const saved = await profileManagement.saveProfile({
        sex: sexSelect.value,
        ageYears: ageInput.value,
        heightCm: heightInput.value,
        weightKg: weightInput.value,
        goalOffsetKcal: goalInput.value,
      });
      if (disposed) {
        return;
      }
      fillProfile(saved);
      showBmr(saved);
      status.textContent = 'Profil gespeichert.';
      await onSaved(saved);
    } catch (error) {
      if (!disposed) {
        errorOutput.textContent = profileErrorMessage(error);
        status.textContent = '';
      }
    }
  });

  const loadPromise = (async () => {
    try {
      const existing = await profileManagement.getProfile();
      if (!disposed && existing) {
        fillProfile(existing);
      }
    } catch {
      if (!disposed) {
        errorOutput.textContent = 'Profil konnte nicht geladen werden.';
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

export default mountProfileForm;
