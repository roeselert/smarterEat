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

  it('FR-1/FR-3/NFR-3: maps all photo error codes to exact German messages without leaking codes', () => {
    const expected = {
      INVALID_PHOTO: 'Bitte wähle zuerst ein Foto aus.',
      PHOTO_UNSUPPORTED: 'Bitte wähle ein Foto im Format JPEG, PNG oder WebP.',
      PHOTO_TOO_LARGE: 'Das Foto ist zu groß. Bitte wähle ein Foto mit höchstens 10 MB.',
      PHOTO_READ_FAILED: 'Das Foto konnte nicht gelesen werden. Bitte wähle ein anderes Foto.',
      PHOTO_PROCESS_FAILED:
        'Das Foto konnte nicht verarbeitet werden. Bitte wähle ein anderes Foto.',
    };
    for (const [code, message] of Object.entries(expected)) {
      expect(chatErrorMessage({ code })).toBe(message);
      expect(chatErrorMessage({ code })).not.toContain(code);
      expect(chatErrorMessage({ code })).not.toContain('_');
      expect(chatErrorMessage({ code })).not.toMatch(/PHOTO|INVALID/);
    }
    expect(chatErrorMessage({ code: 'INVALID_MESSAGE' })).toBe(
      'Bitte gib eine Nachricht mit 1 bis 2000 Zeichen ein.',
    );
    for (const code of ['INFERENCE_UNCONFIGURED', 'INFERENCE_OFFLINE']) {
      expect(chatErrorMessage({ code })).toContain(
        code === 'INFERENCE_OFFLINE' ? 'Du bist offline.' : 'Die KI ist nicht konfiguriert.',
      );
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
