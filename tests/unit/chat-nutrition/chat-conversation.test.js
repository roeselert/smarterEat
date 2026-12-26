import { afterEach, describe, expect, it } from 'vitest';
import { createChatConversation } from '../../../src/smarter-eat/chat-nutrition/control/chat-conversation.js';
import { InferenceError } from '../../../src/smarter-eat/chat-nutrition/entity/inference-error.js';
import { createDayLog } from '../../../src/smarter-eat/daily-log/control/day-log.js';
import { createProfileManagement } from '../../../src/smarter-eat/profile/control/profile-management.js';
import { createProviderConfiguration } from '../../../src/smarter-eat/inference-settings/control/provider-configuration.js';
import { createTestDatabase } from '../../helpers/test-db.js';

const DAY_ONE = new Date(2026, 4, 15, 10, 0, 0);
const DAY_TWO = new Date(2026, 4, 16, 0, 5, 0);
const TODAY = '2026-05-15';

let db;

afterEach(async () => {
  if (db) {
    await db.close();
    db = undefined;
  }
});

const CLARIFICATION = JSON.stringify({
  kind: 'clarification',
  message: 'Wie viel hast du davon gegessen?',
  items: [],
});

const PROPOSAL = JSON.stringify({
  kind: 'proposal',
  message: 'Hier ist mein Vorschlag.',
  items: [
    { kind: 'food', description: 'Haferflocken mit Milch', kcal: 350 },
    { kind: 'movement', description: '30 Minuten Joggen', kcal: 300 },
  ],
});

function createFakeClient() {
  const calls = [];
  let responder = async () => {
    throw new InferenceError('network');
  };
  return {
    calls,
    setResponder(fn) {
      responder = fn;
    },
    async sendChatCompletion(payload) {
      calls.push(payload);
      return responder(payload, calls.length);
    },
  };
}

async function createHarness({ configured = true, wrapDailyLog = null } = {}) {
  const testDb = await createTestDatabase();
  db = testDb;
  const profileManagement = createProfileManagement({ db: testDb });
  await profileManagement.saveProfile({
    sex: 'female',
    ageYears: 30,
    heightCm: 165,
    weightKg: 60,
    goalOffsetKcal: null,
  });
  const providerConfiguration = createProviderConfiguration({ db: testDb });
  if (configured) {
    await providerConfiguration.saveConfiguration({
      baseUrl: 'https://ai.example.test/v1',
      model: 'test-model',
      token: 'test-token',
    });
  }
  let currentNow = new Date(DAY_ONE.getTime());
  const now = () => new Date(currentNow.getTime());
  const baseDayLog = createDayLog({ db: testDb, profileManagement, now });
  const dailyLog = wrapDailyLog ? wrapDailyLog(baseDayLog) : baseDayLog;
  const client = createFakeClient();
  const chat = createChatConversation({
    db: testDb,
    dailyLog,
    providerConfiguration,
    inferenceClient: client,
    now,
  });
  return {
    db: testDb,
    profileManagement,
    providerConfiguration,
    dayLog: baseDayLog,
    client,
    chat,
    setNow(date) {
      currentNow = date;
    },
    now,
  };
}

async function countRows(table) {
  const rows = await db.many(`SELECT * FROM ${table}`);
  return rows.length;
}

async function createFailedTurn(harness, message = 'Ich hatte Nudeln') {
  harness.client.setResponder(async () => {
    throw new InferenceError('http', 500);
  });
  const state = await harness.chat.sendMessage(message, { isOnline: true });
  expect(state.isLatestTurnFailed).toBe(true);
  return state.latestTurn;
}

describe('chat-conversation control (FR-10, FR-11, FR-12, NFR-4, NFR-8)', () => {
  it('requires dependencies', () => {
    expect(() =>
      createChatConversation({
        dailyLog: {},
        providerConfiguration: {},
        inferenceClient: {},
      }),
    ).toThrow(TypeError);
    expect(() =>
      createChatConversation({
        db: {},
        providerConfiguration: {},
        inferenceClient: {},
      }),
    ).toThrow(TypeError);
    expect(() =>
      createChatConversation({
        db: {},
        dailyLog: {},
        inferenceClient: {},
      }),
    ).toThrow(TypeError);
    expect(() =>
      createChatConversation({
        db: {},
        dailyLog: {},
        providerConfiguration: {},
      }),
    ).toThrow(TypeError);
  });

  it('reports availability for unconfigured, offline and available states', async () => {
    const unconfigured = await createHarness({ configured: false });
    let state = await unconfigured.chat.loadState({ isOnline: true });
    expect(state.availability).toBe('unconfigured');
    expect(state.canSend).toBe(false);
    expect(state.messages).toEqual([]);
    expect(state.turns).toEqual([]);
    expect(state.proposals).toEqual([]);
    expect(state.latestTurn).toBeNull();
    expect(state.retryableTurnId).toBeNull();
    expect(state.manualFallbackTurnId).toBeNull();

    await unconfigured.providerConfiguration.saveConfiguration({
      baseUrl: 'https://ai.example.test/v1',
      model: 'm',
      token: 't',
    });
    state = await unconfigured.chat.loadState({ isOnline: false });
    expect(state.availability).toBe('offline');
    expect(state.canSend).toBe(false);
    state = await unconfigured.chat.loadState({ isOnline: true });
    expect(state.availability).toBe('available');
    expect(state.canSend).toBe(true);
  });

  it('uses navigator.onLine when isOnline is omitted', async () => {
    const harness = await createHarness();
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
      writable: true,
    });
    try {
      const state = await harness.chat.loadState();
      expect(state.availability).toBe('offline');
      expect(state.canSend).toBe(false);
    } finally {
      if (original) {
        Object.defineProperty(globalThis, 'navigator', original);
      } else {
        delete globalThis.navigator;
      }
    }
  });

  it('validates message text and rejects unconfigured/offline sends without storing anything', async () => {
    const unconfigured = await createHarness({ configured: false });
    for (const invalid of ['', '   ', 'x'.repeat(2001), null, 42]) {
      await expect(unconfigured.chat.sendMessage(invalid, { isOnline: true })).rejects.toMatchObject({
        code: 'INVALID_MESSAGE',
      });
    }
    await expect(
      unconfigured.chat.sendMessage('Hallo', { isOnline: true }),
    ).rejects.toMatchObject({ code: 'INFERENCE_UNCONFIGURED' });
    expect(await countRows('chat_message')).toBe(0);
    expect(await countRows('chat_turn')).toBe(0);
    expect(unconfigured.client.calls).toHaveLength(0);

    await unconfigured.providerConfiguration.saveConfiguration({
      baseUrl: 'https://ai.example.test/v1',
      model: 'm',
      token: 't',
    });
    await expect(
      unconfigured.chat.sendMessage('Hallo', { isOnline: false }),
    ).rejects.toMatchObject({ code: 'INFERENCE_OFFLINE' });
    expect(await countRows('chat_message')).toBe(0);
    expect(await countRows('chat_turn')).toBe(0);
    expect(unconfigured.client.calls).toHaveLength(0);
  });

  it('stores a clarification turn and invites the next turn (FR-10)', async () => {
    const harness = await createHarness();
    harness.client.setResponder(async () => CLARIFICATION);
    const state = await harness.chat.sendMessage('  Ich hatte Nudeln.  ', { isOnline: true });

    expect(state.availability).toBe('available');
    expect(state.canSend).toBe(true);
    expect(state.messages).toHaveLength(2);
    expect(state.messages[0]).toMatchObject({ role: 'user', content: 'Ich hatte Nudeln.' });
    expect(state.messages[1]).toMatchObject({
      role: 'assistant',
      content: 'Wie viel hast du davon gegessen?',
    });
    expect(state.turns).toHaveLength(1);
    expect(state.turns[0]).toMatchObject({
      status: 'answered',
      targetDate: TODAY,
      errorKind: null,
      errorStatus: null,
    });
    expect(state.turns[0].assistantMessageId).toBe(state.messages[1].id);
    expect(state.proposals).toEqual([]);
    expect(await countRows('food_entry')).toBe(0);

    expect(harness.client.calls).toHaveLength(1);
    const call = harness.client.calls[0];
    expect(call.isOnline).toBe(true);
    expect(call.config.baseUrl).toBe('https://ai.example.test/v1');
    expect(call.config.model).toBe('test-model');
    expect(call.config.apiToken).toBe('test-token');
    expect(call.messages[0].role).toBe('system');
    expect(call.messages[1]).toEqual({ role: 'user', content: 'Ich hatte Nudeln.' });
    expect(call.messages).toHaveLength(2);
  });

  it('stores pending proposals with items and does not save entries before confirmation (FR-10/FR-11)', async () => {
    const harness = await createHarness();
    harness.client.setResponder(async () => PROPOSAL);
    const state = await harness.chat.sendMessage('Haferflocken und Joggen', { isOnline: true });

    expect(state.turns).toHaveLength(1);
    expect(state.turns[0].status).toBe('answered');
    expect(state.proposals).toHaveLength(1);
    const proposal = state.proposals[0];
    expect(proposal.status).toBe('pending');
    expect(proposal.turnId).toBe(state.turns[0].id);
    expect(proposal.items).toHaveLength(2);
    expect(proposal.items.map((item) => item.position)).toEqual([0, 1]);
    expect(proposal.items[0]).toMatchObject({
      kind: 'food',
      description: 'Haferflocken mit Milch',
      kcal: 350,
    });
    expect(proposal.items[1]).toMatchObject({
      kind: 'movement',
      description: '30 Minuten Joggen',
      kcal: 300,
    });
    expect(await countRows('food_entry')).toBe(0);
    expect(await countRows('movement_entry')).toBe(0);

    // A fresh conversation instance restores chat history and pending proposal.
    const reloaded = createChatConversation({
      db: harness.db,
      dailyLog: harness.dayLog,
      providerConfiguration: harness.providerConfiguration,
      inferenceClient: harness.client,
      now: harness.now,
    });
    const restored = await reloaded.loadState({ isOnline: true });
    expect(restored.messages).toHaveLength(2);
    expect(restored.proposals).toHaveLength(1);
    expect(restored.proposals[0].status).toBe('pending');
    expect(restored.proposals[0].items).toHaveLength(2);
    expect(restored.canSend).toBe(true);
  });

  it('accepts pre-validated response objects from the inference client', async () => {
    const harness = await createHarness();
    harness.client.setResponder(async () => ({
      kind: 'proposal',
      message: 'Objektantwort',
      items: [{ kind: 'food', description: 'Apfel', kcal: 80 }],
    }));
    const state = await harness.chat.sendMessage('Apfel', { isOnline: true });
    expect(state.messages[1].content).toBe('Objektantwort');
    expect(state.proposals[0].items).toHaveLength(1);
    expect(state.proposals[0].items[0].description).toBe('Apfel');
  });

  it('marks the turn failed for malformed JSON, invalid response and provider errors (FR-10/FR-12)', async () => {
    const cases = [
      {
        responder: async () => '{"kind":',
        expectedKind: 'invalid_response',
        expectedStatus: null,
      },
      {
        responder: async () => JSON.stringify({ kind: 'proposal', message: 'x', items: [] }),
        expectedKind: 'invalid_response',
        expectedStatus: null,
      },
      {
        responder: async () => {
          throw new InferenceError('http', 503);
        },
        expectedKind: 'http',
        expectedStatus: 503,
      },
      {
        responder: async () => {
          throw new InferenceError('timeout');
        },
        expectedKind: 'timeout',
        expectedStatus: null,
      },
      {
        responder: async () => {
          throw new Error('unexpected boom');
        },
        expectedKind: 'invalid_response',
        expectedStatus: null,
      },
    ];
    const harness = await createHarness();
    let expectedMessages = 0;
    for (const [index, testCase] of cases.entries()) {
      harness.client.setResponder(testCase.responder);
      const text = `Geheime Mahlzeit ${index}`;
      const state = await harness.chat.sendMessage(text, { isOnline: true });
      expectedMessages += 1;
      expect(state.messages).toHaveLength(expectedMessages);
      expect(state.messages[expectedMessages - 1]).toMatchObject({ role: 'user', content: text });
      expect(state.messages.some((message) => message.role === 'assistant')).toBe(false);
      const latest = state.turns[state.turns.length - 1];
      expect(latest.status).toBe('failed');
      expect(latest.errorKind).toBe(testCase.expectedKind);
      expect(latest.errorStatus).toBe(testCase.expectedStatus);
      expect(latest.assistantMessageId).toBeNull();
      expect(state.proposals).toEqual([]);
      expect(state.isLatestTurnFailed).toBe(true);
      expect(state.hasUnresolvedTurn).toBe(true);
      expect(state.canSend).toBe(false);
      expect(state.manualFallbackTurnId).toBe(state.latestTurnId);
      expect(state.retryableTurnId).toBe(state.latestTurnId);
      expect(await countRows('food_entry')).toBe(0);
      expect(await countRows('movement_entry')).toBe(0);
      expect(harness.client.calls).toHaveLength(index + 1);

      // Reload state still reports failed turn and manual fallback.
      const reloadedState = await harness.chat.loadState({ isOnline: true });
      expect(reloadedState.isLatestTurnFailed).toBe(true);
      expect(reloadedState.manualFallbackTurnId).toBe(state.latestTurnId);
      expect(reloadedState.messages).toHaveLength(expectedMessages);
      await harness.chat.dismissTurn(state.latestTurnId);
    }
  });

  it('rejects sends and fallback actions while the latest turn is pending (FR-12)', async () => {
    const harness = await createHarness();
    let resolveResponse;
    let started;
    const startedPromise = new Promise((resolve) => {
      started = resolve;
    });
    harness.client.setResponder(
      () =>
        new Promise((resolve) => {
          resolveResponse = resolve;
          started();
        }),
    );
    const sendPromise = harness.chat.sendMessage('Langsame Anfrage', { isOnline: true });
    await startedPromise;

    const pendingState = await harness.chat.loadState({ isOnline: true });
    expect(pendingState.latestTurnStatus).toBe('pending');
    expect(pendingState.isLatestTurnPending).toBe(true);
    expect(pendingState.canSend).toBe(false);
    expect(pendingState.hasUnresolvedTurn).toBe(true);
    expect(pendingState.retryableTurnId).toBeNull();
    expect(pendingState.manualFallbackTurnId).toBeNull();
    const turnId = pendingState.latestTurnId;

    await expect(
      harness.chat.sendMessage('Zweite Nachricht', { isOnline: true }),
    ).rejects.toMatchObject({ code: 'CHAT_TURN_UNRESOLVED' });
    await expect(harness.chat.retryTurn(turnId, { isOnline: true })).rejects.toMatchObject({
      code: 'TURN_NOT_RETRYABLE',
    });
    await expect(harness.chat.dismissTurn(turnId)).rejects.toMatchObject({
      code: 'TURN_NOT_RETRYABLE',
    });
    await expect(
      harness.chat.saveManualFallback(turnId, { kind: 'food', description: 'x', kcal: 1 }),
    ).rejects.toMatchObject({ code: 'MANUAL_ENTRY_NOT_ALLOWED' });
    expect(harness.client.calls).toHaveLength(1);
    expect(await countRows('chat_message')).toBe(1);

    resolveResponse(CLARIFICATION);
    const finalState = await sendPromise;
    expect(finalState.latestTurnStatus).toBe('answered');
    expect(finalState.canSend).toBe(true);
  });

  it('rejects new messages while latest failed, allows after dismiss, and blocks old retries (FR-12)', async () => {
    const harness = await createHarness();
    const failed = await createFailedTurn(harness, 'Erste Nachricht');
    await expect(
      harness.chat.sendMessage('Zweite Nachricht', { isOnline: true }),
    ).rejects.toMatchObject({ code: 'CHAT_TURN_UNRESOLVED' });
    expect(await countRows('chat_message')).toBe(1);

    const dismissed = await harness.chat.dismissTurn(failed.id);
    expect(dismissed.latestTurnStatus).toBe('dismissed');
    expect(dismissed.isLatestTurnDismissed).toBe(true);
    expect(dismissed.canSend).toBe(true);
    expect(dismissed.manualFallbackTurnId).toBeNull();
    expect(dismissed.retryableTurnId).toBe(failed.id);
    expect(await countRows('food_entry')).toBe(0);

    harness.client.setResponder(async () => CLARIFICATION);
    const next = await harness.chat.sendMessage('Zweite Nachricht', { isOnline: true });
    expect(next.messages).toHaveLength(3);
    expect(next.messages[0].content).toBe('Erste Nachricht');
    expect(next.messages[1].content).toBe('Zweite Nachricht');
    expect(next.messages[2].role).toBe('assistant');
    expect(next.turns).toHaveLength(2);
    expect(next.turns[0].status).toBe('dismissed');
    expect(next.turns[1].status).toBe('answered');
    expect(next.latestTurnId).toBe(next.turns[1].id);
    expect(next.retryableTurnId).toBeNull();

    await expect(harness.chat.retryTurn(failed.id, { isOnline: true })).rejects.toMatchObject({
      code: 'TURN_NOT_RETRYABLE',
    });
  });

  it('retries a failed turn without duplicating the user message, and retry failure keeps it failed', async () => {
    const harness = await createHarness();
    harness.client.setResponder(async () => {
      throw new InferenceError('network');
    });
    const failedState = await harness.chat.sendMessage('Nochmal versuchen', { isOnline: true });
    const turnId = failedState.latestTurnId;
    expect(failedState.latestTurnStatus).toBe('failed');

    // Retry also fails (new error kind/status updated, no duplicate messages).
    harness.client.setResponder(async () => {
      throw new InferenceError('http', 429);
    });
    const stillFailed = await harness.chat.retryTurn(turnId, { isOnline: true });
    expect(stillFailed.latestTurnStatus).toBe('failed');
    expect(stillFailed.turns).toHaveLength(1);
    expect(stillFailed.turns[0].errorKind).toBe('http');
    expect(stillFailed.turns[0].errorStatus).toBe(429);
    expect(stillFailed.messages).toHaveLength(1);
    expect(stillFailed.messages[0].role).toBe('user');
    expect(await countRows('chat_message')).toBe(1);
    expect(await countRows('chat_turn')).toBe(1);

    // Retry succeeds: exactly one assistant response, no duplicate user message.
    harness.client.setResponder(async () => CLARIFICATION);
    const success = await harness.chat.retryTurn(turnId, { isOnline: true });
    expect(success.latestTurnStatus).toBe('answered');
    expect(success.turns).toHaveLength(1);
    expect(success.turns[0].status).toBe('answered');
    expect(success.turns[0].errorKind).toBeNull();
    expect(success.turns[0].errorStatus).toBeNull();
    expect(success.messages).toHaveLength(2);
    expect(success.messages.filter((m) => m.role === 'user')).toHaveLength(1);
    expect(success.messages.filter((m) => m.role === 'assistant')).toHaveLength(1);
    expect(success.canSend).toBe(true);
    expect(success.manualFallbackTurnId).toBeNull();
    expect(harness.client.calls).toHaveLength(3);
    expect(harness.client.calls[2].messages[0].role).toBe('system');
    expect(harness.client.calls[2].messages).toHaveLength(2);
    expect(harness.client.calls[2].messages[1]).toEqual({
      role: 'user',
      content: 'Nochmal versuchen',
    });
  });

  it('retries a dismissed turn and validates turn ids/statuses', async () => {
    const harness = await createHarness();
    const failed = await createFailedTurn(harness);
    await harness.chat.dismissTurn(failed.id);
    harness.client.setResponder(async () => CLARIFICATION);
    const retried = await harness.chat.retryTurn(failed.id, { isOnline: true });
    expect(retried.latestTurnStatus).toBe('answered');
    expect(retried.messages).toHaveLength(2);

    await expect(harness.chat.retryTurn('abc', { isOnline: true })).rejects.toMatchObject({
      code: 'TURN_NOT_FOUND',
    });
    await expect(harness.chat.retryTurn(999999, { isOnline: true })).rejects.toMatchObject({
      code: 'TURN_NOT_FOUND',
    });
    await expect(harness.chat.retryTurn(failed.id, { isOnline: true })).rejects.toMatchObject({
      code: 'TURN_NOT_RETRYABLE',
    });
  });

  it('dismisses failed turns idempotently and rejects invalid dismissals', async () => {
    const harness = await createHarness();
    const failed = await createFailedTurn(harness);
    const callsBefore = harness.client.calls.length;
    const dismissed = await harness.chat.dismissTurn(failed.id);
    expect(dismissed.latestTurnStatus).toBe('dismissed');
    expect(harness.client.calls).toHaveLength(callsBefore);
    expect(await countRows('food_entry')).toBe(0);

    const again = await harness.chat.dismissTurn(failed.id);
    expect(again.latestTurnStatus).toBe('dismissed');

    await expect(harness.chat.dismissTurn('abc')).rejects.toMatchObject({ code: 'TURN_NOT_FOUND' });
    await expect(harness.chat.dismissTurn(999999)).rejects.toMatchObject({
      code: 'TURN_NOT_FOUND',
    });

    // Answer a new turn; dismissing answered turn is rejected.
    harness.client.setResponder(async () => CLARIFICATION);
    const answeredState = await harness.chat.sendMessage('Neue Frage', { isOnline: true });
    await expect(harness.chat.dismissTurn(answeredState.latestTurnId)).rejects.toMatchObject({
      code: 'TURN_NOT_RETRYABLE',
    });
  });

  it('saves a manual food or movement fallback on a failed turn target date (FR-12)', async () => {
    const harness = await createHarness();
    const failed = await createFailedTurn(harness);
    const state = await harness.chat.saveManualFallback(failed.id, {
      kind: 'food',
      description: '  Banane  ',
      kcal: '105',
    });
    expect(state.latestTurnStatus).toBe('manual');
    expect(state.turns[0].status).toBe('manual');
    expect(state.messages).toHaveLength(1);
    expect(state.isLatestTurnFailed).toBe(false);
    expect(state.manualFallbackTurnId).toBeNull();
    expect(state.canSend).toBe(true);

    const today = await harness.dayLog.getToday();
    expect(today.foodEntries).toHaveLength(1);
    expect(today.foodEntries[0]).toMatchObject({
      description: 'Banane',
      kcal: 105,
      source: 'manual',
    });
    expect(today.movementEntries).toHaveLength(0);

    // Movement fallback on a fresh failed turn.
    const failed2 = await createFailedTurn(harness, 'Spaziergang');
    const state2 = await harness.chat.saveManualFallback(failed2.id, {
      kind: 'movement',
      description: 'Spaziergang',
      kcal: 150,
    });
    expect(state2.latestTurnStatus).toBe('manual');
    const today2 = await harness.dayLog.getToday();
    expect(today2.movementEntries).toHaveLength(1);
    expect(today2.movementEntries[0]).toMatchObject({
      description: 'Spaziergang',
      kcal: 150,
      source: 'manual',
    });
  });

  it('validates manual fallback input, state and rolls back on failure (FR-12/NFR-4)', async () => {
    const harness = await createHarness();
    const failed = await createFailedTurn(harness);

    await expect(
      harness.chat.saveManualFallback(failed.id, { kind: 'drink', description: 'x', kcal: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_ENTRY_KIND' });
    await expect(
      harness.chat.saveManualFallback(failed.id, { kind: 'food', description: '', kcal: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_DESCRIPTION' });
    await expect(
      harness.chat.saveManualFallback(failed.id, { kind: 'food', description: 'x', kcal: 20001 }),
    ).rejects.toMatchObject({ code: 'INVALID_KCAL' });
    await expect(harness.chat.saveManualFallback('abc', {})).rejects.toMatchObject({
      code: 'TURN_NOT_FOUND',
    });
    await expect(harness.chat.saveManualFallback(999999, {})).rejects.toMatchObject({
      code: 'TURN_NOT_FOUND',
    });

    expect(await countRows('food_entry')).toBe(0);
    expect(await countRows('movement_entry')).toBe(0);
    const state = await harness.chat.loadState({ isOnline: true });
    expect(state.latestTurnStatus).toBe('failed');

    // Dismiss the failed turn so a new one can be sent.
    await harness.chat.dismissTurn(failed.id);

    // Non-failed turn cannot use manual fallback.
    harness.client.setResponder(async () => CLARIFICATION);
    const answered = await harness.chat.sendMessage('Neu', { isOnline: true });
    await expect(
      harness.chat.saveManualFallback(answered.latestTurnId, {
        kind: 'food',
        description: 'x',
        kcal: 1,
      }),
    ).rejects.toMatchObject({ code: 'MANUAL_ENTRY_NOT_ALLOWED' });

    // Non-latest failed turn cannot use manual fallback.
    const failed2 = await createFailedTurn(harness, 'Turn 2');
    await harness.chat.dismissTurn(failed2.id);
    harness.client.setResponder(async () => CLARIFICATION);
    await harness.chat.sendMessage('Turn 3', { isOnline: true });
    await expect(
      harness.chat.saveManualFallback(failed2.id, {
        kind: 'food',
        description: 'x',
        kcal: 1,
      }),
    ).rejects.toMatchObject({ code: 'MANUAL_ENTRY_NOT_ALLOWED' });
  });

  it('rolls back manual fallback entry and status when persistence fails partway (NFR-4)', async () => {
    const harness = await createHarness({
      wrapDailyLog: (baseDayLog) => ({
        ...baseDayLog,
        async addFoodEntry(...args) {
          await baseDayLog.addFoodEntry(...args);
          throw new Error('forced manual failure');
        },
      }),
    });
    const failed = await createFailedTurn(harness);
    await expect(
      harness.chat.saveManualFallback(failed.id, {
        kind: 'food',
        description: 'Rollback',
        kcal: 100,
      }),
    ).rejects.toThrow('forced manual failure');

    expect(await countRows('food_entry')).toBe(0);
    const state = await harness.chat.loadState({ isOnline: true });
    expect(state.latestTurnStatus).toBe('failed');
    expect(state.manualFallbackTurnId).toBe(failed.id);
  });

  it('allows preemptive manual entries only when AI is unconfigured or offline (FR-12)', async () => {
    const unconfigured = await createHarness({ configured: false });
    const state = await unconfigured.chat.addManualTodayEntry({
      kind: 'food',
      description: 'Brot',
      kcal: '250',
    });
    expect(state.availability).toBe('unconfigured');
    const today = await unconfigured.dayLog.getToday();
    expect(today.foodEntries).toHaveLength(1);
    expect(today.foodEntries[0]).toMatchObject({ description: 'Brot', kcal: 250, source: 'manual' });

    await unconfigured.chat.addManualTodayEntry({
      kind: 'movement',
      description: 'Rad',
      kcal: 200,
    });
    expect((await unconfigured.dayLog.getToday()).movementEntries).toHaveLength(1);

    await expect(unconfigured.chat.addManualTodayEntry({ kind: 'x', description: 'x', kcal: 1 })).rejects.toMatchObject({
      code: 'INVALID_ENTRY_KIND',
    });
    await expect(unconfigured.chat.addManualTodayEntry({ kind: 'food', description: '', kcal: 1 })).rejects.toMatchObject({
      code: 'INVALID_DESCRIPTION',
    });
    await expect(unconfigured.chat.addManualTodayEntry({ kind: 'food', description: 'x', kcal: -1 })).rejects.toMatchObject({
      code: 'INVALID_KCAL',
    });
    expect(await countRows('food_entry')).toBe(1);
    expect(await countRows('movement_entry')).toBe(1);
  });

  it('rejects addManualTodayEntry while configured and online, but allows offline', async () => {
    const harness = await createHarness();
    await expect(
      harness.chat.addManualTodayEntry({ kind: 'food', description: 'x', kcal: 1 }),
    ).rejects.toMatchObject({ code: 'MANUAL_ENTRY_NOT_ALLOWED' });
    expect(await countRows('food_entry')).toBe(0);

    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
      writable: true,
    });
    try {
      const state = await harness.chat.addManualTodayEntry({
        kind: 'food',
        description: 'Offline-Brot',
        kcal: 120,
      });
      expect(state.availability).toBe('offline');
      expect(await countRows('food_entry')).toBe(1);
    } finally {
      if (original) {
        Object.defineProperty(globalThis, 'navigator', original);
      } else {
        delete globalThis.navigator;
      }
    }
  });

  it('confirms a proposal with edited items once on the target date (FR-11)', async () => {
    const harness = await createHarness();
    harness.client.setResponder(async () => PROPOSAL);
    const state = await harness.chat.sendMessage('Haferflocken und Joggen', { isOnline: true });
    const proposalId = state.proposals[0].id;

    const confirmed = await harness.chat.confirmProposal(proposalId, [
      { kind: 'food', description: '  Haferflocken mit Milch  ', kcal: '420' },
      { kind: 'movement', description: 'Joggen', kcal: 300 },
    ]);
    expect(confirmed.proposals[0].status).toBe('confirmed');
    expect(confirmed.proposals[0].resolvedAt).toBeTruthy();
    expect(confirmed.proposals[0].items).toHaveLength(2);
    expect(confirmed.proposals[0].items[0]).toMatchObject({
      description: 'Haferflocken mit Milch',
      kcal: 420,
      position: 0,
    });
    expect(confirmed.proposals[0].items[1]).toMatchObject({
      description: 'Joggen',
      kcal: 300,
      position: 1,
    });
    expect(confirmed.messages).toHaveLength(2);
    expect(confirmed.canSend).toBe(true);

    const today = await harness.dayLog.getToday();
    expect(today.foodEntries).toHaveLength(1);
    expect(today.foodEntries[0]).toMatchObject({
      description: 'Haferflocken mit Milch',
      kcal: 420,
      source: 'ai',
    });
    expect(today.movementEntries).toHaveLength(1);
    expect(today.movementEntries[0]).toMatchObject({ description: 'Joggen', kcal: 300, source: 'ai' });

    // Confirming again is rejected and does not create duplicate entries.
    await expect(
      harness.chat.confirmProposal(proposalId, [
        { kind: 'food', description: 'Nochmal', kcal: 100 },
      ]),
    ).rejects.toMatchObject({ code: 'PROPOSAL_ALREADY_RESOLVED' });
    expect(await countRows('food_entry')).toBe(1);
    expect(await countRows('movement_entry')).toBe(1);
    expect((await harness.dayLog.getToday()).foodEntries[0].kcal).toBe(420);
  });

  it('uses the turn target date captured at send time across local midnight (FR-10/FR-11)', async () => {
    const harness = await createHarness();
    harness.client.setResponder(async () => PROPOSAL);
    const sent = await harness.chat.sendMessage('Kurz vor Mitternacht', { isOnline: true });
    const proposalId = sent.proposals[0].id;
    expect(sent.turns[0].targetDate).toBe('2026-05-15');

    harness.setNow(DAY_TWO);
    const confirmed = await harness.chat.confirmProposal(proposalId, [
      { kind: 'food', description: 'Später Snack', kcal: 200 },
    ]);
    expect(confirmed.proposals[0].status).toBe('confirmed');

    const today = await harness.dayLog.getToday();
    expect(today.dateKey).toBe('2026-05-16');
    expect(today.foodEntries).toHaveLength(0);

    const previousDay = await harness.dayLog.getDay('2026-05-15');
    expect(previousDay.foodEntries).toHaveLength(1);
    expect(previousDay.foodEntries[0]).toMatchObject({
      description: 'Später Snack',
      kcal: 200,
      source: 'ai',
    });
  });

  it('rejects invalid confirmation payloads and unknown proposals (FR-11)', async () => {
    const harness = await createHarness();
    harness.client.setResponder(async () => PROPOSAL);
    const state = await harness.chat.sendMessage('Vorschlag', { isOnline: true });
    const proposalId = state.proposals[0].id;

    await expect(harness.chat.confirmProposal(proposalId, [])).rejects.toMatchObject({
      code: 'INVALID_ITEMS',
    });
    await expect(
      harness.chat.confirmProposal(
        proposalId,
        Array.from({ length: 51 }, () => ({ kind: 'food', description: 'x', kcal: 1 })),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_ITEMS' });
    await expect(harness.chat.confirmProposal(proposalId, [null])).rejects.toMatchObject({
      code: 'INVALID_ITEMS',
    });
    await expect(
      harness.chat.confirmProposal(proposalId, [{ kind: 'drink', description: 'x', kcal: 1 }]),
    ).rejects.toMatchObject({ code: 'INVALID_ENTRY_KIND' });
    await expect(
      harness.chat.confirmProposal(proposalId, [{ kind: 'food', description: '', kcal: 1 }]),
    ).rejects.toMatchObject({ code: 'INVALID_DESCRIPTION' });
    await expect(
      harness.chat.confirmProposal(proposalId, [{ kind: 'food', description: 'x', kcal: -1 }]),
    ).rejects.toMatchObject({ code: 'INVALID_KCAL' });
    await expect(harness.chat.confirmProposal('abc', [])).rejects.toMatchObject({
      code: 'PROPOSAL_NOT_FOUND',
    });
    await expect(
      harness.chat.confirmProposal(999999, [{ kind: 'food', description: 'x', kcal: 1 }]),
    ).rejects.toMatchObject({ code: 'PROPOSAL_NOT_FOUND' });

    expect(await countRows('food_entry')).toBe(0);
    const stillPending = await harness.chat.loadState({ isOnline: true });
    expect(stillPending.proposals[0].status).toBe('pending');
    expect(stillPending.proposals[0].items).toHaveLength(2);
  });

  it('rolls back entries, proposal status and items when confirmation fails partway (FR-11/NFR-4)', async () => {
    const harness = await createHarness({
      wrapDailyLog: (baseDayLog) => ({
        ...baseDayLog,
        async addEntries(...args) {
          await baseDayLog.addEntries(...args);
          throw new Error('forced confirm failure');
        },
      }),
    });
    harness.client.setResponder(async () => PROPOSAL);
    const state = await harness.chat.sendMessage('Rollback', { isOnline: true });
    const proposalId = state.proposals[0].id;

    await expect(
      harness.chat.confirmProposal(proposalId, [
        { kind: 'food', description: 'Neu', kcal: 111 },
      ]),
    ).rejects.toThrow('forced confirm failure');

    expect(await countRows('food_entry')).toBe(0);
    expect(await countRows('movement_entry')).toBe(0);
    const restored = await harness.chat.loadState({ isOnline: true });
    expect(restored.proposals[0].status).toBe('pending');
    expect(restored.proposals[0].items).toHaveLength(2);
    expect(restored.proposals[0].items[0].description).toBe('Haferflocken mit Milch');
    expect(restored.proposals[0].items[0].kcal).toBe(350);
    expect(restored.proposals[0].items[0].position).toBe(0);
    expect(restored.proposals[0].items[1].description).toBe('30 Minuten Joggen');
    expect(restored.proposals[0].items[1].position).toBe(1);
  });

  it('discards a pending proposal without saving entries and rejects resolution repeats (FR-11)', async () => {
    const harness = await createHarness();
    harness.client.setResponder(async () => PROPOSAL);
    const state = await harness.chat.sendMessage('Verwerfen', { isOnline: true });
    const proposalId = state.proposals[0].id;

    const discarded = await harness.chat.discardProposal(proposalId);
    expect(discarded.proposals[0].status).toBe('discarded');
    expect(discarded.proposals[0].resolvedAt).toBeTruthy();
    expect(await countRows('food_entry')).toBe(0);
    expect(await countRows('movement_entry')).toBe(0);

    await expect(harness.chat.discardProposal(proposalId)).rejects.toMatchObject({
      code: 'PROPOSAL_ALREADY_RESOLVED',
    });
    await expect(
      harness.chat.confirmProposal(proposalId, [{ kind: 'food', description: 'x', kcal: 1 }]),
    ).rejects.toMatchObject({ code: 'PROPOSAL_ALREADY_RESOLVED' });
    await expect(harness.chat.discardProposal('abc')).rejects.toMatchObject({
      code: 'PROPOSAL_NOT_FOUND',
    });
    await expect(harness.chat.discardProposal(999999)).rejects.toMatchObject({
      code: 'PROPOSAL_NOT_FOUND',
    });
    expect(await countRows('food_entry')).toBe(0);
  });

  it('limits inference context to the last 20 persisted messages including current user message (FR-10)', async () => {
    const harness = await createHarness({ configured: true });
    for (let index = 0; index < 25; index += 1) {
      await harness.db.query('INSERT INTO chat_message (role, content) VALUES ($1, $2)', [
        index % 2 === 0 ? 'user' : 'assistant',
        `Nachricht ${index}`,
      ]);
    }
    harness.client.setResponder(async () => CLARIFICATION);
    await harness.chat.sendMessage('Neue Nachricht', { isOnline: true });
    const call = harness.client.calls[0];
    expect(call.messages).toHaveLength(21);
    expect(call.messages[0].role).toBe('system');
    expect(call.messages[1].content).toBe('Nachricht 6');
    expect(call.messages[19].content).toBe('Nachricht 24');
    expect(call.messages[20]).toEqual({ role: 'user', content: 'Neue Nachricht' });
    expect(call.messages.some((message) => message.content === 'Nachricht 0')).toBe(false);
  });
});
