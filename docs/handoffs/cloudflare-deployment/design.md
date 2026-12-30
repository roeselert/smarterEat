# Cloudflare Workers Deployment — Design Handoff

## 1. Summary

This change adds a second, Cloudflare-hosted delivery target for smarterEat while retaining the existing GitHub Pages deployment. The Cloudflare target is an **assets-only Workers** deployment: a single `wrangler.jsonc` serves the staged static site from `_site` with no custom Worker request handler, no backend, no AI proxy, and no runtime dependencies or bundler.

Both deployment targets share one runtime-only staging step (`scripts/stage-site.mjs`, exposed as `npm run stage:site`) that copies the allow-listed static files and the new Cloudflare `_headers` file into `_site`. A new `.github/workflows/cloudflare.yml` runs the repository quality gate and deploys `_site` with `cloudflare/wrangler-action` on push to `main` and manual dispatch; `.github/workflows/pages.yml` is retained and updated to use the same staging step.

The design preserves all existing product constraints: German UI, local-only PGlite/IndexedDB data, relative URLs and subpath compatibility, strict CSP in `index.html`, PWA offline behavior, parameterized SQL, safe DOM APIs, and the existing `npm run check` quality gate. No runtime asset under `src/`, `index.html`, `manifest.webmanifest`, `sw.js`, `styles/`, `icons/`, or `vendor/` needs to change, so the service worker cache version remains `'v8'`.

## 2. Scope

### In scope

- New `wrangler.jsonc` configuring an assets-only Cloudflare Worker named `smarter-eat` pointing at `./_site`, with default `workers.dev` hosting and no custom domain/routes.
- New root `_headers` file applied by Cloudflare Workers static assets with security headers (including HTTP-header-only `frame-ancestors 'none'`) and `Cache-Control: no-cache` for `/`, `/index.html`, `/manifest.webmanifest`, and `/sw.js`.
- New `scripts/stage-site.mjs` shared staging logic that creates a clean runtime-only `_site` directory, copies `index.html`, `manifest.webmanifest`, `sw.js`, `_headers`, `styles/`, `icons/`, `src/`, and `vendor/`, excludes tests/docs/tooling, fails on missing required inputs, and avoids partial staging.
- New `.github/workflows/cloudflare.yml` triggered on push to `main` and `workflow_dispatch`, running `npm run check`, staging `_site`, and deploying with `cloudflare/wrangler-action` using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
- Update `.github/workflows/pages.yml` to use the shared `npm run stage:site` staging step while keeping its GitHub Pages triggers, checks, artifact upload, and deploy behavior.
- Pin `wrangler` as an exact devDependency (4.x, minimum 4.34.0) and add npm scripts for staging, local Cloudflare preview, and deployment; update `package-lock.json`.
- `.gitignore` protection for Wrangler local state (`.wrangler/`), and ignore entries for lint/duplication if needed.
- Documentation updates in `README.md`, `AGENT.md`, and `docs/arc42/arc42.md` describing both deployment targets, shared staging, `_headers`, service-worker cache versioning, origin-scoped local data, and rollback.
- Test and quality-gate updates covering the shared staging script, Wrangler configuration, headers, both workflows, package scripts, and regression of existing PWA/security/compatibility/accessibility/performance behavior.

### Out of scope

- A custom Worker fetch handler, Worker bindings (KV/R2/D1/AI), server-side rendering, API routes, or an AI proxy/backend.
- Changing the browser inference architecture: browser still calls the configured OpenAI-compatible endpoint directly.
- Changing `index.html` CSP meta, runtime UI, German copy, data model, schema migrations, service worker fetch strategy, or `PRECACHE_URLS`.
- Custom domain, custom route, DNS, TLS configuration, or Cloudflare Pages project deployment (`wrangler pages deploy`).
- GitHub Pages retirement or changes to its URL/subpath scheme.
- Removing GitHub Pages, CodeQL, Dependabot, or any existing quality gate.
- Runtime/build tooling: no production bundler, transpiler, framework, generated asset graph, or runtime dependency.
- Multi-target data migration between origins; IndexedDB remains origin-scoped (documented as operational guidance only).

## 3. Clarifications and Assumptions

### Clarifications (question -> answer)

| # | Question | Answer |
| --- | --- | --- |
| Q1 | Which Cloudflare product should be used? | Workers static assets with a single `wrangler.jsonc` and no custom Worker request handler. |
| Q2 | Should the existing GitHub Pages deployment be kept? | Keep both deployments; retain `.github/workflows/pages.yml` and GitHub Pages alongside the new Cloudflare deployment; update docs/tests to describe both targets. |
| Q3 | How should the Cloudflare deployment be triggered and authenticated? | New GitHub Actions workflow on push to `main` and `workflow_dispatch`; runs `npm run check`; deploys via `cloudflare/wrangler-action` using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets. |
| Q4 | Should there be a Worker fetch handler or AI proxy? | Static assets only: no custom fetch handler, no AI proxy/backend; the browser continues to call the configured inference endpoint directly. |
| Q5 | Which HTTP headers/caching rules should Cloudflare serve? | Add `_headers` with security headers not expressible in the meta CSP (`X-Content-Type-Options: nosniff`, `Referrer-Policy`, `frame-ancestors 'none'`, `Permissions-Policy`) plus `Cache-Control: no-cache` for `sw.js`, `index.html`, and `manifest.webmanifest`; existing CSP meta remains unchanged. |
| Q6 | How should staging and Wrangler be wired locally? | Use `_site` staging, a pinned Wrangler devDependency, and npm scripts for local preview/deploy. |
| Q7 | Which hostname/route should the Worker use? | Default `workers.dev`; Worker name `smarter-eat`; no custom domain or route. |

### Assumptions (with impact if wrong)

| # | Assumption | Impact if wrong |
| --- | --- | --- |
| A1 | An exact Wrangler 4.x version (`>=4.34.0` to benefit from automatic token refresh on large asset uploads) is chosen and pinned at implementation time; `cloudflare/wrangler-action@v3` reuses the pre-installed devDependency when no `wranglerVersion` input is supplied. | If the action reinstalls a different Wrangler version, update the workflow input or action configuration so the pinned version is actually used; deployment behavior/asset limits could otherwise differ from local preview. |
| A2 | Cloudflare Workers static assets parses `_headers` in the asset directory and applies it to static-asset responses; GitHub Pages does not apply `_headers` and may publish/ignore it as an inert file. | If `_headers` is not honored, required headers would be missing on Workers; post-deploy `curl -I` verification and a config audit are required. GitHub Pages keeps only the existing meta CSP and static-server headers. |
| A3 | With `html_handling: "none"` and `not_found_handling: "single-page-application"`, Workers serves `/index.html` directly (no redirect) and serves `index.html` for `/` and unmatched navigation paths. | If Cloudflare redirects or resolves either URL differently, `sw.js` precaching of `./index.html` or PWA navigation could be affected; verify with `wrangler dev`/deployed smoke checks and adjust `html_handling`/`not_found_handling` without changing runtime URLs. |
| A4 | No runtime asset changes are necessary for this feature, so `CACHE_VERSION` stays `'v8'` and `PRECACHE_URLS` is unchanged. `_headers`, `wrangler.jsonc`, `scripts/`, workflows, and docs are deployment/tooling files, not precached runtime assets. | If an implementation step must touch a runtime file, the existing policy requires bumping `CACHE_VERSION` and updating runtime/precache tests; that would be an explicit scope expansion. |
| A5 | `wrangler.jsonc` can be authored as valid strict JSON (despite the `.jsonc` extension) so tests can validate it with `JSON.parse`; Cloudflare/Wrangler accepts it as JSONC. | If comments are later added, tests must use a JSONC-aware parser or the config must remain comment-free. |
| A6 | The Workers deployment is served at the origin root (`https://smarter-eat.<subdomain>.workers.dev/`), while GitHub Pages remains at `/smarter-eat/`; relative URLs make both work without runtime changes. | If a root-relative path slips into runtime code, Workers root and/or Pages subpath would break; existing relative-URL tests and new Workers config assertions must catch it. |
| A7 | `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured as GitHub repository/environment secrets by the operator; local preview needs no credentials, and local deploy uses operator-provided environment variables. | Missing or mis-scoped secrets fail the Cloudflare deploy job; setup instructions must be documented in `README.md`. |
| A8 | Local data is origin-scoped in IndexedDB (`idb://smarter-eat`). Switching between GitHub Pages and `workers.dev` presents separate local databases; backup export/import is the documented transfer path. | Expecting automatic data sharing between targets would require an external/sync backend, which is explicitly out of scope. |
| A9 | `npm run check` remains the deployment gate and both workflows run it before staging/deploying; no credential-dependent Wrangler dry-run is added to `npm run check`. | If a Wrangler config regression must be caught in `check`, an offline config-validation step can be added later; meanwhile static config tests and manual `wrangler deploy --dry-run` cover it. |

## 4. Functional Requirements

### FR-1: Cloudflare Workers static-assets runtime configuration
- Requirement: Add a root `wrangler.jsonc` that deploys an assets-only Worker named `smarter-eat` from `./_site` with a current `compatibility_date` (e.g. `2026-12-29`), default `workers.dev` exposure, no `main`/Worker script, no bindings, and no custom routes/domain. Configure `assets.html_handling: "none"` and `assets.not_found_handling: "single-page-application"` so `/index.html` is served without redirect and `/`/unmatched navigation paths serve `index.html`.
- Acceptance criteria (Given/When/Then):
  - Given the repository with `npm run stage:site` completed, when `wrangler.jsonc` is parsed, then `name` is `"smarter-eat"`, `assets.directory` is `"./_site"`, `workers_dev` is enabled/default, and there is no `main`, no bindings, and no `routes`/custom domain.
  - Given the staged `_site` directory, when the Worker serves `/`, `/index.html`, `./src/...`, `./styles/app.css`, `./manifest.webmanifest`, `./sw.js`, and `./vendor/pglite/...`, then all app assets load with the same relative URL structure as local/GitHub Pages service.
  - Given a request for `/index.html`, when handled by Workers static assets, then no redirect occurs and the response is `200` with the index document, preserving `sw.js` `cache.addAll('./index.html')` behavior.
  - Given the Worker has no Worker handler, when non-GET requests are made, then no custom API/AI proxy behavior exists; the app's browser-only architecture is unchanged.
  - Given the repository has `npm run check`, when the Cloudflare workflow runs, then deployment occurs only after checks pass.
- Priority: Must
- Verification: Static config assertions in Playwright/unit tests; `wrangler dev`/deployed smoke checks for `/`, `/index.html`, assets, and headers; workflow review.

### FR-2: Shared runtime-only staging script
- Requirement: Add `scripts/stage-site.mjs` (Node built-ins only) and npm script `stage:site` that creates a clean `_site` directory containing only runtime/deployment files: `index.html`, `manifest.webmanifest`, `sw.js`, `_headers`, `styles/`, `icons/`, `src/`, and `vendor/`. It must remove stale `_site` content, copy `_headers` into `_site`, never copy tests/docs/package files/tooling, fail non-zero if a required input is missing, and avoid leaving a partial `_site` on failure. Both deployment workflows must call this same script instead of duplicating `cp` logic.
- Acceptance criteria (Given/When/Then):
  - Given a clean checkout, when `npm run stage:site` runs, then `_site` contains exactly the allow-listed files/directories including `_site/_headers`, and does not contain `tests/`, `docs/`, `package.json`, `package-lock.json`, `.github/`, `scripts/`, `wrangler.jsonc`, or `node_modules/`.
  - Given an existing `_site` containing a stale file from an earlier run, when staging runs again, then the stale file is absent from the new `_site`.
  - Given a required input (for example `index.html` or `_headers`) is missing, when staging runs, then the process exits/fails with a clear error and does not publish a partial site or destroy the previously valid staged site.
  - Given both `.github/workflows/pages.yml` and `.github/workflows/cloudflare.yml`, when inspected, then both invoke `npm run stage:site` and neither has its own divergent copy list.
- Priority: Must
- Verification: Vitest unit test importing `stageSite` with temporary fixture repositories; static workflow assertions; manual/CI `npm run stage:site` inspection.

### FR-3: `_headers` security and cache policy
- Requirement: Add root `_headers` and copy it to `_site/_headers` so Cloudflare Workers static assets applies:
  - Global security headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, and an explicit restrictive `Permissions-Policy`.
  - `Cache-Control: no-cache` for `/`, `/index.html`, `/manifest.webmanifest`, and `/sw.js`.
  Keep the existing `index.html` CSP meta unchanged. Do not add `_headers` or any deployment config file to `sw.js` `PRECACHE_URLS`, and do not change `CACHE_VERSION` unless a runtime asset changes.
- Acceptance criteria (Given/When/Then):
  - Given `_headers`, when inspected, then all required security headers and the four no-cache rules are present, and the file stays within Cloudflare `_headers` syntax limits (valid matching path blocks/indented header lines).
  - Given the deployed Cloudflare site, when requesting `/`, `/index.html`, `/manifest.webmanifest`, and `/sw.js`, then responses include the security headers and `Cache-Control: no-cache`; static assets still load successfully.
  - Given the existing `index.html` CSP meta, when compared before/after, then it is unchanged; the HTTP `Content-Security-Policy: frame-ancestors 'none'` is additive and does not weaken the meta policy.
  - Given `sw.js`, when inspected, then `PRECACHE_URLS` contains only runtime assets (no `_headers`) and `CACHE_VERSION` remains `'v8'` for this feature.
  - Given the service worker cache-first strategy and `_headers` no-cache rules, when a new runtime version is deployed, then `sw.js`, `index.html`, and `manifest.webmanifest` are revalidated over HTTP and the existing `CACHE_VERSION` bump policy remains the mechanism that refreshes the app-shell cache.
  - Given the GitHub Pages deployment, when deployed, then it continues to work without relying on `_headers`; the meta CSP remains the security policy and static-server/Pages behavior is unchanged.
- Priority: Must
- Verification: Static `_headers` assertions; existing `offline-pwa.spec.js`, `security.spec.js`, `meal-photo-capture.spec.js`, `compatibility.spec.js` regression; post-deploy `curl -I` verification for actual Cloudflare headers.

### FR-4: Cloudflare deployment workflow
- Requirement: Add `.github/workflows/cloudflare.yml` triggered on push to `main` and `workflow_dispatch`, with minimal permissions (`contents: read`), a non-cancelling concurrency group, Node 22, `npm ci`, Playwright Chromium install, `npm run check`, `npm run stage:site`, and a deploy step using `cloudflare/wrangler-action@v3` with `command: deploy`, `apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}`, `accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`, and `packageManager: npm`. Omit `wranglerVersion` so the action reuses the pinned Wrangler devDependency. Never echo or hardcode secrets.
- Acceptance criteria (Given/When/Then):
  - Given a push to `main` or a manual dispatch, when the workflow runs, then it installs dependencies, runs `npm run check`, stages `_site`, and invokes the Wrangler deploy step only after the check succeeds.
  - Given the workflow file, when inspected, then it references only `${{ secrets.CLOUDFLARE_API_TOKEN }}` and `${{ secrets.CLOUDFLARE_ACCOUNT_ID }}` for credentials, contains no credential literals, and has no write permissions beyond repository read.
  - Given the Cloudflare secrets are configured, when the deploy step runs, then the assets-only Worker `smarter-eat` is deployed from `_site` and becomes available at its default `workers.dev` hostname without custom routes.
  - Given the deployment fails or secrets are missing, when the job ends, then the failure is reported without exposing secret values and no alternative deploy path runs.
- Priority: Must
- Verification: Static workflow tests; manual workflow dispatch with configured secrets; deployment smoke check; secret-leak scans/reviewer audit.

### FR-5: Retain and align GitHub Pages deployment
- Requirement: Keep `.github/workflows/pages.yml` with its existing push-to-`main` and `workflow_dispatch` triggers, permissions, checks, Pages artifact upload, and GitHub Pages deploy. Update only its static-site preparation step to use the shared `npm run stage:site` logic so both targets stage identical runtime-only content (including `_headers`) into `_site`. Continue serving under the existing `/smarter-eat/` subpath.
- Acceptance criteria (Given/When/Then):
  - Given the repository, when `pages.yml` is inspected, then it still exists, still gates on `npm run check`, still uploads `_site` to `actions/upload-pages-artifact`, and still deploys with `actions/deploy-pages`.
  - Given a push to `main` on the Pages workflow, when it runs, then `_site` is produced by `npm run stage:site` and contains the same runtime files plus `_headers` as the Cloudflare target.
  - Given the Pages deployment URL with `/smarter-eat/`, when the app loads, then relative URLs, manifest scope, service worker scope, and subpath e2e tests continue to pass.
  - Given documentation and tests, when inspected, then both GitHub Pages and Cloudflare Workers deployment targets are described and validated, rather than treating one as replacing the other.
- Priority: Must
- Verification: Static workflow assertions; existing `compatibility.spec.js` subpath e2e and offline tests; manual/Pages smoke check.

### FR-6: Package scripts and pinned Wrangler dependency
- Requirement: Add an exact Wrangler 4.x version to `devDependencies` (minimum 4.34.0; chosen latest exact version at implementation time) and update `package-lock.json`; do not add `dependencies` or a `build` script. Add npm scripts for shared staging, local Cloudflare preview, and Cloudflare deployment (for example `stage:site`, `preview:cloudflare`, `deploy:cloudflare`, and optionally `deploy:cloudflare:dry-run`). Add `.wrangler/` (and optionally `.dev.vars`) to `.gitignore`, and keep local Wrangler state out of lint/duplication gates if necessary.
- Acceptance criteria (Given/When/Then):
  - Given `package.json`, when inspected, then `dependencies` is absent/empty, `scripts.build` is absent, no bundler dependency is present, `wrangler` is an exact devDependency version, and the new scripts exist.
  - Given a fresh checkout, when `npm ci` runs, then the lockfile installs the pinned Wrangler version successfully.
  - Given `npm run preview:cloudflare` locally without Cloudflare credentials, when run, then it stages `_site` and starts Wrangler's local dev server serving the static site without requiring a remote account.
  - Given `npm run deploy:cloudflare` locally with operator-provided credentials, when run, then it stages `_site` and deploys; without credentials it fails without changing repository runtime files.
  - Given local preview has run, when `git status` is inspected, then `.wrangler/` is ignored and not committed.
- Priority: Must
- Verification: Static package assertions; `npm ci`; `npm run stage:site`; local `npm run preview:cloudflare` smoke; `npm run check`.

### FR-7: Documentation and operational guidance
- Requirement: Update `README.md`, `AGENT.md`, and `docs/arc42/arc42.md` to describe both deployment targets (GitHub Pages subpath and Cloudflare Workers workers.dev), the shared `_site` staging script, `_headers` security/cache behavior, prerequisites/secrets for the Cloudflare workflow, local preview/deploy commands, service-worker `CACHE_VERSION` policy interaction with `_headers`, origin-scoped local data across targets, and rollback. Keep German user-facing documentation style and existing privacy/security statements.
- Acceptance criteria (Given/When/Then):
  - Given `README.md`, when read, then it documents both deployment targets, the shared `npm run stage:site` staging, `_headers`, Cloudflare secrets/setup, local preview/deploy, workers.dev URL shape, and that `_headers` is Cloudflare-only while Pages relies on meta CSP.
  - Given `AGENT.md`, when read, then the deployment table lists Cloudflare Workers alongside GitHub Pages and the CI/CD crosscutting concept remains accurate.
  - Given `docs/arc42/arc42.md`, when read, then the context, deployment view, deployment table, security/offline crosscutting concepts, quality/portability claims, and risks reflect both targets and `_headers`.
  - Given documentation, when checked by regression tests, then existing required German phrases and cache-version documentation remain present.
- Priority: Must
- Verification: Documentation assertions in tests; reviewer audit; manual read-through.

## 5. Non-Functional Requirements

### NFR-1: Security and privacy
- Requirement: Cloudflare responses carry defense-in-depth headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, HTTP CSP `frame-ancestors 'none'`, restrictive `Permissions-Policy`) while the existing restrictive meta CSP remains unchanged. Workflow credentials come only from GitHub secrets and are never printed, committed, or placed in URLs. No runtime backend, analytics, CDN, font, or new third-party request is introduced; token handling and local-only data remain unchanged. Wrangler and its action are pinned/selected to avoid unreviewed tool upgrades.
- Measurable acceptance criteria: Deployed Workers responses include all required headers; `index.html` CSP meta is unchanged; workflow/source scans find no secret literals, no token logging, and no new external runtime URLs; `npm run check` security tests pass; no `console`/unsafe DOM/SQL changes in runtime source.
- Verification method: Static `_headers` and workflow tests; post-deploy `curl -I`; existing `security.spec.js`; reviewer audit; ESLint gate.

### NFR-2: Reliability and error handling
- Requirement: Staging is deterministic and fail-fast: validates required inputs, removes stale files, stages via a temporary directory/clean replacement (or equivalent) so failures do not publish a partial or stale-mixed site, and exits non-zero on missing files or I/O errors. Deployments are gated by `npm run check`; missing credentials/config fail visibly without exposing secrets or altering runtime files. Rollback is a redeploy of a previous commit (or Wrangler version rollback) with no local-data loss.
- Measurable acceptance criteria: Staging a fixture with missing required input fails and leaves prior target intact/absent as designed; stale files are removed on success; both workflows run `npm run check` before stage/deploy; invalid `wrangler.jsonc` is caught by static test; no partial `_site` is uploaded on staging failure.
- Verification method: Unit tests for `stageSite` failure/stale/clean cases; static workflow/package tests; reviewer audit; optional `wrangler deploy --dry-run` verification.

### NFR-3: Compatibility, offline PWA, and service-worker cache versioning
- Requirement: The app remains static/no-build with relative URLs and works both at the GitHub Pages `/smarter-eat/` subpath and the Workers root origin. PWA manifest scope, service-worker registration, offline app-shell behavior, and cache-first strategy remain unchanged. `_headers` is not precached; `CACHE_VERSION` policy remains the source of truth for runtime asset updates; HTTP `no-cache` for `sw.js`, `index.html`, and `manifest.webmanifest` complements, rather than replaces, cache versioning. Setting `html_handling: "none"` must not redirect `/index.html` or break `cache.addAll('./index.html')`.
- Measurable acceptance criteria: Existing offline reload/precache tests pass; `sw.js` `PRECACHE_URLS` equals runtime assets only and excludes `_headers`; cache name remains `smarter-eat-shell-v8` for this feature; subpath compatibility tests pass; Workers smoke check shows `/` and `/index.html` return index `200` without redirect and assets load; no absolute root URLs in runtime source.
- Verification method: Existing `offline-pwa.spec.js`, `compatibility.spec.js`, `meal-photo-capture.spec.js` cache assertions; static config/header tests; local `wrangler dev` and post-deploy smoke checks.

### NFR-4: Performance and deployment efficiency
- Requirement: Staging is a verbatim file copy with Node built-ins, no bundling/minification/transpilation; local preview and CI deploy add no runtime overhead or client-side code. Cloudflare serves static assets directly (no Worker invocation for asset requests) and existing app startup/performance budgets remain unchanged.
- Measurable acceptance criteria: No production bundler/config/dependency added; `npm run stage:site` completes quickly and produces byte-identical runtime files; existing `performance.spec.js` thresholds pass; Workers asset requests are served without a custom fetch handler; `run_worker_first`/bindings are absent.
- Verification method: Timing/manual staging check; existing performance e2e; static dependency/config audit.

### NFR-5: Maintainability, BCE compliance, and quality gates
- Requirement: No business component (`src/smarter-eat/**`) code changes are needed; BCE layer responsibilities and dependencies remain unchanged. Deployment logic is centralized in `scripts/stage-site.mjs` and workflow files, not duplicated per host. Wrangler is pinned and Dependabot continues covering npm actions. `npm run check` (lint, duplication, unit, e2e, audit) remains the single gate and passes after tester updates.
- Measurable acceptance criteria: No files under `src/smarter-eat/**` modified by this feature; no production dependencies or build script; both workflows call `npm run stage:site`; `wrangler` exact-pinned in `package.json`/lockfile; `npm run check` passes; documentation updated.
- Verification method: `npm run check`; reporter/coverage check; reviewer BCE/file-placement audit; static tests.

### NFR-6: User-facing behavior and German UI unchanged
- Requirement: No UI, German text, navigation, forms, data flows, or accessibility behavior change. Local-only PGlite/IndexedDB storage, schema v3 migrations, backup/import, photo capture, calorie recommendation, chat, and manual fallback continue unchanged. Headers must not break photo file input, PWA install, or CSP-protected flows.
- Measurable acceptance criteria: Existing e2e suites (accessibility, German localization, photo capture, backup, recommendation, chat, data integrity, performance) pass unchanged except deployment/static assertions; no new CSP violations; `Permissions-Policy` does not break `<input type="file" accept="image/*" capture="environment">` flow.
- Verification method: Full existing e2e/unit regression suites; accessibility and security tests; reviewer audit.

## 6. BCE Architecture

### Business components overview

| BC | Status (new/extended/existing) | Responsibility | Layers used |
| --- | --- | --- | --- |
| `app-shell` | Existing, unchanged | Composition root, PWA registration, view lifecycle; static host serves its entry files unchanged. | Boundary only |
| `local-store` | Existing, unchanged | PGlite loader, database adapter, migrations; data remains origin-scoped IndexedDB. | Boundary only |
| `profile` | Existing, unchanged | Profile validation, BMR, goal offset, snapshots. | Boundary, Control, Entity |
| `inference-settings` | Existing, unchanged | Local inference URL/token/model configuration. | Boundary, Control, Entity |
| `daily-log` | Existing, unchanged | Days, entries, budgets, history views. | Boundary, Control, Entity |
| `chat-nutrition` | Existing, unchanged | Today chat, inference client, photo capture, proposal/review/fallback lifecycle. | Boundary, Control, Entity |
| `calorie-recommendation` | Existing, unchanged | Optional cached calorie recommendation. | Boundary, Control, Entity |
| `data-backup` | Existing, unchanged | Local backup export/import. | Boundary, Control, Entity |
| Deployment/static hosting (not a business component) | New infrastructure only | Static site staging (`scripts/stage-site.mjs`), Cloudflare config (`wrangler.jsonc`, `_headers`), CI workflows (`.github/workflows/*`). | None (outside BCE runtime) |

### Existing business components

- Boundary / Control / Entities: **No changes.** All runtime code under `src/smarter-eat/**`, `index.html`, `manifest.webmanifest`, `sw.js`, `styles/**`, `icons/**`, and `vendor/**` remains untouched by this feature.
- Dependencies / allowed calls: unchanged. The browser continues to call the configured inference endpoint directly; no Worker proxy or backend is introduced.
- File placement: unchanged.

### Deployment/static hosting infrastructure (outside BCE)

This change is a deployment adapter around the existing static `app-shell` output, not a new domain component and not a new BC layer. It must not contain business logic or import runtime domain modules from `src/`.

- Boundary-like deployment entry points:
  - **New** `scripts/stage-site.mjs`: Node-only staging script; shared by both deployment workflows; copies allow-listed runtime files and `_headers` into `_site`. Must use Node built-ins only and must not import from `src/` or `vendor/`.
  - **New** `wrangler.jsonc`: assets-only Worker configuration (`smarter-eat`, `./_site`, no `main`, no routes/bindings).
  - **New** `_headers`: Cloudflare static-asset header/cache rules; copied verbatim into `_site/_headers`; not precached by `sw.js`.
  - **New** `.github/workflows/cloudflare.yml`: gated Cloudflare deployment workflow.
  - **Changed** `.github/workflows/pages.yml`: use `npm run stage:site` instead of inline `cp`; preserve Pages deploy.
  - **Changed** `package.json`, `package-lock.json`: scripts and exact-pinned Wrangler devDependency.
  - **Changed** `.gitignore` (and optionally ESLint/jscpd ignore lists): exclude `.wrangler/` local state.
  - **Changed** `README.md`, `AGENT.md`, `docs/arc42/arc42.md`: deployment/operations documentation.
- Control layer: none. Staging is a deterministic file copy; deployment is GitHub Actions + Wrangler; no runtime control changes.
- Entities: none. No schema, data model, or migration changes.
- Dependencies / allowed calls:
  - `scripts/stage-site.mjs` depends only on Node built-ins (`node:fs`, `node:path`, `node:url`).
  - Workflows call npm scripts (`npm ci`, `npm run check`, `npm run stage:site`) and the pinned Wrangler CLI; no direct runtime coupling.
  - `wrangler` is dev/CI tooling only; production has no runtime dependency and no bundler.
- File placement:
  - New: `scripts/stage-site.mjs`, `wrangler.jsonc`, `_headers`, `.github/workflows/cloudflare.yml`
  - Changed: `.github/workflows/pages.yml`, `package.json`, `package-lock.json`, `.gitignore`, `README.md`, `AGENT.md`, `docs/arc42/arc42.md`; optional `eslint.config.js` and `.jscpd.json` ignore updates for `.wrangler/`
  - Unchanged: `src/**`, `sw.js`, `index.html`, `manifest.webmanifest`, `styles/**`, `icons/**`, `vendor/**`, `tests/**` (implementer must not edit tests)

### Cross-component flows and contracts

1. **Shared staging flow:** Checkout -> `npm ci` -> `npm run check` -> `npm run stage:site` -> clean `_site` containing `index.html`, `manifest.webmanifest`, `sw.js`, `_headers`, `styles/`, `icons/`, `src/`, `vendor/`.
2. **GitHub Pages flow:** `pages.yml` runs checks + shared staging -> `actions/configure-pages` -> `actions/upload-pages-artifact` (`path: _site`) -> `actions/deploy-pages`. Served under `/smarter-eat/`; `_headers` is not interpreted by Pages; meta CSP remains active.
3. **Cloudflare Workers flow:** `cloudflare.yml` runs checks + shared staging -> `cloudflare/wrangler-action` deploys `_site` as assets-only Worker `smarter-eat`; Cloudflare applies `_headers` to static-asset responses and serves default `workers.dev` root URL.
4. **Local preview flow:** Developer runs `npm run preview:cloudflare` -> `stage:site` -> `wrangler dev` serves `_site` locally; no credentials needed.
5. **Browser runtime flow:** Browser loads static files from either origin; service worker `sw.js` precaches the unchanged runtime list and uses cache-first for same-origin GETs; inference `POST`s and cross-origin requests bypass the service worker exactly as before. Local PGlite/IndexedDB data remains scoped to the serving origin.

## 7. Data and Interface Contracts

### 7.1 `wrangler.jsonc`

Valid strict JSON placed at repository root (comment-free so tests can use `JSON.parse`):

```json
{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "smarter-eat",
  "compatibility_date": "2026-12-29",
  "workers_dev": true,
  "assets": {
    "directory": "./_site",
    "html_handling": "none",
    "not_found_handling": "single-page-application"
  }
}
```

Contract notes:
- Assets-only Worker: no `main`, no `binding`/`run_worker_first`, no KV/R2/D1/AI bindings, no custom `routes`.
- `assets.directory` is produced only by `npm run stage:site`.
- `html_handling: "none"` avoids HTML trailing-slash/redirect rewrites so `./index.html` remains directly fetchable for `sw.js` `cache.addAll`. `not_found_handling: "single-page-application"` ensures `/` and unmatched navigation paths serve `index.html`.
- `workers_dev: true` uses the default `https://smarter-eat.<subdomain>.workers.dev/` hostname; custom domains/routes are out of scope.

### 7.2 `_headers`

Root `_headers`, copied verbatim to `_site/_headers`. Exact intended content:

```text
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Content-Security-Policy: frame-ancestors 'none'
  Permissions-Policy: accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()

/
  Cache-Control: no-cache

/index.html
  Cache-Control: no-cache

/manifest.webmanifest
  Cache-Control: no-cache

/sw.js
  Cache-Control: no-cache
```

Contract notes:
- Cloudflare `_headers` merges matching rules; `/*` supplies security headers to all static-asset responses, and path-specific blocks add `Cache-Control: no-cache` without overriding security headers.
- `frame-ancestors 'none'` is supplied only via the HTTP CSP header because it is ignored in meta CSP; the existing meta CSP in `index.html` remains unchanged and both policies are enforced.
- `_headers` is not a runtime asset and is not added to `PRECACHE_URLS`; Cloudflare consumes it at deploy/serve time and does not serve it as an asset.
- GitHub Pages does not interpret `_headers`; `_site/_headers` may be uploaded as an inert file there. Pages behavior continues to rely on the meta CSP and existing static-server headers.

### 7.3 Staging script contract (`scripts/stage-site.mjs`)

```text
exports:
  REQUIRED_ENTRIES = ['index.html', 'manifest.webmanifest', 'sw.js', '_headers',
                      'styles', 'icons', 'src', 'vendor']
  stageSite({ repoRoot = <repo root>, targetDir = <repoRoot>/_site } = {})
    -> Promise<{ targetDir, entries }>
    // validates all required entries exist
    // stages into a temporary directory, then cleanly replaces targetDir
    // on failure removes temporary directory and throws (non-zero CLI exit)
CLI:
  node scripts/stage-site.mjs  // stages <repoRoot>/_site
```

Included: `index.html`, `manifest.webmanifest`, `sw.js`, `_headers`, `styles/`, `icons/`, `src/`, `vendor/` (including `vendor/pglite`).
Excluded: `tests/`, `docs/`, `.github/`, `scripts/`, `node_modules/`, `package.json`, `package-lock.json`, `wrangler.jsonc`, `.gitignore`, lint/duplication configs, and any other repository files.
Error semantics: missing required entry, invalid target path, or copy failure rejects/throws and exits non-zero; prior target directory remains usable or absent rather than partially mixed.

### 7.4 Package scripts and dependency contract

`package.json` additions/changes:

```json
{
  "scripts": {
    "stage:site": "node scripts/stage-site.mjs",
    "preview:cloudflare": "npm run stage:site && wrangler dev",
    "deploy:cloudflare": "npm run stage:site && wrangler deploy"
  },
  "devDependencies": {
    "wrangler": "<exact 4.x version, >=4.34.0>"
  }
}
```

- `dependencies` stays absent/empty; `scripts.build` remains absent.
- Wrangler exact version is chosen/verified at implementation time and reflected in `package-lock.json`; no other new production dependency is allowed.
- Optional convenience script `"deploy:cloudflare:dry-run": "npm run stage:site && wrangler deploy --dry-run"` may be added for local config validation.
- `.gitignore` adds `.wrangler/` (and optionally `.dev.vars`); local Wrangler output must not be committed or linted/scanned as production source.

### 7.5 Workflow contracts

**New `.github/workflows/cloudflare.yml`:**

| Element | Contract |
| --- | --- |
| Name | `Deploy Cloudflare Workers` |
| Triggers | `push` to `branches: ["main"]`; `workflow_dispatch` |
| Permissions | `contents: read` only |
| Concurrency | `group: cloudflare`, `cancel-in-progress: false` |
| Runner | `ubuntu-latest` |
| Setup | `actions/checkout@v7`; `actions/setup-node@v4` with Node 22 + npm cache; `npm ci`; `npx playwright install --with-deps chromium` |
| Gate | `npm run check` must succeed before staging/deploy |
| Staging | `npm run stage:site` |
| Deploy | `cloudflare/wrangler-action@v3` with `apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}`, `accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`, `command: deploy`, `packageManager: npm`; omit `wranglerVersion` to reuse the pinned devDependency |
| Secret safety | No credential printed, echoed, or embedded in command args/files; action masks token inputs |

**Changed `.github/workflows/pages.yml`:**

| Element | Contract |
| --- | --- |
| Triggers/permissions/concurrency | Unchanged (push `main`, `workflow_dispatch`; `contents: read`, `pages: write`, `id-token: write`; group `pages`) |
| Build job | Unchanged checkout/setup/install/Playwright/`npm run check`; replace inline `mkdir/cp` step with `run: npm run stage:site` |
| Pages deploy | Unchanged `actions/configure-pages@v6`, `actions/upload-pages-artifact@v5` with `path: _site`, `actions/deploy-pages@v5` |

### 7.6 Runtime and HTTP contracts

- GitHub Pages URL shape: `https://<user>.github.io/smarter-eat/` (subpath, no `_headers` processing).
- Cloudflare URL shape: `https://smarter-eat.<subdomain>.workers.dev/` (root origin, default `workers.dev`, no custom domain/route).
- Headers on Cloudflare static responses: security headers from `/*`; `Cache-Control: no-cache` for `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js`; other static assets keep Cloudflare defaults.
- CSP meta in `index.html`, `manifest.webmanifest` `start_url`/`scope` (`./`), `sw.js` `CACHE_VERSION='v8'` and `PRECACHE_URLS`, and all runtime URLs remain unchanged.
- No database schema, migration, API, event, or data-contract changes. Local data remains in the origin-scoped PGlite database; no cross-origin synchronization or migration is defined.

## 8. Implementation Plan

Ownership: **Implementer owns production files, deployment configuration, and operational documentation only** (never `tests/**`, test configs, test fixtures, or `docs/handoffs/**`). **Tester owns `tests/**` only** and must not modify production files, workflows, configs, or docs.

Ordered production changes:

1. **Add shared staging script** (`scripts/stage-site.mjs`)
   - Implement `REQUIRED_ENTRIES`, `stageSite({ repoRoot, targetDir })`, and CLI entry point using only Node built-ins (`node:fs`, `node:path`, `node:url`).
   - Validate all required inputs; stage to temporary directory; remove old target and rename temp atomically; clean up on failure; reject unsafe target paths; exit non-zero with clear error on failure.
   - Include `_headers` in staged files; exclude all non-runtime/tooling paths.

2. **Add Cloudflare configuration and headers**
   - Create `wrangler.jsonc` per Section 7.1 (strict JSON, assets-only, `smarter-eat`, `./_site`, `workers_dev`, `html_handling: "none"`, `not_found_handling: "single-page-application"`).
   - Create `_headers` per Section 7.2 (security headers + no-cache rules).
   - Do **not** modify `index.html`, `sw.js`, `manifest.webmanifest`, `styles/`, `icons/`, `src/`, or `vendor/`.

3. **Update package configuration**
   - Add exact-pinned `wrangler` 4.x devDependency (verify latest exact version, minimum 4.34.0) and update `package-lock.json` via `npm install --save-dev --save-exact wrangler@<version>`.
   - Add scripts `stage:site`, `preview:cloudflare`, `deploy:cloudflare` (optionally `deploy:cloudflare:dry-run`).
   - Keep `dependencies` empty and no `build` script.
   - Update `.gitignore` for `.wrangler/` (and optionally `.dev.vars`); add ignore entries in `eslint.config.js`/`.jscpd.json` only if local Wrangler state can affect scans.

4. **Add Cloudflare workflow**
   - Create `.github/workflows/cloudflare.yml` per Section 7.5 with triggers, permissions, concurrency, Node 22, Playwright install, `npm run check`, `npm run stage:site`, and `cloudflare/wrangler-action@v3` deploy using the two repository secrets.
   - Do not reference secrets outside `apiToken`/`accountId` inputs and do not echo credentials.

5. **Align GitHub Pages workflow**
   - Update `.github/workflows/pages.yml` "Prepare static site" step to `run: npm run stage:site`; keep triggers, checks, permissions, Pages actions, and artifact path unchanged.

6. **Update documentation**
   - `README.md`: document both deployment targets; shared staging; Wrangler config/headers; local preview/deploy commands; GitHub secrets setup; workers.dev vs Pages subpath; `_headers` only on Cloudflare and interaction with `CACHE_VERSION`; origin-scoped data and backup transfer; rollback.
   - `AGENT.md`: add Cloudflare Workers to deployment table; keep CI/CD concept and existing constraints accurate.
   - `docs/arc42/arc42.md`: update context/deployment/quality/risk sections to evidence `wrangler.jsonc`, `_headers`, shared staging, both workflows, and dual hosting; update deployment table/diagram and crosscutting security/offline notes.

Likely production files (changed/new):
- New: `scripts/stage-site.mjs`, `wrangler.jsonc`, `_headers`, `.github/workflows/cloudflare.yml`
- Changed: `.github/workflows/pages.yml`, `package.json`, `package-lock.json`, `.gitignore`, `README.md`, `AGENT.md`, `docs/arc42/arc42.md`; optional `eslint.config.js`, `.jscpd.json`
- Explicitly unchanged: `src/**`, `sw.js`, `index.html`, `manifest.webmanifest`, `styles/**`, `icons/**`, `vendor/**`
- Do not modify any file under `tests/**` or `docs/handoffs/**`.

## 9. Test Plan and Traceability

Ownership: **Tester owns `tests/**` only**; tester must not modify production/workflow/config/docs files. Tests must be deterministic, isolated, and traceable by requirement IDs in names/comments.

### 9.1 Existing tests requiring tester updates

- `tests/e2e/compatibility.spec.js` currently asserts the exact inline `cp -R ... _site/` command in `.github/workflows/pages.yml`. Update it to assert `pages.yml` uses `npm run stage:site`, retains `npm run check` and deploy-pages steps, and that `cloudflare.yml`/`wrangler.jsonc`/`_headers` satisfy the Cloudflare contract. Keep its relative-URL, static-server, and forbidden-non-runtime checks.
- `tests/e2e/app-shell.spec.js` and `tests/e2e/copy-single-log-entry.spec.js` assert empty `dependencies` and no `build` script; keep them green (Wrangler is a devDependency only, no build script).
- `tests/e2e/meal-photo-capture.spec.js` hardcodes `smarter-eat-shell-v8`; because runtime assets do not change, keep v8. If implementation unexpectedly touches a runtime asset, tester must update cache-version expectations only alongside a production policy-compliant bump.
- `tests/e2e/offline-pwa.spec.js` precache completeness must continue to compare only runtime assets (`index.html`, manifest, `styles`, `icons`, `src`, `vendor/pglite`) and must not expect `_headers` in `PRECACHE_URLS`; add an explicit assertion that `_headers` is absent from precache and present in staged `_site`.
- `tests/e2e/security.spec.js` remains applicable; add/confirm scans that workflows/scripts/docs contain no credential literals or unexpected external runtime URLs.

### 9.2 Required scenarios (happy, negative, boundary, regression)

**Unit — shared staging (`tests/unit/deployment/stage-site.test.js`):**
- Happy path: create temporary fixture repo with required files/dirs plus extra `tests/`, `docs/`, `package.json`; call `stageSite` into temp target; assert target contains `index.html`, `manifest.webmanifest`, `sw.js`, `_headers`, `styles`, `icons`, `src`, `vendor`; assert non-runtime paths absent; assert byte content preserved.
- Stale cleanup: pre-populate target with stale file; re-run staging; stale file removed; required files present.
- Missing required input (negative): remove `_headers` or `index.html`; staging rejects/throws; target not partially created/destroyed; CLI invocation exits non-zero.
- Safe target/boundary: target equal to repo root or invalid path rejected; repeated idempotent staging produces same content; `_headers` copied exactly.
- Node-only/dependency check: script imports only Node built-ins; no runtime module imports.

**Static/e2e — Cloudflare deployment contract (`tests/e2e/cloudflare-deployment.spec.js` or extended `compatibility.spec.js`):**
- `wrangler.jsonc` parses as JSON; asserts `name === 'smarter-eat'`, `assets.directory === './_site'`, valid `compatibility_date`, `workers_dev` enabled/default, `html_handling === 'none'`, `not_found_handling === 'single-page-application'`, no `main`/bindings/routes/custom domain.
- `_headers` contains `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, restrictive `Permissions-Policy`, and `Cache-Control: no-cache` for `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js`; validates indentation/path-block format and no duplicate conflicting headers beyond allowed merges.
- `index.html` CSP meta equals pre-change string; `_headers` not referenced by app assets; `sw.js` `PRECACHE_URLS` equals runtime file inventory and `CACHE_VERSION` remains `v8` for this feature.
- `cloudflare.yml`: triggers push `main` + `workflow_dispatch`; permissions only `contents: read`; concurrency; Node 22; Playwright install; `npm run check`; `npm run stage:site`; `cloudflare/wrangler-action@v3` with `${{ secrets.CLOUDFLARE_API_TOKEN }}` and `${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`, `command: deploy`, `packageManager: npm`; no hardcoded secrets or echo.
- `pages.yml`: still exists; same triggers/permissions/Pages steps; uses `npm run stage:site`; no forbidden `cp`/`tests`/`docs`/`package` copy.
- `package.json`: `dependencies` empty/absent; no `build`; `wrangler` exact devDependency (semver exact, >=4.34.0); scripts `stage:site`, `preview:cloudflare`, `deploy:cloudflare` present; `package-lock.json` contains matching wrangler version; `.gitignore` includes `.wrangler/`.
- Docs: `README.md`/`AGENT.md`/`arc42.md` mention both hosts, shared staging, `_headers`, workers.dev, secrets, cache versioning, and origin-scoped data; existing German/cache-version phrases remain.

**Negative/security/workflow assertions:**
- Workflow static scan: no literal Cloudflare token/account values, no `echo` of secrets, no `curl`/transmission of secrets, no extra write permissions.
- Staging failure path cannot leave `_site` containing newer partial mix; old `_site` intact or absent.
- `_headers` does not include permissive directives (no `*` in CSP/Referrer-Policy, no `unsafe-inline` additions, no removal of meta CSP).
- Ensure no test or production file accidentally makes `wrangler` a runtime dependency or adds bundler config.

**Regression/offline/accessibility/performance/security:**
- Existing full Vitest/Playwright suites pass: offline PWA reload/precache/`cache.addAll`, subpath compatibility, German localization, security/CSP/token privacy, data integrity/backup, photo capture, calorie recommendation, chat/fallback, accessibility, performance.
- Subpath `/smarter-eat/` static server tests unchanged; root-origin relative URL assumptions unaffected.
- `sw.js` cache versioning tests still derive/expect `smarter-eat-shell-v8`; `_headers` not cached by service worker.
- Post-deploy (manual/CI operational verification): `curl -I` against workers.dev `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js` confirms required security headers and `Cache-Control: no-cache`, and `/index.html` returns `200` without redirect; app loads and PWA registers.

### 9.3 Traceability matrix

| Requirement | Planned tests (files/cases) |
| --- | --- |
| FR-1 | `cloudflare-deployment.spec.js` wrangler config assertions; optional `wrangler dev` smoke; post-deploy `/` and `/index.html` `200`/no-redirect check |
| FR-2 | `stage-site.test.js` happy/stale/missing/safe-target/CLI; workflow static assertions that both use `npm run stage:site`; `_site` inspection |
| FR-3 | `cloudflare-deployment.spec.js` `_headers` content/format; `offline-pwa.spec.js` precache/version unchanged; `security.spec.js` CSP/no-external; post-deploy `curl -I` |
| FR-4 | `cloudflare-deployment.spec.js` workflow triggers/permissions/gate/stage/action/secrets; reviewer secret audit; workflow dispatch smoke |
| FR-5 | `compatibility.spec.js` Pages workflow/staging/subpath assertions; existing Pages deploy steps; static workflow review |
| FR-6 | `cloudflare-deployment.spec.js` package scripts/exact pin/no dependencies/no build; `app-shell.spec.js`/`meal-photo-capture.spec.js` no-bundler assertions; `npm ci`; `preview:cloudflare` smoke |
| FR-7 | Documentation assertions in `cloudflare-deployment.spec.js`/existing README tests; reviewer docs audit |
| NFR-1 | `security.spec.js` + `cloudflare-deployment.spec.js` header/workflow/secret scans; post-deploy header check; ESLint; reviewer audit |
| NFR-2 | `stage-site.test.js` failure/stale/atomic behavior; workflow gate ordering assertions; optional `wrangler deploy --dry-run`; reviewer audit |
| NFR-3 | `offline-pwa.spec.js` precache/cache version; `compatibility.spec.js` subpath/relative URLs; `cloudflare-deployment.spec.js` no `_headers` in precache/v8; Workers smoke |
| NFR-4 | `performance.spec.js` unchanged thresholds; dependency/config static assertions; staging timing/manual check |
| NFR-5 | `npm run check` (lint/duplication/unit/e2e/audit); coverage report; reviewer BCE/file-placement audit; static shared-staging assertions |
| NFR-6 | Full existing unit/e2e suites (accessibility, German, photo, backup, recommendation, chat, integrity); `security.spec.js` CSP; reviewer audit |

## 10. Quality Gates and Verification

Repository instructions (`AGENT.md`) require BCE structure, CI/CD with code-quality checks and automated tests, and prepared statements for all database access. Concrete gates:

```bash
npm ci
npm run lint                  # ESLint: 0 errors; forbidden unsafe DOM/eval rules
npm run duplication           # jscpd in src/ <= 5% duplication
npm run test:unit             # Vitest unit tests; control/entity coverage >= 80% lines
npm run test:e2e              # Playwright Chromium e2e against tests/static-server.mjs at /smarter-eat/
npm audit --omit=dev --audit-level=high   # production dependency vulnerability gate
npm run check                 # lint + duplication + unit + e2e + audit (CI gate)
npm run stage:site            # shared staging smoke; inspect _site contents
```

Additional deployment verification:
- Local preview smoke: `npm run preview:cloudflare` and verify `/`, `/index.html`, `/sw.js`, `/manifest.webmanifest`, modules, CSS, icons, and PGlite assets load; verify PWA registration/offline reload; verify response headers locally where Wrangler applies `_headers`.
- Config validation (optional/local): `npx wrangler deploy --dry-run` after staging; inspect output that only `_site` assets are uploaded and no Worker script is bundled.
- Post-deploy verification after workflow dispatch: `curl -I` on workers.dev for `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js`; confirm expected security headers and `Cache-Control: no-cache`; confirm `/index.html` is `200` without redirect; load app in browser, install/offline check, and verify no external requests beyond configured AI endpoint.
- Workflow inspection: both `pages.yml` and `cloudflare.yml` run `npm run check` before staging/deploy; only expected secrets referenced; Pages still deploys `/smarter-eat/`; Cloudflare uses default workers.dev `smarter-eat`.
- Reviewer audit: no changes under `src/**`/`sw.js`/`index.html`/`styles`/`icons`/`vendor`; no tests modified by implementer; no production dependency/build/bundler; `_headers` not in `PRECACHE_URLS`; `_site` excludes tests/docs/tooling; docs accurate.
- Test-owner note: tester updates `compatibility.spec.js` expectations for the replaced `cp` step and adds deployment/staging tests without editing production/workflow/config/docs files.

## 11. Risks, Edge Cases, and Rollout/Rollback

Risks and mitigations:
- **Origin-scoped local data:** GitHub Pages (`/smarter-eat/` subpath) and `workers.dev` are different origins; PGlite IndexedDB data does not transfer automatically. Mitigation: document clearly; use existing backup export/import to move data; no sync backend is introduced.
- **Cloudflare `_headers` only on Workers:** GitHub Pages ignores `_headers`; security headers differ by target (meta CSP + HTTP CSP header on Workers; meta CSP only on Pages). Mitigation: document; post-deploy header verification for Cloudflare; existing meta CSP unchanged.
- **HTML handling and service-worker precache:** Default Cloudflare HTML handling could redirect `./index.html`, risking `cache.addAll` or navigation fallback. Mitigation: `html_handling: "none"` plus `not_found_handling: "single-page-application"`; verify `/` and `/index.html` with `wrangler dev`/curl; existing offline tests must pass after staging.
- **Stale cache after deploy:** Cloudflare defaults require revalidation, but `_headers` explicitly sets `no-cache` for entry files/SW; service worker still cache-first and requires `CACHE_VERSION` bump when runtime assets change. Mitigation: document both mechanisms; keep `PRECACHE_URLS`/cache policy; add `_headers` checks in tests; do not add `_headers` to SW precache.
- **Missing/mis-scoped secrets or worker name collision:** Cloudflare deploy fails if `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` missing or worker `smarter-eat` conflicts/account lacks permissions. Mitigation: README setup steps; minimal workflow permissions; failure is visible; no secret logging.
- **Wrangler version drift:** Action could install a different Wrangler if `wranglerVersion` is specified inconsistently. Mitigation: exact devDependency + `packageManager: npm` + omit `wranglerVersion` to reuse installed pinned Wrangler; Dependabot keeps npm lock updated; verify action logs on first deploy.
- **Partial/stale `_site`:** A failed copy could publish incomplete site or stale files. Mitigation: validate required entries before staging, stage to temp and cleanly replace target, remove stale files; unit tests cover missing/stale cases.
- **SPA fallback masks missing assets:** `not_found_handling: "single-page-application"` can return index for missing asset paths. Mitigation: runtime relative asset integrity tests; post-deploy smoke; acceptable for single-page static app; revisit if strict 404 asset behavior required.
- **Dual workflow execution on `main`:** Both Pages and Cloudflare workflows run checks/deploy independently on each push; duplicated CI time but no shared deploy artifact/conflict. Mitigation: separate concurrency groups and targets; acceptable per Q2/Q3.
- **`Permissions-Policy` and photo capture:** Setting `camera=()` restricts site camera APIs but does not block native `<input type="file" capture>`; regression suite verifies photo capture flow. Mitigation: keep test coverage; adjust policy only if a real device regression is reported.
- **`_headers` served/ignored on Pages:** `_site/_headers` is uploaded to Pages but not interpreted; may be publicly fetchable as a text file. Mitigation: it contains no secrets, only static security/cache policy; acceptable.
- **Rollback across origins:** Redeploying an earlier commit to one target does not affect the other; local data per origin persists. Mitigation: independent workflow redeploy/Cloudflare version rollback; documented.

Rollout:
- Merge to `main` (or manual `workflow_dispatch`) runs both deploy workflows after checks pass; Cloudflare deploy first publishes `https://smarter-eat.<subdomain>.workers.dev/`; GitHub Pages continues publishing `https://<user>.github.io/smarter-eat/`.
- No database migration or runtime feature flag is involved. Existing users keep local data on their current origin; new Workers users start with fresh local storage.
- Pre-rollout operator task: create/confirm Cloudflare API token and account ID secrets in GitHub; optionally run `npm run preview:cloudflare` locally and `wrangler deploy --dry-run`.

Rollback:
- Redeploy the previous known-good commit via either workflow (push revert commit or workflow dispatch on a revert) or use Wrangler versions/`wrangler rollback` for Cloudflare; GitHub Pages can be redeployed via its workflow.
- Local browser data remains intact per origin; no schema downgrade is caused by this deployment change. If a previous runtime version is restored, follow the existing service-worker `CACHE_VERSION`/cache-clear guidance for clients.

## 12. Open Questions

None

## 13. Handoff Checklist

- [x] Implementer knows production/deployment/doc-only scope and will not modify tests.
- [x] Tester knows test-only scope and will not modify production, workflows, configs, or docs.
- [x] Every FR and NFR has objective acceptance criteria and a verification method.
- [x] Reviewer can verify each requirement from the design and test evidence.
