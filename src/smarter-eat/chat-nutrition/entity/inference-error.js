const CODE_BY_KIND = Object.freeze({
  unconfigured: 'INFERENCE_UNCONFIGURED',
  offline: 'INFERENCE_OFFLINE',
  network: 'INFERENCE_NETWORK',
  timeout: 'INFERENCE_TIMEOUT',
  http: 'INFERENCE_HTTP',
  unauthorized: 'INFERENCE_UNAUTHORIZED',
  invalid_response: 'INFERENCE_INVALID_RESPONSE',
});

const MESSAGE_BY_KIND = Object.freeze({
  unconfigured: 'Die KI ist nicht konfiguriert.',
  offline: 'Die KI ist offline nicht erreichbar.',
  network: 'Die KI-Anfrage ist fehlgeschlagen.',
  timeout: 'Die KI-Anfrage hat zu lange gedauert.',
  http: 'Die KI-Anfrage ist fehlgeschlagen.',
  unauthorized: 'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.',
  invalid_response: 'Die KI hat eine ungültige Antwort geliefert.',
});

export class InferenceError extends Error {
  constructor(kind, statusOrOptions = null) {
    const options =
      typeof statusOrOptions === 'number'
        ? { status: statusOrOptions }
        : statusOrOptions && typeof statusOrOptions === 'object'
          ? statusOrOptions
          : {};
    super(options.message ?? MESSAGE_BY_KIND[kind] ?? 'Die KI-Anfrage ist fehlgeschlagen.');
    this.name = 'InferenceError';
    this.kind = kind;
    this.status =
      typeof options.status === 'number' && Number.isFinite(options.status)
        ? options.status
        : null;
    this.code = options.code ?? CODE_BY_KIND[kind] ?? 'INFERENCE_NETWORK';
  }
}

export { CODE_BY_KIND };

export default InferenceError;
