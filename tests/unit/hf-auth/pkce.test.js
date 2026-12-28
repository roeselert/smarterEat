import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  base64UrlEncode,
  computeSubKey,
  createCodeChallenge,
  createCodeVerifier,
  createState,
  createSubKey,
  generateCodeChallenge,
  generateCodeVerifier,
  generateState,
  hexEncode,
} from '../../../src/smarter-eat/hf-auth/control/pkce.js';

function deterministicRandom(bytes) {
  const array = Uint8Array.from(bytes);
  return (length) => array.slice(0, length);
}

describe('hf-auth pkce control (FR-2, FR-3)', () => {
  it('encodes bytes as unpadded base64url and hex', () => {
    expect(base64UrlEncode(Uint8Array.from([0xfb, 0xff, 0x01]))).toBe('-_8B');
    expect(base64UrlEncode(new ArrayBuffer(3).slice(0))).toBe('AAAA');
    expect(base64UrlEncode([0, 1, 2, 253, 254, 255])).toBe('AAEC_f7_');
    expect(base64UrlEncode([])).toBe('');
    expect(base64UrlEncode(Uint8Array.from([1]))).not.toContain('=');
    expect(hexEncode(Uint8Array.from([0, 1, 15, 16, 255]))).toBe('00010f10ff');
    expect(base64UrlEncode([1, 2])).toBe('AQI');
    expect(() => base64UrlEncode('not-bytes')).toThrow(TypeError);
    expect(() => hexEncode(null)).toThrow(TypeError);
  });

  it('creates a 64-byte base64url verifier (86 chars) without padding (RFC 7636)', () => {
    const verifier = createCodeVerifier(deterministicRandom(new Array(64).fill(7)));
    expect(verifier).toHaveLength(86);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(verifier).not.toContain('=');
    expect(verifier).not.toContain('+');
    expect(verifier).not.toContain('/');
    expect(generateCodeVerifier).toBe(createCodeVerifier);
  });

  it('uses injected random sources for verifier and state', () => {
    const bytes = Array.from({ length: 64 }, (_, index) => index);
    const randomBytes = {
      randomBytes(length) {
        return Uint8Array.from(bytes.slice(0, length));
      },
    };
    const verifier = createCodeVerifier(randomBytes);
    expect(verifier).toBe(base64UrlEncode(Uint8Array.from(bytes)));
    expect(createState((length) => bytes.slice(0, length))).toBe(
      base64UrlEncode(Uint8Array.from(bytes.slice(0, 32))),
    );
    expect(
      createState({
        getRandomValues(array) {
          for (let index = 0; index < array.length; index += 1) {
            array[index] = index;
          }
          return array;
        },
      }),
    ).toBe(base64UrlEncode(Uint8Array.from(bytes.slice(0, 32))));
    expect(generateState).toBe(createState);
  });

  it('creates a SHA-256 base64url challenge without padding matching a known vector', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const expected = createHash('sha256').update(verifier).digest('base64url');
    expect(expected).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    const challenge = await createCodeChallenge(verifier);
    expect(challenge).toBe(expected);
    expect(challenge).not.toContain('=');
    expect(generateCodeChallenge).toBe(createCodeChallenge);

    const deterministic = await createCodeChallenge(verifier, async (algorithm, data) => {
      expect(algorithm).toBe('SHA-256');
      expect(new TextDecoder().decode(data)).toBe(verifier);
      return createHash('sha256').update(verifier).digest();
    });
    expect(deterministic).toBe(expected);
    await expect(createCodeChallenge('')).rejects.toThrow(TypeError);
  });

  it('creates random state values that differ and are URL-safe', () => {
    const first = createState();
    const second = createState();
    expect(first).not.toBe(second);
    expect(first).toHaveLength(43);
    expect(first).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('computes lowercase hex SHA-256 sub keys and rejects empty sub', async () => {
    const expected = createHash('sha256').update('user-a').digest('hex');
    expect(await createSubKey('user-a')).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
    expect(await createSubKey('user-a')).toBe(await createSubKey('user-a'));
    expect(await createSubKey('user-a')).not.toBe(await createSubKey('user-b'));
    expect(await computeSubKey('sub-ä')).toBe(
      createHash('sha256').update('sub-ä').digest('hex'),
    );
    await expect(createSubKey('')).rejects.toThrow(TypeError);
    await expect(createSubKey(null)).rejects.toThrow(TypeError);
  });
});
