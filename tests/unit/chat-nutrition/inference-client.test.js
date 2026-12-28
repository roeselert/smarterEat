import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInferenceClient } from '../../../src/smarter-eat/chat-nutrition/boundary/inference-client.js';
import { InferenceError } from '../../../src/smarter-eat/chat-nutrition/entity/inference-error.js';
import { InferenceConfig } from '../../../src/smarter-eat/inference-settings/entity/inference-config.js';

const FIXED_URL = 'https://router.huggingface.co/v1/chat/completions';
const ACCESS_TOKEN = 'hf_session_token_xyz';
const CONFIG = new InferenceConfig({ model: 'test-model' });
const MESSAGES = [
  { role: 'system', content: 'system prompt' },
  { role: 'user', content: 'Ich hatte einen Apfel.' },
];

function jsonResponse(payload, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => payload,
  };
}

function envelope(content) {
  return { choices: [{ message: { role: 'assistant', content } }] };
}

async function captureError(promise) {
  return promise.then(
    () => null,
    (caught) => caught,
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('inference-client (FR-12, FR-14, NFR-1, NFR-8)', () => {
  it('sends the fixed URL POST with session bearer token, model, messages and stream:false', async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, options });
      return jsonResponse(envelope('{"kind":"clarification","message":"Wie viel?","items":[]}'));
    };
    const client = createInferenceClient({ fetchImpl });
    const content = await client.sendChatCompletion({
      config: CONFIG,
      messages: MESSAGES,
      isOnline: true,
      accessToken: ACCESS_TOKEN,
    });
    expect(content).toBe('{"kind":"clarification","message":"Wie viel?","items":[]}');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(FIXED_URL);
    expect(calls[0].url).not.toContain(ACCESS_TOKEN);
    expect(calls[0].options.method).toBe('POST');
    expect(calls[0].options.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ACCESS_TOKEN}`,
    });
    expect(calls[0].options.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(calls[0].options.body)).toEqual({
      model: 'test-model',
      messages: MESSAGES,
      stream: false,
    });
    expect(calls[0].options.body).not.toContain(ACCESS_TOKEN);
  });

  it('supports request/chatCompletion/completeChat aliases with the same contract', async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, options });
      return jsonResponse(envelope('ok'));
    };
    const client = createInferenceClient({ fetchImpl });
    const payload = {
      config: CONFIG,
      messages: MESSAGES,
      isOnline: true,
      accessToken: ACCESS_TOKEN,
    };
    expect(await client.request(payload)).toBe('ok');
    expect(await client.chatCompletion(payload)).toBe('ok');
    expect(await client.completeChat(payload)).toBe('ok');
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call.url).toBe(FIXED_URL);
      expect(call.options.headers.Authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
    }
  });

  it('requires a non-empty session access token before calling fetch (FR-12/FR-14)', async () => {
    let calls = 0;
    const client = createInferenceClient({
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse(envelope('ok'));
      },
    });
    for (const accessToken of [undefined, null, '', '   ', 42]) {
      const error = await captureError(
        client.sendChatCompletion({ config: CONFIG, messages: MESSAGES, isOnline: true, accessToken }),
      );
      expect(error).toBeInstanceOf(InferenceError);
      expect(error.kind).toBe('unauthorized');
      expect(error.code).toBe('INFERENCE_UNAUTHORIZED');
      expect(error.status).toBeNull();
      expect(error.message).toBe('Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.');
    }
    expect(calls).toBe(0);
  });

  it('maps HTTP 401 to unauthorized with status 401 and does not leak provider payload or token', async () => {
    const fetchImpl = async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: 'SENSITIVE_PROVIDER_BODY ' + ACCESS_TOKEN }),
    });
    const client = createInferenceClient({ fetchImpl });
    const error = await captureError(
      client.sendChatCompletion({
        config: CONFIG,
        messages: MESSAGES,
        isOnline: true,
        accessToken: ACCESS_TOKEN,
      }),
    );
    expect(error).toBeInstanceOf(InferenceError);
    expect(error.kind).toBe('unauthorized');
    expect(error.status).toBe(401);
    expect(error.code).toBe('INFERENCE_UNAUTHORIZED');
    expect(error.message).toBe('Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.');
    expect(error.message).not.toContain('SENSITIVE_PROVIDER_BODY');
    expect(error.message).not.toContain(ACCESS_TOKEN);
  });

  it('maps HTTP 403 and other non-2xx to generic http errors with status and no token leak', async () => {
    for (const status of [403, 429, 500, 503]) {
      const fetchImpl = async () => ({
        ok: false,
        status,
        json: async () => ({ error: `SENSITIVE_PROVIDER_BODY ${ACCESS_TOKEN}` }),
      });
      const client = createInferenceClient({ fetchImpl });
      const error = await captureError(
        client.sendChatCompletion({
          config: CONFIG,
          messages: MESSAGES,
          isOnline: true,
          accessToken: ACCESS_TOKEN,
        }),
      );
      expect(error).toBeInstanceOf(InferenceError);
      expect(error.kind).toBe('http');
      expect(error.status).toBe(status);
      expect(error.code).toBe('INFERENCE_HTTP');
      expect(error.message).not.toContain('SENSITIVE_PROVIDER_BODY');
      expect(error.message).not.toContain(ACCESS_TOKEN);
    }
  });

  it('maps fetch failures to network errors without leaking internals or token', async () => {
    const fetchImpl = async () => {
      throw new Error(`boom ${ACCESS_TOKEN} network stack`);
    };
    const client = createInferenceClient({ fetchImpl });
    const error = await captureError(
      client.sendChatCompletion({
        config: CONFIG,
        messages: MESSAGES,
        isOnline: true,
        accessToken: ACCESS_TOKEN,
      }),
    );
    expect(error).toBeInstanceOf(InferenceError);
    expect(error.kind).toBe('network');
    expect(error.code).toBe('INFERENCE_NETWORK');
    expect(error.message).not.toContain(ACCESS_TOKEN);
    expect(error.message).not.toContain('boom');
  });

  it('rejects offline requests without calling fetch', async () => {
    let calls = 0;
    const client = createInferenceClient({
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse(envelope('ok'));
      },
    });
    const error = await captureError(
      client.sendChatCompletion({
        config: CONFIG,
        messages: MESSAGES,
        isOnline: false,
        accessToken: ACCESS_TOKEN,
      }),
    );
    expect(error).toBeInstanceOf(InferenceError);
    expect(error.kind).toBe('offline');
    expect(error.code).toBe('INFERENCE_OFFLINE');
    expect(calls).toBe(0);
  });

  it('detects navigator.onLine === false when isOnline is omitted', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
      writable: true,
    });
    let calls = 0;
    try {
      const client = createInferenceClient({
        fetchImpl: async () => {
          calls += 1;
          return jsonResponse(envelope('ok'));
        },
      });
      const error = await captureError(
        client.sendChatCompletion({
          config: CONFIG,
          messages: MESSAGES,
          accessToken: ACCESS_TOKEN,
        }),
      );
      expect(error.kind).toBe('offline');
      expect(calls).toBe(0);
    } finally {
      if (original) {
        Object.defineProperty(globalThis, 'navigator', original);
      } else {
        delete globalThis.navigator;
      }
    }
  });

  it('rejects unconfigured configs without calling fetch', async () => {
    let calls = 0;
    const client = createInferenceClient({
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse(envelope('ok'));
      },
    });
    const unconfigured = new InferenceConfig({ model: '' });
    for (const config of [unconfigured, null]) {
      const error = await captureError(
        client.sendChatCompletion({
          config,
          messages: MESSAGES,
          isOnline: true,
          accessToken: ACCESS_TOKEN,
        }),
      );
      expect(error).toBeInstanceOf(InferenceError);
      expect(error.kind).toBe('unconfigured');
      expect(error.code).toBe('INFERENCE_UNCONFIGURED');
    }
    expect(calls).toBe(0);
  });

  it('maps malformed response envelopes to invalid_response', async () => {
    const cases = [
      jsonResponse(null),
      jsonResponse({}),
      jsonResponse({ choices: [] }),
      jsonResponse({ choices: [{}] }),
      jsonResponse({ choices: [{ message: {} }] }),
      jsonResponse({ choices: [{ message: { content: null } }] }),
      jsonResponse({ choices: [{ message: { content: 42 } }] }),
      jsonResponse({ choices: [{ message: { content: '   ' } }] }),
      { ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } },
    ];
    for (const response of cases) {
      const client = createInferenceClient({ fetchImpl: async () => response });
      const error = await captureError(
        client.sendChatCompletion({
          config: CONFIG,
          messages: MESSAGES,
          isOnline: true,
          accessToken: ACCESS_TOKEN,
        }),
      );
      expect(error, JSON.stringify(response)).toBeInstanceOf(InferenceError);
      expect(error.kind).toBe('invalid_response');
      expect(error.code).toBe('INFERENCE_INVALID_RESPONSE');
    }
  });

  it('times out after exactly 30,000 ms and aborts the request (FR-12/NFR-3)', async () => {
    vi.useFakeTimers();
    let signalSeen = null;
    const fetchImpl = (url, options) => {
      signalSeen = options.signal;
      return new Promise(() => {});
    };
    const client = createInferenceClient({ fetchImpl, timeoutMs: 30000 });
    let settled = false;
    const resultPromise = client
      .sendChatCompletion({
        config: CONFIG,
        messages: MESSAGES,
        isOnline: true,
        accessToken: ACCESS_TOKEN,
      })
      .then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
    resultPromise.then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(29999);
    expect(settled).toBe(false);
    expect(signalSeen.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const outcome = await resultPromise;
    expect(settled).toBe(true);
    expect(outcome.error).toBeInstanceOf(InferenceError);
    expect(outcome.error.kind).toBe('timeout');
    expect(outcome.error.code).toBe('INFERENCE_TIMEOUT');
    expect(signalSeen.aborted).toBe(true);
  });

  it('times out while parsing a stalled response body', async () => {
    vi.useFakeTimers();
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      json: () => new Promise(() => {}),
    });
    const client = createInferenceClient({ fetchImpl, timeoutMs: 30000 });
    const resultPromise = client
      .sendChatCompletion({
        config: CONFIG,
        messages: MESSAGES,
        isOnline: true,
        accessToken: ACCESS_TOKEN,
      })
      .then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
    await vi.advanceTimersByTimeAsync(30000);
    const outcome = await resultPromise;
    expect(outcome.error.kind).toBe('timeout');
    expect(outcome.error.code).toBe('INFERENCE_TIMEOUT');
  });

  it('uses a custom timeout when provided', async () => {
    vi.useFakeTimers();
    const client = createInferenceClient({
      fetchImpl: () => new Promise(() => {}),
      timeoutMs: 50,
    });
    const resultPromise = client
      .sendChatCompletion({
        config: CONFIG,
        messages: MESSAGES,
        isOnline: true,
        accessToken: ACCESS_TOKEN,
      })
      .then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
    await vi.advanceTimersByTimeAsync(49);
    let settled = false;
    resultPromise.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const outcome = await resultPromise;
    expect(outcome.error.kind).toBe('timeout');
  });
});
