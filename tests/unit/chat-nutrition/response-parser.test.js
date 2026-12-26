import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseModelContent,
  validateModelResponse,
} from '../../../src/smarter-eat/chat-nutrition/control/response-parser.js';
import { InferenceError } from '../../../src/smarter-eat/chat-nutrition/entity/inference-error.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, '..', '..', 'fixtures', 'ai');
function fixture(name) {
  return fs.readFileSync(path.join(fixturesDir, name), 'utf8');
}

function expectInvalid(fn) {
  let caught;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(InferenceError);
  expect(caught.kind).toBe('invalid_response');
  expect(caught.code).toBe('INFERENCE_INVALID_RESPONSE');
  return caught;
}

const VALID_CLARIFICATION = {
  kind: 'clarification',
  message: 'Wie viel hast du gegessen?',
  items: [],
};

const VALID_PROPOSAL = {
  kind: 'proposal',
  message: 'Zusammenfassung',
  items: [
    { kind: 'food', description: 'Apfel', kcal: 80 },
    { kind: 'movement', description: 'Laufen', kcal: 300 },
  ],
};

describe('response-parser (FR-10)', () => {
  it('parses valid clarification and proposal fixtures', () => {
    expect(parseModelContent(fixture('clarification.json'))).toEqual({
      kind: 'clarification',
      message: expect.any(String),
      items: [],
    });
    const proposal = parseModelContent(fixture('proposal.json'));
    expect(proposal.kind).toBe('proposal');
    expect(proposal.items).toHaveLength(2);
    expect(proposal.items[0]).toEqual({
      kind: 'food',
      description: 'Haferflocken mit Milch',
      kcal: 350,
    });
    expect(proposal.items[1].kind).toBe('movement');
  });

  it('allows omitted items for clarification and trims message/description', () => {
    const parsed = parseModelContent(JSON.stringify({ kind: 'clarification', message: '  Frage?  ' }));
    expect(parsed).toEqual({ kind: 'clarification', message: 'Frage?', items: [] });
    const proposal = parseModelContent(
      JSON.stringify({
        kind: 'proposal',
        message: '  Kurz  ',
        items: [{ kind: 'food', description: '  Apfel  ', kcal: 0 }],
      }),
    );
    expect(proposal.message).toBe('Kurz');
    expect(proposal.items[0]).toEqual({ kind: 'food', description: 'Apfel', kcal: 0 });
  });

  it('strips optional Markdown code fences', () => {
    const fenced = `\`\`\`json\n${JSON.stringify(VALID_CLARIFICATION)}\n\`\`\``;
    expect(parseModelContent(fenced)).toEqual(VALID_CLARIFICATION);
    const plainFence = `\`\`\`\n${JSON.stringify(VALID_PROPOSAL)}\n\`\`\``;
    expect(parseModelContent(plainFence)).toEqual(VALID_PROPOSAL);
    const noNewline = `\`\`\`json ${JSON.stringify(VALID_CLARIFICATION)} \`\`\``;
    // JSON parse with leading/trailing punctuation inside fence still valid after stripping fence marker
    expect(() => parseModelContent(noNewline)).not.toThrow();
  });

  it('rejects malformed JSON and non-string content without leaking raw content', () => {
    const error = expectInvalid(() => parseModelContent(fixture('malformed.json')));
    expect(error.message).not.toContain('Kaputte Antwort');
    expectInvalid(() => parseModelContent('not json at all'));
    expectInvalid(() => parseModelContent(''));
    expectInvalid(() => parseModelContent(null));
    expectInvalid(() => parseModelContent(123));
    expectInvalid(() => parseModelContent('[]'));
    expectInvalid(() => parseModelContent('null'));
    expectInvalid(() => parseModelContent('"text"'));
  });

  it('rejects missing or invalid top-level fields and extra keys', () => {
    expectInvalid(() => parseModelContent(fixture('empty.json')));
    expectInvalid(() => parseModelContent(JSON.stringify({ message: 'x' })));
    expectInvalid(() => parseModelContent(JSON.stringify({ kind: 'other', message: 'x' })));
    expectInvalid(() => parseModelContent(JSON.stringify({ kind: 'proposal', message: 'x' })));
    expectInvalid(() => parseModelContent(JSON.stringify({ ...VALID_CLARIFICATION, extra: true })));
    expectInvalid(() => parseModelContent(JSON.stringify({ ...VALID_CLARIFICATION, message: '' })));
    expectInvalid(() => parseModelContent(JSON.stringify({ ...VALID_CLARIFICATION, message: '   ' })));
    expectInvalid(() =>
      parseModelContent(JSON.stringify({ ...VALID_CLARIFICATION, message: 'x'.repeat(1001) })),
    );
    expectInvalid(() => parseModelContent(JSON.stringify({ ...VALID_CLARIFICATION, message: 5 })));
    expectInvalid(() =>
      parseModelContent(JSON.stringify({ ...VALID_CLARIFICATION, items: [{ kind: 'food', description: 'x', kcal: 1 }] })),
    );
    expectInvalid(() => parseModelContent(JSON.stringify({ ...VALID_CLARIFICATION, items: null })));
    expectInvalid(() => parseModelContent(JSON.stringify({ ...VALID_CLARIFICATION, items: 'x' })));
    expect(parseModelContent(JSON.stringify({ kind: 'clarification', message: 'x'.repeat(1000) }))).toBeTruthy();
  });

  it('enforces proposal item count boundaries 1..50', () => {
    expectInvalid(() =>
      parseModelContent(JSON.stringify({ kind: 'proposal', message: 'x', items: [] })),
    );
    expectInvalid(() => parseModelContent(JSON.stringify({ kind: 'proposal', message: 'x', items: {} })));
    expectInvalid(() => parseModelContent(fixture('too-many-items.json')));
    const items = Array.from({ length: 50 }, (_, index) => ({
      kind: 'food',
      description: `Eintrag ${index}`,
      kcal: index,
    }));
    expect(
      parseModelContent(JSON.stringify({ kind: 'proposal', message: 'x', items })).items,
    ).toHaveLength(50);
  });

  it('rejects invalid proposal items and extra item keys', () => {
    const wrap = (item) =>
      JSON.stringify({ kind: 'proposal', message: 'x', items: [item] });
    expectInvalid(() => parseModelContent(wrap({ description: 'x', kcal: 1 })));
    expectInvalid(() => parseModelContent(wrap({ kind: 'drink', description: 'x', kcal: 1 })));
    expectInvalid(() => parseModelContent(wrap({ kind: 'food', description: '', kcal: 1 })));
    expectInvalid(() =>
      parseModelContent(wrap({ kind: 'food', description: '   ', kcal: 1 })),
    );
    expectInvalid(() =>
      parseModelContent(wrap({ kind: 'food', description: 'x'.repeat(201), kcal: 1 })),
    );
    expectInvalid(() => parseModelContent(wrap({ kind: 'food', description: 3, kcal: 1 })));
    expectInvalid(() => parseModelContent(wrap({ kind: 'food', description: 'x', kcal: -1 })));
    expectInvalid(() => parseModelContent(wrap({ kind: 'food', description: 'x', kcal: 20001 })));
    expectInvalid(() => parseModelContent(wrap({ kind: 'food', description: 'x', kcal: 1.5 })));
    expectInvalid(() => parseModelContent(wrap({ kind: 'food', description: 'x', kcal: '100' })));
    expectInvalid(() => parseModelContent(wrap({ kind: 'food', description: 'x', kcal: null })));
    expectInvalid(() =>
      parseModelContent(wrap({ kind: 'food', description: 'x', kcal: 1, extra: 'no' })),
    );
    expectInvalid(() => parseModelContent(wrap(null)));
    expectInvalid(() => parseModelContent(wrap('food')));

    expect(
      parseModelContent(wrap({ kind: 'food', description: 'a'.repeat(200), kcal: 20000 })),
    ).toBeTruthy();
    expect(
      parseModelContent(wrap({ kind: 'movement', description: 'Lauf', kcal: 0 })),
    ).toBeTruthy();
  });

  it('validateModelResponse accepts objects or strings', () => {
    expect(validateModelResponse(VALID_CLARIFICATION)).toEqual(VALID_CLARIFICATION);
    expect(validateModelResponse(JSON.stringify(VALID_PROPOSAL))).toEqual(VALID_PROPOSAL);
    expectInvalid(() => validateModelResponse({ kind: 'proposal', message: 'x', items: [] }));
    expectInvalid(() => validateModelResponse(null));
    expectInvalid(() => validateModelResponse([]));
  });
});
