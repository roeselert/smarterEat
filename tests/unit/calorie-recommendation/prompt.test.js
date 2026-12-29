import { describe, expect, it } from 'vitest';
import {
  buildRecommendationMessages,
  buildRecommendationSystemPrompt,
} from '../../../src/smarter-eat/calorie-recommendation/control/prompt.js';

describe('calorie-recommendation prompt contract (FR-2, NFR-1)', () => {
  it('builds exactly one system and one meal-only user message', () => {
    const messages = buildRecommendationMessages({
      description: 'Pizza Salami',
      kcal: 1000,
    });
    expect(messages).toHaveLength(2);
    expect(messages.map((message) => message.role)).toEqual(['system', 'user']);
    expect(messages[1].content).toBe('Mahlzeit: „Pizza Salami“ (1000 kcal)');
    expect(messages[0].content).toBe(buildRecommendationSystemPrompt());
  });

  it('system prompt enforces the JSON contract, German text, limits and safety rules', () => {
    const system = buildRecommendationSystemPrompt();
    expect(system).toContain('{"recommendation":"..."}');
    expect(system).toContain('genau einem JSON-Objekt');
    expect(system).toContain('ohne Markdown');
    expect(system).toContain('1 bis 500 Zeichen');
    expect(system).toContain('Nenne die Mahlzeit');
    expect(system).toContain('1 bis 3 konkrete Portionsänderungen');
    expect(system).toContain('kcal-Ersparnis');
    expect(system).toContain('keine medizinischen Diagnosen');
    expect(system).toContain('keine Heilung');
    expect(system).toContain('keine persönlichen Daten');
    expect(system).toContain('Portionsreduktion');
  });

  it('never includes profile, chat, budget, token or extra user fields', () => {
    const messages = buildRecommendationMessages({
      description: 'Burger',
      kcal: 900,
      sex: 'male',
      ageYears: 30,
      heightCm: 180,
      weightKg: 80,
      goalOffsetKcal: -300,
      remainingKcal: 420,
      chatHistory: 'Geheimer Chat',
      budget: 1780,
      apiToken: 'hf_secret',
    });
    const serialized = JSON.stringify(messages);
    expect(serialized).not.toContain('male');
    expect(serialized).not.toContain('30');
    expect(serialized).not.toContain('180');
    expect(serialized).not.toContain('80');
    expect(serialized).not.toContain('-300');
    expect(serialized).not.toContain('420');
    expect(serialized).not.toContain('Geheimer Chat');
    expect(serialized).not.toContain('1780');
    expect(serialized).not.toContain('hf_secret');
    expect(serialized).toContain('Burger');
    expect(serialized).toContain('900 kcal');
    expect(serialized).not.toMatch(/https?:\/\//);
  });
});
