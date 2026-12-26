import { describe, expect, it } from 'vitest';
import {
  buildMessages,
  buildSystemPrompt,
} from '../../../src/smarter-eat/chat-nutrition/control/prompt.js';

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
