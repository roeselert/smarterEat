import { AuthError } from './auth-error.js';

const SUB_KEY_PATTERN = /^[0-9a-f]{64}$/;

function optionalText(value) {
  return typeof value === 'string' ? value : '';
}

function scopeIncludesInference(scope) {
  return String(scope ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .includes('inference-api');
}

export class AuthSession {
  constructor({ accessToken, expiresAt, scope = '', user = {} } = {}) {
    if (typeof accessToken !== 'string' || accessToken.trim().length === 0) {
      throw new AuthError('token_invalid');
    }
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt <= 0) {
      throw new AuthError('token_invalid');
    }
    const subKey = user?.subKey;
    if (typeof subKey !== 'string' || !SUB_KEY_PATTERN.test(subKey)) {
      throw new AuthError('userinfo_failed');
    }
    this.accessToken = accessToken;
    this.expiresAt = expiresAt;
    this.scope = typeof scope === 'string' ? scope : '';
    this.user = Object.freeze({
      subKey,
      username: optionalText(user?.username),
      displayName: optionalText(user?.displayName),
    });
    Object.freeze(this);
  }

  static fromJSON(value) {
    if (!value || typeof value !== 'object') {
      throw new AuthError('token_invalid');
    }
    return new AuthSession(value);
  }

  isExpired(now = Date.now()) {
    return now >= this.expiresAt;
  }

  isAuthorizedForInference() {
    return scopeIncludesInference(this.scope);
  }

  dataDir() {
    return `idb://smarter-eat-user-${this.user.subKey}`;
  }

  toJSON() {
    return {
      accessToken: this.accessToken,
      expiresAt: this.expiresAt,
      scope: this.scope,
      user: {
        subKey: this.user.subKey,
        username: this.user.username,
        displayName: this.user.displayName,
      },
    };
  }
}

export default AuthSession;
