import { test, expect } from '@playwright/test';
import {
  FIXED_NOW,
  PROFILE_MALE,
  addManualTodayEntry,
  completeProfileGate,
  fillProfileForm,
  horizontalOverflow,
  installDiagnostics,
  navigate,
  openApp,
  openPastDay,
  openProfileEdit,
  openSettings,
  startAppWithProfile,
} from '../helpers/app.js';
import {
  listRepoFiles,
  readRepoText,
  repoFileExists,
} from '../helpers/repo.js';

test.describe('Compatibility, localization and static deployment', () => {
  test('NFR-6/NFR-2/FR-3/FR-4: runtime assets use relative URLs and the HF Space pipeline isolates runtime files', async ({
    context,
  }) => {
    const runtimeFiles = [
      'index.html',
      'manifest.webmanifest',
      'sw.js',
      ...listRepoFiles('styles'),
      ...listRepoFiles('icons'),
      ...listRepoFiles('src'),
    ];
    for (const file of runtimeFiles) {
      if (!/\.(?:html|css|js|webmanifest)$/.test(file)) {
        continue;
      }
      const source = readRepoText(file);
      expect(source, `${file} nutzt absoluten Root-Pfad`).not.toMatch(
        /\b(?:href|src)\s*=\s*["']\//,
      );
      expect(source, `${file} nutzt CSS url(/...)`).not.toMatch(
        /url\(\s*['"]?\//,
      );
      expect(source, `${file} importiert absoluten Pfad`).not.toMatch(
        /(?:from|import\()\s*['"]\//,
      );
    }
    const manifest = JSON.parse(readRepoText('manifest.webmanifest'));
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith('/')).toBe(false);
    }
    const sw = readRepoText('sw.js');
    const precache = [...sw.matchAll(/'(\.[^']*)'/g)].map((match) => match[1]);
    expect(precache.length).toBeGreaterThan(10);
    expect(precache.every((entry) => entry.startsWith('./'))).toBe(true);

    // GitHub automation is removed; the HF Space build gate and local hooks
    // form the pipeline contract (FR-1/FR-2/FR-4/FR-5).
    expect(repoFileExists('.github')).toBe(false);
    for (const removedPath of [
      '.github/workflows/ci.yml',
      '.github/workflows/codeql.yml',
      '.github/dependabot.yml',
      '.github/workflows/pages.yml',
    ]) {
      expect(repoFileExists(removedPath), removedPath).toBe(false);
    }
    const buildSpace = readRepoText('scripts/build-space.js');
    expect(buildSpace).toContain("'index.html'");
    expect(buildSpace).toContain("'vendor'");
    expect(buildSpace).not.toMatch(/tests|docs|package\.json|package-lock\.json/);
    expect(buildSpace).toContain('export const RUNTIME_ENTRIES = Object.freeze(');
    const packageJson = JSON.parse(readRepoText('package.json'));
    expect(packageJson.scripts['build:space']).toBe('node scripts/build-space.js');
    expect(packageJson.scripts['verify:space']).toBe('node scripts/verify-space.js');
    expect(packageJson.scripts['check:space']).toBe(
      'npm run lint && npm run duplication && npm run test:unit && npm run build:space && npm run verify:space',
    );
    expect(packageJson.scripts.check).toBe(
      'npm run check:space && npm run test:e2e && npm audit --omit=dev --audit-level=high',
    );
    expect(packageJson.dependencies ?? {}).toEqual({});
    const verifySpace = readRepoText('scripts/verify-space.js');
    expect(verifySpace).toContain('export function verifySpace(');
    const verifyImports = [
      ...verifySpace.matchAll(/from\s+['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);
    expect(verifyImports.sort()).toEqual(
      ['./build-space.js', 'node:fs', 'node:path', 'node:url'].sort(),
    );
    expect(readRepoText('.githooks/pre-commit')).toMatch(/lint/);
    expect(readRepoText('.githooks/pre-commit')).toMatch(/duplication/);
    const prePush = readRepoText('.githooks/pre-push');
    expect(prePush).toContain('set -e');
    expect(prePush).toContain('npm run check');
    const readme = readRepoText('README.md');
    expect(readme).toMatch(/core\.hooksPath/);
    expect(readme).toContain('npm ci --include=dev && npm run check:space');
    expect(readme).not.toMatch(/GitHub Actions|GitHub Pages|\.github\/workflows/);
    const agent = readRepoText('AGENT.md');
    expect(agent).toContain('verify:space');
    expect(agent).not.toMatch(/GitHub Actions|GitHub Pages|\.github\/workflows/);
    const arc42 = readRepoText('docs/arc42/arc42.md');
    expect(arc42).toContain('verify:space');
    expect(arc42).not.toMatch(/GitHub Actions|GitHub Pages|\.github\/workflows|_site/);

    // The static test server mirrors the HF static Space runtime allowlist
    // under /smarter-eat/ and never serves non-runtime files.
    const base = 'http://127.0.0.1:4173';
    const allowed = await context.request.get(`${base}/smarter-eat/index.html`);
    expect(allowed.status()).toBe(200);
    expect(allowed.headers()['content-type']).toContain('text/html');
    expect(allowed.headers()['x-content-type-options']).toBe('nosniff');

    const disallowed = [
      '/smarter-eat/package.json',
      '/smarter-eat/package-lock.json',
      '/smarter-eat/eslint.config.js',
      '/smarter-eat/README.md',
      '/smarter-eat/AGENT.md',
      '/smarter-eat/tests/static-server.mjs',
      '/smarter-eat/tests/unit/space/verify-space.test.js',
      '/smarter-eat/docs/handoffs/smarter-eat-mvp/design.md',
      '/smarter-eat/docs/handoffs/hf-static-space/design.md',
      '/smarter-eat/docs/handoffs/hf-native-pipeline/design.md',
      '/smarter-eat/scripts/build-space.js',
      '/smarter-eat/scripts/verify-space.js',
      '/smarter-eat/.github/workflows/ci.yml',
      '/smarter-eat/.githooks/pre-push',
      '/smarter-eat/%2e%2e/package.json',
      '/package.json',
      '/smarter-eat/node_modules/@playwright/test/package.json',
    ];
    for (const path of disallowed) {
      const response = await context.request.get(`${base}${path}`);
      expect(response.status(), `${path} darf nicht ausgeliefert werden`).toBe(404);
    }

    const swResponse = await context.request.get(`${base}/smarter-eat/sw.js`);
    expect(swResponse.status()).toBe(200);
    expect(swResponse.headers()['service-worker-allowed']).toBe('/smarter-eat/');
    const moduleResponse = await context.request.get(
      `${base}/smarter-eat/src/smarter-eat/app-shell/boundary/app-shell.js`,
    );
    expect(moduleResponse.headers()['content-type']).toContain('text/javascript');
    const wasmResponse = await context.request.get(
      `${base}/smarter-eat/vendor/pglite/pglite.wasm`,
    );
    expect(wasmResponse.headers()['content-type']).toBe('application/wasm');
    const manifestResponse = await context.request.get(
      `${base}/smarter-eat/manifest.webmanifest`,
    );
    expect(manifestResponse.headers()['content-type']).toContain(
      'application/manifest+json',
    );
    const postResponse = await context.request.post(`${base}/smarter-eat/index.html`);
    expect(postResponse.status()).toBe(405);
  });

  test('NFR-6: app works under /smarter-eat/ subpath with German-only navigation and labels', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    const initialHistoryLength = await page.evaluate(() => history.length);

    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    expect(new URL(page.url()).pathname).toBe('/smarter-eat/');
    for (const request of diagnostics.requests) {
      const url = new URL(request.url);
      expect(url.pathname.startsWith('/smarter-eat/')).toBe(true);
    }
    const navLabels = await page.locator('nav button').allTextContents();
    expect(navLabels).toEqual(['Heute', 'Verlauf', 'Profil', 'Einstellungen']);
    await expect(page.locator('nav')).toHaveAttribute('aria-label', 'Hauptnavigation');

    let bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).toContain('Heute');
    expect(bodyText).toContain('Rest-Budget');
    expect(bodyText).toContain('Tagesbudget');
    expect(bodyText).toContain('Verbrauch');
    expect(bodyText).toContain('Grundumsatz');
    expect(bodyText).toContain('Bewegung');
    expect(bodyText).toContain('Aufnahme');
    expect(bodyText).not.toMatch(/\b(Today|History|Profile|Settings|Save|Cancel|Delete|Edit)\b/);

    await navigate(page, 'history');
    bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).toContain('Verlauf');
    expect(bodyText).toContain('Frühere Tage');
    expect(bodyText).toContain('Datum');
    expect(bodyText).toContain('Tag öffnen');
    expect(bodyText).toContain('Noch keine vergangenen Tage.');
    expect(bodyText).not.toMatch(/\b(Today|History|Profile|Settings)\b/);

    await openPastDay(page, '2026-05-14');
    bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).toContain('Eintrag hinzufügen');
    expect(bodyText).toContain('Essen');
    expect(bodyText).toContain('Bewegung');
    expect(bodyText).not.toMatch(/\b(Add|Delete|Edit|Save|Cancel)\b/);

    await openProfileEdit(page);
    bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).toContain('Geschlecht');
    expect(bodyText).toContain('Alter (Jahre)');
    expect(bodyText).toContain('Größe (cm)');
    expect(bodyText).toContain('Gewicht (kg)');
    expect(bodyText).toContain('Zielanpassung (kcal, optional)');
    expect(bodyText).toContain('Grundumsatz: 1780 kcal');
    expect(bodyText).not.toMatch(/\b(Profile|Save|Cancel|Weight|Height)\b/);

    await openSettings(page);
    bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).toContain('Einstellungen');
    expect(bodyText).toContain('Basis-URL (fest):');
    expect(bodyText).toContain('https://router.huggingface.co/v1');
    expect(bodyText).toContain('Modell');
    expect(bodyText).toContain('KI ist nicht konfiguriert.');
    expect(bodyText).toContain('nur das Modell wird lokal gespeichert');
    // The data-backup note intentionally says tokens are not stored, so assert
    // the removed legacy token/base-URL controls and labels are absent instead.
    await expect(page.getByTestId('inference-base-url')).toHaveCount(0);
    await expect(page.getByTestId('inference-token')).toHaveCount(0);
    await expect(page.getByTestId('inference-clear-token')).toHaveCount(0);
    expect(bodyText).not.toContain('Token gespeichert');
    expect(bodyText).not.toContain('Token löschen');
    expect(bodyText).not.toMatch(/\b(Settings|Save|Cancel|Model|Delete|Remove)\b/);

    // German validation errors in the UI use German copy, never raw codes.
    await openProfileEdit(page);
    await fillProfileForm(page, { ...PROFILE_MALE, ageYears: '0' });
    await page.getByTestId('profile-save').click();
    await expect(page.getByTestId('profile-error')).toHaveText(
      'Bitte gib ein ganzzahliges Alter zwischen 1 und 120 Jahren ein.',
    );
    await expect(page.getByTestId('profile-error')).not.toContainText('INVALID_');
    expect(page.url()).toBe('http://127.0.0.1:4173/smarter-eat/');
    expect(await page.evaluate(() => history.length)).toBe(initialHistoryLength);
  });

  test('NFR-6/NFR-5: 360px mobile and desktop viewports are both functional without overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openApp(page, { clock: FIXED_NOW });
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await completeProfileGate(page, PROFILE_MALE);
    await addManualTodayEntry(page, {
      kind: 'food',
      description: 'Mobiler Apfel',
      kcal: 95,
    });

    const assertNavInViewport = async (width) => {
      const boxes = await page.locator('nav button').evaluateAll((buttons) =>
        buttons.map((button) => {
          const rect = button.getBoundingClientRect();
          return { left: rect.left, right: rect.right, width: rect.width };
        }),
      );
      expect(boxes).toHaveLength(4);
      for (const box of boxes) {
        expect(box.width).toBeGreaterThan(0);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width + 0.5);
      }
    };
    const assertNoOverflow = async (label) => {
      const metrics = await horizontalOverflow(page);
      expect(
        metrics.overflow,
        `Overflow bei ${label}: ${JSON.stringify(metrics)}`,
      ).toBeLessThanOrEqual(0);
    };

    for (const route of ['today', 'history', 'profile', 'settings']) {
      await navigate(page, route);
      await assertNavInViewport(360);
      await assertNoOverflow(`360px ${route}`);
    }

    await navigate(page, 'today');
    await expect(page.getByTestId('manual-fallback')).toBeVisible();
    await page.getByTestId('manual-kind').selectOption('movement');
    await page.getByTestId('manual-description').fill('Mobiler Spaziergang');
    await page.getByTestId('manual-kcal').fill('80');
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('movement-list')).toContainText('Mobiler Spaziergang');
    await expect(page.getByTestId('movement-total')).toHaveText('80 kcal');
    await assertNoOverflow('360px mutationen');

    await page.setViewportSize({ width: 1280, height: 900 });
    for (const route of ['today', 'history', 'profile', 'settings']) {
      await navigate(page, route);
      await assertNavInViewport(1280);
      await assertNoOverflow(`1280px ${route}`);
    }
    await navigate(page, 'today');
    await expect(page.getByTestId('food-list')).toContainText('Mobiler Apfel');
    await expect(page.getByTestId('movement-list')).toContainText('Mobiler Spaziergang');
  });
});
