import { toLocalDateKey } from '../../daily-log/control/local-date.js';
import { InferenceError } from '../entity/inference-error.js';
import {
  normalizePhotoCaption,
  photoUserMessageText,
  validatePhotoDataUrl,
} from '../entity/meal-photo.js';
import { ProposalItem } from '../entity/proposal-item.js';
import { buildMessages, buildPhotoMessages } from './prompt.js';
import { parseModelContent, validateModelResponse } from './response-parser.js';

function chatError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function resolveOnline(isOnline) {
  if (typeof isOnline === 'boolean') {
    return isOnline;
  }
  return globalThis.navigator?.onLine !== false;
}

function toInferenceError(error) {
  if (error instanceof InferenceError) {
    return error;
  }
  return new InferenceError('invalid_response');
}

function mapMessage(row) {
  return {
    id: Number(row.id),
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  };
}

function mapTurn(row) {
  return {
    id: Number(row.id),
    userMessageId:
      row.user_message_id === null || row.user_message_id === undefined
        ? null
        : Number(row.user_message_id),
    assistantMessageId:
      row.assistant_message_id === null || row.assistant_message_id === undefined
        ? null
        : Number(row.assistant_message_id),
    targetDate: row.target_date,
    status: row.status,
    errorKind: row.error_kind,
    errorStatus: row.error_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapProposal(row, items) {
  return {
    id: Number(row.id),
    turnId: Number(row.turn_id),
    status: row.status,
    items,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

function mapProposalItem(row) {
  return {
    id: Number(row.id),
    proposalId: Number(row.proposal_id),
    kind: row.kind,
    description: row.description,
    kcal: row.kcal,
    position: row.position,
  };
}

export function createChatConversation({
  db,
  dailyLog,
  providerConfiguration,
  inferenceClient,
  now = () => new Date(),
} = {}) {
  if (!db) {
    throw new TypeError('db ist erforderlich');
  }
  if (!dailyLog) {
    throw new TypeError('dailyLog ist erforderlich');
  }
  if (!providerConfiguration) {
    throw new TypeError('providerConfiguration ist erforderlich');
  }
  if (!inferenceClient) {
    throw new TypeError('inferenceClient ist erforderlich');
  }

  function availabilityFor(config, online) {
    if (!config.isConfigured()) {
      return 'unconfigured';
    }
    if (!online) {
      return 'offline';
    }
    return 'available';
  }

  async function readRawState(executor) {
    const messageRows = await executor.many('SELECT * FROM chat_message ORDER BY id ASC');
    const turnRows = await executor.many('SELECT * FROM chat_turn ORDER BY id ASC');
    const proposalRows = await executor.many('SELECT * FROM food_proposal ORDER BY id ASC');
    const itemRows = await executor.many(
      'SELECT * FROM proposal_item ORDER BY proposal_id ASC, position ASC',
    );

    const messages = messageRows.map(mapMessage);
    const turns = turnRows.map(mapTurn);
    const itemsByProposal = new Map();
    for (const itemRow of itemRows) {
      const key = Number(itemRow.proposal_id);
      if (!itemsByProposal.has(key)) {
        itemsByProposal.set(key, []);
      }
      itemsByProposal.get(key).push(mapProposalItem(itemRow));
    }
    const proposals = proposalRows.map((row) =>
      mapProposal(row, itemsByProposal.get(Number(row.id)) ?? []),
    );
    return { messages, turns, proposals };
  }

  function buildState(rawState, availability) {
    const latestTurn = rawState.turns.length
      ? rawState.turns[rawState.turns.length - 1]
      : null;
    const latestStatus = latestTurn?.status ?? null;
    const hasUnresolvedTurn =
      latestStatus === 'pending' || latestStatus === 'failed';
    const retryableTurnId =
      latestTurn && (latestStatus === 'failed' || latestStatus === 'dismissed')
        ? latestTurn.id
        : null;
    const manualFallbackTurnId = latestTurn && latestStatus === 'failed' ? latestTurn.id : null;
    const canSend = availability === 'available' && !hasUnresolvedTurn;

    return {
      messages: rawState.messages,
      turns: rawState.turns,
      proposals: rawState.proposals,
      availability,
      latestTurn,
      latestTurnId: latestTurn?.id ?? null,
      latestTurnStatus: latestStatus,
      isLatestTurnPending: latestStatus === 'pending',
      isLatestTurnFailed: latestStatus === 'failed',
      isLatestTurnDismissed: latestStatus === 'dismissed',
      hasUnresolvedTurn,
      canSend,
      retryableTurnId,
      manualFallbackTurnId,
    };
  }

  async function loadState({ isOnline } = {}) {
    const config = await providerConfiguration.getConfiguration();
    const online = resolveOnline(isOnline);
    const rawState = await readRawState(db);
    return buildState(rawState, availabilityFor(config, online));
  }

  async function loadMessagesUpTo(executor, maxMessageId = null) {
    let rows;
    if (maxMessageId === null) {
      rows = await executor.many(
        'SELECT * FROM chat_message ORDER BY id DESC LIMIT $1',
        [20],
      );
    } else {
      rows = await executor.many(
        'SELECT * FROM chat_message WHERE id <= $1 ORDER BY id DESC LIMIT $2',
        [Number(maxMessageId), 20],
      );
    }
    return rows.reverse().map((row) => ({ role: row.role, content: row.content }));
  }

  async function callInference(config, messages, online) {
    const payload = { config, messages, isOnline: online };
    if (inferenceClient && typeof inferenceClient.sendChatCompletion === 'function') {
      return inferenceClient.sendChatCompletion(payload);
    }
    if (inferenceClient && typeof inferenceClient.request === 'function') {
      return inferenceClient.request(payload);
    }
    if (inferenceClient && typeof inferenceClient.chatCompletion === 'function') {
      return inferenceClient.chatCompletion(payload);
    }
    if (inferenceClient && typeof inferenceClient.completeChat === 'function') {
      return inferenceClient.completeChat(payload);
    }
    if (typeof inferenceClient === 'function') {
      return inferenceClient(payload);
    }
    throw new InferenceError('network');
  }

  async function callAndParse(config, messages, online) {
    const result = await callInference(config, messages, online);
    if (typeof result === 'string') {
      return parseModelContent(result);
    }
    return validateModelResponse(result);
  }

  async function storeAssistantResult(tx, { turnId, parsed }) {
    const assistantRow = await tx.one(
      'INSERT INTO chat_message (role, content) VALUES ($1, $2) RETURNING *',
      ['assistant', parsed.message],
    );
    await tx.query(
      `
      UPDATE chat_turn
      SET assistant_message_id = $1,
          status = $2,
          error_kind = NULL,
          error_status = NULL,
          updated_at = now()
      WHERE id = $3
      `,
      [assistantRow.id, 'answered', turnId],
    );
    if (parsed.kind === 'proposal') {
      const proposalRow = await tx.one(
        'INSERT INTO food_proposal (turn_id, status) VALUES ($1, $2) RETURNING *',
        [turnId, 'pending'],
      );
      for (let index = 0; index < parsed.items.length; index += 1) {
        const item = parsed.items[index];
        await tx.query(
          `
          INSERT INTO proposal_item (proposal_id, kind, description, kcal, position)
          VALUES ($1, $2, $3, $4, $5)
          `,
          [proposalRow.id, item.kind, item.description, item.kcal, index],
        );
      }
    }
  }

  async function markTurnFailed(turnId, inferenceError) {
    await db.query(
      `
      UPDATE chat_turn
      SET status = $1, error_kind = $2, error_status = $3, updated_at = now()
      WHERE id = $4
      `,
      ['failed', inferenceError.kind, inferenceError.status ?? null, turnId],
    );
  }

  async function getLatestTurn(executor = db) {
    return executor.one('SELECT * FROM chat_turn ORDER BY id DESC LIMIT 1');
  }

  async function sendMessage(text, { isOnline } = {}) {
    if (typeof text !== 'string') {
      throw chatError('INVALID_MESSAGE', 'Bitte gib eine Nachricht ein.');
    }
    const trimmed = text.trim();
    if (trimmed.length < 1 || trimmed.length > 2000) {
      throw chatError('INVALID_MESSAGE', 'Bitte gib eine Nachricht mit 1 bis 2000 Zeichen ein.');
    }
    const online = resolveOnline(isOnline);
    const config = await providerConfiguration.getConfiguration();
    if (!config.isConfigured()) {
      throw chatError(
        'INFERENCE_UNCONFIGURED',
        'Die KI ist nicht konfiguriert. Bitte URL, Token und Modell in den Einstellungen speichern oder Einträge manuell erfassen.',
      );
    }
    if (!online) {
      throw chatError(
        'INFERENCE_OFFLINE',
        'Du bist offline. Die KI ist nicht erreichbar; du kannst Einträge manuell erfassen.',
      );
    }
    const latest = await getLatestTurn();
    if (latest && (latest.status === 'pending' || latest.status === 'failed')) {
      throw chatError(
        'CHAT_TURN_UNRESOLVED',
        'Bitte warte auf die aktuelle Antwort oder versuche es erneut bzw. erfasse den Eintrag manuell.',
      );
    }

    const targetDate = toLocalDateKey(now());
    const created = await db.transaction(async (tx) => {
      const userMessage = await tx.one(
        'INSERT INTO chat_message (role, content) VALUES ($1, $2) RETURNING *',
        ['user', trimmed],
      );
      const turn = await tx.one(
        `
        INSERT INTO chat_turn (user_message_id, target_date, status)
        VALUES ($1, $2, $3)
        RETURNING *
        `,
        [userMessage.id, targetDate, 'pending'],
      );
      return { userMessage, turn };
    });

    try {
      const persistedMessages = await loadMessagesUpTo(db, created.userMessage.id);
      const messages = buildMessages(persistedMessages);
      const parsed = await callAndParse(config, messages, resolveOnline(isOnline));
      await db.transaction(async (tx) => {
        await storeAssistantResult(tx, { turnId: created.turn.id, parsed });
      });
    } catch (error) {
      const inferenceError = toInferenceError(error);
      await markTurnFailed(created.turn.id, inferenceError);
    }
    return loadState({ isOnline: online });
  }

  async function sendPhotoMessage({ photoDataUrl, text = '', isOnline } = {}) {
    const photo = validatePhotoDataUrl(photoDataUrl);
    const caption = normalizePhotoCaption(text);
    const online = resolveOnline(isOnline);
    const config = await providerConfiguration.getConfiguration();
    if (!config.isConfigured()) {
      throw chatError(
        'INFERENCE_UNCONFIGURED',
        'Die KI ist nicht konfiguriert. Bitte URL, Token und Modell in den Einstellungen speichern oder Einträge manuell erfassen.',
      );
    }
    if (!online) {
      throw chatError(
        'INFERENCE_OFFLINE',
        'Du bist offline. Die KI ist nicht erreichbar; du kannst Einträge manuell erfassen.',
      );
    }
    const latest = await getLatestTurn();
    if (latest && (latest.status === 'pending' || latest.status === 'failed')) {
      throw chatError(
        'CHAT_TURN_UNRESOLVED',
        'Bitte warte auf die aktuelle Antwort oder versuche es erneut bzw. erfasse den Eintrag manuell.',
      );
    }

    const targetDate = toLocalDateKey(now());
    const persistedMessages = await loadMessagesUpTo(db, null);
    const messages = buildPhotoMessages(persistedMessages, {
      photoDataUrl: photo,
      caption,
    });

    let parsed;
    try {
      parsed = await callAndParse(config, messages, online);
    } catch (error) {
      throw toInferenceError(error);
    }

    await db.transaction(async (tx) => {
      const userMessage = await tx.one(
        'INSERT INTO chat_message (role, content) VALUES ($1, $2) RETURNING *',
        ['user', photoUserMessageText(caption)],
      );
      const turn = await tx.one(
        `
        INSERT INTO chat_turn (user_message_id, target_date, status)
        VALUES ($1, $2, $3)
        RETURNING *
        `,
        [userMessage.id, targetDate, 'pending'],
      );
      await storeAssistantResult(tx, { turnId: turn.id, parsed });
    });
    return loadState({ isOnline: online });
  }

  async function retryTurn(turnId, { isOnline } = {}) {
    const id = Number(turnId);
    if (!Number.isSafeInteger(id)) {
      throw chatError('TURN_NOT_FOUND', 'Der Chat-Durchlauf wurde nicht gefunden.');
    }
    const turn = await db.one('SELECT * FROM chat_turn WHERE id = $1', [id]);
    if (!turn) {
      throw chatError('TURN_NOT_FOUND', 'Der Chat-Durchlauf wurde nicht gefunden.');
    }
    const latest = await getLatestTurn();
    if (!latest || Number(latest.id) !== id) {
      throw chatError('TURN_NOT_RETRYABLE', 'Dieser Durchlauf kann nicht erneut versucht werden.');
    }
    if (turn.status !== 'failed' && turn.status !== 'dismissed') {
      throw chatError('TURN_NOT_RETRYABLE', 'Dieser Durchlauf kann nicht erneut versucht werden.');
    }
    if (turn.user_message_id === null || turn.user_message_id === undefined) {
      throw chatError(
        'TURN_MESSAGE_MISSING',
        'Die ursprüngliche Nachricht wurde gelöscht. Dieser Durchlauf kann nicht erneut versucht werden.',
      );
    }

    const online = resolveOnline(isOnline);
    await db.query(
      `
      UPDATE chat_turn
      SET status = $1, error_kind = NULL, error_status = NULL, updated_at = now()
      WHERE id = $2
      `,
      ['pending', id],
    );
    try {
      const config = await providerConfiguration.getConfiguration();
      const persistedMessages = await loadMessagesUpTo(db, turn.user_message_id);
      const messages = buildMessages(persistedMessages);
      const parsed = await callAndParse(config, messages, online);
      await db.transaction(async (tx) => {
        await storeAssistantResult(tx, { turnId: id, parsed });
      });
    } catch (error) {
      const inferenceError = toInferenceError(error);
      await markTurnFailed(id, inferenceError);
    }
    return loadState({ isOnline: online });
  }

  async function clearHistory() {
    await db.transaction(async (tx) => {
      const latest = await tx.one('SELECT * FROM chat_turn ORDER BY id DESC LIMIT 1');
      if (latest && latest.status === 'pending') {
        throw chatError(
          'CHAT_BUSY',
          'Der Chat-Verlauf kann nicht gelöscht werden, solange eine KI-Anfrage läuft.',
        );
      }
      await tx.query('DELETE FROM chat_message');
    });
    return loadState();
  }

  async function dismissTurn(turnId) {
    const id = Number(turnId);
    if (!Number.isSafeInteger(id)) {
      throw chatError('TURN_NOT_FOUND', 'Der Chat-Durchlauf wurde nicht gefunden.');
    }
    const turn = await db.one('SELECT * FROM chat_turn WHERE id = $1', [id]);
    if (!turn) {
      throw chatError('TURN_NOT_FOUND', 'Der Chat-Durchlauf wurde nicht gefunden.');
    }
    const latest = await getLatestTurn();
    if (!latest || Number(latest.id) !== id) {
      throw chatError('TURN_NOT_RETRYABLE', 'Dieser Durchlauf kann nicht ausgeblendet werden.');
    }
    if (turn.status === 'dismissed') {
      return loadState();
    }
    if (turn.status !== 'failed') {
      throw chatError('TURN_NOT_RETRYABLE', 'Dieser Durchlauf kann nicht ausgeblendet werden.');
    }
    await db.query('UPDATE chat_turn SET status = $1, updated_at = now() WHERE id = $2', [
      'dismissed',
      id,
    ]);
    return loadState();
  }

  async function saveManualFallback(turnId, item) {
    const id = Number(turnId);
    if (!Number.isSafeInteger(id)) {
      throw chatError('TURN_NOT_FOUND', 'Der Chat-Durchlauf wurde nicht gefunden.');
    }
    await db.transaction(async (tx) => {
      const turn = await tx.one('SELECT * FROM chat_turn WHERE id = $1', [id]);
      if (!turn) {
        throw chatError('TURN_NOT_FOUND', 'Der Chat-Durchlauf wurde nicht gefunden.');
      }
      const latest = await getLatestTurn(tx);
      if (!latest || Number(latest.id) !== id || turn.status !== 'failed') {
        throw chatError(
          'MANUAL_ENTRY_NOT_ALLOWED',
          'Eine manuelle Erfassung ist für diesen Durchlauf nicht möglich.',
        );
      }
      if (!item || (item.kind !== 'food' && item.kind !== 'movement')) {
        throw chatError('INVALID_ENTRY_KIND', 'Bitte wähle Essen oder Bewegung.');
      }
      if (item.kind === 'food') {
        await dailyLog.addFoodEntry(
          turn.target_date,
          { description: item.description, kcal: item.kcal, source: 'manual' },
          { executor: tx },
        );
      } else {
        await dailyLog.addMovementEntry(
          turn.target_date,
          { description: item.description, kcal: item.kcal, source: 'manual' },
          { executor: tx },
        );
      }
      await tx.query('UPDATE chat_turn SET status = $1, updated_at = now() WHERE id = $2', [
        'manual',
        id,
      ]);
    });
    return loadState();
  }

  async function addManualTodayEntry(item) {
    const online = resolveOnline();
    const config = await providerConfiguration.getConfiguration();
    if (config.isConfigured() && online) {
      throw chatError(
        'MANUAL_ENTRY_NOT_ALLOWED',
        'Manuelle Einträge sind nur bei nicht verfügbarer KI möglich.',
      );
    }
    if (!item || (item.kind !== 'food' && item.kind !== 'movement')) {
      throw chatError('INVALID_ENTRY_KIND', 'Bitte wähle Essen oder Bewegung.');
    }
    const targetDate = toLocalDateKey(now());
    if (item.kind === 'food') {
      await dailyLog.addFoodEntry(targetDate, {
        description: item.description,
        kcal: item.kcal,
        source: 'manual',
      });
    } else {
      await dailyLog.addMovementEntry(targetDate, {
        description: item.description,
        kcal: item.kcal,
        source: 'manual',
      });
    }
    return loadState({ isOnline: online });
  }

  function normalizeConfirmedItems(items) {
    if (!Array.isArray(items) || items.length < 1 || items.length > 50) {
      throw chatError('INVALID_ITEMS', 'Bitte füge zwischen 1 und 50 Einträgen hinzu.');
    }
    return items.map((item, index) => {
      if (!item || typeof item !== 'object') {
        throw chatError('INVALID_ITEMS', 'Ungültiger Vorschlagseintrag.');
      }
      const entity = new ProposalItem({
        proposalId: 0,
        kind: item.kind,
        description: item.description,
        kcal: item.kcal,
        position: index,
      });
      return {
        kind: entity.kind,
        description: entity.description,
        kcal: entity.kcal,
      };
    });
  }

  async function confirmProposal(proposalId, items) {
    const id = Number(proposalId);
    if (!Number.isSafeInteger(id)) {
      throw chatError('PROPOSAL_NOT_FOUND', 'Der Vorschlag wurde nicht gefunden.');
    }
    const normalizedItems = normalizeConfirmedItems(items);
    await db.transaction(async (tx) => {
      const proposal = await tx.one(
        `
        SELECT p.*, t.target_date AS target_date
        FROM food_proposal p
        JOIN chat_turn t ON t.id = p.turn_id
        WHERE p.id = $1
        `,
        [id],
      );
      if (!proposal) {
        throw chatError('PROPOSAL_NOT_FOUND', 'Der Vorschlag wurde nicht gefunden.');
      }
      if (proposal.status !== 'pending') {
        throw chatError('PROPOSAL_ALREADY_RESOLVED', 'Der Vorschlag ist bereits abgeschlossen.');
      }
      await tx.query('DELETE FROM proposal_item WHERE proposal_id = $1', [id]);
      for (let index = 0; index < normalizedItems.length; index += 1) {
        const item = normalizedItems[index];
        await tx.query(
          `
          INSERT INTO proposal_item (proposal_id, kind, description, kcal, position)
          VALUES ($1, $2, $3, $4, $5)
          `,
          [id, item.kind, item.description, item.kcal, index],
        );
      }
      await dailyLog.addEntries(proposal.target_date, normalizedItems, {
        source: 'ai',
        executor: tx,
      });
      const updateResult = await tx.query(
        `
        UPDATE food_proposal
        SET status = $1, resolved_at = now()
        WHERE id = $2 AND status = $3
        `,
        ['confirmed', id, 'pending'],
      );
      const changedRows = updateResult.affectedRows ?? updateResult.rowCount ?? 0;
      if (changedRows !== 1) {
        throw chatError('PROPOSAL_ALREADY_RESOLVED', 'Der Vorschlag ist bereits abgeschlossen.');
      }
    });
    return loadState();
  }

  async function discardProposal(proposalId) {
    const id = Number(proposalId);
    if (!Number.isSafeInteger(id)) {
      throw chatError('PROPOSAL_NOT_FOUND', 'Der Vorschlag wurde nicht gefunden.');
    }
    await db.transaction(async (tx) => {
      const proposal = await tx.one('SELECT * FROM food_proposal WHERE id = $1', [id]);
      if (!proposal) {
        throw chatError('PROPOSAL_NOT_FOUND', 'Der Vorschlag wurde nicht gefunden.');
      }
      if (proposal.status !== 'pending') {
        throw chatError('PROPOSAL_ALREADY_RESOLVED', 'Der Vorschlag ist bereits abgeschlossen.');
      }
      await tx.query(
        `
        UPDATE food_proposal
        SET status = $1, resolved_at = now()
        WHERE id = $2 AND status = $3
        `,
        ['discarded', id, 'pending'],
      );
    });
    return loadState();
  }

  return {
    loadState,
    sendMessage,
    sendPhotoMessage,
    retryTurn,
    clearHistory,
    dismissTurn,
    saveManualFallback,
    addManualTodayEntry,
    confirmProposal,
    discardProposal,
  };
}

export default createChatConversation;
