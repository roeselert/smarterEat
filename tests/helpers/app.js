import { expect } from '@playwright/test';
import { readAiFixture } from './repo.js';
import {
  TEST_ACCESS_TOKEN,
  ensureTestAuth,
  setupTestAuth,
} from './auth.js';

export const TODAY = '2026-05-15';
export const TODAY_GERMAN = '15.05.2026';
export const PAST_DAY = '2026-05-14';
export const PREVIOUS_DAY = '2026-05-13';

export const FIXED_NOW = new Date('2026-05-15T10:00:00.000Z');
export const FIXED_NEXT_DAY = new Date('2026-05-16T00:05:00.000Z');

export const TEST_AI_MODEL = 'test-model';
export const TEST_AI_ACCESS_TOKEN = TEST_ACCESS_TOKEN;
export const FIXED_INFERENCE_URL = 'https://router.huggingface.co/v1';
export const FIXED_CHAT_COMPLETIONS_URL = `${FIXED_INFERENCE_URL}/chat/completions`;
export { TEST_ACCESS_TOKEN, setupTestAuth };

export const PROFILE_MALE = Object.freeze({
  sex: 'male',
  ageYears: '30',
  heightCm: '180',
  weightKg: '80',
  goalOffset: '',
});

export const PROFILE_FEMALE = Object.freeze({
  sex: 'female',
  ageYears: '30',
  heightCm: '165',
  weightKg: '60',
  goalOffset: '',
});

export function formatGermanDate(dateKey) {
  const [year, month, day] = dateKey.split('-');
  return `${day}.${month}.${year}`;
}

export function fixedNow(iso = '2026-05-15T10:00:00.000Z') {
  return new Date(iso);
}

export async function installClock(page, clock = FIXED_NOW) {
  // Use a flowing fake clock (not setFixedTime): PGlite's IndexedDB filesystem
  // detects changes via file mtimes; a frozen Date would make saved database
  // pages look unchanged across reloads.
  await page.clock.install({ time: clock });
}

export async function setClockDate(page, clock) {
  await page.clock.setSystemTime(clock);
}

export async function openApp(
  page,
  { clock = FIXED_NOW, authenticated = true, authOptions = {} } = {},
) {
  if (authenticated) {
    await ensureTestAuth(page, authOptions);
  } else {
    await ensureTestAuth(page, { ...authOptions, authenticated: false });
  }
  if (clock) {
    await installClock(page, clock);
  }
  await page.goto('./');
  await expect(page.getByTestId('startup-error')).toHaveCount(0);
  await expect(page.getByTestId('today-view')).toBeVisible();
}

export async function fillProfileForm(page, profile = PROFILE_MALE) {
  const merged = { ...PROFILE_MALE, ...profile };
  await page.getByTestId('profile-sex').selectOption(merged.sex);
  await page.getByTestId('profile-age').fill(String(merged.ageYears));
  await page.getByTestId('profile-height').fill(String(merged.heightCm));
  await page.getByTestId('profile-weight').fill(String(merged.weightKg));
  await page.getByTestId('profile-goal-offset').fill(
    merged.goalOffset === null || merged.goalOffset === undefined
      ? ''
      : String(merged.goalOffset),
  );
}

export async function completeProfileGate(page, profile = PROFILE_MALE, dateKey = TODAY) {
  await expect(page.getByTestId('profile-gate')).toBeVisible();
  await expect(page.getByTestId('profile-form')).toBeVisible();
  await fillProfileForm(page, profile);
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('today-date')).toHaveText(formatGermanDate(dateKey));
  await expect(page.getByTestId('profile-gate')).toBeHidden();
}

export async function startAppWithProfile(page, profile = PROFILE_MALE, options = {}) {
  await openApp(page, { clock: options.clock ?? FIXED_NOW });
  await completeProfileGate(page, profile);
  await expect(page.getByTestId('chat-view')).toBeVisible();
}

export async function reloadApp(page) {
  await page.reload();
  await expect(page.getByTestId('startup-error')).toHaveCount(0);
  await expect(page.getByTestId('today-view')).toBeVisible();
}

const VIEW_BY_ROUTE = Object.freeze({
  today: 'today-view',
  history: 'history-view',
  profile: 'profile-form',
  settings: 'inference-settings-form',
});

export async function navigate(page, route) {
  const button = page.locator(`[data-route="${route}"]`);
  await button.click();
  await expect(button).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId(VIEW_BY_ROUTE[route])).toBeVisible();
}

export async function installSettingsLoadWatcher(page) {
  await page.evaluate(() => {
    window.__smarterEatSettingsLoaded = false;
    if (window.__smarterEatSettingsBodyObserver) {
      window.__smarterEatSettingsBodyObserver.disconnect();
    }
    if (window.__smarterEatSettingsStatusObserver) {
      window.__smarterEatSettingsStatusObserver.disconnect();
    }
    const bodyObserver = new MutationObserver(() => {
      const status = document.querySelector('[data-testid="inference-status"]');
      if (!status || status.dataset.loadWatched === '1') {
        return;
      }
      status.dataset.loadWatched = '1';
      const statusObserver = new MutationObserver(() => {
        window.__smarterEatSettingsLoaded = true;
        statusObserver.disconnect();
        bodyObserver.disconnect();
      });
      statusObserver.observe(status, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      window.__smarterEatSettingsStatusObserver = statusObserver;
    });
    bodyObserver.observe(document.body, { childList: true, subtree: true });
    window.__smarterEatSettingsBodyObserver = bodyObserver;
  });
}

export async function waitForSettingsLoaded(page) {
  await expect
    .poll(() => page.evaluate(() => window.__smarterEatSettingsLoaded === true))
    .toBe(true);
}

export async function saveModel(page, model = TEST_AI_MODEL) {
  const modelInput = page.getByTestId('inference-model');
  const saveButton = page.getByTestId('inference-save');
  const status = page.getByTestId('inference-status');
  await modelInput.fill(model);
  await saveButton.click();
  await expect(async () => {
    if ((await status.textContent()) === 'Gespeichert. KI ist konfiguriert.') {
      return;
    }
    const errorText = (await page.getByTestId('inference-error').textContent()) ?? '';
    if (
      errorText === 'Bitte gib ein Modell an (maximal 200 Zeichen).' &&
      model.trim().length > 0 &&
      model.trim().length <= 200
    ) {
      await modelInput.fill(model);
      await saveButton.click();
    }
    await expect(status).toHaveText('Gespeichert. KI ist konfiguriert.', {
      timeout: 500,
    });
  }).toPass({ timeout: 5000 });
}

export async function configureAi(
  page,
  {
    model = TEST_AI_MODEL,
    navigateToSettings = true,
  } = {},
) {
  if (navigateToSettings) {
    await openSettings(page);
  }
  await saveModel(page, model);
}

export async function openProfileEdit(page) {
  await navigate(page, 'profile');
  await expect(page.getByTestId('profile-bmr')).toHaveText(/^Grundumsatz: \d+ kcal$/);
}

export async function openSettings(page) {
  await installSettingsLoadWatcher(page);
  await navigate(page, 'settings');
  await expect(page.getByTestId('inference-fixed-url')).toHaveText(
    FIXED_INFERENCE_URL,
  );
  await expect(page.getByTestId('inference-model')).toBeVisible();
  await waitForSettingsLoaded(page);
}

export async function gotoChatReady(page) {
  await navigate(page, 'today');
  await expect(page.getByTestId('chat-input')).toBeEnabled();
  await expect(page.getByTestId('chat-send')).toBeEnabled();
}

export async function openConfiguredChat(page, profile = PROFILE_MALE, aiOptions = {}) {
  await startAppWithProfile(page, profile);
  await configureAi(page, aiOptions);
  await gotoChatReady(page);
}

export async function selectHistoryDate(page, dateKey) {
  await navigate(page, 'history');
  const input = page.getByTestId('day-date-input');
  await input.fill(dateKey);
  await page.getByTestId('day-open').click();
  await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', dateKey);
}

export async function openPastDay(page, dateKey = PAST_DAY) {
  await selectHistoryDate(page, dateKey);
  await expect(page.getByTestId('day-view')).toBeVisible();
}

export async function addPastEntry(page, { kind = 'food', description, kcal }) {
  const form = page.getByTestId('past-entry-form');
  await form.getByTestId('past-entry-kind').selectOption(kind);
  await form.getByTestId('past-entry-description').fill(description);
  await form.getByTestId('past-entry-kcal').fill(String(kcal));
  await form.getByTestId('past-entry-add').click();
  const listId = kind === 'food' ? 'past-food-list' : 'past-movement-list';
  await expect(page.getByTestId(listId)).toContainText(description);
  // Wait for the form's post-submit reset so a following fill cannot be cleared.
  await expect(form.getByTestId('past-entry-description')).toHaveValue('');
}

export async function fillManualFallback(page, { kind = 'food', description, kcal }) {
  const form = page.getByTestId('manual-fallback');
  await form.getByTestId('manual-kind').selectOption(kind);
  await form.getByTestId('manual-description').fill(description);
  await form.getByTestId('manual-kcal').fill(String(kcal));
}

export async function addManualTodayEntry(page, { kind = 'food', description, kcal }) {
  await fillManualFallback(page, { kind, description, kcal });
  await page.getByTestId('manual-fallback').getByTestId('manual-save').click();
  const listId = kind === 'food' ? 'food-list' : 'movement-list';
  await expect(page.getByTestId(listId)).toContainText(description);
  await expect(page.getByTestId('manual-description')).toHaveValue('');
}

export async function sendChatMessage(page, text) {
  await page.getByTestId('chat-input').fill(text);
  await page.getByTestId('chat-send').click();
}

export async function waitForChatMessages(page, count) {
  await expect(page.getByTestId('chat-message')).toHaveCount(count);
}

export async function waitForServiceWorker(page) {
  const registration = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) {
      return null;
    }
    const reg = await navigator.serviceWorker.ready;
    return {
      scope: reg.scope,
      activeState: reg.active?.state ?? null,
    };
  });
  expect(registration).not.toBeNull();
  expect(registration.scope.endsWith('/smarter-eat/')).toBe(true);
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
      timeout: 15000,
    })
    .toBe(true);
  return registration;
}

export async function setOffline(context, page, offline) {
  await context.setOffline(offline);
  await page.evaluate((isOffline) => {
    window.dispatchEvent(new Event(isOffline ? 'offline' : 'online'));
  }, offline);
  await expect(page.getByTestId('network-status')).toHaveText(offline ? 'Offline' : 'Online');
}

export async function getStoredCacheUrls(page) {
  return page.evaluate(async () => {
    const names = await caches.keys();
    const entries = {};
    for (const name of names) {
      const cache = await caches.open(name);
      entries[name] = (await cache.keys()).map((request) => request.url);
    }
    return { names, entries };
  });
}

export async function getCspViolations(page) {
  return page.evaluate(() => window.__cspViolations ?? []);
}

export function assertNoPageErrors(diagnostics) {
  expect(diagnostics.pageErrors.map((error) => error.message)).toEqual([]);
}

export async function horizontalOverflow(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    const scrollWidth = Math.max(root.scrollWidth, body.scrollWidth);
    const clientWidth = Math.max(root.clientWidth, body.clientWidth);
    return { scrollWidth, clientWidth, overflow: scrollWidth - clientWidth };
  });
}

export function headerValue(record, name) {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(record.headers ?? {})) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return undefined;
}

export function parseBody(request) {
  const raw = request.postData();
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function jsonEnvelope(content) {
  return JSON.stringify({
    choices: [{ message: { role: 'assistant', content } }],
  });
}

/**
 * Installs a CORS-aware Playwright route stub for the fixed Hugging Face
 * Router inference endpoint used in e2e tests (FR-12/NFR-1). Only the external
 * AI is stubbed; all app modules and PGlite run for real.
 */
export async function installAiStub(page) {
  const requests = [];
  let lastContent = null;
  let lastStatus = 200;
  let handler = async ({ route }) => {
    await route.fulfill({
      status: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Kein AI-Stub konfiguriert' }),
    });
  };

  function wrapRoute(route) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': new URL(page.url()).origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, content-type',
    };
    return new Proxy(route, {
      get(target, property) {
        if (property === 'fulfill') {
          return (options = {}) =>
            target.fulfill({
              ...options,
              headers: { ...corsHeaders, ...(options.headers ?? {}) },
            });
        }
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  await page.route(/^https:\/\/router\.huggingface\.co\/v1\/chat\/completions(?:\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': new URL(page.url()).origin,
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'authorization, content-type',
        },
      });
      return;
    }
    const record = {
      url: request.url(),
      method: request.method(),
      headers: await request.allHeaders(),
      bodyText: request.postData(),
      body: parseBody(request),
    };
    requests.push(record);
    try {
      await handler({
        route: wrapRoute(route),
        request,
        record,
        index: requests.length - 1,
      });
    } catch {
      // Requests can be aborted by the client timeout or test teardown.
    }
  });

  function respondContent(content, { status = 200 } = {}) {
    lastContent = content;
    lastStatus = status;
    handler = async ({ route }) => {
      await route.fulfill({
        status,
        headers: { 'Content-Type': 'application/json' },
        body: jsonEnvelope(content),
      });
    };
  }

  function respondRaw(body, { status = 200 } = {}) {
    lastContent = null;
    lastStatus = status;
    handler = async ({ route }) => {
      await route.fulfill({
        status,
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    };
  }

  return {
    requests,
    setHandler(fn) {
      handler = fn;
    },
    respondContent,
    respondFixture(name, options = {}) {
      respondContent(readAiFixture(name), options);
    },
    respondRaw,
    respondStatus(status, body = '{}') {
      respondRaw(body, { status });
    },
    setContent(nextContent) {
      respondContent(nextContent, { status: lastStatus });
    },
    setStatus(nextStatus) {
      if (lastContent !== null) {
        respondContent(lastContent, { status: nextStatus });
      } else {
        respondRaw('{}', { status: nextStatus });
      }
    },
    abort() {
      handler = async ({ route }) => {
        await route.abort('failed');
      };
    },
    hold({ fixture = 'clarification.json', status = 200 } = {}) {
      let release;
      let markReceived;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const received = new Promise((resolve) => {
        markReceived = resolve;
      });
      handler = async ({ route, record }) => {
        markReceived(record);
        await gate;
        try {
          await route.fulfill({
            status,
            headers: { 'Content-Type': 'application/json' },
            body: jsonEnvelope(readAiFixture(fixture)),
          });
        } catch {
          // The client may have aborted the request while it was held.
        }
      };
      return {
        waitForRequest: () => received,
        release: () => release(),
      };
    },
  };
}

export async function installExternalAiStub(
  page,
  { content = readAiFixture('clarification.json'), status = 200 } = {},
) {
  const stub = await installAiStub(page);
  if (status === 200) {
    stub.respondContent(content);
  } else {
    stub.respondRaw(JSON.stringify({ error: 'stub failure' }), { status });
  }
  return stub;
}

export async function installDiagnostics(page) {
  const pageErrors = [];
  const consoleMessages = [];
  const consoleErrors = [];
  const requests = [];
  const failedRequests = [];
  const responses = [];

  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations.push({
        directive: event.violatedDirective,
        blockedURI: event.blockedURI,
        disposition: event.disposition,
      });
    });
  });

  page.on('pageerror', (error) => {
    pageErrors.push(error);
  });
  page.on('console', (message) => {
    const entry = { type: message.type(), text: message.text() };
    consoleMessages.push(entry);
    if (message.type() === 'error') {
      consoleErrors.push(entry);
    }
  });
  page.on('request', (request) => {
    requests.push({
      url: request.url(),
      method: request.method(),
      resourceType: request.resourceType(),
      headers: request.headers(),
    });
  });
  page.on('requestfailed', (request) => {
    failedRequests.push({
      url: request.url(),
      method: request.method(),
      failure: request.failure()?.errorText ?? null,
    });
  });
  page.on('response', (response) => {
    responses.push({
      url: response.url(),
      status: response.status(),
      method: response.request().method(),
    });
  });

  return {
    pageErrors,
    consoleMessages,
    consoleErrors,
    requests,
    failedRequests,
    responses,
    consoleText() {
      return consoleMessages.map((entry) => entry.text).join('\n');
    },
  };
}
