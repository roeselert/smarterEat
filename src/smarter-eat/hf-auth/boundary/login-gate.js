const AUTH_ERROR_MESSAGES = Object.freeze({
  config_missing: 'Die Hugging-Face-Anmeldung ist in dieser Umgebung nicht konfiguriert.',
  callback_denied: 'Die Anmeldung wurde abgebrochen.',
  network: 'Die Anmeldung erfordert eine Internetverbindung.',
  expired: 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
  unauthorized: 'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.',
  storage_unavailable:
    'Der Browser erlaubt keinen Sitzungsspeicher. Bitte passe die Browsereinstellungen an.',
});

const GENERIC_AUTH_ERROR =
  'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.';

export function authErrorMessage(error) {
  if (!error) {
    return '';
  }
  if (typeof error === 'string') {
    return error;
  }
  return AUTH_ERROR_MESSAGES[error.kind] ?? GENERIC_AUTH_ERROR;
}

export function noticeMessage(notice) {
  if (notice === 'expired') {
    return 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.';
  }
  if (notice === 'unauthorized') {
    return 'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.';
  }
  return '';
}

export function mountLoginGate(
  container,
  {
    onLogin = async () => {},
    onOpenDirect = null,
    framed = false,
    error = null,
    notice = null,
    loading = false,
    directUrl = './',
  } = {},
) {
  let disposed = false;
  let busy = Boolean(loading);
  container.replaceChildren();

  const section = document.createElement('section');
  section.className = 'login-gate';
  section.dataset.testid = 'login-gate';
  section.setAttribute('aria-labelledby', 'login-gate-heading');

  const heading = document.createElement('h1');
  heading.id = 'login-gate-heading';
  heading.textContent = 'Anmeldung erforderlich';

  const description = document.createElement('p');
  description.textContent =
    'Melde dich mit deinem Hugging Face Konto an. Deine Daten werden pro Konto nur lokal in diesem Browser gespeichert.';

  const status = document.createElement('p');
  status.dataset.testid = 'login-status';
  status.className = 'login-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const errorOutput = document.createElement('p');
  errorOutput.dataset.testid = 'login-error';
  errorOutput.className = 'error';
  errorOutput.setAttribute('role', 'alert');

  section.append(heading, description, status, errorOutput);

  let loginButton = null;

  if (framed) {
    const framedGuidance = document.createElement('p');
    framedGuidance.className = 'notice';
    framedGuidance.dataset.testid = 'login-framed-guidance';
    framedGuidance.textContent = 'Bitte öffne smarterEat in einem neuen Tab, um dich anzumelden.';
    const directLink = document.createElement('a');
    directLink.className = 'login-open-direct';
    directLink.dataset.testid = 'login-open-direct';
    directLink.href = directUrl;
    directLink.target = '_blank';
    directLink.rel = 'noopener';
    directLink.textContent = 'In neuem Tab öffnen';
    directLink.addEventListener('click', () => {
      if (typeof onOpenDirect === 'function') {
        try {
          onOpenDirect(directUrl);
        } catch {
          // Opening the direct tab is browser-handled.
        }
      }
    });
    section.append(framedGuidance, directLink);
  } else {
    loginButton = document.createElement('button');
    loginButton.type = 'button';
    loginButton.dataset.testid = 'login-button';
    loginButton.textContent = 'Mit Hugging Face anmelden';
    loginButton.addEventListener('click', async () => {
      if (busy || disposed) {
        return;
      }
      busy = true;
      errorOutput.textContent = '';
      renderStatus();
      if (loginButton) {
        loginButton.disabled = true;
      }
      try {
        await onLogin();
      } catch (loginError) {
        if (!disposed) {
          busy = false;
          errorOutput.textContent = authErrorMessage(loginError);
          renderStatus();
          if (loginButton) {
            loginButton.disabled = false;
          }
        }
      }
    });
    section.append(loginButton);
  }

  function renderStatus() {
    if (busy) {
      status.textContent = 'Anmeldung mit Hugging Face läuft …';
    } else {
      status.textContent = noticeMessage(notice);
    }
  }

  errorOutput.textContent = authErrorMessage(error);
  renderStatus();
  container.append(section);

  return {
    element: section,
    setLoading(nextLoading) {
      busy = Boolean(nextLoading);
      if (loginButton) {
        loginButton.disabled = busy;
      }
      renderStatus();
    },
    setError(nextError) {
      errorOutput.textContent = authErrorMessage(nextError);
    },
    destroy() {
      disposed = true;
      container.replaceChildren();
    },
  };
}

export default mountLoginGate;
