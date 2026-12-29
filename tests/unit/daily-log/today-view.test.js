import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountTodayView } from '../../../src/smarter-eat/daily-log/boundary/today-view.js';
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

function makeDay({
  id = 1,
  dateKey = '2026-05-15',
  foodEntries = [],
  movementEntries = [],
} = {}) {
  return {
    id,
    dateKey,
    foodEntries,
    movementEntries,
    goalOffsetKcal: null,
    snapshot: { restingEnergyKcal: 1780 },
    intakeKcal: () => foodEntries.reduce((sum, entry) => sum + entry.kcal, 0),
    movementKcal: () => movementEntries.reduce((sum, entry) => sum + entry.kcal, 0),
    expenditureKcal: () => 1780 + movementEntries.reduce((sum, entry) => sum + entry.kcal, 0),
    effectiveBudgetKcal: () => 1780 + movementEntries.reduce((sum, entry) => sum + entry.kcal, 0),
    remainingKcal: () => 0,
    trafficLight: () => 'green',
  };
}

describe('today-view recommendation integration (FR-2, FR-6, NFR-2, NFR-5)', () => {
  it('mounts the injected recommendation view, calls refresh with the day non-blockingly and renders metrics immediately', async () => {
    const day = makeDay();
    const dayLog = { getToday: vi.fn(async () => day) };
    const recommendationGate = deferred();
    const recommendationController = {
      refresh: vi.fn(() => recommendationGate.promise),
      destroy: vi.fn(),
    };
    const mountRecommendation = vi.fn(() => recommendationController);
    const container = createFakeElement('div');

    const view = mountTodayView(container, { dayLog, mountRecommendation });
    await view.ready;

    expect(mountRecommendation).toHaveBeenCalledTimes(1);
    expect(mountRecommendation.mock.calls[0][0].className).toBe(
      'calorie-recommendation-host',
    );
    expect(mountRecommendation.mock.calls[0][1]).toEqual({});
    expect(recommendationController.refresh).toHaveBeenCalledWith({ day });
    expect(findByTestId(container, 'today-date').textContent).toBe('15.05.2026');
    expect(findByTestId(container, 'intake').textContent).toBe('0 kcal');
    expect(allText(findByTestId(container, 'traffic-light'))).toBe('Grün');

    // The refresh promise is still pending, yet Today has already rendered.
    recommendationGate.resolve({ status: 'ready', text: 'Empfehlung' });
    await recommendationGate.promise;
  });

  it('refreshes the recommendation again after subsequent day refreshes', async () => {
    const firstDay = makeDay({ id: 1 });
    const secondDay = makeDay({
      id: 1,
      foodEntries: [{ id: 5, description: 'Pizza', kcal: 1000, source: 'manual' }],
    });
    const dayLog = {
      getToday: vi.fn().mockResolvedValueOnce(firstDay).mockResolvedValueOnce(secondDay),
    };
    const recommendationController = {
      refresh: vi.fn(async () => ({ status: 'ready', text: 'Tipp' })),
      destroy: vi.fn(),
    };
    const container = createFakeElement('div');
    const view = mountTodayView(container, {
      dayLog,
      mountRecommendation: vi.fn(() => recommendationController),
    });
    await view.ready;
    expect(recommendationController.refresh).toHaveBeenCalledTimes(1);

    await view.refresh();
    expect(recommendationController.refresh).toHaveBeenCalledTimes(2);
    expect(recommendationController.refresh).toHaveBeenLastCalledWith({ day: secondDay });
    expect(findByTestId(container, 'intake').textContent).toBe('1000 kcal');
  });

  it('catches a synchronous mount error silently and leaves the recommendation host empty without an error box', async () => {
    const day = makeDay();
    const dayLog = { getToday: vi.fn(async () => day) };
    const container = createFakeElement('div');
    const view = mountTodayView(container, {
      dayLog,
      mountRecommendation: vi.fn(() => {
        throw new Error('mount failed');
      }),
    });
    await view.ready;
    const host = findAllElements(
      container,
      (node) => node.className === 'calorie-recommendation-host',
    )[0];
    expect(host).toBeTruthy();
    expect(host.children).toEqual([]);
    expect(findByTestId(container, 'today-error').textContent).toBe('');
    expect(findByTestId(container, 'intake').textContent).toBe('0 kcal');
  });

  it('does not mount recommendation while the profile gate is shown and destroys the controller on destroy', async () => {
    const mountRecommendation = vi.fn();
    const container = createFakeElement('div');
    const gated = mountTodayView(container, {
      dayLog: {
        getToday: vi.fn(async () => {
          throw Object.assign(new Error('profile'), { code: 'PROFILE_REQUIRED' });
        }),
      },
      mountRecommendation,
      onProfileRequired: vi.fn(),
    });
    await gated.ready;
    expect(mountRecommendation).not.toHaveBeenCalled();
    expect(findByTestId(container, 'profile-gate').hidden).toBe(false);
    gated.destroy();

    const recommendationController = {
      refresh: vi.fn(async () => ({ status: 'disabled' })),
      destroy: vi.fn(),
    };
    const container2 = createFakeElement('div');
    const view = mountTodayView(container2, {
      dayLog: { getToday: vi.fn(async () => makeDay()) },
      mountRecommendation: vi.fn(() => recommendationController),
    });
    await view.ready;
    view.destroy();
    expect(recommendationController.destroy).toHaveBeenCalledTimes(1);
    expect(container2.children).toEqual([]);
    expect(env.document.listenerCount('visibilitychange')).toBe(0);
  });

  it('refreshes Today and the recommendation on visible visibilitychange only', async () => {
    const day = makeDay();
    const dayLog = { getToday: vi.fn(async () => day) };
    const recommendationController = {
      refresh: vi.fn(async () => ({ status: 'disabled' })),
      destroy: vi.fn(),
    };
    const container = createFakeElement('div');
    const view = mountTodayView(container, {
      dayLog,
      mountRecommendation: vi.fn(() => recommendationController),
    });
    await view.ready;
    expect(dayLog.getToday).toHaveBeenCalledTimes(1);
    expect(recommendationController.refresh).toHaveBeenCalledTimes(1);

    env.document.visibilityState = 'hidden';
    await env.document.emit('visibilitychange');
    await Promise.resolve();
    expect(dayLog.getToday).toHaveBeenCalledTimes(1);

    env.document.visibilityState = 'visible';
    await env.document.emit('visibilitychange');
    await vi.waitFor(() => {
      expect(dayLog.getToday).toHaveBeenCalledTimes(2);
    });
    expect(recommendationController.refresh).toHaveBeenCalledTimes(2);
    expect(recommendationController.refresh).toHaveBeenLastCalledWith({ day });
  });

  it('ignores recommendation refresh rejections so Today stays usable', async () => {
    const day = makeDay();
    const recommendationController = {
      refresh: vi.fn(() => Promise.reject(new Error('LLM failure'))),
      destroy: vi.fn(),
    };
    const container = createFakeElement('div');
    const view = mountTodayView(container, {
      dayLog: { getToday: vi.fn(async () => day) },
      mountRecommendation: vi.fn(() => recommendationController),
    });
    await view.ready;
    await Promise.resolve();
    await Promise.resolve();
    expect(findByTestId(container, 'today-error').textContent).toBe('');
    expect(findByTestId(container, 'today-date').textContent).toBe('15.05.2026');
  });
});
