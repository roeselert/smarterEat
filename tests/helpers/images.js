import zlib from 'node:zlib';

let crcTable;

function getCrcTable() {
  if (crcTable) {
    return crcTable;
  }
  crcTable = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    crcTable[index] = value >>> 0;
  }
  return crcTable;
}

function crc32(buffer) {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

/**
 * Builds a deterministic, browser-decodable RGB PNG buffer.
 * `pattern: 'noise'` with zlib level 0 produces representative 1-2 MiB files
 * without needing binary image fixtures in the repository.
 */
export function createPngBuffer({
  width = 64,
  height = 48,
  pattern = 'gradient',
  seed = 1,
} = {}) {
  const rowLength = width * 3;
  const raw = Buffer.alloc((rowLength + 1) * height);
  let state = (seed >>> 0) || 1;
  const nextByte = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state >>> 24;
  };

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (rowLength + 1);
    raw[rowOffset] = 0; // filter type: none
    for (let x = 0; x < width; x += 1) {
      const offset = rowOffset + 1 + x * 3;
      if (pattern === 'noise') {
        raw[offset] = nextByte();
        raw[offset + 1] = nextByte();
        raw[offset + 2] = nextByte();
      } else if (pattern === 'solid') {
        raw[offset] = 0x33;
        raw[offset + 1] = 0x66;
        raw[offset + 2] = 0x99;
      } else {
        raw[offset] = Math.floor((x / Math.max(1, width - 1)) * 255);
        raw[offset + 1] = Math.floor((y / Math.max(1, height - 1)) * 255);
        raw[offset + 2] = (x + y + seed) & 0xff;
      }
    }
  }

  const compressed = zlib.deflateSync(raw, {
    level: pattern === 'noise' ? 0 : 6,
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // color type: RGB
  header[10] = 0; // compression
  header[11] = 0; // filter
  header[12] = 0; // interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Creates a valid JPEG or WebP buffer through the browser canvas encoder.
 * The page must already be open.
 */
export async function createCanvasImageBuffer(
  page,
  { mimeType = 'image/jpeg', width = 80, height = 60 } = {},
) {
  const base64 = await page.evaluate(
    ({ type, w, h }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, w, h);
      context.fillStyle = '#336699';
      context.fillRect(4, 4, Math.max(1, w - 8), Math.max(1, h - 8));
      context.fillStyle = '#cc8844';
      context.beginPath();
      context.arc(w / 2, h / 2, Math.min(w, h) / 3, 0, Math.PI * 2);
      context.fill();
      const dataUrl = canvas.toDataURL(type, 0.9);
      const prefix = `data:${type};base64,`;
      if (!dataUrl.startsWith(prefix)) {
        throw new Error(`Browser could not encode ${type}: ${dataUrl.slice(0, 32)}`);
      }
      return dataUrl.slice(prefix.length);
    },
    { type: mimeType, w: width, h: height },
  );
  return Buffer.from(base64, 'base64');
}
