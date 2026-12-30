import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(scriptDir, '..');

export const REQUIRED_ENTRIES = Object.freeze([
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  '_headers',
  'styles',
  'icons',
  'src',
  'vendor',
]);

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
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

async function copyEntry(source, destination) {
  const stats = await fs.lstat(source);
  if (stats.isDirectory()) {
    await fs.cp(source, destination, { recursive: true, dereference: true });
    return;
  }
  if (stats.isFile()) {
    await fs.copyFile(source, destination);
    return;
  }
  throw new Error(`Unsupported staging input type: ${source}`);
}

export async function stageSite({ repoRoot = defaultRepoRoot, targetDir } = {}) {
  const resolvedRepoRoot = path.resolve(repoRoot);
  const resolvedTargetDir =
    targetDir === undefined
      ? path.join(resolvedRepoRoot, '_site')
      : path.resolve(targetDir);

  const repoStats = await fs.stat(resolvedRepoRoot).catch(() => null);
  if (!repoStats || !repoStats.isDirectory()) {
    throw new Error(`Repository root is not a directory: ${resolvedRepoRoot}`);
  }

  const missingEntries = [];
  for (const entry of REQUIRED_ENTRIES) {
    const entryPath = path.join(resolvedRepoRoot, entry);
    const entryStats = await fs.lstat(entryPath).catch(() => null);
    if (!entryStats) {
      missingEntries.push(entry);
    }
  }
  if (missingEntries.length > 0) {
    throw new Error(
      `Missing required staging input(s): ${missingEntries.join(', ')}`,
    );
  }

  if (resolvedTargetDir === resolvedRepoRoot) {
    throw new Error('Refusing to stage into the repository root');
  }
  if (resolvedTargetDir === path.parse(resolvedTargetDir).root) {
    throw new Error(`Refusing to stage into filesystem root: ${resolvedTargetDir}`);
  }
  if (isInside(resolvedTargetDir, resolvedRepoRoot)) {
    throw new Error(
      `Refusing to stage into an ancestor of the repository root: ${resolvedTargetDir}`,
    );
  }
  for (const entry of REQUIRED_ENTRIES) {
    const entryPath = path.join(resolvedRepoRoot, entry);
    if (resolvedTargetDir === entryPath || isInside(entryPath, resolvedTargetDir)) {
      throw new Error(`Refusing to stage into required input: ${resolvedTargetDir}`);
    }
  }

  if (await pathExists(resolvedTargetDir)) {
    const targetStats = await fs.lstat(resolvedTargetDir);
    if (!targetStats.isDirectory()) {
      throw new Error(`Target path exists and is not a directory: ${resolvedTargetDir}`);
    }
  }

  const targetParent = path.dirname(resolvedTargetDir);
  await fs.mkdir(targetParent, { recursive: true });
  const tempDir = await fs.mkdtemp(
    path.join(targetParent, `.${path.basename(resolvedTargetDir)}.tmp-`),
  );
  let previousDir = null;

  try {
    for (const entry of REQUIRED_ENTRIES) {
      const source = path.join(resolvedRepoRoot, entry);
      const destination = path.join(tempDir, entry);
      await copyEntry(source, destination);
    }

    if (await pathExists(resolvedTargetDir)) {
      previousDir = `${tempDir}.previous`;
      await fs.rename(resolvedTargetDir, previousDir);
    }

    try {
      await fs.rename(tempDir, resolvedTargetDir);
    } catch (error) {
      if (previousDir) {
        await fs.rename(previousDir, resolvedTargetDir).catch(() => {});
        previousDir = null;
      }
      throw error;
    }

    if (previousDir) {
      await fs.rm(previousDir, { recursive: true, force: true }).catch(() => {});
      previousDir = null;
    }

    return { targetDir: resolvedTargetDir, entries: [...REQUIRED_ENTRIES] };
  } catch (error) {
    if (previousDir && !(await pathExists(resolvedTargetDir))) {
      await fs.rename(previousDir, resolvedTargetDir).catch(() => {});
    }
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    const result = await stageSite();
    console.log(`Staged site into ${result.targetDir}`);
  } catch (error) {
    console.error(
      `Failed to stage site: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
