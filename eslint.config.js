import js from '@eslint/js';
import globals from 'globals';

const unsafeDomRules = {
  'no-eval': 'error',
  'no-new-func': 'error',
  'no-restricted-syntax': [
    'error',
    {
      selector: "MemberExpression[property.name='innerHTML']",
      message: 'innerHTML ist wegen XSS-Schutz verboten; nutze textContent oder DOM-Knoten.',
    },
    {
      selector: "MemberExpression[property.name='outerHTML']",
      message: 'outerHTML ist wegen XSS-Schutz verboten; nutze DOM-Knoten.',
    },
    {
      selector: "MemberExpression[property.name='insertAdjacentHTML']",
      message: 'insertAdjacentHTML ist wegen XSS-Schutz verboten; nutze DOM-Knoten.',
    },
    {
      selector: "CallExpression[callee.object.name='document'][callee.property.name=/^write(ln)?$/]",
      message: 'document.write ist verboten.',
    },
  ],
};

export default [
  {
    ignores: ['node_modules/**', 'vendor/**', '_site/**', 'dist/**', 'coverage/**', 'playwright-report/**', 'test-results/**'],
  },
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
      'no-empty': ['error', { allowEmptyCatch: false }],
    },
  },
  {
    files: ['src/**/*.js', 'sw.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.serviceworker,
      },
    },
    rules: unsafeDomRules,
  },
  {
    files: ['scripts/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['*.js', '.githooks/**', 'tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
        ...globals.browser,
        describe: 'readonly',
        it: 'readonly',
        test: 'readonly',
        expect: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
      },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
];
