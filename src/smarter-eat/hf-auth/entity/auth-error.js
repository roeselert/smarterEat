export const AUTH_ERROR_CODES = Object.freeze({
  config_missing: 'AUTH_CONFIG_MISSING',
  state_mismatch: 'AUTH_STATE_MISMATCH',
  pending_missing: 'AUTH_PENDING_MISSING',
  pending_expired: 'AUTH_PENDING_EXPIRED',
  callback_denied: 'AUTH_CALLBACK_DENIED',
  exchange_failed: 'AUTH_EXCHANGE_FAILED',
  token_invalid: 'AUTH_TOKEN_INVALID',
  scope_missing: 'AUTH_SCOPE_MISSING',
  userinfo_failed: 'AUTH_USERINFO_FAILED',
  network: 'AUTH_NETWORK',
  expired: 'AUTH_EXPIRED',
  unauthorized: 'AUTH_UNAUTHORIZED',
  storage_unavailable: 'AUTH_STORAGE_UNAVAILABLE',
});

export const AUTH_ERROR_MESSAGES = Object.freeze({
  config_missing: 'Die Hugging-Face-Anmeldung ist in dieser Umgebung nicht konfiguriert.',
  callback_denied: 'Die Anmeldung wurde abgebrochen.',
  network: 'Die Anmeldung erfordert eine Internetverbindung.',
  expired: 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
  unauthorized: 'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.',
  storage_unavailable:
    'Der Browser erlaubt keinen Sitzungsspeicher. Bitte passe die Browsereinstellungen an.',
});

const GENERIC_AUTH_MESSAGE =
  'Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut.';

export class AuthError extends Error {
  constructor(kind, options = {}) {
    const safeKind = typeof kind === 'string' ? kind : 'exchange_failed';
    const safeOptions =
      options && typeof options === 'object' ? options : {};
    const message =
      typeof safeOptions.message === 'string' && safeOptions.message.length > 0
        ? safeOptions.message
        : AUTH_ERROR_MESSAGES[safeKind] ?? GENERIC_AUTH_MESSAGE;
    super(message);
    this.name = 'AuthError';
    this.kind = safeKind;
    this.code = safeOptions.code ?? AUTH_ERROR_CODES[safeKind] ?? 'AUTH_FAILED';
    this.status =
      typeof safeOptions.status === 'number' && Number.isFinite(safeOptions.status)
        ? safeOptions.status
        : null;
  }
}

export default AuthError;
