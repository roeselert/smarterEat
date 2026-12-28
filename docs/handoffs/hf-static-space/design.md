# smarterEat on a Static Hugging Face Space — Design Handoff

## 1. Summary

smarterEat keeps its no-build, German-language, browser-only PWA architecture, but is re-targeted from GitHub Pages to a **static Hugging Face Space**. The Space publishes only the app's runtime files via a static copy build step, declares OAuth metadata in the root `README.md`, and removes the GitHub Pages deployment workflow.

Access to app features and local databases is now gated behind a **Hugging Face OAuth 2.0 Authorization Code + PKCE sign-in** performed entirely in the browser (public client, no client secret). The logged-in user's OAuth access token (with `inference-api` scope) is held only in `sessionStorage` for the current tab until expiry and is used as the `Authorization: Bearer` token for inference calls to the fixed Hugging Face Router URL. The base URL and API token are no longer configurable or persisted in PGlite; only the model remains configurable.

Each Hugging Face account gets its own local PGlite database keyed by a one-way hash of the stable OIDC `sub` claim. Data is retained locally across logout/re-login for the same account, but is not opened for a different logged-in account. The old single-user database (`idb://smarter-eat`, which may contain a legacy API token) is never opened or migrated; it is removed best-effort after successful authentication.

All existing app behavior (profile, Mifflin-St Jeor, goal offset, daily log, snapshots, traffic light, chat, proposals, fallback, history, offline PWA) is preserved under the authenticated per-user database. Static assets remain publicly downloadable because a static Space cannot hide files; this is an accepted client-side gate.

## 2. Scope

### In scope

- Static Hugging Face Space packaging: root `README.md` YAML metadata (`sdk: static`, `hf_oauth: true`, `hf_oauth_scopes: [inference-api]`, `app_file`, `app_build_command`), runtime-only copy build step, `dist/` ignored by git, removal of `.github/workflows/pages.yml`.
- Mandatory client-side Hugging Face OAuth sign-in gate before any app view or PGlite database initialization:
  - public-client Authorization Code + PKCE (S256), `state` validation, no client secret;
  - token exchange, userinfo lookup, `inference-api` scope verification;
  - per-tab `sessionStorage` session with expiry, logout, 401 handling, callback URL cleanup;
  - direct static-host usage and iframe-safe "open in new tab" guidance;
  - German login gate and account/logout UI.
- Fixed Hugging Face Router inference base URL (`https://router.huggingface.co/v1`), model-only local configuration, session token supplied per inference request, updated German errors and 401 turn lifecycle.
- Per-user PGlite databases under `idb://smarter-eat-user-<sha256(sub)>`; schema migration v2 that removes `base_url`/`api_token` and adds the `unauthorized` error kind; explicit legacy database reset/deletion.
- Service worker update (cache version bump, precache new auth modules, continue never caching OAuth/inference traffic) and tightened CSP for only `'self'`, `https://huggingface.co`, and `https://router.huggingface.co`.
- Updated README/AGENT documentation and CI/quality expectations.
- Preserved baseline MVP requirements for profile, BMR, goal offset, entries, snapshots, traffic light, chat/proposals/fallback, history, offline PWA, accessibility, SQL safety, and error handling.

### Out of scope

- Server backend, server sessions, cookies, token refresh flow, or persistent login across tabs/sessions.
- Protecting static Space files from public download; restricting Space visibility to specific HF users; organization-based access control.
- Migrating or importing legacy `idb://smarter-eat` data into a user database.
- Configurable base URL, configurable API token, non-Hugging-Face inference providers, or per-user model defaults.
- Encrypting local IndexedDB/PGlite data at rest or defending against a local attacker with browser profile access.
- Multiple profiles per HF account, cloud sync, data export, account deletion UI, or advanced nutrition features (unchanged baseline out-of-scope).
- Production bundling/transpilation, runtime CDN dependencies, or npm runtime dependencies.
- Offline sign-in, refresh tokens, or background token renewal.

## 3. Clarifications and Assumptions

### Clarifications (question -> answer)

| # | Question | Answer |
| --- | --- | --- |
| C1 | How is unauthenticated access prevented on a static Space, given static files are publicly served? | Accepted client-side OAuth sign-in gate; all app features and database access are blocked until HF OAuth completes. Static assets may remain publicly downloadable. |
| C2 | How is local data scoped and retained across users? | Per-user PGlite database keyed by stable OAuth `sub`; retained locally so the same user sees data after re-login; inaccessible while another HF user is logged in. |
| C3 | How is the session held? | `sessionStorage` per tab for token/user info with expiry; cleared on logout/401/expiry; reload and offline reload in that tab work until expiry; new tab or expired session requires signing in again. |
| C4 | Deployment changes? | Add HF Space metadata to root `README.md` (`sdk: static`, `hf_oauth: true`, `hf_oauth_scopes: [inference-api]`), add a static Space copy build step publishing only runtime files (`index.html`, `manifest.webmanifest`, `sw.js`, `styles/`, `icons/`, `src/`, `vendor/`), and remove the GitHub Pages deploy workflow. |
| C5 | Inference authentication after removing configurable URL/token? | Use the logged-in HF user's OAuth access token with `inference-api` scope against the fixed Hugging Face Router base URL; only the model remains configurable. |

### Assumptions (with impact if wrong)

| # | Assumption | Impact if wrong |
| --- | --- | --- |
| A1 | The OAuth gate is a client-side access gate, not server-side enforcement; anyone can download static files, and local browser storage is unencrypted. | Stronger protection would require a server proxy or encrypted storage; those are out of scope for a static Space. |
| A2 | Static Spaces inject `window.huggingface.variables` via an inline script immediately after `<head>`, i.e. before the app's CSP meta tag, so the strict CSP does not block it. Variables include public `OAUTH_CLIENT_ID`, `OAUTH_SCOPES`, and `OPENID_PROVIDER_URL`; no secrets are available. | If HF changes injection order/mechanism such that CSP blocks it, the login gate shows a configuration error and the CSP/injection strategy must be revisited. Tests inject variables via `addInitScript`, not an inline script in app markup. |
| A3 | HF OAuth/OIDC endpoints and Inference Router base URL remain `https://huggingface.co/oauth/{authorize,token,userinfo,revoke}` and `https://router.huggingface.co/v1`, matching the current OIDC discovery document. | Endpoints are centralized in one entity module; changes need only update that module and CSP `connect-src`. |
| A4 | OAuth is a public client using Authorization Code + PKCE (S256) with no `client_secret` (deprecated for Spaces and unavailable in static Spaces). | A confidential-client flow would require a backend and is out of scope. |
| A5 | The legacy database `idb://smarter-eat` is **not migrated or assigned to any user**. It is left unopened; after successful auth the app best-effort deletes PGlite's legacy IndexedDB database(s) named `/pglite/smarter-eat` and `smarter-eat`. | Old local data is intentionally lost/reset (also normally unreachable after moving origins from GitHub Pages to `*.hf.space`). If deletion fails, the old token remains on disk but is never read by the app. |
| A6 | Session lifetime equals the OAuth token `expires_in` (Space metadata explicitly sets `hf_oauth_expiration_minutes: 480`, default 8 h). No refresh token flow is implemented. | Longer/shorter metadata changes only token/session expiry; no code change beyond the `expires_in` handling and timer. |
| A7 | If the app runs inside the HF Space iframe, sign-in is not attempted in-frame; the gate directs the user to open the direct static Space URL in a new full tab. Same-tab OAuth redirect works on the direct static host URL. | Automatic iframe breakout or cross-tab session transfer would be new scope; without it embedded users must use the direct tab. |
| A8 | Existing baseline assumption of one PGlite connection / one active tab per database remains. Two tabs for the same HF user each require separate sign-in and must not be used concurrently. | Full multi-tab coordination would require PGlite leader/worker changes and is out of scope. |
| A9 | `inference-api` scope must be configured on the Space; user account/model/provider availability at HF is external to the app. | A missing scope causes a login configuration error or inference failure; a model not accessible to the user yields an HTTP error (403/404) surfaced in German. |
| A10 | The HF static Space build environment provides Node/npm and runs a copy-only `npm run build:space` command to produce `dist/`, which is served from `app_file: dist/index.html`. | If the build environment lacks npm, switch `app_build_command` to a shell/Node copy command; architecture is unchanged. |
| A11 | PGlite 0.6.4's IndexedDB database name is based on its `/pglite` mountpoint plus dataDir (`/pglite/smarter-eat`). Legacy cleanup matches exact legacy names only, never `*-user-*` names. | If naming differs, cleanup is a no-op and old data remains unused; no user database is affected. |
| A12 | Exact German strings below are the contract for updated UI/tests; most prior strings remain unchanged except where URL/token references or auth failures were added. | Test wording changes if copy changes; behavior requirements are unchanged. |

## 4. Functional Requirements

### FR-1: Static no-build bootstrap on a static Hugging Face Space
- Requirement: The app continues to run from hand-authored static HTML, CSS, and native ES modules using relative URLs, with no production bundler/transpiler, no runtime CDN, and vendored PGlite under `vendor/pglite/`. Before authentication it renders only the login gate; after authentication it initializes the per-user PGlite database and renders either the profile gate or Today view. In-page routing remains memory-based so root and subpath hosting work.
- Acceptance criteria (Given/When/Then):
  - Given the app is served from the static Space root or a test subpath (e.g. `/smarter-eat/`), when it loads, then all scripts, styles, manifest, icons, and PGlite assets are requested same-origin via relative URLs and no CDN request occurs.
  - Given a clean browser context with no auth session, when the app loads, then the German login gate is rendered, `startup-error` is absent, and no request to `vendor/pglite/` or PGlite/IndexedDB initialization occurs.
  - Given a valid auth session and no profile, when the app initializes, then the profile setup gate renders; after saving a valid profile the Today view renders.
- Priority: Must
- Verification: Playwright e2e on subpath static server and authenticated helper; network request assertions; static scan for absolute asset paths; build-script output check; reviewer confirms no bundler.

### FR-2: Mandatory Hugging Face OAuth sign-in gate and session lifecycle
- Requirement:
  - No app view, navigation, domain query, or PGlite initialization is available without a valid auth session. The login gate shows German explanation and a "Mit Hugging Face anmelden" action; if missing OAuth variables, it shows a German configuration error and does not start OAuth.
  - OAuth is a public client Authorization Code + PKCE (S256) flow against fixed endpoints:
    - authorize: `https://huggingface.co/oauth/authorize`
    - token: `https://huggingface.co/oauth/token`
    - userinfo: `https://huggingface.co/oauth/userinfo`
    - revoke: `https://huggingface.co/oauth/revoke`
  - Client ID comes from `window.huggingface.variables.OAUTH_CLIENT_ID`; scopes come from `OAUTH_SCOPES` (array joined with spaces or string), fallback `"openid profile inference-api"` only if absent; requested scopes must include `inference-api`.
  - Login click in a top-level document generates a random `state`, a PKCE verifier/challenge, computes the app base URL without query/hash as `redirect_uri`, saves a pending authorization object in `sessionStorage` (TTL 10 minutes), and navigates the same tab to the authorize URL with `client_id`, `response_type=code`, `redirect_uri`, `scope`, `state`, `code_challenge`, `code_challenge_method=S256`.
  - Callback is handled at the app base URL (`?code=&state=` or `?error=`). The app validates pending existence, freshness, matching `state`, and redirect URI; exchanges the code via `POST https://huggingface.co/oauth/token` with `Content-Type: application/x-www-form-urlencoded` and fields `grant_type=authorization_code`, `code`, `redirect_uri`, `code_verifier`, `client_id` (no `client_secret`); validates token response; fetches userinfo with `Authorization: Bearer <access_token>`; validates non-empty `sub`; computes a SHA-256 `sub` hash; stores the session; and removes the code/state/error query from the URL via `history.replaceState`.
  - Token response validation: `access_token` non-empty string; `expires_in` positive finite number; `token_type`, if present, is Bearer (case-insensitive); `scope`, if present, contains `inference-api`. `expiresAt = Date.now() + expires_in * 1000`. Userinfo `preferred_username`/`name` are optional strings and are rendered only with `textContent`.
  - Valid session is stored in `sessionStorage` and restored in the same tab on reload/offline reload until expiry without calling OAuth again. A new tab or expired session has no session and requires sign-in.
  - Session is cleared from `sessionStorage` on logout, expiry, or inference HTTP 401. Logout best-effort calls revoke with `token`, `client_id`, `token_type_hint=access_token`, form-encoded, no secret, `keepalive` and does not block clearing/reloading if offline. Expiry/401/logout shows the login gate after reload (preserving the per-user database).
  - If `window.top !== window.self`, the gate does not start in-frame OAuth; it shows German guidance and a "In neuem Tab öffnen" link (`target="_blank"`, `rel="noopener"`) to the current app URL.
  - The access token is never written to localStorage, cookies, IndexedDB/PGlite, service-worker cache, DOM, URL, or console; no raw OAuth response body is shown/logged.
- Acceptance criteria (Given/When/Then):
  - Given no session and no callback, when the app loads, then only the login gate renders and no database is opened; clicking sign-in top-level navigates to the authorize URL containing the required PKCE/state/client_id/scope parameters and no `client_secret`.
  - Given a callback with valid code and pending flow, when processed, then the token request contains the form fields above, userinfo is requested with the bearer token, the session is stored in `sessionStorage`, the query string is removed, and the app initializes for that user.
  - Given missing/expired/mismatched state, a callback `error` parameter, non-2xx exchange, invalid token response, missing `inference-api` scope, or failed userinfo, when processed, then no session is stored, the app stays on the login gate with a German error, the URL is cleaned, and no page errors/unhandled rejections occur.
  - Given a valid session, when the tab reloads online or offline before expiry, then the app restores without OAuth; when a new tab is opened, it renders the login gate.
  - Given expiry time passes, logout is clicked, or inference receives 401, then the session is cleared from `sessionStorage` and the login gate is shown with the appropriate German notice; data for the user remains stored.
  - Given the app is rendered inside an iframe, then the gate shows the direct-open link and does not attempt in-frame OAuth navigation.
  - Given any auth flow, then the token/verifier/authorization code are absent from localStorage, cookies, DOM text, URLs after cleanup, console output, IndexedDB, and Cache Storage.
- Priority: Must
- Verification: Vitest OAuth flow/PKCE/session unit tests; Playwright auth e2e with mocked authorize/token/userinfo/revoke routes, session expiry clock, 401 flow, iframe wrapper page, token-leak inspections, CSP/pageerror checks.

### FR-3: Per-user local PGlite database, isolation, and legacy handling
- Requirement: The PGlite data directory is `idb://smarter-eat-user-<subKey>` where `subKey` is the lowercase hex SHA-256 digest of the userinfo `sub` (64 hex chars). Each authenticated HF account only opens its own database. Re-login by the same user reopens the same database and data; login by another user opens a different database and cannot see the first user's data through the app. Logout does not delete the user's database. The legacy `idb://smarter-eat` database is never opened or migrated; after successful authentication the app best-effort deletes legacy IndexedDB database names `/pglite/smarter-eat` and `smarter-eat` (exact match only) and ignores failures.
- Acceptance criteria (Given/When/Then):
  - Given users A and B with different `sub` values, when each logs in, then each receives a distinct `idb://smarter-eat-user-<hash>` data directory; data created by A is not visible after logout and B login; B's data is not overwritten; when A logs in again later in the same browser, A's data is restored.
  - Given a pre-existing legacy `/pglite/smarter-eat` or `smarter-eat` IndexedDB database, when auth succeeds, then legacy deletion is attempted without failing login if unavailable; no per-user `smarter-eat-user-*` database is deleted.
  - Given any runtime startup after auth, then `idb://smarter-eat` is never passed to PGlite.
- Priority: Must
- Verification: Playwright multi-user login/logout/data isolation tests using distinct mocked `sub` claims; IndexedDB `databases()`/PGlite inspection; unit test of `userDataDir()`; legacy cleanup test; static grep confirms legacy path only in cleanup code/tests.

### FR-4: Local PGlite persistence and schema v2 initialization
- Requirement: All domain data is stored locally in PGlite (IndexedDB) per authenticated user. On database init, migrations apply idempotently through schema version 2:
  - v2 drops `inference_config.base_url` and `inference_config.api_token`;
  - v2 allows `error_kind = 'unauthorized'` in `chat_turn`;
  - existing user/profile/day/entry/chat/proposal data and `inference_config.model` are preserved on upgrade.
  Runtime SQL uses `$1..$n` placeholders only. No API token or base URL is stored in PGlite.
- Acceptance criteria (Given/When/Then):
  - Given profile, today entries, past entries, model config, and chat data for an authenticated user, when the tab reloads (offline or online) before session expiry, then all data and computed views are restored from that user's database.
  - Given an already migrated per-user database, when initialization runs again, then no duplicate rows/errors occur.
  - Given a v1 database with `inference_config.model='x'` and legacy token columns, when v2 applies, then `model` and all domain tables remain intact and `base_url`/`api_token` columns no longer exist; inserting/updating `chat_turn` with `error_kind='unauthorized'` is accepted.
  - Given the app runs, when inspecting network traffic, then no application data is sent except OAuth requests to `https://huggingface.co` and explicit inference POSTs to `https://router.huggingface.co`.
- Priority: Must
- Verification: Vitest migration v1→v2 and idempotency tests (using production migration module and PGlite); Playwright persistence/re-init tests; schema inspection; reviewer SQL parameterization audit.

### FR-5: Profile setup, editing, and validation
- Requirement: Preserve baseline FR-3: one local profile (`id=1`) per user database with `sex` (`male`|`female`), `ageYears` integer 1–120, `heightCm` integer 50–250, `weightKg` number 20–400, optional `goalOffsetKcal` integer −5000…5000 or absent; German validation errors; editing updates today snapshot but not past snapshots; profile is required for logging.
- Acceptance criteria (Given/When/Then):
  - Given no profile in the user's database, when the user saves valid profile data, then it persists in that user's database and Today becomes usable.
  - Given an existing profile, when edited with valid data, then Today calculations and today's snapshot use the new values while past snapshots remain unchanged.
  - Given invalid profile input, when submitted, then no save occurs and the existing German field/error feedback is shown with previous valid data intact.
- Priority: Must
- Verification: Existing Vitest `Profile`/`GoalOffset` tests; Playwright authenticated profile setup/edit/validation tests.

### FR-6: Mifflin-St Jeor resting energy calculation
- Requirement: Preserve baseline FR-4 formula: `Math.round(10 * weightKg + 6.25 * heightCm - 5 * ageYears + (sex === 'male' ? 5 : -161))` kcal/day.
- Acceptance criteria (Given/When/Then):
  - Given male age 30, height 180 cm, weight 80 kg, then resting energy is 1780 kcal.
  - Given female age 30, height 165 cm, weight 60 kg, then raw 1320.25 rounds to 1320 kcal.
- Priority: Must
- Verification: Existing Vitest entity tests plus authenticated Playwright profile BMR regression.

### FR-7: Optional signed goal offset and effective budget
- Requirement: Preserve baseline FR-5: `goalOffsetKcal` is optional signed integer, with `null` distinct from explicit `0`; `effectiveBudget = expenditure + (goalOffsetKcal ?? 0)` without clamping; `remaining = effectiveBudget - intake`; both expenditure and budget displayed and offset shown when present.
- Acceptance criteria (Given/When/Then):
  - Given expenditure 2000 and offset −500, effective budget is 1500; with offset absent or 0, effective budget is 2000, and explicit 0 remains distinguishable in storage/settings.
  - Given expenditure 100 and offset −200, effective budget is −100 and traffic/remaining follow FR-10.
- Priority: Must
- Verification: Existing Vitest `GoalOffset`/`Day` tests; authenticated Playwright Today/profile regression.

### FR-8: Daily entry management and date-scope rules
- Requirement: Preserve baseline FR-6: food/movement entries belong to one day with trimmed description 1–200, integer kcal 0–20000, source `ai`|`manual`; past days support manual add/edit/delete; today's existing entries are editable/deletable; new today manual entries only through AI fallback; future dates rejected; dates use local `YYYY-MM-DD`.
- Acceptance criteria (Given/When/Then):
  - Given a past date, when adding/editing/deleting valid entries, then they persist in the logged-in user's database and totals update.
  - Given today with entries, when editing/deleting, then changes persist regardless of AI availability; when AI is configured (model saved) and online, no manual today-add control is shown.
  - Given invalid description/kcal or a future date, when submitted, then no entry is created/updated and German validation feedback appears.
- Priority: Must
- Verification: Existing Vitest entry validation tests; authenticated Playwright past/today entry tests and negative cases.

### FR-9: Daily snapshots and historical budget stability
- Requirement: Preserve baseline FR-7: each `day` stores profile snapshot and goal offset; today snapshot refreshes from current profile; past snapshots are immutable; backfilled past day captures current profile/goal on creation; movement/food edits stay live; expenditure = snapshot BMR + live movement; effective budget = expenditure + snapshot goal offset.
- Acceptance criteria (Given/When/Then):
  - Given today entries and a profile edit, when Today reloads, then today's snapshot/BMR/goal reflect the new profile.
  - Given a past day, when profile/goal changes later, then that past day's snapshot remains unchanged; movement edits recalculate that day's expenditure/budget/remaining/traffic using the fixed snapshot.
  - Given a past date with no stored day, when the first entry is added, then the day row captures current profile/goal at that moment.
- Priority: Must
- Verification: Authenticated Playwright history/snapshot/controlled-clock tests; regression data-integrity tests.

### FR-10: Daily totals and traffic-light classification
- Requirement: Preserve baseline FR-8: `intake = Σ food`, `movement = Σ movement`, `expenditure = restingEnergyKcal + movement`, `effectiveBudget = expenditure + (goalOffsetKcal ?? 0)`, `remaining = effectiveBudget − intake`; red if `remaining < 0`; else green if `5 * remaining >= effectiveBudget`; else yellow; text labels "Grün"/"Gelb"/"Rot" plus color.
- Acceptance criteria (Given/When/Then):
  - Given budget 2000: remaining 400 → green; remaining 399 → yellow; remaining 0 → yellow; remaining −1 → red.
  - Given budget −100 and intake 0 → remaining −100 and red; budget 0/intake 0 → green; budget 0/intake 1 → red.
  - Given any Today/day summary, displayed expenditure, budget, intake, remaining, and traffic text match formulas.
- Priority: Must
- Verification: Existing Vitest `TrafficLight`/`Day` tests; authenticated Playwright UI comparisons.

### FR-11: Model-only inference configuration (fixed HF Router URL)
- Requirement: The settings UI and `inference_config` store only the model. `baseUrl` and `apiToken` are removed from UI, entity, control, schema (after migration v2), and API contracts. `InferenceConfig` holds normalized `model` (trimmed, max 200 chars, required on save) and exposes fixed URL `https://router.huggingface.co/v1/chat/completions`. Initial settings show empty model and fixed base URL as non-editable text; no base URL input, token password input, or "Token löschen" button exists. `isConfigured()` is true iff model is non-empty; persistence survives reload and works offline. German settings text explains the fixed URL and logged-in HF session token.
- Acceptance criteria (Given/When/Then):
  - Given initial settings for an authenticated user, when opened, then model input is empty, fixed URL text shows `https://router.huggingface.co/v1`, no base-url/token/clear-token controls exist, and status says "KI ist nicht konfiguriert."
  - Given a valid model, when saved, then it persists per user across reload, status says "Gespeichert. KI ist konfiguriert.", and `isConfigured()` is true.
  - Given a blank or >200-character model, when saved, then no update occurs and a German validation error is shown.
  - Given Inspect DOM/storage/DB after save, then no `base_url` or `api_token` column/data exists and no token/URL input value exists.
- Priority: Must
- Verification: Vitest model-only `InferenceConfig`/`provider-configuration` tests; Playwright authenticated settings tests with negative cases; schema assertions.

### FR-12: AI chat using the logged-in HF user's token
- Requirement: Preserve baseline chat behavior with the authenticated token:
  - Chat exists only on Today, targeting local today at send time; user messages 1–2000 trimmed chars; persisted locally.
  - Request is fixed `POST https://router.huggingface.co/v1/chat/completions` with headers `Content-Type: application/json`, `Authorization: Bearer <session accessToken>`; body `{ model, messages, stream: false }`; system prompt + up to last 20 persisted messages; 30-second timeout via `AbortController`.
  - Token is supplied from the active auth session per request (via injected token provider), never from PGlite/settings, and never appears in request body/URL/errors/logs.
  - Model content contract and clarification/proposal handling remain unchanged (JSON with `kind` clarification|proposal, `message`, `items`; code fences stripped; proposal stored pending, no entry saved before confirmation).
- Acceptance criteria (Given/When/Then):
  - Given authenticated user, configured model, mocked clarification response, when sending an ambiguous message, then request goes to the fixed router URL with the session bearer token and saved model, the question appears, no entries are created, and history persists in that user's DB.
  - Given a proposal response, then a pending review card appears and survives reload; nothing is saved until confirmation.
  - Given outgoing request, then mode/URL/header/body match contract, includes system prompt + recent messages, contains no DB dump, and times out after 30 s.
  - Given malformed response, then the turn fails with `INFERENCE_INVALID_RESPONSE` and fallback applies per FR-14.
- Priority: Must
- Verification: Vitest inference client/parser/chat control tests with injected token provider; Playwright authenticated chat flow with route stub asserting fixed URL/header/body and reload persistence.

### FR-13: AI proposal review, confirmation, and discard
- Requirement: Preserve baseline FR-11: pending proposals show editable/removable items; confirm requires 1–50 valid items, atomically imports as `source='ai'` on target date via Daily Log control, marks proposal confirmed; discard marks discarded; resolved proposals cannot be re-resolved; duplicate clicks do not duplicate entries; transaction rollback on failure.
- Acceptance criteria (Given/When/Then):
  - Given pending proposal with edited valid items, when confirmed, then edited entries are saved once on target date and proposal becomes confirmed.
  - Given all items removed, confirmation is rejected with German feedback and no entries saved.
  - Given already resolved proposal, repeated confirm/discard returns `PROPOSAL_ALREADY_RESOLVED` and totals stay unchanged.
  - Given forced persistence failure during confirm, then no entries/status change commit.
- Priority: Must
- Verification: Existing Vitest + Playwright proposal/data-integrity tests, rerun with authenticated helper.

### FR-14: AI unavailability, 401/expiry, failure, retry, and manual fallback lifecycle
- Requirement:
  - Preemptive: when model is unconfigured or offline, chat send is disabled and German unavailability notice + inline manual add form show; no request is made. When model is configured and online, manual add is absent unless a failed turn fallback is active.
  - Request failures: offline/network, timeout, non-2xx (including 403/500), invalid response persist user message + failed turn with error kind/status; show German error, Retry, and inline manual form; no automatic retry/background queue.
  - HTTP 401 maps to `InferenceError('unauthorized', status=401)`: the user message and failed turn are persisted (if the turn exists), then the session is cleared and the app shows the login gate with German expired/unauthorized notice. After the same user re-logs in, the failed turn remains available for Retry or manual fallback. HTTP 403 remains a generic `http` failure (does not log out).
  - Retry resends context for latest failed/dismissed turn without duplicating user message; manual save adds one `manual` entry to turn target date and marks turn `manual`; dismiss marks `dismissed` and hides fallback while keeping error/Retry; new messages rejected while latest turn pending/failed; no auto retries.
  - Updated German messages (see §7.5).
- Acceptance criteria (Given/When/Then):
  - Given no model or offline, when Today loads, then chat send is disabled and manual form shows; with model saved and online, manual add is absent.
  - Given HTTP 500/network/timeout/invalid response/403, then user message remains, error + Retry + manual form show, no entries auto-created, and no logout occurs.
  - Given HTTP 401 or missing/expired token, then the failed turn is stored with kind `unauthorized`, session is cleared, login gate shows; after re-login by the same user, Retry with a mocked success adds exactly one assistant response/proposal and manual save works.
  - Given failed turn server fallback, when retry succeeds or manual saves or dismisses, then the baseline lifecycle/state rules hold and no duplicate user messages/entries occur.
  - Given no further user action, no subsequent inference request is sent automatically.
- Priority: Must
- Verification: Vitest inference client/error/chat-conversation unauthorized tests; Playwright auth-expiry/401/403/fallback/retry/manual/dismiss/network tests with request-count assertions.

### FR-15: Today view presentation
- Requirement: Preserve baseline FR-13: Today displays German date, traffic light (color + text), Rest-Budget, effective budget, expenditure breakdown (resting + movement), optional goal adjustment, intake, food/movement lists with edit/delete, chat/fallback area, navigation, and profile-required prompt when no profile. Header also shows authenticated account username and "Abmelden" control without exposing tokens.
- Acceptance criteria (Given/When/Then):
  - Given a profile and entries, when Today loads/changes, displayed values/labels/traffic light match FR-7/FR-10.
  - Given entry edit/delete, lists and totals refresh without reload.
  - Given no profile, Today shows German setup guidance and no logging controls.
  - Given authenticated app shell, header shows username from userinfo (text content) and logout button.
- Priority: Must
- Verification: Authenticated Playwright Today scenarios; accessibility/keyboard check; DOM assertions username/logout.

### FR-16: Historical days view, date navigation, and backfill
- Requirement: Preserve baseline FR-14: History lists stored past days with ≥1 entry newest first with date/intake/effective budget/remaining/traffic text; selecting opens editable day view; date input allows any `<= today` and rejects future; today routes to Today; selecting an un-stored past date opens empty view whose first entry creates snapshot; today not listed.
- Acceptance criteria (Given/When/Then):
  - Given multiple past days, they list descending with computed summaries; empty day rows do not appear.
  - Given a past date with no stored day, adding first entry creates snapshot/entry and it appears in History.
  - Given future date attempt, German validation rejects it and no row is created.
  - Given existing past day, add/edit/delete updates summary/History.
- Priority: Must
- Verification: Authenticated Playwright history/date/backfill/negative tests.

### FR-17: Offline and installable PWA with auth-aware shell
- Requirement: Preserve baseline FR-15 plus auth changes:
  - Manifest remains German (`lang: de`, relative `start_url`/`scope`, standalone, icons 192/512 PNG).
  - Service worker registered at app scope after authenticated app shell renders; precache list includes all runtime files including new `hf-auth` modules; `CACHE_VERSION` bumped (e.g. `'v2'`).
  - Same-origin GET runtime assets use cache-first with navigation fallback to `./index.html`; non-GET, cross-origin, OAuth endpoints (`huggingface.co/oauth/*`), and inference requests (`router.huggingface.co`) are never intercepted/cached; callback navigation with query is served index and client cleans query.
  - After first authenticated load/SW activation, offline reload in that tab with a valid session restores app shell + per-user DB; offline local operations work; AI shows offline fallback. Offline new tab/no valid session shows login gate; sign-in requires network.
  - Cache updates require bumping cache version; README/sw comments updated.
- Acceptance criteria (Given/When/Then):
  - Given authenticated first load and active SW, when offline and reloading same tab, then app shell and existing user data render; History/Profile/Settings local edits persist; AI shows offline fallback.
  - Given offline and no session/new tab, when loading, then login gate renders from cache without DB init and without attempting OAuth network until click.
  - Given cached asset list, all runtime assets load offline; cross-origin OAuth/inference POSTs/requests are not served from cache; cache contains no tokens.
  - Given source check, `PRECACHE_URLS` covers every runtime file including new auth files and `CACHE_VERSION` differs from baseline `v1`.
- Priority: Must
- Verification: Playwright SW/offline/valid-session reload/no-cache tests; static precache completeness check; security cache token inspection.

### FR-18: Static Hugging Face Space metadata, runtime-only publishing, and GitHub Pages removal
- Requirement:
  - Root `README.md` begins with YAML front matter configuring the HF Space: `sdk: static`, `app_file: dist/index.html`, `app_build_command: npm run build:space`, `hf_oauth: true`, `hf_oauth_expiration_minutes: 480`, and `hf_oauth_scopes: [inference-api]` (plus non-functional title/emoji/colors as desired).
  - A copy-only build script (`scripts/build-space.js`, invoked by `npm run build:space`) cleans `dist/` and copies **only** runtime files: `index.html`, `manifest.webmanifest`, `sw.js`, `styles/`, `icons/`, `src/`, `vendor/` into `dist/`. It uses Node built-ins only and fails if a required source is missing.
  - `dist/` is git-ignored and ignored by ESLint/jscpd; the Pages deploy workflow `.github/workflows/pages.yml` is removed; CI/CodeQL workflows remain.
  - README deployment/security/architecture sections and `AGENT.md` deployment table describe the HF Space setup, direct static URL, OAuth/PKCE flow, per-user DB/session behavior, and removed configurable URL/token.
- Acceptance criteria (Given/When/Then):
  - Given the repository, when `npm run build:space` runs, then `dist/` exists and contains exactly the runtime files/directories (including `manifest.webmanifest`) and no tests/docs/scripts/workflows/package files.
  - Given the root README, when parsed, then HF metadata values above are present and valid YAML front matter; the old GitHub Pages deployment instructions are replaced.
  - Given `.github/workflows/`, then `pages.yml` is absent while `ci.yml` and `codeql.yml` remain; `dist/` is in `.gitignore`.
- Priority: Must
- Verification: Tester Node/unit test executing build script and checking output; static metadata/workflow tests; reviewer README/AGENT inspection; manual HF Space build smoke test.

## 5. Non-Functional Requirements

### NFR-1: Security and privacy
- Requirement: All user domain data remains local in the user's PGlite/IndexedDB. External HTTP traffic is limited to:
  - OAuth/OIDC on `https://huggingface.co/oauth/{authorize,token,userinfo,revoke}` (authorize is top-level navigation);
  - explicit inference POSTs to `https://router.huggingface.co/v1/chat/completions`.
  No analytics, CDN, fonts, or avatar image loads. OAuth uses PKCE S256, random state, pending TTL, redirect URI validation, no client secret, and no credentials/cookies (`credentials: 'omit'` for token/userinfo/revoke). The access token exists only in `sessionStorage` during the active session and in request Authorization headers; absent from localStorage, cookies, URL after cleanup, DOM, PGlite, Cache Storage, console, and errors. The legacy `idb://smarter-eat` (which may hold an old token) is never read and is deleted best-effort. All user/provider text renders via `textContent`/safe DOM APIs (no `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`eval`/`new Function`/`document.write`). `index.html` contains this meta CSP with no inline app scripts/styles:
  `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://huggingface.co https://router.huggingface.co; object-src 'none'; base-uri 'self'; manifest-src 'self'; worker-src 'self'`
  (`'wasm-unsafe-eval'` required for vendored PGlite; HF's injected variables script precedes the meta CSP per A2). No client secret/refresh token is present anywhere in production code.
- Measurable acceptance criteria: Playwright network assertions allow only app origin, `huggingface.co`, and `router.huggingface.co`; token/verifier/authorization code absent from localStorage/cookies/DOM/URL/logs/IndexedDB/Cache except the documented `sessionStorage` auth key; login callback query removed; CSP meta present, no CSP violations in normal flows, inline injection blocked after CSP; malicious strings render literally; source scan finds no unsafe sinks/logging/secret constants.
- Verification method: Security Playwright suite (updated for auth-host allowances), automated token-leak/storage/network/console assertions, ESLint rules, CSP violation tests, reviewer audit.

### NFR-2: SQL injection prevention through prepared statements
- Requirement: Preserve baseline: all runtime DML/SELECT use `$1..$n` parameter arrays through LocalDatabase; no user input interpolated into SQL; schema/migration DDL are static constants. Schema v2 migration is static SQL and transactional/idempotent via the migration runner.
- Measurable acceptance criteria: Injection payloads in profile/entry/model/chat fields round-trip literally and leave tables intact; code review finds no dynamic user values in SQL; v1→v2 migration leaves schema version 2 and expected columns/constraints.
- Verification method: Playwright/data-integrity injection tests, migration tests, reviewer audit.

### NFR-3: Performance and responsiveness
- Requirement: Login gate renders quickly without loading PGlite; authenticated initialization and interactions stay responsive; OAuth network calls occur only during sign-in; inference fetch remains asynchronous with 30-second timeout; token hashing uses Web Crypto, not blocking loops.
- Measurable acceptance criteria: On localhost Chromium, login gate becomes visible/usable within 5 seconds and makes zero `vendor/pglite/` requests; after authenticated startup, Today/Profile gate becomes visible within baseline thresholds (≤5 s interactive, DB init/migrations ≤3 s); entry mutations reflect within 1 s; UI remains responsive during pending inference; mocked callback completes without duplicate token/userinfo requests.
- Verification method: Playwright timing/request-count assertions; performance test update; reviewer inspection of auth bootstrap.

### NFR-4: Reliability and data integrity
- Requirement: Per-user data survives reloads and logout/re-login; migrations are idempotent; cross-table operations remain transactional; failed operations leave prior state intact; OAuth failures/pending expiry never create a partial session or app state; legacy cleanup failure is non-fatal; SW precaching remains atomic; expiry/401 transitions are idempotent and leave stored failed turns/data intact where applicable.
- Measurable acceptance criteria: Reload and same-user re-login restore data; double init no duplicate rows; forced transaction rollback tests pass; invalid inputs leave DB unchanged; failed OAuth state/token/userinfo leaves no session and no DB opened; repeated expiry/logout triggers do not throw or duplicate redirects; cache.addAll used for precache.
- Verification method: Vitest session/migration unit tests; Playwright persistence/data-integrity/auth-failure tests; reviewer audit.

### NFR-5: Accessibility (WCAG 2.2 AA-oriented)
- Requirement: German `lang`; semantic landmarks/headings/labels and keyboard-operable controls with visible focus across login gate, app header/account/logout, Today, History, Profile, Settings, and chat review; errors use accessible status/alert semantics; traffic light conveyed by text + color; sufficient contrast; responsive no-horizontal-scroll at 360px. Login gate must be keyboard operable and announce callback/expiry/error status.
- Measurable acceptance criteria: Automated axe checks on login gate (idle/loading/error), authenticated Today/History/Profile/Settings/chat states report no serious/critical violations; keyboard-only traversal can sign in (mocked), open direct link in framed mode, logout, complete profile/settings/chat review; traffic light contains text "Grün"/"Gelb"/"Rot"; no horizontal overflow at 360px.
- Verification method: Playwright `@axe-core/playwright`, keyboard/viewport e2e tests, reviewer.

### NFR-6: Compatibility, localization, and deployment operability
- Requirement: German-only UI; works in latest two major versions of Chrome/Edge/Firefox/Safari with ES modules, Web Crypto, `sessionStorage`, IndexedDB, WebAssembly, Service Worker. Deployable as a static HF Space at the direct static host (`https://<subdomain>.static.hf.space/`) and testable under a subpath with relative URLs, no server runtime, no deep URL routes; HF Space metadata/build produces runtime-only `dist/`; GitHub Pages deployment removed. Iframe mode presents direct-open guidance. All user-facing messages (including auth) are German.
- Measurable acceptance criteria: All labels/messages asserted German; static server subpath tests pass; no absolute root runtime asset URLs; login gate renders at `/` and `/smarter-eat/`; build outputs only runtime files; 360px/desktop layouts functional; README metadata valid and pages workflow absent.
- Verification method: Playwright subpath/viewport/German tests, static URL/metadata/build checks, reviewer compatibility review, manual direct-URL HF Space smoke test.

### NFR-7: Maintainability, BCE placement, CI quality gates, and dependency/duplicate controls
- Requirement: New/changed code follows BCE structure and file placement in §6; ESLint succeeds (including new auth modules and copy script); unit coverage ≥80% lines for control/entity modules; jscpd ≤5% in `src/`; no runtime npm dependencies; PGlite stays vendored; `package-lock.json` committed; GitHub Actions CI runs lint/duplication/unit/e2e; production dependency audit has no high/critical vulnerabilities; CodeQL and Dependabot remain; optional pre-commit hook unchanged. `README.md`, `AGENT.md`, `sw.js`, and tests stay consistent with removed URL/token config and HF Space deployment. `dist/` is ignored by tooling.
- Measurable acceptance criteria: `npm run check` exits 0; coverage threshold met including new `hf-auth` controls/entities; jscpd threshold met; `npm audit --omit=dev --audit-level=high` exits 0; CI workflow still runs gates; reviewer confirms BCE placement and no cross-BC violations; `npm run build:space` succeeds and `dist/` is not tracked/linted.
- Verification method: Local/CI commands, coverage/jscpd reports, build script execution, reviewer structural audit.

### NFR-8: Error handling and observability for a local app
- Requirement: Expected auth/inference/validation failures map from typed codes to clear German messages; raw OAuth/provider payloads, stack traces, tokens, authorization codes, verifiers, and entry contents are never displayed or logged; no unhandled promise rejections/page errors during normal, offline, callback-error, expiry, 401, or retry flows; failed operations leave prior valid state intact.
- Measurable acceptance criteria: Forced auth callback errors, token exchange failure, userinfo failure, expired session, inference errors (401/403/500/network/timeout/invalid), and validation errors show German feedback and produce zero `pageerror` events; console/DOM contain no token/verifier/code/raw provider body; failed mutations leave counts unchanged; retry/manual/dismiss/failed turn state persists across reload/re-login.
- Verification method: Playwright negative/error-flow tests with console/pageerror spies and route mocks; security tests; Vitest typed error tests; reviewer audit.

### NFR-9: Per-user session and local-data isolation (client-side gate)
- Requirement: Authentication state and per-user database selection are derived only from the validated OAuth session (`sub` hash). Before auth completes, no PGlite DB is instantiated and no app route/control is exposed. While user B is authenticated, user A's database is never opened or queried; after logout no user DB remains open (reload closes PGlite). Static Space files remain public by design; this NFR covers app-level isolation only.
- Measurable acceptance criteria: No `vendor/pglite/` request or IndexedDB open before auth; distinct users get distinct data directories; logout+other login shows no prior user's profile/entries/chat; logout+same login restores them; no cross-user request/data in network/DOM; direct navigation/in-memory routing cannot bypass the gate.
- Verification method: Playwright gate/per-user isolation tests, request/IndexedDB inspection, reviewer audit.

## 6. BCE Architecture

### Business components overview
| BC | Status (new/extended/existing) | Responsibility | Layers used |
| --- | --- | --- | --- |
| `hf-auth` | New | HF OAuth PKCE flow, session lifecycle/expiry, login gate and account/logout UI, sessionStorage adapter, typed auth errors/config. | Boundary, Control, Entity |
| `app-shell` | Extended | Auth-gated bootstrap, URL callback handling, per-user DB composition, expiry/401 reload handling, header/account composition, PWA registration, CSP/static shell. | Boundary |
| `local-store` | Extended | Per-user PGlite dataDir lifecycle, migration v2, legacy IndexedDB cleanup, parameterized DB adapter. | Boundary |
| `inference-settings` | Extended | Model-only local configuration and fixed HF Router URL. | Boundary, Control, Entity |
| `chat-nutrition` | Extended | Session-token inference client (fixed URL, 401 mapping), unauthorized turn lifecycle, preserved chat/parser/proposals/fallback. | Boundary, Control, Entity |
| `profile` | Existing (unchanged) | Profile, BMR, goal offset, snapshots; now transparently per-user via injected DB. | Boundary, Control, Entity |
| `daily-log` | Existing (unchanged) | Days, entries, snapshots, totals, traffic light, Today/History UI; per-user via injected DB. | Boundary, Control, Entity |

Dependency rules: boundaries call their own BC controls (or receive callbacks from composition root); controls may call other BC controls only as listed; domain controls use `local-store` boundary via injected DB only; no entity imports boundary modules; no BC depends on `app-shell`; `chat-nutrition` does not import `hf-auth` (receives token provider/expiry callback via injection); `app-shell` composes BC boundaries/controls and never writes SQL or auth protocol parsing itself beyond delegation.

### `hf-auth` (new)
- Boundary:
  - `oauth-browser.js`: browser adapter for OAuth entry points. Reads `window.huggingface.variables`, `window.location`, `window.top`/`window.self`, `fetch`, `crypto.subtle`, timers, `sessionStorage`; builds the app base `redirect_uri`; delegates protocol logic to `oauth-flow`; delegates persistence to `session-store`; triggers navigation/reload via `location.assign`/`location.replace`; installs expiry timer (`setTimeout` with max-delay chunking) and `visibilitychange` expiry re-check; exposes `getAccessToken()` for the current session and an `onSessionEnded` hook. Strips callback query with `history.replaceState`.
  - `session-store.js`: `sessionStorage` adapter under keys `smarter-eat:auth:session`, `smarter-eat:auth:pending`, `smarter-eat:auth:notice`; validates/serializes DTOs via entities; catches storage access failures; never touches localStorage/cookies.
  - `login-gate.js`: German login/loading/error/framed UI with test hooks `login-gate`, `login-button`, `login-status`, `login-error`, `login-open-direct`, accessible alerts/status. Calls provided login/direct-open callbacks; no network/crypto logic.
  - `auth-status.js`: renders signed-in username (`account-status`) and logout button (`logout-button`) using `textContent`; invokes provided logout callback.
- Control:
  - `pkce.js`: pure PKCE/state helpers using injected random bytes and subtle digest: verifier 64 random bytes base64url (86 chars, within RFC 43–128), challenge = base64url(SHA-256(verifier)) without padding, state = 32 random bytes base64url, `subKey = hex(SHA-256(sub))`.
  - `oauth-flow.js`: stateless functions:
    - `resolveOAuthConfig(variables)` via entity;
    - `buildAuthorizeRequest({config, redirectUri, now, crypto}) -> {authorizeUrl, pending}` (pending includes TTL timestamp);
    - `completeAuthorization({code, state, pending, config, redirectUri, now, fetchImpl}) -> Promise<AuthSession>` (validates pending/state/TTL/redirect, builds token form including `client_id` and no client secret, sends `credentials: 'omit'`, validates token/scope, fetches userinfo, builds AuthSession);
    - `revokeSession({session, config, fetchImpl}) -> Promise<void>` (best-effort form POST with `keepalive`, `credentials: 'omit'`, swallows network errors).
  - `session-lifecycle.js`: validates/restores session from store against `now`; exposes active session; schedules/checks expiry; clears session/pending idempotently; sets one-time notice (`expired`/`unauthorized`); invokes `onSessionEnded(reason)` once; never logs secrets.
- Entities:
  - `auth-session.js`: immutable `AuthSession` with `{accessToken, expiresAt, user: {subKey, username, displayName}, scope}`, validation invariants (non-empty token, finite future-or-valid expiry at creation, 64-hex subKey), `isExpired(now)`, `isAuthorizedForInference()`, `dataDir() -> 'idb://smarter-eat-user-'+subKey`, serialization for sessionStorage, no console/error stringification of token.
  - `oauth-config.js`: constants `OAUTH_ENDPOINTS`, `REQUIRED_SCOPE='inference-api'`; `resolveOAuthConfig(variables)` normalizes client id/scopes (array/string), requires client id and `inference-api`; returns frozen config and typed `AuthError`.
  - `auth-error.js`: typed `AuthError` with `kind`/`code`/`status?` from fixed set (`config_missing`, `state_mismatch`, `pending_missing`, `pending_expired`, `callback_denied`, `exchange_failed`, `token_invalid`, `scope_missing`, `userinfo_failed`, `network`, `expired`, `unauthorized`, `storage_unavailable`) and safe German message defaults; never stores raw response bodies/tokens.
- Dependencies / allowed calls: boundaries → own control/entities; control → own entities + injected crypto/fetch/clock ports; no dependency on other domain BCs or local-store. `app-shell` calls auth boundary and passes session credentials/token provider into composition; `chat-nutrition` receives callbacks only.
- File placement:
  - `src/smarter-eat/hf-auth/boundary/oauth-browser.js`
  - `src/smarter-eat/hf-auth/boundary/session-store.js`
  - `src/smarter-eat/hf-auth/boundary/login-gate.js`
  - `src/smarter-eat/hf-auth/boundary/auth-status.js`
  - `src/smarter-eat/hf-auth/control/pkce.js`
  - `src/smarter-eat/hf-auth/control/oauth-flow.js`
  - `src/smarter-eat/hf-auth/control/session-lifecycle.js`
  - `src/smarter-eat/hf-auth/entity/auth-session.js`
  - `src/smarter-eat/hf-auth/entity/oauth-config.js`
  - `src/smarter-eat/hf-auth/entity/auth-error.js`

### `app-shell` (extended)
- Boundary: `app-shell.js` becomes the authenticated composition root:
  1. On bootstrap, invokes auth boundary to handle any callback (`handleCallbackIfPresent`) or restore a stored session; always cleans callback query.
  2. While unauthenticated/invalid callback, renders `login-gate` only and registers no DB/domain controls; framed mode shows direct-open guidance; login callback requests navigation; gate notices consumed once.
  3. On valid session, calls local-store legacy cleanup (best-effort), creates PGlite DB with `session.dataDir()` through vendored loader, constructs BC controls with injected DB, creates chat control with `accessTokenProvider` and `onAuthExpired`, mounts header (title, account status/logout, status badges, navigation), routes (Heute/Verlauf/Profil/Einstellungen), and registers service worker.
  4. On logout: invokes auth logout (best-effort revoke, clear pending/session), reloads to base URL (closes PGlite); on expiry/401: clears session, stores notice, reloads to base URL; app never keeps another user's DB open after transition.
  5. Passes fixed model config and token provider to inference composition; never reads/writes tokens directly except via auth boundary callback.
  - `pwa-registration.js` unchanged except wiring after auth render; all labels remain German.
- Control/Entities: none.
- Dependencies / allowed calls: app-shell boundary composes `hf-auth` boundary, `local-store` boundary, other BC boundaries/controls (view mounts); no SQL/business formulas; no other BC depends on app-shell.
- File placement:
  - `src/smarter-eat/app-shell/boundary/app-shell.js`
  - `src/smarter-eat/app-shell/boundary/pwa-registration.js`
  - `index.html`, `manifest.webmanifest`, `sw.js`, `styles/app.css` (login gate/account styles)

### `local-store` (extended)
- Boundary:
  - `pglite-loader.js`: vendored PGlite loader; `createPGlite(dataDir)` requires explicit non-empty `dataDir` (no legacy default).
  - `local-database.js`: `createLocalDatabase({PGliteClass, dataDir})` requires explicit `dataDir` (no default `idb://smarter-eat`), runs versioned migrations, provides `query/one/many/transaction/close`.
  - `migrations.js`: `SCHEMA_VERSION = 2`; keeps v1 immutable; adds transactional v2 dropping `inference_config.base_url`/`api_token` and updating `chat_turn.error_kind` check to include `unauthorized`; idempotent via runner.
  - `legacy-data.js`: `removeLegacyLocalData({ indexedDBImpl }) -> Promise<{removed: string[]}>` best-effort deletes exact legacy IndexedDB names `'/pglite/smarter-eat'` and `'smarter-eat'` (via `indexedDB.databases()` when available or `deleteDatabase`; ignores unavailable/errors; never deletes `smarter-eat-user-*`).
- Control / Entities: none.
- Dependencies / allowed calls: called by app-shell boundary for initialization/cleanup and domain controls via injected DB/executor. No dependency on `hf-auth` or domain BCs.
- File placement:
  - `src/smarter-eat/local-store/boundary/pglite-loader.js`
  - `src/smarter-eat/local-store/boundary/local-database.js`
  - `src/smarter-eat/local-store/boundary/migrations.js`
  - `src/smarter-eat/local-store/boundary/legacy-data.js`

### `inference-settings` (extended)
- Boundary: `inference-settings-form.js` renders only model input (`inference-model`), save (`inference-save`), status (`inference-status`), error (`inference-error`), and non-editable fixed URL text (`inference-fixed-url` = `https://router.huggingface.co/v1`). Removes `inference-base-url`, `inference-token`, `inference-clear-token`, token handling/placeholders, and URL/token validation messages. German copy: "Basis-URL (fest): https://router.huggingface.co/v1" and note that the logged-in HF account is used for inference; model stored locally. Error messages: `INVALID_MODEL` → "Bitte gib ein Modell an (maximal 200 Zeichen)."
- Control: `provider-configuration.js` — `createProviderConfiguration({ db })`:
  - `getConfiguration(): Promise<InferenceConfig>` (ensures row id=1 with model `''`);
  - `getForDisplay(): Promise<{model: string}>`;
  - `saveConfiguration({ model }): Promise<InferenceConfig>` (validates trimmed non-empty model ≤200 via entity; prepared UPDATE `inference_config SET model=$1, updated_at=now() WHERE id=1 RETURNING *`);
  - `isConfigured(): Promise<boolean>` (model non-empty).
- Entities: `inference-config.js` — `INFERENCE_BASE_URL = 'https://router.huggingface.co/v1'`, `INFERENCE_CHAT_COMPLETIONS_URL = `${INFERENCE_BASE_URL}/chat/completions``; `InferenceConfig` with `{model, updatedAt}`, `normalizeModel` (trimmed ≤200), `isConfigured()` model non-empty, `chatCompletionsUrl()` fixed; no token/url fields or normalizers.
- Dependencies / allowed calls: boundary → own control; control → own entity + local-store; chat-nutrition control calls `getConfiguration`/`isConfigured`. No other dependencies.
- File placement:
  - `src/smarter-eat/inference-settings/boundary/inference-settings-form.js`
  - `src/smarter-eat/inference-settings/control/provider-configuration.js`
  - `src/smarter-eat/inference-settings/entity/inference-config.js`

### `chat-nutrition` (extended)
- Boundary:
  - `inference-client.js`: `createInferenceClient({ fetchImpl, timeoutMs })`; `sendChatCompletion({ config, messages, isOnline, accessToken })` uses fixed `${INFERENCE_BASE_URL}/chat/completions`, requires configured model and non-empty accessToken (otherwise `InferenceError('unauthorized')`), sends `Authorization: Bearer <accessToken>` + `{model, messages, stream:false}`, no token in body/URL/errors; maps 401 → `unauthorized` with status, other non-2xx → `http` with status, fetch failure/timeout/invalid envelope as before. Returns content envelope as baseline.
  - `chat-view.js`/`manual-fallback-form.js`: availability remains model-config + online; renders unauthorized failures via updated German messages and existing Retry/manual/dismiss controls. `turnFailureMessage` maps `unauthorized`.
- Control: `chat-conversation.js` — factory adds `accessTokenProvider` (required async/sync function returning token string) and optional `onAuthExpired` callback, injected by app-shell:
  - Before each inference call, get token from provider; provider errors (`AUTH_EXPIRED`/`AUTH_REQUIRED`) or missing token become `InferenceError('unauthorized')`.
  - On any failure, persist failed turn as before (`error_kind` now includes `unauthorized`, `error_status` 401 where available); after persistence, if failure kind is `unauthorized`, invoke `onAuthExpired` once (best-effort, after DB update) and return updated state.
  - `sendMessage`/`retryTurn` use config model + token per request; no token/config URL persistence. Baseline validation/proposal/manual/dismiss behavior preserved; unconfigured message updated.
- Entities: `inference-error.js` adds kind `unauthorized` → code `INFERENCE_UNAUTHORIZED`, message "Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an."; existing kinds/codes unchanged.
- Dependencies / allowed calls: boundary → own control; control → own entities + `inference-settings` control + `daily-log` control (mutations) + injected `inferenceClient` + injected token provider/expiry callback. No import of `hf-auth`; no hf-auth dependency back into chat.
- File placement (changed files):
  - `src/smarter-eat/chat-nutrition/boundary/inference-client.js`
  - `src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js`
  - `src/smarter-eat/chat-nutrition/boundary/chat-view.js`
  - `src/smarter-eat/chat-nutrition/control/chat-conversation.js`
  - `src/smarter-eat/chat-nutrition/entity/inference-error.js`

### Cross-component flows and contracts

1. **Unauthenticated load/callback**: `index.html` → `app-shell` → `hf-auth/oauth-browser` → callback/restore. No session → render `login-gate` only; no PGlite; no domain controls.
2. **Login**: login gate → auth boundary `startLogin` → `oauth-flow.buildAuthorizeRequest` + `session-store.savePending` → navigate to HF authorize → callback → `oauth-flow.completeAuthorization` (PKCE token exchange + userinfo + sub hash) → `session-store.saveSession` → clean URL → `app-shell` starts authenticated app.
3. **Authenticated startup**: session restored → `local-store.removeLegacyLocalData` (best-effort) → `createLocalDatabase({PGliteClass, dataDir: session.dataDir()})` → migration v2 → compose profile/inference-settings/daily-log/chat with token provider → render header/routes → SW registration.
4. **Chat inference**: `chat-view` → `chat-conversation.sendMessage` → `providerConfiguration.getConfiguration()` (model only) → `accessTokenProvider()` (session token) → `inference-client` POST fixed router URL with bearer token → parser/proposal persistence.
5. **401/expiry/logout**: inference 401 → `chat-conversation` marks turn failed → `onAuthExpired` → lifecycle clears `sessionStorage` + notice → app-shell reloads base URL → login gate. Timer/visibility expiry or logout uses same clear/reload path (logout best-effort revoke). Same user re-login reopens their database and preserves failed turn.
6. **Other baseline flows** (profile save/Today refresh, proposal confirm transaction, manual fallback, past-day edit) are unchanged except DB is per-user and startup is auth-gated.

## 7. Data and Interface Contracts

### 7.1 OAuth/OIDC HTTP contract

- Provider origin: `https://huggingface.co`; endpoints:
  - `authorization_endpoint`: `https://huggingface.co/oauth/authorize`
  - `token_endpoint`: `https://huggingface.co/oauth/token`
  - `userinfo_endpoint`: `https://huggingface.co/oauth/userinfo`
  - `revocation_endpoint`: `https://huggingface.co/oauth/revoke`
- Space variables consumed (public only):
  - `OAUTH_CLIENT_ID` (required non-empty)
  - `OAUTH_SCOPES` (string space-separated or array; normalized; must contain `inference-api`; if absent fallback `"openid profile inference-api"`)
  - `OPENID_PROVIDER_URL` (not trusted for endpoint routing; endpoints are fixed per A3)
  - No `OAUTH_CLIENT_SECRET`/`SPACE_SIGNING_SECRET` is read, stored, or transmitted.
- Authorize request (top-level navigation, same tab):
  - Query params: `client_id`, `response_type=code`, `redirect_uri` (app base URL without query/hash, e.g. `https://<space>.static.hf.space/` or test `/smarter-eat/`), `scope` (normalized scopes), `state` (base64url 32 random bytes), `code_challenge` (base64url SHA-256 of verifier, no padding), `code_challenge_method=S256`. No `client_secret`.
- Callback at `redirect_uri`: query contains `code`+`state` or `error`(+optional `error_description`). App validates; displays only safe German mapping (`access_denied` → cancelled; other error → generic failure) and never renders raw `error_description`; always strips query via `history.replaceState` to base URL after handling.
- Token exchange:
  - `POST https://huggingface.co/oauth/token`
  - Headers: `Content-Type: application/x-www-form-urlencoded`, `Accept: application/json`; `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`.
  - Body (`URLSearchParams`): `grant_type=authorization_code`, `code`, `redirect_uri`, `code_verifier`, `client_id`. No `client_secret`, no Basic auth.
  - Response JSON expected: `{access_token: string, expires_in: number, token_type?: string, scope?: string, id_token?: string}`. Validate `access_token` non-empty; `expires_in` finite > 0; if `token_type` present must equal `bearer` case-insensitively; if `scope` present its space-separated tokens must include `inference-api`. `id_token` is not parsed/validated by the app; userinfo is authoritative for identity. Non-2xx/invalid JSON/shape → `AuthError('exchange_failed'|'token_invalid'|'scope_missing')`, no body/token exposed.
- Userinfo:
  - `GET https://huggingface.co/oauth/userinfo`
  - Headers: `Authorization: Bearer <access_token>`, `Accept: application/json`; `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`.
  - Validate object with non-empty string `sub`; optional `preferred_username`, `name` strings; `picture` is ignored/not loaded (no cross-origin image). Compute `subKey = lowercaseHex(SHA-256(UTF-8(sub)))` and discard raw `sub` from persisted session (entity keeps hash only; username/displayName optional).
- Revoke (logout best-effort):
  - `POST https://huggingface.co/oauth/revoke`
  - Form body: `token=<access_token>`, `client_id`, `token_type_hint=access_token`; `Content-Type: application/x-www-form-urlencoded`, `credentials: 'omit'`; `keepalive: true`; failure ignored; session cleared regardless.
- Session timing: `expiresAt = now + expires_in * 1000`. Expiry timer duration capped for `setTimeout` limits and re-scheduled; visibility change re-checks `Date.now() >= expiresAt`. No refresh flow.

### 7.2 SessionStorage contract (logs/errors never include values)

| Key | Value shape | Lifecycle |
| --- | --- | --- |
| `smarter-eat:auth:pending` | `{"state":string,"codeVerifier":string,"redirectUri":string,"createdAt":number}` | Written on login start; TTL 10 min; cleared after callback attempt (success/failure), expiry, or logout; never localStorage/cookies. |
| `smarter-eat:auth:session` | `{"accessToken":string,"expiresAt":number,"scope":string,"user":{"subKey":string,"username":string,"displayName":string}}` | Written only after valid token+userinfo; restored same tab; cleared on logout/401/expiry; no localStorage/cookies/IDB/cache. |
| `smarter-eat:auth:notice` | `"expired"` or `"unauthorized"` | One-time gate notice set before expiry/401 reload; cleared when gate renders; not sensitive. |

### 7.3 Local database schema (migration v2)

Per-user PGlite dataDir: `idb://smarter-eat-user-<subKey>` (`subKey` = 64 lowercase hex chars). Migration v1 remains defined; each new per-user database applies v1 then v2. v2 static DDL (executed transactionally by runner, recorded as version 2):

```sql
ALTER TABLE inference_config DROP COLUMN IF EXISTS base_url;
ALTER TABLE inference_config DROP COLUMN IF EXISTS api_token;
ALTER TABLE chat_turn DROP CONSTRAINT IF EXISTS chat_turn_error_kind_check;
ALTER TABLE chat_turn ADD CONSTRAINT chat_turn_error_kind_check
  CHECK (error_kind IN ('unconfigured','offline','network','timeout','http','unauthorized','invalid_response'));
```

Resulting `inference_config`: `id INTEGER PRIMARY KEY CHECK (id = 1)`, `model TEXT NOT NULL DEFAULT ''`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`; seeded row `id=1, model=''` from v1. No `base_url` or `api_token` columns remain. `chat_turn.error_kind` accepts `unauthorized`. All other v1 tables/constraints/indexes (profile, day, entries, chat, proposals, schema_migration) remain unchanged. `SCHEMA_VERSION = 2`; migrations remain idempotent (runner checks applied versions/transaction), DDL static, DML parameterized. Legacy `idb://smarter-eat` is not migrated/opened.

### 7.4 Control/interface contracts (signatures/DTOs)

```text
hf-auth:
  resolveOAuthConfig(variables) -> OAuthConfig
  buildAuthorizeRequest({config, redirectUri, now, crypto}) -> {authorizeUrl, pending}
  completeAuthorization({code, state, pending, config, redirectUri, now, fetchImpl}) -> Promise<AuthSession>
  revokeSession({session, config, fetchImpl}) -> Promise<void>
  createSessionLifecycle({sessionStore, now, timers, onSessionEnded}) ->
    {restore(), getSession(), getAccessToken(), clear(reason), scheduleExpiry(), dispose()}
  AuthSession: {accessToken, expiresAt, scope, user{subKey,username,displayName}};
    isExpired(now), isAuthorizedForInference(), dataDir(), toJSON()

local-store:
  createLocalDatabase({PGliteClass, dataDir}) // explicit dataDir required
  removeLegacyLocalData({indexedDBImpl?}) -> Promise<{removed:string[]}>

inference-settings:
  getConfiguration(): Promise<InferenceConfig>
  getForDisplay(): Promise<{model:string}>
  saveConfiguration({model}): Promise<InferenceConfig>
  isConfigured(): Promise<boolean>

chat-conversation factory:
  createChatConversation({db, dailyLog, providerConfiguration, inferenceClient,
    accessTokenProvider, onAuthExpired?, now?})
  inferenceClient.sendChatCompletion({config, messages, isOnline, accessToken}) -> Promise<string>

app-shell auth wiring:
  accessTokenProvider = async () => auth.getAccessToken() // throws AUTH_REQUIRED/AUTH_EXPIRED
  onAuthExpired = () => appShell.authSessionEnded('unauthorized') // clear session+notice, reload base
```

`ChatStateDTO` availability remains `available|unconfigured|offline`; failed turn error kinds include `unauthorized`; boundaries never receive raw SQL rows containing credentials or OAuth responses.

### 7.5 Inference HTTP contract and German error messages

- Request: fixed `POST https://router.huggingface.co/v1/chat/completions`; headers `Content-Type: application/json`, `Authorization: Bearer <session accessToken>`; body `{ "model": "<saved model>", "messages": [{"role":"system","content":"<system prompt>"}, ...last ≤20 persisted messages up to current/retry user message], "stream": false }`.
- Timeout: 30,000 ms via `AbortController`; timeout → `InferenceError('timeout')`. Response as baseline: HTTP 2xx JSON `choices[0].message.content`; 401 → `InferenceError('unauthorized', {status:401})`; other non-2xx (including 403) → `InferenceError('http', {status})`; fetch failure → `network`; `navigator.onLine === false` → `offline`; missing/malformed envelope → `invalid_response`. Model content JSON schema unchanged from baseline (clarification/proposal).
- German messages (boundary/error contracts):
  - `INFERENCE_UNCONFIGURED`: "Die KI ist nicht konfiguriert. Bitte speichere ein Modell in den Einstellungen oder erfasse Einträge manuell."
  - `INFERENCE_OFFLINE`: "Du bist offline. Die KI ist nicht erreichbar; du kannst Einträge manuell erfassen." (unchanged)
  - `INFERENCE_NETWORK`/`INFERENCE_HTTP`: "Die KI-Anfrage ist fehlgeschlagen. Bitte erneut versuchen oder Einträge manuell erfassen." (unchanged)
  - `INFERENCE_TIMEOUT`/`INFERENCE_INVALID_RESPONSE`: existing messages unchanged.
  - `INFERENCE_UNAUTHORIZED`: "Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an."
  - Chat turn failure maps `unauthorized` to the same expired message.
  - Login gate: heading "Anmeldung erforderlich"; description "Melde dich mit deinem Hugging Face Konto an. Deine Daten werden pro Konto nur lokal in diesem Browser gespeichert."; button "Mit Hugging Face anmelden"; loading "Anmeldung mit Hugging Face läuft …"; framed guidance "Bitte öffne smarterEat in einem neuen Tab, um dich anzumelden." link "In neuem Tab öffnen"; logout button "Abmelden"; account prefix "Angemeldet als".
  - Auth errors: `config_missing` → "Die Hugging-Face-Anmeldung ist in dieser Umgebung nicht konfiguriert."; `callback_denied` → "Die Anmeldung wurde abgebrochen."; `network` (callback) → "Die Anmeldung erfordert eine Internetverbindung."; `expired` notice → "Deine Sitzung ist abgelaufen. Bitte melde dich erneut an."; `unauthorized` notice → "Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an."; other state/exchange/token/userinfo/scope failures → "Die Anmeldung mit Hugging Face ist fehlgeschlagen. Bitte versuche es erneut."; storage unavailable → "Der Browser erlaubt keinen Sitzungsspeicher. Bitte passe die Browsereinstellungen an.".

### 7.6 Hugging Face Space metadata and static build contract

Root `README.md` YAML front matter (values fixed except decorative fields):

```yaml
---
title: smarterEat
emoji: 🥗
colorFrom: green
colorTo: blue
sdk: static
app_file: dist/index.html
app_build_command: npm run build:space
hf_oauth: true
hf_oauth_expiration_minutes: 480
hf_oauth_scopes:
  - inference-api
---
```

`npm run build:space` → `node scripts/build-space.js`: cleans `dist/`, copies runtime only into `dist/`: `index.html`, `manifest.webmanifest`, `sw.js`, `styles/`, `icons/`, `src/`, `vendor/`. `dist/` added to `.gitignore`, `eslint.config.js` ignores, and `.jscpd.json` ignores; `scripts/**/*.js` receives Node globals in ESLint. `.github/workflows/pages.yml` removed; CI/CodeQL unchanged. `index.html` CSP updated exactly per NFR-1.

## 8. Implementation Plan

**Ownership:** The **implementer owns production files only** (`src/**`, `index.html`, `sw.js`, `styles/**`, `manifest.webmanifest`, root docs/config/build script/workflows). The **tester owns test files only** (`tests/**`, including test helpers/static server/configs). Implementer must not edit tests; tester must not edit production. Tester updates existing baseline tests and adds new auth/space tests after/alongside implementation per the test plan.

Ordered production changes:

1. **Deployment/static Space packaging**
   - Add YAML front matter to `README.md` (§7.6); update deployment/security/PGlite/auth architecture sections to HF Space, OAuth gate, per-user DB, sessionStorage, fixed URL/model-only, direct static URL/iframe note, legacy reset; update `AGENT.md` deployment row.
   - Add `scripts/build-space.js` (Node built-in copy, clean `dist`, required-runtime check) and `package.json` script `"build:space": "node scripts/build-space.js"`.
   - Add `dist/` to `.gitignore`, `eslint.config.js` ignores, `.jscpd.json` ignores; add `scripts/**/*.js` Node globals in `eslint.config.js`.
   - Delete `.github/workflows/pages.yml`.
2. **local-store boundary**
   - Update `migrations.js` with v2 migration and `SCHEMA_VERSION=2`.
   - Update `pglite-loader.js`/`local-database.js` to require explicit `dataDir` (remove legacy default).
   - Add `legacy-data.js` best-effort legacy IndexedDB cleanup.
3. **hf-auth BC**
   - Add entities (`auth-session.js`, `oauth-config.js`, `auth-error.js`), controls (`pkce.js`, `oauth-flow.js`, `session-lifecycle.js`), boundaries (`session-store.js`, `oauth-browser.js`, `login-gate.js`, `auth-status.js`) per §6.
   - Add German gate/account styles to `styles/app.css`.
4. **inference-settings BC**
   - Rewrite `inference-config.js` model-only + fixed URLs; update `provider-configuration.js` SQL/API; update `inference-settings-form.js` to model-only UI, fixed URL text, German copy, remove token/base-url/clear controls.
5. **chat-nutrition BC**
   - Update `inference-error.js` with `unauthorized` kind/code/message.
   - Update `inference-client.js` fixed URL, accessToken argument/check, 401 mapping, body/header safety.
   - Update `chat-conversation.js` for injected token provider/onAuthExpired; persist failed turn then trigger auth expiry on unauthorized; update unconfigured message and token handling; preserve all baseline state transitions.
   - Update `manual-fallback-form.js`/`chat-view.js` messages and `turnFailureMessage` for `unauthorized` (no token/API/config assumptions).
6. **app-shell integration**
   - Rework `app-shell.js` bootstrap: callback/restore flow before DB; login gate vs authenticated app; legacy cleanup; per-user `dataDir`; token provider/onAuthExpired injection; header account status/logout; expiry/logout/401 reload handling; SW registration after auth; preserve all routes/views/profile/chat composition; ensure no DB/domain work unauthenticated.
   - Ensure `pwa-registration.js` remains compatible.
7. **Static shell/security/PWA**
   - Update `index.html` CSP meta exactly per NFR-1 (keep relative module script, no inline app scripts/styles).
   - Update `sw.js`: bump `CACHE_VERSION` to `'v2'`, add all new runtime files (auth modules, etc.) to `PRECACHE_URLS`, keep same-origin GET cache rules and cross-origin/non-GET bypass; update comments/docs.
   - Ensure all new files under `src/`/`styles/` are in precache; keep manifest unchanged.
8. **Verification before handoff to tester**
   - Run `npm run lint` and `npm run duplication`; run `npm run build:space` and inspect `dist/`; manually review imports/dependencies against BCE rules and no secret/console/unsafe DOM usage.
   - Do not modify `tests/**`; coordinate tester updates for auth helpers, OAuth route mocks, model-only settings tests, Space/precache checks, security allowed origins/sessionStorage tests, and new auth/isolation tests.

## 9. Test Plan and Traceability

Tester owns all files under `tests/**` and updates are required; test helpers must authenticate by default. Recommended helper approach: a new `tests/helpers/auth.js` (or extension of `tests/helpers/app.js`) that injects `window.huggingface.variables` via `page.addInitScript`, mocks `https://huggingface.co/oauth/authorize` (redirect back with `code`/`state`), `https://huggingface.co/oauth/token`, `https://huggingface.co/oauth/userinfo`, `https://huggingface.co/oauth/revoke`, and `https://router.huggingface.co/v1/chat/completions` via `page.route`; supports configurable `sub`/username/scope/expires_in/error status; signs in through the UI or seeds only `sessionStorage` for non-auth tests; handles subpath `/smarter-eat/` redirect URIs. Existing `configureAi` becomes model-only (no base URL/token); static server must serve app under subpath and optionally a parent wrapper page for iframe-mode tests. Security tests allow `https://huggingface.co` and `https://router.huggingface.co` origins, permit the access token only in the documented sessionStorage key, and scan updated CSP/source rules. Existing tests must be updated rather than deleted where behavior is preserved.

### Unit tests (Vitest, Node; production control/entity modules)
- `tests/unit/hf-auth/pkce.test.js`: verifier length/charset, challenge known-vector/base64url no padding, state randomness/uniqueness, `subKey` hex SHA-256.
- `tests/unit/hf-auth/oauth-config.test.js`: missing client id, scopes string/array normalization, missing `inference-api` rejected, fallback scopes, no secret usage.
- `tests/unit/hf-auth/oauth-flow.test.js` (mocked fetch/crypto/now): authorize URL params; pending TTL; complete valid callback token form includes client_id/verifier/redirect_uri, excludes client_secret, credentials omit; userinfo bearer; session fields/expiry; sub-only hash; token validation failures (missing token, bad expires_in, bad token_type, scope without inference-api); callback error/state mismatch/expired/missing pending; non-2xx exchange/userinfo/network failures; revoke fields/keepalive and swallowed failure; error objects never contain tokens/bodies.
- `tests/unit/hf-auth/auth-session.test.js` / `session-lifecycle.test.js`: session invariants, expiry check, dataDir naming, restore valid/expired/malformed, clear idempotence, timer callback once, visibility recheck, notice handling, sessionStorage unavailable.
- `tests/unit/local-store/migrations.test.js`: fresh DB v1+v2, v1→v2 upgrade preserving model/domain data and dropping token columns, unauthorized error_kind accepted, migration idempotency/rollback; userDataDir helper; legacy cleanup exact-name behavior with mocked IndexedDB (only legacy names, errors ignored).
- `tests/unit/inference-settings/inference-config.test.js` / `provider-configuration.test.js`: model trim/max/requires nonempty, fixed URL method, configured only by model, get/save persistence with model-only SQL/DTO, no token/url fields.
- `tests/unit/chat-nutrition/inference-client.test.js`: fixed URL/header/body, token required, 401→unauthorized with status, 403→http, timeout/network/invalid behavior, no token in errors/body/URL.
- `tests/unit/chat-nutrition/inference-error.test.js` / `chat-conversation.test.js`: unauthorized kind/code/message; token provider called per request; missing/expired provider throws → failed turn unauthorized + `onAuthExpired` once after persistence; unconfigured uses new message; existing send/retry/manual/dismiss/proposal regression coverage remains green; `turnFailureMessage` unauthorized German string.
- Build-script unit test (tester-owned, e.g. `tests/unit/space/build-space.test.js`): run production build script in temp/output check (or inspect its output) ensuring exact runtime-only file set and missing-source failure; no test edits by implementer.

### E2E tests (Playwright Chromium, authenticated helper; existing specs updated)
- `tests/e2e/auth.spec.js`:
  - Gate/no-DB: clean context → German gate visible, no `today-view`/nav/profile, no `/vendor/pglite/` request, no IndexedDB open/PGlite (network/DOM/db checks).
  - Login flow: click sign-in top-level → authorize URL asserts client_id/scope/inference-api/redirect_uri/state/S256 challenge; pending stored; callback returns code/state → token POST fields (no secret, credentials), userinfo GET bearer, session stored, URL cleaned (`?` removed), app/profile gate renders; page errors/CSP violations zero.
  - Negative callbacks: `error=access_denied`, missing/mismatched/expired state, missing pending, token 400/invalid JSON/missing scope/wrong token_type, userinfo error/network offline → gate German error/no session/no app/URL cleaned/no leaks.
  - Session lifetime: valid session reload online/offline same tab restores; new tab (new page in same context or new context? "new tab" same browser context has separate sessionStorage; test `context.newPage()`) shows gate; advance clock to expiry → session cleared/gate/notice; visibilitychange expiry; logout calls revoke (mocked), clears session, returns gate, no data deletion; config missing variables error; iframe wrapper page shows direct-open `target=_blank` and login does not navigate iframe.
  - Security/leaks: token/verifier/code absent from localStorage, cookies, DOM, cleaned URL, console, IndexedDB, Cache Storage; present only in documented sessionStorage key while active; CSP blocks injected inline script after meta; normal flows no CSP violations; no client secret in source/requests.
- `tests/e2e/per-user-data.spec.js`:
  - Login A (subA) → create profile/entry/chat; logout; login B (subB) → profile gate, no A data; create B data; logout; login A → A data restored, B not visible; assert distinct PGlite IndexedDB names containing hashed sub; token absent from IndexedDB/PGlite.
  - Seed legacy IndexedDB DBs `/pglite/smarter-eat` (or `smarter-eat`) before auth; login → legacy DB deletion attempted/removed when possible, per-user DB untouched; no migration/access of legacy data.
- `tests/e2e/inference-settings.spec.js` (updated):
  - Model-only initial state/fixed URL text/no token or base URL controls/no clear token; save valid model persists per user/reload; blank/overlong error leaves state; migration/schema checks; new German copy.
- `tests/e2e/chat-inference.spec.js` (new or updated chat specs):
  - Mock router response; send message asserts fixed URL/bearer session token/body model/messages/no token in body; clarification/proposal/reload persistence; token never leaked.
  - 401: failed turn persisted kind unauthorized/status 401, session cleared, gate with unauthorized notice; re-login same user → failed turn visible, retry success exactly one response, manual fallback works; no auto requests. 403/500/network/timeout/invalid response → generic failure/Retry/manual form/no logout; offline preemptive fallback; unconfigured (no model) German notice; existing retry/dismiss/manual/request-count regression.
- `tests/e2e/space-deployment.spec.js` (new/replaces Pages workflow test):
  - README front matter values; `pages.yml` absent, CI/CodeQL present; `.gitignore`/eslint/jscpd include `dist`; build script output exact runtime files including manifest; all runtime URLs relative; no external asset URLs; CSP exact allowed hosts; source scan no unsafe DOM/eval/console/client_secret/old `inference-base-url`/`inference-token` markup; precache list includes every runtime file (including auth modules); service worker cache version bumped and cross-origin/OAuth/inference not cached.
- Existing e2e suites updated with authenticated helper and model-only config: `app-shell.spec.js` (including no legacy default DB, per-user dataDir behavior via production modules), `profile.spec.js`, `daily-log`/`today`/`history`/`data-integrity`, `chat-fallback.spec.js`, `proposal` tests, `offline-pwa.spec.js` (offline valid-session reload works; offline new tab/no session gate; cache token absence; precache completeness), `compatibility.spec.js` (replaces Pages workflow expectation with HF Space metadata/build; German labels; relative URLs; 360px), `accessibility.spec.js` (login gate idle/loading/error, framed gate, account/logout, all authenticated views, keyboard sign-in mock/logout/profile/settings/chat, axe), `security.spec.js` (updated allowed origins/CSP/storage rules, auth/session token leak checks, OAuth error body not exposed, XSS/injection/validation regressions), `performance.spec.js` (gate no-PGlite quick render, authenticated init timings, no sync blocking in hashing/auth), `offline-pwa.spec.js`.

### Traceability matrix
| Requirement | Planned tests |
| --- | --- |
| FR-1 | `app-shell.spec.js` subpath/relative/no-CDN; `auth.spec.js` gate-no-DB/profile gate; `space-deployment.spec.js` build/static scan |
| FR-2 | `hf-auth` unit suites; `auth.spec.js` login/callback/negative/session/expiry/logout/iframe/leaks; `security.spec.js` |
| FR-3 | `auth-session`/`local-store` unit; `per-user-data.spec.js`; `app-shell.spec.js`; `legacy-data` unit |
| FR-4 | `migrations.test.js`; persistence/re-init in `app-shell.spec.js`/`data-integrity.spec.js`; security network checks |
| FR-5 | existing `profile` unit tests + authenticated profile e2e |
| FR-6 | existing BMR unit tests + profile/Today BMR e2e |
| FR-7 | existing `GoalOffset`/`Day` unit tests + Today/profile e2e |
| FR-8 | existing entry validation unit + past/today entry e2e |
| FR-9 | snapshot/history e2e + data-integrity regression |
| FR-10 | `TrafficLight`/`Day` unit + Today/traffic e2e |
| FR-11 | `inference-config`/`provider-configuration` unit; updated `inference-settings.spec.js`; migration tests |
| FR-12 | `inference-client`/parser/chat unit; `chat-inference.spec.js`; security request assertions |
| FR-13 | existing proposal unit/Playwright/data-integrity updated with auth |
| FR-14 | `inference-error`/`chat-conversation` unit; `chat-inference.spec.js` 401/403/failure/retry/manual/dismiss; `chat-fallback.spec.js` |
| FR-15 | authenticated Today/profile/entry Playwright; account header assertions; axe/keyboard |
| FR-16 | authenticated history/date/backfill/future rejection tests |
| FR-17 | `offline-pwa.spec.js` (offline reload/new tab/cache lists/token absence); SW static checks; `space-deployment.spec.js` |
| FR-18 | build-script unit test; `space-deployment.spec.js` metadata/workflow/gitignore; manual HF Space smoke; reviewer docs |
| NFR-1 | `security.spec.js` updated; `auth.spec.js` leak/CSP tests; source scan; reviewer |
| NFR-2 | injection e2e + migration tests + reviewer |
| NFR-3 | `performance.spec.js`; auth request-count/timing assertions |
| NFR-4 | migration/idempotency/rollback/data-integrity; auth negative/lifecycle tests |
| NFR-5 | `accessibility.spec.js` (+axe across gate/app states), keyboard/viewport tests |
| NFR-6 | `compatibility.spec.js`, German label checks, subpath/viewport, static metadata/build, manual HF smoke |
| NFR-7 | `npm run check`, coverage/jscpd reports, lint/build-script checks, reviewer BCE audit |
| NFR-8 | error/negative/offline/callback/401 tests with console/pageerror spies; security tests; unit errors |
| NFR-9 | `auth.spec.js` no-DB-before-auth; `per-user-data.spec.js` isolation; IndexedDB/network inspection |

## 10. Quality Gates and Verification

- Repository gates (from README/package): `npm ci`, `npm run lint`, `npm run duplication`, `npm run test:unit`, `npm run test:e2e`, `npm audit --omit=dev --audit-level=high`, `npm run check`.
- New static Space check: `npm run build:space` exits 0 and `dist/` contains only runtime files/directories including `manifest.webmanifest`; no `dist/` tracked.
- Static security checks: `index.html` CSP matches §NFR-1 exact allowed hosts/directives; no inline app scripts/styles; no unsafe DOM/eval; no `console.*`; no `client_secret`/secret constants in runtime; no `inference-base-url`/`inference-token`/`inference-clear-token` UI; no runtime default `idb://smarter-eat` usage (only legacy cleanup constants).
- Functional E2E: all baseline FRs pass under authenticated helper with model-only settings; new auth/per-user/401/offline/Space suites pass; zero page errors/CSP violations in normal flows.
- Non-functional E2E: token/verifier/code leak scans (only allowed sessionStorage key), network origins restricted to app + `huggingface.co` + `router.huggingface.co`, axe/keyboard/viewport checks, timing thresholds, migration/rollback data checks.
- Manual HF Space smoke (release verification): configure Space from repo with README metadata, verify build succeeds and `dist` served at direct static URL; open direct URL, sign in with a real HF account, verify `inference-api` consent, create profile/entry, save model, chat inference works with user token, logout revokes/clears and login gate returns, second account sees separate empty data, same account restores data, new tab requires sign-in, embedded Space iframe shows direct-open guidance. Verify browser console has no CSP violations and no tokens anywhere outside sessionStorage.
- Reviewer checks: BCE placement/dependency directions, production-only implementation ownership, no test edits by implementer, all FR/NFR acceptance criteria met with test evidence.

## 11. Risks, Edge Cases, and Rollout/Rollback

- **Static files are public**: anyone can download code/assets; gate is client-side only. Keep secrets out of Space variables/code; document in README. Per-user DB protects app UX/isolation on a device, not against local browser-profile access; no encryption at rest.
- **HF iframe cookie/cookie restrictions**: OAuth is designed for the direct static Space tab; iframe mode shows a direct-open link rather than silently failing. Users on `huggingface.co/spaces/...` must click through.
- **HF variable injection vs CSP**: variables are injected before CSP meta per A2; if HF changes injection, login gate reports configuration error rather than bypassing auth. Monitor real Space smoke test.
- **OAuth endpoint/config drift**: endpoints centralized; if `OAUTH_CLIENT_ID`/`OAUTH_SCOPES` missing or `inference-api` not configured, gate shows config error and no login occurs. Real HF consent must include inference scope for inference.
- **CSP/host drift**: tightened `connect-src` allows only HF auth/userinfo/revoke and router; if HF moves endpoints (e.g. different provider host), update entity constants and CSP together; tests assert allowed host set.
- **401 during in-flight inference**: chat control persists failed turn before invoking expiry callback; app reloads to gate. If DB write fails, expiry still clears session; user data remains and failed turn may remain pending—handle by showing gate and on re-login resolving state (latest pending turn blocks send per baseline; reviewer/test edge case). Token expiry timer is chunked/rescheduled and rechecked on visibility change to avoid throttled-timer bypass; timer/401/logout paths are idempotent.
- **Multi-tab/PGlite**: same user signed in on two tabs can open same IndexedDB file concurrently; baseline single-active-tab limitation remains. New tab requires re-login (sessionStorage), reducing accidental concurrency; document limitation in README.
- **Legacy data removal**: irreversible reset of old local data; accepted by assumption A5 (and old origin usually differs). Cleanup is best-effort exact-match only, never touches `smarter-eat-user-*`; if PGlite naming changes, old DB remains unread, not deleted.
- **Per-user DB naming/hash**: SHA-256 hex makes safe IndexedDB names and avoids exposing raw `sub`; collision practically impossible. Malformed `sub`/userinfo rejected before DB naming.
- **SessionStorage limits/unavailability**: private/blocked storage → gate shows German storage error; no silent fallback to localStorage.
- **Offline behavior**: valid session + SW cache enables offline reload/local operation; login/expiry re-login requires network; offline callback/exchange shows network error and clears pending/query. New tab offline shows gate without DB.
- **Model-only settings/backward compatibility**: users' old token/URL not imported; model not carried from legacy DB (reset); after re-login users select model again. v2 drops old columns in any user DB; downgrade to schema v1 is unsupported (baseline). Old app code on same origin uses legacy DB (deleted/unused) and cannot see per-user DBs.
- **HF Space build**: `dist` is generated by copy script; if `app_build_command`/Node environment fails, Space serves nothing/old build. CI can run `npm run build:space`; manual Space check required. `package.json` has no runtime deps; copy script uses Node built-ins.
- **Service worker stale cache**: bump `CACHE_VERSION` whenever runtime files change; HTML cached from Space may contain injected OAuth client id—if Space OAuth config changes, bump cache version/clear SW cache so refreshed HTML is fetched; no secrets in injected variables.
- **Rollout**: implement production changes on a branch; tester updates tests; run `npm run check` + `npm run build:space`; create/configure HF Space pointing to repo, verify metadata parsed and build succeeds; perform manual direct-URL smoke; then share direct static URL. Remove or disable existing GitHub Pages deployment outside code if desired (workflow deletion is in scope).
- **Rollback**: revert/deploy previous commit/content to the HF Space (or previous Space revision); service worker/site data may retain v2 cache until cache delete/reload; schema v2 user databases are not downgraded and old v1 legacy DB is not restored, so users would start from old app behavior with no migrated per-user data. Communicate rollback implications; no server data exists.

## 12. Open Questions
None

## 13. Handoff Checklist
- [ ] Implementer knows production-only scope and will not modify tests.
- [ ] Tester knows test-only scope and will not modify production.
- [ ] Every FR and NFR has objective acceptance criteria and a verification method.
- [ ] Reviewer can verify each requirement from the design and test evidence.
