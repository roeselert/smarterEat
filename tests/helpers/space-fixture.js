import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO_ROOT } from './repo.js';

export const VALID_SPACE_README = `---
title: smarterEat
emoji: 🥗
colorFrom: green
colorTo: blue
sdk: static
app_file: dist/index.html
app_build_command: npm ci --include=dev && npm run check:space
hf_oauth: true
hf_oauth_expiration_minutes: 480
hf_oauth_scopes:
  - inference-api
---

# Fixture README

Fixture content for the static Space tests.
`;

export function createTempSpaceProject(prefix = 'smarter-eat-space-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeTempSpaceProject(root) {
  fs.rmSync(root, { recursive: true, force: true });
}

export function writeRuntimeSourceTree(root, entries) {
  for (const entry of entries) {
    const target = path.join(root, entry);
    if (entry.includes('.')) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, `fixture:${entry}`);
    } else {
      fs.mkdirSync(path.join(target, 'nested'), { recursive: true });
      fs.writeFileSync(path.join(target, 'nested', 'file.txt'), `fixture:${entry}`);
    }
  }
}

export function copyRuntimeFromRepo(root, entries) {
  for (const entry of entries) {
    fs.cpSync(path.join(REPO_ROOT, entry), path.join(root, entry), {
      recursive: true,
    });
  }
}

export function buildDistFromSources(root, entries) {
  const distPath = path.join(root, 'dist');
  fs.rmSync(distPath, { recursive: true, force: true });
  fs.mkdirSync(distPath, { recursive: true });
  for (const entry of entries) {
    fs.cpSync(path.join(root, entry), path.join(distPath, entry), {
      recursive: true,
    });
  }
  return distPath;
}

export function copyProductionSpaceScripts(root) {
  const scriptsDir = path.join(root, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  for (const file of ['build-space.js', 'verify-space.js']) {
    fs.copyFileSync(
      path.join(REPO_ROOT, 'scripts', file),
      path.join(scriptsDir, file),
    );
  }
}

export function createVerifyFixture({
  entries,
  readme = VALID_SPACE_README,
  buildDist = true,
}) {
  const root = createTempSpaceProject('smarter-eat-verify-');
  if (readme !== null) {
    fs.writeFileSync(path.join(root, 'README.md'), readme);
  }
  writeRuntimeSourceTree(root, entries);
  if (buildDist) {
    buildDistFromSources(root, entries);
  }
  return root;
}

export function createCliFixture({ entries, copyActualRuntime = false }) {
  const root = createTempSpaceProject('smarter-eat-cli-');
  fs.writeFileSync(path.join(root, 'README.md'), VALID_SPACE_README);
  copyProductionSpaceScripts(root);
  if (copyActualRuntime) {
    copyRuntimeFromRepo(root, entries);
  } else {
    writeRuntimeSourceTree(root, entries);
  }
  return root;
}

export function runNode(cwd, args) {
  return spawnSync(process.execPath, args, {
    cwd,
    encoding: 'utf8',
  });
}

export function collectTree(root, relative = '', result = []) {
  for (const dirent of fs.readdirSync(path.join(root, relative), {
    withFileTypes: true,
  })) {
    const childRelative = relative
      ? `${relative}/${dirent.name}`
      : dirent.name;
    if (dirent.isDirectory()) {
      result.push(`${childRelative}/`);
      collectTree(root, childRelative, result);
    } else {
      const content = fs.readFileSync(
        path.join(root, childRelative),
        'base64',
      );
      result.push(`${childRelative}:${content}`);
    }
  }
  return result.sort();
}
