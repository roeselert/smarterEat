import { describe, expect, it } from 'vitest';
import { entryErrorMessage } from '../../../src/smarter-eat/daily-log/boundary/entry-form.js';

describe('entry-form German error mapping (FR-3, NFR-3)', () => {
  it('maps copy errors and existing validation codes to German messages', () => {
    expect(entryErrorMessage({ code: 'INVALID_DATE' })).toBe(
      'Bitte wähle ein gültiges Datum.',
    );
    expect(entryErrorMessage({ code: 'FUTURE_DATE' })).toBe(
      'Zukünftige Tage können nicht bearbeitet werden.',
    );
    expect(entryErrorMessage({ code: 'COPY_SOURCE_NOT_PAST' })).toBe(
      'Nur Einträge vergangener Tage können nach heute übernommen werden.',
    );
    expect(entryErrorMessage({ code: 'NO_ENTRIES_TO_COPY' })).toBe(
      'Für diesen Tag gibt es keine Einträge zum Übernehmen.',
    );
    expect(entryErrorMessage({ code: 'PROFILE_REQUIRED' })).toBe(
      'Bitte lege zuerst dein Profil an.',
    );
    expect(entryErrorMessage(new Error('unerwartet'))).toBe(
      'Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.',
    );
    expect(entryErrorMessage(null)).toBe(
      'Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.',
    );
  });
});
