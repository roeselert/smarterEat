import {
  MAX_PHOTO_DIMENSION,
  MAX_PHOTO_SOURCE_DIMENSION,
  PHOTO_JPEG_QUALITY,
  validatePhotoDataUrl,
  validatePhotoFileSize,
  validatePhotoMimeType,
} from '../entity/meal-photo.js';

const MESSAGES = Object.freeze({
  INVALID_PHOTO: 'Bitte wähle zuerst ein Foto aus.',
  PHOTO_READ_FAILED: 'Das Foto konnte nicht gelesen werden. Bitte wähle ein anderes Foto.',
  PHOTO_PROCESS_FAILED: 'Das Foto konnte nicht verarbeitet werden. Bitte wähle ein anderes Foto.',
});

function photoInputError(code) {
  const error = new Error(MESSAGES[code] ?? 'Das Foto konnte nicht verarbeitet werden.');
  error.code = code;
  return error;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    let reader;
    try {
      reader = new FileReader();
    } catch {
      reject(photoInputError('PHOTO_READ_FAILED'));
      return;
    }
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.length > 0) {
        resolve(reader.result);
      } else {
        reject(photoInputError('PHOTO_READ_FAILED'));
      }
    };
    reader.onerror = () => {
      reject(photoInputError('PHOTO_READ_FAILED'));
    };
    reader.onabort = () => {
      reject(photoInputError('PHOTO_READ_FAILED'));
    };
    try {
      reader.readAsDataURL(file);
    } catch {
      reject(photoInputError('PHOTO_READ_FAILED'));
    }
  });
}

function decodeImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      resolve(image);
    };
    image.onerror = () => {
      reject(photoInputError('PHOTO_PROCESS_FAILED'));
    };
    image.src = dataUrl;
  });
}

function encodeDownscaledJpeg(image) {
  const width = Number(image.naturalWidth ?? image.width);
  const height = Number(image.naturalHeight ?? image.height);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_PHOTO_SOURCE_DIMENSION ||
    height > MAX_PHOTO_SOURCE_DIMENSION
  ) {
    throw photoInputError('PHOTO_PROCESS_FAILED');
  }
  const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  let canvas;
  let context;
  try {
    canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    context = canvas.getContext('2d');
  } catch {
    throw photoInputError('PHOTO_PROCESS_FAILED');
  }
  if (!canvas || !context) {
    throw photoInputError('PHOTO_PROCESS_FAILED');
  }
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, targetWidth, targetHeight);
  context.drawImage(image, 0, 0, targetWidth, targetHeight);

  let output;
  try {
    output = canvas.toDataURL('image/jpeg', PHOTO_JPEG_QUALITY);
  } catch {
    throw photoInputError('PHOTO_PROCESS_FAILED');
  }
  if (typeof output !== 'string' || !output.startsWith('data:image/jpeg;base64,')) {
    throw photoInputError('PHOTO_PROCESS_FAILED');
  }
  return validatePhotoDataUrl(output);
}

export async function preparePhotoFile(file) {
  if (!file || typeof file !== 'object') {
    throw photoInputError('INVALID_PHOTO');
  }
  validatePhotoMimeType(file.type);
  validatePhotoFileSize(file.size);
  const sourceDataUrl = await readFileAsDataUrl(file);
  const image = await decodeImage(sourceDataUrl);
  return encodeDownscaledJpeg(image);
}

export default preparePhotoFile;
