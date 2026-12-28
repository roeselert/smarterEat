import { test, expect } from '@playwright/test';
import {
  FIXED_NOW,
  TEST_ACCESS_TOKEN,
  completeProfileGate,
  installClock,
  installDiagnostics,
  navigate,
  openApp,
  startAppWithProfile,
} from '../helpers/app.js';
import { ensureTestAuth } from '../helpers/auth.js';
import {
  listRepoFiles,
  readRepoText,
  repoFileExists,
} from '../helpers/repo.js';

test.describe('App shell, bootstrap and static delivery', () => {
  test('FR-1/FR-2/NFR-1: loads under /smarter-eat/ with relative same-origin assets and no CDN requests', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await ensureTestAuth(page);
    await installClock(page, FIXED_NOW);
    await page.goto('./');
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('profile-gate')).toBeVisible();

    const appOrigin = new URL(page.url()).origin;
    expect(new URL(page.url()).pathname).toBe('/smarter-eat/');

    await expect
      .poll(() =>
        diagnostics.requests.filter((request) =>
          request.url.includes('/vendor/pglite/'),
        ).length,
      )
      .toBeGreaterThan(0);

    for (const request of diagnostics.requests) {
      const url = new URL(request.url);
      expect(url.origin, `unerwarteter Cross-Origin-Request: ${request.url}`).toBe(
        appOrigin,
      );
      expect(
        url.pathname.startsWith('/smarter-eat/'),
        `Request außerhalb des Subpfads: ${request.url}`,
      ).toBe(true);
      expect(request.url, 'CDN- oder OAuth-Request bei geseedeter Sitzung').not.toMatch(
        /cdn|unpkg|jsdelivr|googleapis|huggingface/i,
      );
    }

    const requestedPaths = diagnostics.requests.map(
      (request) => new URL(request.url).pathname,
    );
    expect(requestedPaths).toContain('/smarter-eat/styles/app.css');
    await expect
      .poll(async () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.ready;
          return registration.active?.state ?? null;
        }),
      )
      .toBe('activated');
    const swRegistration = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return {
        scope: registration.scope,
        scriptURL: registration.active?.scriptURL ?? null,
        state: registration.active?.state ?? null,
      };
    });
    expect(swRegistration.scope).toBe('http://127.0.0.1:4173/smarter-eat/');
    expect(swRegistration.scriptURL).toBe(
      'http://127.0.0.1:4173/smarter-eat/sw.js',
    );
    expect(swRegistration.state).toBe('activated');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      './manifest.webmanifest',
    );
    const manifest = await page.evaluate(async () => {
      const response = await fetch('./manifest.webmanifest');
      return { ok: response.ok, json: await response.json() };
    });
    expect(manifest.ok).toBe(true);
    expect(manifest.json.name).toBe('smarterEat');
    expect(manifest.json.start_url).toBe('./');
    expect(requestedPaths).toContain(
      '/smarter-eat/src/smarter-eat/app-shell/boundary/app-shell.js',
    );
    expect(requestedPaths).toContain(
      '/smarter-eat/src/smarter-eat/hf-auth/boundary/oauth-browser.js',
    );
    expect(
      requestedPaths.some((path) => path.startsWith('/smarter-eat/vendor/pglite/')),
    ).toBe(true);

    // Resource timing is unavailable while Playwright's clock is installed, so
    // verify the declared asset URLs directly and rely on the request log above.
    const resourceUrls = await page.evaluate(() =>
      [...document.querySelectorAll('script[src], link[href], img[src]')].map(
        (element) => element.getAttribute('src') ?? element.getAttribute('href'),
      ),
    );
    expect(resourceUrls.length).toBeGreaterThan(0);
    for (const resourceUrl of resourceUrls) {
      expect(resourceUrl, `Asset-URL nicht relativ: ${resourceUrl}`).not.toMatch(
        /^(?:\/|https?:)/,
      );
      const url = new URL(resourceUrl, page.url());
      expect(url.origin).toBe(appOrigin);
      expect(url.pathname.startsWith('/smarter-eat/')).toBe(true);
    }

    expect(
      diagnostics.responses.filter((response) => response.status >= 400),
      'keine fehlerhaften Runtime-Assets',
    ).toEqual([]);
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-1/NFR-1: index.html has module script, relative URLs, tightened CSP meta and no inline script/style', async ({
    page,
  }) => {
    const html = readRepoText('index.html');
    expect(html).toContain('<html lang="de">');
    expect(html).not.toMatch(/\s(?:src|href)="\//);

    const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scriptTags.length).toBeGreaterThan(0);
    for (const [, attributes, body] of scriptTags) {
      expect(attributes).toMatch(/type="module"/);
      expect(attributes).toMatch(/src="\.\/src\/smarter-eat\//);
      expect(body.trim()).toBe('');
    }
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle="/i);
    expect(html).not.toMatch(/\son[a-z]+="/i);

    const cspMatch = html.match(
      /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/,
    );
    expect(cspMatch, 'CSP-Meta-Tag vorhanden').not.toBeNull();
    const csp = cspMatch[1];
    const directives = new Map(
      csp
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [name, ...values] = part.split(/\s+/);
          return [name, values.join(' ')];
        }),
    );
    expect(directives.get('default-src')).toBe("'self'");
    expect(directives.get('script-src')).toBe("'self' 'wasm-unsafe-eval'");
    expect(directives.get('style-src')).toBe("'self'");
    expect(directives.get('img-src')).toBe("'self' data:");
    expect(directives.get('connect-src')).toBe(
      "'self' https://huggingface.co https://router.huggingface.co",
    );
    expect(directives.get('object-src')).toBe("'none'");
    expect(directives.get('base-uri')).toBe("'self'");
    expect(directives.get('manifest-src')).toBe("'self'");
    expect(directives.get('worker-src')).toBe("'self'");

    // The CSP meta must precede the module script in the document head.
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(
      html.indexOf('type="module"'),
    );

    await ensureTestAuth(page);
    await installClock(page, FIXED_NOW);
    await page.goto('./');
    await expect(page.getByTestId('today-view')).toBeVisible();
    const metaContent = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content');
    expect(metaContent).toBe(csp);
  });

  test('FR-1/FR-18/NFR-7: no bundler artifacts, production runtime without npm dependencies and PGlite vendored', async () => {
    const packageJson = JSON.parse(readRepoText('package.json'));
    expect(packageJson.dependencies ?? {}).toEqual({});
    expect(packageJson.scripts.build).toBeUndefined();
    expect(packageJson.scripts['build:space']).toBe('node scripts/build-space.js');
    const devDependencyNames = Object.keys(packageJson.devDependencies ?? {});
    expect(
      devDependencyNames.filter((name) =>
        /^(vite|webpack|rollup|esbuild|parcel|browserify|turbopack)$/i.test(name),
      ),
    ).toEqual([]);

    // `dist/` is generated by `npm run build:space` and must be ignored by
    // vcs, lint and duplication tooling instead of absent.
    expect(readRepoText('.gitignore')).toMatch(/^\s*dist\/?\s*$/m);
    expect(readRepoText('eslint.config.js')).toContain("'dist/**'");
    const jscpd = JSON.parse(readRepoText('.jscpd.json'));
    expect(jscpd.ignore).toContain('dist/**');
    for (const artifactPath of [
      'build',
      'vite.config.js',
      'webpack.config.js',
      'rollup.config.js',
      'babel.config.js',
    ]) {
      expect(repoFileExists(artifactPath), `${artifactPath} darf nicht existieren`).toBe(
        false,
      );
    }

    const sourceFiles = listRepoFiles('src');
    expect(sourceFiles.length).toBeGreaterThan(20);
    for (const relativePath of sourceFiles) {
      if (relativePath.endsWith('pglite-loader.js')) {
        continue;
      }
      const source = readRepoText(relativePath);
      expect(source, relativePath).not.toMatch(
        /from\s+['"](?:https?:)?\/\//,
      );
      expect(source, relativePath).not.toMatch(/require\(/);
    }
    const loaderSource = readRepoText(
      'src/smarter-eat/local-store/boundary/pglite-loader.js',
    );
    expect(loaderSource).toContain('../../../../vendor/pglite/index.js');
    expect(loaderSource).not.toMatch(/https?:\/\//);

    const versionText = readRepoText('vendor/pglite/VERSION.txt');
    expect(versionText).toContain('@electric-sql/pglite 0.6.4');
    expect(packageJson.devDependencies['@electric-sql/pglite']).toBe('0.6.4');
    for (const vendorFile of [
      'vendor/pglite/index.js',
      'vendor/pglite/pglite.wasm',
      'vendor/pglite/initdb.wasm',
      'vendor/pglite/pglite.data',
      'vendor/pglite/LICENSE',
    ]) {
      expect(repoFileExists(vendorFile), `${vendorFile} vorhanden`).toBe(true);
    }
  });

  test('FR-1/FR-2/FR-15: clean authenticated start shows German profile gate, account header and Today after save', async ({
    page,
  }) => {
    await openApp(page);
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await expect(page.getByTestId('profile-form')).toBeVisible();
    await expect(
      page.getByTestId('profile-gate').getByText('Profil einrichten', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByTestId('profile-gate').getByText(
        'Bitte lege zuerst dein Profil an. Danach kannst du deinen heutigen Tag erfassen und auswerten.',
      ),
    ).toBeVisible();
    await expect(page.getByTestId('food-list')).toBeHidden();
    await expect(page.getByTestId('chat-view')).toHaveCount(0);
    await expect(page.getByTestId('manual-fallback')).toHaveCount(0);
    await expect(page.getByTestId('startup-error')).toHaveCount(0);
    await expect(page.getByTestId('account-status')).toHaveText(
      'Angemeldet als testnutzer',
    );
    await expect(page.getByTestId('logout-button')).toHaveText('Abmelden');
    expect(await page.locator('html').innerHTML()).not.toContain(TEST_ACCESS_TOKEN);

    await completeProfileGate(page);
    await expect(page.getByText('Noch keine Essenseinträge.')).toBeVisible();
    await expect(page.getByTestId('chat-view')).toBeVisible();
    await expect(page.getByTestId('profile-gate')).toBeHidden();
    await expect(page.getByTestId('account-status')).toHaveText(
      'Angemeldet als testnutzer',
    );
  });

  test('FR-2/FR-4/NFR-4: data survives reload and production LocalDatabase re-initialization is migration-idempotent (schema v2)', async ({
    page,
  }) => {
    await startAppWithProfile(page);
    await page.getByTestId('manual-kind').selectOption('food');
    await page.getByTestId('manual-description').fill('Reload-Persistenz');
    await page.getByTestId('manual-kcal').fill('321');
    await page.getByTestId('manual-save').click();
    await expect(page.getByTestId('food-list')).toContainText('Reload-Persistenz');

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('food-list')).toContainText('Reload-Persistenz');
    await expect(page.getByTestId('intake')).toHaveText('321 kcal');

    const result = await page.evaluate(async () => {
      const base = `${location.origin}/smarter-eat/src/smarter-eat`;
      const { createLocalDatabase } = await import(
        `${base}/local-store/boundary/local-database.js`
      );
      const { loadPGliteClass } = await import(
        `${base}/local-store/boundary/pglite-loader.js`
      );
      const { runMigrations } = await import(
        `${base}/local-store/boundary/migrations.js`
      );
      const { createProfileManagement } = await import(
        `${base}/profile/control/profile-management.js`
      );
      const { createProviderConfiguration } = await import(
        `${base}/inference-settings/control/provider-configuration.js`
      );

      const PGliteClass = await loadPGliteClass();
      const dataDir = `idb://smarter-eat-reinit-${crypto.randomUUID()}`;
      const firstDb = await createLocalDatabase({ PGliteClass, dataDir });
      const firstProfileManagement = createProfileManagement({ db: firstDb });
      await firstProfileManagement.saveProfile({
        sex: 'male',
        ageYears: 30,
        heightCm: 180,
        weightKg: 80,
        goalOffsetKcal: '',
      });
      const firstProviderConfiguration = createProviderConfiguration({
        db: firstDb,
      });
      await firstProviderConfiguration.saveConfiguration({ model: 'reinit-model' });
      const firstMigrations = await firstDb.many(
        'SELECT version FROM schema_migration ORDER BY version',
      );
      const firstConfig = await firstDb.one(
        'SELECT * FROM inference_config WHERE id = 1',
      );
      await firstDb.close();

      const secondDb = await createLocalDatabase({ PGliteClass, dataDir });
      const profile = await createProfileManagement({ db: secondDb }).getProfile();
      const secondProviderConfiguration = createProviderConfiguration({
        db: secondDb,
      });
      const config = await secondProviderConfiguration.getConfiguration();
      const configured = await secondProviderConfiguration.isConfigured();
      await runMigrations(secondDb);
      const secondMigrations = await secondDb.many(
        'SELECT version FROM schema_migration ORDER BY version',
      );
      const configRows = await secondDb.many(
        'SELECT * FROM inference_config ORDER BY id',
      );
      const legacyColumns = await secondDb.many(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_name = 'inference_config'
           AND column_name IN ('base_url', 'api_token')`,
      );
      await secondDb.close();

      return {
        firstMigrations: firstMigrations.map((row) => Number(row.version)),
        firstConfigColumns: Object.keys(firstConfig).sort(),
        secondMigrations: secondMigrations.map((row) => Number(row.version)),
        profile: profile
          ? {
              sex: profile.sex,
              ageYears: profile.ageYears,
              heightCm: profile.heightCm,
              weightKg: profile.weightKg,
            }
          : null,
        model: config.model,
        configured,
        configRowCount: configRows.length,
        configColumns: Object.keys(configRows[0]).sort(),
        legacyColumns,
      };
    });

    expect(result.firstMigrations).toEqual([1, 2]);
    expect(result.firstConfigColumns).toEqual(['id', 'model', 'updated_at']);
    expect(result.secondMigrations).toEqual([1, 2]);
    expect(result.profile).toEqual({
      sex: 'male',
      ageYears: 30,
      heightCm: 180,
      weightKg: 80,
    });
    expect(result.model).toBe('reinit-model');
    expect(result.configured).toBe(true);
    expect(result.configRowCount).toBe(1);
    expect(result.configColumns).toEqual(['id', 'model', 'updated_at']);
    expect(result.legacyColumns).toEqual([]);
  });

  test('FR-1/NFR-6: state-based routes keep the /smarter-eat/ URL unchanged without deep paths', async ({
    page,
  }) => {
    await startAppWithProfile(page);
    const initialUrl = page.url();
    const initialHistoryLength = await page.evaluate(() => history.length);

    for (const route of ['history', 'profile', 'settings', 'today']) {
      await navigate(page, route);
      expect(page.url()).toBe(initialUrl);
      const pathname = new URL(page.url()).pathname;
      expect(pathname).toBe('/smarter-eat/');
    }
    expect(await page.evaluate(() => history.length)).toBe(initialHistoryLength);

    const manifest = JSON.parse(
      await page.evaluate(async () => {
        const response = await fetch('./manifest.webmanifest');
        return response.text();
      }),
    );
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
  });

  test('NFR-8/FR-1: startup failure renders German error state instead of an unhandled crash', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await ensureTestAuth(page);
    await installClock(page, FIXED_NOW);
    await page.route('**/vendor/pglite/**', (route) => route.abort());
    await page.goto('./');
    await expect(page.getByTestId('startup-error')).toBeVisible();
    await expect(page.getByTestId('startup-error-message')).toHaveAttribute(
      'role',
      'alert',
    );
    await expect(page.getByTestId('startup-error-message')).toHaveText(
      'Die App konnte nicht gestartet werden. Bitte lade die Seite neu und prüfe, ob lokaler Speicher verfügbar ist.',
    );
    expect(diagnostics.pageErrors).toEqual([]);
  });
});
