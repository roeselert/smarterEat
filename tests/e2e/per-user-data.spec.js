import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import {
  FIXED_NOW,
  PROFILE_MALE,
  addManualTodayEntry,
  completeProfileGate,
  configureAi,
  gotoChatReady,
  installAiStub,
  installClock,
  installDiagnostics,
  sendChatMessage,
  waitForChatMessages,
} from '../helpers/app.js';
import {
  TEST_ACCESS_TOKEN,
  dumpSessionStorage,
  listIndexedDbNames,
  loginAsUser,
  logoutThroughUi,
  readStoredSession,
  scanIndexedDbForStrings,
  setupTestAuth,
} from '../helpers/auth.js';

const SUB_A = 'hf-user-sub-alpha';
const SUB_B = 'hf-user-sub-beta';

function hashSub(sub) {
  return createHash('sha256').update(sub).digest('hex');
}

async function createIdbWithValue(page, name, value) {
  await page.evaluate(
    async ({ dbName, storedValue }) => {
      await new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName, 1);
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore('records');
          store.put(storedValue, 'marker');
        };
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
        request.onerror = () => reject(request.error);
      });
    },
    { dbName: name, storedValue: value },
  );
}

async function readIdbValue(page, name) {
  return page.evaluate(async (dbName) => {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        request.transaction.abort();
      };
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('records')) {
          db.close();
          resolve(null);
          return;
        }
        const tx = db.transaction('records', 'readonly');
        const getRequest = tx.objectStore('records').get('marker');
        getRequest.onsuccess = () => {
          db.close();
          resolve(getRequest.result ?? null);
        };
        getRequest.onerror = () => {
          db.close();
          reject(getRequest.error);
        };
      };
    });
  }, name);
}

function userDbNamesContaining(names, sub) {
  const hash = hashSub(sub);
  return names.filter((name) => name.includes(`smarter-eat-user-${hash}`));
}

test.describe('Per-user local data, isolation and legacy cleanup', () => {
  test('FR-3/NFR-9: accounts get isolated per-user databases, restore their own data after re-login, and tokens never reach IndexedDB', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');

    await setupTestAuth(page, { authenticated: false });
    await installClock(page, FIXED_NOW);
    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();

    // Account A signs in and creates profile + local data.
    await loginAsUser(page, {
      sub: SUB_A,
      username: 'nutzer-a',
      displayName: 'Nutzer A',
    });
    await completeProfileGate(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Apfel von A',
      kcal: 90,
    });
    await expect(page.getByTestId('intake')).toHaveText('90 kcal');
    await configureAi(page);
    await gotoChatReady(page);
    await sendChatMessage(page, 'A Nachricht');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('account-status')).toHaveText(
      'Angemeldet als nutzer-a',
    );
    const namesAfterA = await listIndexedDbNames(page);
    expect(userDbNamesContaining(namesAfterA, SUB_A)).toHaveLength(1);
    expect(userDbNamesContaining(namesAfterA, SUB_B)).toHaveLength(0);
    expect(namesAfterA.some((name) => name.includes(SUB_A))).toBe(false);
    expect(
      await scanIndexedDbForStrings(page, [TEST_ACCESS_TOKEN]),
      'Sitzungs-Token darf nicht in IndexedDB/PGlite gespeichert werden',
    ).toEqual([]);

    // Logout returns to the gate and revokes, keeping the local database.
    await logoutThroughUi(page);
    expect(await readStoredSession(page)).toBeNull();

    // Account B gets a fresh empty per-user database.
    await loginAsUser(page, {
      sub: SUB_B,
      username: 'nutzer-b',
      displayName: 'Nutzer B',
    });
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await expect(page.getByTestId('account-status')).toHaveText(
      'Angemeldet als nutzer-b',
    );
    expect(await page.getByTestId('chat-message').count()).toBe(0);
    await completeProfileGate(page, PROFILE_MALE);
    await expect(page.getByTestId('food-list')).not.toContainText('Apfel von A');
    // B starts with its own empty AI configuration as well.
    await expect(page.getByTestId('ai-unavailable')).toBeVisible();
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Banane von B',
      kcal: 110,
    });
    await expect(page.getByTestId('intake')).toHaveText('110 kcal');
    expect(await page.getByTestId('chat-message').count()).toBe(0);

    const namesAfterB = await listIndexedDbNames(page);
    expect(userDbNamesContaining(namesAfterB, SUB_A)).toHaveLength(1);
    expect(userDbNamesContaining(namesAfterB, SUB_B)).toHaveLength(1);
    expect(hashSub(SUB_A)).not.toBe(hashSub(SUB_B));
    expect(
      await scanIndexedDbForStrings(page, [TEST_ACCESS_TOKEN]),
    ).toEqual([]);

    await logoutThroughUi(page);

    // Account A re-logs in and finds only its own profile/data restored.
    await loginAsUser(page, {
      sub: SUB_A,
      username: 'nutzer-a',
      displayName: 'Nutzer A',
    });
    await expect(page.getByTestId('profile-gate')).toBeHidden();
    await expect(page.getByTestId('food-list')).toContainText('Apfel von A');
    await expect(page.getByTestId('food-list')).not.toContainText('Banane von B');
    await expect(page.getByTestId('intake')).toHaveText('90 kcal');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('chat-message').nth(0)).toContainText('A Nachricht');

    // While active, the token lives only in the documented sessionStorage key.
    const sessionEntries = await dumpSessionStorage(page);
    for (const [key, value] of Object.entries(sessionEntries)) {
      if (key === 'smarter-eat:auth:session') {
        expect(String(value)).toContain(TEST_ACCESS_TOKEN);
      } else {
        expect(String(value), `Token in sessionStorage ${key}`).not.toContain(
          TEST_ACCESS_TOKEN,
        );
      }
    }
    expect(await scanIndexedDbForStrings(page, [TEST_ACCESS_TOKEN])).toEqual([]);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-3/FR-4/NFR-9: login removes only legacy database names and never migrates legacy data', async ({
    page,
  }) => {
    await setupTestAuth(page, { authenticated: true });

    // Seed legacy and unrelated IndexedDB databases on the same origin before
    // the app initializes.
    await page.goto('http://127.0.0.1:4173/smarter-eat/__test_seed__');
    await createIdbWithValue(page, '/pglite/smarter-eat', 'legacy-pglite-value');
    await createIdbWithValue(page, 'smarter-eat', 'legacy-plain-value');
    await createIdbWithValue(page, 'keep-test-database', 'unrelated-value');

    await page.goto('./');
    await expect(page.getByTestId('today-view')).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByTestId('profile-gate')).toBeVisible();

    await expect
      .poll(async () => {
        const current = await listIndexedDbNames(page);
        return (
          current.includes('/pglite/smarter-eat') ||
          current.includes('smarter-eat')
        );
      })
      .toBe(false);
    const names = await listIndexedDbNames(page);

    expect(names).not.toContain('/pglite/smarter-eat');
    expect(names).not.toContain('smarter-eat');
    expect(names).toContain('keep-test-database');
    expect(userDbNamesContaining(names, 'hf-user-sub-alpha')).toHaveLength(1);
    // Legacy payloads are not migrated or visible in the authenticated app.
    expect(await readIdbValue(page, 'keep-test-database')).toBe('unrelated-value');
    await expect(page.getByTestId('startup-error')).toHaveCount(0);
    await expect(page.getByText('legacy-pglite-value')).toHaveCount(0);
    await expect(page.getByText('legacy-plain-value')).toHaveCount(0);

    // A second reload keeps the per-user database and unrelated DB intact.
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    const namesAfterReload = await listIndexedDbNames(page);
    expect(namesAfterReload).not.toContain('/pglite/smarter-eat');
    expect(namesAfterReload).not.toContain('smarter-eat');
    expect(namesAfterReload).toContain('keep-test-database');
    expect(userDbNamesContaining(namesAfterReload, 'hf-user-sub-alpha')).toHaveLength(
      1,
    );
  });
});
