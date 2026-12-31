import { test, expect } from '@playwright/test';
import {
  listRepoFiles,
  readRepoBuffer,
  readRepoText,
  repoFileExists,
} from '../helpers/repo.js';

function topLevelBlock(yaml, key) {
  const lines = yaml.split(/\r?\n/);
  const pattern = new RegExp(`^${key}:\\s*(?:#.*)?$`);
  const start = lines.findIndex((line) => pattern.test(line));
  if (start === -1) {
    return null;
  }
  const block = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() !== '' && !line.trim().startsWith('#') && !/^\s/.test(line)) {
      break;
    }
    block.push(line);
  }
  return block.join('\n');
}

function parseSimpleMapping(block) {
  const mapping = {};
  for (const line of (block ?? '').split(/\r?\n/)) {
    const match = line.match(/^\s+([A-Za-z0-9_-]+):\s*(.*?)\s*$/);
    if (match) {
      mapping[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  }
  return mapping;
}

function stepBlock(yaml, name) {
  const lines = yaml.split(/\r?\n/);
  const marker = `- name: ${name}`;
  const start = lines.findIndex((line) => line.trim() === marker);
  if (start === -1) {
    return null;
  }
  const indent = lines[start].search(/\S/);
  const block = [lines[start]];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (
      line.trim() !== '' &&
      line.search(/\S/) <= indent &&
      line.trim().startsWith('- ')
    ) {
      break;
    }
    block.push(line);
  }
  return block.join('\n');
}

function parseHeadersFile(text) {
  const blocks = [];
  let current = null;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === '') {
      continue;
    }
    if (!/^\s/.test(line)) {
      expect(line, `Pfadblock in _headers Zeile ${index + 1}`).toMatch(/^\/\S*$/);
      current = { path: line, headers: [] };
      blocks.push(current);
      continue;
    }
    expect(current, `Header ohne Pfadblock in Zeile ${index + 1}`).not.toBeNull();
    expect(line, `Cloudflare-_headers-Einrückung in Zeile ${index + 1}`).toMatch(
      /^\s{2,}[A-Za-z0-9-]+:\s+\S/,
    );
    const match = line.match(/^\s+([A-Za-z0-9-]+):\s*(.+?)\s*$/);
    current.headers.push({ name: match[1], value: match[2] });
  }
  return blocks;
}

function headerMap(headers) {
  const map = new Map();
  for (const { name, value } of headers) {
    const lowerName = name.toLowerCase();
    expect(map.has(lowerName), `doppelter Header ${name}`).toBe(false);
    map.set(lowerName, value);
  }
  return map;
}

function parsePrecachePaths() {
  const sw = readRepoText('sw.js');
  const match = sw.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
  expect(match, 'PRECACHE_URLS in sw.js').not.toBeNull();
  return [...match[1].matchAll(/'\.\/([^']+)'/g)]
    .map((entry) => entry[1])
    .sort();
}

test.describe('Cloudflare Workers deployment contract', () => {
  test('FR-1/NFR-3/NFR-4: wrangler.jsonc is strict JSON configuring an assets-only Worker', async () => {
    expect(repoFileExists('wrangler.jsonc')).toBe(true);
    const config = JSON.parse(readRepoText('wrangler.jsonc'));

    expect(config.name).toBe('smarter-eat');
    expect(config.assets).toBeTruthy();
    expect(config.assets.directory).toBe('./_site');
    expect(config.compatibility_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(
      Number.isNaN(Date.parse(`${config.compatibility_date}T00:00:00Z`)),
    ).toBe(false);
    expect(config.compatibility_date >= '2024-09-23').toBe(true);
    expect(config.workers_dev).toBe(true);
    expect(config.assets.html_handling).toBe('none');
    expect(config.assets.not_found_handling).toBe('single-page-application');

    expect(config).not.toHaveProperty('main');
    expect(config).not.toHaveProperty('routes');
    expect(config).not.toHaveProperty('route');
    expect(config).not.toHaveProperty('custom_domains');
    expect(config).not.toHaveProperty('bindings');
    expect(config).not.toHaveProperty('kv_namespaces');
    expect(config).not.toHaveProperty('d1_databases');
    expect(config).not.toHaveProperty('r2_buckets');
    expect(config).not.toHaveProperty('queues');
    expect(config).not.toHaveProperty('durable_objects');
    expect(config).not.toHaveProperty('services');
    expect(config).not.toHaveProperty('ai');
    expect(config.assets).not.toHaveProperty('binding');
    expect(config.assets).not.toHaveProperty('run_worker_first');

    const serialized = JSON.stringify(config);
    expect(serialized).not.toMatch(
      /"(?:main|routes|route|custom_domains|binding|run_worker_first|kv_namespaces|d1_databases|r2_buckets|durable_objects|services)"/,
    );
  });

  test('FR-3/NFR-1/NFR-3: _headers defines required security headers, cache rules and safe syntax', async () => {
    expect(repoFileExists('_headers')).toBe(true);
    const headersText = readRepoText('_headers');
    const blocks = parseHeadersFile(headersText);

    const paths = blocks.map((block) => block.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toEqual([
      '/*',
      '/',
      '/index.html',
      '/manifest.webmanifest',
      '/sw.js',
    ]);

    const byPath = new Map(blocks.map((block) => [block.path, block.headers]));
    const globalHeaders = headerMap(byPath.get('/*'));
    expect(globalHeaders.get('x-content-type-options')).toBe('nosniff');
    expect(globalHeaders.get('referrer-policy')).toBe('no-referrer');
    expect(globalHeaders.get('x-frame-options')).toBe('DENY');
    expect(globalHeaders.get('content-security-policy')).toBe(
      "frame-ancestors 'none'",
    );
    expect(globalHeaders.get('permissions-policy')).toBe(
      'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
    );
    expect([...globalHeaders.keys()].sort()).toEqual([
      'content-security-policy',
      'permissions-policy',
      'referrer-policy',
      'x-content-type-options',
      'x-frame-options',
    ]);

    for (const path of ['/', '/index.html', '/manifest.webmanifest', '/sw.js']) {
      const blockHeaders = headerMap(byPath.get(path));
      expect(blockHeaders.get('cache-control'), `${path} Cache-Control`).toBe(
        'no-cache',
      );
      expect([...blockHeaders.keys()]).toEqual(['cache-control']);
    }

    expect(headersText).not.toMatch(/unsafe-inline|unsafe-eval/i);
    expect(globalHeaders.get('content-security-policy')).not.toContain('*');
    expect(globalHeaders.get('referrer-policy')).not.toContain('*');
    expect(globalHeaders.get('permissions-policy')).not.toContain('*');
    expect(globalHeaders.get('permissions-policy')).toContain('camera=()');
    expect(globalHeaders.get('permissions-policy')).toContain('microphone=()');
  });

  test('FR-3/NFR-1/NFR-3: CSP meta, precache list and cache version remain unchanged; _headers is not a runtime asset', async () => {
    const html = readRepoText('index.html');
    const cspMatch = html.match(
      /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/,
    );
    expect(cspMatch, 'CSP-Meta-Tag in index.html').not.toBeNull();
    expect(cspMatch[1]).toBe(
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self' https: http:; object-src 'none'; base-uri 'self'; manifest-src 'self'; worker-src 'self'",
    );

    const sw = readRepoText('sw.js');
    expect(sw).toContain("const CACHE_VERSION = 'v9';");
    expect(sw).toContain('const CACHE_NAME = `smarter-eat-shell-${CACHE_VERSION}`;');

    const precachePaths = parsePrecachePaths();
    expect(precachePaths).not.toContain('_headers');
    const runtimePaths = [
      'index.html',
      'manifest.webmanifest',
      ...listRepoFiles('styles'),
      ...listRepoFiles('icons'),
      ...listRepoFiles('src'),
      ...listRepoFiles('vendor/pglite'),
    ].sort();
    expect(precachePaths).toEqual(runtimePaths);

    const runtimeTextFiles = [
      'index.html',
      'manifest.webmanifest',
      'sw.js',
      ...listRepoFiles('styles'),
      ...listRepoFiles('src'),
    ].filter((file) => /\.(?:html|css|js|webmanifest)$/.test(file));
    for (const file of runtimeTextFiles) {
      expect(readRepoText(file), `${file} darf _headers nicht referenzieren`).not.toContain(
        '_headers',
      );
    }
  });

  test('FR-4/NFR-1: cloudflare.yml gates deploy on checks, stages via shared script and pins action contract', async () => {
    expect(repoFileExists('.github/workflows/cloudflare.yml')).toBe(true);
    const workflow = readRepoText('.github/workflows/cloudflare.yml');

    expect(workflow).toMatch(/^name:\s*Deploy Cloudflare Workers$/m);

    const onBlock = topLevelBlock(workflow, 'on');
    expect(onBlock, 'on-Trigger').not.toBeNull();
    expect(onBlock).toMatch(/^\s+push:\s*$/m);
    expect(onBlock).toMatch(
      /^\s+branches:\s*(?:\[\s*["']main["']\s*\]|-\s*["']?main["']?)\s*$/m,
    );
    expect(onBlock).toMatch(/^\s+workflow_dispatch:\s*$/m);
    expect(onBlock).not.toMatch(/\b(?:pull_request|schedule|release)\b/);

    const permissions = parseSimpleMapping(topLevelBlock(workflow, 'permissions'));
    expect(permissions).toEqual({ contents: 'read' });
    expect(workflow).not.toMatch(/:\s*write\b/);
    expect(workflow).not.toMatch(/permissions:\s*(?:write-all|read-all)/);

    const concurrency = parseSimpleMapping(topLevelBlock(workflow, 'concurrency'));
    expect(concurrency.group).toBe('cloudflare');
    expect(concurrency['cancel-in-progress']).toBe('false');

    expect(workflow).toContain('runs-on: ubuntu-latest');
    expect(workflow).toContain('uses: actions/checkout@v7');
    expect(workflow).toContain('uses: actions/setup-node@v4');
    expect(workflow).toMatch(/node-version:\s*22\b/);
    expect(workflow).toMatch(/cache:\s*npm\b/);
    expect(workflow).toContain('run: npm ci');
    expect(workflow).toContain('npx playwright install --with-deps chromium');

    const ciIndex = workflow.indexOf('run: npm run check');
    const stageIndex = workflow.indexOf('run: npm run stage:site');
    const deployIndex = workflow.indexOf('uses: cloudflare/wrangler-action@v3');
    expect(ciIndex).toBeGreaterThan(-1);
    expect(stageIndex).toBeGreaterThan(ciIndex);
    expect(deployIndex).toBeGreaterThan(stageIndex);

    const deployStep = stepBlock(workflow, 'Deploy to Cloudflare Workers');
    expect(deployStep, 'Cloudflare-Deploy-Step').not.toBeNull();
    expect(deployStep).toContain('uses: cloudflare/wrangler-action@v3');
    expect(deployStep).toMatch(
      /apiToken:\s*\$\{\{\s*secrets\.CLOUDFLARE_API_TOKEN\s*\}\}/,
    );
    expect(deployStep).toMatch(
      /accountId:\s*\$\{\{\s*secrets\.CLOUDFLARE_ACCOUNT_ID\s*\}\}/,
    );
    expect(deployStep).toMatch(/command:\s*deploy\b/);
    expect(deployStep).toMatch(/packageManager:\s*npm\b/);
    expect(deployStep).not.toMatch(/\bwranglerVersion\b/);

    const secretReferences = [
      ...workflow.matchAll(/\$\{\{\s*secrets\.([A-Za-z0-9_]+)\s*\}\}/g),
    ].map((match) => match[1]);
    expect(secretReferences).toHaveLength(2);
    expect(new Set(secretReferences)).toEqual(
      new Set(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']),
    );
    expect(
      (deployStep.match(/\$\{\{\s*secrets\./g) ?? []).length,
      'Secrets nur im Deploy-Step',
    ).toBe(2);

    expect(workflow).not.toMatch(
      /^\s*(?:run:.*)?\b(?:echo|printf|curl|wget)\b[^\n]*(?:secrets\.|CLOUDFLARE_)/m,
    );
    expect(workflow).not.toMatch(/\brun:\s*.*\$\{\{\s*secrets\./);
    expect(workflow).not.toMatch(/\bset\s+-x\b/);
    expect(workflow).not.toMatch(
      /(?:TOKEN|ACCOUNT_ID)\s*[:=]\s*["'][A-Za-z0-9_-]{8,}["']/i,
    );
    expect(workflow).not.toMatch(/\b(?:ghp_|github_pat_|sk-)[A-Za-z0-9_-]{10,}/);
    expect(workflow).not.toMatch(/wrangler\s+pages\s+deploy/);
  });

  test('FR-5/NFR-5: pages.yml retains Pages deploy and uses shared npm run stage:site', async () => {
    expect(repoFileExists('.github/workflows/pages.yml')).toBe(true);
    const pages = readRepoText('.github/workflows/pages.yml');

    expect(pages).toMatch(/^name:\s*Deploy GitHub Pages$/m);
    const onBlock = topLevelBlock(pages, 'on');
    expect(onBlock).not.toBeNull();
    expect(onBlock).toMatch(/^\s+push:\s*$/m);
    expect(onBlock).toMatch(
      /^\s+branches:\s*(?:\[\s*["']main["']\s*\]|-\s*["']?main["']?)\s*$/m,
    );
    expect(onBlock).toMatch(/^\s+workflow_dispatch:\s*$/m);

    const permissions = parseSimpleMapping(topLevelBlock(pages, 'permissions'));
    expect(permissions).toEqual({
      contents: 'read',
      pages: 'write',
      'id-token': 'write',
    });
    const concurrency = parseSimpleMapping(topLevelBlock(pages, 'concurrency'));
    expect(concurrency.group).toBe('pages');
    expect(concurrency['cancel-in-progress']).toBe('false');

    expect(pages).toContain('run: npm run check');
    expect(pages).toContain('run: npm run stage:site');
    expect(pages).toContain('npx playwright install --with-deps chromium');
    expect(pages).not.toMatch(/\bcp\s+-R\b/);
    expect(pages).not.toMatch(/mkdir\s+-p\s+_site/);
    expect(pages).not.toMatch(
      /cp[^\n]*(?:tests|docs|package\.json|package-lock\.json|node_modules|scripts|_headers)/,
    );
    expect(pages).not.toMatch(/\bcp\b[^\n]*index\.html[^\n]*_site/);

    const checkIndex = pages.indexOf('run: npm run check');
    const stageIndex = pages.indexOf('run: npm run stage:site');
    const configureIndex = pages.indexOf('actions/configure-pages@v6');
    const uploadIndex = pages.indexOf('actions/upload-pages-artifact@v5');
    const deployIndex = pages.indexOf('actions/deploy-pages@v5');
    expect(stageIndex).toBeGreaterThan(checkIndex);
    expect(configureIndex).toBeGreaterThan(stageIndex);
    expect(uploadIndex).toBeGreaterThan(configureIndex);
    expect(deployIndex).toBeGreaterThan(uploadIndex);

    expect(pages).toContain('actions/configure-pages@v6');
    expect(pages).toContain('actions/upload-pages-artifact@v5');
    expect(pages).toMatch(/path:\s*_site\b/);
    expect(pages).toContain('actions/deploy-pages@v5');
    expect(pages).toMatch(/needs:\s*build\b/);

    const cloudflare = readRepoText('.github/workflows/cloudflare.yml');
    expect(cloudflare).toContain('run: npm run stage:site');
    expect(cloudflare).not.toMatch(/\bcp\s+-R\b/);
    expect(cloudflare).not.toMatch(/mkdir\s+-p\s+_site/);
    expect(cloudflare).not.toMatch(/\bcp\b[^\n]*index\.html[^\n]*_site/);
  });

  test('FR-6/NFR-4/NFR-5: package scripts, exact Wrangler devDependency, lockfile and gitignore contract', async () => {
    const pkg = JSON.parse(readRepoText('package.json'));
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.scripts.build).toBeUndefined();
    expect(pkg.scripts['stage:site']).toBe('node scripts/stage-site.mjs');
    expect(pkg.scripts['preview:cloudflare']).toContain('npm run stage:site');
    expect(pkg.scripts['preview:cloudflare']).toMatch(/wrangler\s+dev\b/);
    expect(pkg.scripts['deploy:cloudflare']).toContain('npm run stage:site');
    expect(pkg.scripts['deploy:cloudflare']).toMatch(/wrangler\s+deploy\b/);
    if (pkg.scripts['deploy:cloudflare:dry-run'] !== undefined) {
      expect(pkg.scripts['deploy:cloudflare:dry-run']).toContain(
        'npm run stage:site',
      );
      expect(pkg.scripts['deploy:cloudflare:dry-run']).toMatch(
        /wrangler\s+deploy\s+--dry-run\b/,
      );
    }

    const wranglerVersion = pkg.devDependencies?.wrangler;
    expect(wranglerVersion).toMatch(/^\d+\.\d+\.\d+$/);
    const [major, minor] = wranglerVersion.split('.').map(Number);
    expect(major).toBe(4);
    expect(minor).toBeGreaterThanOrEqual(34);

    const bundlers = [
      'vite',
      'webpack',
      'rollup',
      'esbuild',
      'parcel',
      'browserify',
      'turbopack',
    ];
    const devDependencyNames = Object.keys(pkg.devDependencies ?? {});
    expect(
      devDependencyNames.filter((name) =>
        bundlers.includes(name.toLowerCase()),
      ),
    ).toEqual([]);
    for (const artifactPath of [
      'dist',
      'build',
      'vite.config.js',
      'webpack.config.js',
      'rollup.config.js',
      'babel.config.js',
      'wrangler.toml',
    ]) {
      expect(repoFileExists(artifactPath), `${artifactPath} darf nicht existieren`).toBe(
        false,
      );
    }

    const lock = JSON.parse(readRepoText('package-lock.json'));
    expect(lock.packages[''].devDependencies.wrangler).toBe(wranglerVersion);
    expect(lock.packages[''].dependencies?.wrangler).toBeUndefined();
    expect(lock.packages['node_modules/wrangler'].version).toBe(wranglerVersion);
    expect(lock.packages['node_modules/wrangler'].dev).toBe(true);
    expect(lock.packages['node_modules/wrangler'].resolved).toContain(
      `wrangler-${wranglerVersion}.tgz`,
    );

    const gitignoreLines = readRepoText('.gitignore')
      .split(/\r?\n/)
      .map((line) => line.trim());
    expect(gitignoreLines).toContain('.wrangler/');
  });

  test('FR-7: documentation describes both deployment targets, shared staging, headers, secrets and rollback', async () => {
    const readme = readRepoText('README.md');
    for (const expected of [
      'GitHub Pages',
      'Cloudflare Workers',
      'npm run stage:site',
      'scripts/stage-site.mjs',
      'wrangler.jsonc',
      '_headers',
      'CLOUDFLARE_API_TOKEN',
      'CLOUDFLARE_ACCOUNT_ID',
      'workers.dev',
      'preview:cloudflare',
      'deploy:cloudflare',
      'wrangler dev',
      'CACHE_VERSION',
      'PRECACHE_URLS',
      'no-cache',
      'IndexedDB',
      'Sicherung',
      'Rollback',
      "'v9'",
      'smarter-eat-shell-v9',
      'Nach heute übernehmen',
      'oberhalb der Eintragslisten',
    ]) {
      expect(readme, `README.md enthält ${expected}`).toContain(expected);
    }
    expect(readme).toMatch(/CSP/i);
    expect(readme).toMatch(/origin/i);
    expect(readme).toMatch(/Foto hinzufügen/);
    expect(readme).not.toContain('Foto senden');
    expect(readme).toMatch(/core\.hooksPath/);

    const agent = readRepoText('AGENT.md');
    expect(agent).toMatch(/GitHub Pages/i);
    expect(agent).toContain('Cloudflare Workers');
    expect(agent).toContain('npm run stage:site');
    expect(agent).toContain('_headers');
    expect(agent).toContain('wrangler.jsonc');
    expect(agent).toContain('npm run check');

    const arc42 = readRepoText('docs/arc42/arc42.md');
    for (const expected of [
      'GitHub Pages',
      'Cloudflare Workers',
      'npm run stage:site',
      'scripts/stage-site.mjs',
      'wrangler.jsonc',
      '_headers',
      'workers.dev',
      'CLOUDFLARE_API_TOKEN',
      'CLOUDFLARE_ACCOUNT_ID',
      'CACHE_VERSION',
      "'v9'",
      'smarter-eat-shell-v9',
      'IndexedDB',
    ]) {
      expect(arc42, `arc42 enthält ${expected}`).toContain(expected);
    }
    expect(arc42).toMatch(/origin[- ]scoped/i);
    expect(arc42).toMatch(/rollback/i);
  });

  test('NFR-1/NFR-2: deployment tooling has no credential literals, secret logging or unexpected runtime URLs', async () => {
    const deploymentFiles = [
      'scripts/stage-site.mjs',
      'wrangler.jsonc',
      '_headers',
      '.github/workflows/cloudflare.yml',
      '.github/workflows/pages.yml',
      'package.json',
    ];
    for (const file of deploymentFiles) {
      const source = readRepoText(file);
      expect(source, `${file} enthält Token-Literal`).not.toMatch(
        /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,})/,
      );
      expect(source, `${file} hardcodiert Cloudflare-Credential`).not.toMatch(
        /CLOUDFLARE_(?:API_TOKEN|ACCOUNT_ID)\s*[:=]\s*["'][^$"'][^"']{4,}["']/,
      );
      expect(source, `${file} loggt Secrets`).not.toMatch(
        /console\.\w+\([^)]*(?:TOKEN|SECRET|process\.env)/i,
      );
    }

    const stageSource = readRepoText('scripts/stage-site.mjs');
    expect(stageSource).not.toContain('CLOUDFLARE');
    expect(stageSource).not.toContain('process.env');

    for (const file of ['scripts/stage-site.mjs', 'wrangler.jsonc', '_headers']) {
      expect(readRepoText(file), `${file} enthält externe URL`).not.toMatch(
        /https?:\/\//,
      );
    }

    expect(repoFileExists('.github/workflows/cloudflare.yml')).toBe(true);
    expect(repoFileExists('.github/workflows/pages.yml')).toBe(true);
    expect(repoFileExists('wrangler.jsonc')).toBe(true);
    expect(repoFileExists('_headers')).toBe(true);
    expect(repoFileExists('scripts/stage-site.mjs')).toBe(true);

    // Deployment files are not staged as runtime assets.
    expect(readRepoBuffer('_headers').length).toBeGreaterThan(0);
    const headerText = readRepoText('_headers');
    expect(headerText).not.toMatch(/Authorization|Bearer|secret/i);
  });
});
