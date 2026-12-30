# Cloudflare Workers Deployment — Verification Report

- **Feature slug:** `cloudflare-deployment`
- **Date:** 2026-12-29
- **Branch:** `cloudflare-deployment`
- **Design handoff:** `docs/handoffs/cloudflare-deployment/design.md`
- **Overall status:** **PASSED — implemented, tested, and reviewer-approved**

## Implementation Summary

Added an assets-only Cloudflare Workers static-assets deployment target while retaining the existing GitHub Pages deployment. Both targets share one runtime-only `_site` staging step.

- Added `scripts/stage-site.mjs` (Node built-ins only) exposing `REQUIRED_ENTRIES` and `stageSite({ repoRoot, targetDir })` plus a CLI entry point. It validates required inputs, stages into a temporary directory, replaces `_site` cleanly (removing stale files), rejects unsafe target paths (repo root, filesystem root, ancestors, and required input paths including exact matches), and exits non-zero on failure.
- Added `wrangler.jsonc` for assets-only Worker `smarter-eat`, directory `./_site`, `workers_dev: true`, `html_handling: "none"`, `not_found_handling: "single-page-application"`, no Worker `main` handler, no bindings, no custom routes.
- Added `_headers` with security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, HTTP CSP `frame-ancestors 'none'`, restrictive `Permissions-Policy`) and `Cache-Control: no-cache` for `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js`.
- Added `.github/workflows/cloudflare.yml` (push to `main` + `workflow_dispatch`, `contents: read`, concurrency `cloudflare`, Node 22, Playwright Chromium, `npm run check`, `npm run stage:site`, `cloudflare/wrangler-action@v3` with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, `packageManager: npm`, no `wranglerVersion`).
- Updated `.github/workflows/pages.yml` so staging uses `npm run stage:site`, preserving triggers, permissions, checks, artifact upload, and Pages deploy steps.
- Updated `package.json`/`package-lock.json`: added `stage:site`, `preview:cloudflare`, `deploy:cloudflare`, and `deploy:cloudflare:dry-run` scripts and exact devDependency `wrangler@4.177.0`; `dependencies` remains absent and no `build` script/bundler was added.
- Updated `.gitignore` (`.wrangler/`, `.dev.vars`), `README.md`, `AGENT.md`, and `docs/arc42/arc42.md` for dual deployment targets, shared staging, headers, secrets, local commands, cache-version interaction, origin-scoped data, and rollback.
- Runtime files under `src/**`, `sw.js`, `index.html`, `manifest.webmanifest`, `styles/**`, `icons/**`, and `vendor/**` were not changed. `CACHE_VERSION` remains `'v8'` and `PRECACHE_URLS` is unchanged.

### Changed / New Production and Deployment Files

- **New:** `scripts/stage-site.mjs`
- **New:** `wrangler.jsonc`
- **New:** `_headers`
- **New:** `.github/workflows/cloudflare.yml`
- **Changed:** `.github/workflows/pages.yml`
- **Changed:** `package.json`, `package-lock.json`
- **Changed:** `.gitignore`
- **Changed:** `README.md`, `AGENT.md`, `docs/arc42/arc42.md`

### Tests Added / Changed (tester-owned `tests/**`)

- **New:** `tests/unit/deployment/stage-site.test.js` — staging happy path, byte-identical runtime-only output, stale cleanup, idempotent restage, missing required inputs, copy-failure cleanup, unsafe target rejection (including exact equality with required inputs), real-repository staging, Node-builtins-only imports, CLI success/failure.
- **New:** `tests/e2e/cloudflare-deployment.spec.js` — `wrangler.jsonc` contract, `_headers` syntax/content/cache/security rules, CSP meta and `CACHE_VERSION='v8'`/`PRECACHE_URLS` regression (`_headers` absent from precache), `cloudflare.yml` contract/secret safety, retained `pages.yml` contract with shared staging, package/scripts/lockfile/`.gitignore`, docs assertions, deployment-tooling secret/URL scans.
- **Changed:** `tests/e2e/compatibility.spec.js` — replaced obsolete inline `cp` assertion with `npm run stage:site`, retained Pages deploy checks, added Cloudflare contract assertions.
- **Changed:** `tests/e2e/offline-pwa.spec.js` — asserted `_headers` is absent from `PRECACHE_URLS` and exists at root.

## Quality Gates and Test Results

| Command | Result |
| --- | --- |
| `npm run lint` (`eslint .`) | **PASS** — 0 errors |
| `npm run duplication` (`jscpd --config .jscpd.json src`) | **PASS** — 2.70% duplicated lines (threshold ≤ 5%) |
| `npm run test:unit` (`vitest --config tests/vitest.config.js`) | **PASS** — 30 files, 348/348 tests |
| `npm run test:e2e` (`playwright --config tests/playwright.config.js`) | **PASS** — 156/156 tests |
| `npm audit --omit=dev --audit-level=high` | **PASS** — 0 high vulnerabilities |
| `npm run check` | **PASS** — all of the above |
| `npx vitest run --config tests/vitest.config.js tests/unit/deployment/stage-site.test.js` | **PASS** — 1 file, 9/9 tests |
| `npm run stage:site` | **PASS** — `_site` contained only `index.html`, `manifest.webmanifest`, `sw.js`, `_headers`, `styles/`, `icons/`, `src/`, `vendor/`; `_site/_headers` identical to root `_headers`; tests/docs/package/workflows/scripts/config/node_modules absent |
| `wrangler deploy --dry-run` / local `wrangler dev` smoke | **PASS** — valid assets-only config; `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js` returned `200` with expected headers and `Cache-Control: no-cache`; `/index.html` no redirect; assets served (reviewer and implementer verified) |

One production defect was found in the first tester pass: `scripts/stage-site.mjs` did not reject a `targetDir` exactly equal to a required input directory (e.g. `styles`), which could replace that source directory. The implementer fixed the guard to reject exact equality before mutation; the tester re-ran the failing unit test and the full `npm run check`, all passing.

## Functional Requirements

| ID | Status | Evidence |
| --- | --- | --- |
| FR-1: Cloudflare static-assets config | **PASS** | `wrangler.jsonc` strict JSON/assets-only contract; `tests/e2e/cloudflare-deployment.spec.js`; local `wrangler dev` and `wrangler deploy --dry-run` smoke. |
| FR-2: Shared runtime-only staging script | **PASS** | `scripts/stage-site.mjs`; `tests/unit/deployment/stage-site.test.js` (9 tests); both workflows call `npm run stage:site`; `npm run stage:site` inspection found exact allow-listed runtime entries including `_headers`. |
| FR-3: `_headers` security and cache policy | **PASS** | `_headers` content; `tests/e2e/cloudflare-deployment.spec.js`; `_headers` copied to `_site` and verified via local Wrangler headers; `index.html` CSP meta unchanged; `sw.js` `CACHE_VERSION='v8'` and `PRECACHE_URLS` exclude `_headers`. |
| FR-4: Cloudflare deployment workflow | **PASS** | `.github/workflows/cloudflare.yml`; static workflow assertions in `cloudflare-deployment.spec.js`; secret references restricted to the two named secrets; `npm run check` gates deploy. |
| FR-5: Retained/aligned GitHub Pages deployment | **PASS** | `.github/workflows/pages.yml` still gates on `npm run check`, uploads `_site`, deploys Pages, and uses shared `npm run stage:site`; workflow assertions in `cloudflare-deployment.spec.js` and `compatibility.spec.js`; subpath e2e regression passes. |
| FR-6: Package scripts and pinned Wrangler | **PASS** | `package.json`/`package-lock.json` exact `wrangler@4.177.0` devDependency, scripts present, no `dependencies`/`build`; `.gitignore` includes `.wrangler/` and `.dev.vars`; assertions in `cloudflare-deployment.spec.js`. |
| FR-7: Documentation and operations | **PASS** | `README.md`, `AGENT.md`, `docs/arc42/arc42.md` updated and checked by documentation assertions in `cloudflare-deployment.spec.js` plus reviewer audit. |

## Non-Functional Requirements

| ID | Status | Evidence |
| --- | --- | --- |
| NFR-1: Security and privacy | **PASS** | Security headers in `_headers` and verified through local Wrangler; CSP meta unchanged; no secret literals/logging; workflow only `contents: read`; no new runtime third-party URLs; `security.spec.js` and `npm audit` pass; reviewer audit. |
| NFR-2: Reliability and staging atomicity | **PASS** | `stage-site.test.js` covers missing inputs, copy failure cleanup, stale cleanup, unsafe targets (including exact required-input match), idempotency; staging rejects before mutation; both workflows run `npm run check` before staging/deploy; reviewer audit. |
| NFR-3: Compatibility, offline PWA, cache versioning | **PASS** | Relative URLs and `/smarter-eat/` subpath regression pass; `offline-pwa.spec.js` precache/cache-name assertions (`smarter-eat-shell-v8`); `_headers` excluded from precache; local Wrangler confirms `/` and `/index.html` `200` without redirect; no absolute root URLs. |
| NFR-4: Performance and deployment efficiency | **PASS** | No bundler/runtime dependency; verbatim Node-built-ins staging; `performance.spec.js` passes; assets-only config without bindings/`run_worker_first`; reviewer audit. |
| NFR-5: Maintainability, BCE compliance, quality gates | **PASS** | No `src/**`/runtime changes; deployment tooling isolated outside BCE runtime as designed; both workflows share `npm run stage:site`; exact-pinned Wrangler; `npm run check` passes; reviewer BCE/file-placement audit. |
| NFR-6: Unchanged user-facing behavior | **PASS** | Full existing e2e regression passes (156/156), including accessibility, German UI, photo capture, backup/import, recommendation, chat/fallback, security, integrity, performance; no CSP violations; no runtime files changed. |

## Reviewer Verdict

**STATUS: APPROVED** — all FR-1..FR-7 and NFR-1..NFR-6 verified as implemented and traceable; no blocking findings. Reviewer independently ran lint, duplication, unit, e2e, audit, staging, local `wrangler dev`, and config/lockfile checks.

### Non-blocking Findings (not fixed in this delivery)

1. **Minor (FR-2/NFR-2):** `isInside()` in `scripts/stage-site.mjs` uses `!relative.startsWith('..')`, which can misclassify a relative path whose first segment begins with `..` (e.g. a target nested under `styles/..nested`) as outside the parent. Default `_site` usage and documented unsafe-target cases are unaffected because exact required-input equality and ordinary nested paths are rejected. Owner: implementer.
2. **Nit (NFR-5):** `scripts/stage-site.mjs` uses `.mjs` while `eslint.config.js` targets `**/*.js`, so the new script is not covered by ESLint rules (static unit checks partially compensate). Owner: implementer.
3. **Nit (NFR-2):** Cleanup of the `.previous` sibling directory uses `.catch(() => {})`, so a cleanup failure could silently leave a temporary sibling while staging reports success. Owner: implementer.
4. **Nit (FR-6/FR-7):** `package.json` `engines.node` is `>=20` and README states Node ≥20, while `wrangler@4.177.0` (and existing vitest tooling) effectively require Node 22; CI uses Node 22 and README recommends Node 22. Owner: implementer with design C-5 context.

## Unresolved Issues and Residual Risks

- **Unresolved blocking issues:** None.
- **Actual Cloudflare deployment not executed:** Cloudflare credentials/secrets were unavailable, so `workers.dev` deploy and post-deploy `curl -I` were not run. Local `wrangler dev` verified the same static-assets headers and HTML-handling behavior; post-deploy `curl -I` remains a documented operational check.
- **GitHub Pages publishes `_headers` as inert file:** Pages ignores Cloudflare `_headers`; the file contains no secrets and Pages continues to rely on the meta CSP, as accepted in the design.
- **Action versioning:** `.github/workflows/cloudflare.yml` references `cloudflare/wrangler-action@v3` (major-tag) while Wrangler itself is exact-pinned to `4.177.0` via the devDependency/lockfile; this matches the design contract.
- **Origin-scoped data:** GitHub Pages and `workers.dev` are different origins, so local PGlite/IndexedDB data is not shared automatically; backup export/import is the documented transfer path.
- **Node floor mismatch:** Dev tooling effectively requires Node 22 despite `engines.node >=20` (see non-blocking finding 4).
