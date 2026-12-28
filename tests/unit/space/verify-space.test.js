import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RUNTIME_ENTRIES } from '../../../scripts/build-space.js';
import { verifySpace } from '../../../scripts/verify-space.js';
import { readRepoText } from '../../helpers/repo.js';
import {
  VALID_SPACE_README,
  collectTree,
  createCliFixture,
  createVerifyFixture,
  removeTempSpaceProject,
  runNode,
} from '../../helpers/space-fixture.js';

function withFixture(options, callback) {
  const root = createVerifyFixture({ entries: RUNTIME_ENTRIES, ...options });
  try {
    return callback(root);
  } finally {
    removeTempSpaceProject(root);
  }
}

function expectGermanError(root, pattern) {
  let error;
  try {
    verifySpace({ projectRoot: root });
  } catch (caught) {
    error = caught;
  }
  expect(error, 'verifySpace muss einen Fehler werfen').toBeInstanceOf(Error);
  expect(error.message).toMatch(pattern);
  return error;
}

function replaceReadme(root, transform) {
  const readmePath = path.join(root, 'README.md');
  const current = fs.readFileSync(readmePath, 'utf8');
  fs.writeFileSync(readmePath, transform(current));
}

describe('scripts/verify-space.js static Space artifact verification (FR-2, FR-3, NFR-1, NFR-4)', () => {
  it('uses only Node built-ins plus ./build-space.js and exports verifySpace', () => {
    const source = readRepoText('scripts/verify-space.js');
    const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );
    expect(imports.sort()).toEqual(
      ['./build-space.js', 'node:fs', 'node:path', 'node:url'].sort(),
    );
    expect(source).toContain('export function verifySpace(');
    expect(source).toContain('{ projectRoot = defaultProjectRoot } = {}');
    expect(source).not.toMatch(/\brequire\s*\(/);
    expect(source).not.toMatch(/\bimport\s*\(/);

    const buildSource = readRepoText('scripts/build-space.js');
    const buildImports = [
      ...buildSource.matchAll(/from\s+['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);
    expect(buildImports.sort()).toEqual(
      ['node:fs', 'node:path', 'node:url'].sort(),
    );
  });

  it('reads only local files and performs no network or write operations', () => {
    const source = readRepoText('scripts/verify-space.js');
    expect(source).not.toMatch(
      /\bfs\.(?:writeFile|appendFile|mkdir|rm|unlink|rename|copyFile|createWriteStream|truncate)\w*\s*\(/,
    );
    expect(source).not.toMatch(/node:(?:http|https|net)\b|fetch\s*\(|XMLHttpRequest/);
  });

  it('succeeds on a valid dist and README front matter without mutating the project', () => {
    withFixture({}, (root) => {
      const before = collectTree(root);
      expect(() => verifySpace({ projectRoot: root })).not.toThrow();
      expect(collectTree(root)).toEqual(before);
    });
  });

  it('accepts inline OAuth scope front matter syntax', () => {
    withFixture({}, (root) => {
      replaceReadme(root, (text) =>
        text.replace(
          'hf_oauth_scopes:\n  - inference-api',
          'hf_oauth_scopes: [inference-api]',
        ),
      );
      expect(() => verifySpace({ projectRoot: root })).not.toThrow();
    });
  });

  it('rejects a missing dist directory with a German error (FR-2, FR-3)', () => {
    withFixture({ buildDist: false }, (root) => {
      expectGermanError(root, /dist\/ fehlt.*build:space/);
      expectGermanError(root, /Bitte zuerst.*build:space/);
    });
  });

  it('rejects a dist path that is not a directory', () => {
    withFixture({ buildDist: false }, (root) => {
      fs.writeFileSync(path.join(root, 'dist'), 'not a directory');
      expectGermanError(root, /dist\/ muss ein Verzeichnis sein/);
    });
  });

  it('rejects a missing runtime top-level entry', () => {
    withFixture({}, (root) => {
      fs.rmSync(path.join(root, 'dist', 'styles'), {
        recursive: true,
        force: true,
      });
      const error = expectGermanError(root, /dist\/ enthält nicht genau/);
      expect(error.message).toContain('styles');
    });
  });

  it('rejects a missing runtime file inside a runtime directory', () => {
    withFixture({}, (root) => {
      fs.rmSync(path.join(root, 'dist', 'src', 'nested', 'file.txt'));
      const error = expectGermanError(root, /Laufzeitdatei-Inventar/);
      expect(error.message).toContain('src/nested/file.txt');
    });
  });

  it('rejects an extra top-level file in dist', () => {
    withFixture({}, (root) => {
      fs.writeFileSync(path.join(root, 'dist', 'extra.txt'), 'extra');
      const error = expectGermanError(root, /unerwartete Einträge/);
      expect(error.message).toContain('extra.txt');
    });
  });

  it('rejects an extra file inside a runtime directory', () => {
    withFixture({}, (root) => {
      fs.writeFileSync(path.join(root, 'dist', 'src', 'extra.js'), 'extra');
      const error = expectGermanError(root, /unerwartete Dateien/);
      expect(error.message).toContain('src/extra.js');
    });
  });

  it('rejects every forbidden top-level non-runtime entry', () => {
    const forbiddenEntries = [
      'docs',
      'tests',
      'scripts',
      '.github',
      '.githooks',
      '.opencode',
      'node_modules',
      'coverage',
      'playwright-report',
      'test-results',
      'README.md',
      'AGENT.md',
      'intent.md',
      'package.json',
      'package-lock.json',
      'eslint.config.js',
      '.jscpd.json',
      '.gitignore',
    ];
    for (const entry of forbiddenEntries) {
      withFixture({}, (root) => {
        const target = path.join(root, 'dist', entry);
        if (entry.includes('.')) {
          fs.writeFileSync(target, 'forbidden');
        } else {
          fs.mkdirSync(target, { recursive: true });
        }
        const error = expectGermanError(root, /Verbotener Nicht-Laufzeit/);
        expect(error.message, entry).toContain(entry);
      });
    }
  });

  it('rejects forbidden nested paths such as .github workflows and docs/tests under runtime directories', () => {
    const nestedCases = [
      {
        setup: (root) => {
          const target = path.join(root, 'dist', '.github', 'workflows', 'ci.yml');
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, 'workflow');
        },
        pattern: /\.github/,
      },
      {
        setup: (root) => {
          const target = path.join(root, 'dist', 'src', 'docs', 'guide.txt');
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, 'guide');
        },
        pattern: /src\/docs/,
      },
      {
        setup: (root) => {
          const target = path.join(root, 'dist', 'vendor', 'tests', 'fake.js');
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, 'test');
        },
        pattern: /vendor\/tests/,
      },
    ];
    for (const { setup, pattern } of nestedCases) {
      withFixture({}, (root) => {
        setup(root);
        const error = expectGermanError(root, /Verbotener Nicht-Laufzeit/);
        expect(error.message).toMatch(pattern);
      });
    }
  });

  it('rejects Markdown and test artifacts in dist', () => {
    const files = [
      'src/notes.md',
      'NOTES.md',
      'src/foo.test.js',
      'src/foo.spec.js',
      'src/test-helper.js',
      'src/ExampleTest.js',
    ];
    for (const file of files) {
      withFixture({}, (root) => {
        const target = path.join(root, 'dist', file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, 'artifact');
        const error = expectGermanError(root, /Verbotene Nicht-Laufzeit-Datei/);
        expect(error.message, file).toContain(file);
      });
    }
  });

  it('rejects a missing README front matter block', () => {
    withFixture({}, (root) => {
      fs.rmSync(path.join(root, 'README.md'));
      expectGermanError(root, /README\.md fehlt/);
    });
    withFixture({}, (root) => {
      fs.writeFileSync(path.join(root, 'README.md'), '# Kein Frontmatter\n');
      expectGermanError(root, /YAML-Frontmatter fehlt/);
    });
    withFixture({}, (root) => {
      fs.writeFileSync(
        path.join(root, 'README.md'),
        '---\nsdk: static\napp_file: dist/index.html\n',
      );
      expectGermanError(root, /YAML-Frontmatter fehlt/);
    });
  });

  it('rejects invalid or missing required front matter fields with German errors', () => {
    const cases = [
      {
        name: 'wrong sdk',
        transform: (text) => text.replace('sdk: static', 'sdk: gradio'),
        pattern: /Frontmatter-Feld "sdk" muss "static" sein/,
      },
      {
        name: 'wrong app_file',
        transform: (text) =>
          text.replace('app_file: dist/index.html', 'app_file: index.html'),
        pattern: /Frontmatter-Feld "app_file" muss "dist\/index\.html" sein/,
      },
      {
        name: 'missing app_build_command',
        transform: (text) =>
          text.replace(/^app_build_command:.*\n/m, ''),
        pattern: /Frontmatter-Feld "app_build_command" fehlt/,
      },
      {
        name: 'wrong app_build_command',
        transform: (text) =>
          text.replace(
            'app_build_command: npm ci --include=dev && npm run check:space',
            'app_build_command: npm run build:space',
          ),
        pattern: /Frontmatter-Feld "app_build_command" muss/,
      },
      {
        name: 'missing hf_oauth',
        transform: (text) => text.replace(/^hf_oauth:.*\n/m, ''),
        pattern: /Frontmatter-Feld "hf_oauth" fehlt/,
      },
      {
        name: 'wrong hf_oauth',
        transform: (text) => text.replace('hf_oauth: true', 'hf_oauth: false'),
        pattern: /Frontmatter-Feld "hf_oauth" muss "true" sein/,
      },
      {
        name: 'missing expiration',
        transform: (text) =>
          text.replace(/^hf_oauth_expiration_minutes:.*\n/m, ''),
        pattern: /Frontmatter-Feld "hf_oauth_expiration_minutes" fehlt/,
      },
      {
        name: 'wrong expiration',
        transform: (text) =>
          text.replace(
            'hf_oauth_expiration_minutes: 480',
            'hf_oauth_expiration_minutes: 60',
          ),
        pattern: /Frontmatter-Feld "hf_oauth_expiration_minutes" muss "480" sein/,
      },
      {
        name: 'missing inference-api scope',
        transform: (text) =>
          text.replace('hf_oauth_scopes:\n  - inference-api', 'hf_oauth_scopes:'),
        pattern: /hf_oauth_scopes.*inference-api/,
      },
      {
        name: 'wrong scope only',
        transform: (text) =>
          text.replace('  - inference-api', '  - api'),
        pattern: /hf_oauth_scopes.*inference-api/,
      },
      {
        name: 'missing scopes field',
        transform: (text) =>
          text.replace('hf_oauth_scopes:\n  - inference-api\n', ''),
        pattern: /hf_oauth_scopes.*inference-api/,
      },
    ];
    for (const { name, transform, pattern } of cases) {
      withFixture({}, (root) => {
        replaceReadme(root, transform);
        const before = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
        expect(before, name).not.toBe(VALID_SPACE_README);
        const error = expectGermanError(root, pattern);
        expect(error.message, name).toMatch(/README\.md/);
      });
    }
  });

  it('CLI exits 0 on success and 1 with German stderr on failure (FR-2, NFR-1)', () => {
    const successRoot = createCliFixture({ entries: RUNTIME_ENTRIES });
    try {
      const build = runNode(successRoot, ['scripts/build-space.js']);
      expect(build.status, build.stderr).toBe(0);
      const verify = runNode(successRoot, ['scripts/verify-space.js']);
      expect(verify.status, verify.stderr).toBe(0);
      expect(verify.stderr).toBe('');
    } finally {
      removeTempSpaceProject(successRoot);
    }

    const missingDistRoot = createCliFixture({ entries: RUNTIME_ENTRIES });
    try {
      const verify = runNode(missingDistRoot, ['scripts/verify-space.js']);
      expect(verify.status).toBe(1);
      expect(verify.stderr).toMatch(/dist\/ fehlt/);
      expect(verify.stderr).toMatch(/build:space/);
    } finally {
      removeTempSpaceProject(missingDistRoot);
    }

    const forbiddenRoot = createCliFixture({ entries: RUNTIME_ENTRIES });
    try {
      expect(
        runNode(forbiddenRoot, ['scripts/build-space.js']).status,
      ).toBe(0);
      const forbiddenPath = path.join(forbiddenRoot, 'dist', 'tests');
      fs.mkdirSync(forbiddenPath, { recursive: true });
      fs.writeFileSync(path.join(forbiddenPath, 'secret.test.js'), 'test');
      const verify = runNode(forbiddenRoot, ['scripts/verify-space.js']);
      expect(verify.status).toBe(1);
      expect(verify.stderr).toMatch(/Verbotener Nicht-Laufzeit/);
      expect(verify.stderr).toMatch(/tests/);
    } finally {
      removeTempSpaceProject(forbiddenRoot);
    }

    const frontMatterRoot = createCliFixture({ entries: RUNTIME_ENTRIES });
    try {
      expect(runNode(frontMatterRoot, ['scripts/build-space.js']).status).toBe(
        0,
      );
      replaceReadme(frontMatterRoot, (text) =>
        text.replace('app_file: dist/index.html', 'app_file: index.html'),
      );
      const verify = runNode(frontMatterRoot, ['scripts/verify-space.js']);
      expect(verify.status).toBe(1);
      expect(verify.stderr).toMatch(/app_file/);
      expect(verify.stderr).toMatch(/dist\/index\.html/);
    } finally {
      removeTempSpaceProject(frontMatterRoot);
    }
  });

  it('is guarded as a CLI so importing verifySpace does not execute verification', () => {
    const root = createCliFixture({ entries: RUNTIME_ENTRIES });
    try {
      const scriptUrl = pathToFileURL(
        path.join(root, 'scripts', 'verify-space.js'),
      ).href;
      const result = runNode(root, [
        '--input-type=module',
        '-e',
        `import(${JSON.stringify(scriptUrl)}).then((module) => { if (typeof module.verifySpace !== 'function') process.exit(2); });`,
      ]);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toBe('');
    } finally {
      removeTempSpaceProject(root);
    }
  });
});
