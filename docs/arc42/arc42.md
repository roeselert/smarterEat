# smarterEat — arc42 Architecture Documentation

> Scope: the complete smarterEat browser-only Progressive Web App in this repository (`index.html`, `src/smarter-eat/**`, `sw.js`, `styles/**`, `vendor/pglite/**`, plus repository CI/deployment configuration).
> Baseline: current working tree.
> Evidence convention: repository-relative paths and symbols (for example `src/smarter-eat/daily-log/control/day-log.js#createDayLog`). `Not evidenced in the repository.` marks required content that the repository does not support.
> Existing documents (`README.md`, `AGENT.md`, `intent.md`, `docs/handoffs/smarter-eat-mvp/*.md`) are treated as claims checked against the current code, not as primary evidence.

## 1. Introduction and Goals

### 1.1 Requirements Overview

smarterEat is a German-language, browser-only Progressive Web App for personal calorie tracking. It is delivered as static HTML, CSS, and native ES-module JavaScript without a production build or bundler; the runtime entry point is `index.html` loading `src/smarter-eat/app-shell/boundary/app-shell.js#startApp` as a module (`index.html`).

Evidenced capabilities:

- Maintains one local profile (`id = 1`) with sex, age, height, weight, and optional signed goal offset, and computes Mifflin-St Jeor resting energy (`src/smarter-eat/profile/entity/profile.js#Profile`, `src/smarter-eat/profile/control/profile-management.js#createProfileManagement`).
- Persists all data locally in a vendored PGlite database using IndexedDB (`idb://smarter-eat`) with idempotent, versioned schema migrations (`src/smarter-eat/local-store/boundary/local-database.js#createLocalDatabase`, `src/smarter-eat/local-store/boundary/migrations.js#MIGRATIONS`).
- Shows a Today view with resting energy, movement, expenditure, effective budget, intake, remaining budget, and a text-plus-color traffic light (`src/smarter-eat/daily-log/entity/day.js#Day`, `src/smarter-eat/daily-log/boundary/entry-form.js#renderDayMetrics`).
- Offers a Today-only AI chat against an OpenAI-compatible `POST <baseUrl>/chat/completions` endpoint (default `https://router.huggingface.co/v1`), with clarification/proposal responses, persisted messages/turns/proposals, and explicit review before saving (`src/smarter-eat/chat-nutrition/control/chat-conversation.js#createChatConversation`, `src/smarter-eat/chat-nutrition/boundary/inference-client.js#createInferenceClient`, `src/smarter-eat/inference-settings/entity/inference-config.js#DEFAULT_BASE_URL`).
- Provides manual fallback entry for today when AI is unconfigured, offline, or fails, with retry and dismiss lifecycle and no automatic retry or background queue (`src/smarter-eat/chat-nutrition/boundary/chat-view.js#mountChatView`, `src/smarter-eat/chat-nutrition/control/chat-conversation.js`).
- Lists past days with entries and supports manual add/edit/delete on selected days and past backfill through date navigation; past day profile/goal snapshots are not refreshed (`src/smarter-eat/daily-log/boundary/history-view.js#mountHistoryView`, `src/smarter-eat/daily-log/boundary/day-view.js#mountDayView`, `src/smarter-eat/daily-log/control/day-log.js#createDayLog`).
- Registers an installable PWA manifest and a service worker that precaches the app shell and vendored PGlite assets using cache-first handling for same-origin GET requests (`manifest.webmanifest`, `sw.js`).
- Delivers one runtime-only `_site` artifact from a shared staging script (`scripts/stage-site.mjs`, `npm run stage:site`) to both GitHub Pages (subpath) and an assets-only Cloudflare Workers deployment (`wrangler.jsonc`, `_headers`, `.github/workflows/cloudflare.yml`), with all local data remaining origin-scoped in the browser (`scripts/stage-site.mjs`, `wrangler.jsonc`, `_headers`).

### 1.2 Quality Goals

| ID | Quality goal | Evidence in repository |
| --- | --- | --- |
| QG-1 | Privacy and local-only data ownership | All domain data is stored in PGlite/IndexedDB; the only outbound HTTP path is the chat completion client (`src/smarter-eat/local-store/boundary/pglite-loader.js#createPGlite`, `src/smarter-eat/chat-nutrition/boundary/inference-client.js`). No analytics, CDN, or backend client exists in `src/`. |
| QG-2 | Offline-capable app shell and local operations | `sw.js` precaches runtime assets and serves same-origin GETs cache-first with navigation fallback; local views operate against PGlite (`sw.js`, `src/smarter-eat/app-shell/boundary/pwa-registration.js#registerServiceWorker`). |
| QG-3 | User-data integrity under multi-step operations | Proposal confirmation and manual fallback save run inside database transactions (`src/smarter-eat/local-store/boundary/local-database.js#transaction`, `src/smarter-eat/chat-nutrition/control/chat-conversation.js#confirmProposal`, `#saveManualFallback`). |
| QG-4 | Input safety and injection resistance | ESLint forbids unsafe DOM APIs and `eval`/`new Function`; all runtime SQL uses placeholder arrays; `index.html` sets a restrictive CSP meta tag (`eslint.config.js`, `src/smarter-eat/daily-log/control/day-log.js#ENTRY_SQL`, `index.html`). |
| QG-5 | Maintainability through explicit structure and automated gates | Code is organized into business components under `src/smarter-eat/`, with BCE layers in the four domain components; repository scripts run lint, duplication, unit, e2e, and dependency audit, and both deploy workflows share one staging script (`src/smarter-eat/**`, `package.json#scripts`, `.github/workflows/ci.yml`, `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`, `scripts/stage-site.mjs`). |

### 1.3 Stakeholders

| Stakeholder role | Concern / interaction | Evidence |
| --- | --- | --- |
| Local user (calorie tracker) | Enters profile and food/movement data, reviews AI proposals, uses the app offline; expects data to stay local. | User-facing German UI in `src/smarter-eat/**/boundary/**`; `intent.md`; `AGENT.md` names role `User`. |
| Maintainer / developer | Changes static runtime assets, schema migrations, inference integration, and quality gates. | `package.json`, `eslint.config.js`, `.jscpd.json`, `.githooks/pre-commit`, `src/smarter-eat/**`. |
| Deployment operator (GitHub Actions / GitHub Pages / Cloudflare Workers) | Publishes the shared static runtime file set after checks pass to GitHub Pages and/or Cloudflare Workers using repository secrets. | `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`, `.github/workflows/ci.yml`, `scripts/stage-site.mjs`, `wrangler.jsonc`, `_headers`. |
| External inference provider | Receives explicit chat completion POST requests containing model, messages, and bearer token. | `src/smarter-eat/chat-nutrition/boundary/inference-client.js#sendChatCompletion`; `src/smarter-eat/inference-settings/entity/inference-config.js`. |

## 2. Constraints

| ID | Constraint | Type | Evidence | Architectural implication |
| --- | --- | --- | --- | --- |
| C-1 | No production build, bundler, or transpiler; browser loads native ES modules directly. | Technical | `index.html` loads `./src/smarter-eat/app-shell/boundary/app-shell.js`; `package.json` has no build script and no `dependencies`. | All production files must be browser-loadable as authored; no generated import graph or transpiled output. |
| C-2 | Browser-only, static hosting with relative URLs, compatible with root or subpath deployment. | Technical | `index.html` relative links; `manifest.webmanifest` uses `./`; `src/smarter-eat/app-shell/boundary/pwa-registration.js` registers `./sw.js` with scope `./`; `wrangler.jsonc` (`html_handling: "none"`, `not_found_handling: "single-page-application"`); `.github/workflows/pages.yml` and `.github/workflows/cloudflare.yml`. | No server runtime or absolute-root asset paths; the same files serve GitHub Pages under `/smarter-eat/` and Cloudflare Workers at the `workers.dev` root; in-page routes only. |
| C-3 | Local persistence exclusively through PGlite over IndexedDB (`idb://smarter-eat`). | Technical | `src/smarter-eat/app-shell/boundary/app-shell.js#startApp` passes `'idb://smarter-eat'`; `src/smarter-eat/local-store/boundary/pglite-loader.js`. | Data-model changes require versioned migrations in `migrations.js`; data lives in browser storage. |
| C-4 | Vendored PGlite build pinned to `@electric-sql/pglite 0.6.4`, no runtime CDN. | Technical | `vendor/pglite/VERSION.txt`; `package.json` devDependency `"@electric-sql/pglite": "0.6.4"`; `pglite-loader.js` imports `vendor/pglite/index.js`. | Runtime files include all vendored WASM/data assets in `PRECACHE_URLS`. |
| C-5 | Development/CI tooling requires Node.js `>=20`; CI uses Node 22. | Organizational / technical | `package.json#engines`; `.github/workflows/ci.yml`, `.github/workflows/pages.yml`, and `.github/workflows/cloudflare.yml` `node-version: 22`. | Build-independent runtime; tooling execution constrained to Node 20+. |
| C-6 | UI and model-facing messages are German-only. | Technical / convention | `index.html` `lang="de"`; `manifest.webmanifest` `"lang": "de"`; German labels and error messages in boundary modules. | User-facing text and prompts are authored in German; no localization layer exists. |
| C-7 | Single local profile with fixed primary key `id = 1`. | Technical | `migrations.js#MIGRATION_1_STATEMENTS` `profile` table `CHECK (id = 1)`; `profile-management.js#saveProfile`. | No profile selection or multi-profile scoping exists. |
| C-8 | Single PGlite connection / single active tab assumed; concurrent multi-tab writes not implemented. | Technical (observed limitation) | `app-shell.js#startApp` creates one PGlite instance and one `LocalDatabase` adapter; `README.md` records the single-tab assumption; no cross-tab coordination code exists. | Concurrent tabs may contend on the same IndexedDB-backed database; design does not coordinate them. |
| C-9 | Strict content security policy in the static shell. | Technical | `index.html` CSP meta: `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `style-src 'self'`, `img-src 'self' data:`, `connect-src 'self' https: http:`, `object-src 'none'`, `base-uri 'self'`, `manifest-src 'self'`, `worker-src 'self'`; `_headers` adds Cloudflare HTTP security headers including `Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and `Permissions-Policy`. | No inline scripts/styles; external connections limited to configured HTTP(S) inference endpoints; Cloudflare serves additive HTTP headers while GitHub Pages relies on the unchanged meta CSP. |
| C-10 | Unsafe DOM HTML APIs and dynamic code evaluation prohibited in runtime source. | Convention / enforced rule | `eslint.config.js` `unsafeDomRules` applies to `src/**/*.js` and `sw.js`; UI built with `textContent` and DOM nodes. | All rendering must use safe DOM APIs. |
| C-11 | Domain business components follow Boundary-Control-Entity (BCE) placement; `app-shell` and `local-store` are boundary-only. | Convention | Directory layout `src/smarter-eat/<component>/{boundary,control,entity}/` for domain components; `src/smarter-eat/app-shell/boundary/` and `src/smarter-eat/local-store/boundary/` only; `AGENT.md` records BCE as a crosscutting convention. | Boundaries handle DOM/UI; controls orchestrate; entities hold validation/domain formulas; shell and persistence components expose only boundary modules. |
| C-12 | Runtime dependencies set is empty; all dependencies are dev tooling. | Organizational / technical | `package.json` has `devDependencies` only (including exact-pinned `wrangler` for Cloudflare preview/deploy); PGlite is vendored under `vendor/pglite/`. | Runtime has no `node_modules` requirement and no bundler/build script; supply chain controlled by static vendoring and CI audit. |

## 3. Context and Scope

### 3.1 Business Context

smarterEat is a personal, single-user local calorie diary. The user maintains a local profile, records food and movement for today via chat or manual fallback, reviews AI-estimated proposals before saving, and inspects/edits past days. The only external business partner is an OpenAI-compatible inference provider; all other behavior is local to the browser.

| Actor / external system | Interaction with smarterEat | Evidence |
| --- | --- | --- |
| User | Configures profile and inference settings, sends chat messages, reviews/confirms proposals or saves manual entries, browses/edits history. | `src/smarter-eat/profile/boundary/profile-form.js`, `src/smarter-eat/inference-settings/boundary/inference-settings-form.js`, `src/smarter-eat/chat-nutrition/boundary/chat-view.js`, `src/smarter-eat/daily-log/boundary/history-view.js`. |
| Inference provider (OpenAI-compatible endpoint, default Hugging Face Router) | Receives `POST <baseUrl>/chat/completions` with model, messages, bearer token; returns chat completion content containing the JSON contract. | `src/smarter-eat/inference-settings/entity/inference-config.js#DEFAULT_BASE_URL`, `src/smarter-eat/chat-nutrition/boundary/inference-client.js#sendChatCompletion`. |
| Static hosts (GitHub Pages subpath and Cloudflare Workers root) | Serve the same shared runtime static files staged in `_site` (`index.html`, `manifest.webmanifest`, `sw.js`, `_headers`, `styles/`, `icons/`, `src/`, `vendor/`). GitHub Pages serves under `/smarter-eat/` and relies on meta CSP; Cloudflare Workers serves at the default `workers.dev` root and applies `_headers`. | `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`, `scripts/stage-site.mjs`, `wrangler.jsonc`, `_headers`; `index.html` relative URLs. |

Scope statement:

- In scope: the entire browser-side application, its stored data model, its service worker, its build-free static asset layout, and repository CI/CD configuration.
- Out of scope: server-side backend, user accounts, authentication, multi-user data, cloud sync, offline AI inference, and production bundlers. The repository contains no server application code, no authentication client/service, and `package.json` declares no runtime dependencies.

Context diagram:

```mermaid
flowchart LR
    User["User in browser"]
    App["smarterEat PWA"]
    AI["OpenAI-compatible inference provider"]
    Host["Static file hosts (GitHub Pages / Cloudflare Workers)"]

    User -->|"uses German UI"| App
    Host -->|"serves static runtime files"| User
    App -->|"HTTP(S) POST (default HTTPS) baseUrl/chat/completions with bearer token"| AI
    AI -->|"JSON content clarification or proposal"| App
```

Evidence: `index.html`, `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`, `wrangler.jsonc`, `_headers`, `scripts/stage-site.mjs`, `src/smarter-eat/app-shell/boundary/app-shell.js`, `src/smarter-eat/chat-nutrition/boundary/inference-client.js`, `src/smarter-eat/inference-settings/entity/inference-config.js`.

### 3.2 Technical Context

| Channel / interface | Protocol / mechanism | Data exchanged | Evidence |
| --- | --- | --- | --- |
| Browser shell to application | ES module import from `index.html` | Static JS/CSS assets, HTML root `#app` | `index.html`; `src/smarter-eat/app-shell/boundary/app-shell.js#bootstrap`. |
| Application to local database | PGlite in-process API, SQL with parameter arrays | Schema migrations and CRUD for profile, config, days, entries, chat, proposals | `src/smarter-eat/local-store/boundary/local-database.js#createLocalDatabase`; `src/smarter-eat/local-store/boundary/migrations.js`. |
| Application to browser persistence | IndexedDB via PGlite `idb://smarter-eat` | All local application data including inference configuration | `app-shell.js#startApp`; `local-database.js`; `pglite-loader.js`. |
| Application to inference provider | HTTP(S) `POST` (default endpoint uses HTTPS) with `Content-Type: application/json`, `Authorization: Bearer <token>`, 30 s timeout | Request: `{ model, messages, stream: false }`; response: `choices[0].message.content` string parsed as JSON | `inference-client.js#sendChatCompletion`; `chat-conversation.js#sendMessage`; `inference-config.js#normalizeBaseUrl` accepts `http:` or `https:`. |
| Application to browser service worker | Service Worker registration at scope `./`; `fetch` interception for same-origin GETs | Precached app shell and vendored PGlite assets | `pwa-registration.js#registerServiceWorker`; `sw.js`. |
| Browser to user | DOM rendering with `textContent`; `online`/`offline` status; PWA manifest | German UI, status badges, forms, chat/proposal/review views | `app-shell.js`; `pwa-registration.js#setupOnlineIndicator`; boundary modules. |

## 4. Solution Strategy

- **Architecture style:** a browser-only modular monolith organized into six business components under `src/smarter-eat/`: four domain components with Boundary-Control-Entity layers (`profile`, `inference-settings`, `daily-log`, `chat-nutrition`) and two boundary-only components (`app-shell`, `local-store`). `app-shell` is the composition root; `local-store` is shared persistence infrastructure (`app-shell.js#startApp`, directory layout under `src/smarter-eat/`).
- **Build and delivery:** no build step; static HTML/CSS/ES modules deployed directly from one shared runtime-only `_site` staged by `scripts/stage-site.mjs` (`npm run stage:site`) to GitHub Pages and Cloudflare Workers (`wrangler.jsonc` assets-only Worker on `workers.dev`, `_headers` security/cache rules on Cloudflare). PGlite browser assets are vendored locally to avoid runtime CDN use (`index.html`, `vendor/pglite/VERSION.txt`, `pglite-loader.js`, `scripts/stage-site.mjs`, `wrangler.jsonc`, `_headers`).
- **Persistence:** a single `LocalDatabase` adapter wraps PGlite, exposes `query`, `one`, `many`, `transaction`, `close`, routes queries to an active transaction executor, and runs idempotent migrations on startup (`local-database.js`, `migrations.js#runMigrations`).
- **Domain invariants:** entity classes validate inputs and compute derived values (`Profile`, `GoalOffset`, `ProfileSnapshot`, `Day`, `FoodEntry`, `MovementEntry`, `TrafficLight`, `InferenceConfig`, `ProposalItem`, etc.). Boundaries translate typed error codes into German messages; controls orchestrate and persist.
- **Historical stability:** the `day` table stores a profile snapshot and goal offset per date; Today refreshes its snapshot from the current profile, while past snapshots are only created and never refreshed (`migrations.js` `day` table; `day-log.js#refreshTodaySnapshot`, `#createPastDaySnapshot`).
- **AI integration:** OpenAI-compatible chat completions with a strict JSON response schema (`clarification` or `proposal`) validated in `response-parser.js`; failed turns remain persisted with an error kind/status, and manual fallback/retry are explicit user actions (`chat-conversation.js`, `response-parser.js`, `inference-client.js`).
- **Offline and security tactics:** cache-first service worker for same-origin GETs with explicit `CACHE_VERSION`; CSP meta; additive Cloudflare HTTP security headers and `Cache-Control: no-cache` for entry files/service worker in `_headers` (not precached); ESLint prohibitions on unsafe DOM and eval; parameterized SQL only (`sw.js`, `index.html`, `_headers`, `eslint.config.js`, `day-log.js#ENTRY_SQL`, `migrations.js`).
- **Quality tactics:** automated lint, duplication check, Vitest unit tests with line coverage threshold, Playwright Chromium e2e tests, production dependency audit, shared staging script, gated deploy workflows, CodeQL, and Dependabot (`.github/workflows/ci.yml`, `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`, `.github/workflows/codeql.yml`, `.github/dependabot.yml`, `scripts/stage-site.mjs`, `package.json#scripts`, `tests/vitest.config.js`, `tests/playwright.config.js`).

## 5. Building Block View

### 5.1 Whitebox Overall System

```mermaid
flowchart TB
    Shell["BB-1 app-shell (boundary)"]
    Store["BB-2 local-store (boundary)"]
    Profile["BB-3 profile (BCE)"]
    Settings["BB-4 inference-settings (BCE)"]
    DailyLog["BB-5 daily-log (BCE)"]
    Chat["BB-6 chat-nutrition (BCE)"]
    PGlite["Vendored PGlite (vendor/pglite)"]
    Provider["Inference provider endpoint"]

    Shell --> Store
    Shell --> Profile
    Shell --> Settings
    Shell --> DailyLog
    Shell --> Chat
    Store --> PGlite
    Profile --> Store
    Settings --> Store
    DailyLog --> Store
    Chat --> Store
    DailyLog --> Profile
    Chat --> Settings
    Chat --> DailyLog
    Chat --> Provider
```

Evidence: imports in `src/smarter-eat/app-shell/boundary/app-shell.js`; `src/smarter-eat/local-store/boundary/pglite-loader.js`; `src/smarter-eat/daily-log/control/day-log.js`; `src/smarter-eat/chat-nutrition/control/chat-conversation.js`; `src/smarter-eat/chat-nutrition/boundary/inference-client.js`.

| ID | Building block | Path evidence | Responsibilities | Interfaces (key symbols) |
| --- | --- | --- | --- | --- |
| BB-1 | `app-shell` (boundary only) | `src/smarter-eat/app-shell/boundary/app-shell.js`, `pwa-registration.js` | Bootstraps PGlite database, constructs controls, owns top-level in-page routes Today/History/Profile/Settings, mounts/destroys views, registers service worker, shows online status and startup errors. | `startApp`, `bootstrap`; `setupOnlineIndicator`, `registerServiceWorker`. |
| BB-2 | `local-store` (boundary only) | `src/smarter-eat/local-store/boundary/pglite-loader.js`, `local-database.js`, `migrations.js` | Loads vendored PGlite, wraps query APIs and transactions, runs versioned schema migrations on startup. | `loadPGliteClass`, `createPGlite`; `createLocalDatabase` returning `query`, `one`, `many`, `transaction`, `close`; `runMigrations`, `MIGRATIONS`, `SCHEMA_VERSION`. |
| BB-3 | `profile` (boundary/control/entity) | `src/smarter-eat/profile/{boundary/profile-form.js,control/profile-management.js,entity/*.js}` | Profile setup/edit form, profile persistence (`id=1`), validation, Mifflin-St Jeor resting energy, signed goal offset, profile snapshot value object. | `mountProfileForm`; `createProfileManagement` (`getProfile`, `getCurrentProfile`, `saveProfile`, `getProfileSnapshot`); entities `Profile`, `GoalOffset`, `ProfileSnapshot`, `Sex`. |
| BB-4 | `inference-settings` (boundary/control/entity) | `src/smarter-eat/inference-settings/{boundary/inference-settings-form.js,control/provider-configuration.js,entity/inference-config.js}` | Local base URL/token/model form, token preservation/clear behavior, normalization, configured status, chat completions URL. | `mountInferenceSettingsForm`; `createProviderConfiguration` (`getConfiguration`, `getForDisplay`, `saveConfiguration`, `isConfigured`); `InferenceConfig`, `DEFAULT_BASE_URL`. |
| BB-5 | `daily-log` (boundary/control/entity) | `src/smarter-eat/daily-log/{boundary/*.js,control/*.js,entity/*.js}` | Day persistence and snapshots, food/movement CRUD, totals/budget/traffic light, local date handling, Today/History/Day views and shared entry form. | `createDayLog` (`getToday`, `getDay`, `listHistory`, entry add/update/delete, `addEntries`); `mountTodayView`, `mountHistoryView`, `mountDayView`, `createEntryForm`, `renderDayMetrics`; `Day`, `FoodEntry`, `MovementEntry`, `TrafficLight`; date helpers `toLocalDateKey`, `isValidDateKey`, `compareDateKeys`, `formatGermanDate`. |
| BB-6 | `chat-nutrition` (boundary/control/entity) | `src/smarter-eat/chat-nutrition/{boundary/*.js,control/*.js,entity/*.js}` | Today-only AI chat lifecycle, prompt construction, response validation, inference HTTP adapter, proposal review/confirm/discard, retry/dismiss/manual fallback. | `mountChatView`, `createManualFallbackForm`, `createInferenceClient`; `createChatConversation` (`loadState`, `sendMessage`, `retryTurn`, `dismissTurn`, `saveManualFallback`, `addManualTodayEntry`, `confirmProposal`, `discardProposal`); `buildMessages`; `parseModelContent`; entities `ChatMessage`, `ChatTurn`, `FoodProposal`, `ProposalItem`, `InferenceError`. |

Dependency rules observed in code:

- Boundaries call their own component controls; `app-shell` composes all components and injects dependencies (`app-shell.js#startApp`).
- `daily-log` control depends on `profile-management` control (`getCurrentProfile`) and on `profile` entities `ProfileSnapshot`/`GoalOffset` (`day-log.js`, `day.js`).
- `chat-nutrition` control depends on `inference-settings` control, `daily-log` control, and the `local-date` helper; it receives the inference client boundary as an injected dependency from `app-shell` (`chat-conversation.js`, `app-shell.js`).
- `local-store` is used by all controls via the injected database adapter; it has no dependency on domain components (`local-database.js`, `migrations.js`).
- No entity imports boundary modules; no component depends on `app-shell` (imports inspected under `src/smarter-eat/**`).

### 5.2 `local-store` (BB-2) — Level 2

| Sub-block | Responsibility | Evidence |
| --- | --- | --- |
| `pglite-loader` | Resolves `vendor/pglite/index.js` relative to `import.meta.url`, caches the imported `PGlite` class, exposes `createPGlite`. | `src/smarter-eat/local-store/boundary/pglite-loader.js#loadPGliteClass`, `#createPGlite`. |
| `local-database` | Constructs PGlite, waits for readiness, creates `query`/`one`/`many` executor wrapper, supports nested transaction reuse through `activeTransactionExecutor`, closes DB on migration failure, runs migrations before returning. | `src/smarter-eat/local-store/boundary/local-database.js#createLocalDatabase`. |
| `migrations` | Defines `SCHEMA_VERSION = 1` and `MIGRATION_1_STATEMENTS`; creates ten tables plus indexes and seeds `inference_config` row `id=1`; skips already applied versions and records versions in `schema_migration`. | `src/smarter-eat/local-store/boundary/migrations.js#MIGRATION_1_STATEMENTS`, `#runMigrations`. |

Schema v1 tables (`migrations.js`): `schema_migration`, `profile`, `inference_config`, `day`, `food_entry`, `movement_entry`, `chat_message`, `chat_turn`, `food_proposal`, `proposal_item`.

### 5.3 Domain Components — Level 2 Highlights

- **`profile`**: `Profile` validates sex/age/height/weight/goal offset and computes `restingEnergyKcal()` via `Math.round(10 * weightKg + 6.25 * heightCm - 5 * ageYears + (sex === 'male' ? 5 : -161))` and `snapshot()` (`profile.js`). `GoalOffset` validates integer range −5000..5000 and preserves `0`; `ProfileSnapshot` freezes snapshot values (`goal-offset.js`, `profile-snapshot.js`).
- **`inference-settings`**: `InferenceConfig` normalizes base URL (HTTP/HTTPS only, trailing slashes removed, max 2048), model, and token; `isConfigured()` requires non-empty URL, token, and model; `chatCompletionsUrl()` appends `/chat/completions` (`inference-config.js`). `provider-configuration` seeds row if absent, preserves stored token when blank, clears on explicit flag, and requires a non-empty model (`provider-configuration.js`).
- **`daily-log`**: `Day` computes intake, movement, expenditure = snapshot resting energy + movement, effective budget = expenditure + (goal offset ?? 0), remaining = budget − intake, and traffic light (`day.js`). `TrafficLight.classify` returns red when remaining < 0, green when `5 * remaining >= effectiveBudget`, otherwise yellow (`traffic-light.js`). `day-log` refreshes today's snapshot on `getToday` and entry mutations, creates past snapshots only when missing, rejects future dates, lists past days with entries only, and supports `addEntries` inside a supplied transaction executor (`day-log.js`).
- **`chat-nutrition`**: `response-parser` accepts JSON (optionally fenced) and validates `kind`, `message`, and item constraints (`response-parser.js`). `inference-client` checks online/configured state, sends POST with 30 s abort timeout, and maps errors to `InferenceError` kinds (`inference-client.js`). `chat-conversation` persists user message + pending turn before calling inference, stores assistant/proposal results transactionally, marks failed turns with error kind/status, excludes non-latest turns from retry/dismiss/manual fallback, and enforces proposal pending-state checks on confirmation (`chat-conversation.js`).

## 6. Runtime View

| Scenario | Trigger | Participating building blocks | Key outcome | Evidence |
| --- | --- | --- | --- | --- |
| SCN-1 | Application startup and first-time profile setup | BB-1 app-shell, BB-2 local-store, BB-3 profile, BB-5 daily-log | Database initialized and migrated; without profile a setup gate appears; saving profile routes back to Today. | `app-shell.js#startApp`, `local-database.js#createLocalDatabase`, `profile-form.js#mountProfileForm`, `today-view.js#mountTodayView`. |
| SCN-2 | Today view load/refresh and entry edit/delete | BB-1 app-shell, BB-5 daily-log, BB-2 local-store | Today snapshot refreshed from current profile; entries loaded; edits/deletes persist transactionally and re-render metrics. | `today-view.js#refreshDay`, `day-log.js#getToday`, `#updateFoodEntry`, `#deleteFoodEntry`, `entry-form.js`. |
| SCN-3 | Send chat message and receive clarification/proposal | BB-6 chat-nutrition, BB-4 inference-settings, BB-5 daily-log, BB-2 local-store, external provider | User message + pending turn persisted; request sent with system prompt and up to last 20 messages; response stored; proposal requires later review. | `chat-view.js#chatForm submit`, `chat-conversation.js#sendMessage`, `prompt.js#buildMessages`, `inference-client.js`, `response-parser.js`. |
| SCN-4 | Confirm or discard an AI proposal | BB-6 chat-nutrition, BB-5 daily-log, BB-2 local-store | Pending proposal items replaced by reviewed items; confirmation atomically inserts entries as `source='ai'` on turn target date and marks proposal confirmed; resolved proposals rejected. | `chat-view.js#renderProposals`, `chat-conversation.js#confirmProposal`, `#discardProposal`, `day-log.js#addEntries`. |
| SCN-5 | AI failure, retry, manual fallback, or dismiss | BB-6 chat-nutrition, BB-5 daily-log, BB-2 local-store | Failed turn persists error kind/status; UI shows German error, Retry, and manual form; manual save adds one entry and marks turn manual; dismiss marks turn dismissed; the latest failed or dismissed turn can be retried; no automatic retry. | `chat-conversation.js#sendMessage` catch, `#retryTurn`, `#dismissTurn`, `#saveManualFallback`, `#addManualTodayEntry`; `chat-view.js#renderFailureAndUnavailable`. |
| SCN-6 | Browse history/open past day and backfill | BB-1 app-shell, BB-5 daily-log, BB-2 local-store, BB-3 profile | History lists stored past days with entries; selected past date opens day view; first entry creates snapshot from current profile; future dates rejected. | `history-view.js#mountHistoryView`, `day-view.js#mountDayView`, `day-log.js#listHistory`, `#getDay`, `#ensureDayForEntry`. |
| SCN-7 | PWA install/offline load | BB-1 app-shell, service worker (`sw.js`), browser cache/IndexedDB | Service worker precaches runtime URLs, activates and claims clients; same-origin GETs are served cache-first with navigation fallback; AI POST and cross-origin requests bypass cache. | `pwa-registration.js#registerServiceWorker`, `sw.js` install/activate/fetch handlers. |

### 6.1 SCN-1 — Startup and profile gate

```mermaid
sequenceDiagram
    participant U as User
    participant Page as index.html
    participant Shell as app-shell
    participant Store as local-store
    participant DB as PGlite IndexedDB
    participant Prof as profile
    participant Day as daily-log
    U->>Page: open app
    Page->>Shell: import app-shell.js, startApp
    Shell->>Store: loadPGliteClass and createLocalDatabase
    Store->>DB: open idb://smarter-eat, waitReady
    Store->>DB: runMigrations version 1 if not applied
    Shell->>Prof: createProfileManagement and others
    Shell->>Day: switchRoute today, mountTodayView
    Day->>Prof: getToday -> getCurrentProfile
    Prof-->>Day: PROFILE_REQUIRED when absent
    Day-->>U: render profile setup gate
    U->>Prof: submit valid profile form
    Prof->>DB: upsert profile id 1
    Shell->>Day: onSaved routes Today, getToday
    Day->>DB: refresh today snapshot and load entries
    Day-->>U: render Today view
```

Evidence: `index.html`, `src/smarter-eat/app-shell/boundary/app-shell.js#startApp`, `src/smarter-eat/local-store/boundary/local-database.js`, `migrations.js#runMigrations`, `profile-form.js`, `today-view.js#refreshDay`, `day-log.js#getToday`.

### 6.2 SCN-3 — Chat message, inference, and proposal storage

```mermaid
sequenceDiagram
    participant U as User
    participant Chat as chat-view
    participant Conv as chat-conversation
    participant Cfg as provider-configuration
    participant DB as PGlite
    participant Client as inference-client
    participant AI as Provider endpoint
    U->>Chat: enter German message and send
    Chat->>Conv: sendMessage text, isOnline
    Conv->>Cfg: getConfiguration
    Conv->>DB: validate latest turn, insert user message and pending turn
    Conv->>DB: load up to 20 messages
    Conv->>Conv: buildMessages with system prompt
    Conv->>Client: sendChatCompletion config, messages
    Client->>AI: POST baseUrl/chat/completions Bearer token JSON
    AI-->>Client: choices[0].message.content
    Client-->>Conv: content string
    Conv->>Conv: parse and validate JSON schema
    alt valid response
      Conv->>DB: transaction store assistant message, turn answered, optional proposal and items
    else inference or validation error
      Conv->>DB: mark turn failed with error kind and status
    end
    Conv-->>Chat: loadState
    Chat-->>U: render messages, proposal review, or failure controls
```

Evidence: `chat-view.js`, `chat-conversation.js#sendMessage`, `prompt.js#buildMessages`, `inference-client.js#sendChatCompletion`, `response-parser.js#parseModelContent`, `migrations.js` tables `chat_message`, `chat_turn`, `food_proposal`, `proposal_item`.

### 6.3 SCN-4 — Proposal confirmation

```mermaid
sequenceDiagram
    participant U as User
    participant Chat as chat-view
    participant Conv as chat-conversation
    participant DB as PGlite
    participant Day as daily-log
    U->>Chat: edit items and confirm
    Chat->>Conv: confirmProposal proposalId, items
    Conv->>Conv: validate 1..50 items via ProposalItem
    Conv->>DB: transaction begin
    Conv->>DB: select proposal joined with turn target date
    alt proposal already resolved
      Conv-->>Chat: PROPOSAL_ALREADY_RESOLVED
    else pending
      Conv->>DB: delete and reinsert proposal_item rows
      Conv->>Day: addEntries target_date, items, source ai, executor tx
      Day->>DB: ensure day snapshot and insert entries using tx
      Conv->>DB: update food_proposal status confirmed if pending
      Conv-->>Chat: state
      Chat->>Chat: notifyDayChanged()
    end
```

Evidence: `chat-view.js#renderProposals` confirm handler, `chat-conversation.js#confirmProposal`, `day-log.js#addEntries`, `local-database.js#transaction`.

### 6.4 SCN-5 — Failure fallback lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending: sendMessage creates turn and user message
    pending --> answered: valid clarification or proposal stored
    pending --> failed: offline network http timeout or invalid response
    failed --> pending: retryTurn on latest failed or dismissed turn
    failed --> manual: saveManualFallback adds entry and marks turn
    failed --> dismissed: dismissTurn on latest failed turn
    dismissed --> pending: retryTurn on latest dismissed turn
    pending --> failed: retry attempt fails
    answered --> [*]
    manual --> [*]
```

Evidence: `chat-conversation.js#sendMessage`, `#retryTurn`, `#dismissTurn`, `#saveManualFallback`, `#markTurnFailed`, `migrations.js` `chat_turn.status` and `error_kind` checks. The repository provides no automatic retry or background queue path.

### 6.5 SCN-7 — Service worker and offline shell

```mermaid
sequenceDiagram
    participant U as User
    participant App as app-shell
    participant SW as sw.js
    participant Cache as Browser Cache
    App->>SW: register ./sw.js scope ./
    SW->>Cache: install open cache and addAll PRECACHE_URLS
    SW->>SW: skipWaiting
    SW->>Cache: activate delete old smarter-eat-shell caches and clients.claim
    U->>SW: same-origin GET request
    alt navigation request
      SW->>Cache: match ./index.html else network
    else non-navigation same-origin GET
      SW->>Cache: match request else network
    else non-GET, cross-origin, or chat/completions
      SW-->>U: not intercepted
    end
```

Evidence: `src/smarter-eat/app-shell/boundary/pwa-registration.js#registerServiceWorker`, `sw.js`.

## 7. Deployment View

The repository contains no container, Compose, Kubernetes, Helm, or cloud infrastructure-as-code definitions. Production deployment is defined by two GitHub Actions workflows that share one deterministic staging script (`scripts/stage-site.mjs`, `npm run stage:site`) producing a runtime-only `_site` directory. `_site` is published both to GitHub Pages under `/smarter-eat/` and as an assets-only Cloudflare Worker `smarter-eat` (`wrangler.jsonc`, default `workers.dev` root, no custom Worker handler, no bindings/routes). All application execution occurs in the user's browser; there is no server-side runtime process to deploy.

```mermaid
flowchart LR
    Repo["Repository runtime files + _headers"]
    CI["GitHub Actions ci.yml / pages.yml / cloudflare.yml"]
    Site["_site staged by scripts/stage-site.mjs"]
    Pages["GitHub Pages (subpath /smarter-eat/)"]
    Workers["Cloudflare Workers smarter-eat (workers.dev root, _headers)"]
    Browser["User browser: PWA page and service worker"]
    IDB["Origin-scoped IndexedDB via PGlite idb://smarter-eat"]
    AI["Configured inference endpoint"]

    Repo --> CI
    CI -->|"npm run check must pass; npm run stage:site"| Site
    Site -->|"deploy-pages"| Pages
    Site -->|"wrangler deploy (cloudflare/wrangler-action)"| Workers
    Pages -->|"static files over HTTPS"| Browser
    Workers -->|"static files + HTTP headers over HTTPS"| Browser
    Browser -->|"local SQL persistence per origin"| IDB
    Browser -->|"POST baseUrl/chat/completions"| AI
```

Evidence: `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`, `.github/workflows/ci.yml`, `scripts/stage-site.mjs`, `wrangler.jsonc`, `_headers`, `package.json`, `sw.js`, `src/smarter-eat/app-shell/boundary/app-shell.js`, `src/smarter-eat/local-store/boundary/local-database.js`.

| Deployment element | Description | Evidence |
| --- | --- | --- |
| Shared staging script | `scripts/stage-site.mjs` (Node built-ins only) validates required entries (`index.html`, `manifest.webmanifest`, `sw.js`, `_headers`, `styles/`, `icons/`, `src/`, `vendor/`), copies to a temporary directory, then cleanly replaces `_site`; stale files are removed and missing required inputs fail non-zero without leaving a partial site. | `scripts/stage-site.mjs`, `package.json#scripts` (`stage:site`). |
| Static runtime artifact | `_site` contains only `index.html`, `manifest.webmanifest`, `sw.js`, `_headers`, `styles/`, `icons/`, `src/`, `vendor/`; tests, docs, tooling, package files, workflows, and `wrangler.jsonc` are excluded. `_headers` is not precached by `sw.js`. | `scripts/stage-site.mjs`, `sw.js` `PRECACHE_URLS`. |
| CI verification job | Node 22, `npm ci`, install Playwright Chromium, `npm run check`, production dependency audit; triggered on push and pull request. | `.github/workflows/ci.yml`. |
| Pages workflow | Triggered on push to `main` or manual dispatch; `contents: read`, `pages: write`, `id-token: write`; runs checks, stages via `npm run stage:site`, uploads artifact, deploys with `actions/deploy-pages@v5`; serves `/smarter-eat/` with meta CSP only (`_headers` ignored by Pages). | `.github/workflows/pages.yml`. |
| Cloudflare Workers workflow | Triggered on push to `main` or manual `workflow_dispatch`; `contents: read` only; concurrency group `cloudflare`; Node 22, `npm ci`, Playwright Chromium, `npm run check`, `npm run stage:site`, then `cloudflare/wrangler-action@v3` with `command: deploy`, `packageManager: npm`, `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` secrets and no `wranglerVersion` (uses exact-pinned devDependency). | `.github/workflows/cloudflare.yml`. |
| Cloudflare configuration and headers | `wrangler.jsonc` is strict JSON defining assets-only Worker `smarter-eat`, `assets.directory: "./_site"`, `compatibility_date: "2026-12-29"`, `workers_dev: true`, `html_handling: "none"`, `not_found_handling: "single-page-application"`, with no `main`, bindings, or routes. `_headers` adds global security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, HTTP CSP `frame-ancestors 'none'`, `Permissions-Policy`) and `Cache-Control: no-cache` for `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js`. | `wrangler.jsonc`, `_headers`. |
| Local Cloudflare tooling | Exact-pinned `wrangler` devDependency (`4.x`, >= 4.34.0); `npm run preview:cloudflare` stages `_site` and runs `wrangler dev` without credentials; `npm run deploy:cloudflare` stages and deploys with operator-provided credentials; `.wrangler/` and `.dev.vars` are git-ignored. | `package.json`, `scripts/stage-site.mjs`, `.gitignore`. |
| CodeQL / Dependabot | CodeQL analyzes JavaScript/TypeScript on push, pull request, and weekly schedule; Dependabot checks npm and GitHub Actions weekly. | `.github/workflows/codeql.yml`, `.github/dependabot.yml`. |
| Browser runtime | Loads static app, registers service worker at scope `./`, runs PGlite WASM, stores data in IndexedDB `idb://smarter-eat`; local data is origin-scoped per hosting target. | `pwa-registration.js`, `pglite-loader.js`, `app-shell.js`. |
| Local static test server | Test-only Node server serves runtime prefixes under `/smarter-eat/` with MIME types and `Service-Worker-Allowed` header for `sw.js`. | `tests/static-server.mjs`; `tests/playwright.config.js`. |

Configuration sources and operational endpoints:

- Runtime configuration for AI is stored in `inference_config` row `id=1` and edited in the Settings view; the schema seeds `base_url` to `https://router.huggingface.co/v1` with empty token/model (`migrations.js`, `inference-settings-form.js`). No environment variables are used by the browser runtime.
- Cloudflare deployment credentials are GitHub repository/environment secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` referenced only in `.github/workflows/cloudflare.yml`; local deploy uses the same names from the operator's environment. Secrets are never printed or embedded in files/URLs.
- Production URLs: GitHub Pages `https://<user>.github.io/smarter-eat/` (subpath) and Cloudflare Workers `https://smarter-eat.<subdomain>.workers.dev/` (root origin, no custom domain/route). Rollback is a redeploy of a previous commit via either workflow or a Wrangler version rollback (`wrangler rollback`), with local browser data preserved per origin.
- Production port, probes, metrics, and health endpoints: Not evidenced in the repository. Static hosting has no application server health endpoint. Test server defaults to port `4173` (`tests/playwright.config.js`); README's local example uses port `8080` but that is documentation, not a deployment manifest.

## 8. Crosscutting Concepts

| Concept | Approach implemented | Evidence | Affected building blocks |
| --- | --- | --- | --- |
| Security: XSS and CSP | UI rendered with `textContent` and DOM nodes; ESLint forbids `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`; CSP meta restricts sources and allows `'wasm-unsafe-eval'` for PGlite. Cloudflare adds defense-in-depth HTTP headers from `_headers` (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Permissions-Policy`); meta CSP remains unchanged and Pages relies on it alone. | `eslint.config.js`, `index.html`, `_headers`, all `**/boundary/*.js`. | All boundary views; static hosting. |
| Security: SQL injection prevention | Runtime SQL strings are static constants or inline literals; values are passed as parameter arrays through `LocalDatabase`; PGlite schema DDL is static in `migrations.js`. | `local-database.js`, `migrations.js`, `day-log.js#ENTRY_SQL`, `profile-management.js`, `provider-configuration.js`, `chat-conversation.js`. | local-store and all persisting controls. |
| Security: secret handling | Inference token stored in PGlite `inference_config.api_token`; Settings renders token as password input and never prefills it; blank token preserves stored token; explicit clear action sets it empty; token sent only as `Authorization: Bearer`. Cloudflare deploy credentials come only from GitHub secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; workflow has `contents: read` only and never echoes or hardcodes credentials. | `inference-settings-form.js`, `provider-configuration.js`, `inference-client.js`, `migrations.js`, `.github/workflows/cloudflare.yml`. | inference-settings, chat-nutrition; deployment. |
| Security: external traffic restriction | `connect-src 'self' https: http:` permits any HTTP(S) origin at the CSP level, while application code calls only the configured inference endpoint; no other network client exists in `src/`; service worker lets non-GET, cross-origin, and `/chat/completions` requests pass through. | `index.html`, `sw.js`, `inference-client.js`, `inference-config.js#normalizeBaseUrl` (accepts `http:` or `https:`); absence of other fetch usage in `src/`. | app-shell, chat-nutrition. |
| Persistence and transactions | Single adapter wraps PGlite; `transaction` uses `raw.transaction` and exposes an active executor to nested calls; `query`/`one`/`many` route to that executor when active. | `src/smarter-eat/local-store/boundary/local-database.js#createLocalDatabase`. | All controls using persistence. |
| Schema evolution | Versioned migration array with `schema_migration` version tracking; each migration runs in a transaction and skips existing version rows. | `migrations.js#runMigrations`, `SCHEMA_VERSION`. | local-store. |
| Validation and error mapping | Entities and controls throw errors carrying `code`; boundary modules map codes to German messages; `InferenceError` carries `kind`, `status`, and code for provider failures. | `profile.js`, `goal-offset.js`, `food-entry.js`, `inference-error.js`, `profile-form.js#profileErrorMessage`, `entry-form.js#entryErrorMessage`, `manual-fallback-form.js#chatErrorMessage`. | profile, daily-log, inference-settings, chat-nutrition. |
| Date and time semantics | Local calendar date derived from `Date` local fields as `YYYY-MM-DD`; strict date-key round-trip validation; future dates rejected by day-log; past snapshots fixed. | `src/smarter-eat/daily-log/control/local-date.js#toLocalDateKey`, `entity/day.js#isValidDateKey`, `day-log.js#validateDateKey`. | daily-log (and chat target date via `toLocalDateKey`). |
| UI lifecycle and composition | Views return controllers with `destroy()`; app-shell replaces view host children and calls destroy; chat view listens to `online`/`offline`/`smarter-eat:config-changed` and cleans them up. | `app-shell.js#switchRoute`, `today-view.js`, `history-view.js`, `day-view.js`, `chat-view.js#destroy`. | app-shell, all view boundaries. |
| Offline/PWA behavior | Service worker precaches a fixed runtime URL list, cache-first for same-origin GETs, navigation fallback to `index.html`; explicit `CACHE_VERSION` (`'v8'` / `smarter-eat-shell-v8`); online status indicator. `_headers` is not precached and `PRECACHE_URLS` excludes it; Cloudflare `html_handling: "none"` serves `/index.html` without redirect for `cache.addAll('./index.html')`. `_headers` `Cache-Control: no-cache` for `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js` complements HTTP revalidation but does not replace `CACHE_VERSION` bumps. | `sw.js`, `pwa-registration.js`, `_headers`, `wrangler.jsonc`, `README.md` cache policy (documented expectation). | app-shell, static runtime. |
| Accessibility conventions | Semantic headings/labels, `role="status"`/`role="alert"`, `aria-live` chat messages, traffic light text labels in addition to color, German control labels. | `today-view.js`, `entry-form.js`, `chat-view.js`, `profile-form.js`, `inference-settings-form.js`, `history-view.js`. | All boundary views. |
| Logging and observability | No application logging/metrics client is present in production source; user-facing status/error elements provide in-UI feedback only. | Absence of console/logger usage in `src/`; status elements in `app-shell.js`, `profile-form.js`, `chat-view.js`. | Not applicable beyond UI feedback. |
| Quality gates and testing | ESLint flat config, jscpd threshold 5 in `src/`, Vitest node unit tests with V8 coverage threshold lines 80 for control/entity modules, Playwright Chromium e2e against `/smarter-eat/`, npm audit high-level, shared `npm run stage:site` staging, both deployment workflows gated on `npm run check`, CodeQL, Dependabot. | `eslint.config.js`, `.jscpd.json`, `tests/vitest.config.js`, `tests/playwright.config.js`, `package.json#scripts`, `scripts/stage-site.mjs`, `.github/**`. | Repository-wide. |
| Dual static hosting and headers | Same runtime-only `_site` artifact deploys to GitHub Pages (`/smarter-eat/`) and assets-only Cloudflare Workers (`smarter-eat`, `workers.dev` root, `wrangler.jsonc`). `_headers` applies security headers and no-cache rules only on Cloudflare; GitHub Pages ignores it. Local IndexedDB/PGlite data is origin-scoped per target; backup export/import is the transfer path. | `scripts/stage-site.mjs`, `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`, `wrangler.jsonc`, `_headers`, `README.md`. | Deployment/operations. |

## 9. Architecture Decisions

The repository contains no ADR directory or numbered decision records. The decisions below are reconstructed from production code/configuration; rationale is recorded only where noted, otherwise it is not evidenced.

| ID | Decision | Status | Evidence | Consequences / rationale record |
| --- | --- | --- | --- | --- |
| ADR-1 | Deliver the app as hand-authored static HTML/CSS/ES modules with no production build and vendored PGlite assets. | Reconstructed from code | `index.html`, `package.json` (no build script, no runtime deps), `vendor/pglite/VERSION.txt`, `pglite-loader.js`. | Simplifies hosting on static platforms and avoids runtime CDN; changing assets requires manual precache updates. Rationale beyond handoff documentation is not recorded in an ADR. |
| ADR-2 | Organize code as six business components under `src/smarter-eat/` (four domain BCE components plus boundary-only `app-shell` and `local-store`), with `app-shell` as composition root and `local-store` as shared persistence boundary. | Reconstructed from code and `AGENT.md` convention | Directory tree under `src/smarter-eat/`; imports in `app-shell.js`; `AGENT.md` lists BCE convention. | Keeps domain formulas and UI separated; cross-component dependencies are explicit through constructor injection. No separate ADR rationale is recorded. |
| ADR-3 | Use a local PGlite/IndexedDB database with versioned migrations instead of a remote backend. | Reconstructed from code | `app-shell.js` dataDir `idb://smarter-eat`; `local-database.js`; `migrations.js`; `sw.js` offline caching. | Enables privacy and offline use; data is bound to one browser profile and has no sync/export path. Rationale in `docs/handoffs/smarter-eat-mvp/design.md` is treated as historical claim, not primary evidence. |
| ADR-4 | Integrate AI through an OpenAI-compatible `POST /chat/completions` client with configurable base URL/token/model and a default Hugging Face Router base URL. | Reconstructed from code | `inference-config.js#DEFAULT_BASE_URL`, `#chatCompletionsUrl`; `inference-client.js#sendChatCompletion`. | Decouples provider choice from app logic; token is stored locally. Rationale not recorded in an ADR. |
| ADR-5 | Require model output to be JSON `clarification` or `proposal`, validated before persistence, and require explicit user confirmation before saving proposal items. | Reconstructed from code | `prompt.js#buildSystemPrompt`; `response-parser.js#validateParsedObject`; `chat-conversation.js#confirmProposal`; `chat-view.js#renderProposals`. | Prevents unreviewed AI data from altering logs; invalid output maps to failed turn and fallback. Rationale not recorded in an ADR. |
| ADR-6 | Snapshot profile and goal offset per day; refresh Today snapshot from current profile but leave past day snapshots immutable. | Reconstructed from code | `day` table columns in `migrations.js`; `day-log.js#refreshTodaySnapshot` vs `#createPastDaySnapshot`; `Day.fromRow`. | Keeps historical budgets stable while allowing live movement/food edits. Rationale not recorded in an ADR. |
| ADR-7 | Route all persistence through one transaction-aware `LocalDatabase` adapter, with operations accepting an optional transaction executor. | Reconstructed from code | `local-database.js#transaction`; `day-log.js#runMutation`, `#addEntries`; `chat-conversation.js#confirmProposal`, `#saveManualFallback`. | Enables atomic multi-table operations; nested transactions reuse active executor. Rationale not recorded in an ADR. |
| ADR-8 | Use cache-first service worker with manual `CACHE_VERSION` bump and explicit `PRECACHE_URLS`. | Reconstructed from code | `sw.js`; `pwa-registration.js`. | Supports offline startup without build-time cache manifest; requires developer discipline on asset changes. Rationale recorded as comments in `sw.js` and `README.md`. |
| ADR-9 | Enforce input and rendering safety through CSP, ESLint DOM restrictions, parameterized SQL, and boundary-level error message maps. | Reconstructed from code | `index.html` CSP; `eslint.config.js`; SQL parameter arrays across controls; boundary `ERROR_MESSAGES` maps. | Reduces injection risk; messages are duplicated across boundary modules. Rationale not recorded in an ADR. |
| ADR-10 | Keep GitHub Pages and add an assets-only Cloudflare Workers target from the same runtime-only `_site`, staged by one shared Node script, with Cloudflare-specific `_headers`. | Reconstructed from config | `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`, `scripts/stage-site.mjs`, `wrangler.jsonc`, `_headers`, `package.json`. | Relative URLs serve both `/smarter-eat/` and `workers.dev` root; no Worker handler/backend/bundler; `_headers` applies only on Cloudflare; origin-scoped IndexedDB means local data is separate per host and transfers via backup export/import. Rationale not recorded in an ADR. |

## 10. Quality Requirements

### 10.1 Quality Tree

| Quality characteristic | Sub-goal | Evidence or gap |
| --- | --- | --- |
| Functional suitability | Accurate calorie budget and traffic-light calculations | Formula and threshold logic in `day.js`, `profile.js`, `traffic-light.js`; unit tests in `tests/unit/daily-log/day.test.js`, `tests/unit/profile/profile.test.js` corroborate behavior. |
| Security | Local-only data, CSP, XSS and SQL injection protection, Cloudflare defense-in-depth headers | Implemented in `index.html`, `_headers`, `eslint.config.js`, `local-database.js`, parameterized SQL; workflow secrets only from GitHub secrets; e2e security/offline tests exist under `tests/e2e/`. |
| Reliability | Transactional multi-step saves and idempotent migrations | `local-database.js`, `migrations.js`, `chat-conversation.js`; tests in `tests/unit/local-store/local-database.test.js` and `tests/e2e/data-integrity.spec.js`. |
| Usability / accessibility | German UI, keyboard-friendly semantic controls, text-plus-color status | Boundary modules use labels/roles/text labels; `tests/e2e/accessibility.spec.js` and `tests/e2e/compatibility.spec.js` exist. |
| Performance | Responsive local startup and mutations | `tests/e2e/performance.spec.js` asserts startup, DB init, and mutation thresholds; production code has no explicit performance mechanism beyond async DB access. |
| Maintainability | BCE structure, lint/duplication/coverage gates, shared staging | `eslint.config.js`, `.jscpd.json`, `tests/vitest.config.js`, `.github/workflows/ci.yml`, `scripts/stage-site.mjs`, `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`. |
| Portability / offline | Dual static hosting (GitHub Pages subpath and Cloudflare Workers root) and offline app shell | Relative URLs in `index.html`, `manifest.webmanifest`, `sw.js`, `pwa-registration.js`; shared `_site` staging; `tests/static-server.mjs` serves under `/smarter-eat/`; `wrangler.jsonc` configures assets-only Worker. |
| Observability | Diagnostics in the field | Not evidenced in the repository beyond in-UI status/error messages; no logging or metrics client exists in `src/`. |

### 10.2 Quality Scenarios

| ID | Quality characteristic | Stimulus | Response | Measurable expectation | Evidence or gap |
| --- | --- | --- | --- | --- | --- |
| QS-1 | Privacy / security | User saves profile, entries, config, chat data, then inspects browser storage and network. | Data stored in PGlite/IndexedDB; only explicit chat call goes to configured endpoint with bearer token. | No analytics/CDN/backend clients in `src/`; token never rendered after save; token only in `inference_config`. | Production evidence: `inference-client.js`, `local-database.js`, `inference-settings-form.js`. Corroborating e2e: `tests/e2e/security.spec.js`. |
| QS-2 | Security | Malicious text such as HTML/script or SQL payloads is entered into profile, entry, or AI-derived items. | Text rendered via `textContent`; values bound as SQL parameters; validation accepts literal text where valid. | No script execution; stored values round-trip literally; schema remains intact. | Production evidence: `eslint.config.js`, boundary rendering, parameterized SQL. Corroborating tests: `tests/e2e/security.spec.js`, `tests/e2e/data-integrity.spec.js`. |
| QS-3 | Reliability / data integrity | Proposal confirmation is invoked twice or fails partway, or AI proposal items are edited. | Transaction validates pending status, inserts entries and marks proposal resolved atomically; second attempt rejected. | At most one confirmed set of entries per proposal; failed transaction leaves no partial entries/status. | Production evidence: `chat-conversation.js#confirmProposal`, `local-database.js#transaction`. Corroborating tests: `tests/unit/chat-nutrition/chat-conversation.test.js`, `tests/e2e/data-integrity.spec.js`. |
| QS-4 | Offline capability | App was loaded once online, service worker active, then browser is offline and page reloads. | Precached shell renders; local DB operations continue; AI shows offline unavailability and manual form; no queue. | Page and local data render offline; SW cache contains declared runtime URLs; non-GET/cross-origin requests bypass cache. | Production evidence: `sw.js`, `pwa-registration.js`. Corroborating tests: `tests/e2e/offline-pwa.spec.js`. |
| QS-5 | Performance | Cold cache page load and local entry mutation. | Async PGlite load/migration, then Today view or profile gate; local mutations re-render. | Test asserts startup < 5 s, DB init/migrations < 4 s, mutation/history refresh < 1 s, UI responsive during pending AI request. | Tests assert thresholds in `tests/e2e/performance.spec.js`; no production performance code beyond async operations. |
| QS-6 | Functional correctness | Profile and entries produce budget/traffic-light values. | Mifflin-St Jeor resting energy; budget = expenditure + goal offset; remaining = budget − intake; traffic thresholds by remaining. | Green when `5*remaining >= budget` and remaining >= 0; yellow when remaining >= 0 and below 20%; red when remaining < 0. | Production evidence: `profile.js`, `day.js`, `traffic-light.js`. Corroborating tests: `tests/unit/profile/profile.test.js`, `tests/unit/daily-log/day.test.js`. |
| QS-7 | Availability of AI failure handling | Provider returns network error, non-2xx, timeout, or malformed JSON. | User message preserved; turn marked failed with error kind/status; UI shows German error, Retry, and manual fallback; no auto-retry. | Failed turn persists; manual save adds one entry and closes fallback; retry does not duplicate user message. | Production evidence: `chat-conversation.js`, `inference-client.js`, `chat-view.js`. Corroborating tests: `tests/unit/chat-nutrition/inference-client.test.js`, `tests/e2e/chat-fallback.spec.js`. |
| QS-8 | Maintainability | Developer changes source or runtime assets, or adds a deployment target. | Lint, duplication, unit, e2e, and audit gates run in CI; schema versions are additive; cache version must be bumped for asset changes; deployment targets share `npm run stage:site` and gate on `npm run check`. | `npm run check` script exists and CI/deploy workflows invoke it on Node 22; coverage threshold lines 80 for control/entity; jscpd threshold 5; both `pages.yml` and `cloudflare.yml` use `npm run stage:site`; `wrangler` is exact-pinned. | Evidence: `package.json`, `.github/workflows/ci.yml`, `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`, `scripts/stage-site.mjs`, `tests/vitest.config.js`, `.jscpd.json`. Verification figures from handoff reports are claims, not independently re-measured here. |

## 11. Risks and Technical Debt

| ID | Risk / debt | Observed evidence | Impact | Suggested direction |
| --- | --- | --- | --- | --- |
| RISK-1 | No multi-tab coordination for a single PGlite/IndexedDB instance. | One PGlite instance created per page in `app-shell.js#startApp`; no cross-tab/leader coordination code; `README.md` records assumption A4. | Concurrent tabs could produce conflicting writes or storage contention. | Document and enforce single-tab usage, or add cross-tab coordination/worker leadership if multi-tab support is required. |
| RISK-2 | Service worker cache-first behavior can serve stale assets if `CACHE_VERSION` is not bumped or `PRECACHE_URLS` is incomplete. `_headers` `no-cache` only forces HTTP revalidation of entry files/SW and does not replace cache versioning. | `sw.js` cache-first handlers and comments; `PRECACHE_URLS` is a hand-maintained list; current expected cache is `smarter-eat-shell-v8` (e2e test pins cache name); `_headers` sets `Cache-Control: no-cache` for `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js`. | Users may not receive updated runtime files; added assets may fail offline. | Keep automated comparison of runtime file inventory with `PRECACHE_URLS` and bump policy enforced in review; document that `_headers` complements, not replaces, `CACHE_VERSION`. |
| RISK-3 | Sensitive API token is stored in plain text in local PGlite storage. | `inference_config.api_token TEXT NOT NULL DEFAULT ''` in `migrations.js`; token used directly for `Authorization` header in `inference-client.js`. | Anyone with access to browser profile storage or script execution in the origin can read the token. | Residual accepted local-only risk; consider OS/browser credential storage or user guidance to limit token scope. |
| RISK-4 | Profile-change notification event has no listener. | `app-shell.js` dispatches `smarter-eat:profile-changed` on profile save; grep finds no listener in `src/` (only `smarter-eat:config-changed` has a listener in `chat-view.js`). | Dead event; profile updates rely on route remount or Today visibility refresh, which is indirect and easy to break. | Remove the dead event or wire Today/chat refresh explicitly to profile changes. |
| RISK-5 | Local data cannot transfer automatically between hosting origins. | Data resides in origin-scoped IndexedDB via PGlite (`idb://smarter-eat`); GitHub Pages `/smarter-eat/` and Cloudflare `workers.dev` are different origins; backup export/import is manual. | Switching host shows a separate local database; clearing site data or losing the browser profile removes local history/settings unless a backup was exported. | Document origin-scoped storage and backup export/import as the transfer path; keep backup files safe; no cross-origin sync backend is defined. |
| RISK-6 | Cross-browser behavior is not automated. | `tests/playwright.config.js` configures only a Chromium project; production relies on ES modules, IndexedDB, WASM, and service workers. | Firefox/Safari/Edge behavior may differ, especially WASM/IndexedDB/service worker quirks. | Add multi-browser e2e coverage or document supported browsers explicitly. |
| RISK-7 | German error-message maps are duplicated across boundary modules. | Separate `ERROR_MESSAGES` maps in `profile-form.js`, `entry-form.js`, `manual-fallback-form.js`, `inference-settings-form.js`. | Error text can drift between views as new error codes are added. | Centralize error-code-to-message mapping or verify consistently via tests. |
| RISK-8 | No repository-level architecture decision records for significant choices. | No `docs/adr` or equivalent; rationale is reconstructed from code/comments and handoff documents. | Decision context may be lost; future changes may inadvertently violate assumptions (single tab, snapshot semantics, cache policy). | Record ADRs for the decisions in Section 9 and link them from this document. |
| RISK-9 | Hand-maintained SQL table/field constraints and entity validation must stay aligned. | Schema checks in `migrations.js` and entity validation in `profile.js`, `goal-offset.js`, `food-entry.js`, `inference-config.js`. | Divergence could cause unexpected DB errors or rejected saves. | Mix entity round-trip tests and migration tests; consider generated validation from shared limits. |
| RISK-10 | Hosting behavior differs between GitHub Pages and Cloudflare Workers. | GitHub Pages ignores `_headers` and relies on the meta CSP; Cloudflare applies `_headers` (HTTP CSP `frame-ancestors 'none'`, security headers, `Cache-Control: no-cache`). | Security headers are stronger on Cloudflare; Pages deploys still rely on static-server/meta CSP behavior. | Document target-specific header behavior; verify Cloudflare headers with `curl -I` after deploy; keep meta CSP unchanged. |
| RISK-11 | Cloudflare HTML handling or SPA fallback can mask missing assets or redirect `/index.html`, affecting service-worker precache. | `wrangler.jsonc` sets `html_handling: "none"` and `not_found_handling: "single-page-application"`; `sw.js` precaches `./index.html`. | Misconfiguration could break `cache.addAll('./index.html')` or serve index for missing asset URLs. | Verify `/`, `/index.html`, and assets with `wrangler dev`/post-deploy smoke checks; keep relative runtime asset integrity tests. |
| RISK-12 | Missing/mis-scoped Cloudflare secrets or Wrangler version drift can fail or alter deployments. | `.github/workflows/cloudflare.yml` references only `${{ secrets.CLOUDFLARE_API_TOKEN }}` and `${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`; `wrangler` is exact-pinned in `package.json`, action omits `wranglerVersion` and uses `packageManager: npm`. | Deploy job fails visibly if secrets are absent; action could otherwise install a different Wrangler version. | Document secret setup; keep exact pin and lockfile updated via Dependabot; review action logs on first deploy. |
| RISK-13 | Staging failure or stale `_site` could publish partial or mixed content. | `scripts/stage-site.mjs` validates required entries (`index.html`, `manifest.webmanifest`, `sw.js`, `_headers`, `styles/`, `icons/`, `src/`, `vendor/`), stages into a temp directory, and cleanly replaces `_site`; both workflows call `npm run stage:site`. | A failed copy could otherwise remove files or leave stale content for both Pages and Workers. | Keep verification before replacement and failure/stale tests in `npm run check`; inspect `_site` contents. |

## 12. Glossary

| ID | Term | Definition as used by the system | Code mapping |
| --- | --- | --- | --- |
| GL-1 | Business Component (BC) | Top-level domain area under `src/smarter-eat/`, organized into BCE layers where applicable. | Directories `app-shell`, `local-store`, `profile`, `inference-settings`, `daily-log`, `chat-nutrition`. |
| GL-2 | Profile | Single local user record with sex, age, height, weight, and optional goal offset. | `Profile` in `src/smarter-eat/profile/entity/profile.js`; table `profile`. |
| GL-3 | Zielanpassung (goal offset) | Optional signed integer kcal offset relative to calculated expenditure; `null` means absent, `0` is a distinct stored value. | `GoalOffset` in `src/smarter-eat/profile/entity/goal-offset.js`; `goal_offset_kcal` columns. |
| GL-4 | Grundumsatz (resting energy) | Mifflin-St Jeor resting energy in kcal/day computed from sex, age, height, and weight. | `Profile.restingEnergyKcal()` in `profile.js`; `resting_energy_kcal` column in `day`. |
| GL-5 | Day snapshot | Per-date stored profile values and resting energy used for stable historical calculations; plus stored goal offset. | `day` table `snapshot_*`, `resting_energy_kcal`, `goal_offset_kcal`; `ProfileSnapshot` in `profile-snapshot.js`. |
| GL-6 | Day | A calendar date (`YYYY-MM-DD` local date) with snapshot, entries, and derived totals. | `Day` in `src/smarter-eat/daily-log/entity/day.js`; table `day`. |
| GL-7 | Food entry | Food/drink log item with description, kcal, and source `ai` or `manual`. | `FoodEntry` in `food-entry.js`; table `food_entry`. |
| GL-8 | Movement entry | Physical activity log item with description, kcal, and source `ai` or `manual`. | `MovementEntry` in `movement-entry.js`; table `movement_entry`. |
| GL-9 | Tagesbudget (effective budget) | Calculated expenditure plus goal offset (`expenditure + (goalOffsetKcal ?? 0)`), not clamped. | `Day.effectiveBudgetKcal()` in `day.js`; rendered as `Tagesbudget`. |
| GL-10 | Rest-Budget (remaining) | Effective budget minus intake. | `Day.remainingKcal()` in `day.js`; rendered as `Rest-Budget`. |
| GL-11 | Ampel (traffic light) | Traffic classification: green when remaining >= 20% of effective budget, yellow when remaining >= 0 but below 20%, red when remaining < 0. | `classify` in `traffic-light.js`; labels `Grün`, `Gelb`, `Rot`. |
| GL-12 | Inference configuration | Local settings row containing base URL, API token, and model; considered configured when all three are non-empty. | `InferenceConfig` in `inference-config.js`; table `inference_config`. |
| GL-13 | Chat message | Persisted chat entry with role `user` or `assistant` and content. | `ChatMessage` in `chat-message.js`; table `chat_message`. |
| GL-14 | Chat turn | A user-message processing attempt with target date, status (`pending`, `answered`, `failed`, `manual`, `dismissed`), and optional error kind/status. | `ChatTurn` in `chat-turn.js`; table `chat_turn`. |
| GL-15 | Food proposal / proposal item | AI-proposed set of food/movement items awaiting user review; proposal status `pending`, `confirmed`, or `discarded`; each item has kind, description, kcal, and position. | `FoodProposal` in `food-proposal.js`, `ProposalItem` in `proposal-item.js`; tables `food_proposal`, `proposal_item`. |
| GL-16 | Local date key | Calendar date in browser local timezone formatted `YYYY-MM-DD`, validated by round-trip date check and used as the day key. | `toLocalDateKey`, `isValidDateKey`, `compareDateKeys` in `src/smarter-eat/daily-log/control/local-date.js`; `day.day_date`. |
| GL-17 | PWA / app shell service worker | Browser-registered `sw.js` that precaches runtime assets and serves same-origin GET requests cache-first with `index.html` navigation fallback. | `sw.js`; `registerServiceWorker` in `pwa-registration.js`; `manifest.webmanifest`. |
| GL-18 | Shared `_site` staging | `scripts/stage-site.mjs` (`npm run stage:site`) creates a clean runtime-only `_site` including `_headers`, used by both GitHub Pages and Cloudflare Workers workflows; Node built-ins only, fail-fast on missing inputs. | `scripts/stage-site.mjs`, `package.json#scripts`, `.github/workflows/pages.yml`, `.github/workflows/cloudflare.yml`. |
| GL-19 | Cloudflare Workers `_headers` | Root `_headers` copied to `_site/_headers`; applied by Cloudflare Workers Static Assets for security headers (`/*`) and `Cache-Control: no-cache` for `/`, `/index.html`, `/manifest.webmanifest`, `/sw.js`; ignored by GitHub Pages and not precached by `sw.js`. | `_headers`, `wrangler.jsonc`, `scripts/stage-site.mjs`, `sw.js`. |
