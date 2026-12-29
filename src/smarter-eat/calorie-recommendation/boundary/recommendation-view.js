export function mountCalorieRecommendationView(
  container,
  {
    calorieRecommendation,
    isOnline = () => globalThis.navigator?.onLine !== false,
  } = {},
) {
  let disposed = false;
  let refreshToken = 0;
  let lastDay = null;

  const element = document.createElement('div');
  element.className = 'calorie-recommendation-view';
  element.setAttribute('aria-live', 'polite');
  container.replaceChildren(element);

  function renderNothing() {
    element.replaceChildren();
  }

  function renderRecommendation(text) {
    const box = document.createElement('aside');
    box.className = 'calorie-suggestion';
    box.dataset.testid = 'calorie-suggestion';
    box.setAttribute('aria-label', 'Tipp zur Kalorienreduktion');

    const heading = document.createElement('h4');
    heading.textContent = 'Tipp für das nächste Mal';

    const paragraph = document.createElement('p');
    paragraph.dataset.testid = 'calorie-suggestion-text';
    paragraph.textContent = text;

    box.append(heading, paragraph);
    element.append(box);
  }

  async function refresh({ day = null } = {}) {
    if (disposed) {
      return;
    }
    refreshToken += 1;
    const token = refreshToken;
    lastDay = day ?? null;
    renderNothing();
    try {
      const result = await calorieRecommendation.loadTodayRecommendation({
        day,
        isOnline: isOnline(),
      });
      if (disposed || token !== refreshToken) {
        return;
      }
      renderNothing();
      if (
        result?.status === 'ready' &&
        typeof result.text === 'string' &&
        result.text.trim().length > 0
      ) {
        renderRecommendation(result.text);
      }
    } catch {
      if (!disposed && token === refreshToken) {
        renderNothing();
      }
    }
  }

  const handleEnvironmentChange = () => {
    refresh({ day: lastDay });
  };

  const hasWindowEvents =
    typeof globalThis.window !== 'undefined' &&
    typeof globalThis.window.addEventListener === 'function';
  const hasDocumentEvents =
    typeof globalThis.document !== 'undefined' &&
    typeof globalThis.document.addEventListener === 'function';

  if (hasWindowEvents) {
    globalThis.window.addEventListener('online', handleEnvironmentChange);
    globalThis.window.addEventListener('offline', handleEnvironmentChange);
  }
  if (hasDocumentEvents) {
    globalThis.document.addEventListener(
      'smarter-eat:config-changed',
      handleEnvironmentChange,
    );
  }

  return {
    element,
    refresh,
    destroy() {
      disposed = true;
      refreshToken += 1;
      if (
        hasWindowEvents &&
        typeof globalThis.window.removeEventListener === 'function'
      ) {
        globalThis.window.removeEventListener('online', handleEnvironmentChange);
        globalThis.window.removeEventListener('offline', handleEnvironmentChange);
      }
      if (
        hasDocumentEvents &&
        typeof globalThis.document.removeEventListener === 'function'
      ) {
        globalThis.document.removeEventListener(
          'smarter-eat:config-changed',
          handleEnvironmentChange,
        );
      }
      renderNothing();
      container.replaceChildren();
    },
  };
}

export default mountCalorieRecommendationView;
