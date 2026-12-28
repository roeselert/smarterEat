const VERIFIER_BYTE_LENGTH = 64;
const STATE_BYTE_LENGTH = 32;
const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toUint8Array(value) {
  if (value instanceof Uint8Array) {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value);
  }
  throw new TypeError('Bytefolge erwartet');
}

export function base64UrlEncode(input) {
  const bytes = toUint8Array(input);
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const byteA = bytes[index];
    const byteB = index + 1 < bytes.length ? bytes[index + 1] : null;
    const byteC = index + 2 < bytes.length ? bytes[index + 2] : null;
    const triple = (byteA << 16) | ((byteB ?? 0) << 8) | (byteC ?? 0);
    output += BASE64URL_ALPHABET[(triple >> 18) & 63];
    output += BASE64URL_ALPHABET[(triple >> 12) & 63];
    if (byteB !== null) {
      output += BASE64URL_ALPHABET[(triple >> 6) & 63];
    }
    if (byteC !== null) {
      output += BASE64URL_ALPHABET[triple & 63];
    }
  }
  return output;
}

export function hexEncode(input) {
  const bytes = toUint8Array(input);
  let output = '';
  for (const byte of bytes) {
    output += byte.toString(16).padStart(2, '0');
  }
  return output;
}

function resolveRandomSource(cryptoOrRandom) {
  if (typeof cryptoOrRandom === 'function') {
    return (length) => toUint8Array(cryptoOrRandom(length));
  }
  if (cryptoOrRandom && typeof cryptoOrRandom.randomBytes === 'function') {
    return (length) => toUint8Array(cryptoOrRandom.randomBytes(length));
  }
  if (cryptoOrRandom && typeof cryptoOrRandom.getRandomValues === 'function') {
    return (length) => {
      const array = new Uint8Array(length);
      cryptoOrRandom.getRandomValues(array);
      return array;
    };
  }
  const globalCrypto = globalThis.crypto;
  if (!globalCrypto || typeof globalCrypto.getRandomValues !== 'function') {
    throw new Error('Web Crypto API nicht verfügbar');
  }
  return (length) => {
    const array = new Uint8Array(length);
    globalCrypto.getRandomValues(array);
    return array;
  };
}

function resolveDigest(cryptoOrSubtle) {
  if (typeof cryptoOrSubtle === 'function') {
    return (bytes) => cryptoOrSubtle('SHA-256', bytes);
  }
  if (cryptoOrSubtle && typeof cryptoOrSubtle.digest === 'function') {
    return (bytes) => cryptoOrSubtle.digest('SHA-256', bytes);
  }
  if (cryptoOrSubtle?.subtle && typeof cryptoOrSubtle.subtle.digest === 'function') {
    return (bytes) => cryptoOrSubtle.subtle.digest('SHA-256', bytes);
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new Error('Web Crypto API nicht verfügbar');
  }
  return (bytes) => subtle.digest('SHA-256', bytes);
}

export function createCodeVerifier(cryptoOrRandom) {
  return base64UrlEncode(resolveRandomSource(cryptoOrRandom)(VERIFIER_BYTE_LENGTH));
}

export async function createCodeChallenge(verifier, cryptoOrSubtle) {
  if (typeof verifier !== 'string' || verifier.length === 0) {
    throw new TypeError('verifier ist erforderlich');
  }
  const digest = await resolveDigest(cryptoOrSubtle)(new TextEncoder().encode(verifier));
  return base64UrlEncode(digest);
}

export function createState(cryptoOrRandom) {
  return base64UrlEncode(resolveRandomSource(cryptoOrRandom)(STATE_BYTE_LENGTH));
}

export async function createSubKey(sub, cryptoOrSubtle) {
  if (typeof sub !== 'string' || sub.length === 0) {
    throw new TypeError('sub ist erforderlich');
  }
  const digest = await resolveDigest(cryptoOrSubtle)(new TextEncoder().encode(sub));
  return hexEncode(digest);
}

export const generateCodeVerifier = createCodeVerifier;
export const generateCodeChallenge = createCodeChallenge;
export const generateState = createState;
export const computeSubKey = createSubKey;
