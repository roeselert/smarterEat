import { describe, expect, it, vi } from 'vitest';
import { registerServiceWorker } from '../../../src/smarter-eat/app-shell/boundary/pwa-registration.js';

function withNavigator(navigatorValue, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: navigatorValue,
    configurable: true,
    writable: true,
  });
  return Promise.resolve()
    .then(run)
    .finally(() => {
      if (original) {
        Object.defineProperty(globalThis, 'navigator', original);
      } else {
        delete globalThis.navigator;
      }
    });
}

describe('pwa-registration update hint (FR-1, NFR-4)', () => {
  it('shows the Einstellungen cache hint when a new service worker is installed', async () => {
    let updateFound = null;
    let stateChange = null;
    const installing = {
      state: 'installing',
      addEventListener(type, callback) {
        if (type === 'statechange') {
          stateChange = callback;
        }
      },
    };
    const registration = {
      waiting: null,
      installing,
      addEventListener(type, callback) {
        if (type === 'updatefound') {
          updateFound = callback;
        }
      },
    };
    const statusElement = { textContent: '' };
    const serviceWorker = {
      controller: {},
      register: vi.fn(async () => registration),
      ready: Promise.resolve(registration),
    };

    await withNavigator({ serviceWorker }, async () => {
      await registerServiceWorker({ statusElement });
      expect(statusElement.textContent).toBe('App ist offline verfügbar.');

      expect(updateFound).toBeTypeOf('function');
      updateFound();
      expect(stateChange).toBeTypeOf('function');
      installing.state = 'installed';
      stateChange();

      expect(statusElement.textContent).toBe(
        'Neue Version verfügbar. Cache in den Einstellungen leeren und neu laden.',
      );
      expect(statusElement.textContent).not.toContain('Bitte lade die Seite neu');
      expect(statusElement.textContent).toContain('Einstellungen');
    });
    expect(serviceWorker.register).toHaveBeenCalledWith('./sw.js', { scope: './' });
  });

  it('keeps German fallback statuses when service workers are unsupported or registration fails', async () => {
    const unsupportedStatus = { textContent: '' };
    await withNavigator({}, async () => {
      await registerServiceWorker({ statusElement: unsupportedStatus });
      expect(unsupportedStatus.textContent).toBe(
        'Offline-Cache wird von diesem Browser nicht unterstützt.',
      );
    });

    const failedStatus = { textContent: '' };
    await withNavigator(
      {
        serviceWorker: {
          register: vi.fn(async () => {
            throw new Error('blocked');
          }),
          ready: Promise.resolve(null),
        },
      },
      async () => {
        await registerServiceWorker({ statusElement: failedStatus });
        expect(failedStatus.textContent).toBe(
          'Offline-Cache konnte nicht eingerichtet werden.',
        );
      },
    );
  });
});
