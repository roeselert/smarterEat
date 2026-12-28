# HF-native Pipeline and Runtime-Only Serving — Design Handoff

## 1. Summary

smarterEat is developed and hosted directly in a **Hugging Face Space git repository**. GitHub is abandoned completely: all GitHub Actions workflows, CodeQL configuration, Dependabot configuration, and active GitHub CI/deployment references are removed.

The static Hugging Face Space build Job becomes the automated release gate. Its `app_build_command` runs `npm ci --include=dev` followed by a new fast gate, `npm run check:space`, which executes lint, duplication, unit tests, `build:space`, and a new package-output verification (`scripts/verify-space.js`). A failing fast gate fails the HF Space build and prevents publishing new build output. The full local release gate remains `npm run check` (fast gate + Playwright e2e + production dependency audit), available manually and from a new local `pre-push` hook.

The Space continues to declare `sdk: static`, `app_file: dist/index.html`, and the existing OAuth metadata. Because Hugging Face serves a static Space from the directory containing `app_file` (`dist/`), only `dist/` is reachable through the app URL: `docs/`, `tests/`, `scripts/`, handoffs, lockfiles, hooks, and package configuration are not served. The full repository remains in the Space repository, and source visibility on the HF Hub is unchanged.

Post-implementation verification also identified two pre-existing runtime defects at HEAD that blocked the fast gate and 18 existing e2e tests: `mountLoginGate` cleared its container but never mounted the created login-gate section, and `ChatTurn`'s `ERROR_KINDS` rejected the `unauthorized` kind required by schema migration v2. Scope is expanded minimally to repair both defects, with the mandatory service-worker cache version bump from `'v2'` to `'v3'` because those runtime assets are precached. No other runtime BCE component, schema migration, precache-list membership, or browser feature is changed.

## 2. Scope

### In scope

- Remove the entire `.github/` directory: `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `.github/dependabot.yml`.
- Replace the remote GitHub CI/deployment workflow with:
  - HF static Space build configuration in root `README.md` front matter: `app_build_command: npm ci --include=dev && npm run check:space`.
  - A fast HF build gate `npm run check:space` (lint, duplication, unit tests, `build:space`, package-output verification).
  - A new production verification script `scripts/verify-space.js` and exported `RUNTIME_ENTRIES` from `scripts/build-space.js`.
  - Updated `package.json` scripts, including `verify:space`, `check:space`, and a full `check` that includes the fast gate plus Playwright e2e and `npm audit --omit=dev --audit-level=high`.
  - Local git hooks: keep `.githooks/pre-commit` (lint + duplication), add `.githooks/pre-push` running `npm run check`; both executable and documented under `git config core.hooksPath .githooks`.
- Enforce and verify runtime-only serving:
  - `app_file: dist/index.html` keeps `dist/` as the only served directory; `scripts/build-space.js` continues to copy only runtime entries.
  - `scripts/verify-space.js` validates the built `dist/` exact file inventory, rejects non-runtime/forbidden entries, and validates the README front matter that configures the Space and build gate.
  - Tests prove non-runtime files are absent from `dist/` and return 404 when `dist/` is served as the Space document root.
- Remove GitHub CI/CodeQL/Dependabot references and document the replacement controls in `README.md`, `AGENT.md`, and `docs/arc42/arc42.md`.
- Document the HF-only pipeline, non-runtime serving isolation, local preview of `dist/`, and rollback/verification expectations.
- Repair two pre-existing runtime defects that block `npm run check:space`, `npm run check`, and 18 existing e2e tests:
  - `src/smarter-eat/hf-auth/boundary/login-gate.js`: mount the generated login-gate `section` into the supplied container so the unauthenticated gate is visible and interactive.
  - `src/smarter-eat/chat-nutrition/entity/chat-turn.js`: add `'unauthorized'` to `ERROR_KINDS` (between `'http'` and `'invalid_response'`) so failed turns persisted by migration v2 can be constructed and hydrated.
  - `sw.js`: increment `CACHE_VERSION` from `'v2'` to `'v3'` per the documented service-worker cache policy because precached runtime JS assets change; `PRECACHE_URLS` membership stays unchanged.
  - Update `README.md` and `AGENT.md` current cache-version references to `'v3'`, and let the tester update cache-version test expectations to `'v3'`.

### Out of scope

- Runtime application changes beyond the three targeted files listed in scope (`src/smarter-eat/hf-auth/boundary/login-gate.js`, `src/smarter-eat/chat-nutrition/entity/chat-turn.js`, `sw.js`); in particular no changes to `index.html`, `manifest.webmanifest`, `styles/`, `icons/`, `vendor/`, or other `src/` modules, and no new BCE layers, dependencies, or feature behavior.
- Schema changes, data migrations, or service-worker strategy/precache-list changes; database schema remains v2 and `PRECACHE_URLS` membership is unchanged (the `CACHE_VERSION` bump to `'v3'` is solely the documented consequence of changing runtime assets).
- Running Playwright Chromium e2e or `npm audit` inside the HF static Space build Job (fast gate only by clarification; browser/system dependencies are not assumed in the HF build environment).
- Protecting or hiding the full source repository on the HF Hub (public Space source visibility is explicitly accepted; only app-URL serving is isolated).
- Splitting into separate source and public deployment Spaces, removing non-runtime files from the Space repository, or changing Space visibility.
- Replacing CodeQL/Dependabot with another remote SaaS/SAST service; local controls are documented instead.
- Rewriting historical handoffs such as `docs/handoffs/hf-static-space/design.md` or `docs/handoffs/smarter-eat-mvp/*`; this handoff supersedes their pipeline expectations.
- Adding a new external CI service, self-hosted runner, or third-party CI bot.

## 3. Clarifications and Assumptions

### Clarifications (question -> answer)

| # | Question | Answer |
| --- | --- | --- |
| C1 | Which automated pipeline replaces GitHub Actions? | (a) HF static Space build Job runs the fast checks (`lint`, `duplication`, unit tests, `build:space`, package-output verification) via `app_build_command`; a failing check fails the HF build and prevents publishing new output. Full `npm run check` (including Playwright e2e and audit) remains a local pre-push hook / manual release gate. No GitHub workflows. |
| C2 | What does “docs, tests etc. should not be served” cover regarding the HF Space repository? | (a) App-serving isolation only: keep the full repository in the HF Space repo; `app_file: dist/index.html` and `npm run build:space` ensure only `dist/` is served by the Space URL, so `/docs/`, `/tests/`, `/scripts/`, `/README.md`, `/package.json`, etc. return 404 from the app. Source files (including docs/tests) remain visible on the HF Hub if the Space is public, as in the current static-Space model. |
| C3 | How are CodeQL/Dependabot handled after deleting `.github/`? | (a) Drop both explicitly; document the loss of remote SAST and dependency-bot automation. Retain local controls already present: ESLint unsafe-DOM/eval rules, parameterized-SQL review, `npm audit --omit=dev --audit-level=high`, and the committed `package-lock.json`. |
| C4 | Post-implementation verification at HEAD found two pre-existing production defects unrelated to the pipeline change but blocking `npm run check:space` / `npm run check` and 18 e2e tests (login-gate section never mounted into its container; `ChatTurn` `ERROR_KINDS` omits `'unauthorized'`). How should this design gap be resolved? | Expand scope minimally to repair both defects in this handoff: mount the login-gate section into its container, add `'unauthorized'` to `ChatTurn` `ERROR_KINDS` in the migration-v2-compatible position, and bump `CACHE_VERSION` from `'v2'` to `'v3'` per repository policy because precached runtime assets change. Do not relax `npm run check:space` or `npm run check` to accept failing pre-existing suites. |

### Assumptions (with impact if wrong)

| # | Assumption | Impact if wrong |
| --- | --- | --- |
| A1 | The HF static Space build Job provides Node.js 22 and npm, has network access to install npm packages, and executes `app_build_command` in the Space repository root. The build Job may also perform an implicit install before the command; the explicit `npm ci --include=dev` remains deterministic and idempotent. | If Node/npm or the npm registry were unavailable in the build Job, the HF build would fail; the fallback would be to reduce `app_build_command` to `npm run build:space` and rely on local gates, weakening the remote gate. |
| A2 | Verified from Hugging Face “Static HTML Spaces” documentation (not executable from this repository): the Space build runs `app_build_command` in a Job, stores generated files in `refs/convert/build`, and serves files relative to the directory containing `app_file`. With `app_file: dist/index.html`, only `dist/` is served; repository paths such as `/docs/...`, `/tests/...`, `/README.md`, and `/.github/...` resolve under `dist/` and therefore return 404. | If HF ever served the repository root instead of the `app_file` directory, non-runtime files would become web-reachable. The front-matter guard, `verify:space`, and deployed smoke check detect configuration drift; stronger isolation would require a separate deployment Space/repo (out of scope). |
| A3 | `package-lock.json` remains committed and in sync with `package.json`; no new production/runtime dependencies are added. `npm ci --include=dev` requires the lockfile and installs devDependencies even if the environment sets production-only defaults. | Missing or out-of-sync lockfile makes `npm ci` fail and blocks the HF build; updating dependencies requires a deliberate lockfile update. |
| A4 | The HF static Space build Job does not reliably provide a headless Chromium/system libraries, so Playwright e2e remains outside the fast gate and is enforced locally via `npm run check`/pre-push. | If full remote e2e were required, the build command would need browser installation and system dependencies in the HF Job; that is a future, higher-risk change. |
| A5 | The full source repository remains in the Space repo and may be publicly readable when the Space is public; non-runtime files are not served by the app URL but are not hidden from the Hub. | If source hiding were required, a protected/private Space or separate public deployment repository would be needed; that is out of scope per C2. |
| A6 | Historical handoff documents under `docs/handoffs/**` are historical records and are not rewritten. `docs/arc42/arc42.md` is updated only for deployment/CI/quality-gate/non-runtime-serving claims affected by this feature; unrelated pre-existing arc42 drift (e.g. older auth/schema wording) is not rewritten here. | Full arc42 synchronization remains a separate documentation task; tests should target the changed claims, not unrelated historical drift. |
| A7 | The existing local dev workflow (serving the repository root for development) remains a developer-only convenience; only the deployed HF Space app URL must exclude non-runtime files. README documents serving `dist/` for a production-like local preview. | If local root serving were also forbidden, local development would need a dev server restructure; not required by this feature. |
| A8 | A failed HF Space build leaves the previously published build output in place (or at least does not publish the failed revision). Rollback is a revert commit pushed to the Space repo, which triggers a rebuild. | If HF behavior differs, operators must inspect Space build logs and manually restore a known-good revision; the gate still prevents a successful build containing failed checks from publishing. |
| A9 | The two runtime defects are pre-existing at HEAD (confirmed against `git show HEAD`) and the expected repaired behavior is already specified and tested by repository artifacts: `docs/handoffs/hf-static-space/design.md` FR-14, the migration v2 `unauthorized` constraint, `InferenceError` kinds, and the existing unit/e2e tests. | If a test expectation were itself wrong, a separate requirements decision would be needed; repository evidence consistently expects the repaired behavior, so minimal production repair is the compatible choice. |

## 4. Functional Requirements

### FR-1: Hugging Face Space build gate replaces remote CI
- Requirement: Root `README.md` front matter keeps `sdk: static`, `app_file: dist/index.html`, `hf_oauth: true`, `hf_oauth_expiration_minutes: 480`, and `hf_oauth_scopes: [inference-api]`, and sets `app_build_command: npm ci --include=dev && npm run check:space`. The HF Space build Job runs this command on Space updates; the fast gate includes lint, duplication, unit tests, `build:space`, and package-output verification, and never invokes Playwright e2e or npm audit. A failing fast gate fails the HF build and prevents publishing new build output. The full `npm run check` remains the manual/local release gate.
- Acceptance criteria (Given/When/Then):
  - Given the root `README.md` front matter, when parsed as YAML, then it contains the exact values above and the exact single-line `app_build_command: npm ci --include=dev && npm run check:space`.
  - Given a clean Space repository checkout with a committed lockfile and the repaired runtime files, when the HF build command runs, then `npm ci --include=dev` installs devDependencies and `npm run check:space` completes lint, duplication, the complete unit suite (including `ChatTurn` `unauthorized` handling), `build:space`, and `verify:space` successfully without requiring Playwright or a browser, with no skipped or waived pre-existing failures.
  - Given a lint/duplication/unit/build/verification failure, when the HF build runs, then the command exits non-zero so the HF build fails and no new build output is published.
  - Given `npm run check` locally, when it runs, then it executes `check:space`, then Playwright e2e, then `npm audit --omit=dev --audit-level=high`.
- Priority: Must
- Verification: Static front-matter/script tests; `npm ci --include=dev` and `npm run check:space` in a clean checkout; mocked/negative fast-gate checks; manual HF Space build-log inspection; reviewer audit.

### FR-2: Fast gate scripts and package-output verification
- Requirement: `package.json` defines `"verify:space": "node scripts/verify-space.js"`, `"check:space": "npm run lint && npm run duplication && npm run test:unit && npm run build:space && npm run verify:space"`, and `"check": "npm run check:space && npm run test:e2e && npm audit --omit=dev --audit-level=high"`; existing scripts `lint`, `duplication`, `build:space`, `test:unit`, `test:e2e`, and `test` retain their behavior. `scripts/build-space.js` exports `RUNTIME_ENTRIES` while preserving `buildSpace()` behavior and Node-built-in-only imports. New `scripts/verify-space.js` uses Node built-ins plus `./build-space.js`, exports `verifySpace({ projectRoot }? )` with a CLI guard, and throws German errors when:
  - `dist/` is missing or not a directory;
  - the `dist/` file inventory does not exactly equal the expected runtime file inventory derived from `RUNTIME_ENTRIES`;
  - `dist/` contains forbidden non-runtime entries (including `docs`, `tests`, `scripts`, `.github`, `.githooks`, `.opencode`, `node_modules`, `coverage`, `playwright-report`, `test-results`, `README.md`, `AGENT.md`, `intent.md`, `package.json`, `package-lock.json`, `eslint.config.js`, `.jscpd.json`, `.gitignore`, or any Markdown/test files);
  - the README front matter is missing or does not contain the required static-Space/OAuth/build-gate values from FR-1.
  On failure the CLI prints the German error to stderr and exits with code 1; on success it exits 0.
- Acceptance criteria (Given/When/Then):
  - Given a freshly built `dist/`, when `npm run verify:space` runs, then it exits 0 and reports no errors.
  - Given `dist/` is absent, missing a runtime file, has an extra file, or contains `docs/`, `tests/`, `.github/`, `README.md`, or `package.json`, when `verifySpace` runs, then it throws a German error naming the offending path and the CLI exits 1.
  - Given the repository README has `app_file: index.html`, wrong `sdk`, missing OAuth values, or an `app_build_command` not matching the fast gate, when `verifySpace` runs, then it throws a German error and the build gate fails.
  - Given `scripts/verify-space.js`, when its imports are inspected, then it uses only Node built-ins and the local `./build-space.js`; `scripts/build-space.js` imports only Node built-ins.
  - Given `npm run check:space`, when run from the repository root, then it runs in the specified order and produces a verified `dist/`.
- Priority: Must
- Verification: Vitest unit tests for `build-space.js` and `verify-space.js` (success, missing/extra/forbidden files, front-matter failures, CLI exit codes); `npm run check:space`; reviewer import/placement audit.

### FR-3: Runtime-only serving isolation
- Requirement: The deployed static Space serves only files under `dist/` because `app_file: dist/index.html` and the build Job publishes the output relative to the `app_file` directory. `dist/` contains exactly `index.html`, `manifest.webmanifest`, `sw.js`, `styles/`, `icons/`, `src/`, and `vendor/` with their runtime files. Non-runtime repository content (`docs/`, `tests/`, `scripts/`, `README.md`, `AGENT.md`, `package.json`, `package-lock.json`, `eslint.config.js`, `.jscpd.json`, `.githooks/`, `.github/`, handoffs, coverage/report directories) is never copied to `dist/` and is not reachable via the Space app URL. The full repository remains in the Space git repo; public Hub source visibility is unchanged. README clearly distinguishes local dev serving of the repository root from production-like `dist/` serving/HF deployment.
- Acceptance criteria (Given/When/Then):
  - Given the repository, when `npm run build:space` runs, then `dist/` contains only the exact runtime file inventory and no docs/tests/scripts/config/handoff files.
  - Given `dist/` is served as the document root (locally or as the HF Space artifact), when requesting `/`, `/index.html`, runtime assets under `/src/`, `/vendor/`, `/styles/`, `/icons/`, `/sw.js`, and `/manifest.webmanifest`, then they return 200; when requesting `/docs/...`, `/tests/...`, `/scripts/...`, `/README.md`, `/AGENT.md`, `/package.json`, `/package-lock.json`, `/.github/...`, `/.githooks/...`, or `/docs/handoffs/hf-native-pipeline/design.md`, then they return 404.
  - Given `verify:space` runs in the HF build gate, then any accidental non-runtime file in `dist/` or change to `app_file`/`sdk` front matter fails the build.
  - Given a manual deployment smoke check on the direct static Space URL, then app assets load and the non-runtime paths above return 404.
- Priority: Must
- Verification: Build/verify unit tests; HTTP test serving `dist/` and asserting status codes; `tests/e2e/space-deployment.spec.js` and `tests/e2e/compatibility.spec.js` updates; manual HF Space smoke test.

### FR-4: Complete GitHub removal and local security controls documentation
- Requirement: Delete `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, and `.github/dependabot.yml` (the entire `.github/` directory). Remove active GitHub Actions/CI/Pages/CodeQL/Dependabot references from `README.md`, `AGENT.md`, and `docs/arc42/arc42.md`. Existing local controls remain and are documented: ESLint flat config including unsafe-DOM/eval restrictions; jscpd duplication threshold; parameterized SQL review; CSP; `npm audit --omit=dev --audit-level=high`; committed `package-lock.json`; local hooks. Documentation explicitly records that remote CodeQL SAST and Dependabot dependency updates are removed and not replaced by another remote service. Historical handoff documents under `docs/handoffs/**` are not rewritten except the new handoff.
- Acceptance criteria (Given/When/Then):
  - Given the repository, when inspecting `.github/`, then the directory and all workflow/CodeQL/Dependabot files are absent and no production script references them.
  - Given `README.md`, `AGENT.md`, and `docs/arc42/arc42.md`, when searching for active GitHub Actions/workflow/CodeQL/Dependabot/GitHub Pages references, then none remain; the HF-native build gate, local full check, hook workflow, runtime-only serving, and explicit loss of remote SAST/dependency-bot automation are described.
  - Given local security controls, then ESLint rules, `npm audit --omit=dev --audit-level=high`, lockfile usage, and `npm run check` remain available and documented.
  - Given existing tests that referenced `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, and `.github/dependabot.yml`, when the test suite runs, then they assert the new absence/pipeline contract instead of reading deleted files.
- Priority: Must
- Verification: Repository file inventory/static tests; grep review for references; `npm run check`; reviewer documentation audit.

### FR-5: Local git hooks and full release gate
- Requirement: `.githooks/pre-commit` continues to run `npm run lint` and `npm run duplication`. New `.githooks/pre-push` runs `npm run check` (`check:space`, Playwright e2e, production audit). Both hooks are executable and enabled by `git config core.hooksPath .githooks`; README documents that hooks are local/optional and bypassable, the HF build fast gate is the authoritative remote gate, local e2e requires Playwright Chromium installation, and developers can run `npm run check` manually.
- Acceptance criteria (Given/When/Then):
  - Given `.githooks/pre-commit`, when inspected, then it fails on lint or duplication errors.
  - Given `.githooks/pre-push`, when inspected, then it runs `npm run check` with `set -e` and is executable.
  - Given README hook instructions, then `git config core.hooksPath .githooks`, pre-commit scope, pre-push full check scope, and the bypass/remote-gate caveat are documented.
- Priority: Must
- Verification: Static hook tests/content checks; executable-bit check; README review; `npm run check` manual run.

### FR-6: Documentation, deployment, and rollback consistency
- Requirement: `README.md`, `AGENT.md`, and `docs/arc42/arc42.md` describe the HF-only development/deployment model: repository lives in the HF Space repo, pushes trigger the HF build Job, `npm ci --include=dev && npm run check:space` gates publishing, only `dist/` is served at the app URL, non-runtime files are not served (while source may be visible on the Hub), local preview can serve `dist/`, and rollback is a revert commit/rebuild. Remove stale GitHub pages/CI/`_site` claims in the affected arc42 deployment/quality-gate sections. Historical handoffs remain untouched.
- Acceptance criteria (Given/When/Then):
  - Given README, when read, then it documents the exact build command, fast vs full gate, local `dist/` preview, non-runtime isolation, hook setup, HF-only repo workflow, security-control changes, and rollback.
  - Given `AGENT.md`, when read, then the CI/CD pipeline concept and deployment/tooling table describe the HF build gate and local pre-push gate, with no GitHub Actions/Pages/CodeQL/Dependabot claims.
  - Given `docs/arc42/arc42.md`, when inspecting deployment view, context, quality goals, crosscutting concepts, quality gates, and quality scenarios affected by this change, then they describe the HF static Space build pipeline, `dist/` serving root, local hooks, and absence of GitHub workflows; unaffected historical content is not rewritten.
- Priority: Must
- Verification: Documentation review/tests for required phrases and forbidden stale references; reviewer audit.

### FR-7: Restore login gate mounting in `hf-auth` boundary
- Requirement: `mountLoginGate(container, options)` in `src/smarter-eat/hf-auth/boundary/login-gate.js` must mount its generated `<section data-testid="login-gate">` into `container` after clearing existing children, so the unauthenticated gate is visible and usable. Existing German texts, accessible roles/labels, test IDs (`login-gate`, `login-button`, `login-status`, `login-error`, `login-framed-guidance`, `login-open-direct`), options (`onLogin`, `onOpenDirect`, `framed`, `error`, `notice`, `loading`, `directUrl`), returned controller (`element`, `setLoading`, `setError`, `destroy`), and safe DOM construction remain unchanged. Mounting into an empty or prepopulated container leaves exactly one gate; `destroy()` clears the container; a late async `onLogin` rejection after destroy must not mutate detached DOM.
- Acceptance criteria (Given/When/Then):
  - Given an empty or previously populated container and default mount, when `mountLoginGate` returns, then the container contains exactly one mounted `login-gate` section equal to the returned `.element`, with heading "Anmeldung erforderlich", description, empty status/error, and an enabled "Mit Hugging Face anmelden" button; previous children are removed.
  - Given `framed: true`, then the mounted gate shows framed guidance and direct link and no login button; given `error`, `notice`, or `loading` options, then visible status/error reflect them; `setLoading`/`setError` update the visible nodes and button disabled state.
  - Given `destroy()` or a second `mountLoginGate` call on the same container, then the prior gate is removed, no duplicate nodes remain, and a pending `onLogin` rejection after destroy does not modify removed DOM.
  - Given a clean unauthenticated browser context, when `app-shell` boots, then the login gate is visible and interactive; no PGlite, IndexedDB, or OAuth requests occur before login; framed mode and login/error/offline/expired/unauthorized scenarios remain as specified by existing auth tests.
- Priority: Must
- Verification: Existing Playwright suites `tests/e2e/auth.spec.js` (FR-2 clean-context visibility/heading/button and subsequent gate interactions), `accessibility.spec.js`, `offline-pwa.spec.js`, `performance.spec.js`, `chat-inference.spec.js`, `inference-settings.spec.js`, and `per-user-data.spec.js` (the 18 previously failing tests) must pass; tester may add a direct assertion that `#app` contains exactly one mounted gate. No new DOM test dependency is required.

### FR-8: Accept `unauthorized` error kind in `ChatTurn` entity
- Requirement: `ERROR_KINDS` in `src/smarter-eat/chat-nutrition/entity/chat-turn.js` must include `'unauthorized'` at the position between `'http'` and `'invalid_response'`. `ChatTurn` must accept `errorKind: 'unauthorized'` (including `ChatTurn.fromRow` rows with `error_kind = 'unauthorized'` from schema migration v2) and preserve existing validation, error codes, frozen state, and status helpers. This aligns the entity with the migration v2 constraint, `InferenceError`, and existing design FR-14.
- Acceptance criteria (Given/When/Then):
  - Given `ERROR_KINDS`, then it equals `['unconfigured', 'offline', 'network', 'timeout', 'http', 'unauthorized', 'invalid_response']` and `TURN_STATUSES` is unchanged.
  - Given a failed `ChatTurn` with `errorKind: 'unauthorized'` and `errorStatus: 401`, or `ChatTurn.fromRow` with `error_kind: 'unauthorized'`, then construction/hydration succeeds and preserves the fields.
  - Given an unknown/invalid error kind, then the constructor still throws an error with code `INFERENCE_INVALID_RESPONSE` and the German message; `errorKind: null` remains accepted.
  - Given HTTP 401 or token-provider/missing-token flows, then the failed turn is persisted with kind `unauthorized`, survives re-login, and Retry/manual fallback works as specified.
- Priority: Must
- Verification: `tests/unit/chat-nutrition/entities.test.js` (existing exact `ERROR_KINDS`/constructor assertions), `tests/unit/chat-nutrition/chat-conversation.test.js`, `tests/unit/local-store/migrations.test.js`, `tests/unit/local-store/local-database.test.js`, and `tests/e2e/chat-inference.spec.js`; tester may add a `ChatTurn.fromRow` unauthorized regression if absent; existing tests must not be weakened.

### FR-9: Service-worker cache version bump for repaired runtime assets
- Requirement: Because `login-gate.js` and `chat-turn.js` are precached runtime assets, `sw.js` must increment `CACHE_VERSION` from `'v2'` to `'v3'` per the documented cache policy, yielding `CACHE_NAME = smarter-eat-shell-v3`; `PRECACHE_URLS` membership remains unchanged and complete. `README.md` and `AGENT.md` must state the current cache version `'v3'` while preserving PGlite schema v2 references. Cache tests must update pinned expectations from `v2` to `v3` and verify old caches are removed.
- Acceptance criteria (Given/When/Then):
  - Given `sw.js`, then `CACHE_VERSION` is `'v3'`, `CACHE_NAME` derives from it, `PRECACHE_URLS` contains exactly all runtime files except `sw.js`, and no OAuth/inference URLs are cached.
  - Given `README.md` and `AGENT.md`, then current service-worker cache version documentation is `'v3'` and schema-version references remain v2.
  - Given offline PWA activation with previous `v1`/`v2` caches, then the `smarter-eat-shell-v3` cache is installed with all precache entries and old shell caches are deleted.
  - Given `tests/e2e/offline-pwa.spec.js` and `tests/e2e/space-deployment.spec.js`, then pinned cache assertions expect v3 and pass.
- Priority: Must
- Verification: Updated `tests/e2e/offline-pwa.spec.js` (`SHELL_CACHE_NAME`, `CACHE_VERSION` expectation, old-cache assertions) and `tests/e2e/space-deployment.spec.js`; README/AGENT static checks; `npm run check`.

## 5. Non-Functional Requirements

### NFR-1: Reproducible and deterministic HF build
- Requirement: The HF build installs dependencies from the committed lockfile with devDependencies enabled (`npm ci --include=dev`) before executing the fast gate. The build command must not rely on ambient globally installed lint/test tools, implicit install behavior, Playwright browsers, or unpinned versions. `scripts/build-space.js` and `scripts/verify-space.js` use Node built-ins only (plus the local build helper import).
- Measurable acceptance criteria: A clean checkout (no `node_modules`) with `package-lock.json` passes `npm ci --include=dev && npm run check:space`; `npm ci` fails loudly if the lockfile is missing/out of sync; no Playwright command or browser download is invoked in `check:space`; script imports contain no third-party packages.
- Verification method: Clean-install command run; static script/import inspection; package script assertions; reviewer audit.

### NFR-2: Runtime-only serving and deployment security
- Requirement: The deployed app URL exposes only runtime files from `dist/`. Non-runtime repository files must not be copied, cached, or served. The Space front matter must keep the static SDK, `app_file: dist/index.html`, OAuth configuration, and the verified build gate. The minimal runtime repairs do not alter the serving allowlist or add non-runtime content. Public source visibility on the Hub is accepted and explicitly documented; no false claim of source secrecy is made.
- Measurable acceptance criteria: `verify:space` fails on any non-runtime file in `dist/` or misconfigured `sdk`/`app_file`/`app_build_command`/OAuth front matter; a server rooted at `dist/` returns 404 for all tested non-runtime paths and 200 for app assets; `npm run build:space` output is exactly the runtime allowlist with unchanged file membership; no `.github` directory exists in the repository; only `src/smarter-eat/hf-auth/boundary/login-gate.js`, `src/smarter-eat/chat-nutrition/entity/chat-turn.js`, and `sw.js` change among runtime files.
- Verification method: Unit/HTTP tests; `verify:space` negative tests; front-matter static tests; manual HF Space smoke check; runtime-diff review; reviewer audit.

### NFR-3: Local quality/security gates preserved after removing GitHub automation
- Requirement: Removing `.github/` must not silently remove quality/security coverage, and failing pre-existing suites must be repaired rather than waived. Local `npm run check` continues to enforce lint, duplication, unit coverage threshold, Playwright e2e, production dependency audit, `build:space`, and `verify:space`. ESLint unsafe-DOM/eval rules, parameterized SQL, CSP, lockfile, and local hooks remain. The loss of remote CodeQL and Dependabot is explicitly documented, with manual dependency review (`npm outdated`, `npm audit`) remaining a maintainer responsibility.
- Measurable acceptance criteria: `npm run check` exits 0 with all unit and Playwright e2e tests passing, including the previously failing `ChatTurn` `ERROR_KINDS` test and the 18 login-gate-dependent tests, with no skipped or excluded suites; lint/duplication/unit/e2e/audit/build/verify commands are all reachable from `check` or its `check:space` dependency; `npm audit --omit=dev --audit-level=high` remains in `check`; README/AGENT/arc42 state no remote SAST or dependency bot exists; no GitHub workflow files remain.
- Verification method: `npm run check`; `npm run check:space`; package-script static assertions; documentation review; reviewer audit.

### NFR-4: Maintainability, BCE preservation, and bounded build performance
- Requirement: No runtime BCE structure or dependency direction changes; the only runtime edits are the two targeted defect repairs inside existing boundary/entity layers plus the required `sw.js` cache version bump. Release tooling stays outside `src/smarter-eat/**` so it is never part of `dist/` or the service-worker precache. The fast gate does not run Playwright or audit; verification walks the finite runtime file set with no network calls. Documentation changes stay consistent with repository conventions and do not rewrite historical handoffs.
- Measurable acceptance criteria: Only `src/smarter-eat/hf-auth/boundary/login-gate.js`, `src/smarter-eat/chat-nutrition/entity/chat-turn.js`, and `sw.js` differ under runtime paths; no other file under `src/`, `index.html`, `manifest.webmanifest`, `styles/`, `icons/`, or `vendor/` changes; `RUNTIME_ENTRIES` exists in one production place and is reused by build/verify; `CACHE_VERSION` is `'v3'` per policy and `PRECACHE_URLS` membership is unchanged; `check:space` uses no Playwright/browser process; `verify:space` completes using local filesystem only; lint/duplication/unit suite pass; historical handoff files unchanged.
- Verification method: Diff/file-inventory review; script inspection; cache-version static checks; `npm run check:space` timing/process observation; reviewer BCE/scope audit.

### NFR-5: Operability, rollout, and rollback
- Requirement: Deployment is performed by pushing to the HF Space repository; the build gate's log is the release evidence. A failed gate must not publish a new build. Rollback is reverting to a previously known-good commit and rebuilding; no schema migration is introduced by this feature, and the cache version bump to `'v3'` publishes the repaired runtime assets to existing clients. Operators can reproduce the build locally with `npm ci --include=dev && npm run check:space` and preview `dist/` locally.
- Measurable acceptance criteria: README documents push/build/log/smoke/rollback steps and cache version v3; failed fast-gate command exits non-zero and leaves no updated `refs/convert/build` (platform behavior assumption A8 verified by smoke/build-log inspection); local `npm ci --include=dev && npm run check:space` produces verified `dist/`; no data/schema changes accompany the rollout.
- Verification method: Manual HF Space build-log/rollback smoke check; local clean install/gate run; reviewer documentation/operability audit.

## 6. BCE Architecture

### Business components overview

| BC | Status (new/extended/existing) | Responsibility | Layers used |
| --- | --- | --- | --- |
| `hf-auth` | Existing (minimal boundary fix) | OAuth/PKCE, session lifecycle, login gate mounting/render, session storage. | Boundary, Control, Entity |
| `profile` | Existing (unchanged) | Profile, validation, BMR, goal offset, snapshots. | Boundary, Control, Entity |
| `inference-settings` | Existing (unchanged) | Model-only local config and fixed HF Router URL. | Boundary, Control, Entity |
| `daily-log` | Existing (unchanged) | Days, entries, totals, traffic light, views. | Boundary, Control, Entity |
| `chat-nutrition` | Existing (minimal entity fix) | Chat, parser, inference client, proposals, fallback, `ChatTurn` error kinds. | Boundary, Control, Entity |
| `local-store` | Existing (unchanged) | PGlite loader, database adapter, migrations, legacy cleanup. | Boundary |
| `app-shell` | Existing (unchanged) | Auth-gated bootstrap, composition, navigation, PWA registration. | Boundary |
| Release tooling (non-runtime; outside BCE app components) | New/extended | HF build gate orchestration, runtime-only artifact verification, local hooks, deployment docs. | No browser BCE layers; Node CLI scripts + flat config + docs. Deliberately outside `src/` so it is never packaged or served. |

### Runtime business components
No runtime BC is created or moved. Two existing BCs receive minimal defect repairs required to make the app and the gate green; no other runtime source or asset changes, and all existing BCE dependency rules remain in force.

#### `hf-auth` (existing, minimal boundary fix)
- Boundary: `src/smarter-eat/hf-auth/boundary/login-gate.js#mountLoginGate` must mount the populated `<section data-testid="login-gate">` into the supplied container after clearing it, while preserving existing German texts, accessibility roles, test IDs, callbacks, and returned controller (`element`, `setLoading`, `setError`, `destroy`). `app-shell` continues to call `mountLoginGate(root, ...)` without changes.
- Control: unchanged (OAuth/PKCE/session lifecycle untouched).
- Entities: unchanged (`AuthSession`, `AuthError`, `OAuthConfig` untouched).
- Dependencies / allowed calls: unchanged; `login-gate.js` imports nothing, uses only DOM APIs, receives callbacks via options, and performs no network/storage/crypto/database work.
- File placement: `src/smarter-eat/hf-auth/boundary/login-gate.js` (existing file; only mounting behavior fixed).

#### `chat-nutrition` (existing, minimal entity fix)
- Boundary: unchanged (chat view, inference client, manual fallback untouched).
- Control: unchanged (chat conversation, prompt, parser untouched).
- Entities: `src/smarter-eat/chat-nutrition/entity/chat-turn.js#ChatTurn` and exported `ERROR_KINDS` must include `'unauthorized'` between `'http'` and `'invalid_response'`, aligning with `InferenceError`, migration v2 `chat_turn.error_kind` check, and existing design FR-14; statuses, validation codes, and hydration behavior otherwise unchanged.
- Dependencies / allowed calls: unchanged; `ChatTurn` remains a dependency-free entity and `chat-nutrition` continues not to import `hf-auth`.
- File placement: `src/smarter-eat/chat-nutrition/entity/chat-turn.js` (existing file; only error-kind allowlist extended).

#### Runtime service-worker metadata
- `sw.js` is not a business component; its `CACHE_VERSION` must increment from `'v2'` to `'v3'` because the two repaired files are precached runtime assets. Cache-first behavior, `PRECACHE_URLS` membership, and OAuth/inference bypass rules remain unchanged.

### Release tooling (non-runtime)

- **Boundary (entry points and external contracts):**
  - Root `README.md` YAML front matter: `sdk: static`, `app_file: dist/index.html`, `app_build_command: npm ci --include=dev && npm run check:space`, OAuth fields. This is the HF Space contract.
  - `package.json` scripts: `verify:space`, `check:space`, `check` (plus existing scripts).
  - CLI entry points: `scripts/build-space.js` (`node scripts/build-space.js` / `build:space`) and `scripts/verify-space.js` (`node scripts/verify-space.js` / `verify:space`).
  - Git hooks: `.githooks/pre-commit` and `.githooks/pre-push`.
  - Filesystem artifact contract: `dist/` must contain exactly the runtime allowlist; `scripts/verify-space.js` reports German errors to stderr and exits 1 on contract violation.
- **Control (orchestration and validation logic):**
  - `buildSpace()` in `scripts/build-space.js`: validates required runtime sources, cleans `dist/`, copies only `RUNTIME_ENTRIES`.
  - `verifySpace({ projectRoot }?)` in `scripts/verify-space.js`: reads `README.md` front matter and directory trees; checks front-matter contract, exact `dist/` inventory, forbidden/non-runtime entries, and German error reporting.
  - npm-script orchestration: `check:space` orders lint → duplication → unit tests → build → verify; `check` orders `check:space` → e2e → production audit; pre-push hook invokes `check`.
- **Entities/contracts (state/constants):**
  - `RUNTIME_ENTRIES` exported (frozen) from `scripts/build-space.js`: `index.html`, `manifest.webmanifest`, `sw.js`, `styles`, `icons`, `src`, `vendor`.
  - Front-matter contract values (sdk, app_file, app_build_command, OAuth settings) and forbidden path set in `scripts/verify-space.js`.
  - No persistent domain entities, database schema, or runtime state are introduced.
- **Dependencies / allowed calls:**
  - `scripts/build-space.js` imports only `node:fs`, `node:path`, `node:url`.
  - `scripts/verify-space.js` imports only `node:fs`, `node:path`, `node:url`, and `./build-space.js`; it never imports `src/**` and never imports application controls/entities.
  - Hooks call only npm scripts; npm scripts call local Node scripts and installed dev tools (ESLint, jscpd, Vitest, Playwright, npm audit).
  - No application runtime code imports or depends on scripts/hooks; no BC depends on the release tooling.
- **File placement:**
  - `scripts/build-space.js` (small change: export `RUNTIME_ENTRIES`)
  - `scripts/verify-space.js` (new)
  - `package.json` (scripts; no dependency changes)
  - `.githooks/pre-commit` (keep; executable)
  - `.githooks/pre-push` (new; executable)
  - `README.md`, `AGENT.md`, `docs/arc42/arc42.md` (including cache-version references `'v3'` in README/AGENT)
  - `src/smarter-eat/hf-auth/boundary/login-gate.js` (mount fix)
  - `src/smarter-eat/chat-nutrition/entity/chat-turn.js` (error kind fix)
  - `sw.js` (`CACHE_VERSION` bump to `'v3'`; `PRECACHE_URLS` unchanged)
  - Deleted: `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `.github/dependabot.yml`
  - Unchanged: all other runtime files, including `index.html`, `manifest.webmanifest`, `styles/`, `icons/`, `vendor/`, and all other `src/smarter-eat/**` modules; `tests/**` is tester-owned and will be updated only by the tester according to §9; test configuration remains test-owned.

### Cross-component flows and contracts

1. **HF Space release flow:** push to HF Space repo → HF build Job runs `npm ci --include=dev` (and may have already installed packages) → `npm run check:space` → `lint`, `duplication`, `test:unit`, `build:space` (creates `dist/`), `verify:space` (checks exact allowlist + front matter) → on success HF publishes `dist/` to `refs/convert/build` and serves relative to `dist/`; on failure no new build output is published.
2. **Local gate flow:** `pre-commit` → lint + duplication; `pre-push` (or manual) → `npm run check` → `check:space` + Playwright e2e + production audit.
3. **Serving isolation flow:** browser requests Space app URL → HF serves only files under `dist/`; runtime assets resolve; requests for non-runtime repository paths resolve under `dist/` and return 404.
4. **Unauthenticated flow:** `app-shell#startApp` finds no valid session → `mountLoginGate(root, options)` clears `#app` and mounts exactly one visible `login-gate` section (direct-login or framed guidance); no database/OAuth call occurs before user action; `destroy()` clears the container.
5. **Rollback flow:** revert to a known-good commit and push to HF Space repo → build gate runs → new verified `dist/` published; local preview uses `npm run build:space` then `python3 -m http.server 8080 --directory dist`. Reverting past this feature would also revert the runtime defect repairs and cache version v3.

## 7. Data and Interface Contracts

### README front matter contract

```yaml
---
title: smarterEat
emoji: 🥗
colorFrom: green
colorTo: blue
sdk: static
app_file: dist/index.html
app_build_command: npm ci --include=dev && npm run check:space
hf_oauth: true
hf_oauth_expiration_minutes: 480
hf_oauth_scopes:
  - inference-api
---
```

- `sdk` must be `static`; `app_file` must be `dist/index.html` so the serving root is `dist/`.
- `app_build_command` is a single-line YAML plain scalar containing the explicit lockfile install and fast gate.
- OAuth metadata remains unchanged in meaning; values are verified by `verify:space` and tests.

### package.json script contract

```json
{
  "scripts": {
    "lint": "eslint .",
    "duplication": "jscpd --config .jscpd.json src",
    "build:space": "node scripts/build-space.js",
    "verify:space": "node scripts/verify-space.js",
    "check:space": "npm run lint && npm run duplication && npm run test:unit && npm run build:space && npm run verify:space",
    "test:unit": "vitest run --config tests/vitest.config.js",
    "test:e2e": "playwright test --config tests/playwright.config.js",
    "test": "npm run test:unit && npm run test:e2e",
    "check": "npm run check:space && npm run test:e2e && npm audit --omit=dev --audit-level=high"
  }
}
```

- No dependency versions or `package-lock.json` entries need to change; `dependencies` remains empty. `npm ci --include=dev` uses the committed lockfile.

### `scripts/verify-space.js` interface

- Exports `verifySpace({ projectRoot = <repo root> } = {})` and runs as CLI when executed directly (same guarded pattern as `scripts/build-space.js`).
- Inputs: repository root containing `README.md`, the runtime source entries, and `dist/`.
- On success: returns without throwing; CLI exits 0.
- On failure: throws an `Error` with a German message naming the violated contract/offending path; CLI writes the message to stderr and sets exit code 1.
- Validations:
  1. Both required source entries and `dist/` exist; `dist/` is a directory.
  2. Exact expected runtime file list (derived from `RUNTIME_ENTRIES`) equals actual `dist/` file list; missing and extra entries are reported.
  3. Top-level `dist/` entries equal `RUNTIME_ENTRIES`; forbidden non-runtime entries and Markdown/test artifacts are absent.
  4. README front matter exists and contains the required `sdk`, `app_file`, `app_build_command`, `hf_oauth`, `hf_oauth_expiration_minutes`, and `inference-api` scope values.
- No network access, no third-party imports, no writes to source files.

### Git hook contracts

`.githooks/pre-commit`:

```sh
#!/bin/sh
set -e
npm run lint
npm run duplication
```

`.githooks/pre-push`:

```sh
#!/bin/sh
set -e
npm run check
```

Both files must be executable (`chmod +x`) and are activated by `git config core.hooksPath .githooks`. Hooks are local convenience gates and can be bypassed; the HF build fast gate remains the authoritative remote gate.

### Deployment/serving contract

- HF static Space serves only `dist/` (the directory containing `app_file`). `dist/` inventory is exactly the runtime entries; docs/tests/scripts/config/handoffs are not served and return 404.
- Source files remain in the HF Space repository and may be visible on the Hub for public Spaces; this is documented, not altered.
- No schema migration, API contract change, event protocol, or runtime data ownership change is introduced.

### Runtime repair contracts (FR-7, FR-8, FR-9)

- **Login gate mount (`src/smarter-eat/hf-auth/boundary/login-gate.js`):** after `container.replaceChildren()` and construction of the `section` (including all children, event listeners, initial `error`/`notice`/`loading` state), call `container.append(section)` before returning the controller. The returned `element` must be the mounted node; `destroy()` continues to call `container.replaceChildren()`. No other behavior, text, option, test ID, or import changes.
- **`ChatTurn` error kinds (`src/smarter-eat/chat-nutrition/entity/chat-turn.js`):** `ERROR_KINDS` becomes exactly `['unconfigured', 'offline', 'network', 'timeout', 'http', 'unauthorized', 'invalid_response']` (order preserved; `'unauthorized'` between `'http'` and `'invalid_response'`). Constructor validation, `INFERENCE_INVALID_RESPONSE` error code/message, `TURN_STATUSES`, status helpers, `fromRow` mapping, and frozen state are unchanged.
- **Service-worker cache version (`sw.js`):** `CACHE_VERSION` becomes `'v3'`; `CACHE_NAME` remains derived as `smarter-eat-shell-${CACHE_VERSION}`; `PRECACHE_URLS` membership/order is unchanged; cache-first strategy and OAuth/inference bypass remain unchanged. README/AGENT current cache-version references state `'v3'`; schema-version references stay v2.

## 8. Implementation Plan

**Ownership:** The **implementer owns production files only** (delete `.github/**`; edit `scripts/**`, `package.json`, `.githooks/**`, `README.md`, `AGENT.md`, `docs/arc42/arc42.md`, and the three runtime repair files `src/smarter-eat/hf-auth/boundary/login-gate.js`, `src/smarter-eat/chat-nutrition/entity/chat-turn.js`, `sw.js`; never edit `tests/**`, test configs, or `docs/handoffs/**`). The **tester owns test files only** (`tests/**`; never edit production files, build scripts, docs, runtime files, or configs). No other runtime file under `src/smarter-eat/**`, `index.html`, `manifest.webmanifest`, `styles/`, `icons/`, or `vendor/` is changed.

Ordered production changes:

1. **Delete GitHub automation:** remove `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `.github/dependabot.yml` (and the empty `.github/` directory). Do not touch historical handoff docs.
2. **Export runtime allowlist:** update `scripts/build-space.js` to export `RUNTIME_ENTRIES` (frozen) while preserving `buildSpace()`, its Node-built-in-only imports, German errors, and CLI behavior.
3. **Add artifact verifier:** create `scripts/verify-space.js` implementing `verifySpace({ projectRoot }?)` and CLI guard; use only Node built-ins plus `./build-space.js`; implement front-matter validation, exact inventory comparison, forbidden-path checks, German errors, stderr/exit code 1.
4. **Update package scripts:** in `package.json` add `verify:space`, add `check:space`, and redefine `check` as `check:space` + e2e + audit; keep existing scripts and dependencies unchanged.
5. **Update local hooks:** keep `.githooks/pre-commit` content; add `.githooks/pre-push` running `npm run check`; ensure both files are executable.
6. **Repair login gate mounting (FR-7):** in `src/smarter-eat/hf-auth/boundary/login-gate.js`, append the built `section` to `container` after all children/listeners and initial status/error rendering are set up (after `container.replaceChildren()`), preserving the returned controller, texts, test IDs, options, and safe DOM construction. Keep the file import-free and boundary-only.
7. **Repair `ChatTurn` error kinds (FR-8):** in `src/smarter-eat/chat-nutrition/entity/chat-turn.js`, insert `'unauthorized'` into `ERROR_KINDS` between `'http'` and `'invalid_response'`; leave constructor validation, statuses, helpers, and `fromRow` otherwise unchanged.
8. **Bump service-worker cache version (FR-9):** in `sw.js`, change `CACHE_VERSION` from `'v2'` to `'v3'` so `CACHE_NAME` becomes `smarter-eat-shell-v3`; do not add/remove/reorder `PRECACHE_URLS` entries or alter cache strategy/network rules.
9. **Update Space metadata and README:** set `app_build_command: npm ci --include=dev && npm run check:space` in `README.md` front matter; update README local build/preview, tests/quality gates, hooks, deployment, non-runtime isolation, security-controls, rollback, and current cache-version references (`'v3'`) sections; remove GitHub Actions/Pages/CodeQL/Dependabot references.
10. **Update AGENT.md:** update crosscutting `CI/CD pipeline` concept, deployment/tooling table (including service-worker cache version `'v3'` while keeping PGlite schema v2), and code quality/security/dependency controls to describe the HF build gate, local pre-push check, explicit removal of CodeQL/Dependabot, and non-runtime serving isolation.
11. **Update arc42:** update the affected deployment/context/quality-goal/quality-gate/quality-scenario/risk/glossary references in `docs/arc42/arc42.md` from GitHub Actions/Pages/CodeQL/Dependabot/`_site` to the HF static Space build Job, `dist/` serving isolation, fast gate/local full gate, and hooks. Do not attempt unrelated full auth/schema documentation rewrite.
12. **Sanity checks (production owner, non-mutating where possible):** run `npm run check:space` and `npm run test:e2e` (or full `npm run check`), `npm run verify:space` after `build:space`, and inspect diffs to confirm runtime changes are limited to the three repair files and no tests were modified.

Likely production files:
- Delete: `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `.github/dependabot.yml`
- Edit (pipeline/docs): `scripts/build-space.js`, `package.json`, `README.md`, `AGENT.md`, `docs/arc42/arc42.md`, `.githooks/pre-commit` (mode/content check)
- Edit (runtime repairs): `src/smarter-eat/hf-auth/boundary/login-gate.js` (append mounted `section` to `container`), `src/smarter-eat/chat-nutrition/entity/chat-turn.js` (add `'unauthorized'` to `ERROR_KINDS`), `sw.js` (`CACHE_VERSION` `'v2'` → `'v3'`; `PRECACHE_URLS` unchanged)
- Add: `scripts/verify-space.js`, `.githooks/pre-push`
- Unchanged: all other runtime files, including `index.html`, `manifest.webmanifest`, `styles/**`, `icons/**`, `vendor/**`, and all other `src/smarter-eat/**` modules; `tests/**` (test owner updates later); `eslint.config.js`, `.jscpd.json`, `.gitignore`, `package-lock.json`.

## 9. Test Plan and Traceability

**Ownership:** The **tester owns all test files only** (`tests/**`, including helpers, static server, fixtures, and test configs). The tester must not modify production scripts, runtime source files, `sw.js`, `package.json`, docs, hooks, or `.github` deletion results; the implementer must not edit tests.

Test levels and planned changes:

1. **Unit — build script (`tests/unit/space/build-space.test.js`, update/add):**
   - Existing exact runtime output, stale `dist/` cleanup, missing-source German error, Node-built-in imports, runtime-only source list tests continue to pass.
   - Assert `RUNTIME_ENTRIES` export/contract remains consistent with built output; assert no `.github` directory remains in repository; assert `package.json` has `build:space`, `verify:space`, `check:space`, `check` with exact composition; assert `app_build_command` in README matches `npm ci --include=dev && npm run check:space`.
   - Update fixture helper if needed for exported constant; do not weaken existing assertions.
2. **Unit — artifact verifier and serving isolation (new `tests/unit/space/verify-space.test.js` / HTTP test):**
   - Success against a fresh `dist/` built by production `build:space` or temp fixture with README/runtime entries.
   - Negative/boundary: missing `dist/`, `dist` with missing runtime file, extra file, forbidden `docs/`, `tests/`, `scripts/`, `.github/`, `.githooks/`, `.opencode/`, `README.md`, `AGENT.md`, `package.json`, `package-lock.json`, `eslint.config.js`, nested `docs/...`, Markdown/test files; README missing front matter; wrong `app_file`, wrong `sdk`, missing OAuth values/scope, wrong/missing `app_build_command`; all produce German errors naming the problem and CLI exits 1.
   - Assert `scripts/verify-space.js` uses only Node built-ins + `./build-space.js`; verify function is testable with temp `projectRoot` and has no network/write side effects.
   - Serve generated `dist/` from a temporary Node HTTP server rooted at `dist/` and assert 200 for `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js`, `/src/...`, `/vendor/...`, `/styles/...`, `/icons/...`, and 404 for `/docs/handoffs/hf-native-pipeline/design.md`, `/tests/e2e/space-deployment.spec.js`, `/README.md`, `/AGENT.md`, `/package.json`, `/.github/workflows/ci.yml`, `/scripts/verify-space.js`, path traversal attempts.
3. **E2E/static deployment contract (`tests/e2e/space-deployment.spec.js`, update):**
   - Update front-matter expectations to the exact new `app_build_command`; keep CSP/relative URL/runtime/precache assertions.
   - Assert `.github/` and all three deleted files are absent; assert README/AGENT/arc42 contain no active GitHub workflow/CodeQL/Dependabot references and describe HF pipeline/local controls; assert `.githooks/pre-push` contains `npm run check`, pre-commit contains lint/duplication, and README documents `core.hooksPath`.
   - Assert `scripts/build-space.js` plus `scripts/verify-space.js` deployment contract, package scripts, and no tests/docs in `dist/`.
4. **E2E/static compatibility (`tests/e2e/compatibility.spec.js`, update):**
   - Remove reads of `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `.github/dependabot.yml` (they would fail after deletion); replace with assertions that `.github` is absent and new package scripts/README/hooks/pipeline contract exist.
   - Keep relative URL, manifest, SW precache, disallowed-path 404 checks; add new handoff path `/docs/handoffs/hf-native-pipeline/design.md` and `tests/unit/space/verify-space.test.js` / `README.md` / `AGENT.md` to disallowed paths; update test-server comment from GitHub Pages to HF static Space as appropriate.
5. **Runtime defect regression (FR-7, FR-8, FR-9; tester verifies existing tests and may add focused coverage):**
   - FR-7 login gate: existing Playwright suites `tests/e2e/auth.spec.js`, `accessibility.spec.js`, `offline-pwa.spec.js`, `performance.spec.js`, `chat-inference.spec.js`, `inference-settings.spec.js`, and `per-user-data.spec.js` (the 18 previously failing tests) must pass unchanged. Tester may add a direct assertion that after boot `#app` contains exactly one mounted `[data-testid="login-gate"]` equal to the returned element, that mounting into an empty or prepopulated container clears prior children and leaves one gate, that `framed: true` renders guidance/direct link without a login button, and that `destroy()` clears the container and a late `onLogin` rejection does not mutate detached DOM. No new DOM dependency required.
   - FR-8 `ChatTurn`: existing `tests/unit/chat-nutrition/entities.test.js` exact `ERROR_KINDS` and `unauthorized` constructor assertions must pass unchanged; tester may add a `ChatTurn.fromRow` regression with `error_kind: 'unauthorized'` (and `error_status: 401`) if absent. Negative/boundary checks preserve `errorKind: null` acceptance, rejection of unknown kinds with `INFERENCE_INVALID_RESPONSE`/German message, unchanged `TURN_STATUSES`, and frozen state; related `chat-conversation.test.js`, `migrations.test.js`, `local-database.test.js`, and e2e `chat-inference.spec.js` stay green.
   - FR-9 cache version: update pinned expectations from `v2` to `v3` in `tests/e2e/offline-pwa.spec.js` (`SHELL_CACHE_NAME = 'smarter-eat-shell-v3'`, inlined `CACHE_VERSION` assertion) and `tests/e2e/space-deployment.spec.js` (service-worker source assertion). Verify activation installs `smarter-eat-shell-v3` with the complete unchanged precache membership and deletes previous `v1`/`v2` shell caches; assert README/AGENT current cache-version references are `v3` while PGlite schema references remain v2.
6. **Regression and non-functional checks:**
   - Run `npm run check:space` and `npm run check`; all existing unit/e2e/security/offline/accessibility/performance suites must be green: baseline before repair was full unit 235 passed/1 failed (`tests/unit/chat-nutrition/entities.test.js`) and full e2e 83 passed/18 failed (login-gate visibility suites); expected after repair is zero failures in both, with no skipped or waived tests.
   - Verify runtime diff is limited to `src/smarter-eat/hf-auth/boundary/login-gate.js`, `src/smarter-eat/chat-nutrition/entity/chat-turn.js`, and `sw.js`; `CACHE_VERSION` is `v3`; `PRECACHE_URLS` membership is unchanged; precache completeness test remains green.
   - Verify clean dependency install with `npm ci --include=dev` (lockfile required); verify `check:space` does not run Playwright/browser/audit.
   - Verify hook content/executable bits and documentation contracts.

### Traceability

| Requirement | Planned tests / verification |
| --- | --- |
| FR-1 | README front-matter static assertion (unit/e2e); `app_build_command` exact match; `npm ci --include=dev && npm run check:space` clean run; script composition assertions; manual HF build-log check. |
| FR-2 | Unit tests for `build-space.js` export and `verify-space.js` success/negative cases and German errors; package script assertions; CLI exit-code tests; `npm run check:space`. |
| FR-3 | Build output exact inventory tests; forbidden-path verify tests; HTTP dist-root 404/200 test; e2e `space-deployment.spec.js`/`compatibility.spec.js`; manual HF Space 404 smoke. |
| FR-4 | Repository inventory/static test for absence of `.github/**`; documentation tests/grep for no active GitHub workflow/CodeQL/Dependabot refs; local controls assertions; updated e2e tests no longer read deleted workflows. |
| FR-5 | Hook content/executable tests; README hook documentation assertions; manual `npm run check`. |
| FR-6 | README/AGENT/arc42 documentation contract assertions/review; deployment/rollback/non-runtime-isolation checks; verify historical handoffs untouched. |
| FR-7 | Existing Playwright auth/accessibility/offline-PWA/performance/chat-inference/inference-settings/per-user-data suites (18 previously failing tests) pass; optional direct one-gate/mount/destroy/framed/late-rejection assertions; `npm run test:e2e` / `npm run check`. |
| FR-8 | Existing `tests/unit/chat-nutrition/entities.test.js` exact `ERROR_KINDS`/`unauthorized` assertions and related chat/migration/database/e2e suites pass; optional `ChatTurn.fromRow` `unauthorized` regression; invalid-kind/`null` boundary checks; `npm run test:unit` / `npm run check:space`. |
| FR-9 | Updated `tests/e2e/offline-pwa.spec.js` (`SHELL_CACHE_NAME`, `CACHE_VERSION`) and `tests/e2e/space-deployment.spec.js` expect v3; old v1/v2 cache deletion and unchanged precache completeness checks; README/AGENT cache-version static checks; `npm run check`. |
| NFR-1 | Clean `npm ci --include=dev && npm run check:space` run; lockfile check; import/static checks; no Playwright in `check:space`. |
| NFR-2 | `verify:space` negative front-matter/forbidden-file tests; dist HTTP 404/200 test; runtime diff restricted to the three repair files; manual deployed smoke. |
| NFR-3 | `npm run check` exit 0; package-script composition assertions; lint/duplication/unit/e2e/audit/build/verify evidence (unit and e2e previously failing cases now pass); docs review of dropped CodeQL/Dependabot. |
| NFR-4 | File-inventory/diff review (runtime diff limited to `login-gate.js`, `chat-turn.js`, `sw.js`); script import checks; `verify:space` no-network/local-only tests; `CACHE_VERSION` v3 with unchanged precache membership; lint/duplication/unit pass; historical handoff unchanged. |
| NFR-5 | Clean local build/preview check; README deployment/rollback contract assertions; manual HF Space build-log and rollback smoke. |

## 10. Quality Gates and Verification

Production/test commands (Node ≥ 20, Node 22 recommended; local Playwright requires Chromium installed):

```bash
npm ci --include=dev
npm run lint
npm run duplication
npm run test:unit
npm run build:space
npm run verify:space
npm run check:space   # fast HF build gate: lint + duplication + unit + build + verify
npm run test:e2e      # local/pre-push only (Playwright Chromium)
npm run check         # full local/pre-push release gate: check:space + e2e + audit
npm audit --omit=dev --audit-level=high
```

Expected gate results after the runtime repairs: `npm run check:space` exits 0 with the complete unit suite passing (previously 235 passed/1 failed in `tests/unit/chat-nutrition/entities.test.js`; expected zero failures and no skipped/waived tests), and `npm run check` exits 0 with the complete Playwright e2e suite passing (previously 83 passed/18 failed in login-gate visibility scenarios; expected zero failures) plus successful production audit, build, and verify steps. Fixing the two runtime defects is mandatory; relaxing or excluding failing suites is not acceptable.

Expected HF build command in `README.md`:

```text
npm ci --include=dev && npm run check:space
```

Manual HF verification (deployment smoke):

1. Push the repository to the HF Space git repo; inspect the Space build Job log and confirm `npm ci --include=dev && npm run check:space` runs and succeeds.
2. Open the direct static URL (`https://<subdomain>.static.hf.space/`), load the login gate/app shell, and confirm runtime assets return 200.
3. Request non-runtime paths (`/docs/handoffs/hf-native-pipeline/design.md`, `/tests/unit/space/build-space.test.js`, `/README.md`, `/AGENT.md`, `/package.json`, `/.github/workflows/ci.yml`, `/scripts/verify-space.js`) and confirm they return 404.
4. Simulate a failing fast gate on a throwaway/feature revision (or inspect logs from a deliberately failing check) to confirm the build fails and no new output is published; restore/revert to a known-good commit and confirm rebuild.
5. Local production-like preview: `npm run build:space && python3 -m http.server 8080 --directory dist`; confirm the app loads and non-runtime paths are 404.

Reviewer verification: confirm runtime changes are limited to the two targeted defect repairs (`src/smarter-eat/hf-auth/boundary/login-gate.js` mounts its section; `src/smarter-eat/chat-nutrition/entity/chat-turn.js` `ERROR_KINDS` includes `'unauthorized'` between `'http'` and `'invalid_response'`) plus the mandatory `sw.js` `CACHE_VERSION` `'v3'` bump with unchanged `PRECACHE_URLS`, no other runtime BCE/source changes, deleted `.github/**`, exact script/front-matter/hook contracts, tests updated without weakening (including v3 cache expectations and retained `unauthorized`/login-gate assertions), docs updated consistently, `npm run check` passes with zero unit/e2e failures, and non-runtime serving isolation is evidenced by tests and build output.

## 11. Risks, Edge Cases, and Rollout/Rollback

- **HF serving behavior depends on the platform contract (A2).** Hugging Face documents serving relative to the `app_file` directory and building into `refs/convert/build`; this repository cannot execute HF's production static server locally. Mitigation: guard `sdk: static`/`app_file: dist/index.html` in `verify:space` and tests, serve `dist/` in an HTTP test, and perform the deployed 404 smoke check. If HF ever serves repo root, a separate deployment Space/repo would be required.
- **HF build environment assumptions (A1/A4).** Node/npm availability, registry network, and implicit install behavior are external. The explicit `npm ci --include=dev` makes dependency install deterministic; Playwright e2e and audit are intentionally excluded from the HF fast gate. If HF's implicit install or network changes, the build fails loudly rather than publishing unverified output.
- **Double install overhead.** HF may run an implicit dependency install before `app_build_command`, and `npm ci --include=dev` reinstalls from the lockfile. This is an accepted deterministic-build tradeoff; build logs/timing should be watched.
- **Local-only full gate.** Because e2e/audit run only in the local pre-push/manual gate, a developer bypassing hooks with `--no-verify` or not configuring hooks can push without full e2e/audit; the HF fast gate still blocks lint/duplication/unit/build/verify failures. Documented in README/AGENT/arc42.
- **Removed security automation.** No remote CodeQL or Dependabot remains; dependency reviews and audits are manual/local. Documented explicitly as a residual risk; no new SaaS dependency added.
- **Hook executability/platform.** Git ignores non-executable hooks (`chmod +x` required; Windows/CRLF considerations remain developer environment concerns). Tests check content and, where supported, execute bits; README documents manual fallback.
- **Front-matter parsing simplicity.** `verify-space.js` uses simple front-matter line parsing with no YAML dependency; the canonical single-line `app_build_command` avoids block-scalar quoting ambiguity. If the command/front matter changes, update verify script + tests together.
- **Public source visibility (A5).** Docs/tests remain readable on the HF Hub for public Spaces even though the app URL does not serve them; this matches clarification C2 and must not be described as hidden.
- **Pre-existing runtime defects block the gates.** `mountLoginGate` left its container empty and `ChatTurn` rejected migration-v2 `unauthorized` turns; these pre-existing defects caused 1 unit and 18 e2e failures. The minimal repairs in FR-7/FR-8 are required before the HF fast gate or full local gate can pass, and the cache version bump in FR-9 ensures existing clients receive the repaired assets. Mitigation: the expected behavior is already asserted by existing unit/e2e tests and prior design FR-14; the repairs stay inside existing boundary/entity files without restructuring BCE dependencies.
- **Rollback.** Reverting a commit and pushing triggers a fresh gate/build; if the gate fails, the previous build output is expected to remain served (A8). No schema/data migration occurs, so browser-local PGlite data is unaffected; the service-worker `CACHE_VERSION` bumps to `'v3'` because the repaired runtime assets are precached, and clients move to the new shell cache on activation. Reverting past this feature also reverts the runtime defect repairs and the cache-version bump, so subsequent builds would fail the gates again until repaired.
- **Historical documentation drift.** Old handoffs still mention GitHub workflows/Pages; they are historical artifacts and intentionally unchanged. `docs/arc42/arc42.md` is synchronized only for deployment/CI/quality-gate/non-runtime-serving claims; other pre-existing arc42 drift remains out of scope.

## 12. Open Questions

None

## 13. Handoff Checklist

- [ ] Implementer knows production-only scope and will not modify tests.
- [ ] Tester knows test-only scope and will not modify production.
- [ ] Every FR and NFR has objective acceptance criteria and a verification method.
- [ ] Reviewer can verify each requirement from the design and test evidence.
