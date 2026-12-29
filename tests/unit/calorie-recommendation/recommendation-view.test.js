import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountCalorieRecommendationView } from '../../../src/smarter-eat/calorie-recommendation/boundary/recommendation-view.js';
import {
  allText,
  createFakeElement,
  deferred,
  findAllElements,
  findByTestId,
  installFakeDom,
} from '../../helpers/fake-dom.js';

let env;

beforeEach(() => {
  env = installFakeDom();
});

afterEach(() => {
  env.restore();
});

function mount(loadTodayRecommendation, options = {}) {
  const container = createFakeElement('div');
  const controller = mountCalorieRecommendationView(container, {
    calorieRecommendation: { loadTodayRecommendation },
    isOnline: () => true,
    ...options,
  });
  return { container, controller, loadTodayRecommendation };
}

describe('recommendation view boundary (FR-2, FR-3, NFR-1, NFR-4)', () => {
  it('mounts a polite live region and renders the LLM recommendation via DOM/textContent', async () => {
    const day = { id: 1 };
    const loadTodayRecommendation = vi.fn(async () => ({
      status: 'ready',
      text: 'Nächstes Mal bei Pizza Salami halbieren und 500 kcal sparen.',
      meal: { description: 'Pizza Salami', kcal: 1000 },
      cached: false,
    }));
    const { container, controller } = mount(loadTodayRecommendation);
    expect(container.children).toHaveLength(1);
    expect(container.children[0]).toBe(controller.element);
    expect(controller.element.className).toBe('calorie-recommendation-view');
    expect(controller.element.getAttribute('aria-live')).toBe('polite');

    await controller.refresh({ day });
    expect(loadTodayRecommendation).toHaveBeenCalledWith({ day, isOnline: true });

    const aside = findByTestId(container, 'calorie-suggestion');
    expect(aside).toBeTruthy();
    expect(aside.tagName).toBe('ASIDE');
    expect(aside.className).toBe('calorie-suggestion');
    expect(aside.getAttribute('aria-label')).toBe('Tipp zur Kalorienreduktion');
    const heading = findAllElements(aside, (node) => node.tagName === 'H4')[0];
    expect(heading.textContent).toBe('Tipp für das nächste Mal');
    const text = findByTestId(container, 'calorie-suggestion-text');
    expect(text.tagName).toBe('P');
    expect(text.textContent).toBe(
      'Nächstes Mal bei Pizza Salami halbieren und 500 kcal sparen.',
    );
  });

  it('renders nothing for disabled, no-meal, unavailable, stale, empty or rejected results without error text', async () => {
    const results = [
      { status: 'disabled' },
      { status: 'no-meal' },
      { status: 'unavailable', reason: 'offline' },
      { status: 'unavailable', reason: 'unconfigured' },
      { status: 'unavailable', reason: 'error' },
      { status: 'stale' },
      { status: 'ready', text: '' },
      { status: 'ready', text: '   ' },
      { status: 'ready', text: 42 },
    ];
    for (const result of results) {
      const loadTodayRecommendation = vi.fn(async () => result);
      const { container, controller } = mount(loadTodayRecommendation);
      await controller.refresh({ day: { id: 1 } });
      expect(findByTestId(container, 'calorie-suggestion')).toBeNull();
      expect(controller.element.children).toEqual([]);
      expect(controller.element.textContent).toBe('');
    }

    const rejecting = vi.fn(async () => {
      throw new Error('raw database/provider detail');
    });
    const { container, controller } = mount(rejecting);
    await expect(controller.refresh({ day: { id: 1 } })).resolves.toBeUndefined();
    expect(controller.element.children).toEqual([]);
    expect(controller.element.textContent).not.toContain('raw');
    expect(allText(controller.element)).not.toContain('raw');
    expect(allText(container)).not.toContain('Fehler');
    expect(allText(container)).not.toContain('raw');
  });

  it('clears a previously rendered recommendation immediately when refresh starts', async () => {
    const gate = deferred();
    const loadTodayRecommendation = vi
      .fn()
      .mockResolvedValueOnce({ status: 'ready', text: 'Alt.' })
      .mockReturnValueOnce(gate.promise);
    const { container, controller } = mount(loadTodayRecommendation);
    await controller.refresh({ day: { id: 1 } });
    expect(findByTestId(container, 'calorie-suggestion')).toBeTruthy();

    const pending = controller.refresh({ day: { id: 1 } });
    expect(findByTestId(container, 'calorie-suggestion')).toBeNull();
    expect(controller.element.children).toEqual([]);

    gate.resolve({ status: 'ready', text: 'Neu.' });
    await pending;
    expect(findByTestId(container, 'calorie-suggestion-text').textContent).toBe('Neu.');
  });

  it('ignores stale results from earlier refresh calls and only renders the latest', async () => {
    const gates = [];
    const loadTodayRecommendation = vi.fn(() => {
      const gate = deferred();
      gates.push(gate);
      return gate.promise;
    });
    const { container, controller } = mount(loadTodayRecommendation);

    const first = controller.refresh({ day: { id: 1 } });
    const second = controller.refresh({ day: { id: 1 } });
    expect(gates).toHaveLength(2);

    gates[1].resolve({ status: 'ready', text: 'Zweite.' });
    await second;
    expect(findByTestId(container, 'calorie-suggestion-text').textContent).toBe('Zweite.');

    gates[0].resolve({ status: 'ready', text: 'Erste.' });
    await first;
    expect(findByTestId(container, 'calorie-suggestion-text').textContent).toBe('Zweite.');
  });

  it('leaves the view empty when the latest refresh fails after an earlier pending success', async () => {
    const gates = [];
    const loadTodayRecommendation = vi.fn(() => {
      const gate = deferred();
      gates.push(gate);
      return gate.promise;
    });
    const { container, controller } = mount(loadTodayRecommendation);

    const first = controller.refresh({ day: { id: 1 } });
    const second = controller.refresh({ day: { id: 1 } });
    gates[1].reject(new Error('Fehler'));
    await second;
    gates[0].resolve({ status: 'ready', text: 'Veraltet.' });
    await first;
    expect(findByTestId(container, 'calorie-suggestion')).toBeNull();
  });

  it('passes isOnline on each refresh and refreshes on online/offline/config-changed events', async () => {
    const loadTodayRecommendation = vi.fn(async () => ({ status: 'disabled' }));
    let online = true;
    const isOnline = vi.fn(() => online);
    const { controller } = mount(loadTodayRecommendation, { isOnline });
    const day = { id: 7 };

    await controller.refresh({ day });
    expect(loadTodayRecommendation).toHaveBeenLastCalledWith({ day, isOnline: true });

    online = false;
    await env.window.emit('offline');
    await vi.waitFor(() => {
      expect(loadTodayRecommendation).toHaveBeenLastCalledWith({ day, isOnline: false });
    });
    expect(loadTodayRecommendation).toHaveBeenCalledTimes(2);

    online = true;
    await env.window.emit('online');
    await vi.waitFor(() => {
      expect(loadTodayRecommendation).toHaveBeenLastCalledWith({ day, isOnline: true });
    });

    await env.document.emit('smarter-eat:config-changed');
    await vi.waitFor(() => {
      expect(loadTodayRecommendation).toHaveBeenCalledTimes(4);
    });
    expect(loadTodayRecommendation).toHaveBeenLastCalledWith({ day, isOnline: true });
  });

  it('refreshes without a day before the first explicit day was supplied', async () => {
    const loadTodayRecommendation = vi.fn(async () => ({ status: 'disabled' }));
    const { controller } = mount(loadTodayRecommendation);
    await controller.refresh();
    expect(loadTodayRecommendation).toHaveBeenLastCalledWith({ day: null, isOnline: true });
    await env.window.emit('online');
    await vi.waitFor(() => {
      expect(loadTodayRecommendation).toHaveBeenLastCalledWith({ day: null, isOnline: true });
    });
  });

  it('destroy removes listeners, clears the container and ignores pending results', async () => {
    const gate = deferred();
    const loadTodayRecommendation = vi.fn(() => gate.promise);
    const { container, controller } = mount(loadTodayRecommendation);
    const pending = controller.refresh({ day: { id: 1 } });
    controller.destroy();
    expect(container.children).toEqual([]);
    expect(controller.element.children).toEqual([]);
    expect(env.window.listenerCount('online')).toBe(0);
    expect(env.window.listenerCount('offline')).toBe(0);
    expect(env.document.listenerCount('smarter-eat:config-changed')).toBe(0);

    gate.resolve({ status: 'ready', text: 'Darf nicht erscheinen.' });
    await pending;
    expect(controller.element.children).toEqual([]);

    const callsBefore = loadTodayRecommendation.mock.calls.length;
    await env.window.emit('online');
    await env.document.emit('smarter-eat:config-changed');
    await controller.refresh({ day: { id: 1 } });
    expect(loadTodayRecommendation).toHaveBeenCalledTimes(callsBefore);
  });
});
