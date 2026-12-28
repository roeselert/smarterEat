import { test, expect } from '@playwright/test';
import {
  FIXED_CHAT_COMPLETIONS_URL,
  FIXED_NEXT_DAY,
  TEST_AI_ACCESS_TOKEN,
  TEST_AI_MODEL,
  headerValue,
  installAiStub,
  navigate,
  openConfiguredChat,
  sendChatMessage,
  setClockDate,
  waitForChatMessages,
} from '../helpers/app.js';
import { readAiFixture } from '../helpers/repo.js';

const CLARIFICATION_MESSAGE = JSON.parse(
  readAiFixture('clarification.json'),
).message;

async function messageTexts(page) {
  return page.getByTestId('chat-message').locator('.chat-content').allTextContents();
}

test.describe('AI chat flow and proposal review', () => {
  test('FR-10: clarification shows question, saves no entries and allows a follow-up with correct request contract', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openConfiguredChat(page);

    await sendChatMessage(page, '  Ich habe mittags etwas gegessen  ');
    await waitForChatMessages(page, 2);

    const messages = page.getByTestId('chat-message');
    await expect(messages.nth(0)).toHaveAttribute('data-role', 'user');
    await expect(messages.nth(0)).toContainText('Ich habe mittags etwas gegessen');
    await expect(messages.nth(1)).toHaveAttribute('data-role', 'assistant');
    await expect(messages.nth(1)).toContainText(CLARIFICATION_MESSAGE);
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
    await expect(page.getByTestId('chat-input')).toBeEnabled();
    await expect(page.getByTestId('chat-send')).toBeEnabled();

    expect(stub.requests).toHaveLength(1);
    const first = stub.requests[0];
    expect(first.url).toBe(FIXED_CHAT_COMPLETIONS_URL);
    expect(first.url).toBe(
      'https://router.huggingface.co/v1/chat/completions',
    );
    expect(first.method).toBe('POST');
    expect(headerValue(first, 'authorization')).toBe(
      `Bearer ${TEST_AI_ACCESS_TOKEN}`,
    );
    expect(headerValue(first, 'content-type')).toBe('application/json');
    expect(first.body.model).toBe(TEST_AI_MODEL);
    expect(first.body.stream).toBe(false);
    expect(first.body.messages).toHaveLength(2);
    expect(first.body.messages[0].role).toBe('system');
    expect(first.body.messages[0].content).toContain('"kind":"clarification"');
    expect(first.body.messages[0].content).toContain('"kind":"proposal"');
    expect(first.body.messages[1]).toEqual({
      role: 'user',
      content: 'Ich habe mittags etwas gegessen',
    });
    expect(first.bodyText).not.toContain(TEST_AI_ACCESS_TOKEN);

    stub.respondFixture('proposal.json');
    await sendChatMessage(page, 'Ein Apfel');
    await waitForChatMessages(page, 4);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(page.getByTestId('proposal-item')).toHaveCount(2);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);

    expect(stub.requests).toHaveLength(2);
    const second = stub.requests[1];
    expect(second.body.messages).toHaveLength(4);
    expect(second.body.messages.map((message) => message.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ]);
    expect(second.body.messages[1].content).toBe('Ich habe mittags etwas gegessen');
    expect(second.body.messages[2].content).toBe(CLARIFICATION_MESSAGE);
    expect(second.body.messages[3].content).toBe('Ein Apfel');
    expect(second.body.messages[0].content).not.toContain('1780');
    expect(second.body.messages[0].content).not.toContain('male');
  });

  test('FR-11: proposal review edits description/kcal, removes item, confirms once and persists after reload', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Haferflocken und Joggen');
    await waitForChatMessages(page, 2);
    const review = page.getByTestId('proposal-review');
    await expect(review).toBeVisible();
    await expect(review).toContainText('Vorschlag prüfen');
    await expect(page.getByTestId('proposal-item')).toHaveCount(2);
    await expect(page.getByTestId('proposal-item').nth(0)).toContainText('Essen');
    await expect(page.getByTestId('proposal-item').nth(1)).toContainText('Bewegung');
    await expect(
      page.getByTestId('proposal-item').nth(0).getByTestId('proposal-item-description'),
    ).toHaveValue('Haferflocken mit Milch');
    await expect(
      page.getByTestId('proposal-item').nth(0).getByTestId('proposal-item-kcal'),
    ).toHaveValue('350');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);

    await page
      .getByTestId('proposal-item')
      .nth(0)
      .getByTestId('proposal-item-description')
      .fill('Haferflocken mit Milch (große Portion)');
    await page
      .getByTestId('proposal-item')
      .nth(0)
      .getByTestId('proposal-item-kcal')
      .fill('420');
    await page.getByTestId('proposal-item').nth(1).getByTestId('proposal-item-remove').click();
    await expect(page.getByTestId('proposal-item')).toHaveCount(1);

    await page.getByTestId('proposal-confirm').click();
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list')).toContainText(
      'Haferflocken mit Milch (große Portion)',
    );
    await expect(page.getByTestId('food-list')).toContainText('420 kcal');
    await expect(page.getByTestId('food-list')).toContainText('KI');
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('420 kcal');

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list')).toContainText(
      'Haferflocken mit Milch (große Portion)',
    );
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('420 kcal');
  });

  test('FR-11: deleting all proposal items blocks confirmation and reload restores stored draft items', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Haferflocken und Joggen');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-item')).toHaveCount(2);

    await page
      .getByTestId('proposal-item')
      .nth(0)
      .getByTestId('proposal-item-description')
      .fill('Nur im Entwurf');
    await page
      .getByTestId('proposal-item')
      .nth(0)
      .getByTestId('proposal-item-kcal')
      .fill('999');

    while ((await page.getByTestId('proposal-item').count()) > 0) {
      await page.getByTestId('proposal-item-remove').first().click();
    }
    await expect(page.getByTestId('proposal-review')).toContainText(
      'Alle Einträge wurden entfernt.',
    );
    await page.getByTestId('proposal-confirm').click();
    await expect(page.getByTestId('proposal-error')).toHaveText(
      'Bitte füge zwischen 1 und 50 Einträgen hinzu.',
    );
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-item')).toHaveCount(2);
    await expect(
      page.getByTestId('proposal-item').nth(0).getByTestId('proposal-item-description'),
    ).toHaveValue('Haferflocken mit Milch');
    await expect(
      page.getByTestId('proposal-item').nth(0).getByTestId('proposal-item-kcal'),
    ).toHaveValue('350');
    await expect(page.getByTestId('proposal-error')).toHaveText('');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
  });

  test('FR-11: discard resolves proposal without saving entries and stays resolved after reload', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Haferflocken und Joggen');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();

    await page.getByTestId('proposal-discard').click();
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
    await waitForChatMessages(page, 2);

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('chat-input')).toBeEnabled();
  });

  test('FR-11: rapid duplicate confirm clicks import proposal entries exactly once', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('proposal.json');
    await openConfiguredChat(page);

    await sendChatMessage(page, 'Haferflocken und Joggen');
    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();

    await page.evaluate(() => {
      const button = document.querySelector('[data-testid="proposal-confirm"]');
      button.click();
      button.click();
    });

    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('intake')).toHaveText('350 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('300 kcal');

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('intake')).toHaveText('350 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('300 kcal');
  });

  test('FR-10/FR-11/C19: proposal target date is captured at send time and survives midnight', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    await openConfiguredChat(page);

    const held = stub.hold({ fixture: 'proposal.json' });
    const received = held.waitForRequest();
    await sendChatMessage(page, 'Nachtmahl');
    await received;
    await setClockDate(page, FIXED_NEXT_DAY);
    held.release();

    await waitForChatMessages(page, 2);
    await expect(page.getByTestId('proposal-review')).toBeVisible();
    await page.getByTestId('proposal-confirm').click();

    await expect(page.getByTestId('proposal-review')).toHaveCount(0);
    await expect(page.getByTestId('today-date')).toHaveText('16.05.2026');
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(0);
    await expect(page.getByTestId('movement-list').locator('li')).toHaveCount(0);

    await navigate(page, 'history');
    const links = page.getByTestId('history-day-link');
    await expect(links).toHaveCount(1);
    await expect(links.first()).toHaveAttribute('data-date', '2026-05-15');
    await expect(links.first()).toContainText('Aufnahme: 350 kcal');
    await links.first().click();
    await expect(page.getByTestId('day-date')).toHaveAttribute('data-date', '2026-05-15');
    await expect(page.getByTestId('past-food-list')).toContainText(
      'Haferflocken mit Milch',
    );
    await expect(page.getByTestId('past-movement-list')).toContainText('30 Minuten Joggen');
  });

  test('FR-10/A5/NFR-3: request includes system prompt and at most the last 20 persisted messages', async ({
    page,
  }) => {
    const stub = await installAiStub(page);
    stub.respondFixture('clarification.json');
    await openConfiguredChat(page);

    for (let index = 1; index <= 21; index += 1) {
      const label = String(index).padStart(2, '0');
      await sendChatMessage(page, `Nachricht ${label}`);
      await waitForChatMessages(page, index * 2);
    }

    await sendChatMessage(page, 'Nachricht 22');
    await waitForChatMessages(page, 44);

    expect(stub.requests).toHaveLength(22);
    const lastRequest = stub.requests[21];
    expect(lastRequest.body.messages).toHaveLength(21);
    expect(lastRequest.body.messages[0].role).toBe('system');
    const context = lastRequest.body.messages.slice(1);
    expect(context).toHaveLength(20);
    expect(context[0]).toEqual({ role: 'assistant', content: CLARIFICATION_MESSAGE });
    expect(context[context.length - 1]).toEqual({
      role: 'user',
      content: 'Nachricht 22',
    });
    const contents = context.map((message) => message.content);
    expect(contents).not.toContain('Nachricht 01');
    expect(contents).not.toContain('Nachricht 12');
    expect(contents).toContain('Nachricht 13');
    expect(contents).toContain('Nachricht 21');
    const texts = await messageTexts(page);
    expect(texts).toHaveLength(44);
  });
});
