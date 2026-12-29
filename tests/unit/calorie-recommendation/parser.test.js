import { describe, expect, it } from 'vitest';
import { parseRecommendationContent } from '../../../src/smarter-eat/calorie-recommendation/control/parser.js';

function expectInvalid(content) {
  let caught;
  try {
    parseRecommendationContent(content);
  } catch (error) {
    caught = error;
  }
  expect(caught, `erwartete ungültige Antwort für ${String(content)}`).toBeTruthy();
  expect(caught.code).toBe('INVALID_RECOMMENDATION_RESPONSE');
}

describe('calorie-recommendation response parser (FR-2, NFR-2)', () => {
  it('accepts plain JSON with the single recommendation key and trims the text', () => {
    expect(
      parseRecommendationContent('{"recommendation":"  Kleinere Portion spart 250 kcal.  "}'),
    ).toBe('Kleinere Portion spart 250 kcal.');
    expect(parseRecommendationContent('{"recommendation":"x"}')).toBe('x');
    expect(parseRecommendationContent(JSON.stringify({ recommendation: 'y'.repeat(500) }))).toHaveLength(
      500,
    );
  });

  it('strips optional leading/trailing Markdown code fences', () => {
    const payload = JSON.stringify({ recommendation: 'Pizza halbieren spart 500 kcal.' });
    expect(parseRecommendationContent(`\`\`\`json\n${payload}\n\`\`\``)).toBe(
      'Pizza halbieren spart 500 kcal.',
    );
    expect(parseRecommendationContent(`\`\`\`\n${payload}\n\`\`\``)).toBe(
      'Pizza halbieren spart 500 kcal.',
    );
    expect(parseRecommendationContent(`  \`\`\`json\n  ${payload}  \n\`\`\`  `)).toBe(
      'Pizza halbieren spart 500 kcal.',
    );
  });

  it('rejects non-string, non-JSON and non-object payloads', () => {
    for (const invalid of [
      undefined,
      null,
      42,
      {},
      [],
      '',
      '   ',
      'not json',
      '{"recommendation":',
      '[]',
      'null',
      '"just text"',
      'true',
    ]) {
      expectInvalid(invalid);
    }
  });

  it('requires exactly the recommendation key', () => {
    expectInvalid('{}');
    expectInvalid('{"text":"Empfehlung"}');
    expectInvalid('{"recommendation":"Empfehlung","extra":"x"}');
    expectInvalid('{"extra":"x","recommendation":"Empfehlung"}');
    expectInvalid('{"recommendation":"Empfehlung","recommendation2":"x"}');
  });

  it('requires a non-empty string of at most 500 trimmed characters', () => {
    expectInvalid('{"recommendation":42}');
    expectInvalid('{"recommendation":null}');
    expectInvalid('{"recommendation":true}');
    expectInvalid('{"recommendation":{}}');
    expectInvalid('{"recommendation":""}');
    expectInvalid('{"recommendation":"   "}');
    expectInvalid(JSON.stringify({ recommendation: 'x'.repeat(501) }));
    const error = (() => {
      try {
        parseRecommendationContent('{"recommendation":""}');
      } catch (caught) {
        return caught;
      }
      return null;
    })();
    expect(error.message).toBe('Ungültige Empfehlungsantwort.');
  });
});
