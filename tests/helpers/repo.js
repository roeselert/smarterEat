import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '..', '..');
export const TESTS_ROOT = path.resolve(REPO_ROOT, 'tests');
export const AI_FIXTURES_DIR = path.resolve(TESTS_ROOT, 'fixtures', 'ai');

export function readRepoText(relativePath) {
  return fs.readFileSync(path.resolve(REPO_ROOT, relativePath), 'utf8');
}

export function readRepoBuffer(relativePath) {
  return fs.readFileSync(path.resolve(REPO_ROOT, relativePath));
}

export function repoFileExists(relativePath) {
  return fs.existsSync(path.resolve(REPO_ROOT, relativePath));
}

export function listRepoFiles(relativeDir) {
  const absoluteDir = path.resolve(REPO_ROOT, relativeDir);
  if (!fs.existsSync(absoluteDir)) {
    return [];
  }
  const results = [];
  const walk = (currentDir) => {
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        results.push(path.relative(REPO_ROOT, fullPath).split(path.sep).join('/'));
      }
    }
  };
  walk(absoluteDir);
  return results.sort();
}

export function readAiFixture(name) {
  return fs.readFileSync(path.join(AI_FIXTURES_DIR, name), 'utf8');
}

export function serviceWorkerCacheName() {
  const sw = readRepoText('sw.js');
  const match = sw.match(/const CACHE_VERSION = '([^']+)';/);
  if (!match) {
    throw new Error('CACHE_VERSION nicht in sw.js gefunden');
  }
  return `smarter-eat-shell-${match[1]}`;
}

export function readPngDimensions(relativePath) {
  const buffer = readRepoBuffer(relativePath);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(signature)) {
    throw new Error(`${relativePath} ist keine gültige PNG-Datei`);
  }
  const chunkType = buffer.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') {
    throw new Error(`${relativePath} hat keinen IHDR-Chunk`);
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}
