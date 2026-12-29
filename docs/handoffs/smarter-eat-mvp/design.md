# smarterEat MVP — Design Handoff

## 1. Summary

smarterEat is a German-language, browser-only Progressive Web App (PWA) for personal calorie tracking. It is built from hand-authored static HTML, CSS, and ES-module JavaScript with **no production build step**, stores all user data locally in a vendored PGlite database (IndexedDB), and deploys as static files to GitHub Pages.

The user maintains one local profile (sex, age, height, weight, optional signed calorie goal offset), logs food and movement through a chat interface backed by an OpenAI-compatible inference endpoint (Hugging Face Router by default), and reviews AI proposals before saving. The Today view shows calculated expenditure (Mifflin-St Jeor resting energy plus movement), optional goal adjustment, intake, remaining budget, and a text-backed traffic light. Past days are listed and fully editable with fixed profile/goal snapshots and live movement totals. When AI is unconfigured, offline, or fails, a manual fallback allows adding entries for today; past-day backfill/corrections use always-available day forms.

## 2. Scope

### In scope

- Static no-build PWA (HTML, native ES modules, CSS) using relative URLs on GitHub Pages; installable manifest and offline service worker.
- Vendored, pinned PGlite browser ESM/WASM/data assets under `vendor/pglite/`; local IndexedDB persistence; versioned schema migration; parameterized SQL only.
- Dev/test-only Node/npm tooling: ESLint, Vitest, Playwright Chromium, jscpd, `@electric-sql/pglite` (for vendoring/version provenance); GitHub Actions CI + Pages deployment; Dependabot.
- Single local profile: sex (`male`/`female`), age, height, weight, optional signed goal offset; editable locally.
- Mifflin-St Jeor resting energy calculation.
- Daily log of food and movement entries; today view with traffic light, remaining budget, expenditure breakdown, intake, and entry edit/delete.
- AI chat (Today only) with clarification follow-ups, structured proposals, mandatory review/confirm before saving, locally persisted chat history and pending proposals.
- OpenAI-compatible `POST /chat/completions` inference integration, default base URL `https://router.huggingface.co/v1`; URL, token, and model stored locally.
- Manual fallback for today when AI is unconfigured, offline, or fails; no automatic retry/queue; retry + dismiss lifecycle.
- Historical days list and date navigation; manual add/edit/delete on any past day; today’s existing entries editable/deletable.
- Fixed per-day profile/BMR and goal snapshots with live movement/food entries; traffic-light thresholds as clarified.
- Installable, offline-capable app shell and local database; AI requires network.

### Out of scope

- Server backend, accounts, authentication, multi-user/multi-profile support, cloud sync, or data sharing.
- Offline AI inference, queued/background AI requests, or automatic retry.
- Absolute daily kcal target mode, weight-loss plans, BMR formulas other than Mifflin-St Jeor, activity multipliers/PAL, or device/step integration.
- Barcode scanning, photos, nutritional databases, meal categories, recipes, notifications, export/import, and future-day planning.
- Non-German UI localization, native apps, browser extensions, and production bundlers/transpilers.

## 3. Clarifications and Assumptions

### Clarifications (question -> answer)

| # | Question | Answer |
| --- | --- | --- |
| C1 | Build tooling and runtime packaging | No production build/bundler; hand-authored static HTML/JS/CSS served directly. |
| C2 | UI language | German only. |
| C3 | Profile fields and BMR formula | Mifflin-St Jeor with sex (`male`/`female`), age, height cm, weight kg; editable locally. |
| C4 | Movement tracking | AI chat estimate plus kcal override; manual movement entry follows C8. |
| C5 | Budget definition | Show calculated expenditure **and** an optional user-defined goal; refined by C15. |
| C6 | Inference API contract | OpenAI-compatible `POST /chat/completions`; configurable base URL/token/model; default base URL `https://router.huggingface.co/v1`. |
| C7 | AI clarification/logging flow | AI may ask follow-ups in chat; structured items require review/confirmation before saving; chat history persisted locally. |
| C8 | Manual fallback | Manual food/activity add for today appears only when AI is unconfigured, offline, or returns an error (refined by C17/C18). |
| C9 | Editing scope | All days editable via date navigation/backfill (add/edit/delete), refined by C17. |
| C10 | Traffic-light thresholds | Green: remaining ≥ 20% of daily budget; Yellow: 0% ≤ remaining < 20%; Red: remaining < 0. |
| C11 | Historical budget stability | Snapshot profile/BMR per day; past days stable; today recalculates from current profile. |
| C12 | Offline/PWA behavior | Installable PWA; app shell, local DB, loaded assets work offline; AI needs network with clear error; no queued/background AI requests. |
| C13 | PGlite provisioning | Vendor pinned PGlite browser ESM/WASM/data assets locally under `vendor/pglite/`; no runtime CDN. |
| C14 | Dev/CI tooling | Node/npm dev tooling allowed: ESLint, Vitest, Playwright/headless Chromium, static test server, GitHub Actions CI; no bundler/build step. |
| C15 | Goal offset semantics | Optional **signed kcal offset** relative to calculated expenditure (negative = deficit, positive = surplus); it affects effective budget/Rest-Budget/traffic light, not display-only. |
| C16 | AI failure/fallback lifecycle | Preserve user message; show error + Retry + inline manual form; no auto retry/queue; form remains until manual save, successful retry, or explicit dismiss. |
| C17 | Past-day edits/snapshot semantics | Day snapshots of profile/BMR and goal offset are fixed; movement remains live, so past expenditure and derived budget (snapshot goal offset + live expenditure) recalculate on movement edits; backfilled day captures current profile/goal at creation; today refreshes snapshot on profile/goal edits. |
| C18 | Manual-entry scope | (b) Past days: manual add/edit/delete via day forms. Today: existing entries always editable/deletable; new manual add only through AI fallback (unconfigured/offline/failure). |
| C19 | Chat target date | Chat shown only on Today view and logs only to today’s local date; past backfill/corrections use day-view forms. |
| C20 | Local DB init timing budget | Local DB init/migrations threshold raised from 3 seconds to 4 seconds (NFR-3) to accommodate CPU-contention variance in cold-cache e2e runs; other timing budgets unchanged. |

### Assumptions (with impact if wrong)

| # | Assumption | Impact if wrong |
| --- | --- | --- |
| A1 | Single local user/profile, no authentication; profile id is always `1`. | Multi-profile would require profile selection, profile-scoped queries, and day profile FKs; schema would change. |
| A2 | Calendar days use browser local timezone; date key is local `YYYY-MM-DD`; boundary is local midnight; future dates cannot be logged. | Timezone selection or UTC days would change date-key computation and snapshot rollover tests. |
| A3 | No default token/model: URL defaults to Hugging Face Router, but AI is “unconfigured” until non-empty token and model are saved. | A shipped default model would change initial config and readiness. |
| A4 | One PGlite connection/single active tab; simultaneous multi-tab writes are unsupported for MVP. | Multi-tab support requires PGlite worker/leader coordination. |
| A5 | AI context sends the system prompt plus up to the last 20 persisted messages; chat response must be JSON per contract. | Different context windows/model constraints may require adapters or provider-specific options. |
| A6 | Proposal edits are held in the review UI and persisted when confirming; reloading before confirmation shows stored proposal items. | Persisting draft edits across reload would require draft storage. |
| A7 | Explicit goal offset `0` is stored/displayed as configured but numerically equals absent; “absent” is DB `NULL`. | Treating 0 as absent would collapse the only observable distinction. |
| A8 | PWA icons are committed static PNGs (`192x192`, `512x512`); no image build step. | Missing PNGs could affect installability audit. |

## 4. Functional Requirements

### FR-1: Static no-build app bootstrap and GitHub Pages compatibility
- Requirement: The app runs from hand-authored static files using native ES modules, relative URLs, no runtime CDN, and no production bundler. PGlite assets are vendored under `vendor/pglite/`. The app initializes the local database and renders either the profile gate or the Today view. It uses state-based views (no History API deep paths) so GitHub Pages subpaths work.
- Acceptance criteria (Given/When/Then):
  - Given the static root is served under a subpath (e.g. `/smarter-eat/`), when the app is loaded, then all scripts, styles, manifest, icons, and vendored PGlite assets load from same-origin relative URLs and no runtime request goes to a CDN.
  - Given a clean browser context with no profile, when the app initializes, then it renders the German profile setup gate; after saving a valid profile, the Today view renders.
- Priority: Must
- Verification: Playwright e2e on subpath static server; verify no cross-origin asset requests; vendor provenance file; reviewer inspects no bundler/build output.

### FR-2: Local PGlite persistence and versioned schema initialization
- Requirement: All domain data is stored locally in PGlite using IndexedDB (`idb://smarter-eat`). On startup the database initializes/migrates idempotently. Data survives reload/restart. Runtime SQL uses parameter placeholders only.
- Acceptance criteria (Given/When/Then):
  - Given a profile, today entries, past entries, config, and chat data, when the page reloads, then all data and computed views are restored from local PGlite without network.
  - Given the database was already migrated, when initialization runs again, then no migration error or duplicate data occurs.
  - Given the app runs, when inspecting network traffic, then no application data is sent to any backend except explicit AI chat requests to the configured endpoint.
- Priority: Must
- Verification: Playwright persistence/re-init tests; unit/inspection test of migration idempotency and transaction rollback via production modules; reviewer checks SQL parameterization.

### FR-3: Profile setup, editing, and validation
- Requirement: Maintain one local profile (`id = 1`) with `sex` (`male`|`female`), `ageYears` integer 1–120, `heightCm` integer 50–250, `weightKg` number 20–400, and optional `goalOffsetKcal` integer −5000…5000 or absent. A profile is required for logging/views. Profile is editable; invalid input is rejected with German messages and preserves previous state.
- Acceptance criteria (Given/When/Then):
  - Given no profile exists, when the user submits valid profile data, then it is persisted and the Today view becomes usable.
  - Given an existing profile, when the user edits it with valid data, then subsequent Today calculations use the new values and today’s snapshot refreshes.
  - Given invalid values (empty, out of range, non-integer age/height, unsupported sex, non-integer goal offset, goal outside range), when submitted, then no save occurs and German error feedback identifies the problem.
  - Given an empty goal-offset field, when saved, then offset is absent (`null`); given `0`, then offset `0` is stored explicitly.
- Priority: Must
- Verification: Vitest `Profile`/`GoalOffset` validation tests; Playwright profile setup/edit/error tests; persistence check.

### FR-4: Mifflin-St Jeor resting energy calculation
- Requirement: Compute resting energy as `Math.round(10 * weightKg + 6.25 * heightCm - 5 * ageYears + (sex === 'male' ? 5 : -161))` kcal/day.
- Acceptance criteria (Given/When/Then):
  - Given male, age 30, height 180 cm, weight 80 kg, when resting energy is calculated, then result is 1780 kcal.
  - Given female, age 30, height 165 cm, weight 60 kg, when calculated, then raw 1320.25 rounds to 1320 kcal.
  - Given a saved profile, when the profile view/API returns BMR, then it equals the profile entity calculation.
- Priority: Must
- Verification: Vitest entity tests with exact examples and rounding cases.

### FR-5: Optional signed goal offset and effective budget formula
- Requirement: Goal offset is an optional signed integer stored in the profile: negative = deficit, positive = surplus, `null`/absent = no adjustment, explicit `0` is valid and stored distinctly from absent. Effective daily budget = `expenditure + (goalOffsetKcal ?? 0)`; no clamping (budget may be negative). Rest-Budget = `effectiveBudget - intake`. Both calculated expenditure and effective budget are displayed; offset is shown as adjustment when non-`null`.
- Acceptance criteria (Given/When/Then):
  - Given expenditure 2000 and offset `-500`, when computing budget, then effective budget is 1500.
  - Given expenditure 2000 and offset absent or `0`, then effective budget is 2000; explicit `0` is distinguishable in storage/settings display.
  - Given expenditure 100 and offset `-200`, then effective budget is `-100` and the remaining/traffic light follows the formulas in FR-8.
- Priority: Must
- Verification: Vitest `GoalOffset`/`Day` tests; Playwright profile goal edit and Today display tests.

### FR-6: Daily entry management and date-scope rules
- Requirement: Food and movement entries belong to one day and have `description` (trimmed 1–200 chars), `kcal` integer 0–20000, `source` (`ai`|`manual`), timestamps. Past days: manual add/edit/delete via day forms. Today: existing entries can always be edited/deleted; new manual add is offered only through the AI fallback (FR-12). AI-confirmed entries add to today. Future dates are rejected; validated dates use local `YYYY-MM-DD`.
- Acceptance criteria (Given/When/Then):
  - Given a past date selected in History, when the user adds a valid food or movement entry, then it persists on that date and appears in lists/totals.
  - Given a past day with entries, when the user edits or deletes an entry, then the change persists and day totals update.
  - Given today has entries, when the user edits or deletes one, then it persists regardless of AI availability; when AI is configured and online, no manual “add entry” control is shown for today.
  - Given invalid description/kcal or a future date, when submitted, then no entry is created/updated and German validation feedback is shown.
- Priority: Must
- Verification: Vitest entry validation; Playwright today edit/delete and past add/edit/delete plus negative tests.

### FR-7: Daily snapshots and historical budget stability
- Requirement: Each `day` row stores the profile snapshot used (`profileId`, sex, age, height, weight, resting energy kcal) and goal offset snapshot (`goalOffsetKcal`, nullable). For today, snapshot is created/refreshed from the current profile whenever Today is loaded/mutated and after profile/goal edits. Past day snapshots are immutable. Creating a past day (first entry/backfill) captures the current profile/goal at creation. Movement and food entries remain live/editable: expenditure = snapshot BMR + live movement sum; effective budget = expenditure + (snapshot goal offset ?? 0). Past-day expenditure and derived budget/traffic light therefore update on movement edits while profile/goal changes never alter past snapshots.
- Acceptance criteria (Given/When/Then):
  - Given a profile and today entries, when the profile is edited, then today’s BMR/goal snapshot and Today values reflect the new profile after refresh.
  - Given a past day exists, when the profile or goal offset is later edited, then that past day’s snapshot, BMR, and goal adjustment remain unchanged.
  - Given a past day with a snapshot, when movement entries are added/edited/deleted on that day, then that day’s expenditure and derived effective budget/remaining/traffic light recalculate using the fixed snapshot and live movement.
  - Given a past date with no stored day, when the first entry is added (backfill), then the day row captures the current profile and goal offset at that moment.
  - Given today crosses local midnight (or a day is loaded later), then the prior day’s snapshot no longer refreshes.
- Priority: Must
- Verification: Playwright history/snapshot scenarios with controlled clock; DB inspection via UI; regression tests for profile edit after past entries.

### FR-8: Daily totals and traffic-light classification
- Requirement: Compute `intake = sum(food.kcal)`, `movement = sum(movement.kcal)`, `expenditure = snapshot.restingEnergyKcal + movement`, `effectiveBudget = expenditure + (snapshot.goalOffsetKcal ?? 0)`, `remaining = effectiveBudget - intake`. Traffic light: green if `5 * remaining >= effectiveBudget` (remaining ≥ 20% of budget), yellow if `remaining >= 0 && 5 * remaining < effectiveBudget`, red if `remaining < 0`. Precedence: classify red first when `remaining < 0`; otherwise green/yellow conditions above. Negative budgets yield red because remaining ≤ budget < 0; budget 0 with remaining 0 is green. Traffic light is shown with text (“Grün”, “Gelb”, “Rot”) plus color.
- Acceptance criteria (Given/When/Then):
  - Given budget 2000 and remaining 400, then green; remaining 399, then yellow; remaining 0, then yellow; remaining −1, then red.
  - Given budget −100 and intake 0, then remaining −100 and red; budget 0 and intake 0, then green; budget 0 and intake 1, then red.
  - Given any Today/day summary, then displayed expenditure, effective budget, intake, remaining, and traffic text match formulas.
- Priority: Must
- Verification: Vitest `TrafficLight`/`Day` boundary and negative-budget tests; Playwright UI comparisons.

### FR-9: Local inference provider configuration (Hugging Face default)
- Requirement: Settings form stores `baseUrl`, `apiToken`, `model` locally in `inference_config` (`id=1`) inside PGlite. Default base URL is `https://router.huggingface.co/v1`; token and model start empty. `baseUrl` must be valid `http:`/`https:` URL; trailing slashes are stripped; request URL is `<normalizedBaseUrl>/chat/completions`. AI is configured only when valid base URL, non-empty token, and non-empty model exist. Token input is password-type and never prefilled; saving with blank token preserves the stored token; an explicit “Token löschen” action clears it. Config survives reload and is editable offline.
- Acceptance criteria (Given/When/Then):
  - Given initial settings, when opened, then base URL shows the Hugging Face default and token/model are empty; token field is not prefilled after a token was saved.
  - Given valid URL, token, and model, when saved, then config persists across reload and `isConfigured()` is true.
  - Given invalid URL, blank model, or cleared token, then validation/configured status is correct; no AI request is made while unconfigured.
  - Given saved token, when inspecting DOM/localStorage/service-worker cache/console, then the token is absent except in the password input while being replaced and in local PGlite storage.
- Priority: Must
- Verification: Vitest `InferenceConfig` tests; Playwright settings save/persist/token-visibility tests; security tests.

### FR-10: AI chat interpretation, clarification loop, and local chat history
- Requirement: Chat exists only on Today view and targets today’s local date at send time. User messages (1–2000 trimmed chars) and assistant messages are persisted in PGlite. The inference client sends `POST <baseUrl>/chat/completions` with `Authorization: Bearer <token>`, JSON body `{ model, messages, stream: false }`, system prompt + last up to 20 persisted messages, and a 30-second timeout. The model must return JSON `{"kind":"clarification"|"proposal","message":string,"items":[{kind:"food"|"movement",description:string,kcal:integer}]}` (code fences may be stripped). A clarification is stored/displayed as an assistant message and invites the user’s next turn without saving entries. A proposal stores an assistant message plus pending proposal/items for review; no entries are saved until confirmation. Chat history and pending proposals survive reload.
- Acceptance criteria (Given/When/Then):
  - Given configured AI and an ambiguous user message, when the mocked response is a clarification, then the question appears in chat, no entries are created, and the user can reply in a new turn.
  - Given enough detail, when the response is a proposal with food/movement items, then a pending review card appears; nothing is saved until confirmed, and reload restores the conversation/proposal.
  - Given outgoing requests, then they use model/token/URL from local config, include the system prompt and recent messages, contain no profile/entry database dump, and timeout after 30 seconds.
  - Given malformed JSON, missing fields, invalid item kcal/kind, or >50 items, then the turn fails with `INFERENCE_INVALID_RESPONSE` and manual fallback (FR-12) applies.
- Priority: Must
- Verification: Vitest response parser + inference client tests; Playwright chat flow with route-stubbed provider, request-body assertions, reload persistence, malformed response.

### FR-11: AI proposal review, confirmation, and discard
- Requirement: Pending proposal review shows all items; user may edit description/kcal, remove items, confirm, or discard. Confirmation requires 1–50 valid items, atomically imports all items as `source='ai'` entries for the turn’s target date via Daily Log control, and marks the proposal `confirmed` in one transaction. Discard marks `discarded` and saves no entries. A resolved proposal cannot be confirmed/discarded again and duplicate confirm clicks cannot create duplicate entries.
- Acceptance criteria (Given/When/Then):
  - Given a pending proposal, when the user edits kcal/description and confirms, then edited valid items are saved exactly once on the target day and the review is marked confirmed.
  - Given all items are removed, then confirm is rejected with German feedback and no entries are saved.
  - Given a proposal is confirmed or discarded, when confirmation is attempted again, then `PROPOSAL_ALREADY_RESOLVED` is returned and entry totals do not change.
  - Given confirmation persistence fails partway, then no proposal entries and no status change are committed (transaction rollback).
- Priority: Must
- Verification: Playwright confirm/edit/discard/double-confirm tests; data-integrity test using production modules/transaction failure; reviewer inspects transaction boundaries.

### FR-12: AI unavailability, failure, retry, and manual fallback lifecycle
- Requirement:
  - Preemptive: On Today view, if AI is unconfigured or `navigator.onLine === false`, chat input is disabled and a German unavailability notice plus inline manual add form (food/movement, description, kcal, source `manual`) is shown; no request is made. The form remains while unavailable and hides when configured/online (unless a failed turn’s fallback is active).
  - Request failures (offline/network, timeout, non-2xx, invalid response) persist the user message and a `failed` turn with error kind/status; show German error, Retry, and inline manual form. No automatic retry or background queue. Retry resends context for that latest user message without duplicating the user message. Manual save adds one validated entry to the turn target date and marks turn `manual`; explicit dismiss marks turn `dismissed` and hides the inline form while keeping error/Retry visible for the latest turn. Failed/dismissed turns are excluded from retry once a newer user message exists. While the latest turn is `pending` or `failed`, sending a new message is rejected; after dismiss, new messages are allowed. Manual save failure leaves the turn failed and preserves the form.
- Acceptance criteria (Given/When/Then):
  - Given AI unconfigured or offline, when Today loads, then chat send is disabled and manual add is visible; with AI configured and online, manual add is absent.
  - Given a sent message causes HTTP 500/network/timeout/invalid response, then the user message remains, error + Retry + manual form are shown, and no entries were auto-created.
  - Given a failed turn, when Retry succeeds, then exactly one assistant response/proposal is added and the fallback closes; when Retry fails, the turn remains failed with no duplicate user message.
  - Given a failed turn, when manual save succeeds, then one `manual` entry exists on the target date and the form closes; when dismissed, the form closes and no entry is created.
  - Given no further user action, then no subsequent AI request is sent automatically.
- Priority: Must
- Verification: Vitest inference client error/timeout tests; Playwright fallback/retry/manual/dismiss/lifecycle/network-failure tests checking request counts.

### FR-13: Today view presentation
- Requirement: Today view displays today’s German date, traffic light (color + text), Rest-Budget, effective budget, calculated expenditure breakdown (snapshot resting energy + movement), optional goal adjustment, intake, food list, movement list, edit/delete controls for today’s entries, and the AI chat/fallback area. Values update after every mutation/reload; profile/settings navigation is available. If no profile exists, a profile setup prompt blocks logging.
- Acceptance criteria (Given/When/Then):
  - Given a profile and entries, when Today loads or changes, then all labeled values and the traffic light match FR-5/FR-8.
  - Given a food/movement entry, when edited or deleted, then lists and totals refresh without reload.
  - Given no profile, then Today shows German setup guidance and no logging controls.
- Priority: Must
- Verification: Playwright Today view scenarios and formula assertions.

### FR-14: Historical days view, date navigation, and backfill
- Requirement: History lists stored past days with at least one entry, newest first, showing date, intake, effective budget, remaining, and traffic text. Selecting a day opens an editable day view (past manual add/edit/delete). A date input/date navigation allows selecting any date `<= today`; future dates are rejected; selecting today routes to the Today view. Selecting a past date with no stored day opens an empty day view whose first manual entry creates the day snapshot per FR-7. Today is not listed as a past day; the Today view handles today.
- Acceptance criteria (Given/When/Then):
  - Given multiple past days, then History lists them descending by date with computed summaries; days with no entries but an existing row do not appear in the list.
  - Given the user picks a past date not yet stored, then empty day view opens; adding first entry creates snapshot and entry, and the day appears in History.
  - Given a future date attempt, then German validation rejects it and no row is created.
  - Given an existing past day, add/edit/delete works and updates summary/History.
- Priority: Must
- Verification: Playwright history, date navigation, backfill, future-date rejection, and snapshot regression tests.

### FR-15: Offline and installable PWA behavior
- Requirement: Provide German web app manifest (`lang: de`, relative `start_url`/`scope`, standalone, theme/background colors, 192/512 PNG icons) and service worker registered at app scope. Precache all runtime files (HTML, CSS, JS, manifest, icons, complete `vendor/pglite/` assets). Same-origin GET static assets use cache-first with navigation fallback to `index.html`; non-GET, cross-origin, and AI requests are never cached/intercepted. After first successful load/SW activation, app shell, local DB, Today/History/Profile/Settings work offline; AI features report offline and show fallback as per FR-12. Cache updates require bumping the cache version (documented in README/sw.js).
- Acceptance criteria (Given/When/Then):
  - Given the app was loaded once online and service worker is active, when the browser goes offline and reloads, then the app shell and existing local data render.
  - Given offline, when opening History/Profile/Settings and editing past days, then local operations succeed and persist.
  - Given offline, when attempting AI, then no request queue/auto-retry occurs and the offline fallback is shown.
  - Given a cached asset list, then all runtime assets load offline; cross-origin AI POSTs are not served from cache.
- Priority: Must
- Verification: Playwright service-worker/offline reload and no-queue tests; static manifest/cache-list checks; reviewer verifies cache versioning docs.

## 5. Non-Functional Requirements

### NFR-1: Security and privacy
- Requirement: All app data remains in local PGlite/IndexedDB. The only external HTTP traffic is explicit AI calls to the configured base URL; no analytics/CDN/fonts. The token is stored only in `inference_config` inside PGlite, sent only as `Authorization: Bearer` to the configured endpoint, absent from URLs, localStorage, SW cache, console logs, and rendered DOM after save. All user/provider strings render via `textContent`/safe DOM APIs (no `innerHTML`). `index.html` includes a meta CSP restricting scripts/styles/images/connections (`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self' https: http:; object-src 'none'; base-uri 'self'; manifest-src 'self'; worker-src 'self'`), where `'wasm-unsafe-eval'` is required for PGlite WebAssembly, with no inline scripts/styles.
- Measurable acceptance criteria: Playwright observes no request to any third-party origin except the configured AI URL; token is not in localStorage/DOM/cache/console; malicious description/profile text renders as literal text; CSP meta present and no CSP violations in console; code contains no runtime `innerHTML`/`eval`.
- Verification method: Security Playwright suite, automated network/console assertions, ESLint rules, reviewer inspection.

### NFR-2: SQL injection prevention through prepared statements
- Requirement: Every runtime SQL query/mutation uses `$1..$n` placeholders passed as a parameter array through the LocalDatabase boundary; no user input is concatenated/interpolated into SQL. Migration/DDL strings are static constants.
- Measurable acceptance criteria: Tests saving values containing `'`, `"; DROP TABLE day; --`, and unicode round-trip them literally and leave all tables intact; code review finds no dynamic user value in SQL text.
- Verification method: Playwright/data-integrity injection tests, reviewer code audit.

### NFR-3: Performance and responsiveness
- Requirement: App initialization and interactions stay responsive; AI fetch is asynchronous and never blocks UI; 30-second request timeout.
- Measurable acceptance criteria: On localhost Chromium cold cache, app shell becomes interactive (profile gate or Today view visible) within 5 seconds and local DB init/migrations complete within 4 seconds; entry mutations/filters reflect in UI within 1 second; UI remains responsive while an AI request is pending (input/render not frozen).
- Verification method: Playwright timing assertions with generous thresholds, performance marks, reviewer inspection for sync blocking loops.

### NFR-4: Reliability and data integrity
- Requirement: Persisted data survives reloads; migrations are idempotent; cross-table operations (proposal confirmation, manual fallback save) are transactional; failed operations do not leave partial state; invalid inputs never mutate stored data; service worker precaching is atomic.
- Measurable acceptance criteria: Reload persistence tests pass; double initialization does not duplicate tables/rows; forced transaction failure rolls back both proposal status and entries; invalid form submissions leave DB counts unchanged; `cache.addAll` used for precache.
- Verification method: Playwright persistence and data-integrity tests (including transaction rollback through production modules), unit validation tests, reviewer audit.

### NFR-5: Accessibility (WCAG 2.2 AA-oriented)
- Requirement: German `lang`; semantic landmarks/headings/labels; all controls keyboard-operable with visible focus; traffic-light status conveyed by visible text/accessible name, not color alone; sufficient text contrast; responsive layout without horizontal scroll at 360px.
- Measurable acceptance criteria: Automated axe checks on Today, History, Profile, Settings, and chat review states report no serious/critical violations; keyboard-only traversal can complete profile save, entry edit/delete, settings save, and chat review actions; traffic-light element contains text “Grün”/“Gelb”/“Rot”; at 360px viewport no horizontal overflow.
- Verification method: Playwright + `@axe-core/playwright` accessibility tests, keyboard/viewport e2e tests, reviewer.

### NFR-6: Compatibility, localization, and deployment operability
- Requirement: German-only user-facing UI; works in latest two major versions of Chrome/Edge/Firefox/Safari with ES modules, IndexedDB, WebAssembly, Service Worker; deployable as static files at GitHub Pages root or subpath with relative URLs and no server runtime; routes remain in-page (no deep URL paths).
- Measurable acceptance criteria: All user-visible labels/messages asserted as German; tests pass when static server mounts app under `/smarter-eat/`; no absolute root `/` runtime asset URLs; 360px and desktop layouts functional; GitHub Pages workflow copies only runtime static files.
- Verification method: Playwright subpath/viewport/German tests, static grep for absolute asset paths, reviewer compatibility review and Pages workflow inspection.

### NFR-7: Maintainability, CI quality gates, and dependency/duplicate controls
- Requirement: BCE structure and file placement follow this design; ESLint succeeds; unit coverage for control/entity modules ≥80% lines; duplication (`jscpd`) ≤5% in `src/`; production runtime has no npm dependencies (PGlite vendored); `package-lock.json` committed; GitHub Actions CI runs lint, duplication, unit, e2e; production dependency audit has no high/critical vulnerabilities; CodeQL (SAST) workflow and Dependabot (npm + GitHub Actions) configured; optional `.githooks/pre-commit` runs lint + duplication and is documented (`git config core.hooksPath .githooks`); CI remains authoritative.
- Measurable acceptance criteria: `npm run check` exits 0; coverage report meets threshold; jscpd fails above 5%; `npm audit --omit=dev --audit-level=high` exits 0; CI workflow file runs these; reviewer confirms BCE/layer placement and no `*Control` module names.
- Verification method: Local/CI commands, coverage/jscpd reports, reviewer structural audit.

### NFR-8: Error handling and observability for a local app
- Requirement: Expected failures map from typed error codes to clear German messages; raw provider payloads/stack traces and sensitive tokens/entry contents are never exposed or logged; no unhandled promise rejections/page errors during normal/error flows; failures leave prior valid state intact.
- Measurable acceptance criteria: Forced validation/AI/offline errors show German feedback and produce zero `pageerror` events; browser console contains no token or raw entry content; failed mutations leave entry counts unchanged; retry/manual/dismiss state persists after reload.
- Verification method: Playwright negative/error-flow tests with console/pageerror spies; security tests; reviewer audit.

## 6. BCE Architecture

### Business components overview
| BC | Status | Responsibility | Layers used |
| --- | --- | --- | --- |
| `profile` | New | Single local user profile, Mifflin-St Jeor BMR, optional signed goal offset, profile snapshot values. | Boundary, Control, Entity |
| `inference-settings` | New | Local AI endpoint/token/model configuration and configured/request URL rules. | Boundary, Control, Entity |
| `daily-log` | New | Calendar days, per-day snapshots, food/movement entries, totals, effective budget, traffic light, Today/History/day UI. | Boundary, Control, Entity |
| `chat-nutrition` | New | Today-only chat, OpenAI-compatible inference adapter, clarification/proposal flow, review/confirm/discard, retry/manual fallback. | Boundary, Control, Entity |
| `local-store` | New | PGlite lifecycle, vendored loader, schema migrations, transaction and parameterized query boundary. Shared infrastructure concern. | Boundary only |
| `app-shell` | New | Static app composition/routing (in-page), navigation, PWA/service-worker registration, offline/online wiring. | Boundary only |

Dependency rules: boundaries call their own BC controls; controls may call other BC controls only in the directions listed below; all domain controls use the `local-store` boundary for persistence; no entity imports boundary modules; no boundary contains business formulas; no BC depends on `app-shell`.

### `profile`
- Boundary: `profile-form.js` renders the German profile setup/edit form, reads inputs, calls control operations, and maps typed errors to German messages. No SQL or BMR formula in boundary. Key test hooks: `profile-form`, `profile-sex`, `profile-age`, `profile-height`, `profile-weight`, `profile-goal-offset`, `profile-save`, `profile-bmr`.
- Control: `profile-management.js` — factory `createProfileManagement({ db })`:
  - `getProfile(): Promise<Profile|null>` (prepared select by id=1).
  - `getCurrentProfile(): Promise<Profile>` (throws `PROFILE_REQUIRED`).
  - `saveProfile(input): Promise<Profile>` (validates via entity, inserts/updates row id=1 with `$1..$n`; does not depend on daily-log).
  - `getProfileSnapshot(): Promise<ProfileSnapshot>` (current profile snapshot).
- Entities: `profile.js` (`Profile`), `sex.js` (`Sex` enum `male`/`female`), `goal-offset.js` (`GoalOffset` value object: signed kcal integer −5000…5000, `parse` returns entity or `null` for absent, `adjust(expenditure)`), `profile-snapshot.js` (`ProfileSnapshot`: sex, ageYears, heightCm, weightKg, restingEnergyKcal; immutable value object). `Profile` invariants per FR-3; `restingEnergyKcal()` per FR-4; `snapshot()` returns `ProfileSnapshot`.
- Dependencies / allowed calls: boundary → own control; control → own entities + `local-store` boundary. `daily-log` control may call `profile` control (`getCurrentProfile`) and use `ProfileSnapshot`. `profile` must not depend on `daily-log`, `chat-nutrition`, or `app-shell`.
- File placement:
  - `src/smarter-eat/profile/boundary/profile-form.js`
  - `src/smarter-eat/profile/control/profile-management.js`
  - `src/smarter-eat/profile/entity/profile.js`
  - `src/smarter-eat/profile/entity/profile-snapshot.js`
  - `src/smarter-eat/profile/entity/goal-offset.js`
  - `src/smarter-eat/profile/entity/sex.js`
- Notes: Full snapshot columns are stored in the day table for audit/stability; profile row is single (`CHECK (id=1)`). Saving profile does not call daily-log; Today control refreshes today’s snapshot on next load/mutation after app-shell re-mounts Today.

### `inference-settings`
- Boundary: `inference-settings-form.js` renders base URL/token/model form. Loads `{ baseUrl, model, hasToken }`; token input is `type="password"`, always starts blank with placeholder noting saved token; saving blank token preserves existing; “Token löschen” sets clear flag. Displays default URL. Key hooks: `inference-settings-form`, `inference-base-url`, `inference-token`, `inference-model`, `inference-save`, `inference-clear-token`, `inference-status`.
- Control: `provider-configuration.js` — factory `createProviderConfiguration({ db })`:
  - `getConfiguration(): Promise<InferenceConfig>` (ensures/loads row id=1).
  - `getForDisplay(): Promise<{ baseUrl, model, hasToken }>`.
  - `saveConfiguration({ baseUrl, model, token?, clearToken? })`: validates/normalizes via entity; preserves existing token when `token` empty and not clearing; persists with placeholders.
  - `isConfigured(): Promise<boolean>`.
- Entities: `inference-config.js` — fields `baseUrl` (normalized, no trailing slash), `apiToken`, `model`; constant `DEFAULT_BASE_URL = 'https://router.huggingface.co/v1'`; invariants: `baseUrl` valid `http:`/`https:` URL ≤2048 chars, model ≤200, token ≤4096; `isConfigured()` requires all three non-empty; `chatCompletionsUrl()` returns `${baseUrl}/chat/completions`.
- Dependencies / allowed calls: boundary → own control; control → own entity + `local-store`; `chat-nutrition` control may call this control (`getConfiguration`, `isConfigured`). No dependency on chat/profile/daily-log.
- File placement:
  - `src/smarter-eat/inference-settings/boundary/inference-settings-form.js`
  - `src/smarter-eat/inference-settings/control/provider-configuration.js`
  - `src/smarter-eat/inference-settings/entity/inference-config.js`
- Notes: `inference_config` row is created by migration with default base URL and empty token/model. Token is sensitive local data; never logged or cached by service worker.

### `daily-log`
- Boundary:
  - `today-view.js`: Today route composition, displays date, traffic light (color + text), Rest-Budget, effective budget, expenditure breakdown, optional goal adjustment, intake, today food/movement lists with edit/delete controls, and mounts the chat boundary area. On load/mutation calls `dayLog.getToday()`. If `PROFILE_REQUIRED`, shows German profile-setup prompt. Hides today manual add (chat fallback owns it). Key hooks: `today-view`, `today-date`, `traffic-light`, `remaining-budget`, `effective-budget`, `expenditure`, `resting-energy`, `movement-total`, `goal-adjustment`, `intake`, `food-list`, `movement-list`, `entry-edit`, `entry-delete`.
  - `history-view.js`: Lists past stored days with ≥1 entry (newest first) with date, intake, effective budget, remaining, traffic text; provides date input `<= today` to open/navigate; rejects future dates with German feedback. Mounts `day-view` for selected date. Key hooks: `history-view`, `history-list`, `history-day-link`, `day-date-input`, `day-open`.
  - `day-view.js`: Past-day view (or date route) showing date, entries, totals/traffic light, and manual add/edit/delete forms; empty selected past day provides first-entry form (creates snapshot on save). Key hooks: `day-view`, `past-food-list`, `past-movement-list`, `past-entry-add`, `past-entry-edit`, `past-entry-delete`.
  - `entry-form.js`: Shared form mapping for food/movement description/kcal with German validation; used by past day view; today edit/delete reuses edit dialog/form without exposing a general today-add button.
- Control: `day-log.js` — factory `createDayLog({ db, profileManagement, now = () => new Date() })`:
  - `getToday(): Promise<Day>` — ensures today row, refreshes today snapshot from `profileManagement.getCurrentProfile()` (insert/update snapshot), loads entries.
  - `getDay(dateKey): Promise<Day|null>` — validates date; if today delegates to `getToday`; for past returns existing day with entries or null; never mutates past snapshot.
  - `listHistory(): Promise<DaySummary[]>` — stored past days with at least one entry, descending date.
  - `addFoodEntry(dateKey, input, options?)`, `addMovementEntry(...)`, `updateFoodEntry(id, input)`, `deleteFoodEntry(id)`, `updateMovementEntry`, `deleteMovementEntry` — validate via entities/local-date; today refreshes snapshot before mutation; past existing keeps snapshot; past absent creates day with current profile snapshot on first entry; future rejected. `input.source` restricted; UI manual forms use `manual`, chat confirm uses `ai`.
  - `addEntries(dateKey, items, { source, executor? }): Promise<Day>` — validates 1–50 items; used by chat confirmation inside external transaction; ensures day/snapshot using executor, inserts all entries atomically.
  - All methods accept optional transaction `executor` where needed; queries use parameters only.
- Entities:
  - `traffic-light.js`: `TrafficLight` enum (`green`,`yellow`,`red`) and `classify({effectiveBudgetKcal, remainingKcal})` implementing FR-8 integer rules.
  - `food-entry.js` / `movement-entry.js`: state `{id?, dayId, description, kcal, source, createdAt?}`; validate trimmed description 1–200, integer kcal 0–20000, source `ai|manual`; `fromRow`.
  - `day.js`: `Day` state `{id, dateKey, profileId, snapshot: ProfileSnapshot, goalOffsetKcal: number|null, foodEntries, movementEntries, createdAt, updatedAt}`; methods `intakeKcal()`, `movementKcal()`, `expenditureKcal()`, `effectiveBudgetKcal()`, `remainingKcal()`, `trafficLight()`, `hasEntries()`. Invariants: valid date; snapshot BMR non-negative; goal offset integer/null in range; entries belong to day. Snapshot/goal fields have no mutators; refresh produces a new loaded row/day.
  - Uses `ProfileSnapshot` value object from `profile` entity (allowed direct entity reference).
- Dependencies / allowed calls: boundary → own control; control → own entities + `profile` control (`getCurrentProfile`) + `local-store` boundary; `chat-nutrition` control may call daily-log control mutating operations (`addEntries`, `addFoodEntry`, `addMovementEntry`) to persist confirmed/manual entries. `daily-log` must not depend on `chat-nutrition` or UI settings.
- File placement:
  - `src/smarter-eat/daily-log/boundary/today-view.js`
  - `src/smarter-eat/daily-log/boundary/history-view.js`
  - `src/smarter-eat/daily-log/boundary/day-view.js`
  - `src/smarter-eat/daily-log/boundary/entry-form.js`
  - `src/smarter-eat/daily-log/control/day-log.js`
  - `src/smarter-eat/daily-log/control/local-date.js`
  - `src/smarter-eat/daily-log/entity/day.js`
  - `src/smarter-eat/daily-log/entity/food-entry.js`
  - `src/smarter-eat/daily-log/entity/movement-entry.js`
  - `src/smarter-eat/daily-log/entity/traffic-light.js`
- `local-date.js` helpers: `toLocalDateKey(date)`, `isValidDateKey(key)` (strict round-trip calendar validation), `compareDateKeys(a,b)`; Today comparator uses local midnight, no UTC conversion. Today views recalculate date on mount and `visibilitychange`; if date changed, reload today.
- Notes: Day CRUD is local and works offline. Snapshot updates for today use `UPDATE day SET ... WHERE day_date=$1` or insert; profile changes never update past rows. Day rows persist even if all entries are deleted, but history lists only days with ≥1 entry.

### `chat-nutrition`
- Boundary:
  - `chat-view.js`: Today-only chat UI. Renders messages, clarification/proposal history, pending proposal review cards (editable items, remove, confirm, discard), failed-turn errors/Retry/manual form, preemptive unavailability notice + manual form, and disabled chat input when AI unavailable or latest turn pending/failed. Listens to `online`/`offline` and config-change navigation to refresh. Calls chat control only. Key hooks: `chat-view`, `chat-form`, `chat-input`, `chat-send`, `chat-message`, `proposal-review`, `proposal-item`, `proposal-confirm`, `proposal-discard`, `ai-retry`, `manual-fallback`, `manual-kind`, `manual-description`, `manual-kcal`, `manual-save`, `manual-dismiss`, `ai-unavailable`.
  - `manual-fallback-form.js`: reusable inline manual entry form for preemptive unavailability and failed turns; maps one food/movement item to control; German validation; `data-testid` hooks above.
  - `inference-client.js`: outbound HTTP adapter implementing OpenAI-compatible call: checks `navigator.onLine`, sets headers/body, `AbortController` 30s timeout, parses response JSON envelope `choices[0].message.content`; throws typed `InferenceError` (`offline`, `network`, `timeout`, `http` with status, `invalid_response`) without storing raw provider body/token in errors/logs.
- Control:
  - `prompt.js`: exports `buildSystemPrompt()` (German; strict JSON schema; clarify ambiguous quantity/portions; return food/movement proposals with integer kcal; no markdown) and `buildMessages(persistedMessages)` (system + last up to 20 messages).
  - `response-parser.js`: strips optional code fences, parses JSON, validates schema: `kind` clarification|proposal; `message` non-empty trimmed ≤1000; clarification items absent/empty; proposal 1–50 items each kind food|movement, description trimmed 1–200, kcal integer 0–20000; throws `InferenceError('invalid_response')` otherwise.
  - `chat-conversation.js` — factory `createChatConversation({ db, dailyLog, providerConfiguration, inferenceClient, now })`:
    - `loadState({ isOnline })`: returns messages/turns/proposals and `availability` (`available|unconfigured|offline`) plus latest unresolved turn info.
    - `sendMessage(text, { isOnline })`: validates text 1–2000 trimmed; rejects if latest turn pending/failed (`CHAT_TURN_UNRESOLVED`) or unavailable (`INFERENCE_UNCONFIGURED`/`INFERENCE_OFFLINE`, no turn created); inserts user message + pending turn with `target_date = local today`; calls inference client with config/messages/parser; on clarification stores assistant message + turn answered; on proposal stores assistant message + turn answered + pending proposal/items in transaction; on any `InferenceError` marks turn failed with error kind/status and returns updated state. Never auto-retries.
    - `retryTurn(turnId, { isOnline })`: only latest user turn with status failed|dismissed; resets pending, rebuilds context up to that user message, calls client/parser; success appends assistant message/proposal, failure marks failed; no duplicate user message.
    - `dismissTurn(turnId)`: latest failed turn → dismissed; hides fallback only.
    - `saveManualFallback(turnId, item)`: latest failed turn → validates item, in one transaction adds manual entry to turn target date via daily-log control and marks turn manual (no assistant message); rollback on error.
    - `addManualTodayEntry(item)`: preemptive unavailability path; adds source `manual` entry for current local today via daily-log control.
    - `confirmProposal(proposalId, items)`: validates final 1–50 items; transaction verifies proposal pending, updates/replaces stored proposal items, calls `dailyLog.addEntries(turn.target_date, items, { source: 'ai', executor: tx })`, marks confirmed/resolved; rejects resolved proposals.
    - `discardProposal(proposalId)`: pending → discarded.
- Entities:
  - `inference-error.js`: typed error with kind/status/code; no raw provider payload.
  - `chat-message.js`: id, role user|assistant, content 1–10000, createdAt.
  - `chat-turn.js`: id, userMessageId, assistantMessageId|null, targetDate, status pending|answered|failed|manual|dismissed, errorKind|null, errorStatus|null, timestamps; status transition helpers.
  - `food-proposal.js`: id, turnId, status pending|confirmed|discarded, timestamps; `isPending()`.
  - `proposal-item.js`: id, proposalId, kind food|movement, description, kcal, position; validation same as entries.
- Dependencies / allowed calls: boundary → own control; control → own entities + `local-store` boundary + `inference-settings` control (`getConfiguration`) + `daily-log` control (persist confirmed/manual entries) + `inference-client` boundary adapter (same BC outbound) + `response-parser`/`prompt`. `chat-nutrition` must not call profile control or daily-log boundary directly. `daily-log`/`profile`/`inference-settings` must not depend on chat.
- File placement:
  - `src/smarter-eat/chat-nutrition/boundary/chat-view.js`
  - `src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js`
  - `src/smarter-eat/chat-nutrition/boundary/inference-client.js`
  - `src/smarter-eat/chat-nutrition/control/chat-conversation.js`
  - `src/smarter-eat/chat-nutrition/control/response-parser.js`
  - `src/smarter-eat/chat-nutrition/control/prompt.js`
  - `src/smarter-eat/chat-nutrition/entity/chat-message.js`
  - `src/smarter-eat/chat-nutrition/entity/chat-turn.js`
  - `src/smarter-eat/chat-nutrition/entity/food-proposal.js`
  - `src/smarter-eat/chat-nutrition/entity/proposal-item.js`
  - `src/smarter-eat/chat-nutrition/entity/inference-error.js`
- Notes: Chat target date is captured on the turn at send time; confirming/manual-saving uses that date even across midnight. Proposal confirmation is the only cross-BC write from chat and runs inside `local-store` transaction. Message content and proposals are local; only prompt/messages go to the configured AI endpoint.

### `local-store`
- Boundary: shared persistence adapter to external PGlite; no domain business logic.
  - `pglite-loader.js`: imports the vendored browser ESM PGlite class from `vendor/pglite/` via relative URL; exposes `createPGlite(dataDir = 'idb://smarter-eat')`.
  - `local-database.js`: `createLocalDatabase({ PGliteClass, dataDir })` returns initialized adapter with `query(sql, params)`, `one(sql, params)`, `many(sql, params)`, `transaction(async (tx) => ...)` where `tx` exposes `query/one/many`; awaits PGlite readiness and runs migrations once on init; singleton per app; no SQL string interpolation of user values.
  - `migrations.js`: static versioned migration definitions; creates `schema_migration`, applies v1 tables/indexes/default config row idempotently in a transaction, records version.
- Control / Entities: none. PGlite is infrastructure and SQL schema is centralized here; domain entities live in their BCs and reflect schema relations (IDs/FKs).
- Dependencies / allowed calls: Called by all domain controls (through injected `db`/executor); called by app-shell boundary only for initialization. No dependency on domain BCs.
- File placement:
  - `src/smarter-eat/local-store/boundary/pglite-loader.js`
  - `src/smarter-eat/local-store/boundary/local-database.js`
  - `src/smarter-eat/local-store/boundary/migrations.js`
  - `vendor/pglite/` (pinned browser ESM/WASM/data assets, `VERSION.txt`, `LICENSE`)
- Notes: Use `new PGlite('idb://smarter-eat')` (or vendored browser equivalent with explicit WASM/data URLs if required by the pinned distribution). Remote CDN URLs are forbidden. PGlite initialization errors are surfaced as German startup errors in app-shell, not silently ignored.

### `app-shell`
- Boundary: static bootstrap/composition/PWA lifecycle:
  - `app-shell.js`: initializes `local-store`, constructs BC controls/view dependencies (injecting clock/online/config), renders in-page navigation (“Heute”, “Verlauf”, “Profil”, “Einstellungen”) and active view; composes Today view with chat view; re-mounts Today after profile save and handles route refresh; prevents XSS via DOM APIs. No business logic or SQL.
  - `pwa-registration.js`: registers `./sw.js` with relative scope on load if supported, handles online/offline indicator events, and surfaces update/ready status non-intrusively.
  - Static files: `index.html` (CSP meta, `<html lang="de">`, relative module import), `manifest.webmanifest`, `sw.js`, `styles/app.css`, `icons/icon-192.png`, `icons/icon-512.png`.
- Control / Entities: none.
- Dependencies / allowed calls: app-shell boundary composes view boundary mount functions and initializes `local-store` boundary; it does not call domain controls/entities or write SQL. Other BC boundaries do not depend on app-shell.
- File placement:
  - `index.html`, `manifest.webmanifest`, `sw.js`, `styles/app.css`, `icons/icon-192.png`, `icons/icon-512.png`
  - `src/smarter-eat/app-shell/boundary/app-shell.js`
  - `src/smarter-eat/app-shell/boundary/pwa-registration.js`

### Cross-component flows and contracts

1. **Startup**: `index.html` → `app-shell` → `local-store` init (vendored PGlite + migrations) → register service worker → render nav + initial view. No profile → profile setup prompt; with profile → Today.
2. **Profile save → Today refresh**: profile boundary → `profile-management.saveProfile` → app-shell re-mounts active/Today view → `day-log.getToday` refreshes today’s snapshot from current profile. Past days are not touched.
3. **Today display**: `today-view` → `day-log.getToday` → `profile-management.getCurrentProfile` (snapshot refresh) + DB load → `Day` entity computes totals/traffic; `chat-view` asks `chat-conversation.loadState` → `provider-configuration` + DB for availability/messages/proposals.
4. **Chat success**: `chat-view` → `chat-conversation.sendMessage` → `provider-configuration.getConfiguration` → `inference-client` → provider; parser validates; clarification stored or proposal stored pending; no entries written unless confirmed.
5. **Proposal confirm**: `chat-view` → `chat-conversation.confirmProposal` → `local-store.transaction` → validate/replace proposal items → `day-log.addEntries(targetDate, items, {source:'ai', executor})` (ensures day/snapshot, inserts entries) → mark proposal confirmed. Any failure rolls back all.
6. **Manual fallback save**: failed turn: chat control transaction → `day-log.addFoodEntry`/`addMovementEntry` (target date, source manual) → turn status manual. Preemptive unavailability: chat control → daily-log add for today source manual.
7. **Past-day edit**: `history-view`/`day-view` → `day-log.getDay`/mutations → fixed day snapshot; live entries update totals; history summary derived by `listHistory`.
8. **AI failure**: inference client/parser raises typed error → chat control marks turn failed + persists error kind/status → chat view shows German error, Retry, inline manual form; no retries scheduled.

## 7. Data and Interface Contracts

### 7.1 Local schema (migration v1)

Stored in PGlite via `idb://smarter-eat`. All runtime DML/SELECT use `$1..$n` parameters; schema DDL is static.

```sql
-- schema_migration(version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())

-- profile: single local profile
CREATE TABLE IF NOT EXISTS profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sex TEXT NOT NULL CHECK (sex IN ('male','female')),
  age_years INTEGER NOT NULL CHECK (age_years BETWEEN 1 AND 120),
  height_cm INTEGER NOT NULL CHECK (height_cm BETWEEN 50 AND 250),
  weight_kg REAL NOT NULL CHECK (weight_kg BETWEEN 20 AND 400),
  goal_offset_kcal INTEGER NULL CHECK (goal_offset_kcal BETWEEN -5000 AND 5000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- inference_config: single local config row with HF default base URL
CREATE TABLE IF NOT EXISTS inference_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  base_url TEXT NOT NULL CHECK (length(base_url) > 0),
  api_token TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- day: one row per logged/current date; snapshots are fixed for past days
CREATE TABLE IF NOT EXISTS day (
  id BIGSERIAL PRIMARY KEY,
  day_date TEXT NOT NULL UNIQUE CHECK (day_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  profile_id INTEGER NOT NULL REFERENCES profile(id) ON DELETE RESTRICT,
  snapshot_sex TEXT NOT NULL CHECK (snapshot_sex IN ('male','female')),
  snapshot_age_years INTEGER NOT NULL CHECK (snapshot_age_years BETWEEN 1 AND 120),
  snapshot_height_cm INTEGER NOT NULL CHECK (snapshot_height_cm BETWEEN 50 AND 250),
  snapshot_weight_kg REAL NOT NULL CHECK (snapshot_weight_kg BETWEEN 20 AND 400),
  resting_energy_kcal INTEGER NOT NULL CHECK (resting_energy_kcal >= 0),
  goal_offset_kcal INTEGER NULL CHECK (goal_offset_kcal BETWEEN -5000 AND 5000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS food_entry (
  id BIGSERIAL PRIMARY KEY,
  day_id BIGINT NOT NULL REFERENCES day(id) ON DELETE CASCADE,
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  kcal INTEGER NOT NULL CHECK (kcal BETWEEN 0 AND 20000),
  source TEXT NOT NULL CHECK (source IN ('ai','manual')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS food_entry_day_idx ON food_entry(day_id);

CREATE TABLE IF NOT EXISTS movement_entry (
  id BIGSERIAL PRIMARY KEY,
  day_id BIGINT NOT NULL REFERENCES day(id) ON DELETE CASCADE,
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  kcal INTEGER NOT NULL CHECK (kcal BETWEEN 0 AND 20000),
  source TEXT NOT NULL CHECK (source IN ('ai','manual')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS movement_entry_day_idx ON movement_entry(day_id);

CREATE TABLE IF NOT EXISTS chat_message (
  id BIGSERIAL PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 10000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_turn (
  id BIGSERIAL PRIMARY KEY,
  user_message_id BIGINT NOT NULL UNIQUE REFERENCES chat_message(id) ON DELETE CASCADE,
  assistant_message_id BIGINT NULL UNIQUE REFERENCES chat_message(id) ON DELETE SET NULL,
  target_date TEXT NOT NULL CHECK (target_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  status TEXT NOT NULL CHECK (status IN ('pending','answered','failed','manual','dismissed')),
  error_kind TEXT NULL CHECK (error_kind IN ('unconfigured','offline','network','timeout','http','invalid_response')),
  error_status INTEGER NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS food_proposal (
  id BIGSERIAL PRIMARY KEY,
  turn_id BIGINT NOT NULL UNIQUE REFERENCES chat_turn(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','discarded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ NULL
);

CREATE TABLE IF NOT EXISTS proposal_item (
  id BIGSERIAL PRIMARY KEY,
  proposal_id BIGINT NOT NULL REFERENCES food_proposal(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('food','movement')),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  kcal INTEGER NOT NULL CHECK (kcal BETWEEN 0 AND 20000),
  position INTEGER NOT NULL CHECK (position >= 0),
  UNIQUE (proposal_id, position)
);
```
Migration seeds `inference_config(id=1, base_url='https://router.huggingface.co/v1', api_token='', model='')`. No seed profile. `day.profile_id` and entry day FKs are reflected in entities (`Day.profileId`, `FoodEntry.dayId`, `MovementEntry.dayId`, proposal/turn/message IDs). `proposal_item` replacement on confirm must preserve positions 0..n−1.

### 7.2 Domain formulas and invariants

- BMR: `Math.round(10 * weightKg + 6.25 * heightCm - 5 * ageYears + (sex === 'male' ? 5 : -161))`.
- `GoalOffset`: nullable signed integer −5000…5000; `null` = absent, `0` = valid explicit neutral offset. UI parser: empty string → `null`; otherwise strict integer parse (no decimals/NaN).
- `Day`: `intake = Σ food.kcal`; `movement = Σ movement.kcal`; `expenditure = resting_energy_kcal + movement`; `effectiveBudget = expenditure + (goal_offset_kcal ?? 0)` (no clamping); `remaining = effectiveBudget - intake`.
- Traffic light: red if `remaining < 0`; else green if `5 * remaining >= effectiveBudget`; else yellow (`remaining >= 0` and `5 * remaining < effectiveBudget`). Integer comparison avoids float boundary drift. Labels in German: `green → "Grün"`, `yellow → "Gelb"`, `red → "Rot"` with accessible state text.
- Date keys: local `YYYY-MM-DD`, validated by round-trip parse; lexical comparison equals chronological comparison; `dateKey > todayKey` = future rejection.
- Snapshot rules: today refresh on `getToday`/today mutation/profile-edit reload; past immutable; past missing day creation captures current `ProfileSnapshot` and current goal offset (nullable).

### 7.3 Control contracts (signatures / DTOs)

```text
profile-management:
  getProfile(): Promise<Profile|null>
  getCurrentProfile(): Promise<Profile>              // throws PROFILE_REQUIRED
  saveProfile({sex, ageYears, heightCm, weightKg, goalOffsetKcal}): Promise<Profile>

provider-configuration:
  getConfiguration(): Promise<InferenceConfig>
  getForDisplay(): Promise<{baseUrl:string, model:string, hasToken:boolean}>
  saveConfiguration({baseUrl, model, token?, clearToken?}): Promise<InferenceConfig>
  isConfigured(): Promise<boolean>

day-log:
  getToday(): Promise<Day>
  getDay(dateKey): Promise<Day|null>
  listHistory(): Promise<DaySummary[]>               // {dateKey, intakeKcal, effectiveBudgetKcal, remainingKcal, trafficLight}
  addFoodEntry(dateKey, {description,kcal,source}, {executor?}?): Promise<FoodEntry>
  addMovementEntry(dateKey, {description,kcal,source}, {executor?}?): Promise<MovementEntry>
  updateFoodEntry(id, {description,kcal}, {executor?}?): Promise<FoodEntry>
  updateMovementEntry(id, {description,kcal}, {executor?}?): Promise<MovementEntry>
  deleteFoodEntry(id, {executor?}?): Promise<void>
  deleteMovementEntry(id, {executor?}?): Promise<void>
  addEntries(dateKey, items[{kind,description,kcal}], {source, executor?}): Promise<Day>

chat-conversation:
  loadState({isOnline}): Promise<ChatStateDTO>
  sendMessage(text, {isOnline}): Promise<ChatStateDTO>
  retryTurn(turnId, {isOnline}): Promise<ChatStateDTO>
  dismissTurn(turnId): Promise<ChatStateDTO>
  saveManualFallback(turnId, {kind,description,kcal}): Promise<ChatStateDTO>
  addManualTodayEntry({kind,description,kcal}): Promise<ChatStateDTO>
  confirmProposal(proposalId, items[{kind,description,kcal}]): Promise<ChatStateDTO>
  discardProposal(proposalId): Promise<ChatStateDTO>
```
`ChatStateDTO` contains messages, turns (status/error/targetDate), proposals with items/status, `availability` (`available|unconfigured|offline`), and latest unresolved-turn flags. Boundaries never receive raw SQL rows with credentials except settings control’s `hasToken`; chat only receives the config internally.

### 7.4 Inference HTTP contract

- Request: `POST <baseUrl>/chat/completions`; headers `Content-Type: application/json`, `Authorization: Bearer <apiToken>`; body `{ "model": "<model>", "messages": [ {"role":"system","content":"<system prompt>"}, ...last ≤20 persisted messages up to current/retry user message ], "stream": false }`.
- Timeout: 30,000 ms via `AbortController`; timeout → `InferenceError('timeout')`.
- Response: HTTP 2xx; expected envelope `choices[0].message.content` string. Non-2xx → `InferenceError('http', status)`; fetch failure/no network → `network`; `navigator.onLine === false` → `offline`; missing/malformed envelope → `invalid_response`.
- Model content JSON schema (after trimming optional Markdown code fences):
```json
{
  "kind": "clarification",
  "message": "Kurze Rückfrage auf Deutsch",
  "items": []
}
```
or
```json
{
  "kind": "proposal",
  "message": "Kurze Zusammenfassung auf Deutsch",
  "items": [
    { "kind": "food", "description": "Haferflocken mit Milch", "kcal": 350 },
    { "kind": "movement", "description": "30 Minuten Joggen", "kcal": 300 }
  ]
}
```
Validation rules: `message` trimmed 1–1000; clarification requires empty/absent items; proposal requires 1–50 items; item `kind` food|movement; description trimmed 1–200; kcal strict integer 0–20,000. Invalid → `INFERENCE_INVALID_RESPONSE`, no DB writes for proposal/message? Proposal failures mark turn failed; user message preserved.
- System prompt (German, implementation detail contract): instructs model to act as nutrition estimator, respond ONLY with the JSON object (no prose/markdown), ask one concise German clarifying question (`kind:"clarification"`) when portions/quantities/ambiguities prevent estimation, otherwise return German descriptions and integer kcal `proposal` items; use `food` for eaten/drunk items and `movement` for activity; never include non-food/non-activity; if input is unclear or not loggable, ask a clarification.

### 7.5 Error codes and mapping

Typed domain errors carry `code`; boundaries map to German user messages and never display raw codes/stack traces/provider bodies.

| Area | Codes |
| --- | --- |
| Profile | `PROFILE_REQUIRED`, `INVALID_SEX`, `INVALID_AGE`, `INVALID_HEIGHT`, `INVALID_WEIGHT`, `INVALID_GOAL_OFFSET` |
| Inference config | `INVALID_BASE_URL`, `INVALID_MODEL`, `INVALID_TOKEN` |
| Daily log | `INVALID_DATE`, `FUTURE_DATE`, `INVALID_DESCRIPTION`, `INVALID_KCAL`, `INVALID_ENTRY_KIND`, `INVALID_SOURCE`, `INVALID_ITEMS`, `ENTRY_NOT_FOUND`, `DAY_NOT_FOUND` |
| Chat | `INVALID_MESSAGE`, `CHAT_TURN_UNRESOLVED`, `TURN_NOT_FOUND`, `TURN_NOT_RETRYABLE`, `PROPOSAL_NOT_FOUND`, `PROPOSAL_ALREADY_RESOLVED`, `MANUAL_ENTRY_NOT_ALLOWED`, `INFERENCE_UNCONFIGURED`, `INFERENCE_OFFLINE`, `INFERENCE_NETWORK`, `INFERENCE_TIMEOUT`, `INFERENCE_HTTP`, `INFERENCE_INVALID_RESPONSE` |

Key German messages (stable semantics, not exact wording required beyond German): unconfigured `"Die KI ist nicht konfiguriert. Bitte URL, Token und Modell in den Einstellungen speichern oder Einträge manuell erfassen."`; offline `"Du bist offline. Die KI ist nicht erreichbar; du kannst Einträge manuell erfassen."`; retry/generic failure `"Die KI-Anfrage ist fehlgeschlagen. Bitte erneut versuchen oder Einträge manuell erfassen."`; future date `"Zukünftige Tage können nicht bearbeitet werden."`; invalid kcal `"Bitte gib einen ganzen Wert zwischen 0 und 20000 kcal ein."`.

### 7.6 UI contracts / test hooks

- Stable labels in German: nav `Heute`, `Verlauf`, `Profil`, `Einstellungen`; Today metrics `Rest-Budget`, `Tagesbudget`, `Verbrauch`, `Grundumsatz`, `Bewegung`, `Aufnahme`, `Zielanpassung`; traffic `Grün`/`Gelb`/`Rot`; actions `Speichern`, `Abbrechen`, `Löschen`, `Bearbeiten`, `Bestätigen`, `Verwerfen`, `Erneut versuchen`, `Manuell erfassen`.
- Use `data-testid` hooks listed in each boundary section to keep Playwright tests robust without coupling to copy where not required.
- All user/provider text inserted with `textContent` or DOM node creation; never `innerHTML`.
- Profile setup gate: when profile absent, Today displays German setup prompt and controls disabled; profile form accessible through nav and gate.

## 8. Implementation Plan

Ownership: **implementer owns production files and production configuration only** (never tests, test fixtures/configs, test data, or `docs/handoffs/**`). **Tester owns `tests/**` only** (test code, test configs, static test server, fixtures) and never modifies production.

Ordered production changes:

1. **Tooling and repository configuration**
   - `package.json` (`"type": "module"`, Node ≥20; no runtime `dependencies`; devDependencies: `eslint`, `globals`, `vitest`, `@vitest/coverage-v8`, `@playwright/test`, `@axe-core/playwright`, `jscpd`, `@electric-sql/pglite` for vendoring provenance; scripts: `lint`, `duplication`, `test:unit`, `test:e2e`, `test`, `check`). Scripts reference tester-owned config files `tests/vitest.config.js` and `tests/playwright.config.js`; implementer must not create tests.
   - `package-lock.json` committed; `.gitignore` (`node_modules/`, test artifacts, `_site/`).
   - `eslint.config.js` (flat config; browser ESM globals for `src/`/`sw.js`, Node for config; forbid `eval`, `new Function`, `innerHTML`, `outerHTML`, `document.write`); `.jscpd.json` (threshold 5, ignore `vendor/**`, `tests/**`, `docs/**`, `node_modules/**`).
   - `.github/workflows/ci.yml` (Node 22, `npm ci`, Playwright Chromium install, `npm run check`, `npm audit --omit=dev --audit-level=high`); `.github/workflows/codeql.yml` (JavaScript/TypeScript SAST on push/PR); `.github/workflows/pages.yml` (copy runtime files only — `index.html`, `manifest.webmanifest`, `sw.js`, `styles/`, `icons/`, `src/`, `vendor/` — to `_site` and deploy Pages); `.github/dependabot.yml` (npm + github-actions weekly); `.githooks/pre-commit` (lint + duplication) documented in README.
   - `README.md` documenting local static serving, test commands, GitHub Pages deployment, vendored PGlite version/update process, service-worker cache version bump requirement, local-only privacy.

2. **Vendor PGlite**
   - Create `vendor/pglite/` containing the complete browser ESM distribution and referenced WASM/data files from the pinned `@electric-sql/pglite` package; include `VERSION.txt` (package version) and `LICENSE`. No runtime CDN URLs in any source/HTML; verify PGlite initializes with `idb://smarter-eat` via relative URLs.

3. **Static app shell and PWA**
   - `index.html` (German meta, CSP, relative CSS/module entry, nav placeholder), `styles/app.css` (responsive mobile-first, focus styles, traffic-light colors with sufficient contrast, no inline styles), `manifest.webmanifest`, icons `icons/icon-192.png` and `icons/icon-512.png`, `sw.js` (precache list of all runtime files, cache version, cache-first static GET, navigation fallback, no interception of non-GET/cross-origin/AI calls, activate cleanup).
   - `src/smarter-eat/app-shell/boundary/app-shell.js`, `pwa-registration.js`: initialization, in-page navigation, view mounting, online/offline indicator, service-worker registration; catch startup failures with German message.

4. **`local-store` boundary**
   - `pglite-loader.js`, `local-database.js`, `migrations.js`: vendored import, `idb://smarter-eat`, ready await, `schema_migration`, v1 schema and default config row, transaction executor, `query/one/many`, parameterized API only. Ensure migrations idempotent and errors propagate.

5. **`profile` BC**
   - Entities (`sex.js`, `goal-offset.js`, `profile-snapshot.js`, `profile.js`), control (`profile-management.js`), boundary (`profile-form.js`). Implement validation, BMR, snapshot, upsert prepared statements, German error mapping, goal-offset blank/null vs 0 parsing.

6. **`inference-settings` BC**
   - Entity (`inference-config.js`), control (`provider-configuration.js`), boundary (`inference-settings-form.js`). Implement default URL, normalization, token-preserve/clear semantics, masked token UX, persistence, configured check.

7. **`daily-log` BC**
   - Entities (`traffic-light.js`, `food-entry.js`, `movement-entry.js`, `day.js`), control helpers (`local-date.js`, `day-log.js`), boundaries (`today-view.js`, `history-view.js`, `day-view.js`, `entry-form.js`). Implement date validation, today snapshot refresh, past immutability, backfill capture, CRUD with source rules, `addEntries` transactional executor support, totals/traffic display, history filtering/sorting, edit/delete visibility rules (today no general manual add; past full manual forms), date-change refresh on `visibilitychange`.

8. **`chat-nutrition` BC**
   - Entities (`inference-error.js`, `chat-message.js`, `chat-turn.js`, `food-proposal.js`, `proposal-item.js`), control (`prompt.js`, `response-parser.js`, `chat-conversation.js`), boundary (`inference-client.js`, `manual-fallback-form.js`, `chat-view.js`). Implement 30s timeout, typed errors, strict parser/schema, last-20 context, persisted turn/proposal state, retry/dismiss/manual lifecycle, preemptive unavailability detection, proposal transactional confirm/discard, no auto retry/queue, German messages, DOM-safe rendering.

9. **Composition and final static wiring**
   - Wire all controls/views in `app-shell`, mount Today + chat, History + day view, Profile, Settings; ensure profile save refreshes Today; route changes refresh availability/online state; finalize `sw.js` precache list and cache version; verify no absolute root URLs and no inline scripts/styles; verify CSP allows only same-origin assets plus configured AI connections.
   - Update README with run/deploy/cache/version notes. Do not create or edit any test file.

Likely production files (final expected set):
- Root: `index.html`, `manifest.webmanifest`, `sw.js`, `styles/app.css`, `icons/icon-192.png`, `icons/icon-512.png`, `vendor/pglite/*`, `package.json`, `package-lock.json`, `eslint.config.js`, `.jscpd.json`, `.gitignore`, `README.md`, `.githooks/pre-commit`, `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `.github/workflows/pages.yml`, `.github/dependabot.yml`
- Source: `src/smarter-eat/{app-shell,local-store,profile,inference-settings,daily-log,chat-nutrition}/...` exactly as listed in Section 6.

## 9. Test Plan and Traceability

Ownership: **tester owns `tests/**` only**; tester must not modify production or handoffs. Tests must be deterministic (fixed clock, stubbed external AI only), isolated (fresh Playwright context/storage per test), and traceable by requirement IDs in names/comments.

### 9.1 Test infrastructure (tester-owned)
- `tests/vitest.config.js`: Node environment, ESM, v8 coverage over `src/smarter-eat/**/{control,entity}/**/*.js` (excluding blank lines; threshold ≥80% lines for control/entity modules), test file pattern `tests/unit/**/*.test.js`.
- `tests/playwright.config.js`: Chromium project, static server from `tests/static-server.mjs`, base URL under `/smarter-eat/` to validate GitHub Pages subpath; fresh context per test; trace on failure; no shared storage.
- `tests/static-server.mjs`: dependency-free Node HTTP static server limited to repository runtime files (no directory traversal beyond repo root), serving `index.html` at `/smarter-eat/` and correct MIME types for JS/CSS/WASM/JSON/manifest/PNG; test-only AI stub endpoint optional if route interposition is insufficient.
- Helpers: AI fixture JSONs (clarification, proposal food+movement, malformed, empty, >50 items), Playwright route helper handling CORS/preflight for configured AI endpoint (or same-origin stub URL configured via test), DB count/state inspection helper via UI or production module imports, console/pageerror spies, fixed local dates via Playwright clock injection.
- Test file layout:
  - `tests/unit/profile/profile.test.js`
  - `tests/unit/daily-log/day.test.js`
  - `tests/unit/daily-log/local-date.test.js`
  - `tests/unit/inference-settings/inference-config.test.js`
  - `tests/unit/chat-nutrition/response-parser.test.js`
  - `tests/unit/chat-nutrition/inference-client.test.js`
  - `tests/e2e/app-shell.spec.js`
  - `tests/e2e/profile-budget.spec.js`
  - `tests/e2e/today-view.spec.js`
  - `tests/e2e/inference-settings.spec.js`
  - `tests/e2e/chat-flow.spec.js`
  - `tests/e2e/chat-fallback.spec.js`
  - `tests/e2e/history-snapshots.spec.js`
  - `tests/e2e/offline-pwa.spec.js`
  - `tests/e2e/data-integrity.spec.js`
  - `tests/e2e/security.spec.js`
  - `tests/e2e/accessibility.spec.js`
  - `tests/e2e/performance.spec.js`
  - `tests/e2e/compatibility.spec.js`

### 9.2 Required scenarios (happy, negative, boundary, regression)

- **Unit — profile**: valid profile construction; every field min/max (age 1/120, height 50/250, weight 20/400, goal −5000/0/5000) and out-of-range/type/empty failures; sex enum; goal parse blank→null vs `0`→explicit 0; BMR exact examples male/female and rounding; snapshot immutability/values.
- **Unit — daily-log entities/date**: intake/movement/expenditure/budget/remaining formulas with absent/0/+offset/−offset and negative budget; traffic-light boundaries (green 20% exact, yellow 0 and just below 20%, red −1, negative budget, zero budget); entry validation boundaries; local date formatting/leap year/round-trip invalid dates/future comparison; snapshot has no mutator (regression).
- **Unit — inference config**: default URL; normalize trailing slash; reject non-http(s)/empty/too long; configured requires base+model+token; `chatCompletionsUrl`; token-less/unconfigured state.
- **Unit — response parser / inference client**: valid clarification/proposal; fenced JSON stripping; malformed JSON; missing/extra fields; kind invalid; items empty for proposal; clarification with items rejected; kcal bounds/non-integer; >50 items; non-2xx mapping/status; timeout with fake timers (30s); network failure; `navigator.onLine=false` offline; missing `choices[0].message.content` invalid response; no token/raw payload in thrown error.
- **Playwright — app shell/bootstrap (FR-1/2/NFR-4)**: subpath load with relative assets/no cross-origin asset requests; clean-start profile gate; migration idempotent re-init through production LocalDatabase; persistence across reload; no bundler artifacts; vendor provenance present; startup error handling.
- **Playwright — profile/budget (FR-3/4/5/13)**: first-run invalid inputs (empty/out of range/sex/goal) show German errors and no save; save valid; edit profile and see today BMR/budget refresh; explicit goal 0 vs absent display/storage distinction; negative offset causing negative budget; Today displays expenditure breakdown/effective budget/remaining/traffic text.
- **Playwright — today (FR-6/8/13)**: with AI configured+online, today has no manual add button; edit/delete existing food/movement updates lists/totals/traffic boundaries; invalid edit rejected; reload persists; date-change refresh behavior; no profile gate; German labels.
- **Playwright — inference settings (FR-9/NFR-1)**: default URL; invalid URL/model; save token/model persistence; reload shows hasToken without prefilled token; blank save preserves token; clear token disables AI; offline save works locally; token not in DOM/localStorage/console/requests URL.
- **Playwright — chat flow (FR-10/11)**: configured+online chat sends expected request body (model, system + last 20, Authorization); clarification response displays question, no entries, user replies; proposal response shows review pending, reload persists, no entries before confirm; edit item kcal/description and confirm saves exactly once on today; remove all items → confirm rejected; discard saves none; double-confirm rejected/no duplicate totals; malformed/invalid/HTTP errors route to fallback; request target only configured URL; chat history persists/reloads; proposal target date across midnight captured at send (clock test).
- **Playwright — chat fallback/failure (FR-12/C16/C18)**: unconfigured Today shows notice + manual add and disables send/no AI request; offline Today same; save manual today creates entry (source manual) and stays only while unavailable; go online/configure → fallback hides/chat enabled; configured+online send with route abort/HTTP 500/30s timeout/invalid JSON → failed turn keeps user message, error + Retry + manual form, no entries; retry failure no duplicate user message/no auto retry; retry success exactly one assistant message + fallback closes; manual fallback save creates one manual entry for target date and closes form; manual save invalid input leaves form/turn failed; dismiss closes form/no entry, error/Retry remains, new message allowed and old turn not retryable; sending while latest pending/failed rejected; reload preserves failed/dismissed/manual state; offline during send → offline failure.
- **Playwright — history/snapshots (FR-6/7/14/NFR-4)**: create past day via date input; backfill captures current profile/goal snapshot; add/edit/delete past food/movement; movement edit recalculates past expenditure/budget/traffic while snapshot BMR/goal fixed; later profile/goal edit does not change past day; Today refresh on profile edit; future date rejected; history sorted desc, shows only days with entries, excludes today; selecting empty past day then first entry creates day and appears; all entries deleted excludes from history; reload persistence; regression: past todo unchanged after profile change and movement edit.
- **Playwright — offline/PWA (FR-15/NFR-6)**: manifest properties/icons; service worker registered/active and precache includes runtime assets; offline reload renders shell+DB; offline History/Profile/Settings edits persist; offline AI shows fallback/no queued requests; non-GET/cross-origin not cached; cache version documented; Pages workflow copies runtime files only; subpath works.
- **Playwright — data integrity/security (NFR-1/2/4/8)**: SQL meta strings in profile/description/config/chat content round-trip literally and tables remain; malicious HTML/script strings render literal, no script execution, no CSP violations; runtime network observer sees only same-origin assets + configured AI; no token in localStorage/cache/console/DOM; transaction rollback test (production modules force failure after proposal import/entry insert → neither entries nor proposal status persist); no unhandled pageerror; German error feedback for forced failures; invalid mutations leave counts unchanged.
- **Playwright — accessibility/compatibility/performance (NFR-3/5/6)**: axe no serious/critical on Today/History/Profile/Settings/chat review/fallback; keyboard-only flows; traffic light text/accessible name; 360px no horizontal overflow; German UI assertions; localhost cold load/interaction timing budgets; viewport desktop/mobile.
- **Regression focus**: profile edit after past data; repeated proposal confirmation; reload/restart after every state transition; movement edit on snapshot past day; history filtering after delete; token blank-save/clear; offline→online transition; local date rollover; zero/absent goal offset distinction.

### 9.3 Traceability matrix

| Requirement | Planned tests (files/cases) |
| --- | --- |
| FR-1 | `app-shell.spec.js` subpath/no-CDN/vendor/bootstrap/profile gate; reviewer asset audit |
| FR-2 | `app-shell.spec.js` persistence/re-init; `history-snapshots.spec.js` reload; `data-integrity.spec.js` migration/transactions; `security.spec.js` no exfiltration |
| FR-3 | `profile.test.js` validation; `profile-budget.spec.js` setup/edit/invalid persistence/0-vs-null |
| FR-4 | `profile.test.js` BMR examples/rounding; `profile-budget.spec.js` displayed BMR |
| FR-5 | `day.test.js` offset/budget; `profile-budget.spec.js` goal display and negative budget; `history-snapshots.spec.js` goal snapshot |
| FR-6 | `day.test.js`/entry validation; `today-view.spec.js` edit/delete today, no manual add; `history-snapshots.spec.js` past add/edit/delete/future rejection |
| FR-7 | `history-snapshots.spec.js` snapshot fixed/live movement/backfill/today refresh/midnight; regression tests |
| FR-8 | `day.test.js` all boundary/negative cases; `today-view.spec.js` UI totals/traffic text; `history-snapshots.spec.js` past movement recalculation |
| FR-9 | `inference-config.test.js`; `inference-settings.spec.js` default/validation/persistence/token-preserve/clear/offline save |
| FR-10 | `response-parser.test.js`; `inference-client.test.js` timeout/errors; `chat-flow.spec.js` request body/clarification/proposal/no-save-before-confirm/history/reload/invalid response |
| FR-11 | `chat-flow.spec.js` review edit/confirm/discard/empty-item rejection/double-confirm/no duplicate entries; `data-integrity.spec.js` transaction rollback |
| FR-12 | `inference-client.test.js` error mapping; `chat-fallback.spec.js` unconfigured/offline preemptive form/manual save/abort/500/timeout/invalid retry/dismiss/no-queue/reload/state guards |
| FR-13 | `today-view.spec.js` all labels/values/breakdown/edit-delete refresh/profile gate; `profile-budget.spec.js` formula display |
| FR-14 | `history-snapshots.spec.js` sorting/filtering/exclusions/date input/backfill/empty day/future rejection/edits |
| FR-15 | `offline-pwa.spec.js` manifest/SW/precache/offline reload/local edits/offline AI/no cache cross-origin/no queue; `compatibility.spec.js` subpath |
| NFR-1 | `security.spec.js` network/token/DOM/CSP/XSS; `inference-settings.spec.js` token visibility; reviewer audit |
| NFR-2 | `security.spec.js` SQL injection strings; `data-integrity.spec.js`; reviewer SQL audit |
| NFR-3 | `performance.spec.js` load/init/mutation timing/non-blocking AI; `today-view.spec.js` interaction updates; reviewer |
| NFR-4 | `app-shell.spec.js` reload/idempotent migration; `data-integrity.spec.js` rollback/atomicity/invalid no-mutation; `offline-pwa.spec.js` cache addAll; reviewer |
| NFR-5 | `accessibility.spec.js` axe/keyboard/traffic accessible text/viewport; `compatibility.spec.js` 360px; reviewer |
| NFR-6 | `compatibility.spec.js` German labels/subpath/relative URLs/viewports; `offline-pwa.spec.js` Pages workflow/manifest; reviewer cross-browser |
| NFR-7 | Quality gate commands (`lint`, `duplication`, coverage, unit/e2e, `audit`) run by tester/reviewer; reviewer BCE/file placement/lockfile/Dependabot/CI inspection |
| NFR-8 | `chat-fallback.spec.js` German error states/no pageerror; `security.spec.js` console/token/no raw payload; `today-view.spec.js` validation; reviewer |

## 10. Quality Gates and Verification

Repository instructions (AGENT.md) require BCE structure, CI/CD with code-quality checks and automated tests, and prepared statements for all database access. Concrete gates:

```bash
npm ci
npm run lint                 # ESLint: 0 errors; forbidden unsafe DOM/eval rules
npm run duplication          # jscpd in src/ <= 5% duplication
npm run test:unit            # Vitest unit tests; control/entity coverage >= 80% lines
npm run test:e2e             # Playwright Chromium e2e against tests/static-server.mjs at /smarter-eat/
npm audit --omit=dev --audit-level=high   # production dependency vulnerability gate
npm run check                # lint + duplication + unit + e2e + audit (CI command)
```

Verification notes:
- Functional verification: Playwright e2e covers FR-1…FR-15 including negative/boundary/regression cases in Section 9; reviewer independently runs the suite and maps evidence to FR/NFR.
- Non-functional verification: security/privacy network/DOM/console checks (NFR-1), injection round-trip + code audit (NFR-2), timing assertions (NFR-3), persistence/rollback/idempotency (NFR-4), axe + keyboard + viewport (NFR-5), subpath/German/Pages workflow (NFR-6), CI/lint/coverage/jscpd/audit/BCE placement (NFR-7), German errors/no unhandled errors/sanitized logs (NFR-8).
- CI: GitHub Actions `.github/workflows/ci.yml` must run the check suite on push/PR; Pages workflow deploys only runtime files after checks. Tester runs local gates and records exact commands/results; reviewer re-runs relevant gates read-only.
- Manual/static verification: reviewer checks no CDN imports, no production bundler output, vendored PGlite provenance, prepared SQL, CSP meta, SW cache version/precache completeness, BCE layer directions/file placement, ownership boundaries (`git diff`).

## 11. Risks, Edge Cases, and Rollout/Rollback

Risks and mitigations:
- **PGlite browser assets/future package changes**: pin the package version, vendor complete dist + `VERSION.txt`/`LICENSE`, e2e smoke test initializes real PGlite offline. Updating PGlite requires re-vendoring, version note, and rerunning e2e.
- **AI provider variability**: OpenAI-compatible providers/models may reject `stream:false` or return non-JSON/fenced JSON; strict parser + invalid_response fallback. No automatic retry prevents loops. Token/model configurable; unconfigured state explicit.
- **Local token exposure via XSS**: strict CSP, no inline scripts/styles, DOM text APIs only, ESLint unsafe-DOM rules, token not prefilled/logged/cached; local-only storage accepted residual risk since no backend.
- **PGlite single-tab concurrency**: simultaneous tabs may conflict; documented assumption A4. If observed, future mitigation is a single-connection worker/Web Locks; not in MVP.
- **Offline first visit**: service worker cannot serve before first successful load; app shows normal offline browser error. After install, precache covers all runtime assets; cache version bump discipline documented.
- **Midnight/date rollover**: today snapshot refresh depends on reload/mutation/`visibilitychange`; proposal/manual target date captured at send time; tests use controlled clock. Deleted all entries on a past day hide it from History while day row/snapshot remains.
- **Negative/zero budget edge**: formula un-clamped; traffic-light integer rules defined and tested (`red` for negative budgets, `green` for zero budget/zero intake).
- **Backward/forward schema compatibility**: greenfield schema v1; future data changes must be additive migrations. Downgrading app after a newer migration is unsupported (documented residual risk).
- **Service worker stale cache**: cache-first requires bumping cache name on asset changes; README + reviewer check. `skipWaiting`/`clients.claim` may update active app; tests verify reload works.

Rollout/rollback:
- Greenfield static deployment to GitHub Pages via Pages workflow after CI; no server/database migrations. Rollback is redeploying the previous static commit; browser IndexedDB data remains local and schema v1 should be read compatibly by prior v1 builds. Clearing site data remains the user-side reset because no export/import in MVP.
- No feature flags. Documentation `README.md` explains static serving, PWA install/offline, config, privacy, cache/version maintenance.

## 12. Open Questions

None

## 13. Handoff Checklist

- [x] Implementer knows production-only scope and will not modify tests, test configs, test fixtures, or handoffs.
- [x] Tester knows test-only scope (`tests/**`) and will not modify production or handoffs.
- [x] Every FR and NFR has objective acceptance criteria and a verification method.
- [x] Reviewer can verify each requirement from the design and test evidence, including BCE placement, prepared statements, security/privacy, accessibility, and quality gates.







