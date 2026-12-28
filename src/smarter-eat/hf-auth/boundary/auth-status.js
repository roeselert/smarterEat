export function mountAuthStatus(
  container,
  { session = null, user = null, onLogout = async () => {} } = {},
) {
  container.replaceChildren();
  const account = user ?? session?.user ?? {};
  const label = account.username || account.displayName || 'Hugging Face';

  const wrapper = document.createElement('div');
  wrapper.className = 'account-status-group';

  const status = document.createElement('span');
  status.className = 'account-status';
  status.dataset.testid = 'account-status';
  status.textContent = `Angemeldet als ${label}`;

  const logoutButton = document.createElement('button');
  logoutButton.type = 'button';
  logoutButton.className = 'secondary';
  logoutButton.dataset.testid = 'logout-button';
  logoutButton.textContent = 'Abmelden';
  logoutButton.addEventListener('click', async () => {
    if (logoutButton.disabled) {
      return;
    }
    logoutButton.disabled = true;
    try {
      await onLogout();
    } catch {
      logoutButton.disabled = false;
    }
  });

  wrapper.append(status, logoutButton);
  container.append(wrapper);

  return {
    element: wrapper,
    destroy() {
      container.replaceChildren();
    },
  };
}

export default mountAuthStatus;
