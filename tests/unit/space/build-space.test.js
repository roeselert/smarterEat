import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { REPO_ROOT, listRepoFiles, readRepoText } from '../../helpers/repo.js';

const RUNTIME_ENTRIES = [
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
  for (const entry of RUNTIME_ENTRIES) {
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

describe('scripts/build-space.js static Space build (FR-18, NFR-7)', () => {
  it('uses only Node built-ins and exports buildSpace', () => {
    const source = readRepoText(SCRIPT_PATH);
    const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
    expect(imports.sort()).toEqual(['node:fs', 'node:path', 'node:url']);
    expect(source).toContain('export function buildSpace()');
    expect(source).not.toMatch(/require\s*\(/);
  });

  it('builds dist/ with exactly the runtime files and directories', () => {
    cleanupDist();
    execFileSync(process.execPath, [SCRIPT_PATH], { cwd: REPO_ROOT, stdio: 'pipe' });

    const topLevel = fs.readdirSync(DIST_DIR).sort();
    expect(topLevel).toEqual([...RUNTIME_ENTRIES].sort());

    for (const entry of RUNTIME_ENTRIES) {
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
      RUNTIME_ENTRIES.flatMap((entry) => {
        const sourcePath = path.join(REPO_ROOT, entry);
        return fs.statSync(sourcePath).isFile() ? [entry] : collectFiles(REPO_ROOT, entry);
      }).sort(),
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
      expect(fs.existsSync(path.join(tempRoot, 'dist'))).toBe(false);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('does not include tests or docs in the repository runtime source list', () => {
    const runtimeFiles = RUNTIME_ENTRIES.flatMap((entry) => {
      const absolute = path.join(REPO_ROOT, entry);
      return fs.statSync(absolute).isFile() ? [entry] : listRepoFiles(entry);
    });
    expect(runtimeFiles).not.toContain('tests/helpers/app.js');
    expect(runtimeFiles.some((file) => file.startsWith('docs/'))).toBe(false);
  });
});
