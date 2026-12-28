import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUNTIME_ENTRIES } from './build-space.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultProjectRoot = path.resolve(scriptDir, '..');

const REQUIRED_FRONT_MATTER_SCALARS = Object.freeze({
  sdk: 'static',
  app_file: 'dist/index.html',
  app_build_command: 'npm ci --include=dev && npm run check:space',
  hf_oauth: 'true',
  hf_oauth_expiration_minutes: '480',
});

const REQUIRED_OAUTH_SCOPE = 'inference-api';

const FORBIDDEN_TOP_LEVEL_ENTRIES = Object.freeze([
  'docs',
  'tests',
  'scripts',
  '.github',
  '.githooks',
  '.opencode',
  'node_modules',
  'coverage',
  'playwright-report',
  'test-results',
  'README.md',
  'AGENT.md',
  'intent.md',
  'package.json',
  'package-lock.json',
  'eslint.config.js',
  '.jscpd.json',
  '.gitignore',
]);

const FORBIDDEN_TOP_LEVEL_SET = new Set(FORBIDDEN_TOP_LEVEL_ENTRIES);
const FORBIDDEN_SEGMENTS = new Set([
  'docs',
  'tests',
  'scripts',
  '.github',
  '.githooks',
  '.opencode',
  'node_modules',
  'coverage',
  'playwright-report',
  'test-results',
  '__tests__',
  'test',
  'spec',
]);
const FORBIDDEN_BASENAMES = new Set([
  'README.md',
  'AGENT.md',
  'intent.md',
  'package.json',
  'package-lock.json',
  'eslint.config.js',
  '.jscpd.json',
  '.gitignore',
]);

function stripQuotes(value) {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function parseFrontMatter(readmeText) {
  const match = readmeText.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    throw new Error(
      'README.md: YAML-Frontmatter fehlt oder ist nicht korrekt mit "---" abgeschlossen.',
    );
  }
  const lines = match[1].split(/\r?\n/);
  const scalars = new Map();
  const lists = new Map();

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === '' || /^\s*#/.test(line) || /^\s/.test(line)) {
      continue;
    }
    const keyMatch = line.match(/^([A-Za-z0-9_-]+):(?:\s*(.*))?$/);
    if (!keyMatch) {
      continue;
    }
    const key = keyMatch[1];
    const rawValue = (keyMatch[2] ?? '').trim();
    if (rawValue === '') {
      const items = [];
      let nextIndex = index + 1;
      while (nextIndex < lines.length) {
        const nextLine = lines[nextIndex];
        if (nextLine.trim() === '') {
          nextIndex += 1;
          continue;
        }
        if (!/^\s/.test(nextLine)) {
          break;
        }
        const itemMatch = nextLine.match(/^\s*-\s*(.*)$/);
        if (itemMatch) {
          items.push(stripQuotes(itemMatch[1].trim()));
        }
        nextIndex += 1;
      }
      lists.set(key, items);
      scalars.set(key, '');
      continue;
    }
    if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
      const inner = rawValue.slice(1, -1).trim();
      const items =
        inner === ''
          ? []
          : inner
              .split(',')
              .map((item) => stripQuotes(item.trim()))
              .filter((item) => item !== '');
      lists.set(key, items);
      scalars.set(key, rawValue);
      continue;
    }
    scalars.set(key, stripQuotes(rawValue));
  }

  return { scalars, lists };
}

function validateReadmeFrontMatter(projectRoot) {
  const readmePath = path.join(projectRoot, 'README.md');
  if (!fs.existsSync(readmePath) || !fs.statSync(readmePath).isFile()) {
    throw new Error('README.md fehlt im Projektstamm.');
  }
  const readmeText = fs.readFileSync(readmePath, 'utf8');
  const { scalars, lists } = parseFrontMatter(readmeText);

  for (const [key, expectedValue] of Object.entries(REQUIRED_FRONT_MATTER_SCALARS)) {
    const actualValue = scalars.get(key);
    if (actualValue === undefined || actualValue === '') {
      throw new Error(`README.md: Frontmatter-Feld "${key}" fehlt.`);
    }
    if (actualValue !== expectedValue) {
      throw new Error(
        `README.md: Frontmatter-Feld "${key}" muss "${expectedValue}" sein (gefunden: "${actualValue}").`,
      );
    }
  }

  const scopes = lists.get('hf_oauth_scopes') ?? [];
  if (!scopes.includes(REQUIRED_OAUTH_SCOPE)) {
    throw new Error(
      `README.md: Frontmatter-Feld "hf_oauth_scopes" muss den Scope "${REQUIRED_OAUTH_SCOPE}" enthalten.`,
    );
  }
}

function collectEntries(root, relativeDir = '', entries = []) {
  for (const dirent of fs.readdirSync(root, { withFileTypes: true })) {
    const relativePath = relativeDir
      ? `${relativeDir}/${dirent.name}`
      : dirent.name;
    const absolutePath = path.join(root, dirent.name);
    if (dirent.isDirectory()) {
      entries.push({ relativePath, isDirectory: true });
      collectEntries(absolutePath, relativePath, entries);
    } else {
      entries.push({ relativePath, isDirectory: false });
    }
  }
  return entries;
}

function collectExpectedRuntimeFiles(projectRoot) {
  const missingSources = RUNTIME_ENTRIES.filter(
    (entry) => !fs.existsSync(path.join(projectRoot, entry)),
  );
  if (missingSources.length > 0) {
    throw new Error(
      `Erforderliche Laufzeitquellen fehlen im Projektstamm: ${missingSources.join(', ')}`,
    );
  }

  const files = [];
  for (const entry of RUNTIME_ENTRIES) {
    const sourcePath = path.join(projectRoot, entry);
    if (fs.statSync(sourcePath).isDirectory()) {
      for (const item of collectEntries(sourcePath, entry)) {
        if (!item.isDirectory) {
          files.push(item.relativePath);
        }
      }
    } else {
      files.push(entry);
    }
  }
  return files.sort();
}

function isMarkdownOrTestFile(fileName) {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) {
    return true;
  }
  if (/\.(?:test|spec)\.[^.]+$/.test(lowerName)) {
    return true;
  }
  if (/^(?:test|spec)[._-]/.test(lowerName)) {
    return true;
  }
  if (/[._-](?:test|spec)\.[^.]+$/.test(lowerName)) {
    return true;
  }
  if (/^(?:test|spec)\.[^.]+$/.test(lowerName)) {
    return true;
  }
  if (/[A-Za-z0-9]Test\.[^.]+$/.test(fileName)) {
    return true;
  }
  return false;
}

function assertNoForbiddenDistEntries(actualEntries) {
  for (const entry of actualEntries) {
    const segments = entry.relativePath.split('/');
    const topLevel = segments[0];
    if (segments.length === 1 && FORBIDDEN_TOP_LEVEL_SET.has(topLevel)) {
      throw new Error(
        `Verbotener Nicht-Laufzeit-Eintrag in dist/: ${entry.relativePath}`,
      );
    }
    const directorySegments = entry.isDirectory
      ? segments
      : segments.slice(0, -1);
    for (const segment of directorySegments) {
      if (FORBIDDEN_SEGMENTS.has(segment)) {
        throw new Error(
          `Verbotener Nicht-Laufzeit-Pfad in dist/: ${entry.relativePath}`,
        );
      }
    }
    const baseName = segments[segments.length - 1];
    if (
      !entry.isDirectory &&
      (FORBIDDEN_BASENAMES.has(baseName) || isMarkdownOrTestFile(baseName))
    ) {
      throw new Error(
        `Verbotene Nicht-Laufzeit-Datei in dist/: ${entry.relativePath}`,
      );
    }
  }
}

export function verifySpace({ projectRoot = defaultProjectRoot } = {}) {
  const resolvedProjectRoot = path.resolve(projectRoot);
  const distPath = path.join(resolvedProjectRoot, 'dist');

  if (!fs.existsSync(distPath)) {
    throw new Error(
      'dist/ fehlt: Bitte zuerst "npm run build:space" ausführen.',
    );
  }
  if (!fs.statSync(distPath).isDirectory()) {
    throw new Error('dist/ muss ein Verzeichnis sein.');
  }

  validateReadmeFrontMatter(resolvedProjectRoot);

  const actualEntries = collectEntries(distPath);
  assertNoForbiddenDistEntries(actualEntries);

  const actualTopLevel = fs
    .readdirSync(distPath)
    .sort();
  const expectedTopLevel = [...RUNTIME_ENTRIES].sort();
  const missingTopLevel = expectedTopLevel.filter(
    (entry) => !actualTopLevel.includes(entry),
  );
  const unexpectedTopLevel = actualTopLevel.filter(
    (entry) => !expectedTopLevel.includes(entry),
  );
  if (missingTopLevel.length > 0 || unexpectedTopLevel.length > 0) {
    const details = [];
    if (missingTopLevel.length > 0) {
      details.push(`fehlende Einträge: ${missingTopLevel.join(', ')}`);
    }
    if (unexpectedTopLevel.length > 0) {
      details.push(`unerwartete Einträge: ${unexpectedTopLevel.join(', ')}`);
    }
    throw new Error(
      `dist/ enthält nicht genau die erlaubten Laufzeit-Einträge (${details.join('; ')}).`,
    );
  }

  const expectedFiles = collectExpectedRuntimeFiles(resolvedProjectRoot);
  const actualFiles = actualEntries
    .filter((entry) => !entry.isDirectory)
    .map((entry) => entry.relativePath)
    .sort();
  const missingFiles = expectedFiles.filter(
    (file) => !actualFiles.includes(file),
  );
  const extraFiles = actualFiles.filter(
    (file) => !expectedFiles.includes(file),
  );
  if (missingFiles.length > 0 || extraFiles.length > 0) {
    const details = [];
    if (missingFiles.length > 0) {
      details.push(`fehlende Laufzeitdateien: ${missingFiles.join(', ')}`);
    }
    if (extraFiles.length > 0) {
      details.push(`unerwartete Dateien: ${extraFiles.join(', ')}`);
    }
    throw new Error(
      `dist/ weicht vom erwarteten Laufzeitdatei-Inventar ab (${details.join('; ')}).`,
    );
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    verifySpace();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
