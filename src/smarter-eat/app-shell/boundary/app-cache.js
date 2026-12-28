export const APP_CACHE_PREFIX = 'smarter-eat-shell-';

const CACHE_ERROR_MESSAGES = Object.freeze({
  CACHE_OFFLINE:
    'Du bist offline. Bitte stelle eine Internetverbindung her, um den Cache zu leeren und die App neu zu laden.',
  CACHE_UNSUPPORTED: 'Dieser Browser unterstützt das Leeren des Offline-Caches nicht.',
  CACHE_CLEAR_FAILED: 'Cache konnte nicht geleert werden. Bitte versuche es erneut.',
});

function cacheError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function resolveOnline(isOnline) {
  if (typeof isOnline === 'function') {
    return isOnline() !== false;
  }
  if (typeof isOnline === 'boolean') {
    return isOnline;
  }
  return globalThis.navigator?.onLine !== false;
}

function defaultAppScope() {
  const href = globalThis.location?.href;
  if (typeof href !== 'string' || href.length === 0) {
    return null;
  }
  return new URL('./', href).href;
}

export function cacheErrorMessage(error) {
  const code = error?.code;
  if (code === 'CACHE_OFFLINE') {
    return CACHE_ERROR_MESSAGES.CACHE_OFFLINE;
  }
  if (code === 'CACHE_UNSUPPORTED') {
    return CACHE_ERROR_MESSAGES.CACHE_UNSUPPORTED;
  }
  return CACHE_ERROR_MESSAGES.CACHE_CLEAR_FAILED;
}

export async function clearAppCaches({
  caches = globalThis.caches,
  serviceWorker = globalThis.navigator?.serviceWorker,
  isOnline,
  appScope = defaultAppScope(),
} = {}) {
  if (!resolveOnline(isOnline)) {
    throw cacheError('CACHE_OFFLINE', CACHE_ERROR_MESSAGES.CACHE_OFFLINE);
  }
  if (
    !caches ||
    typeof caches.keys !== 'function' ||
    typeof caches.delete !== 'function'
  ) {
    throw cacheError('CACHE_UNSUPPORTED', CACHE_ERROR_MESSAGES.CACHE_UNSUPPORTED);
  }

  try {
    const cacheNames = await caches.keys();
    const appCacheNames = (Array.isArray(cacheNames) ? cacheNames : []).filter(
      (name) => typeof name === 'string' && name.startsWith(APP_CACHE_PREFIX),
    );

    const deletedCaches = [];
    for (const name of appCacheNames) {
      const deleted = await caches.delete(name);
      if (deleted !== false) {
        deletedCaches.push(name);
      }
    }

    let unregisteredCount = 0;
    if (serviceWorker && typeof serviceWorker.getRegistrations === 'function') {
      const registrations = await serviceWorker.getRegistrations();
      const appRegistrations = (Array.isArray(registrations) ? registrations : []).filter(
        (registration) =>
          registration &&
          typeof registration.unregister === 'function' &&
          registration.scope === appScope,
      );
      for (const registration of appRegistrations) {
        const unregistered = await registration.unregister();
        if (unregistered !== false) {
          unregisteredCount += 1;
        }
      }
    }

    return { deletedCaches, unregisteredCount };
  } catch {
    throw cacheError('CACHE_CLEAR_FAILED', CACHE_ERROR_MESSAGES.CACHE_CLEAR_FAILED);
  }
}

export function mountAppCacheSection(
  container,
  {
    clearImpl = clearAppCaches,
    reload = () => globalThis.location.reload(),
    isOnline = () => globalThis.navigator?.onLine !== false,
  } = {},
) {
  let disposed = false;
  let busy = false;

  const section = document.createElement('section');
  section.className = 'app-cache-section';
  section.dataset.testid = 'app-cache-section';

  const heading = document.createElement('h2');
  heading.textContent = 'App-Cache';

  const description = document.createElement('p');
  description.textContent =
    'Leert den Offline-Cache der App und lädt die aktuelle Version. Deine lokal in PGlite gespeicherten Daten bleiben erhalten.';

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Cache leeren und neu laden';
  button.dataset.testid = 'app-cache-clear';

  const status = document.createElement('p');
  status.dataset.testid = 'app-cache-status';
  status.setAttribute('role', 'status');

  const errorOutput = document.createElement('p');
  errorOutput.className = 'error';
  errorOutput.dataset.testid = 'app-cache-error';
  errorOutput.setAttribute('role', 'alert');

  section.append(heading, description, button, status, errorOutput);
  container.replaceChildren(section);

  button.addEventListener('click', async () => {
    if (disposed || busy) {
      return;
    }
    status.textContent = '';
    errorOutput.textContent = '';
    if (!resolveOnline(isOnline)) {
      errorOutput.textContent = cacheErrorMessage({ code: 'CACHE_OFFLINE' });
      return;
    }

    busy = true;
    button.disabled = true;
    try {
      await clearImpl();
      if (disposed) {
        return;
      }
      status.textContent = 'Cache geleert. Seite wird neu geladen …';
      reload();
    } catch (error) {
      if (!disposed) {
        errorOutput.textContent = cacheErrorMessage(error);
        button.disabled = false;
      }
    } finally {
      busy = false;
    }
  });

  return {
    element: section,
    ready: Promise.resolve(),
    destroy() {
      disposed = true;
      container.replaceChildren();
    },
  };
}

export default clearAppCaches;
