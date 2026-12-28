import { describe, expect, it, vi } from 'vitest';
import {
  APP_CACHE_PREFIX,
  cacheErrorMessage,
  clearAppCaches,
  mountAppCacheSection,
} from '../../../src/smarter-eat/app-shell/boundary/app-cache.js';

const APP_SCOPE = 'https://app.example.test/smarter-eat/';

const OFFLINE_MESSAGE =
  'Du bist offline. Bitte stelle eine Internetverbindung her, um den Cache zu leeren und die App neu zu laden.';
const UNSUPPORTED_MESSAGE =
  'Dieser Browser unterstützt das Leeren des Offline-Caches nicht.';
const FAILED_MESSAGE = 'Cache konnte nicht geleert werden. Bitte versuche es erneut.';
const STATUS_MESSAGE = 'Cache geleert. Seite wird neu geladen …';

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
    type: '',
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    append(...nodes) {
      for (const node of nodes) {
        if (node && typeof node === 'object') {
          this.children.push(node);
        }
      }
    },
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
      listeners.get(type).push(handler);
    },
    async dispatchClick() {
      if (this.disabled) {
        return;
      }
      const handlers = listeners.get('click') ?? [];
      await Promise.all(handlers.map((handler) => handler({ target: this })));
    },
  };
  return element;
}

function installFakeDocument() {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    value: { createElement: (tagName) => createFakeElement(tagName) },
    configurable: true,
    writable: true,
  });
  return () => {
    if (previous) {
      Object.defineProperty(globalThis, 'document', previous);
    } else {
      delete globalThis.document;
    }
  };
}

function findByTestId(root, testId) {
  if (!root) {
    return null;
  }
  if (root.dataset?.testid === testId) {
    return root;
  }
  for (const child of root.children ?? []) {
    const found = findByTestId(child, testId);
    if (found) {
      return found;
    }
  }
  return null;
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

describe('app-cache boundary (FR-1, NFR-1, NFR-2, NFR-4)', () => {
  it('exports the app cache prefix and German error messages', () => {
    expect(APP_CACHE_PREFIX).toBe('smarter-eat-shell-');
    expect(cacheErrorMessage({ code: 'CACHE_OFFLINE' })).toBe(OFFLINE_MESSAGE);
    expect(cacheErrorMessage({ code: 'CACHE_UNSUPPORTED' })).toBe(UNSUPPORTED_MESSAGE);
    expect(cacheErrorMessage({ code: 'CACHE_CLEAR_FAILED' })).toBe(FAILED_MESSAGE);
    expect(cacheErrorMessage(new Error('unbekannt'))).toBe(FAILED_MESSAGE);
    expect(cacheErrorMessage(null)).toBe(FAILED_MESSAGE);
  });

  it('online deletes only smarter-eat-shell-* caches and unregisters only app-scope registrations', async () => {
    const deleted = [];
    const unregistered = [];
    const caches = {
      keys: vi.fn(async () => [
        'smarter-eat-shell-v1',
        'smarter-eat-shell-v2',
        'other-app-cache',
        'smarter-eat-shell-',
        'SMARTER-EAT-SHELL-upper',
      ]),
      delete: vi.fn(async (name) => {
        deleted.push(name);
        return true;
      }),
      match: vi.fn(async () => {
        throw new Error('caches.match darf nicht verwendet werden');
      }),
      put: vi.fn(async () => {
        throw new Error('caches.put darf nicht verwendet werden');
      }),
    };
    const serviceWorker = {
      getRegistrations: vi.fn(async () => [
        {
          scope: APP_SCOPE,
          unregister: async () => {
            unregistered.push(APP_SCOPE);
            return true;
          },
        },
        {
          scope: 'https://other.example.test/smarter-eat/',
          unregister: async () => {
            unregistered.push('other-origin');
            return true;
          },
        },
        {
          scope: 'https://app.example.test/',
          unregister: async () => {
            unregistered.push('root-scope');
            return true;
          },
        },
      ]),
    };

    const result = await clearAppCaches({
      caches,
      serviceWorker,
      isOnline: true,
      appScope: APP_SCOPE,
    });

    expect(caches.keys).toHaveBeenCalledTimes(1);
    expect(deleted).toEqual(['smarter-eat-shell-v1', 'smarter-eat-shell-v2', 'smarter-eat-shell-']);
    expect(caches.match).not.toHaveBeenCalled();
    expect(caches.put).not.toHaveBeenCalled();
    expect(unregistered).toEqual([APP_SCOPE]);
    expect(result).toEqual({
      deletedCaches: ['smarter-eat-shell-v1', 'smarter-eat-shell-v2', 'smarter-eat-shell-'],
      unregisteredCount: 1,
    });
  });

  it('offline rejects with CACHE_OFFLINE before touching caches or registrations', async () => {
    const caches = {
      keys: vi.fn(async () => ['smarter-eat-shell-v2']),
      delete: vi.fn(async () => true),
    };
    const serviceWorker = {
      getRegistrations: vi.fn(async () => []),
    };
    for (const isOnline of [false, () => false]) {
      await expect(
        clearAppCaches({ caches, serviceWorker, isOnline, appScope: APP_SCOPE }),
      ).rejects.toMatchObject({ code: 'CACHE_OFFLINE', message: OFFLINE_MESSAGE });
    }
    expect(caches.keys).not.toHaveBeenCalled();
    expect(caches.delete).not.toHaveBeenCalled();
    expect(serviceWorker.getRegistrations).not.toHaveBeenCalled();
  });

  it('uses navigator.onLine when isOnline is not provided', async () => {
    const caches = {
      keys: vi.fn(async () => ['smarter-eat-shell-v2']),
      delete: vi.fn(async () => true),
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
      writable: true,
    });
    try {
      await expect(
        clearAppCaches({ caches, serviceWorker: undefined, appScope: APP_SCOPE }),
      ).rejects.toMatchObject({ code: 'CACHE_OFFLINE' });
      expect(caches.delete).not.toHaveBeenCalled();
    } finally {
      if (original) {
        Object.defineProperty(globalThis, 'navigator', original);
      } else {
        delete globalThis.navigator;
      }
    }
  });

  it('rejects with CACHE_UNSUPPORTED when Cache Storage is unavailable or incomplete', async () => {
    for (const caches of [null, undefined, {}, { keys: async () => [] }]) {
      await expect(
        clearAppCaches({ caches, serviceWorker: {}, isOnline: true, appScope: APP_SCOPE }),
      ).rejects.toMatchObject({ code: 'CACHE_UNSUPPORTED', message: UNSUPPORTED_MESSAGE });
    }
  });

  it('skips unregistering when serviceWorker is unsupported and still deletes caches', async () => {
    const deleted = [];
    const caches = {
      keys: async () => ['smarter-eat-shell-v2', 'other-app-cache'],
      delete: async (name) => {
        deleted.push(name);
        return true;
      },
    };
    const result = await clearAppCaches({
      caches,
      serviceWorker: undefined,
      isOnline: true,
      appScope: APP_SCOPE,
    });
    expect(deleted).toEqual(['smarter-eat-shell-v2']);
    expect(result).toEqual({ deletedCaches: ['smarter-eat-shell-v2'], unregisteredCount: 0 });
  });

  it('maps cache deletion or unregistration rejections to CACHE_CLEAR_FAILED', async () => {
    const cachesDeleteRejects = {
      keys: async () => ['smarter-eat-shell-v2'],
      delete: async () => {
        throw new Error('delete failed');
      },
    };
    const serviceWorker = { getRegistrations: vi.fn(async () => []) };
    await expect(
      clearAppCaches({
        caches: cachesDeleteRejects,
        serviceWorker,
        isOnline: true,
        appScope: APP_SCOPE,
      }),
    ).rejects.toMatchObject({ code: 'CACHE_CLEAR_FAILED', message: FAILED_MESSAGE });
    expect(serviceWorker.getRegistrations).not.toHaveBeenCalled();

    const cachesWorks = {
      keys: async () => ['smarter-eat-shell-v2', 'other-app-cache'],
      delete: vi.fn(async () => true),
    };
    await expect(
      clearAppCaches({
        caches: cachesWorks,
        serviceWorker: {
          getRegistrations: async () => {
            throw new Error('registrations failed');
          },
        },
        isOnline: true,
        appScope: APP_SCOPE,
      }),
    ).rejects.toMatchObject({ code: 'CACHE_CLEAR_FAILED', message: FAILED_MESSAGE });

    await expect(
      clearAppCaches({
        caches: cachesWorks,
        serviceWorker: {
          getRegistrations: async () => [
            {
              scope: APP_SCOPE,
              unregister: async () => {
                throw new Error('unregister failed');
              },
            },
          ],
        },
        isOnline: true,
        appScope: APP_SCOPE,
      }),
    ).rejects.toMatchObject({ code: 'CACHE_CLEAR_FAILED', message: FAILED_MESSAGE });
  });

  it('mountAppCacheSection renders German section structure, roles and test hooks', async () => {
    const restore = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const controller = mountAppCacheSection(container, {
        clearImpl: vi.fn(),
        reload: vi.fn(),
        isOnline: () => true,
      });
      await expect(controller.ready).resolves.toBeUndefined();
      const section = findByTestId(container, 'app-cache-section');
      expect(section).toBeTruthy();
      expect(section).toBe(controller.element);
      expect(section.className).toBe('app-cache-section');
      expect(section.children[0].tagName).toBe('H2');
      expect(section.children[0].textContent).toBe('App-Cache');
      expect(section.children[1].textContent).toContain('PGlite');
      expect(section.children[1].textContent).toContain('erhalten');

      const button = findByTestId(container, 'app-cache-clear');
      expect(button).toBeTruthy();
      expect(button.tagName).toBe('BUTTON');
      expect(button.type).toBe('button');
      expect(button.textContent).toBe('Cache leeren und neu laden');
      expect(button.disabled).toBe(false);

      const status = findByTestId(container, 'app-cache-status');
      expect(status.getAttribute('role')).toBe('status');
      expect(status.textContent).toBe('');
      const error = findByTestId(container, 'app-cache-error');
      expect(error.getAttribute('role')).toBe('alert');
      expect(error.textContent).toBe('');

      controller.destroy();
      expect(container.children).toEqual([]);
    } finally {
      restore();
    }
  });

  it('clicking clears immediately, disables while busy, shows status and reloads once', async () => {
    const restore = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const gate = deferred();
      const clearImpl = vi.fn(() => gate.promise);
      const statusAtReload = [];
      let reloadCount = 0;
      const reload = vi.fn(() => {
        reloadCount += 1;
        statusAtReload.push(findByTestId(container, 'app-cache-status').textContent);
      });
      mountAppCacheSection(container, { clearImpl, reload, isOnline: () => true });
      const button = findByTestId(container, 'app-cache-clear');
      const status = findByTestId(container, 'app-cache-status');
      const error = findByTestId(container, 'app-cache-error');

      const clickPromise = button.dispatchClick();
      expect(clearImpl).toHaveBeenCalledTimes(1);
      expect(button.disabled).toBe(true);
      expect(status.textContent).toBe('');
      expect(error.textContent).toBe('');
      expect(reloadCount).toBe(0);

      gate.resolve({ deletedCaches: [], unregisteredCount: 0 });
      await clickPromise;
      expect(status.textContent).toBe(STATUS_MESSAGE);
      expect(statusAtReload).toEqual([STATUS_MESSAGE]);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(error.textContent).toBe('');
    } finally {
      restore();
    }
  });

  it('offline click shows German error, does not call clearImpl and does not reload', async () => {
    const restore = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const clearImpl = vi.fn(async () => ({ deletedCaches: [], unregisteredCount: 0 }));
      const reload = vi.fn();
      let online = false;
      mountAppCacheSection(container, { clearImpl, reload, isOnline: () => online });
      const button = findByTestId(container, 'app-cache-clear');
      const status = findByTestId(container, 'app-cache-status');
      const error = findByTestId(container, 'app-cache-error');

      await button.dispatchClick();
      expect(clearImpl).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
      expect(error.textContent).toBe(OFFLINE_MESSAGE);
      expect(status.textContent).toBe('');
      expect(button.disabled).toBe(false);

      // Once online again the same button can execute the clear.
      online = true;
      clearImpl.mockResolvedValueOnce({ deletedCaches: ['smarter-eat-shell-v2'], unregisteredCount: 1 });
      await button.dispatchClick();
      expect(clearImpl).toHaveBeenCalledTimes(1);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(error.textContent).toBe('');
      expect(status.textContent).toBe(STATUS_MESSAGE);
    } finally {
      restore();
    }
  });

  it('clear failures show mapped German errors, re-enable the button and never reload', async () => {
    const restore = installFakeDocument();
    try {
      const cases = [
        [{ code: 'CACHE_UNSUPPORTED' }, UNSUPPORTED_MESSAGE],
        [{ code: 'CACHE_CLEAR_FAILED' }, FAILED_MESSAGE],
        [{ code: 'CACHE_OFFLINE' }, OFFLINE_MESSAGE],
        [new Error('boom'), FAILED_MESSAGE],
      ];
      for (const [failure, expectedMessage] of cases) {
        const container = createFakeElement('div');
        const clearImpl = vi.fn(async () => {
          throw failure;
        });
        const reload = vi.fn();
        mountAppCacheSection(container, { clearImpl, reload, isOnline: () => true });
        const button = findByTestId(container, 'app-cache-clear');
        const status = findByTestId(container, 'app-cache-status');
        const error = findByTestId(container, 'app-cache-error');

        await button.dispatchClick();
        expect(reload).not.toHaveBeenCalled();
        expect(error.textContent).toBe(expectedMessage);
        expect(status.textContent).toBe('');
        expect(button.disabled).toBe(false);
      }
    } finally {
      restore();
    }
  });

  it('does not reload when destroyed while clearing is still pending', async () => {
    const restore = installFakeDocument();
    try {
      const container = createFakeElement('div');
      const gate = deferred();
      const clearImpl = vi.fn(() => gate.promise);
      const reload = vi.fn();
      const controller = mountAppCacheSection(container, {
        clearImpl,
        reload,
        isOnline: () => true,
      });
      const button = findByTestId(container, 'app-cache-clear');
      const clickPromise = button.dispatchClick();
      controller.destroy();
      gate.resolve({ deletedCaches: [], unregisteredCount: 0 });
      await clickPromise;
      expect(reload).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});
