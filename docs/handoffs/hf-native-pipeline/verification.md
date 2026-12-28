# Verification Report — HF-native Pipeline and Runtime-Only Serving

- **Feature slug:** `hf-native-pipeline`
- **Date:** 2026-12-28
- **Branch:** `feature/hf-static-space`
- **Design handoff:** `docs/handoffs/hf-native-pipeline/design.md`
- **Overall status:** COMPLETE — tester passed, reviewer approved (uncommitted working tree)

## Implementation summary

Replaced all GitHub-hosted automation with a Hugging Face-native release pipeline and verified that only runtime files are served at the Space app URL:

- Deleted the entire `.github/` directory (CI, CodeQL, Dependabot).
- Root `README.md` front matter now sets `app_build_command: npm ci --include=dev && npm run check:space` while keeping `sdk: static`, `app_file: dist/index.html`, and the OAuth metadata.
- New fast gate `npm run check:space` runs lint, duplication, unit tests, `build:space`, and a new artifact/front-matter verifier.
- New `scripts/verify-space.js` validates `dist/` existence, exact runtime inventory from exported `RUNTIME_ENTRIES`, absence of non-runtime files, and README front matter; fails with German errors and exit code 1.
- Full local release gate `npm run check` = `check:space` + Playwright e2e + production dependency audit; new executable `.githooks/pre-push` invokes it, while `.githooks/pre-commit` remains lint + duplication.
- Runtime-only serving isolation: the full repository stays in the HF Space repo, but only `dist/` is served at the app URL; docs/tests/scripts/config return 404. Public Hub source visibility is explicitly documented as unchanged.
- Documentation updated in `README.md`, `AGENT.md`, and `docs/arc42/arc42.md`; remote CodeQL/Dependabot removal and remaining local controls documented.
- Runtime repairs required by the revised design to restore pre-existing failing gates: `mountLoginGate` now appends its `section` to the container, `ChatTurn` `ERROR_KINDS` includes `'unauthorized'`, and `sw.js` `CACHE_VERSION` is bumped to `'v3'` (precache list unchanged).

### Changed production/tooling files

Deleted:
- `.github/workflows/ci.yml`
- `.github/workflows/codeql.yml`
- `.github/dependabot.yml`

Added:
- `scripts/verify-space.js`
- `.githooks/pre-push`

Modified:
- `scripts/build-space.js`
- `package.json`
- `.githooks/pre-commit` (executable mode; content unchanged)
- `README.md`
- `AGENT.md`
- `docs/arc42/arc42.md`
- `src/smarter-eat/hf-auth/boundary/login-gate.js`
- `src/smarter-eat/chat-nutrition/entity/chat-turn.js`
- `sw.js`

Unchanged: `package-lock.json`, dependencies, test configs (except test-owned updates noted below), historical handoffs, and all other runtime files.

## Tests added/changed

- `tests/unit/space/build-space.test.js` — RUNTIME_ENTRIES export, package scripts, README front matter/build command, `.github` removal.
- `tests/unit/space/verify-space.test.js` (new) — success/negative inventory, forbidden/nested paths, front-matter failures, German errors, CLI exit codes, import/no-network/no-write contracts.
- `tests/unit/space/dist-serving.test.js` (new) — HTTP server rooted at `dist/` asserting 200 runtime paths and 404 non-runtime/traversal paths.
- `tests/helpers/space-fixture.js`, `tests/helpers/dist-server.js` (new) — fixture/CLI runner and dist-rooted static server helpers.
- `tests/e2e/space-deployment.spec.js` — front matter, scripts/hooks, `.github` absence, docs contracts, `v3` cache pin, runtime/precache checks.
- `tests/e2e/compatibility.spec.js` — removed deleted `.github` reads; added pipeline/scripts/hooks/docs and non-runtime 404 assertions.
- `tests/e2e/offline-pwa.spec.js` — `v3` cache expectations, unchanged precache membership, deletion of `v1`/`v2` shell caches, docs cache-version checks.
- `tests/e2e/login-gate.spec.js` (new) — mount/clear/single-gate/options/loading/error/framed/destroy regression coverage.
- `tests/unit/chat-nutrition/entities.test.js` — `ChatTurn` `unauthorized`/`fromRow`/invalid-kind regression coverage.
- `tests/e2e/auth.spec.js`, `tests/e2e/accessibility.spec.js`, `tests/e2e/chat-inference.spec.js`, `tests/e2e/per-user-data.spec.js`, `tests/static-server.mjs` — latent e2e test defects exposed once the login gate mounted (deterministic authorize navigation intercept, request-count fixes, clock setup, hidden-gate assertion, iframe fixture title, PGlite request assertion correction).

### Commands and results

Executed with Node 22 (`PATH=/opt/node22/bin:$PATH`), final verification by tester and independently confirmed by reviewer:

- `npm run check:space` — **PASS** (exit 0): ESLint clean; jscpd 10 clones, 2.42% lines / 2.68% tokens; Vitest 24 files / 237 tests passed; `build:space` and `verify:space` succeeded.
- `npm run check` — **PASS** (exit 0): fast gate + Playwright e2e `105 passed` + `npm audit --omit=dev --audit-level=high` found 0 vulnerabilities.
- `npm ci --dry-run --include=dev --ignore-scripts` — **PASS** (exit 0), lockfile in sync.
- `git diff --name-status -- src index.html manifest.webmanifest styles icons vendor sw.js` — only `login-gate.js`, `chat-turn.js`, `sw.js`.
- `.github` absent; `.githooks/pre-commit` and `pre-push` both `-rwxr-xr-x`; no `.skip`/`.only`/`.fixme`/`.todo(` in tests.

## Functional requirements

| FR | Status | Evidence |
| --- | --- | --- |
| FR-1 Hugging Face build gate replaces remote CI | PASS | `README.md` front matter exact `app_build_command: npm ci --include=dev && npm run check:space`; `package.json` exact `check:space`/`check` composition; `check:space` and `check` pass; static assertions in unit/e2e tests. |
| FR-2 Fast gate scripts and package-output verification | PASS | Frozen exported `RUNTIME_ENTRIES`; `verifySpace({ projectRoot })` + CLI with German errors/exit 1; Node built-ins only; comprehensive success/negative/CLI/import tests; `check:space` passes. |
| FR-3 Runtime-only serving isolation | PASS (local; HF smoke manual) | `build:space` exact inventory; `verify:space` rejects drift/forbidden paths; `dist-serving.test.js` asserts 200 runtime / 404 non-runtime paths; e2e disallowed paths extended; docs describe isolation and public-Hub source limits. |
| FR-4 Complete GitHub removal and local security controls documentation | PASS | `.github` directory absent and asserted; only explicit removal statements for CodeQL/Dependabot remain in docs; local ESLint/jscpd/SQL/CSP/audit/lockfile/hooks documented. |
| FR-5 Local git hooks and full release gate | PASS | Both hooks executable with `set -e`; `pre-commit` lint+duplication, `pre-push` `npm run check`; e2e asserts content/modes; README documents setup and bypass caveat. |
| FR-6 Documentation, deployment, rollback consistency | PASS | README/AGENT/arc42 updated for HF-only pipeline, build gate, `dist/` preview/isolation, hooks, caches, rollback; historical handoffs untouched. |
| FR-7 Login-gate mounting repair | PASS | `login-gate.js` appends `section` after construction; `tests/e2e/login-gate.spec.js` covers single mounted gate, clearing, options/loading/error, framed mode, destroy, late rejection; all previously failing e2e suites pass. |
| FR-8 `ChatTurn` unauthorized error kind | PASS | `chat-turn.js` `ERROR_KINDS` includes `'unauthorized'`; unit regression for constructor/`fromRow`/invalid kind; migration/chat/e2e suites pass. |
| FR-9 Service-worker cache version `v3` | PASS | `sw.js` `CACHE_VERSION = 'v3'`, `PRECACHE_URLS` unchanged; offline-pwa and deployment tests pin `v3` and assert `v1`/`v2` cleanup; README/AGENT updated while schema v2 references remain. |

## Non-functional requirements

| NFR | Status | Evidence |
| --- | --- | --- |
| NFR-1 Reproducible/deterministic HF build | PASS | Node-built-in-only scripts asserted; lockfile in sync; `check:space` excludes Playwright/audit; 237 unit tests pass. Full clean `npm ci` not re-executed (dry-run confirmed sync). |
| NFR-2 Runtime-only serving and deployment security | PASS | Negative verifier tests for forbidden/nested/front-matter drift; dist HTTP 404/200 tests; runtime diff limited to the three allowed files; `.github` absent; public source visibility honestly documented. |
| NFR-3 Local quality/security gates preserved | PASS (pre-existing coverage note) | `npm run check` exits 0 with lint, duplication, 237 unit, build+verify, 105 e2e, audit 0 vulnerabilities; docs record lost remote SAST/dependency bot. Pre-existing coverage-threshold enablement gap noted below. |
| NFR-4 Maintainability, BCE preservation, bounded performance | PASS | Only three runtime files changed; `RUNTIME_ENTRIES` defined once and reused; `verify-space.js` local-only/no-network; historical handoffs untouched. |
| NFR-5 Operability, rollout, rollback | PASS (HF platform smoke manual) | README documents push/build/log/smoke/rollback, local build/preview; CLI negative tests prove failure exit; no schema/data changes. Deployed HF build-log and 404 smoke remain manual post-push steps (assumptions A2/A8). |

## Reviewer verdict

**STATUS: APPROVED.** Reviewer verified all FR-1..FR-9 and NFR-1..NFR-5 mapped to code/tests/docs, independently ran `npm run check:space` and `npm run check` (both passed), confirmed BCE/ownership boundaries, no runtime drift beyond allowed fixes, hooks executable, historical handoffs untouched, and no active GitHub workflow references.

### Non-blocking findings

1. **[Minor, pre-existing] Vitest coverage threshold not enabled:** `tests/vitest.config.js` declares 80% line threshold but `test:unit` does not run with `--coverage`. Pre-existing at HEAD, unchanged by this feature; owner noted as analyst-designer/documentation drift.
2. **[Nit] Missing negative unit test for absent runtime source in `verify-space.js`:** validation is implemented (`Erforderliche Laufzeitquellen fehlen...`) but no dedicated fixture removes a runtime source. Owner: tester.
3. **[Nit / informational] Relaxed PGlite request assertion in `tests/e2e/auth.spec.js`:** original assertion was a latent test defect because `app-shell.js` statically imports the lazy `pglite-loader.js`; updated assertion still forbids `/vendor/pglite/`, `pglite.wasm/data`, and IndexedDB initialization before auth. Owner: tester.

## Unresolved issues and residual risks

- Manual Hugging Face verification (build-log inspection, confirmation that failed builds do not publish new output, direct-URL 404 smoke check, rollback rebuild) cannot be executed from this repository and remains a post-push step (assumptions A2/A8).
- Public HF Spaces expose repository source files on the Hub even though the app URL does not serve them; accepted per clarification C2.
- No remote CodeQL SAST or Dependabot automation remains; dependency/security review relies on local ESLint rules, parameterized SQL review, `npm audit`, lockfile, and manual `npm outdated`.
- Local hooks are optional/bypassable; the HF fast gate is the authoritative remote gate and intentionally excludes Playwright e2e and audit.
- Pre-existing Vitest coverage-threshold configuration drift remains unchanged out of scope.
- Double dependency install may occur if HF performs an implicit install before `app_build_command`; accepted deterministic-build tradeoff.
