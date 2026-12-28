import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  RUNTIME_ENTRIES as EXPORTED_RUNTIME_ENTRIES,
} from '../../../scripts/build-space.js';
import {
  REPO_ROOT,
  listRepoFiles,
  readRepoText,
  repoFileExists,
} from '../../helpers/repo.js';

const EXPECTED_RUNTIME_ENTRIES = [
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'styles',
  'icons',
  'src',
  'vendor',
];
const DIST_DIR = path.join(REPO_ROOT, 'dist');
const SCRIPT_PATH = 'scripts/build-space.js';
const EXPECTED_BUILD_COMMAND = 'npm ci --include=dev && npm run check:space';

function cleanupDist() {
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
}

function collectFiles(root, relative = '', result = []) {
  const absolute = path.join(root, relative);
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      collectFiles(root, childRelative, result);
    } else {
      result.push(childRelative);
    }
  }
  return result.sort();
}

function createTempFixture(missingEntries = []) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'smarter-eat-build-'));
  fs.mkdirSync(path.join(tempRoot, 'scripts'), { recursive: true });
  fs.writeFileSync(
    path.join(tempRoot, 'scripts', 'build-space.mjs'),
    readRepoText(SCRIPT_PATH),
  );
  for (const entry of EXPECTED_RUNTIME_ENTRIES) {
    if (missingEntries.includes(entry)) {
      continue;
    }
    const target = path.join(tempRoot, entry);
    if (entry.includes('.')) {
      fs.writeFileSync(target, `fixture:${entry}`);
    } else {
      fs.mkdirSync(path.join(target, 'nested'), { recursive: true });
      fs.writeFileSync(path.join(target, 'nested', 'file.txt'), `fixture:${entry}`);
    }
  }
  fs.mkdirSync(path.join(tempRoot, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(tempRoot, 'tests', 'secret.test.js'), 'test');
  fs.writeFileSync(path.join(tempRoot, 'package.json'), '{"name":"fixture"}');
  return tempRoot;
}

afterAll(() => {
  cleanupDist();
});

describe('scripts/build-space.js static Space build (FR-2, FR-3, NFR-1, NFR-4)', () => {
  it('exports frozen RUNTIME_ENTRIES matching the runtime allowlist', () => {
    expect(Array.isArray(EXPORTED_RUNTIME_ENTRIES)).toBe(true);
    expect(Object.isFrozen(EXPORTED_RUNTIME_ENTRIES)).toBe(true);
    expect([...EXPORTED_RUNTIME_ENTRIES]).toEqual(EXPECTED_RUNTIME_ENTRIES);
    expect(EXPORTED_RUNTIME_ENTRIES).toEqual(EXPECTED_RUNTIME_ENTRIES);
  });

  it('uses only Node built-ins and exports buildSpace', () => {
    const source = readRepoText(SCRIPT_PATH);
    const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
    expect(imports.sort()).toEqual(['node:fs', 'node:path', 'node:url']);
    expect(source).toContain('export function buildSpace()');
    expect(source).toContain('export const RUNTIME_ENTRIES = Object.freeze(');
    expect(source).not.toMatch(/require\s*\(/);
  });

  it('builds dist/ with exactly the runtime files and directories', () => {
    cleanupDist();
    execFileSync(process.execPath, [SCRIPT_PATH], { cwd: REPO_ROOT, stdio: 'pipe' });

    const topLevel = fs.readdirSync(DIST_DIR).sort();
    expect(topLevel).toEqual([...EXPECTED_RUNTIME_ENTRIES].sort());

    for (const entry of EXPECTED_RUNTIME_ENTRIES) {
      const sourcePath = path.join(REPO_ROOT, entry);
      const distPath = path.join(DIST_DIR, entry);
      expect(fs.existsSync(distPath), entry).toBe(true);
      if (fs.statSync(sourcePath).isFile()) {
        expect(fs.readFileSync(distPath).equals(fs.readFileSync(sourcePath))).toBe(true);
      } else {
        expect(collectFiles(DIST_DIR, entry)).toEqual(collectFiles(REPO_ROOT, entry));
      }
    }

    for (const forbidden of [
      'tests',
      'docs',
      'scripts',
      'package.json',
      'package-lock.json',
      'eslint.config.js',
      '.github',
      'README.md',
      'AGENT.md',
    ]) {
      expect(fs.existsSync(path.join(DIST_DIR, forbidden)), forbidden).toBe(false);
    }
    const allDistFiles = collectFiles(DIST_DIR);
    expect(allDistFiles).toContain('index.html');
    expect(allDistFiles).toContain('manifest.webmanifest');
    expect(allDistFiles).toContain('sw.js');
    expect(allDistFiles.some((file) => file.startsWith('src/smarter-eat/hf-auth/'))).toBe(true);
    expect(allDistFiles.some((file) => file.startsWith('vendor/pglite/'))).toBe(true);
    expect(allDistFiles.some((file) => file.includes('test'))).toBe(false);
    // Runtime source contains no docs/tests/scripts in dist.
    expect(allDistFiles).toEqual(
      EXPECTED_RUNTIME_ENTRIES.flatMap((entry) => {
        const sourcePath = path.join(REPO_ROOT, entry);
        return fs.statSync(sourcePath).isFile() ? [entry] : collectFiles(REPO_ROOT, entry);
      }).sort(),
    );
    // Build output uses the production exported allowlist.
    expect(fs.readdirSync(DIST_DIR).sort()).toEqual(
      [...EXPORTED_RUNTIME_ENTRIES].sort(),
    );
  });

  it('cleans stale dist content before copying', () => {
    const tempRoot = createTempFixture();
    try {
      fs.mkdirSync(path.join(tempRoot, 'dist'), { recursive: true });
      fs.writeFileSync(path.join(tempRoot, 'dist', 'stale.txt'), 'old');
      execFileSync(process.execPath, ['scripts/build-space.mjs'], {
        cwd: tempRoot,
        stdio: 'pipe',
      });
      expect(fs.existsSync(path.join(tempRoot, 'dist', 'stale.txt'))).toBe(false);
      expect(fs.existsSync(path.join(tempRoot, 'dist', 'index.html'))).toBe(true);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('fails with a German error when a required runtime source is missing', () => {
    const tempRoot = createTempFixture(['manifest.webmanifest']);
    try {
      let failure;
      try {
        execFileSync(process.execPath, ['scripts/build-space.mjs'], {
          cwd: tempRoot,
          stdio: 'pipe',
        });
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeTruthy();
      expect(failure.status).toBe(1);
      expect(String(failure.stderr)).toContain('manifest.webmanifest');
      expect(String(failure.stderr)).toContain('fehlen');
      expect(fs.existsSync(path.join(tempRoot, 'dist'))).toBe(false);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('does not include tests or docs in the repository runtime source list', () => {
    const runtimeFiles = EXPECTED_RUNTIME_ENTRIES.flatMap((entry) => {
      const absolute = path.join(REPO_ROOT, entry);
      return fs.statSync(absolute).isFile() ? [entry] : listRepoFiles(entry);
    });
    expect(runtimeFiles).not.toContain('tests/helpers/app.js');
    expect(runtimeFiles.some((file) => file.startsWith('docs/'))).toBe(false);
  });

  it('defines the fast/full gate scripts with exact composition (FR-1, FR-2, FR-5, NFR-1, NFR-3)', () => {
    const packageJson = JSON.parse(readRepoText('package.json'));
    expect(packageJson.scripts).toMatchObject({
      lint: 'eslint .',
      duplication: 'jscpd --config .jscpd.json src',
      'build:space': 'node scripts/build-space.js',
      'verify:space': 'node scripts/verify-space.js',
      'check:space':
        'npm run lint && npm run duplication && npm run test:unit && npm run build:space && npm run verify:space',
      'test:unit': 'vitest run --config tests/vitest.config.js',
      'test:e2e': 'playwright test --config tests/playwright.config.js',
      test: 'npm run test:unit && npm run test:e2e',
      check:
        'npm run check:space && npm run test:e2e && npm audit --omit=dev --audit-level=high',
    });
    expect(packageJson.scripts['check:space']).not.toMatch(/playwright|test:e2e|audit/i);
    expect(packageJson.scripts.check).toContain('npm run check:space');
    expect(packageJson.scripts.check).toContain('npm run test:e2e');
    expect(packageJson.scripts.check).toContain('npm audit --omit=dev --audit-level=high');
    expect(packageJson.dependencies ?? {}).toEqual({});
    expect(repoFileExists('package-lock.json')).toBe(true);
  });

  it('keeps the HF Space static/OAuth front matter and precise app_build_command (FR-1)', () => {
    const readme = readRepoText('README.md');
    const match = readme.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    expect(match, 'README.md braucht YAML-Frontmatter').not.toBeNull();
    const lines = match[1].split(/\r?\n/).map((line) => line.trimEnd());
    expect(lines).toEqual(
      expect.arrayContaining([
        'sdk: static',
        'app_file: dist/index.html',
        `app_build_command: ${EXPECTED_BUILD_COMMAND}`,
        'hf_oauth: true',
        'hf_oauth_expiration_minutes: 480',
        'hf_oauth_scopes:',
        '  - inference-api',
      ]),
    );
    expect(lines.filter((line) => line.startsWith('app_build_command:'))).toEqual([
      `app_build_command: ${EXPECTED_BUILD_COMMAND}`,
    ]);
    expect(lines).not.toContain('app_build_command: npm run build:space');
  });

  it('removes the GitHub automation directory and files (FR-4, NFR-2)', () => {
    expect(repoFileExists('.github')).toBe(false);
    expect(fs.existsSync(path.join(REPO_ROOT, '.github'))).toBe(false);
    expect(fs.readdirSync(REPO_ROOT)).not.toContain('.github');
    for (const removedPath of [
      '.github/workflows/ci.yml',
      '.github/workflows/codeql.yml',
      '.github/dependabot.yml',
      '.github/workflows/pages.yml',
    ]) {
      expect(repoFileExists(removedPath), removedPath).toBe(false);
    }
    expect(listRepoFiles('.github')).toEqual([]);
    const buildScript = readRepoText(SCRIPT_PATH);
    expect(buildScript).not.toMatch(/\.github|codeql|dependabot/i);
    const packageJson = JSON.parse(readRepoText('package.json'));
    expect(JSON.stringify(packageJson.scripts)).not.toMatch(
      /github|codeql|dependabot/i,
    );
  });
});
