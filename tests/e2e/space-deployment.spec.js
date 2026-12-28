import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import {
  REPO_ROOT,
  listRepoFiles,
  readRepoText,
  repoFileExists,
} from '../helpers/repo.js';

const EXPECTED_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://huggingface.co https://router.huggingface.co; object-src 'none'; base-uri 'self'; manifest-src 'self'; worker-src 'self'";
const EXPECTED_BUILD_COMMAND =
  'npm ci --include=dev && npm run check:space';
const ACTIVE_GITHUB_CONFIG_REFERENCE =
  /\.github\/(?:workflows|dependabot)|github\/codeql-action|actions\/checkout|GitHub Actions|GitHub Pages|\b_site\b/i;

function readFrontMatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  expect(match, 'README.md muss YAML-Frontmatter besitzen').not.toBeNull();
  return match[1];
}

function runtimeFiles() {
  return [
    'index.html',
    'manifest.webmanifest',
    ...listRepoFiles('styles'),
    ...listRepoFiles('icons'),
    ...listRepoFiles('src'),
    ...listRepoFiles('vendor'),
  ];
}

function parsePrecacheUrls(swSource) {
  const block = swSource.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
  expect(block, 'PRECACHE_URLS muss als Array definiert sein').not.toBeNull();
  return [...block[1].matchAll(/'\.\/([^']+)'/g)].map((match) => match[1]);
}

function expectExecutable(relativePath) {
  const fullPath = path.join(REPO_ROOT, relativePath);
  expect(fs.existsSync(fullPath), `${relativePath} fehlt`).toBe(true);
  const mode = fs.statSync(fullPath).mode;
  expect(mode & 0o111, `${relativePath} muss ausführbar sein`).not.toBe(0);
}

test.describe('Static Hugging Face Space deployment contract', () => {
  test('FR-1/FR-2/FR-5: README front matter, scripts and hooks describe the HF Space build gate', async () => {
    const readme = readRepoText('README.md');
    const frontMatter = readFrontMatter(readme);
    const lines = frontMatter.split(/\r?\n/).map((line) => line.trimEnd());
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
    expect(
      lines.filter((line) => line.startsWith('app_build_command:')),
    ).toEqual([`app_build_command: ${EXPECTED_BUILD_COMMAND}`]);
    expect(lines).not.toContain('app_build_command: npm run build:space');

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
    expect(packageJson.scripts['check:space']).not.toMatch(
      /playwright|test:e2e|audit/i,
    );
    expect(packageJson.dependencies ?? {}).toEqual({});
    expect(repoFileExists('package-lock.json')).toBe(true);

    const buildScript = readRepoText('scripts/build-space.js');
    expect(buildScript).toContain('export const RUNTIME_ENTRIES = Object.freeze(');
    expect(buildScript).toContain("'index.html'");
    expect(buildScript).toContain("'manifest.webmanifest'");
    expect(buildScript).toContain("'sw.js'");
    expect(buildScript).toContain("'styles'");
    expect(buildScript).toContain("'icons'");
    expect(buildScript).toContain("'src'");
    expect(buildScript).toContain("'vendor'");
    expect(buildScript).not.toMatch(
      /'tests'|'docs'|'package\.json'|'package-lock\.json'|'scripts'/,
    );
    expect(buildScript).not.toMatch(/\.github|codeql|dependabot/i);
    // Build script uses only Node built-in modules (no bundler dependency).
    const importSpecifiers = [
      ...buildScript.matchAll(/from\s+['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);
    expect(importSpecifiers.sort()).toEqual(
      ['node:fs', 'node:path', 'node:url'].sort(),
    );

    expect(repoFileExists('scripts/verify-space.js')).toBe(true);
    const verifyScript = readRepoText('scripts/verify-space.js');
    expect(verifyScript).toContain('export function verifySpace(');
    expect(verifyScript).toContain('{ projectRoot = defaultProjectRoot } = {}');
    expect(verifyScript).toContain('Verbotener Nicht-Laufzeit');
    expect(verifyScript).toContain('app_build_command');
    expect(verifyScript).not.toMatch(/ci\.yml|codeql\.yml|dependabot\.yml/i);
    const verifyImports = [
      ...verifyScript.matchAll(/from\s+['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);
    expect(verifyImports.sort()).toEqual(
      ['./build-space.js', 'node:fs', 'node:path', 'node:url'].sort(),
    );

    expectExecutable('.githooks/pre-commit');
    const preCommit = readRepoText('.githooks/pre-commit');
    expect(preCommit).toContain('#!/bin/sh');
    expect(preCommit).toContain('set -e');
    expect(preCommit).toContain('npm run lint');
    expect(preCommit).toContain('npm run duplication');

    expectExecutable('.githooks/pre-push');
    const prePush = readRepoText('.githooks/pre-push');
    expect(prePush).toContain('#!/bin/sh');
    expect(prePush).toContain('set -e');
    expect(prePush).toContain('npm run check');

    expect(readme).toContain('Hugging Face Space');
    expect(readme).toContain(EXPECTED_BUILD_COMMAND);
    expect(readme).toContain('npm run check:space');
    expect(readme).toContain('npm run verify:space');
    expect(readme).toContain('npm run check');
    expect(readme).toContain('npm audit --omit=dev --audit-level=high');
    expect(readme).toContain('core.hooksPath .githooks');
    expect(readme).toContain('--directory dist');
    expect(readme).toContain('package-lock.json');
    expect(readme).toMatch(/404/);
    expect(readme).toMatch(/Rollback/i);
    expect(readme).toMatch(/Revert/i);
    expect(readme).toMatch(/umgangen|bypass/i);
  });

  test('FR-4/FR-6/NFR-2/NFR-3: GitHub automation is removed and docs describe HF-only pipeline and local controls', async () => {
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

    const readme = readRepoText('README.md');
    expect(readme).toMatch(/CodeQL/);
    expect(readme).toMatch(/Dependabot/);
    expect(readme).toMatch(/entfernt/);
    expect(readme).toMatch(/npm audit --omit=dev --audit-level=high/);
    expect(readme).toMatch(/package-lock\.json/);
    expect(readme).toMatch(/ESLint/);
    expect(readme).not.toMatch(ACTIVE_GITHUB_CONFIG_REFERENCE);

    const agent = readRepoText('AGENT.md');
    expect(agent).toContain('Hugging Face Static Space');
    expect(agent).toContain(EXPECTED_BUILD_COMMAND);
    expect(agent).toContain('verify:space');
    expect(agent).toContain('RUNTIME_ENTRIES');
    expect(agent).toContain('.githooks/pre-push');
    expect(agent).toContain('core.hooksPath .githooks');
    expect(agent).toMatch(/CodeQL/);
    expect(agent).toMatch(/Dependabot/);
    expect(agent).toMatch(/entfernt/);
    expect(agent).not.toMatch(ACTIVE_GITHUB_CONFIG_REFERENCE);

    const arc42 = readRepoText('docs/arc42/arc42.md');
    expect(arc42).toContain('Hugging Face Space build Job');
    expect(arc42).toContain(EXPECTED_BUILD_COMMAND);
    expect(arc42).toContain('verify:space');
    expect(arc42).toContain('app_file: dist/index.html');
    expect(arc42).toContain('.githooks/pre-push');
    expect(arc42).toMatch(/CodeQL SAST and Dependabot[\s\S]*removed/i);
    expect(arc42).not.toMatch(ACTIVE_GITHUB_CONFIG_REFERENCE);

    // Historical handoffs remain present as historical records.
    expect(repoFileExists('docs/handoffs/hf-static-space/design.md')).toBe(
      true,
    );
    expect(repoFileExists('docs/handoffs/smarter-eat-mvp/design.md')).toBe(
      true,
    );
  });

  test('FR-2/FR-3/NFR-1/NFR-4: dist is excluded from git, ESLint and jscpd while runtime files stay tracked', async () => {
    const gitignoreLines = readRepoText('.gitignore')
      .split(/\r?\n/)
      .map((line) => line.trim());
    expect(gitignoreLines).toContain('dist/');
    expect(gitignoreLines).not.toContain('src/');
    expect(gitignoreLines).not.toContain('vendor/');

    const eslintConfig = readRepoText('eslint.config.js');
    expect(eslintConfig).toMatch(/ignores:\s*\[[^\]]*'dist\/\*\*'/);
    expect(eslintConfig).toContain("'src/**/*.js', 'sw.js'");

    const jscpd = JSON.parse(readRepoText('.jscpd.json'));
    expect(jscpd.ignore).toEqual(expect.arrayContaining(['dist/**', 'vendor/**']));
    expect(jscpd.ignore).not.toContain('src/**');
    expect(jscpd.threshold).toBeLessThanOrEqual(5);
  });

  test('FR-3/NFR-1/NFR-2: static shell uses relative URLs, exact CSP and contains no unsafe DOM/eval/logging/client secret', async () => {
    const indexHtml = readRepoText('index.html');
    expect(indexHtml).toMatch(/<html lang="de">/);
    const cspMatch = indexHtml.match(
      /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/,
    );
    expect(cspMatch, 'CSP-Meta-Tag fehlt').not.toBeNull();
    expect(cspMatch[1]).toBe(EXPECTED_CSP);

    const attributeUrls = [...indexHtml.matchAll(/\b(?:href|src)="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(attributeUrls.length).toBeGreaterThan(0);
    for (const url of attributeUrls) {
      expect(url, `index.html URL muss relativ sein: ${url}`).not.toMatch(
        /^(?:https?:)?\/\//,
      );
      expect(url.startsWith('/'), `index.html URL darf nicht absolut sein: ${url}`).toBe(
        false,
      );
    }
    expect(indexHtml).toContain('href="./manifest.webmanifest"');
    expect(indexHtml).toContain('href="./styles/app.css"');
    expect(indexHtml).toContain(
      'src="./src/smarter-eat/app-shell/boundary/app-shell.js"',
    );

    const manifest = JSON.parse(readRepoText('manifest.webmanifest'));
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    for (const icon of manifest.icons) {
      expect(icon.src).not.toMatch(/^(?:https?:)?\/\//);
      expect(icon.src.startsWith('/')).toBe(false);
    }

    const shellAndStyles = [
      'index.html',
      'manifest.webmanifest',
      'sw.js',
      ...listRepoFiles('styles'),
    ];
    for (const file of shellAndStyles) {
      const source = readRepoText(file);
      expect(source, `${file} lädt externe Assets`).not.toMatch(
        /google-analytics|googletagmanager|fonts\.googleapis|cdn\.|unpkg|jsdelivr|sentry/i,
      );
      expect(source, `${file} nutzt absolute oder Cross-Origin-URLs`).not.toMatch(
        /url\(\s*['"]?(?:https?:)?\/\//i,
      );
    }

    const runtimeSources = [
      ...shellAndStyles,
      ...listRepoFiles('src'),
    ];
    for (const file of runtimeSources) {
      const source = readRepoText(file);
      expect(source, `${file} nutzt innerHTML/outerHTML`).not.toMatch(
        /\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML\s*\(/,
      );
      expect(source, `${file} nutzt document.write`).not.toMatch(
        /document\.write\s*\(/,
      );
      expect(source, `${file} nutzt eval/new Function`).not.toMatch(
        /\beval\s*\(|new\s+Function\s*\(/,
      );
      expect(source, `${file} loggt in die Konsole`).not.toMatch(
        /console\.\w+\s*\(/,
      );
      expect(source, `${file} enthält client_secret`).not.toMatch(
        /client_secret|clientSecret/i,
      );
      expect(
        source,
        `${file} enthält alte editierbare Endpoint-/Token-Steuerelemente`,
      ).not.toMatch(
        /inference-base-url|inference-token|inference-clear-token|Token löschen|Token gespeichert/,
      );
    }
  });

  test('FR-3/FR-9/NFR-1: service worker precaches every runtime file, pins cache version v5 and bypasses OAuth/inference requests', async () => {
    const swSource = readRepoText('sw.js');
    expect(swSource).toContain("const CACHE_VERSION = 'v5';");
    expect(swSource).toContain('const CACHE_NAME = `smarter-eat-shell-${CACHE_VERSION}`;');
    expect(swSource).not.toContain("const CACHE_VERSION = 'v2';");
    expect(swSource).not.toContain("const CACHE_VERSION = 'v3';");

    const precache = parsePrecacheUrls(swSource);
    const expected = runtimeFiles();
    expect([...precache].sort()).toEqual([...expected].sort());
    expect(precache).toEqual(
      expect.arrayContaining([
        'src/smarter-eat/hf-auth/entity/oauth-config.js',
        'src/smarter-eat/hf-auth/control/oauth-flow.js',
        'src/smarter-eat/hf-auth/control/session-lifecycle.js',
        'src/smarter-eat/hf-auth/boundary/oauth-browser.js',
        'src/smarter-eat/hf-auth/boundary/session-store.js',
        'src/smarter-eat/hf-auth/boundary/login-gate.js',
        'src/smarter-eat/hf-auth/boundary/auth-status.js',
        'src/smarter-eat/local-store/boundary/legacy-data.js',
      ]),
    );
    expect(precache).not.toContain('sw.js');
    expect(
      precache.some((url) =>
        /huggingface\.co|\/oauth\/|chat\/completions/i.test(url),
      ),
    ).toBe(false);
    const readme = readRepoText('README.md');
    expect(readme).toMatch(/CACHE_VERSION/);
    expect(readme).toContain("'v5'");
    expect(readme).toMatch(/Schema v2/);
    const agent = readRepoText('AGENT.md');
    expect(agent).toContain('Service Worker Cache v5');

    // Only same-origin GET requests without AI endpoints are intercepted.
    expect(swSource).toMatch(/if\s*\(request\.method\s*!==\s*'GET'\)\s*\{[\s\S]*?return;/);
    expect(swSource).toMatch(
      /if\s*\(url\.origin\s*!==\s*self\.location\.origin\)\s*\{[\s\S]*?return;/,
    );
    expect(swSource).toMatch(
      /if\s*\(url\.pathname\.endsWith\('\/chat\/completions'\)\)\s*\{[\s\S]*?return;/,
    );
    expect(swSource).not.toMatch(/huggingface\.co.*cache\.(?:put|add)/i);
  });
});
