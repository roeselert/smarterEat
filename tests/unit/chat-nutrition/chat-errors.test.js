import { describe, expect, it } from 'vitest';
import { chatErrorMessage } from '../../../src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js';

describe('chat error messages for maintenance actions (FR-2, FR-3)', () => {
  it('maps CHAT_BUSY and TURN_MESSAGE_MISSING to German messages', () => {
    expect(chatErrorMessage({ code: 'CHAT_BUSY' })).toBe(
      'Der Chat-Verlauf kann nicht gelöscht werden, solange eine KI-Anfrage läuft.',
    );
    expect(chatErrorMessage({ code: 'TURN_MESSAGE_MISSING' })).toBe(
      'Die ursprüngliche Nachricht wurde gelöscht. Dieser Durchlauf kann nicht erneut versucht werden.',
    );
    for (const code of ['CHAT_BUSY', 'TURN_MESSAGE_MISSING']) {
      const message = chatErrorMessage({ code });
      expect(message).not.toContain(code);
      expect(message).not.toContain('_');
    }
  });

  it('keeps existing fallbacks for unknown errors, strings and inference kinds', () => {
    expect(chatErrorMessage(null)).toBe(
      'Die Aktion ist fehlgeschlagen. Bitte erneut versuchen.',
    );
    expect(chatErrorMessage('Direkte Meldung')).toBe('Direkte Meldung');
    expect(chatErrorMessage({ code: 'UNKNOWN' })).toBe(
      'Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.',
    );
    expect(chatErrorMessage({ kind: 'offline' })).toContain('Du bist offline.');
    expect(chatErrorMessage({ kind: 'timeout' })).toContain('zu lange gedauert');
  });
});
