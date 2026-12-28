import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RUNTIME_ENTRIES = Object.freeze([
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'styles',
  'icons',
  'src',
  'vendor',
]);

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const distDir = path.join(projectRoot, 'dist');

function assertRequiredSources() {
  const missing = RUNTIME_ENTRIES.filter(
    (entry) => !fs.existsSync(path.join(projectRoot, entry)),
  );
  if (missing.length > 0) {
    throw new Error(`Erforderliche Laufzeitdateien fehlen: ${missing.join(', ')}`);
  }
}

export function buildSpace() {
  assertRequiredSources();
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });
  for (const entry of RUNTIME_ENTRIES) {
    const source = path.join(projectRoot, entry);
    const target = path.join(distDir, entry);
    fs.cpSync(source, target, { recursive: true });
  }
  return distDir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    buildSpace();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
