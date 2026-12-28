export function setupOnlineIndicator(element) {
  if (!element) {
    return () => {};
  }

  const render = () => {
    const online = globalThis.navigator?.onLine !== false;
    element.textContent = online ? 'Online' : 'Offline';
    element.dataset.online = online ? 'true' : 'false';
    element.classList.toggle('status-online', online);
    element.classList.toggle('status-offline', !online);
  };

  render();
  globalThis.addEventListener('online', render);
  globalThis.addEventListener('offline', render);

  return () => {
    globalThis.removeEventListener('online', render);
    globalThis.removeEventListener('offline', render);
  };
}

export function registerServiceWorker({ statusElement = null } = {}) {
  const setStatus = (text) => {
    if (statusElement) {
      statusElement.textContent = text;
    }
  };

  if (!('serviceWorker' in navigator)) {
    setStatus('Offline-Cache wird von diesem Browser nicht unterstützt.');
    return Promise.resolve(null);
  }

  return navigator.serviceWorker
    .register('./sw.js', { scope: './' })
    .then((registration) => {
      const showUpdateReady = () => {
        setStatus('Neue Version verfügbar. Cache in den Einstellungen leeren und neu laden.');
      };

      if (registration.waiting) {
        showUpdateReady();
      }

      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) {
          return;
        }
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateReady();
          }
        });
      });

      return navigator.serviceWorker.ready.then(() => {
        setStatus('App ist offline verfügbar.');
        return registration;
      });
    })
    .catch(() => {
      setStatus('Offline-Cache konnte nicht eingerichtet werden.');
      return null;
    });
}

export default registerServiceWorker;
