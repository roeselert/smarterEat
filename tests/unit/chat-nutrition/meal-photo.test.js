import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PHOTO_MESSAGE,
  MAX_PHOTO_CAPTION_LENGTH,
  MAX_PHOTO_DATA_URL_LENGTH,
  MAX_PHOTO_DIMENSION,
  MAX_PHOTO_INPUT_BYTES,
  MAX_PHOTO_SOURCE_DIMENSION,
  PHOTO_JPEG_QUALITY,
  PHOTO_MIME_TYPES,
  normalizePhotoCaption,
  photoUserMessageText,
  validatePhotoDataUrl,
  validatePhotoFileSize,
  validatePhotoMimeType,
} from '../../../src/smarter-eat/chat-nutrition/entity/meal-photo.js';
import { readRepoText } from '../../helpers/repo.js';

const JPEG_PREFIX = 'data:image/jpeg;base64,';

function expectCode(fn, code) {
  let caught;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught, `erwartete Fehlercode ${code}`).toBeTruthy();
  expect(caught.code).toBe(code);
  expect(typeof caught.message).toBe('string');
  expect(caught.message.length).toBeGreaterThan(0);
  return caught;
}

describe('meal-photo entity constants (FR-1, FR-2, NFR-1, NFR-5)', () => {
  it('matches the documented A1 limits and defaults', () => {
    expect(PHOTO_MIME_TYPES).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    expect(Object.isFrozen(PHOTO_MIME_TYPES)).toBe(true);
    expect(MAX_PHOTO_INPUT_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_PHOTO_DIMENSION).toBe(1024);
    expect(MAX_PHOTO_SOURCE_DIMENSION).toBe(12000);
    expect(PHOTO_JPEG_QUALITY).toBe(0.8);
    expect(MAX_PHOTO_DATA_URL_LENGTH).toBe(4 * 1024 * 1024);
    expect(MAX_PHOTO_CAPTION_LENGTH).toBe(2000);
    expect(DEFAULT_PHOTO_MESSAGE).toBe('Foto');
  });

  it('is a pure entity module without browser, DOM, DB or network imports', () => {
    const source = readRepoText('src/smarter-eat/chat-nutrition/entity/meal-photo.js');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\b(?:document|window|FileReader|Image|fetch|localStorage|sessionStorage|indexedDB|PGlite)\b/);
  });
});

describe('validatePhotoMimeType (FR-1, NFR-1)', () => {
  it('accepts JPEG, PNG and WebP and normalizes case/whitespace', () => {
    expect(validatePhotoMimeType('image/jpeg')).toBe('image/jpeg');
    expect(validatePhotoMimeType('image/png')).toBe('image/png');
    expect(validatePhotoMimeType('image/webp')).toBe('image/webp');
    expect(validatePhotoMimeType(' Image/PNG ')).toBe('image/png');
  });

  it('rejects SVG, GIF, HEIC, empty and non-string values with PHOTO_UNSUPPORTED', () => {
    for (const invalid of [
      'image/svg+xml',
      'image/gif',
      'image/heic',
      'text/plain',
      '',
      '   ',
      null,
      undefined,
      42,
      {},
    ]) {
      expectCode(() => validatePhotoMimeType(invalid), 'PHOTO_UNSUPPORTED');
    }
  });
});

describe('validatePhotoFileSize (FR-1, FR-3, NFR-5)', () => {
  it('accepts positive integer sizes up to exactly 10 MiB', () => {
    expect(validatePhotoFileSize(1)).toBe(1);
    expect(validatePhotoFileSize(1024)).toBe(1024);
    expect(validatePhotoFileSize(MAX_PHOTO_INPUT_BYTES)).toBe(MAX_PHOTO_INPUT_BYTES);
  });

  it('rejects 10 MiB + 1 with PHOTO_TOO_LARGE', () => {
    expectCode(
      () => validatePhotoFileSize(MAX_PHOTO_INPUT_BYTES + 1),
      'PHOTO_TOO_LARGE',
    );
  });

  it('rejects zero, negative, fractional and non-numeric sizes with INVALID_PHOTO', () => {
    for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, '10']) {
      expectCode(() => validatePhotoFileSize(invalid), 'INVALID_PHOTO');
    }
  });
});

describe('validatePhotoDataUrl (FR-2, FR-4, NFR-1)', () => {
  it('accepts valid JPEG, PNG and WebP base64 data URLs', () => {
    for (const mime of ['jpeg', 'png', 'webp']) {
      const value = `data:image/${mime};base64,QUJDRA==`;
      expect(validatePhotoDataUrl(value)).toBe(value);
    }
  });

  it('accepts exactly the maximum data URL length and rejects one character more as PHOTO_TOO_LARGE', () => {
    const exact = JPEG_PREFIX + 'A'.repeat(MAX_PHOTO_DATA_URL_LENGTH - JPEG_PREFIX.length);
    expect(exact).toHaveLength(MAX_PHOTO_DATA_URL_LENGTH);
    expect(validatePhotoDataUrl(exact)).toBe(exact);
    const tooLong = `${exact}A`;
    expect(tooLong).toHaveLength(MAX_PHOTO_DATA_URL_LENGTH + 1);
    expectCode(() => validatePhotoDataUrl(tooLong), 'PHOTO_TOO_LARGE');
  });

  it('rejects missing, empty, non-string, blob, http and unsupported data URLs with INVALID_PHOTO', () => {
    for (const invalid of [
      undefined,
      null,
      '',
      42,
      {},
      'blob:http://127.0.0.1:4173/1234',
      'http://127.0.0.1:4173/photo.jpg',
      'https://ai.example.test/photo.jpg',
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
      'data:text/plain;base64,SGVsbG8=',
    ]) {
      expectCode(() => validatePhotoDataUrl(invalid), 'INVALID_PHOTO');
    }
  });

  it('rejects whitespace, newlines, malformed/empty base64 and missing base64 marker', () => {
    for (const invalid of [
      `${JPEG_PREFIX}QUJD RA==`,
      `${JPEG_PREFIX}QUJD\nRA==`,
      `${JPEG_PREFIX}QUJD\r\nRA==`,
      `${JPEG_PREFIX}`,
      `${JPEG_PREFIX}***`,
      `${JPEG_PREFIX}QUJDRA==,QUJDRA==`,
      'data:image/jpeg,QUJDRA==',
      'data:image/jpeg;base64;charset=utf-8,QUJDRA==',
    ]) {
      expectCode(() => validatePhotoDataUrl(invalid), 'INVALID_PHOTO');
    }
  });
});

describe('normalizePhotoCaption and photoUserMessageText (FR-1, FR-2)', () => {
  it('normalizes empty and whitespace captions to an empty string', () => {
    expect(normalizePhotoCaption('')).toBe('');
    expect(normalizePhotoCaption('   ')).toBe('');
    expect(normalizePhotoCaption('\n\t  \n')).toBe('');
  });

  it('trims non-empty captions and accepts exactly 2000 characters', () => {
    expect(normalizePhotoCaption('  Mein Mittagessen  ')).toBe('Mein Mittagessen');
    const max = 'x'.repeat(MAX_PHOTO_CAPTION_LENGTH);
    expect(normalizePhotoCaption(max)).toBe(max);
    expect(normalizePhotoCaption(`  ${max}  `)).toBe(max);
  });

  it('rejects captions longer than 2000 trimmed characters and non-strings with INVALID_MESSAGE', () => {
    expectCode(
      () => normalizePhotoCaption('x'.repeat(MAX_PHOTO_CAPTION_LENGTH + 1)),
      'INVALID_MESSAGE',
    );
    expectCode(
      () => normalizePhotoCaption(`  ${'x'.repeat(MAX_PHOTO_CAPTION_LENGTH + 1)}  `),
      'INVALID_MESSAGE',
    );
    for (const invalid of [null, undefined, 42, {}, []]) {
      expectCode(() => normalizePhotoCaption(invalid), 'INVALID_MESSAGE');
    }
  });

  it('uses the fixed Foto marker for empty captions and trims non-empty captions', () => {
    expect(photoUserMessageText('')).toBe('Foto');
    expect(photoUserMessageText('   ')).toBe('Foto');
    expect(photoUserMessageText(null)).toBe('Foto');
    expect(photoUserMessageText(undefined)).toBe('Foto');
    expect(photoUserMessageText('  Mein Mittagessen  ')).toBe('Mein Mittagessen');
    expect(photoUserMessageText(DEFAULT_PHOTO_MESSAGE)).toBe('Foto');
  });
});
