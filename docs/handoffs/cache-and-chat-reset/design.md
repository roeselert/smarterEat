# Cache leeren und Chat-Verlauf löschen — Design Handoff

## 1. Summary

This change adds two user-facing maintenance actions to smarterEat:

1. **Offline-Cache leeren und neu laden** in the Einstellungen view: the user can force the PWA to fetch and activate the current deployed version by deleting all app-owned Cache Storage entries (`smarter-eat-shell-*`), unregistering app-scoped service worker registrations, and reloading the page. PGlite/IndexedDB data is never touched.
2. **Chat-Verlauf löschen** in the Today chat section: the user can immediately delete the displayed chat history (`chat_message` rows) while preserving `chat_turn`, `food_proposal`, `proposal_item`, daily log entries, profile, and inference configuration.

Because `chat_turn.user_message_id` currently references `chat_message(id) ON DELETE CASCADE`, deleting chat messages would cascade into turns and proposals. The design therefore adds an additive schema migration (v2) that changes this reference to nullable with `ON DELETE SET NULL`, allowing message deletion while preserving turn/proposal rows and their statuses.

All UI text is German. No production bundler is introduced; new runtime modules are native ES modules and must be added to `sw.js` `PRECACHE_URLS`, with `CACHE_VERSION` bumped.

## 2. Scope

### In scope

- A new "App-Cache" section in the Einstellungen view with a "Cache leeren und neu laden" button.
- Cache clearing behavior: delete all Cache Storage entries whose name starts with `smarter-eat-shell-`; unregister service worker registrations whose scope equals the app scope; automatically reload; block when offline; show German errors; never touch IndexedDB/PGlite or other cache names.
- Update the header PWA update hint (`pwa-registration.js`) to point users to the Einstellungen cache control.
- A new "Chat-Verlauf löschen" button in the KI-Chat section on the Today view; visible but disabled when no `chat_message` rows exist; immediate action without confirmation; works offline/unconfigured.
- Control-layer `clearHistory()` that atomically deletes all `chat_message` rows and rejects while the latest turn is `pending`.
- Schema migration v2 making `chat_turn.user_message_id` nullable with `ON DELETE SET NULL`; preserved `chat_turn` rows map to `null` message ids.
- Update the chat retry behavior for preserved turns whose user message was deleted (reject with typed error and omit/disable Retry in UI).
- Service worker cache version bump and precache list update for new runtime file(s).
- Unit and e2e test coverage for both actions, retention guarantees, migration, offline/error/pending/boundary/regression cases.

### Out of scope

- Clearing PGlite/IndexedDB data, profile, daily entries, inference config, or tokens from the cache-clear action.
- Deleting confirmed daily-log entries when clearing chat history.
- Deleting or resetting `chat_turn`, `food_proposal`, or `proposal_item` rows when clearing chat history (they are preserved by clarification Q5; only displayed `chat_message` rows are deleted).
- Confirmation dialogs (`window.confirm` or inline two-step) for either action.
- Cancelling an in-flight AI request or changing the existing retry/fallback lifecycle beyond guarding cleared-turn retries.
- Browser HTTP cache eviction (outside Cache Storage API control), multi-tab coordination, backend/server changes, or bundler introduction.
- Any change to `profile`, `daily-log`, or `inference-settings` behavior.

## 3. Clarifications and Assumptions

### Clarifications (question -> answer)

| # | Question | Answer |
| --- | --- | --- |
| Q1 | Where should the cache-clear control live and when should it be visible? | Settings section (`Einstellungen`) as an "App-Cache" section with "Cache leeren und neu laden", always available; header PWA hint points users there. |
| Q2 | What exactly should clear caches do? | Delete all `smarter-eat-shell-*` Cache Storage entries, unregister app-scoped service worker registrations, then reload. Never touch IndexedDB/PGlite or other cache names. |
| Q3 | How should cache clearing behave while offline? | Block when offline; show German error; make no changes and do not reload. |
| Q4 | Should destructive actions require confirmation? | No confirmation; execute immediately on click (no inline confirmation, no `window.confirm`) for both actions. |
| Q5 | What exactly should clear chat history delete and preserve? | Delete only the chat messages that make up the displayed chat history (`chat_message` rows). Preserve `chat_turn`, `food_proposal`, `proposal_item`, daily-log entries, profile, and inference config. This overrides the designer's broader deletion recommendation. |
| Q6 | Where should the chat clear control live and when should it be enabled? | In the KI-Chat section on Today view; visible but disabled when no chat messages exist; works offline. |
| Q7 | What happens when clearing while an AI request is in flight or latest turn is pending? | Disable the button while send/retry is busy or latest turn is `pending`; control layer rejects with a typed error mapped to a German message; do not cancel the in-flight request. |

### Assumptions (with impact if wrong)

| # | Assumption | Impact if wrong |
| --- | --- | --- |
| A1 | `navigator.onLine` is an acceptable online proxy consistent with existing app behavior; if it reports online while network is unavailable, the reload after cache clear may fail. | A more robust connectivity probe would be required before allowing cache deletion; tests should still cover offline false-positive as residual risk. |
| A2 | App-owned Cache Storage entries are identified solely by the existing prefix `smarter-eat-shell-` from `sw.js`; app-scoped service worker registrations equal `new URL('./', location.href).href`. | If cache naming or scope changes, the prefix/scope constants must be updated and tests adjusted. |
| A3 | The displayed chat history is exactly the list of `chat_message` rows rendered by `chat-view.js`; proposals and failure/turn controls are derived from preserved turn/proposal tables. | If product expects proposal/failed-turn UI to disappear on "clear chat history", schema/turn/proposal deletion would be required instead, contradicting clarification Q5. |
| A4 | The browser HTTP cache is outside the scope of Cache Storage clearing/reload; GitHub Pages HTTP cache headers may still influence how quickly non-SW-cached assets refresh. | If stale assets persist in HTTP cache, cache busting or deployment header changes would be needed; documented residual risk. |
| A5 | Single active tab / connection remains the assumption (existing MVP A4); another tab may still hold stale in-memory state after one tab clears chat messages. | Multi-tab reload/broadcast coordination would be needed. |
| A6 | Clearing chat messages while a failed/dismissed turn is preserved intentionally leaves its turn state (and its error/manual fallback/dismiss UI) intact; the next AI context contains no cleared messages. | If failed-turn UI should be cleared too, that requires clearing or mutating turns, contradicting Q5 preservation. |

## 4. Functional Requirements

### FR-1: Clear app caches and reload to load the current version
- Requirement: In Einstellungen, provide an "App-Cache" section with a "Cache leeren und neu laden" button that executes immediately on click (no confirmation). It must require online state, delete all Cache Storage entries whose name starts with `smarter-eat-shell-`, unregister app-scoped service worker registrations, and reload the page. It must never delete/alter PGlite IndexedDB data, other Cache Storage names, or any user data. If offline or cache APIs fail, show a German error, do not reload, and leave the app usable.
- Acceptance criteria (Given/When/Then):
  - Given cache entries `smarter-eat-shell-v1` and an unrelated `other-app-cache`, and existing PGlite profile/entries/chat/config data, when the user clicks `Cache leeren und neu laden` online in Einstellungen, then `smarter-eat-shell-*` caches are deleted, app-scoped service worker registration(s) are unregistered, the page reloads, the app re-registers `./sw.js`, and all PGlite data (profile, entries, chat messages/turns/proposals, inference config/token) remains after reload.
  - Given another Cache Storage entry not matching `smarter-eat-shell-`, when clearing caches, then that entry remains.
  - Given the app is offline (`navigator.onLine === false`), when the user clicks the button, then a German offline error is shown and no cache is deleted, no service worker is unregistered, and no reload occurs.
  - Given the Cache Storage API is unsupported or deletion/unregistration rejects, when the user clicks the button, then a German error is shown, no reload occurs, the button becomes usable again, and the current app remains operational.
  - Given a waiting/new service worker is detected by `pwa-registration.js`, then the header `pwa-status` update message directs the user to clear the cache in Einstellungen.
- Priority: Must
- Verification: Playwright e2e for online clear/reload/data retention/other-cache retention/offline block/error handling; unit/boundary test for `app-cache.js`; static `sw.js` precache/version checks.

### FR-2: Clear chat history (displayed messages only)
- Requirement: In the KI-Chat section on Today, provide a "Chat-Verlauf löschen" button that executes immediately on click (no confirmation). It deletes all rows from `chat_message` (the displayed chat history) in one transaction, preserves all `chat_turn`, `food_proposal`, `proposal_item`, daily-log, profile, and inference-config data, and works offline/unconfigured. It is disabled when there are no chat messages, while a send/retry is busy, or while pending is indicated by the existing state fields (`state.latestTurnStatus === 'pending'`, or equivalently `state.latestTurn?.status === 'pending'`; no new `ChatStateDTO` field is required). Control-layer `clearHistory()` must enforce the pending-turn guard and return updated chat state.
- Acceptance criteria (Given/When/Then):
  - Given stored chat messages, turns, pending proposals, confirmed/discarded proposals, daily entries, profile, and inference config, when the user clicks `Chat-Verlauf löschen` on Today, then all `chat_message` rows are deleted, the message list renders empty, the button becomes disabled, and `chat_turn`/`food_proposal`/`proposal_item`/daily-log/profile/config rows remain unchanged in count/content except that turn message-id columns become `null`.
  - Given a pending proposal exists, when chat history is cleared, then the pending proposal review card remains visible and Confirm/Discard still work on the original turn target date; confirmed/discarded proposals remain persisted and are not rendered as pending.
  - Given the button is clicked without confirmation, then deletion happens immediately on the single click.
  - Given there are no chat messages, then the button is visible but disabled; calling `clearHistory()` directly succeeds idempotently without altering turns/proposals.
  - Given the chat is offline or AI is unconfigured, when messages exist, then the clear button remains enabled and clears messages locally.
  - Given a send/retry is busy or `state.latestTurnStatus === 'pending'` (equivalently `state.latestTurn?.status === 'pending'`), then the button is disabled and `clearHistory()` rejects with `CHAT_BUSY` mapped to a German message without deleting messages or cancelling the request.
  - Given messages were cleared and the user sends a new message later (when chat is otherwise allowed), then stored/displayed messages contain only the new turn and the AI request context excludes cleared messages.
- Priority: Must
- Verification: Unit tests for `chat-conversation.clearHistory` and retained/preserved tables; Playwright e2e for button behavior, disabled states, offline use, pending proposal workflows, failed-turn preservation, and request context after clear.

### FR-3: Schema migration v2 for nullable turn message references
- Requirement: Add migration v2 to make `chat_turn.user_message_id` nullable and change its FK to `chat_message(id) ON DELETE SET NULL`, while keeping `assistant_message_id` nullable with `ON DELETE SET NULL`. Migration must apply idempotently to fresh and existing v1 databases via `schema_migration`.
- Acceptance criteria (Given/When/Then):
  - Given a fresh database, when migrations run, then schema version 2 is recorded and `chat_turn.user_message_id` is nullable with `ON DELETE SET NULL`.
  - Given an existing v1 database with turns/proposals/messages, when migration v2 runs, then all existing rows remain intact and the new FK behavior applies; re-running initialization does not reapply or error.
  - Given a preserved `chat_turn` row, when all `chat_message` rows are deleted, then the turn row remains with `user_message_id = NULL` and `assistant_message_id = NULL`, and its `food_proposal`/`proposal_item` rows remain.
  - Given `ChatTurn.fromRow`/`mapTurn` receives null message ids, then `userMessageId`/`assistantMessageId` are `null` (not `0`).
  - Given `retryTurn` is called for a preserved failed/dismissed turn whose `user_message_id` is `null`, then it rejects with `TURN_MESSAGE_MISSING` and a German message; manual fallback and dismiss remain possible.
- Priority: Must
- Verification: Unit migration tests on v1 and fresh DB; unit entity/control tests for nullable ids and retry guard; e2e reload persistence after migration.

## 5. Non-Functional Requirements

### NFR-1: Security and privacy
- Requirement: Cache clear never reads/logs/renders secrets beyond existing behavior, never touches IndexedDB/PGlite, and performs no external network requests; chat clear only deletes local `chat_message` rows via parameter-free static SQL in a transaction. All new UI text uses DOM text APIs (no `innerHTML`), CSP is unchanged, and token remains absent from Cache Storage/DOM/console.
- Measurable acceptance criteria: After both actions, token is still absent from DOM/Cache Storage/console and present only in PGlite; network log shows no new third-party requests; code contains no `innerHTML`/`eval`; SQL uses static statements or `$n` parameters.
- Verification method: Playwright security/network/console assertions; reviewer code audit; ESLint gate.

### NFR-2: Reliability and data integrity
- Requirement: Chat clear is atomic in one PGlite transaction; schema migration is idempotent; cache clear does not reload on offline/failure; pending-turn guard prevents deleting messages during an active request; preserving turns/proposals keeps pending proposal resolution and manual fallback/dismiss functional; errors leave prior state intact and surface German feedback without unhandled errors.
- Measurable acceptance criteria: Forced clear failure rolls back message deletion; migration on v1 and fresh DB records version 2 once; pending-turn `clearHistory()` leaves message count unchanged; offline cache clear leaves cache names and page state unchanged; no `pageerror` events in normal/error flows.
- Verification method: Unit transaction/migration tests; Playwright negative/error/offline tests with diagnostics; reviewer audit.

### NFR-3: Accessibility and German UX
- Requirement: New controls are keyboard-operable with visible focus, semantic headings/labels, status/alert roles for results/errors, German-only labels/messages, and no horizontal overflow at 360px. Buttons are reachable and their disabled states are conveyed natively.
- Measurable acceptance criteria: Axe checks on Einstellungen (with App-Cache) and Today (with Chat clear) report no serious/critical violations; keyboard activation works; error elements have `role="alert"`; German labels present; 360px layout has no horizontal overflow.
- Verification method: Playwright + `@axe-core/playwright`, keyboard/viewport tests, reviewer.

### NFR-4: Compatibility and offline PWA consistency
- Requirement: Both features work in latest two major versions of Chrome/Edge/Firefox/Safari under root or `/smarter-eat/` subpath; cache clear uses feature detection for `caches`/`serviceWorker`; chat clear works offline; cache clear blocks when offline; `sw.js` cache version is bumped and new runtime files are added to `PRECACHE_URLS`; app remains static/no-build.
- Measurable acceptance criteria: Tests pass under `/smarter-eat/`; `PRECACHE_URLS` includes every runtime asset including new module; stored cache name uses new `CACHE_VERSION`; offline chat clear succeeds; offline cache clear shows error without modifying caches; no absolute root URLs.
- Verification method: Playwright subpath/offline/static-list tests; reviewer static audit.

### NFR-5: Maintainability, BCE placement, and quality gates
- Requirement: Changes follow BCE placement: `app-shell` remains boundary-only with `app-cache.js`; cache clearing/orchestration stays in boundary; chat logic is in `chat-nutrition` control/entity; schema changes centralized in `local-store` migrations; no production dependencies/bundler added; `npm run check` passes after tester updates for new schema/cache versions.
- Measurable acceptance criteria: BCE file placement matches this design; no business logic in `app-shell` boundary; prepared statements; lint/duplication/unit/e2e/audit pass; control/entity coverage remains ≥80% lines.
- Verification method: Quality-gate commands; reviewer structural audit; coverage report.

## 6. BCE Architecture

### Business components overview

| BC | Status (new/extended/existing) | Responsibility | Layers used |
| --- | --- | --- | --- |
| `app-shell` | Extended | Composition root, PWA/service worker lifecycle, settings composition; new "App-Cache" clear/reload boundary. | Boundary only |
| `chat-nutrition` | Extended | Today chat UI/control/entities; new chat message clear control/UI and nullable turn message references. | Boundary, Control, Entity |
| `local-store` | Extended | Additive schema migration v2 for `chat_turn` FK/nullability. | Boundary only |
| `profile` | Existing | Unchanged; must remain intact after both actions. | Boundary, Control, Entity |
| `inference-settings` | Existing | Unchanged; config/token must remain intact after both actions. | Boundary, Control, Entity |
| `daily-log` | Existing | Unchanged; entries must remain intact after chat clear. | Boundary, Control, Entity |

Dependency rules remain as in the MVP design: boundaries call their own controls (or app-shell composition of boundary mount functions); no cross-BC new dependencies are introduced. `chat-nutrition` continues to use `local-store` and its own entities; `app-shell` uses browser APIs and its own boundary modules only; `local-store` has no domain dependency.

### `app-shell` (extended)

- Boundary:
  - **New** `app-cache.js` (boundary-only PWA/app cache maintenance):
    - Constants: `APP_CACHE_PREFIX = 'smarter-eat-shell-'`; app scope computed as `new URL('./', location.href).href`.
    - `cacheErrorMessage(error)`: maps typed errors to German messages (offline, unsupported, failure).
    - `clearAppCaches({ caches, serviceWorker, isOnline, appScope } = {})`: feature-detects browser APIs; if offline throws typed `CACHE_OFFLINE` without changes; if `caches` unsupported throws `CACHE_UNSUPPORTED`; lists `caches.keys()`, filters names starting with `smarter-eat-shell-`, and deletes each via `caches.delete(name)`; if `serviceWorker` supported, gets `getRegistrations()`, filters registrations whose `scope === appScope`, and unregisters them; returns `{ deletedCaches, unregisteredCount }`. It must not access IndexedDB/PGlite. Any deletion/unregistration rejection propagates as `CACHE_CLEAR_FAILED`.
    - `mountAppCacheSection(container, { clearImpl = clearAppCaches, reload = () => globalThis.location.reload(), isOnline = () => globalThis.navigator?.onLine !== false } = {})`: renders `<section class="app-cache-section" data-testid="app-cache-section">`, heading `App-Cache`, explanatory paragraph (cache is cleared, local PGlite data remains), button `type="button"` `data-testid="app-cache-clear"` labeled `Cache leeren und neu laden`, status `<p data-testid="app-cache-status" role="status">`, error `<p data-testid="app-cache-error" role="alert">`. Click executes immediately (no confirmation): disables button while busy, clears error/status, checks online state, calls `clearImpl`, writes status `Cache geleert. Seite wird neu geladen …`, then invokes `reload()`. On error: renders German message via `cacheErrorMessage`, does not reload, re-enables button. Returns `{ element, ready, destroy }`.
  - **Changed** `app-shell.js`: settings route composes the existing `mountInferenceSettingsForm` plus `mountAppCacheSection` (using separate host elements or wrapper controller so both can be destroyed cleanly); no business logic/SQL added.
  - **Changed** `pwa-registration.js`: waiting/update status text changed to point to Einstellungen, e.g. `Neue Version verfügbar. Cache in den Einstellungen leeren und neu laden.` Registration/online indicator behavior otherwise unchanged.
  - **Static** `sw.js`: bump `CACHE_VERSION` (e.g. `v1` → `v2`), add `./src/smarter-eat/app-shell/boundary/app-cache.js` to `PRECACHE_URLS`; existing cache prefix/cleanup/fetch strategy unchanged.
  - **Static** `styles/app.css`: minimal styles for `.chat-header`/`.chat-clear` if needed and `.app-cache-section`; keep responsive/accessible focus styling.
  - Optional `README.md`: document new maintenance actions and schema v2/cache version note.
- Control: none (app-shell stays boundary-only).
- Entities: none.
- Dependencies / allowed calls: `app-shell` boundary uses browser Cache Storage/Service Worker APIs and calls `mountInferenceSettingsForm`/`mountAppCacheSection`; no domain control calls or SQL. Other BCs do not depend on app-shell.
- File placement:
  - New: `src/smarter-eat/app-shell/boundary/app-cache.js`
  - Changed: `src/smarter-eat/app-shell/boundary/app-shell.js`, `src/smarter-eat/app-shell/boundary/pwa-registration.js`, `sw.js`, `styles/app.css`
  - Optional changed: `README.md`

### `chat-nutrition` (extended)

- Boundary:
  - **Changed** `chat-view.js`:
    - Add a chat header containing the existing heading `KI-Chat` and a button `type="button"` `data-testid="chat-clear-history"` labeled `Chat-Verlauf löschen`.
    - Button is always visible; disabled when `!state`, `state.messages.length === 0`, `busy` (send/retry/clear in progress), or pending is indicated by the existing state (`state.latestTurnStatus === 'pending'`, equivalently `state.latestTurn?.status === 'pending'`). It is not gated by `state.availability`/online status.
    - On click (no confirmation): guard against disposed/busy/empty/pending (`state.latestTurnStatus === 'pending'`), set busy, clear `chatError`, call `chatConversation.clearHistory()`, update `state = nextState`, `renderState()`, `updateChatControls()`. On error set `chatError` via `chatErrorMessage(error)`. On success messages list is empty, button becomes disabled; preserved proposals/turns render from unchanged state.
    - Existing proposal review/failure/unavailable rendering remains. In failure rendering, only render the Retry button when `latestTurn.userMessageId !== null`; if null (message cleared), show the existing error text and manual fallback/dismiss controls but no retry action.
    - `updateChatControls()` also updates the clear button disabled state using the same `state.messages.length === 0`, `busy`, and `state.latestTurnStatus === 'pending'` conditions.
  - **Changed** `manual-fallback-form.js` (error message map used by `chatErrorMessage`): add German messages for new codes:
    - `CHAT_BUSY`: `Der Chat-Verlauf kann nicht gelöscht werden, solange eine KI-Anfrage läuft.`
    - `TURN_MESSAGE_MISSING`: `Die ursprüngliche Nachricht wurde gelöscht. Dieser Durchlauf kann nicht erneut versucht werden.`
- Control:
  - **Changed** `chat-conversation.js`:
    - `mapTurn(row)`: map `user_message_id` and `assistant_message_id` null-safely to `null` instead of `Number(null) === 0`.
    - `retryTurn(turnId, { isOnline } = {})`: after validating id/existence/latest-retryable status, reject if `turn.user_message_id === null` with typed error code `TURN_MESSAGE_MISSING` before changing status or calling inference.
    - New `clearHistory()`: in one `db.transaction(async (tx) => { ... })`, select latest `chat_turn` (`SELECT * FROM chat_turn ORDER BY id DESC LIMIT 1`); if latest exists and `status === 'pending'`, throw typed `CHAT_BUSY` (rollback, no deletion). Otherwise execute static `DELETE FROM chat_message` and return `loadState()`. Idempotent when no messages exist. No inference call, no turn/proposal deletion, no daily-log calls.
    - Export `clearHistory` in returned API.
    - Existing `loadState`, `sendMessage`, `retryTurn`, `dismissTurn`, `saveManualFallback`, `addManualTodayEntry`, `confirmProposal`, `discardProposal` contracts remain compatible; `ChatStateDTO` turn objects may now have null `userMessageId`/`assistantMessageId`.
- Entities:
  - **Changed** `chat-turn.js`: `userMessageId` becomes nullable (`null` when absent/null; otherwise `Number(...)`); `fromRow` passes row value; `canRetry()` requires a non-null `userMessageId` (or control enforces; entity should reflect invariant that retry needs original user message). Other status/error validation unchanged.
  - `chat-message.js`, `food-proposal.js`, `proposal-item.js`, `inference-error.js`: unchanged.
- Dependencies / allowed calls: unchanged from MVP; `chat-view` calls `chatConversation.clearHistory`; `chat-conversation` uses `db.transaction`/static SQL and existing dependencies.
- File placement:
  - Changed: `src/smarter-eat/chat-nutrition/boundary/chat-view.js`, `src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js`, `src/smarter-eat/chat-nutrition/control/chat-conversation.js`, `src/smarter-eat/chat-nutrition/entity/chat-turn.js`

### `local-store` (extended)

- Boundary:
  - **Changed** `migrations.js`: export `SCHEMA_VERSION = 2` and append migration v2 with static DDL statements:
    - `ALTER TABLE chat_turn ALTER COLUMN user_message_id DROP NOT NULL`
    - `ALTER TABLE chat_turn DROP CONSTRAINT IF EXISTS chat_turn_user_message_id_fkey`
    - `ALTER TABLE chat_turn ADD CONSTRAINT chat_turn_user_message_id_fkey FOREIGN KEY (user_message_id) REFERENCES chat_message(id) ON DELETE SET NULL`
  - `assistant_message_id` remains nullable with existing `ON DELETE SET NULL`.
  - Migration must be additive and idempotent under existing `runMigrations` transaction/version gate. All runtime SQL remains parameterized/static.
- Control / Entities: none.
- Dependencies / allowed calls: unchanged; called by `app-shell` at startup and injected into domain controls.
- File placement: changed `src/smarter-eat/local-store/boundary/migrations.js`.

### Cross-component flows and contracts

1. **Cache clear flow**: `app-shell` settings route mounts `inference-settings-form` + `app-cache` section → user clicks `app-cache-clear` → `app-cache.js` checks online → deletes `smarter-eat-shell-*` caches via Cache Storage → unregisters app-scope SW registrations → status update → `location.reload()`. Startup re-initializes PGlite (`idb://smarter-eat`, untouched) and registers fresh `./sw.js` which precaches current assets.
2. **Chat clear flow**: `today-view` → `chat-view` → click `chat-clear-history` → `chat-conversation.clearHistory()` → transaction checks latest turn not `pending` → `DELETE FROM chat_message` → `loadState()` → messages empty, turns/proposals preserved with null message ids or post-migration semantics. Daily log untouched.
3. **Pending proposal after clear**: proposal review card remains because `food_proposal`/`proposal_item`/`chat_turn` are preserved; `confirmProposal`/`discardProposal` continue to use `turn.target_date` join and work unchanged.
4. **New message after clear**: `sendMessage` inserts new `chat_message`/`chat_turn`; `loadMessagesUpTo` sees only new messages; AI context contains system prompt + new user message, excluding cleared history.
5. **Preserved failed turn**: failure UI remains; `Retry` is not rendered (or rejects `TURN_MESSAGE_MISSING` if called directly); manual fallback and dismiss continue to work on that turn; new sends remain blocked while latest turn failed until existing lifecycle resolves it.

## 7. Data and Interface Contracts

### 7.1 Schema migration v2

Migration v2 expands only the relationship between `chat_turn` and `chat_message`:

```sql
ALTER TABLE chat_turn ALTER COLUMN user_message_id DROP NOT NULL;
ALTER TABLE chat_turn DROP CONSTRAINT IF EXISTS chat_turn_user_message_id_fkey;
ALTER TABLE chat_turn
  ADD CONSTRAINT chat_turn_user_message_id_fkey
  FOREIGN KEY (user_message_id) REFERENCES chat_message(id) ON DELETE SET NULL;
```

`assistant_message_id` already has `UNIQUE REFERENCES chat_message(id) ON DELETE SET NULL`. Multiple NULLs are allowed under PostgreSQL `UNIQUE`, so multiple turns can reference deleted messages with `NULL` ids. All DDL is static; `schema_migration` records version 2 once inside a transaction.

### 7.2 Chat clear deletion/retention matrix

| Table / data | After `clearHistory()` | Details |
| --- | --- | --- |
| `chat_message` | **All rows deleted** | Displayed chat history bubbles become empty; new messages get new ids from the sequence. |
| `chat_turn` | **All rows retained** | `user_message_id` and `assistant_message_id` become `NULL` via `ON DELETE SET NULL`; `target_date`, `status`, `error_kind`, `error_status`, timestamps remain. |
| `food_proposal` | **All rows retained** | Pending proposals remain pending and reviewable; confirmed/discarded proposals remain resolved and persisted (not re-rendered as pending). |
| `proposal_item` | **All rows retained** | Items remain attached to preserved proposals; confirm/discard edits continue to work. |
| `day`, `food_entry`, `movement_entry` | **Untouched** | Already confirmed AI/manual entries stay in daily log. |
| `profile`, `inference_config` | **Untouched** | Token/config and profile remain. |
| `schema_migration` | **Untouched except migration v2 when first run** | No data deletion migration. |

Behavioral consequences (explicitly required by Q5):
- `loadState()` returns `messages: []`, preserved `turns`/`proposals`; `latestTurn`, `canSend`, proposal cards, and failure state derive from preserved rows.
- Pending proposals remain visible; confirming adds entries to `turn.target_date`, discarding marks discarded—both succeed without messages.
- A preserved latest `failed` turn still blocks new sends until dismissed/manual-saved per existing lifecycle; its error/fallback UI remains, but Retry is unavailable because the original user message is gone (`userMessageId === null`).
- A preserved latest `pending` turn cannot exist as a result of clearing (clear rejects while pending); stale pending turns also cause `CHAT_BUSY`.
- AI context after clear contains only messages created after clear plus system prompt.

### 7.3 Chat control contract changes

```text
chat-conversation:
  clearHistory(): Promise<ChatStateDTO>
    // transaction: rejects CHAT_BUSY if latest chat_turn.status === 'pending'
    // deletes all chat_message rows; preserves turns/proposals/items/daily data
    // idempotent when no messages exist; returns loadState()
  retryTurn(turnId, {isOnline}): Promise<ChatStateDTO>
    // additionally rejects TURN_MESSAGE_MISSING when turn.user_message_id === null
```

`ChatStateDTO.turns[]` fields `userMessageId` and `assistantMessageId` are `number | null`. Pending status is derived from the existing `ChatStateDTO` fields `latestTurnStatus`/`latestTurn` (`state.latestTurnStatus === 'pending'` or `state.latestTurn?.status === 'pending'`); no new state field is added.

New error codes and German mappings (in `manual-fallback-form.js` / `chatErrorMessage`):

| Code | German message |
| --- | --- |
| `CHAT_BUSY` | `Der Chat-Verlauf kann nicht gelöscht werden, solange eine KI-Anfrage läuft.` |
| `TURN_MESSAGE_MISSING` | `Die ursprüngliche Nachricht wurde gelöscht. Dieser Durchlauf kann nicht erneut versucht werden.` |

Cache boundary contract (new, boundary-only):

```text
app-cache:
  APP_CACHE_PREFIX = 'smarter-eat-shell-'
  clearAppCaches({ caches?, serviceWorker?, isOnline?, appScope? }):
    Promise<{ deletedCaches: string[], unregisteredCount: number }>
    // throws typed errors: CACHE_OFFLINE, CACHE_UNSUPPORTED, CACHE_CLEAR_FAILED
  mountAppCacheSection(container, { clearImpl?, reload?, isOnline? }):
    { element, ready, destroy }
```

German UI contracts:
- App-Cache: heading `App-Cache`; button `Cache leeren und neu laden`; status `Cache geleert. Seite wird neu geladen …`; offline error `Du bist offline. Bitte stelle eine Internetverbindung her, um den Cache zu leeren und die App neu zu laden.`; unsupported error `Dieser Browser unterstützt das Leeren des Offline-Caches nicht.`; generic failure `Cache konnte nicht geleert werden. Bitte versuche es erneut.`
- Chat: button `Chat-Verlauf löschen`; no confirmation; error shown in existing `chat-error` alert.
- Header PWA update hint: `Neue Version verfügbar. Cache in den Einstellungen leeren und neu laden.`
- Test hooks: `app-cache-section`, `app-cache-clear`, `app-cache-status`, `app-cache-error`, `chat-clear-history`.

### 7.4 Cache clear operation contract

- Preconditions: online (`navigator.onLine !== false`) and `caches` API available.
- Delete only Cache Storage names with prefix `smarter-eat-shell-`; do not call `caches.match`/`cache.put`; do not touch `indexedDB`, `localStorage`, `sessionStorage`, PGlite files, or other caches.
- Unregister only registrations where `registration.scope === new URL('./', location.href).href`; if `serviceWorker` unsupported, skip unregister and still reload after cache deletion.
- On success: reload once via `location.reload()`; no post-reload banner required.
- On offline/unsupported/failed: show error, no unregister/reload (or no reload on partial failure), re-enable button.

## 8. Implementation Plan

Ownership: **implementer owns production files and production configuration only** (never tests, test fixtures/configs, test data, or `docs/handoffs/**`). **Tester owns `tests/**` only** (test code, configs, static server, fixtures) and never modifies production files.

Ordered production changes:

1. **Schema migration v2** (`src/smarter-eat/local-store/boundary/migrations.js`)
   - Set `SCHEMA_VERSION = 2`; append frozen migration `{ version: 2, statements: [...] }` with the three static DDL statements altering `chat_turn.user_message_id` nullability/FK to `ON DELETE SET NULL`; preserve existing migration v1 untouched; ensure migration runs transactionally/idempotently.

2. **Chat entity/control changes**
   - `src/smarter-eat/chat-nutrition/entity/chat-turn.js`: allow nullable `userMessageId`; update `canRetry`/`fromRow` semantics accordingly.
   - `src/smarter-eat/chat-nutrition/control/chat-conversation.js`: null-safe `mapTurn`; `retryTurn` guard `TURN_MESSAGE_MISSING`; add transactional `clearHistory()` with `CHAT_BUSY` pending guard and static `DELETE FROM chat_message`; export it; preserve all other behavior.

3. **Chat boundary UI**
   - `src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js`: add `CHAT_BUSY`/`TURN_MESSAGE_MISSING` German error messages.
   - `src/smarter-eat/chat-nutrition/boundary/chat-view.js`: add header/button `chat-clear-history`, update disabled logic, immediate clear handler, error handling, hide Retry when `latestTurn.userMessageId === null`.

4. **App-cache boundary and composition**
   - Create `src/smarter-eat/app-shell/boundary/app-cache.js` with `APP_CACHE_PREFIX`, `clearAppCaches`, `cacheErrorMessage`, and `mountAppCacheSection` per contract.
   - Modify `src/smarter-eat/app-shell/boundary/app-shell.js`: settings route composes existing inference settings form + app-cache section with clean destroy/ready handling.
   - Modify `src/smarter-eat/app-shell/boundary/pwa-registration.js`: update waiting-version status hint to point to Einstellungen.
   - Modify `styles/app.css`: add minimal styles for app-cache section/chat header button consistent with existing layout/focus/responsive rules.

5. **Service worker static update**
   - `sw.js`: increment `CACHE_VERSION` (e.g. `v1` → `v2`) and add `./src/smarter-eat/app-shell/boundary/app-cache.js` to `PRECACHE_URLS`; verify list contains every runtime file.
   - Optional `README.md`: document the two maintenance actions, cache-clear behavior/retention, and schema v2/cache version note.

Likely production files (changed/new):
- Changed: `src/smarter-eat/local-store/boundary/migrations.js`, `src/smarter-eat/chat-nutrition/entity/chat-turn.js`, `src/smarter-eat/chat-nutrition/control/chat-conversation.js`, `src/smarter-eat/chat-nutrition/boundary/chat-view.js`, `src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js`, `src/smarter-eat/app-shell/boundary/app-shell.js`, `src/smarter-eat/app-shell/boundary/pwa-registration.js`, `sw.js`, `styles/app.css`, optional `README.md`
- New: `src/smarter-eat/app-shell/boundary/app-cache.js`
- Do not modify any file under `tests/**` or `docs/handoffs/**`.

## 9. Test Plan and Traceability

Ownership: **tester owns `tests/**` only**; tester must not modify production or handoffs. Tests must be deterministic, isolated (fresh Playwright context per test; fixed clock where relevant), and traceable by requirement IDs in names/comments.

### 9.1 Existing tests requiring tester updates

Because migration schema version becomes 2 and cache version bumps, tester must update existing version-sensitive tests (production remains untouched):
- `tests/unit/local-store/local-database.test.js` (expects `SCHEMA_VERSION`/migration rows currently v1) → expect v2 and verify v1→v2 upgrade.
- `tests/e2e/offline-pwa.spec.js` (hardcodes `smarter-eat-shell-v1`) → use new cache version or derive from `sw.js`; precache completeness automatically includes new runtime module.
- Any existing tests asserting exact migration rows (`tests/e2e/app-shell.spec.js`, `data-integrity.spec.js`, `performance.spec.js`) → update expected migration versions.
- Existing chat unit/e2e tests continue to pass; add assertions for nullable turn message ids where relevant.

### 9.2 Required scenarios (happy, negative, boundary, regression)

**Unit — chat clear (`tests/unit/chat-nutrition/chat-conversation.test.js` + helpers):**
- Seed messages, turns (answered/failed/pending/dismissed/manual), pending/confirmed/discarded proposals/items, daily entries, profile, config; call `clearHistory()`; assert `chat_message` count 0; `chat_turn` rows retained with null `user_message_id`/`assistant_message_id`; proposal/item/daily/profile/config rows unchanged; state messages empty, proposals preserved.
- Pending proposal after clear remains pending and confirm/discard still work on original target date; confirmed/discarded proposals remain persisted/resolved.
- Clear idempotent when no messages (and no rows changed); button-disabled UI tested e2e.
- Clear while latest turn `pending` rejects `CHAT_BUSY`, deletes no messages, leaves status pending; no inference call/cancellation.
- `retryTurn` on preserved failed/dismissed turn with null `user_message_id` rejects `TURN_MESSAGE_MISSING`; status unchanged; no inference call.
- Dismiss/manual fallback still work on preserved failed turn.
- After clear, `sendMessage` creates new message/turn; context excludes cleared messages and contains only system + new user message; new message displays.
- Transaction rollback test (force failure inside/after delete via wrapper or DB fault injection) leaves messages intact.
- `ChatTurn` entity nullable `userMessageId`/`canRetry` behavior; `mapTurn` null mapping avoids `0`.

**Unit — migration (`tests/unit/local-store/local-database.test.js`):**
- Fresh DB runs migrations v1+v2, records version 2, schema allows null `user_message_id`.
- Open existing v1-like DB with rows, apply migration v2: rows intact; deleting a `chat_message` row sets turn FK null and preserves turn/proposal/items; re-run migration no duplicate/error.
- Regression: v1 tables/data still readable after v2.

**Unit/boundary — app-cache helper (`tests/unit/app-shell/app-cache.test.js` if tester adds; otherwise covered e2e):**
- Online deletes only names starting `smarter-eat-shell-`, leaves other caches; unregisters only app-scope registrations; returns counts.
- Offline rejects `CACHE_OFFLINE`, zero deletions/unregisters.
- Missing `caches` rejects `CACHE_UNSUPPORTED`; deletion/unregister rejection maps to `CACHE_CLEAR_FAILED`.
- Button immediate click (no confirmation); status/error text; disabled while busy; error re-enables button and does not reload.

**Playwright — app cache clear (`tests/e2e/cache-and-chat-reset.spec.js`):**
- Happy path: create profile + entry + chat message + config/token; wait SW/cache `smarter-eat-shell-v*` active; create unrelated synthetic Cache Storage entry; open Einstellungen; click `app-cache-clear`; observe reload; verify app-owned caches deleted/recreated after new SW activation, unrelated cache remains, PGlite profile/entry/chat/config all still present after reload, service worker re-registered/active, no third-party requests.
- Offline block: load app with SW/cache, set offline, open settings, click clear → German offline error visible, cache names/entries unchanged, page did not reload, SW controller still present, button enabled again.
- Failure path: stub `caches.delete`/`navigator.serviceWorker.getRegistrations` rejection via page init script or route; click → German error, no reload, app remains usable.
- Update hint: simulate waiting/new SW or static check `pwa-registration.js` status text mentions Einstellungen; verify no old "Bitte lade die Seite neu" instruction remains (or check updated string).

**Playwright — chat clear (`tests/e2e/cache-and-chat-reset.spec.js`):**
- Happy path: configured AI, create messages + pending proposal (+ confirm another for confirmed); also add daily entry; open Today; verify clear button enabled; single click clears messages immediately (no dialog), messages count 0, button disabled; pending proposal remains visible and Confirm still saves entries on target date; daily entries/profile/config preserved; reload persists state.
- Failed-turn preservation: trigger AI failure; clear history; message bubble gone; failed error UI remains; Retry not shown (or disabled) when userMessageId null; manual fallback still saves entry; dismiss still works.
- Pending guard: hold AI request; while pending, clear button disabled; release request → answered; clear becomes enabled. Assert no direct deletion while pending (control unit) and no request cancellation.
- Offline/unconfigured: with messages existing, go offline (or unconfigured AI), click clear → messages cleared locally, no AI request made; button disabled after.
- No-messages state: after clear, button visible but disabled; reload persists disabled state; direct control idempotent (unit).
- New message after clear: send new message with stubbed AI; request body contains system prompt + new user message only (no cleared messages); messages list shows only new turn.
- Pending proposal preserved behavior + confirmed/discarded proposals not re-rendered as pending; reload persists.

**Regression / security / accessibility / performance (Playwright + reviewer):**
- Existing MVP suites pass after tester version updates: offline reload/PWA, chat flow/fallback, history snapshots, data integrity, security, accessibility, performance, compatibility.
- Security: after both actions, token absent from DOM/cache/console; no third-party network calls; SQL parameterization audit (new migration static DDL, clear static DELETE).
- Data integrity: daily log/profile/config unchanged after cache clear and chat clear; forced clear failure rollback; migration idempotency.
- Accessibility: axe on Einstellungen with App-Cache and Today with Chat clear no serious/critical; keyboard activation of both buttons; error/status roles; 360px no overflow; German labels.
- Performance: click-to-result for chat clear within 1s; settings interactions responsive; cache clear reload does not break startup budgets.
- Compatibility: subpath `/smarter-eat/` tests; browsers without `caches`/`serviceWorker` show appropriate messages (feature detection).

### 9.3 Traceability matrix

| Requirement | Planned tests (files/cases) |
| --- | --- |
| FR-1 | `cache-and-chat-reset.spec.js` cache clear happy/other-cache retention/PGlite retention/offline block/failure/update hint; optional `app-cache.test.js`; static `offline-pwa.spec.js` precache/version; `compatibility.spec.js` subpath |
| FR-2 | `chat-conversation.test.js` clear/preserve/pending/retry/idempotent/context; `chat-view`/`cache-and-chat-reset.spec.js` button states/immediate click/offline/pending proposal/failed turn/no-messages/new message |
| FR-3 | `local-database.test.js` fresh/upgrade/idempotent FK behavior; `chat-conversation.test.js` null turn ids/retry guard; `cache-and-chat-reset.spec.js` reload migration persistence |
| NFR-1 | `security.spec.js` + new cache/chat security assertions; reviewer audit; ESLint |
| NFR-2 | `chat-conversation.test.js` transaction/pending guard; `local-database.test.js` migration; `cache-and-chat-reset.spec.js` offline/failure no-change; diagnostics no `pageerror` |
| NFR-3 | `accessibility.spec.js` + new axe/keyboard/viewport checks on settings/app-cache and Today/chat-clear; German text assertions |
| NFR-4 | `compatibility.spec.js` subpath; `offline-pwa.spec.js` precache/version; `cache-and-chat-reset.spec.js` offline chat clear/offline cache block; static relative-URL checks |
| NFR-5 | `npm run check` (`lint`, `duplication`, `test:unit`, `test:e2e`, `audit`); coverage report; reviewer BCE/file placement/prepared SQL audit |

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
- Functional verification: tests mapped in Section 9 cover FR-1…FR-3, including negative (offline, failure, pending, invalid states), boundary (no messages, cache prefix filtering, multiple null FKs), and regression (existing MVP flows, PGlite retention, proposal resolution, daily-log integrity).
- Non-functional verification: security/privacy (NFR-1), transaction/migration/no-partial-state reliability (NFR-2), axe/keyboard/German/360px (NFR-3), subpath/offline/precache/cache-version (NFR-4), lint/duplication/coverage/audit/BCE placement/prepared statements (NFR-5).
- Static/manual verification: reviewer confirms `app-cache.js` is app-shell boundary-only; `chat-view` only calls chat control; `migrations.js` uses static DDL and `schema_migration` version 2; `sw.js` cache version bumped and `app-cache.js` included in `PRECACHE_URLS`; no production `innerHTML`/`eval`; no `tests/**` modifications by implementer.
- Test-owner note: tester updates existing version-pinned assertions for schema v2/cache version and adds new unit/e2e coverage without editing production code.

## 11. Risks, Edge Cases, and Rollout/Rollback

Risks and mitigations:
- **Schema v2 + preserved turns**: After deleting messages, preserved failed turns block new sends until dismissed/manual fallback, and preserved pending proposals remain visible/reviewable without messages. This is intentional per Q5; UI hides Retry when `userMessageId === null` and control rejects `TURN_MESSAGE_MISSING`; tests cover behavior.
- **Accidental cascade regression**: If migration v2 is missing/incorrect, deleting `chat_message` cascades turns/proposals. Mitigation: migration test deletes message and asserts turn/proposal rows retained; e2e verifies preserved proposal after clear.
- **Cache clear only affects Cache Storage/SW**: Browser HTTP cache and CDN/GitHub Pages HTTP caching remain outside scope; user may still need browser refresh depending on HTTP cache headers. Documented residual risk (A4).
- **Offline cache-clear timing**: `navigator.onLine` can be stale; blocking when false prevents offline unload, but an offline reload can still fail if the connection drops after cache deletion. Mitigation: online check before deletion; user can restart app when network returns.
- **Unregister failure / partial deletion**: Some caches may be deleted before an error; no reload occurs and error shown; retry button allows completing. Next app load still works from current page memory; fetches use network/remaining cache.
- **Service worker update hint**: Existing `skipWaiting()` means waiting SW may briefly exist; updated hint must point to Einstellungen; static/e2e checks updated.
- **Migration downgrade**: After v2, rolling back to v1 code with cleared chat messages may see null `user_message_id` (v1 expected non-null); v1 code maps via `Number(null)` to 0 in old `mapTurn`. Downgrading app after v2/chat clear is unsupported; redeploy forward or clear site data.
- **Single-tab assumption**: Clearing messages in one tab does not notify another open tab; existing A4 remains.
- **`CACHE_VERSION`/precache discipline**: Missing cache bump or precache entry would serve stale app; existing tests enforce precache completeness and README documents version bump.

Rollout/rollback:
- Static deployment via existing Pages workflow after `npm run check`; no backend changes. Existing users run migration v2 on next app startup against their local PGlite data; migration is additive and idempotent.
- Rollback is redeploying the prior static commit; local data remains. If migration v2 has already run and users have cleared chat messages, prior v1 behavior may be degraded for those turns (null message ids); forward fix preferred. No feature flags.

## 12. Open Questions

None

## 13. Handoff Checklist

- [x] Implementer knows production-only scope and will not modify tests.
- [x] Tester knows test-only scope and will not modify production.
- [x] Every FR and NFR has objective acceptance criteria and a verification method.
- [x] Reviewer can verify each requirement from the design and test evidence.
