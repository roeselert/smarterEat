import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mountCalorieRecommendationSettings,
  settingsErrorMessage,
} from '../../../src/smarter-eat/calorie-recommendation/boundary/recommendation-settings-section.js';
import {
  createFakeElement,
  deferred,
  findByTestId,
  findElement,
  installFakeDom,
} from '../../helpers/fake-dom.js';

const PRIVACY_NOTE =
  'Wenn aktiviert, erstellt die konfigurierte KI für eine hochkalorische Mahlzeit (ab 500 kcal) eine konkrete Empfehlung zur Kalorienreduktion. Dabei werden nur Beschreibung und Kalorienzahl der Mahlzeit an den KI-Anbieter gesendet; Profil, Chat-Verlauf und Tagesbudget werden nicht übermittelt. Ohne KI-Konfiguration, offline oder bei einem Fehler wird keine Empfehlung angezeigt.';
const ERROR_MESSAGE =
  'Die Einstellung konnte nicht gespeichert werden. Bitte versuche es erneut.';

let env;

beforeEach(() => {
  env = installFakeDom();
});

afterEach(() => {
  env.restore();
});

function mount({ getSettings = vi.fn(async () => ({ enabled: false })), setEnabled = vi.fn(async (enabled) => ({ enabled })) } = {}) {
  const container = createFakeElement('div');
  const controller = mountCalorieRecommendationSettings(container, {
    calorieRecommendation: { getSettings, setEnabled },
  });
  return { container, controller, getSettings, setEnabled };
}

describe('recommendation settings section boundary (FR-1, NFR-1, NFR-4)', () => {
  it('maps INVALID_SETTING and unknown errors to the exact German message', () => {
    expect(settingsErrorMessage({ code: 'INVALID_SETTING' })).toBe(ERROR_MESSAGE);
    expect(settingsErrorMessage(new Error('raw'))).toBe(ERROR_MESSAGE);
    expect(settingsErrorMessage({ code: 'OTHER' })).toBe(ERROR_MESSAGE);
    expect(settingsErrorMessage(null)).toBe(ERROR_MESSAGE);
  });

  it('mounts the accessible section, switch, status/error roles and privacy note with textContent only', async () => {
    const { container, controller } = mount();
    await controller.ready;

    const section = findByTestId(container, 'recommendation-settings-section');
    expect(section).toBe(controller.element);
    expect(section.tagName).toBe('SECTION');
    expect(section.className).toBe('settings-section calorie-recommendation-settings');

    const heading = findElement(section, (node) => node.tagName === 'H2');
    expect(heading.textContent).toBe('Kalorien-Empfehlung');

    const switchInput = findByTestId(container, 'recommendation-enabled-switch');
    expect(switchInput.tagName).toBe('INPUT');
    expect(switchInput.type).toBe('checkbox');
    expect(switchInput.id).toBe('calorie-recommendation-enabled');
    expect(switchInput.getAttribute('role')).toBe('switch');
    expect(switchInput.checked).toBe(false);
    expect(switchInput.getAttribute('aria-describedby')).toBe(
      'calorie-recommendation-privacy-note',
    );

    const label = findElement(section, (node) => node.tagName === 'LABEL');
    expect(label.textContent).toBe('Empfehlung zur Kalorienreduktion anzeigen');
    expect(label.htmlFor).toBe(switchInput.id);

    const privacyNote = findElement(
      section,
      (node) => node.id === 'calorie-recommendation-privacy-note',
    );
    expect(privacyNote.textContent).toBe(PRIVACY_NOTE);
    expect(privacyNote.textContent).toContain('nur Beschreibung und Kalorienzahl');
    expect(privacyNote.textContent).toContain('Profil, Chat-Verlauf und Tagesbudget');
    expect(privacyNote.textContent).toContain('Ohne KI-Konfiguration, offline oder bei einem Fehler');

    const status = findByTestId(container, 'recommendation-settings-status');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('');
    const error = findByTestId(container, 'recommendation-settings-error');
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.className).toBe('error');
    expect(error.textContent).toBe('');

    // Rendering uses DOM/textContent only (no HTML sink properties were needed).
    expect(section.innerHTML).toBeUndefined();
  });

  it('loads the enabled state from the control in ready', async () => {
    const getSettings = vi.fn(async () => ({ enabled: true }));
    const { container, controller } = mount({ getSettings });
    await controller.ready;
    expect(getSettings).toHaveBeenCalledTimes(1);
    expect(findByTestId(container, 'recommendation-enabled-switch').checked).toBe(true);
  });

  it('shows a mapped German alert when loading settings fails and keeps the app usable', async () => {
    const getSettings = vi.fn(async () => {
      throw Object.assign(new Error('db down'), { code: 'INVALID_SETTING' });
    });
    const { container, controller } = mount({ getSettings });
    await expect(controller.ready).resolves.toBeUndefined();
    const error = findByTestId(container, 'recommendation-settings-error');
    expect(error.textContent).toBe(ERROR_MESSAGE);
    expect(error.textContent).not.toContain('db down');
    expect(findByTestId(container, 'recommendation-enabled-switch').disabled).toBe(false);
  });

  it('saves toggles immediately, disables the switch while busy, ignores duplicates and shows German status', async () => {
    const getSettings = vi.fn(async () => ({ enabled: false }));
    const gate = deferred();
    const setEnabled = vi.fn(() => gate.promise);
    const { container, controller } = mount({ getSettings, setEnabled });
    await controller.ready;
    const switchInput = findByTestId(container, 'recommendation-enabled-switch');
    const status = findByTestId(container, 'recommendation-settings-status');
    const error = findByTestId(container, 'recommendation-settings-error');

    switchInput.checked = true;
    const changePromise = switchInput.emit('change');
    expect(setEnabled).toHaveBeenCalledTimes(1);
    expect(setEnabled).toHaveBeenCalledWith(true);
    expect(switchInput.disabled).toBe(true);
    expect(status.textContent).toBe('');
    expect(error.textContent).toBe('');

    // Duplicate change while busy is ignored even if the disabled state is bypassed.
    switchInput.checked = false;
    await switchInput.emit('change');
    expect(setEnabled).toHaveBeenCalledTimes(1);

    gate.resolve({ enabled: true });
    await changePromise;
    expect(switchInput.checked).toBe(true);
    expect(switchInput.disabled).toBe(false);
    expect(status.textContent).toBe('Empfehlung ist aktiviert.');
    expect(error.textContent).toBe('');

    setEnabled.mockImplementationOnce(async (enabled) => ({ enabled }));
    switchInput.checked = false;
    await switchInput.emit('change');
    expect(setEnabled).toHaveBeenCalledWith(false);
    expect(switchInput.checked).toBe(false);
    expect(status.textContent).toBe('Empfehlung ist deaktiviert.');
    expect(error.textContent).toBe('');
  });

  it('reverts the switch and shows the alert when saving fails, then allows a retry', async () => {
    const getSettings = vi.fn(async () => ({ enabled: true }));
    const setEnabled = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('raw'), { code: 'INVALID_SETTING' }))
      .mockRejectedValueOnce(new Error('raw unknown'))
      .mockResolvedValueOnce({ enabled: false });
    const { container, controller } = mount({ getSettings, setEnabled });
    await controller.ready;
    const switchInput = findByTestId(container, 'recommendation-enabled-switch');
    const status = findByTestId(container, 'recommendation-settings-status');
    const error = findByTestId(container, 'recommendation-settings-error');
    expect(switchInput.checked).toBe(true);

    switchInput.checked = false;
    await switchInput.emit('change');
    expect(switchInput.checked).toBe(true);
    expect(error.textContent).toBe(ERROR_MESSAGE);
    expect(error.textContent).not.toContain('raw');
    expect(error.getAttribute('role')).toBe('alert');
    expect(status.textContent).toBe('');
    expect(switchInput.disabled).toBe(false);

    switchInput.checked = false;
    await switchInput.emit('change');
    expect(switchInput.checked).toBe(true);
    expect(error.textContent).toBe(ERROR_MESSAGE);

    switchInput.checked = false;
    await switchInput.emit('change');
    expect(switchInput.checked).toBe(false);
    expect(error.textContent).toBe('');
    expect(status.textContent).toBe('Empfehlung ist deaktiviert.');
    expect(setEnabled).toHaveBeenCalledTimes(3);
  });

  it('toggles via Enter keydown with preventDefault and does not activate while disabled', async () => {
    const setEnabled = vi.fn(async (enabled) => ({ enabled }));
    const { container, controller } = mount({ setEnabled });
    await controller.ready;
    const switchInput = findByTestId(container, 'recommendation-enabled-switch');

    const event = await switchInput.emit('keydown', { key: 'Enter' });
    expect(event.defaultPrevented).toBe(true);
    expect(switchInput.clickCount).toBe(1);
    await vi.waitFor(() => {
      expect(setEnabled).toHaveBeenCalledWith(true);
    });
    expect(switchInput.checked).toBe(true);

    const clicksBefore = switchInput.clickCount;
    switchInput.disabled = true;
    await switchInput.emit('keydown', { key: 'Enter' });
    expect(switchInput.clickCount).toBe(clicksBefore);

    // Other keys are ignored by the custom Enter handler.
    const otherEvent = await switchInput.emit('keydown', { key: 'a' });
    expect(otherEvent.defaultPrevented).toBe(false);
  });

  it('destroy clears the container and ignores pending ready/toggle results', async () => {
    const readyGate = deferred();
    const getSettings = vi.fn(() => readyGate.promise);
    const { container, controller } = mount({ getSettings });
    const switchInput = findByTestId(container, 'recommendation-enabled-switch');
    controller.destroy();
    expect(container.children).toEqual([]);
    readyGate.resolve({ enabled: true });
    await controller.ready;
    expect(switchInput.checked).toBe(false);

    const toggleGate = deferred();
    const getSettings2 = vi.fn(async () => ({ enabled: false }));
    const setEnabled = vi.fn(() => toggleGate.promise);
    const container2 = createFakeElement('div');
    const controller2 = mountCalorieRecommendationSettings(container2, {
      calorieRecommendation: { getSettings: getSettings2, setEnabled },
    });
    await controller2.ready;
    const switch2 = findByTestId(container2, 'recommendation-enabled-switch');
    const status2 = findByTestId(container2, 'recommendation-settings-status');
    switch2.checked = true;
    const changePromise = switch2.emit('change');
    controller2.destroy();
    toggleGate.resolve({ enabled: true });
    await changePromise;
    expect(container2.children).toEqual([]);
    expect(status2.textContent).toBe('');
    expect(switch2.disabled).toBe(true);
  });
});
