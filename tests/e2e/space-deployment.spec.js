import { test, expect } from '@playwright/test';
import {
  listRepoFiles,
  readRepoText,
  repoFileExists,
} from '../helpers/repo.js';

const EXPECTED_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://huggingface.co https://router.huggingface.co; object-src 'none'; base-uri 'self'; manifest-src 'self'; worker-src 'self'";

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

test.describe('Static Hugging Face Space deployment contract', () => {
  test('FR-18/FR-17: README front matter, build script and CI metadata describe the static Space deployment', async () => {
    const readme = readRepoText('README.md');
    const frontMatter = readFrontMatter(readme);
    const lines = frontMatter.split(/\r?\n/).map((line) => line.trimEnd());
    expect(lines).toEqual(
      expect.arrayContaining([
        'sdk: static',
        'app_file: dist/index.html',
        'app_build_command: npm run build:space',
        'hf_oauth: true',
        'hf_oauth_expiration_minutes: 480',
        'hf_oauth_scopes:',
        '  - inference-api',
      ]),
    );

    // GitHub Pages deployment is replaced; CI, CodeQL, Dependabot and hooks stay.
    expect(repoFileExists('.github/workflows/pages.yml')).toBe(false);
    const ci = readRepoText('.github/workflows/ci.yml');
    expect(ci).toContain('node-version: 22');
    expect(ci).toContain('npm ci');
    expect(ci).toContain('npx playwright install --with-deps chromium');
    expect(ci).toContain('npm run check');
    expect(ci).toContain('npm audit --omit=dev --audit-level=high');
    expect(ci).not.toMatch(/pages|_site|gh-pages/i);
    const codeql = readRepoText('.github/workflows/codeql.yml');
    expect(codeql).toContain('languages: javascript-typescript');
    expect(codeql).toContain('github/codeql-action/init@');
    const dependabot = readRepoText('.github/dependabot.yml');
    expect(dependabot).toMatch(/package-ecosystem:\s*"npm"/);
    expect(dependabot).toMatch(/package-ecosystem:\s*"github-actions"/);
    const preCommit = readRepoText('.githooks/pre-commit');
    expect(preCommit).toContain('npm run lint');
    expect(preCommit).toContain('npm run duplication');

    expect(readme).toContain('Hugging Face Space');
    expect(readme).toContain('npm run build:space');
    expect(readme).toContain('CodeQL');
    expect(readme).toContain('Dependabot');
    expect(readme).not.toMatch(/GitHub Pages deployment/i);

    const packageJson = JSON.parse(readRepoText('package.json'));
    expect(packageJson.scripts['build:space']).toBe(
      'node scripts/build-space.js',
    );
    expect(packageJson.dependencies ?? {}).toEqual({});

    const buildScript = readRepoText('scripts/build-space.js');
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
    // Build script uses only Node built-in modules (no bundler dependency).
    const importSpecifiers = [
      ...buildScript.matchAll(/from\s+['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);
    expect(importSpecifiers.sort()).toEqual(
      ['node:fs', 'node:path', 'node:url'].sort(),
    );
  });

  test('FR-18/NFR-7: dist is excluded from git, ESLint and jscpd while runtime files stay tracked', async () => {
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

  test('FR-1/FR-2/FR-9/NFR-1: static shell uses relative URLs, exact CSP and contains no unsafe DOM/eval/logging/client secret', async () => {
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

  test('FR-17/NFR-1: service worker precaches every runtime file, bumps cache version and bypasses OAuth/inference requests', async () => {
    const swSource = readRepoText('sw.js');
    expect(swSource).toContain("const CACHE_VERSION = 'v5';");
    expect(swSource).toContain('const CACHE_NAME = `smarter-eat-shell-${CACHE_VERSION}`;');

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
