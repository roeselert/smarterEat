import { InferenceError } from '../entity/inference-error.js';

function isConfigured(config) {
  if (!config) {
    return false;
  }
  if (typeof config.isConfigured === 'function') {
    return config.isConfigured();
  }
  return (
    typeof config.baseUrl === 'string' &&
    config.baseUrl.length > 0 &&
    typeof config.apiToken === 'string' &&
    config.apiToken.length > 0 &&
    typeof config.model === 'string' &&
    config.model.length > 0
  );
}

function resolveUrl(config) {
  if (typeof config.chatCompletionsUrl === 'function') {
    return config.chatCompletionsUrl();
  }
  return `${String(config.baseUrl).replace(/\/+$/, '')}/chat/completions`;
}

export function createInferenceClient({ fetchImpl = null, timeoutMs = 30000 } = {}) {
  const fetchFn = fetchImpl ?? ((...args) => globalThis.fetch(...args));

  async function sendChatCompletion({ config, messages, isOnline } = {}) {
    const online =
      isOnline === undefined
        ? globalThis.navigator?.onLine !== false
        : isOnline !== false;
    if (!online) {
      throw new InferenceError('offline');
    }
    if (!isConfigured(config)) {
      throw new InferenceError('unconfigured');
    }

    const url = resolveUrl(config);
    const controller = new AbortController();
    let timerId = null;
    let timedOut = false;
    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new InferenceError('timeout'));
      }, timeoutMs);
    });

    const fetchPromise = Promise.resolve()
      .then(() =>
        fetchFn(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiToken}`,
          },
          body: JSON.stringify({
            model: config.model,
            messages,
            stream: false,
          }),
          signal: controller.signal,
        }),
      )
      .catch(() => {
        if (timedOut) {
          throw new InferenceError('timeout');
        }
        throw new InferenceError('network');
      });

    try {
      const response = await Promise.race([fetchPromise, timeoutPromise]);
      if (!response || !response.ok) {
        throw new InferenceError('http', { status: response?.status ?? null });
      }
      let data;
      try {
        data = await Promise.race([response.json(), timeoutPromise]);
      } catch (error) {
        if (error instanceof InferenceError) {
          throw error;
        }
        throw new InferenceError('invalid_response');
      }
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.trim().length === 0) {
        throw new InferenceError('invalid_response');
      }
      return content;
    } catch (error) {
      if (error instanceof InferenceError) {
        throw error;
      }
      if (timedOut) {
        throw new InferenceError('timeout');
      }
      throw new InferenceError('network');
    } finally {
      clearTimeout(timerId);
    }
  }

  return {
    sendChatCompletion,
    request: sendChatCompletion,
    chatCompletion: sendChatCompletion,
    completeChat: sendChatCompletion,
  };
}

export default createInferenceClient;
