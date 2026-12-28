import { describe, expect, it } from 'vitest';
import { ChatMessage } from '../../../src/smarter-eat/chat-nutrition/entity/chat-message.js';
import { ChatTurn, ERROR_KINDS, TURN_STATUSES } from '../../../src/smarter-eat/chat-nutrition/entity/chat-turn.js';
import { FoodProposal } from '../../../src/smarter-eat/chat-nutrition/entity/food-proposal.js';
import { ProposalItem } from '../../../src/smarter-eat/chat-nutrition/entity/proposal-item.js';
import {
  CODE_BY_KIND,
  InferenceError,
} from '../../../src/smarter-eat/chat-nutrition/entity/inference-error.js';

function expectCode(fn, code) {
  let caught;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught, `erwartete Fehlercode ${code}`).toBeTruthy();
  expect(caught.code).toBe(code);
  return caught;
}

describe('ChatMessage entity (FR-10)', () => {
  it('trims content and validates role/length', () => {
    const message = new ChatMessage({ id: '3', role: 'user', content: '  Hallo  ' });
    expect(message.id).toBe(3);
    expect(message.role).toBe('user');
    expect(message.content).toBe('Hallo');
    expect(Object.isFrozen(message)).toBe(true);
    expect(new ChatMessage({ role: 'assistant', content: 'x'.repeat(10000) }).content).toHaveLength(
      10000,
    );
    expectCode(() => new ChatMessage({ role: 'system', content: 'x' }), 'INVALID_MESSAGE');
    expectCode(() => new ChatMessage({ role: 'user', content: '' }), 'INVALID_MESSAGE');
    expectCode(() => new ChatMessage({ role: 'user', content: '   ' }), 'INVALID_MESSAGE');
    expectCode(() => new ChatMessage({ role: 'user', content: 'x'.repeat(10001) }), 'INVALID_MESSAGE');
    expectCode(() => new ChatMessage({ role: 'user', content: null }), 'INVALID_MESSAGE');
    const fromRow = ChatMessage.fromRow({
      id: 9,
      role: 'assistant',
      content: 'Antwort',
      created_at: null,
    });
    expect(fromRow.id).toBe(9);
    expect(fromRow.content).toBe('Antwort');
  });
});

describe('ChatTurn entity (FR-10, FR-12)', () => {
  it('exposes statuses/error kinds and status helpers', () => {
    expect(TURN_STATUSES).toEqual(['pending', 'answered', 'failed', 'manual', 'dismissed']);
    expect(ERROR_KINDS).toEqual([
      'unconfigured',
      'offline',
      'network',
      'timeout',
      'http',
      'unauthorized',
      'invalid_response',
    ]);
    const base = { userMessageId: 1, targetDate: '2026-05-15' };
    const pending = new ChatTurn({ ...base, status: 'pending' });
    expect(pending.isPending()).toBe(true);
    expect(pending.isUnresolved()).toBe(true);
    expect(pending.canRetry()).toBe(false);
    expect(pending.isAnswered()).toBe(false);

    const failed = new ChatTurn({
      ...base,
      id: 2,
      assistantMessageId: 5,
      status: 'failed',
      errorKind: 'http',
      errorStatus: 500,
    });
    expect(failed.id).toBe(2);
    expect(failed.userMessageId).toBe(1);
    expect(failed.assistantMessageId).toBe(5);
    expect(failed.targetDate).toBe('2026-05-15');
    expect(failed.errorKind).toBe('http');
    expect(failed.errorStatus).toBe(500);
    expect(failed.isFailed()).toBe(true);
    expect(failed.isUnresolved()).toBe(true);
    expect(failed.canRetry()).toBe(true);

    expect(new ChatTurn({ ...base, status: 'answered' }).isAnswered()).toBe(true);
    expect(new ChatTurn({ ...base, status: 'manual' }).isManual()).toBe(true);
    const dismissed = new ChatTurn({ ...base, status: 'dismissed' });
    expect(dismissed.isDismissed()).toBe(true);
    expect(dismissed.isUnresolved()).toBe(false);
    expect(dismissed.canRetry()).toBe(true);

    // FR-14: a failed turn can carry the unauthorized error kind.
    const unauthorized = new ChatTurn({
      ...base,
      id: 3,
      status: 'failed',
      errorKind: 'unauthorized',
      errorStatus: 401,
    });
    expect(unauthorized.errorKind).toBe('unauthorized');
    expect(unauthorized.errorStatus).toBe(401);
  });

  it('validates target date, status and error kind and hydrates rows', () => {
    expectCode(
      () => new ChatTurn({ userMessageId: 1, targetDate: '15.05.2026' }),
      'INVALID_DATE',
    );
    expect(() => new ChatTurn({ userMessageId: 1, targetDate: '2026-05-15', status: 'weird' })).toThrow();
    expect(() =>
      new ChatTurn({
        userMessageId: 1,
        targetDate: '2026-05-15',
        errorKind: 'weird',
      }),
    ).toThrow();
    const fromRow = ChatTurn.fromRow({
      id: 4,
      user_message_id: 10,
      assistant_message_id: null,
      target_date: '2026-05-14',
      status: 'failed',
      error_kind: 'timeout',
      error_status: null,
    });
    expect(fromRow.id).toBe(4);
    expect(fromRow.userMessageId).toBe(10);
    expect(fromRow.assistantMessageId).toBeNull();
    expect(fromRow.targetDate).toBe('2026-05-14');
    expect(fromRow.errorKind).toBe('timeout');
    expect(() => new ChatTurn()).toThrow();
  });

  it('FR-2/FR-3: supports nullable user/assistant message references and disables retry without a user message', () => {
    const nullTurn = new ChatTurn({
      id: 7,
      userMessageId: null,
      assistantMessageId: null,
      targetDate: '2026-05-15',
      status: 'failed',
      errorKind: 'http',
      errorStatus: 500,
    });
    expect(nullTurn.userMessageId).toBeNull();
    expect(nullTurn.assistantMessageId).toBeNull();
    expect(nullTurn.canRetry()).toBe(false);
    expect(new ChatTurn({ targetDate: '2026-05-15', status: 'dismissed' }).userMessageId).toBeNull();
    expect(
      new ChatTurn({ targetDate: '2026-05-15', status: 'dismissed' }).canRetry(),
    ).toBe(false);

    const hydrated = ChatTurn.fromRow({
      id: 8,
      user_message_id: null,
      assistant_message_id: null,
      target_date: '2026-05-15',
      status: 'dismissed',
      error_kind: null,
      error_status: null,
    });
    expect(hydrated.userMessageId).toBeNull();
    expect(hydrated.assistantMessageId).toBeNull();
    expect(hydrated.canRetry()).toBe(false);
  });

  it('accepts migration-v2 unauthorized rows, keeps null error kinds and rejects invalid kinds (FR-8)', () => {
    expect(TURN_STATUSES).toEqual([
      'pending',
      'answered',
      'failed',
      'manual',
      'dismissed',
    ]);
    const unavailable = new ChatTurn({
      userMessageId: 1,
      targetDate: '2026-05-15',
      errorKind: null,
    });
    expect(unavailable.errorKind).toBeNull();
    expect(unavailable.errorStatus).toBeNull();

    const hydrated = ChatTurn.fromRow({
      id: 7,
      user_message_id: 11,
      assistant_message_id: null,
      target_date: '2026-05-14',
      status: 'failed',
      error_kind: 'unauthorized',
      error_status: 401,
      created_at: '2026-05-14T10:00:00.000Z',
      updated_at: '2026-05-14T10:00:01.000Z',
    });
    expect(hydrated.id).toBe(7);
    expect(hydrated.userMessageId).toBe(11);
    expect(hydrated.assistantMessageId).toBeNull();
    expect(hydrated.targetDate).toBe('2026-05-14');
    expect(hydrated.status).toBe('failed');
    expect(hydrated.errorKind).toBe('unauthorized');
    expect(hydrated.errorStatus).toBe(401);
    expect(hydrated.isFailed()).toBe(true);
    expect(hydrated.isUnresolved()).toBe(true);
    expect(hydrated.canRetry()).toBe(true);
    expect(hydrated.createdAt).toBe('2026-05-14T10:00:00.000Z');
    expect(hydrated.updatedAt).toBe('2026-05-14T10:00:01.000Z');
    expect(Object.isFrozen(hydrated)).toBe(true);

    const error = expectCode(
      () =>
        new ChatTurn({
          userMessageId: 1,
          targetDate: '2026-05-15',
          errorKind: 'unauthorized_v2',
        }),
      'INFERENCE_INVALID_RESPONSE',
    );
    expect(error.message).toBe('Ungültiger Fehlertyp.');
  });
});

describe('FoodProposal and ProposalItem entities (FR-11)', () => {
  it('validates proposal status and hydration', () => {
    const proposal = new FoodProposal({ id: '2', turnId: '3', status: 'pending' });
    expect(proposal.id).toBe(2);
    expect(proposal.turnId).toBe(3);
    expect(proposal.isPending()).toBe(true);
    expect(proposal.isResolved()).toBe(false);
    expect(new FoodProposal({ turnId: 1, status: 'confirmed' }).isResolved()).toBe(true);
    expect(new FoodProposal({ turnId: 1, status: 'discarded' }).isResolved()).toBe(true);
    expectCode(() => new FoodProposal({ turnId: 1, status: 'other' }), 'PROPOSAL_NOT_FOUND');
    const fromRow = FoodProposal.fromRow({
      id: 5,
      turn_id: 6,
      status: 'confirmed',
      created_at: null,
      resolved_at: null,
    });
    expect(fromRow.status).toBe('confirmed');
    expect(fromRow.isResolved()).toBe(true);
  });

  it('validates proposal items and position', () => {
    const item = new ProposalItem({
      id: '1',
      proposalId: '2',
      kind: 'food',
      description: '  Haferflocken  ',
      kcal: '350',
      position: 0,
    });
    expect(item.id).toBe(1);
    expect(item.proposalId).toBe(2);
    expect(item.description).toBe('Haferflocken');
    expect(item.kcal).toBe(350);
    expect(item.position).toBe(0);
    expect(Object.isFrozen(item)).toBe(true);
    expect(new ProposalItem({ kind: 'movement', description: 'Lauf', kcal: 0, position: 2 })).toBeTruthy();
    expectCode(
      () => new ProposalItem({ kind: 'drink', description: 'x', kcal: 1 }),
      'INVALID_ENTRY_KIND',
    );
    expectCode(
      () => new ProposalItem({ kind: 'food', description: '', kcal: 1 }),
      'INVALID_DESCRIPTION',
    );
    expectCode(
      () => new ProposalItem({ kind: 'food', description: 'x'.repeat(201), kcal: 1 }),
      'INVALID_DESCRIPTION',
    );
    expectCode(
      () => new ProposalItem({ kind: 'food', description: 1, kcal: 1 }),
      'INVALID_DESCRIPTION',
    );
    expectCode(
      () => new ProposalItem({ kind: 'food', description: 'x', kcal: -1 }),
      'INVALID_KCAL',
    );
    expectCode(
      () => new ProposalItem({ kind: 'food', description: 'x', kcal: 20001 }),
      'INVALID_KCAL',
    );
    expectCode(
      () => new ProposalItem({ kind: 'food', description: 'x', kcal: 1.5 }),
      'INVALID_KCAL',
    );
    expectCode(
      () => new ProposalItem({ kind: 'food', description: 'x', kcal: 'abc' }),
      'INVALID_KCAL',
    );
    expectCode(
      () => new ProposalItem({ kind: 'food', description: 'x', kcal: null }),
      'INVALID_KCAL',
    );
    expectCode(
      () => new ProposalItem({ kind: 'food', description: 'x', kcal: 1, position: -1 }),
      'INVALID_ITEMS',
    );
    const fromRow = ProposalItem.fromRow({
      id: 3,
      proposal_id: 4,
      kind: 'movement',
      description: 'Rad',
      kcal: 200,
      position: 1,
    });
    expect(fromRow.id).toBe(3);
    expect(fromRow.proposalId).toBe(4);
    expect(fromRow.position).toBe(1);
  });
});

describe('InferenceError entity (FR-10, FR-12, NFR-8)', () => {
  it('maps every kind to a code and generic German message', () => {
    expect(CODE_BY_KIND).toEqual({
      unconfigured: 'INFERENCE_UNCONFIGURED',
      offline: 'INFERENCE_OFFLINE',
      network: 'INFERENCE_NETWORK',
      timeout: 'INFERENCE_TIMEOUT',
      http: 'INFERENCE_HTTP',
      unauthorized: 'INFERENCE_UNAUTHORIZED',
      invalid_response: 'INFERENCE_INVALID_RESPONSE',
    });
    for (const [kind, code] of Object.entries(CODE_BY_KIND)) {
      const error = new InferenceError(kind);
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('InferenceError');
      expect(error.kind).toBe(kind);
      expect(error.code).toBe(code);
      expect(error.status).toBeNull();
      expect(error.message.length).toBeGreaterThan(0);
    }
  });

  it('captures numeric status and optional message without provider payload', () => {
    const withStatus = new InferenceError('http', 503);
    expect(withStatus.status).toBe(503);
    expect(withStatus.code).toBe('INFERENCE_HTTP');
    const withOptions = new InferenceError('http', {
      status: 429,
      message: 'Zu viele Anfragen.',
      code: 'CUSTOM',
    });
    expect(withOptions.status).toBe(429);
    expect(withOptions.message).toBe('Zu viele Anfragen.');
    expect(withOptions.code).toBe('CUSTOM');
    expect(new InferenceError('http', { status: Number.NaN }).status).toBeNull();
    expect(new InferenceError('unknown-kind').code).toBe('INFERENCE_NETWORK');
  });

  it('maps unauthorized to INFERENCE_UNAUTHORIZED with the expired login message (FR-14)', () => {
    const error = new InferenceError('unauthorized', { status: 401 });
    expect(error.kind).toBe('unauthorized');
    expect(error.code).toBe('INFERENCE_UNAUTHORIZED');
    expect(error.status).toBe(401);
    expect(error.message).toBe(
      'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.',
    );
  });
});
