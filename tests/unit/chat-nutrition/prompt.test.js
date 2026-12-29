import { describe, expect, it } from 'vitest';
import {
  buildMessages,
  buildPhotoMessages,
  buildSystemPrompt,
} from '../../../src/smarter-eat/chat-nutrition/control/prompt.js';

const PHOTO_DATA_URL = 'data:image/jpeg;base64,QUJDRA==';
const PHOTO_INSTRUCTION = 'Bitte schätze die Mahlzeit auf diesem Foto.';

describe('prompt contract (FR-10)', () => {
  it('builds a German system prompt with strict JSON schema instructions', () => {
    const prompt = buildSystemPrompt();
    expect(typeof prompt).toBe('string');
    expect(prompt).toContain('JSON');
    expect(prompt).toContain('clarification');
    expect(prompt).toContain('proposal');
    expect(prompt).toContain('food');
    expect(prompt).toContain('movement');
    expect(prompt).toContain('kcal');
    expect(prompt).toContain('Rückfrage');
    expect(prompt).not.toContain('system');
    // FR-2: photo handling instruction is added without changing the JSON contract.
    expect(prompt).toContain(
      '- Wenn ein Foto beigefügt ist, schätze die abgebildete Mahlzeit und beschreibe sie auf Deutsch.',
    );
  });

  it('prepends the system prompt and keeps only the last 20 valid messages', () => {
    const persisted = [];
    for (let index = 0; index < 25; index += 1) {
      persisted.push({
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: `Nachricht ${index}`,
      });
    }
    const messages = buildMessages(persisted);
    expect(messages).toHaveLength(21);
    expect(messages[0]).toEqual({ role: 'system', content: buildSystemPrompt() });
    expect(messages[1]).toEqual({ role: 'assistant', content: 'Nachricht 5' });
    expect(messages[20]).toEqual({ role: 'user', content: 'Nachricht 24' });
  });

  it('handles empty, non-array and invalid-role input safely', () => {
    expect(buildMessages()).toEqual([{ role: 'system', content: buildSystemPrompt() }]);
    expect(buildMessages([])).toEqual([{ role: 'system', content: buildSystemPrompt() }]);
    expect(buildMessages('not-an-array')).toEqual([
      { role: 'system', content: buildSystemPrompt() },
    ]);
    const messages = buildMessages([
      null,
      { role: 'system', content: 'ignored' },
      { role: 'user', content: 'Hallo' },
      { role: 'tool', content: 'ignored' },
      { role: 'assistant', content: 42 },
      undefined,
    ]);
    expect(messages).toEqual([
      { role: 'system', content: buildSystemPrompt() },
      { role: 'user', content: 'Hallo' },
      { role: 'assistant', content: '42' },
    ]);
  });
});

describe('buildPhotoMessages multimodal contract (FR-2, NFR-2)', () => {
  it('prepends the system prompt and last 20 valid history messages, then the multimodal photo message', () => {
    const persisted = [];
    for (let index = 0; index < 25; index += 1) {
      persisted.push({
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: `Nachricht ${index}`,
      });
    }
    const snapshot = JSON.stringify(persisted);
    const messages = buildPhotoMessages(persisted, {
      photoDataUrl: PHOTO_DATA_URL,
      caption: '  Mein Mittagessen  ',
    });

    expect(messages).toHaveLength(22);
    expect(messages[0]).toEqual({ role: 'system', content: buildSystemPrompt() });
    expect(messages[1]).toEqual({ role: 'assistant', content: 'Nachricht 5' });
    expect(messages[20]).toEqual({ role: 'user', content: 'Nachricht 24' });
    expect(messages[21]).toEqual({
      role: 'user',
      content: [
        {
          type: 'text',
          text: `${PHOTO_INSTRUCTION} Zusätzliche Beschreibung des Nutzers: Mein Mittagessen`,
        },
        { type: 'image_url', image_url: { url: PHOTO_DATA_URL } },
      ],
    });
    // The persisted messages and current photo message are not duplicated.
    expect(messages.filter((message) => message.content === 'Nachricht 24')).toHaveLength(1);
    // Input array/objects are not mutated.
    expect(JSON.stringify(persisted)).toBe(snapshot);
  });

  it('omits the caption suffix when the caption is empty or whitespace', () => {
    for (const caption of [undefined, '', '   ']) {
      const messages = buildPhotoMessages([], { photoDataUrl: PHOTO_DATA_URL, caption });
      expect(messages).toEqual([
        { role: 'system', content: buildSystemPrompt() },
        {
          role: 'user',
          content: [
            { type: 'text', text: PHOTO_INSTRUCTION },
            { type: 'image_url', image_url: { url: PHOTO_DATA_URL } },
          ],
        },
      ]);
    }
  });

  it('handles missing, non-array and invalid-role history safely', () => {
    for (const invalidHistory of [undefined, null, 'not-an-array', { role: 'user' }]) {
      const messages = buildPhotoMessages(invalidHistory, {
        photoDataUrl: PHOTO_DATA_URL,
      });
      expect(messages).toEqual([
        { role: 'system', content: buildSystemPrompt() },
        {
          role: 'user',
          content: [
            { type: 'text', text: PHOTO_INSTRUCTION },
            { type: 'image_url', image_url: { url: PHOTO_DATA_URL } },
          ],
        },
      ]);
    }
    const messages = buildPhotoMessages(
      [
        null,
        { role: 'system', content: 'ignored' },
        { role: 'user', content: 'Hallo' },
        { role: 'tool', content: 'ignored' },
        { role: 'assistant', content: 42 },
      ],
      { photoDataUrl: PHOTO_DATA_URL, caption: 'Notiz' },
    );
    expect(messages.slice(1, 4)).toEqual([
      { role: 'user', content: 'Hallo' },
      { role: 'assistant', content: '42' },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: `${PHOTO_INSTRUCTION} Zusätzliche Beschreibung des Nutzers: Notiz`,
          },
          { type: 'image_url', image_url: { url: PHOTO_DATA_URL } },
        ],
      },
    ]);
  });
});
