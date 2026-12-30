import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REQUIRED_ENTRIES,
  stageSite,
} from '../../../scripts/stage-site.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..');
const SCRIPT_PATH = path.join(REPO_ROOT, 'scripts', 'stage-site.mjs');

const FIXTURE_FILES = {
  'index.html': '<!DOCTYPE html><html><body>fixture</body></html>\n',
  'manifest.webmanifest': '{"name":"fixture"}\n',
  'sw.js': "const CACHE_VERSION = 'v8';\n",
  '_headers': "/*\n  X-Content-Type-Options: nosniff\n",
};

const FIXTURE_DIR_ENTRIES = {
  styles: 'styles/app.css',
  icons: 'icons/icon-192.png',
  src: 'src/smarter-eat/app-shell/boundary/app-shell.js',
  vendor: 'vendor/pglite/VERSION.txt',
};

const EXCLUDED_FILES = [
  'tests/e2e/example.spec.js',
  'docs/guide.md',
  '.github/workflows/cloudflare.yml',
  'scripts/stage-site.mjs',
  'node_modules/pkg/index.js',
  'package.json',
  'package-lock.json',
  'wrangler.jsonc',
  '.gitignore',
  'README.md',
];

const tempRoots = [];

async function makeTempDir(prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

async function pathExists(target) {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function collectFiles(root) {
  const results = [];
  const walk = async (currentDir) => {
    for (const entry of await fs.readdir(currentDir, { withFileTypes: true })) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else {
        results.push(path.relative(root, fullPath).split(path.sep).join('/'));
      }
    }
  };
  await walk(root);
  return results.sort();
}

function fixtureStagedFiles() {
  return [...Object.keys(FIXTURE_FILES), ...Object.values(FIXTURE_DIR_ENTRIES)].sort();
}

async function writeFile(root, relativePath, content = `${relativePath} fixture content\n`) {
  const fullPath = path.join(root, relativePath);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, content);
}

async function createFixtureRepo() {
  const root = await makeTempDir('smarter-eat-stage-repo-');
  for (const [name, content] of Object.entries(FIXTURE_FILES)) {
    await fs.writeFile(path.join(root, name), content);
  }
  for (const nested of Object.values(FIXTURE_DIR_ENTRIES)) {
    await writeFile(root, nested);
  }
  for (const excluded of EXCLUDED_FILES) {
    await writeFile(root, excluded);
  }
  return root;
}

async function fixtureWithScript() {
  const root = await createFixtureRepo();
  await fs.mkdir(path.join(root, 'scripts'), { recursive: true });
  await fs.copyFile(SCRIPT_PATH, path.join(root, 'scripts', 'stage-site.mjs'));
  return root;
}

function tempSiblingNames(entries) {
  return entries.filter((name) => /\.tmp-/.test(name));
}

afterEach(async () => {
  await Promise.all(
    tempRoots.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('Shared staging script (FR-2, NFR-2, NFR-4)', () => {
  it('FR-2/NFR-4: copies only allow-listed runtime entries byte-for-byte and excludes tooling/docs', async () => {
    const root = await createFixtureRepo();
    const target = path.join(root, '_site');

    const result = await stageSite({ repoRoot: root, targetDir: target });

    expect(Object.isFrozen(REQUIRED_ENTRIES)).toBe(true);
    expect(REQUIRED_ENTRIES).toEqual([
      'index.html',
      'manifest.webmanifest',
      'sw.js',
      '_headers',
      'styles',
      'icons',
      'src',
      'vendor',
    ]);
    expect(result.targetDir).toBe(path.resolve(target));
    expect(result.entries).toEqual([...REQUIRED_ENTRIES]);

    const targetTopLevel = (await fs.readdir(target)).sort();
    expect(targetTopLevel).toEqual([...REQUIRED_ENTRIES].sort());

    const stagedFiles = await collectFiles(target);
    expect(stagedFiles).toEqual(fixtureStagedFiles());
    for (const relativePath of stagedFiles) {
      expect(
        await fs.readFile(path.join(target, relativePath)),
        `${relativePath} muss unverändert kopiert werden`,
      ).toEqual(await fs.readFile(path.join(root, relativePath)));
    }
    expect(await fs.readFile(path.join(target, '_headers'))).toEqual(
      await fs.readFile(path.join(root, '_headers')),
    );

    for (const excluded of EXCLUDED_FILES) {
      expect(
        await pathExists(path.join(target, excluded)),
        `${excluded} darf nicht gestaged werden`,
      ).toBe(false);
    }
    expect(await pathExists(path.join(target, 'tests'))).toBe(false);
    expect(await pathExists(path.join(target, 'docs'))).toBe(false);
    expect(await pathExists(path.join(target, '.github'))).toBe(false);
    expect(await pathExists(path.join(target, 'scripts'))).toBe(false);
    expect(await pathExists(path.join(target, 'node_modules'))).toBe(false);
    expect(await pathExists(path.join(target, 'package.json'))).toBe(false);
    expect(await pathExists(path.join(target, 'wrangler.jsonc'))).toBe(false);
    expect(tempSiblingNames(await fs.readdir(root))).toEqual([]);
  });

  it('FR-2/NFR-2: removes stale files and directories from a previous staged site', async () => {
    const root = await createFixtureRepo();
    const target = path.join(root, '_site');
    await writeFile(target, 'stale-file.txt', 'stale');
    await writeFile(target, 'stale-dir/old.txt', 'stale');
    await writeFile(target, 'styles/old.css', 'stale');

    await stageSite({ repoRoot: root, targetDir: target });

    expect(await pathExists(path.join(target, 'stale-file.txt'))).toBe(false);
    expect(await pathExists(path.join(target, 'stale-dir'))).toBe(false);
    expect(await pathExists(path.join(target, 'styles/old.css'))).toBe(false);
    expect(await collectFiles(target)).toEqual(fixtureStagedFiles());
  });

  it('FR-2/NFR-2: repeated staging is idempotent and keeps _headers byte-identical', async () => {
    const root = await createFixtureRepo();
    const target = path.join(root, '_site');

    await stageSite({ repoRoot: root, targetDir: target });
    const firstSnapshot = await Promise.all(
      (await collectFiles(target)).map(async (relativePath) => ({
        relativePath,
        content: await fs.readFile(path.join(target, relativePath)),
      })),
    );

    const secondResult = await stageSite({ repoRoot: root, targetDir: target });
    expect(secondResult.entries).toEqual([...REQUIRED_ENTRIES]);
    expect(await collectFiles(target)).toEqual(fixtureStagedFiles());
    expect(await fs.readFile(path.join(target, '_headers'))).toEqual(
      await fs.readFile(path.join(root, '_headers')),
    );
    const secondSnapshot = await Promise.all(
      (await collectFiles(target)).map(async (relativePath) => ({
        relativePath,
        content: await fs.readFile(path.join(target, relativePath)),
      })),
    );
    expect(secondSnapshot).toEqual(firstSnapshot);
    expect(tempSiblingNames(await fs.readdir(root))).toEqual([]);
  });

  it('FR-2/NFR-2: missing required inputs reject without creating or destroying _site', async () => {
    for (const missing of ['_headers', 'index.html']) {
      const absentRoot = await createFixtureRepo();
      await fs.rm(path.join(absentRoot, missing));
      const absentTarget = path.join(absentRoot, '_site');
      await expect(
        stageSite({ repoRoot: absentRoot, targetDir: absentTarget }),
        `fehlende Eingabe ${missing}`,
      ).rejects.toThrow(missing);
      expect(await pathExists(absentTarget)).toBe(false);
      expect(tempSiblingNames(await fs.readdir(absentRoot))).toEqual([]);

      const existingRoot = await createFixtureRepo();
      const existingTarget = path.join(existingRoot, '_site');
      await stageSite({ repoRoot: existingRoot, targetDir: existingTarget });
      await writeFile(existingTarget, 'keep.txt', 'prior valid site');
      await fs.rm(path.join(existingRoot, missing));

      await expect(
        stageSite({ repoRoot: existingRoot, targetDir: existingTarget }),
      ).rejects.toThrow(missing);

      expect(
        await fs.readFile(path.join(existingTarget, 'keep.txt'), 'utf8'),
      ).toBe('prior valid site');
      expect(await collectFiles(existingTarget)).toEqual(
        [...fixtureStagedFiles(), 'keep.txt'].sort(),
      );
      expect(tempSiblingNames(await fs.readdir(existingRoot))).toEqual([]);
    }
  });

  it('NFR-2: copy failures clean up temporary staging and keep the previous _site intact', async () => {
    const root = await createFixtureRepo();
    const target = path.join(root, '_site');
    await stageSite({ repoRoot: root, targetDir: target });
    await writeFile(target, 'keep.txt', 'prior valid site');
    await fs.rm(path.join(root, '_headers'));
    await fs.symlink(path.join(root, 'broken-target'), path.join(root, '_headers'));

    await expect(stageSite({ repoRoot: root, targetDir: target })).rejects.toThrow(
      /Unsupported staging input type/,
    );

    expect(await fs.readFile(path.join(target, 'keep.txt'), 'utf8')).toBe(
      'prior valid site',
    );
    expect(await collectFiles(target)).toEqual(
      [...fixtureStagedFiles(), 'keep.txt'].sort(),
    );
    expect(tempSiblingNames(await fs.readdir(root))).toEqual([]);
  });

  it('FR-2/NFR-2: rejects unsafe target paths such as repo root, filesystem root, ancestors and required inputs', async () => {
    const root = await createFixtureRepo();

    await expect(stageSite({ repoRoot: root, targetDir: root })).rejects.toThrow(
      /repository root/i,
    );
    await expect(
      stageSite({ repoRoot: root, targetDir: path.parse(root).root }),
    ).rejects.toThrow(/filesystem root/i);
    await expect(
      stageSite({ repoRoot: root, targetDir: path.dirname(root) }),
    ).rejects.toThrow(/ancestor/i);
    await expect(
      stageSite({ repoRoot: root, targetDir: path.join(root, 'styles', 'nested') }),
    ).rejects.toThrow(/required input/i);

    const fileTarget = path.join(root, 'not-a-directory');
    await fs.writeFile(fileTarget, 'file');
    await expect(
      stageSite({ repoRoot: root, targetDir: fileTarget }),
    ).rejects.toThrow(/not a directory/i);

    // The target must never replace or corrupt a required source directory.
    const requiredStylesDir = path.join(root, 'styles');
    await expect(
      stageSite({ repoRoot: root, targetDir: requiredStylesDir }),
    ).rejects.toThrow(/required input/i);
    expect(
      await fs.readFile(path.join(root, 'styles', 'app.css'), 'utf8'),
    ).toBe('styles/app.css fixture content\n');
  });

  it('FR-2: stages the real repository into a clean runtime-only _site including _headers', async () => {
    const parent = await makeTempDir('smarter-eat-real-stage-');
    const target = path.join(parent, '_site');

    const result = await stageSite({ repoRoot: REPO_ROOT, targetDir: target });

    expect(result.targetDir).toBe(path.resolve(target));
    expect((await fs.readdir(target)).sort()).toEqual([...REQUIRED_ENTRIES].sort());
    expect(await pathExists(path.join(target, '_headers'))).toBe(true);
    expect(await fs.readFile(path.join(target, '_headers'))).toEqual(
      await fs.readFile(path.join(REPO_ROOT, '_headers')),
    );

    const expectedFiles = [];
    for (const entry of REQUIRED_ENTRIES) {
      const entryPath = path.join(REPO_ROOT, entry);
      const stats = await fs.stat(entryPath);
      if (stats.isDirectory()) {
        for (const relativePath of await collectFiles(entryPath)) {
          expectedFiles.push(`${entry}/${relativePath}`);
        }
      } else {
        expectedFiles.push(entry);
      }
    }
    expectedFiles.sort();
    const stagedFiles = await collectFiles(target);
    expect(stagedFiles).toEqual(expectedFiles);
    for (const relativePath of stagedFiles) {
      expect(
        await fs.readFile(path.join(target, relativePath)),
        `${relativePath} muss byte-identisch sein`,
      ).toEqual(await fs.readFile(path.join(REPO_ROOT, relativePath)));
    }

    for (const excluded of [
      'tests/static-server.mjs',
      'docs/arc42/arc42.md',
      'package.json',
      'package-lock.json',
      '.github/workflows/cloudflare.yml',
      'scripts/stage-site.mjs',
      'wrangler.jsonc',
      'node_modules/@playwright/test/package.json',
    ]) {
      expect(
        await pathExists(path.join(target, excluded)),
        `${excluded} darf nicht in _site sein`,
      ).toBe(false);
    }
    expect(await pathExists(path.join(target, 'sw.js'))).toBe(true);
  }, 30000);

  it('FR-2/NFR-4: stage-site uses Node built-in modules only and has no runtime imports', async () => {
    const source = await fs.readFile(SCRIPT_PATH, 'utf8');
    const importSpecifiers = [
      ...source.matchAll(
        /^\s*import\s+(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm,
      ),
    ].map((match) => match[1]);

    expect(importSpecifiers.length).toBeGreaterThan(0);
    for (const specifier of importSpecifiers) {
      expect(specifier, 'nur Node-Built-ins erlaubt').toMatch(/^node:/);
    }
    expect(new Set(importSpecifiers)).toEqual(
      new Set(['node:fs/promises', 'node:path', 'node:url']),
    );
    expect(source).not.toMatch(/\brequire\s*\(/);
    expect(source).not.toMatch(/\bimport\s*\(/);
    expect(source).not.toMatch(/from\s+['"][^'"]*\/(?:src|vendor)\//);
  });

  it('FR-2/NFR-2: CLI stages the fixture repo and exits non-zero on missing input', async () => {
    const root = await fixtureWithScript();
    const happy = spawnSync(process.execPath, ['scripts/stage-site.mjs'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(happy.status).toBe(0);
    expect(happy.stdout).toContain('Staged site into');
    expect(await collectFiles(path.join(root, '_site'))).toEqual(
      fixtureStagedFiles(),
    );

    await writeFile(path.join(root, '_site'), 'keep.txt', 'prior valid site');
    await fs.rm(path.join(root, '_headers'));
    const failed = spawnSync(process.execPath, ['scripts/stage-site.mjs'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('Failed to stage site');
    expect(failed.stderr).toContain('_headers');
    expect(failed.stdout).not.toContain('Staged site into');
    expect(await fs.readFile(path.join(root, '_site', 'keep.txt'), 'utf8')).toBe(
      'prior valid site',
    );
    expect(await collectFiles(path.join(root, '_site'))).toEqual(
      [...fixtureStagedFiles(), 'keep.txt'].sort(),
    );
    expect(tempSiblingNames(await fs.readdir(root))).toEqual([]);
  });
});
