const PHOTO_MIME_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PHOTO_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_PHOTO_DIMENSION = 1024;
const MAX_PHOTO_SOURCE_DIMENSION = 12000;
const PHOTO_JPEG_QUALITY = 0.8;
const MAX_PHOTO_DATA_URL_LENGTH = 4 * 1024 * 1024;
const MAX_PHOTO_CAPTION_LENGTH = 2000;
const DEFAULT_PHOTO_MESSAGE = 'Foto';

const PHOTO_DATA_URL_PATTERN =
  /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const ERROR_MESSAGES = Object.freeze({
  INVALID_PHOTO: 'Bitte wähle zuerst ein Foto aus.',
  PHOTO_UNSUPPORTED: 'Bitte wähle ein Foto im Format JPEG, PNG oder WebP.',
  PHOTO_TOO_LARGE: 'Das Foto ist zu groß. Bitte wähle ein Foto mit höchstens 10 MB.',
  INVALID_MESSAGE: 'Bitte gib eine Nachricht mit 1 bis 2000 Zeichen ein.',
});

function photoError(code) {
  const error = new Error(ERROR_MESSAGES[code] ?? 'Ungültige Fotoangabe.');
  error.code = code;
  return error;
}

function validatePhotoMimeType(type) {
  if (typeof type !== 'string') {
    throw photoError('PHOTO_UNSUPPORTED');
  }
  const normalized = type.trim().toLowerCase();
  if (!PHOTO_MIME_TYPES.includes(normalized)) {
    throw photoError('PHOTO_UNSUPPORTED');
  }
  return normalized;
}

function validatePhotoFileSize(size) {
  if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0) {
    throw photoError('INVALID_PHOTO');
  }
  if (size > MAX_PHOTO_INPUT_BYTES) {
    throw photoError('PHOTO_TOO_LARGE');
  }
  return size;
}

function validatePhotoDataUrl(value) {
  if (typeof value !== 'string' || value.length === 0) {
    throw photoError('INVALID_PHOTO');
  }
  if (!value.startsWith('data:image/')) {
    throw photoError('INVALID_PHOTO');
  }
  if (value.length > MAX_PHOTO_DATA_URL_LENGTH) {
    throw photoError('PHOTO_TOO_LARGE');
  }
  if (!PHOTO_DATA_URL_PATTERN.test(value)) {
    throw photoError('INVALID_PHOTO');
  }
  return value;
}

function normalizePhotoCaption(value) {
  if (typeof value !== 'string') {
    throw photoError('INVALID_MESSAGE');
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_PHOTO_CAPTION_LENGTH) {
    throw photoError('INVALID_MESSAGE');
  }
  return trimmed;
}

function photoUserMessageText(caption) {
  const trimmed = typeof caption === 'string' ? caption.trim() : '';
  return trimmed.length > 0 ? trimmed : DEFAULT_PHOTO_MESSAGE;
}

export {
  PHOTO_MIME_TYPES,
  MAX_PHOTO_INPUT_BYTES,
  MAX_PHOTO_DIMENSION,
  MAX_PHOTO_SOURCE_DIMENSION,
  PHOTO_JPEG_QUALITY,
  MAX_PHOTO_DATA_URL_LENGTH,
  MAX_PHOTO_CAPTION_LENGTH,
  DEFAULT_PHOTO_MESSAGE,
  validatePhotoMimeType,
  validatePhotoFileSize,
  validatePhotoDataUrl,
  normalizePhotoCaption,
  photoUserMessageText,
};
