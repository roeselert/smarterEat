import { createLocalDatabase } from '../../local-store/boundary/local-database.js';
import { loadPGliteClass } from '../../local-store/boundary/pglite-loader.js';
import { createProfileManagement } from '../../profile/control/profile-management.js';
import { mountProfileForm } from '../../profile/boundary/profile-form.js';
import { createProviderConfiguration } from '../../inference-settings/control/provider-configuration.js';
import { mountInferenceSettingsForm } from '../../inference-settings/boundary/inference-settings-form.js';
import { createDayLog } from '../../daily-log/control/day-log.js';
import { mountTodayView } from '../../daily-log/boundary/today-view.js';
import { mountHistoryView } from '../../daily-log/boundary/history-view.js';
import { createInferenceClient } from '../../chat-nutrition/boundary/inference-client.js';
import { createChatConversation } from '../../chat-nutrition/control/chat-conversation.js';
import { mountChatView } from '../../chat-nutrition/boundary/chat-view.js';
import { createBackupManagement } from '../../data-backup/control/backup-management.js';
import { mountDataBackupSection } from '../../data-backup/boundary/backup-section.js';
import { createCalorieRecommendation } from '../../calorie-recommendation/control/calorie-recommendation.js';
import { mountCalorieRecommendationSettings } from '../../calorie-recommendation/boundary/recommendation-settings-section.js';
import { mountCalorieRecommendationView } from '../../calorie-recommendation/boundary/recommendation-view.js';
import { registerServiceWorker, setupOnlineIndicator } from './pwa-registration.js';
import { mountAppCacheSection } from './app-cache.js';

const ROUTES = Object.freeze({
  today: 'Heute',
  history: 'Verlauf',
  profile: 'Profil',
  settings: 'Einstellungen',
});

function renderStartupError(root) {
  const section = document.createElement('section');
  section.className = 'startup-error';
  section.dataset.testid = 'startup-error';

  const heading = document.createElement('h1');
  heading.textContent = 'smarterEat';

  const message = document.createElement('p');
  message.className = 'error';
  message.dataset.testid = 'startup-error-message';
  message.setAttribute('role', 'alert');
  message.textContent =
    'Die App konnte nicht gestartet werden. Bitte lade die Seite neu und prüfe, ob lokaler Speicher verfügbar ist.';

  section.append(heading, message);
  root.replaceChildren(section);
}

export async function startApp({ root = document.getElementById('app') } = {}) {
  if (!root) {
    throw new Error('App-Wurzelelement fehlt.');
  }

  const db = await createLocalDatabase({
    PGliteClass: await loadPGliteClass(),
    dataDir: 'idb://smarter-eat',
  });

  const profileManagement = createProfileManagement({ db });
  const providerConfiguration = createProviderConfiguration({ db });
  const dataBackup = createBackupManagement({ db });
  const dayLog = createDayLog({ db, profileManagement });
  const inferenceClient = createInferenceClient();
  const chatConversation = createChatConversation({
    db,
    dailyLog: dayLog,
    providerConfiguration,
    inferenceClient,
  });
  const calorieRecommendation = createCalorieRecommendation({
    db,
    dailyLog: dayLog,
    providerConfiguration,
    inferenceClient,
  });

  root.replaceChildren();

  const shell = document.createElement('div');
  shell.className = 'app-shell';

  const header = document.createElement('header');
  header.className = 'app-header';

  const titleRow = document.createElement('div');
  titleRow.className = 'title-row';
  const title = document.createElement('h1');
  title.className = 'app-title';
  title.textContent = 'smarterEat';
  const statusGroup = document.createElement('div');
  statusGroup.className = 'status-group';
  const networkStatus = document.createElement('span');
  networkStatus.className = 'status-badge';
  networkStatus.dataset.testid = 'network-status';
  networkStatus.setAttribute('role', 'status');
  const pwaStatus = document.createElement('span');
  pwaStatus.className = 'pwa-status';
  pwaStatus.dataset.testid = 'pwa-status';
  pwaStatus.setAttribute('role', 'status');
  statusGroup.append(networkStatus, pwaStatus);
  titleRow.append(title, statusGroup);

  const nav = document.createElement('nav');
  nav.className = 'app-nav';
  nav.setAttribute('aria-label', 'Hauptnavigation');

  const navButtons = new Map();
  for (const [route, label] of Object.entries(ROUTES)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'nav-button';
    button.textContent = label;
    button.dataset.route = route;
    button.addEventListener('click', () => {
      switchRoute(route, { force: true });
    });
    navButtons.set(route, button);
    nav.append(button);
  }

  header.append(titleRow, nav);

  const main = document.createElement('main');
  main.className = 'view-host';
  main.id = 'main-content';

  shell.append(header, main);
  root.append(shell);

  let activeRoute = null;
  let activeController = null;

  function updateNav(route) {
    for (const [name, button] of navButtons) {
      if (name === route) {
        button.setAttribute('aria-current', 'page');
        button.classList.add('is-active');
      } else {
        button.removeAttribute('aria-current');
        button.classList.remove('is-active');
      }
    }
  }

  function destroyActiveView() {
    if (activeController && typeof activeController.destroy === 'function') {
      activeController.destroy();
    }
    activeController = null;
    main.replaceChildren();
  }

  function mountProfileView(host, { mode = 'edit', onSaved = async () => {} } = {}) {
    return mountProfileForm(host, {
      profileManagement,
      mode,
      onSaved,
    });
  }

  function mountChat(chatHost, { onDayChanged } = {}) {
    return mountChatView(chatHost, {
      chatConversation,
      onDayChanged: onDayChanged ?? (async () => {}),
    });
  }

  function mountRecommendation(host) {
    return mountCalorieRecommendationView(host, { calorieRecommendation });
  }

  function switchRoute(route, { force = false } = {}) {
    const target = ROUTES[route] ? route : 'today';
    if (!force && target === activeRoute && activeController) {
      return activeController;
    }

    destroyActiveView();
    activeRoute = target;
    updateNav(target);

    let controller;
    if (target === 'today') {
      controller = mountTodayView(main, {
        dayLog,
        mountChat,
        mountRecommendation,
        onProfileRequired: async (formHost) =>
          mountProfileView(formHost, {
            mode: 'setup',
            onSaved: async () => {
              switchRoute('today', { force: true });
            },
          }),
      });
    } else if (target === 'history') {
      controller = mountHistoryView(main, {
        dayLog,
        onSelectToday: async () => {
          switchRoute('today', { force: true });
        },
      });
    } else if (target === 'profile') {
      controller = mountProfileView(main, {
        mode: 'edit',
        onSaved: async () => {
          document.dispatchEvent(new CustomEvent('smarter-eat:profile-changed'));
        },
      });
    } else {
      const settingsView = document.createElement('div');
      settingsView.className = 'settings-view';
      const settingsFormHost = document.createElement('div');
      const recommendationHost = document.createElement('div');
      const appCacheHost = document.createElement('div');
      const dataHost = document.createElement('div');
      settingsView.append(
        settingsFormHost,
        recommendationHost,
        appCacheHost,
        dataHost,
      );
      main.append(settingsView);

      const settingsFormController = mountInferenceSettingsForm(settingsFormHost, {
        providerConfiguration,
        onSaved: async () => {
          document.dispatchEvent(new CustomEvent('smarter-eat:config-changed'));
        },
      });
      const recommendationController = mountCalorieRecommendationSettings(
        recommendationHost,
        { calorieRecommendation },
      );
      const appCacheController = mountAppCacheSection(appCacheHost);
      const dataController = mountDataBackupSection(dataHost, { dataBackup });
      controller = {
        element: settingsView,
        ready: Promise.all([
          settingsFormController.ready,
          recommendationController.ready,
          appCacheController.ready,
          dataController.ready,
        ]),
        destroy() {
          settingsFormController.destroy();
          recommendationController.destroy();
          appCacheController.destroy();
          dataController.destroy();
          main.replaceChildren();
        },
      };
    }

    activeController = controller;
    return controller;
  }

  setupOnlineIndicator(networkStatus);
  switchRoute('today', { force: true });
  registerServiceWorker({ statusElement: pwaStatus });
}

function bootstrap() {
  const root = document.getElementById('app');
  if (!root) {
    return;
  }
  startApp({ root }).catch(() => {
    renderStartupError(root);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}

export default startApp;
