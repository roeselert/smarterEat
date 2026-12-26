import { test, expect } from '@playwright/test';
import {
  fillManualFallback,
  installAiStub,
  installDiagnostics,
  navigate,
  openConfiguredChat,
  reloadApp,
  sendChatMessage,
  setOffline,
  startAppWithProfile,
  waitForChatMessages,
} from '../helpers/app.js';

const UNCONFIGURED_NOTICE =
  'Die KI ist nicht konfiguriert. Bitte URL, Token und Modell in den Einstellungen speichern oder Einträge manuell erfassen.';
const OFFLINE_NOTICE =
  'Du bist offline. Die KI ist nicht erreichbar; du kannst Einträge manuell erfassen.';
const FAILURE_MESSAGE =
  'Die KI-Anfrage ist fehlgeschlagen. Bitte erneut versuchen oder Einträge manuell erfassen.';
const TIMEOUT_MESSAGE =
  'Die KI-Anfrage hat zu lange gedauert. Bitte erneut versuchen oder Einträge manuell erfassen.';

async function sendAndWaitForFailure(page, stub, text) {
  await sendChatMessage(page, text);
  await expect(page.getByTestId('ai-error')).toBeVisible();
  await expect(page.getByTestId('ai-retry')).toBeVisible();
  await expect(page.getByTestId('manual-fallback')).toBeVisible();
  // A failed turn stores only the user message; no assistant answer exists.
  await expect(page.getByTestId('chat-message')).toHaveCount(1);
}

test.describe('AI fallback, retry and manual capture lifecycle', () => {
  test('FR-12/NFR-8: unconfigured AI disables chat and allows validated manual food and movement entries', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);

    await expect(page.getByTestId('ai-unavailable')).toBeVisible();
    await expect(page.getByTestId('ai-unavailable')).toHaveText(UNCONFIGURED_NOTICE);
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('manual-dismiss')).toHaveCount(0);

    await fillManualFallback(page, { kind: 'food', description: '', kcal: '100' });
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('manual-error')).toHaveText(
      'Bitte gib eine Beschreibung mit 1 bis 200 Zeichen ein.',
    );
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    await fillManualFallback(page, { kind: 'food', description: 'Apfel', kcal: '99999' });
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('manual-error')).toHaveText(
      'Bitte gib einen ganzen Wert zwischen 0 und 20000 kcal ein.',
    );

    await fillManualFallback(page, { kind: 'food', description: 'Apfel', kcal: '95' });
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('manual-error')).toHaveText('');
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('food-list')).toContainText('95 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Manuell');
    await expect(page.getByTestId('intake')).toHaveText('95 kcal');
    await expect(page.getByTestId('manual-description')).toHaveValue('');

    await fillManualFallback(page, {
      kind: 'movement',
      description: 'Spaziergang',
      kcal: '120',
    });
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('movement-list')).toContainText('Spaziergang');
    await expect(page.getByTestId('movement-list')).toContainText('120 kcal');
    await expect(page.getByTestId('movement-list')).toContainText('Manuell');
    await expect(page.getByTestId('movement-total')).toHaveText('120 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('1900 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1805 kcal');

    // Preemptive manual fallback stays available while AI is unconfigured.
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('ai-unavailable')).toHaveText(UNCONFIGURED_NOTICE);

    await reloadApp(page);
    await expect(page.getByTestId('food-list')).toContainText('Apfel');
    await expect(page.getByTestId('movement-list')).toContainText('Spaziergang');
    await expect(page.getByTestId('ai-unavailable')).toHaveText(UNCONFIGURED_NOTICE);
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-12/FR-15: configured-but-offline AI shows offline notice and manual form, works locally and recovers online', async ({
    page,
    context,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openConfiguredChat(page);

    await setOffline(context, page, true);
    await expect(page.getByTestId('ai-unavailable')).toBeVisible();
    await expect(page.getByTestId('ai-unavailable')).toHaveText(OFFLINE_NOTICE);
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    expect(stub.requests).toHaveLength(0);

    await fillManualFallback(page, {
      kind: 'food',
      description: 'Brot offline',
      kcal: '240',
    });
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('food-list')).toContainText('Brot offline');
    await expect(page.getByTestId('food-list')).toContainText('Manuell');
    await expect(page.getByTestId('intake')).toHaveText('240 kcal');
    expect(stub.requests).toHaveLength(0);

    await setOffline(context, page, false);
    await expect(page.getByTestId('ai-unavailable')).toBeHidden();
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();

    await sendChatMessage(page, 'Ich hatte ein Brot');
    await waitForChatMessages(page, 2);
    expect(stub.requests).toHaveLength(1);
    await expect(page.getByTestId('food-list')).toContainText('Brot offline');
  });

  test('FR-12/NFR-8: HTTP error persists user message, shows error/retry/manual form and never auto-retries', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    stub.respondStatus(500, '{"error":"kaputt"}');
    await openConfiguredChat(page);

    await sendAndWaitForFailure(page, stub, 'Ich hatte einen Apfel');
    await expect(page.getByTestId('chat-message').nth(0)).toContainText(
      'Ich hatte einen Apfel',
    );
    await expect(page.getByTestId('ai-error')).toHaveText(FAILURE_MESSAGE);
    await expect(page.getByTestId('manual-dismiss')).toBeVisible();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('ai-unavailable')).toBeHidden();
    expect(stub.requests).toHaveLength(1);

    // No automatic retry / background queue.
    await page.clock.fastForward(45000);
    await page.waitForTimeout(300);
    expect(stub.requests).toHaveLength(1);

    // Reload preserves the failed turn and still sends no request.
    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('ai-error')).toHaveText(FAILURE_MESSAGE);
    await expect(page.getByTestId('ai-retry')).toBeVisible();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(1);
    await page.waitForTimeout(300);
    expect(stub.requests).toHaveLength(1);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-12: retry success appends exactly one proposal without duplicating the user message and closes fallback', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondStatus(500, '{"error":"kaputt"}');
    await openConfiguredChat(page);

    await sendAndWaitForFailure(page, stub, 'Haferflocken und Joggen');
    expect(stub.requests).toHaveLength(1);

    stub.respondFixture('proposal.json');
    await page.getByTestId('ai-retry').click();
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(page.getByTestId('ai-error')).toHaveCount(0);
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('chat-message')).toHaveCount(2);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    expect(stub.requests).toHaveLength(2);
    const retried = stub.requests[1];
    expect(retried.body.messages.map((message) => message.content)).toEqual(
      expect.arrayContaining(['Haferflocken und Joggen']),
    );
    const userMessages = retried.body.messages.filter(
      (message) => message.content === 'Haferflocken und Joggen',
    );
    expect(userMessages).toHaveLength(1);

    await page.getByTestId('proposal-confirm').click();
    await expect(page.getByTestId('food-list')).toContainText('Haferflocken mit Milch');
    await expect(page.getByTestId('movement-list')).toContainText('30 Minuten Joggen');
    await expect(page.getByTestId('chat-message')).toHaveCount(2);
  });

  test('FR-12: failed retry keeps the turn failed with no duplicate user message; retry works after reload', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondStatus(500, '{"error":"kaputt"}');
    await openConfiguredChat(page);

    await sendAndWaitForFailure(page, stub, 'Ein Apfel');
    await page.getByTestId('ai-retry').click();
    await expect.poll(() => stub.requests.length).toBe(2);
    await expect(page.getByTestId('ai-error')).toHaveText(FAILURE_MESSAGE);
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(1);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(1);
    await expect(page.getByTestId('ai-error')).toHaveText(FAILURE_MESSAGE);

    stub.respondFixture('clarification.json');
    await page.getByTestId('ai-retry').click();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('ai-error')).toHaveCount(0);
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    expect(stub.requests).toHaveLength(3);
  });

  test('FR-12/NFR-8: manual fallback validation preserves failed turn; valid save adds one manual entry on target date and closes form', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondStatus(503, '{"error":"down"}');
    await openConfiguredChat(page);

    await sendAndWaitForFailure(page, stub, 'Suppe');
    const form = page.getByTestId('manual-fallback');

    await form.getByTestId('manual-description').fill('');
    await form.getByTestId('manual-kcal').fill('abc');
    await form.getByTestId('manual-save').click();
    await expect(form.getByTestId('manual-error')).toHaveText(
      'Bitte gib eine Beschreibung mit 1 bis 200 Zeichen ein.',
    );
    await expect(page.getByTestId('chat-input')).toBeDisabled();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    await form.getByTestId('manual-description').fill('Kürbissuppe');
    await form.getByTestId('manual-kcal').fill('-5');
    await form.getByTestId('manual-save').click();
    await expect(form.getByTestId('manual-error')).toHaveText(
      'Bitte gib einen ganzen Wert zwischen 0 und 20000 kcal ein.',
    );
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('ai-error')).toBeVisible();

    await form.getByTestId('manual-kcal').fill('210');
    await form.getByTestId('manual-save').click();
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('ai-error')).toHaveCount(0);
    await expect(page.getByTestId('food-list')).toContainText('Kürbissuppe');
    await expect(page.getByTestId('food-list')).toContainText('210 kcal');
    await expect(page.getByTestId('food-list')).toContainText('Manuell');
    await expect(page.getByTestId('intake')).toHaveText('210 kcal');
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    expect(stub.requests).toHaveLength(1);

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('food-list')).toContainText('Kürbissuppe');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('ai-error')).toHaveCount(0);
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    // Manual save creates no assistant answer; only the original user message.
    await expect(page.getByTestId('chat-message')).toHaveCount(1);
  });

  test('FR-12: manual fallback works for movement entries and respects the turn target date across midnight', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondStatus(500, '{"error":"kaputt"}');
    await openConfiguredChat(page);

    const held = stub.hold({ status: 500 });
    const received = held.waitForRequest();
    await sendChatMessage(page, 'Joggen am Abend');
    await received;
    await page.clock.setSystemTime(new Date('2026-05-16T00:05:00.000Z'));
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByTestId('today-date')).toHaveText('16.05.2026');
    held.release();

    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    const form = page.getByTestId('manual-fallback');
    await form.getByTestId('manual-kind').selectOption('movement');
    await form.getByTestId('manual-description').fill('Abendjoggen');
    await form.getByTestId('manual-kcal').fill('280');
    await form.getByTestId('manual-save').click();

    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    // The entry belongs to the send-time target date (15.05.), not today (16.05.).
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await navigate(page, 'history');
    const link = page.getByTestId('history-day-link');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('data-date', '2026-05-15');
    await expect(link).toContainText('Aufnahme: 0 kcal');
    await link.click();
    await expect(page.getByTestId('past-movement-list')).toContainText('Abendjoggen');
    await expect(page.getByTestId('past-movement-list')).toContainText('280 kcal');
    await expect(page.getByTestId('past-movement-list')).toContainText('Manuell');
  });

  test('FR-12: dismiss hides inline manual form, keeps error/retry, allows a new message and persists after reload', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondStatus(500, '{"error":"kaputt"}');
    await openConfiguredChat(page);

    await sendAndWaitForFailure(page, stub, 'Erste Nachricht');
    await page.getByTestId('manual-dismiss').click();
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('ai-error')).toHaveText(FAILURE_MESSAGE);
    await expect(page.getByTestId('ai-retry')).toBeVisible();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('ai-error')).toHaveText(FAILURE_MESSAGE);
    await expect(page.getByTestId('ai-retry')).toBeVisible();
    await expect(page.getByTestId('chat-input')).toBeEnabled();

    stub.respondFixture('clarification.json');
    await sendChatMessage(page, 'Zweite Nachricht');
    await waitForChatMessages(page, 3);
    await expect(page.getByTestId('ai-error')).toHaveCount(0);
    await expect(page.getByTestId('ai-retry')).toHaveCount(0);
    expect(stub.requests).toHaveLength(2);
    await expect(page.getByTestId('chat-message').nth(0)).toContainText(
      'Erste Nachricht',
    );
    await expect(page.getByTestId('chat-message').nth(1)).toContainText(
      'Zweite Nachricht',
    );
    await expect(page.getByTestId('chat-message').nth(2)).toHaveAttribute(
      'data-role',
      'assistant',
    );
  });

  test('FR-10/FR-12/NFR-8: malformed, empty, too-many-item responses and network abort all fail with fallback and no entries', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    const stub = await installAiStub(page);
    await openConfiguredChat(page);

    const cases = [
      {
        label: 'malformed JSON',
        arrange: () => stub.respondRaw('{kein json'),
      },
      {
        label: 'empty content',
        arrange: () => stub.respondFixture('empty.json'),
      },
      {
        label: 'too many items',
        arrange: () => stub.respondFixture('too-many-items.json'),
      },
      {
        label: 'clarification with items',
        arrange: () =>
          stub.respondContent(
            JSON.stringify({
              kind: 'clarification',
              message: 'Welche Menge?',
              items: [{ kind: 'food', description: 'Apfel', kcal: 80 }],
            }),
          ),
      },
      {
        label: 'network abort',
        arrange: () => stub.abort(),
      },
    ];

    let expectedMessages = 0;
    let expectedRequests = 0;
    for (const entry of cases) {
      entry.arrange();
      await sendChatMessage(page, `Fall ${entry.label}`);
      expectedRequests += 1;
      expectedMessages += 1;
      await expect(page.getByTestId('ai-error')).toBeVisible();
      await expect(page.getByTestId('ai-error')).toHaveText(FAILURE_MESSAGE);
      await expect(page.getByTestId('manual-fallback')).toBeVisible();
      await expect(page.getByTestId('chat-message')).toHaveCount(expectedMessages);
      expect(stub.requests).toHaveLength(expectedRequests);
      await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
      await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
      await expect(page.getByTestId('intake')).toHaveText('0 kcal');
      // Dismiss to allow the next message without saving entries.
      await page.getByTestId('manual-dismiss').click();
      await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
      await expect(page.getByTestId('chat-input')).toBeEnabled();
    }
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-10/FR-12: pending request times out after 30 seconds and shows timeout error with fallback', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    await openConfiguredChat(page);

    const held = stub.hold();
    const received = held.waitForRequest();
    await sendChatMessage(page, 'Langsame Antwort');
    await received;
    await expect(page.getByTestId('chat-input')).toBeDisabled();

    // The user message is rendered only once the in-flight turn resolves, so
    // while pending there are no messages yet. The fake clock flows with real
    // time, so stay well below 30s at first.
    await page.clock.fastForward(15000);
    await expect(page.getByTestId('chat-message')).toHaveCount(0);
    await expect(page.getByTestId('ai-error')).toHaveCount(0);

    await page.clock.fastForward(16000);
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('ai-error')).toHaveText(TIMEOUT_MESSAGE);
    await expect(page.getByTestId('ai-retry')).toBeVisible();
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(1);
    held.release();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    expect(stub.requests).toHaveLength(1);
  });

  test('FR-12: manual fallback is absent while AI is configured and online', async ({ page }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openConfiguredChat(page);
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('ai-unavailable')).toBeHidden();
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    expect(stub.requests).toHaveLength(0);
  });
});
