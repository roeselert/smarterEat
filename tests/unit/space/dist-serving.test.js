import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RUNTIME_ENTRIES } from '../../../scripts/build-space.js';
import { httpRequest, startDistServer } from '../../helpers/dist-server.js';
import {
  createCliFixture,
  removeTempSpaceProject,
  runNode,
} from '../../helpers/space-fixture.js';

function distFiles(root, relative = '', result = []) {
  for (const dirent of fs.readdirSync(path.join(root, relative), {
    withFileTypes: true,
  })) {
    const childRelative = relative
      ? `${relative}/${dirent.name}`
      : dirent.name;
    if (dirent.isDirectory()) {
      distFiles(root, childRelative, result);
    } else {
      result.push(childRelative);
    }
  }
  return result.sort();
}

describe('dist/ served as the Space document root (FR-3, NFR-2)', () => {
  let fixtureRoot;
  let distRoot;
  let serverHandle;

  beforeAll(async () => {
    fixtureRoot = createCliFixture({
      entries: RUNTIME_ENTRIES,
      copyActualRuntime: true,
    });
    const build = runNode(fixtureRoot, ['scripts/build-space.js']);
    expect(build.status, build.stderr).toBe(0);
    const verify = runNode(fixtureRoot, ['scripts/verify-space.js']);
    expect(verify.status, verify.stderr).toBe(0);

    distRoot = path.join(fixtureRoot, 'dist');
    expect(fs.readdirSync(distRoot).sort()).toEqual(
      [...RUNTIME_ENTRIES].sort(),
    );
    serverHandle = await startDistServer(distRoot);
  });

  afterAll(async () => {
    if (serverHandle) {
      await serverHandle.close();
    }
    if (fixtureRoot) {
      removeTempSpaceProject(fixtureRoot);
    }
  });

  it('serves /, runtime entry files and runtime assets with 200', async () => {
    const expectedContentTypes = [
      ['/', 'text/html'],
      ['/index.html', 'text/html'],
      ['/manifest.webmanifest', 'application/manifest+json'],
      ['/sw.js', 'text/javascript'],
      ['/styles/app.css', 'text/css'],
      ['/icons/icon-192.png', 'image/png'],
      ['/icons/icon-512.png', 'image/png'],
      ['/src/smarter-eat/app-shell/boundary/app-shell.js', 'text/javascript'],
      ['/vendor/pglite/pglite.wasm', 'application/wasm'],
    ];
    for (const [requestPath, contentType] of expectedContentTypes) {
      const response = await httpRequest(serverHandle.baseUrl, requestPath);
      expect(response.status, requestPath).toBe(200);
      expect(response.headers['content-type'], requestPath).toContain(
        contentType,
      );
      expect(response.body.length, requestPath).toBeGreaterThan(0);
    }

    for (const relativePath of distFiles(distRoot)) {
      const encodedPath = `/${relativePath
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/')}`;
      const response = await httpRequest(serverHandle.baseUrl, encodedPath);
      expect(response.status, encodedPath).toBe(200);
    }
  });

  it('returns 404 for repository files and non-runtime paths outside dist/', async () => {
    const disallowedPaths = [
      '/docs',
      '/docs/',
      '/docs/handoffs/hf-native-pipeline/design.md',
      '/docs/handoffs/hf-static-space/design.md',
      '/tests',
      '/tests/',
      '/tests/e2e/space-deployment.spec.js',
      '/tests/unit/space/verify-space.test.js',
      '/tests/static-server.mjs',
      '/scripts',
      '/scripts/verify-space.js',
      '/scripts/build-space.js',
      '/README.md',
      '/AGENT.md',
      '/intent.md',
      '/package.json',
      '/package-lock.json',
      '/eslint.config.js',
      '/.jscpd.json',
      '/.gitignore',
      '/.github',
      '/.github/workflows/ci.yml',
      '/.github/workflows/codeql.yml',
      '/.github/dependabot.yml',
      '/.githooks',
      '/.githooks/pre-commit',
      '/.githooks/pre-push',
      '/.opencode',
      '/coverage',
      '/coverage/index.html',
      '/playwright-report',
      '/playwright-report/index.html',
      '/test-results',
      '/node_modules/vitest/package.json',
      '/dist/index.html',
    ];
    for (const requestPath of disallowedPaths) {
      const response = await httpRequest(serverHandle.baseUrl, requestPath);
      expect(response.status, requestPath).toBe(404);
    }
  });

  it('returns 404 for path traversal attempts escaping the dist root', async () => {
    const traversalPaths = [
      '/../README.md',
      '/../package.json',
      '/%2e%2e/README.md',
      '/%2e%2e/%2e%2e/etc/passwd',
      '/src/../README.md',
      '/src/../../package.json',
      '/src/%2e%2e/%2e%2e/README.md',
      '/..%5cREADME.md',
    ];
    for (const requestPath of traversalPaths) {
      const response = await httpRequest(serverHandle.baseUrl, requestPath);
      expect(response.status, requestPath).toBe(404);
    }
  });

  it('rejects non-GET/HEAD methods without serving files', async () => {
    const response = await httpRequest(
      serverHandle.baseUrl,
      '/index.html',
      'POST',
    );
    expect(response.status).toBe(405);
  });
});
