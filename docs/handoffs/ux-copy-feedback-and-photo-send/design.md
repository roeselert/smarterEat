# UX-Feinschliff: Kopier-Rückmeldung und gemeinsamer Senden-Button — Design Handoff

## 1. Summary

This change implements two focused UX fixes on already-existing features:

1. **Copy feedback placement:** In the past-day detail view (`daily-log` boundary `day-view.js`), the existing shared copy feedback area (`.day-copy-action` containing `copy-day-status` and `copy-day-error`) is moved from below the food/movement entry lists to **above both entry lists** (after the metrics and before the food section). The feedback elements, their test hooks, roles, wording, busy logic, and copy behavior are otherwise unchanged.
2. **One send button for text and photos:** In the Today KI-Chat (`chat-nutrition` boundary `chat-view.js`), the separate **„Foto senden“** button (`chat-photo-send`) is removed. The main send button **„Senden“** (`chat-send`) remains the single send control: when a photo preview is active, it sends the photo plus the optional caption from the text field; when no photo is active, it sends the text message exactly as today.

No control-layer, entity-layer, database, backup, CSP, or API contracts change. Because runtime files under `src/` change, `CACHE_VERSION` in `sw.js` is bumped from `'v8'` to `'v9'` and the cache-version notes in `README.md` and `docs/arc42/arc42.md` are updated.

## 2. Scope

### In scope

- Moving the existing copy feedback block (`.day-copy-action` with `copy-day-status` and `copy-day-error`) above the `past-food-list` and `past-movement-list` in `day-view.js`, preserving all existing copy controls, status/error text, `role="status"` / `role="alert"`, and busy/error behavior.
- Removing the separate `chat-photo-send` button and its click handler from `chat-view.js`.
- Routing `chatForm` submission in `chat-view.js` to the existing `chatConversation.sendPhotoMessage(...)` when `pendingPhotoDataUrl` is set, and to the existing `chatConversation.sendMessage(...)` otherwise.
- Updating `updateChatControls()` so `chat-send` is no longer disabled merely because a photo preview exists; it is disabled only when the existing `canInteract` condition is false (or busy/disposed), while a photo is still being prepared/sent.
- Preserving existing photo selection, preview, privacy note, `chat-photo-status`, `chat-photo-remove`, busy/double-submit guard, error retention, offline/unconfigured behavior, success cleanup, and disposal guards.
- `sw.js` `CACHE_VERSION` bump `'v8'` → `'v9'` (`PRECACHE_URLS` unchanged because no runtime file is added or removed), and documentation updates in `README.md` and `docs/arc42/arc42.md` (cache version and current UI wording).
- Unit/e2e test updates by the tester (test-only ownership) for placement ordering, removal of `chat-photo-send`, shared `chat-send` behavior, and cache version assertions.

### Out of scope

- Any change to copy control operations, entry data, validation, SQL, snapshots, or copy button behavior.
- New copy feedback elements, toast/auto-dismiss behavior, or changed copy success/error wording.
- Adding a new control-layer send method or changing `sendPhotoMessage` / `sendMessage` validation, request format, persistence, or error taxonomy.
- Changing photo selection, preprocessing/downscaling, preview markup/text (`chat-photo-select`, `chat-photo-input`, `chat-photo-preview`, `chat-photo-image`, `chat-photo-note`, `chat-photo-remove`), or the `Foto entfernen` behavior.
- Sending text and a photo as separate actions, keeping a hidden/aliased `chat-photo-send` button, or allowing text-only send while a photo preview is active.
- Schema/migration/backup/export changes, new CSP directives, new runtime modules, new dependencies, or a build step.
- Changing the chat form markup order or moving the main send button into the preview area.
- Updating historical handoff documents under `docs/handoffs/**` other than this new design file.

## 3. Clarifications and Assumptions

### Clarifications (question -> answer)

No blocking clarification was required; both requested changes are specific and the repository resolves the interaction details. The chosen interpretations are recorded as assumptions below.

### Assumptions (with impact if wrong)

| # | Assumption | Impact if wrong |
| --- | --- | --- |
| A1 | „über der Liste“ means the shared copy feedback block is placed after the day metrics and before the food and movement entry lists. DOM order in `.day-view`: header, day error, metrics, copy feedback, food section, movement section, edit host, add-entry section. | Only the exact DOM position/style changes; test ordering assertions would move, behavior is unaffected. |
| A2 | The shared send button keeps its existing visible label **„Senden“** and test hook `chat-send`; it does not change its label dynamically while a photo is pending. | A dynamic label/accessible name would be a UX tweak and would change label assertions. |
| A3 | With an active photo preview, `chat-send` always sends the photo (with the current text field value as optional caption); there is no text-only send until the user clicks **„Foto entfernen“** first. | A separate text-only path or two-step choice would be new UI/contract outside this fix. |
| A4 | An empty caption with an active photo remains allowed and sends the photo exactly as the existing `sendPhotoMessage` path does (stored user text `Foto`). Without a photo, an empty text input keeps the existing `INVALID_MESSAGE` German error behavior. | Changing empty-caption semantics would alter control behavior/tests. |
| A5 | **„Foto entfernen“**, the preview privacy note, `chat-photo-status`, the file input/selection flow, and `chat-photo-preview`/`chat-photo-image`/`chat-photo-note` remain unchanged in markup and behavior. | Removing/changing them would expand scope and break existing capabilities. |
| A6 | No control/entity/schema/backup/CSP changes are needed; the two fixes are boundary-only UI changes plus cache/docs updates. No runtime module is added, so `PRECACHE_URLS` stays unchanged. | Any new runtime module would require adding it to `PRECACHE_URLS`; any schema change would require a migration outside this feature. |
| A7 | `CACHE_VERSION` is bumped from `'v8'` to `'v9'` and the current-version notes in `README.md` and `docs/arc42/arc42.md` are updated to `'v9'` / `smarter-eat-shell-v9`. | Missing the bump would serve stale cached UI under the cache-first service worker; tests pinning `'v8'` would fail. |

## 4. Functional Requirements

### FR-1: Past-day copy feedback is shown above the entry lists

- Requirement: In the past-day detail view rendered by `mountDayView` (`src/smarter-eat/daily-log/boundary/day-view.js`), the existing `.day-copy-action` feedback section containing `data-testid="copy-day-status"` (`role="status"`) and `data-testid="copy-day-error"` (`role="alert"`) is placed in the DOM before the food entry list (`past-food-list`) and movement entry list (`past-movement-list`), specifically after the `metrics-host` element and before the food `entry-section`. All existing copy controls, visibility rules, status/error German messages, busy/disabled handling, and copy behavior remain unchanged.
- Acceptance criteria (Given/When/Then):
  - Given a past day with food and movement entries, when the day view renders, then `copy-day-status` and `copy-day-error` precede both `past-food-list` and `past-movement-list` in document order (and visually sit above the entry lists).
  - Given a successful per-entry copy, when the copy resolves, then the existing success message `„<Beschreibung>“ wurde nach heute übernommen.` appears in `copy-day-status` above the lists, `copy-day-error` is empty, and the past-day entry lists remain unchanged.
  - Given a failed copy, when the error is shown, then the mapped German message appears in `copy-day-error` above the lists, status is cleared, and copy buttons are re-enabled.
  - Given the day view without copy feedback, when it renders, then no feedback text is displayed and no copy behavior or existing control is altered.
  - Given Today view and History list views, when they render, then no copy feedback block or copy controls are added or moved there (out of scope and unchanged).
- Priority: Must
- Verification: Playwright e2e ordering/visibility assertions in `copy-single-log-entry.spec.js`; existing unit/e2e copy behavior tests stay green; reviewer DOM-order check in `day-view.js`.

### FR-2: Photo sending uses the shared „Senden“ button; separate photo send button removed

- Requirement: In the Today KI-Chat (`src/smarter-eat/chat-nutrition/boundary/chat-view.js`), the separate `photoSendButton` with label **„Foto senden“** and test hook `data-testid="chat-photo-send"` is removed from the DOM and source. The existing form submit button `chat-send` (**„Senden“**) handles both cases: when `pendingPhotoDataUrl` is present, submitting the chat form calls `chatConversation.sendPhotoMessage({ photoDataUrl: pendingPhotoDataUrl, text: chatInput.value, isOnline: isOnlineNow() })`; when no pending photo exists, it calls the existing `chatConversation.sendMessage(chatInput.value, { isOnline: isOnlineNow() })`. In both cases the existing busy guard, error alert, status handling, success cleanup, focus behavior, and disposal checks are preserved.
- Acceptance criteria (Given/When/Then):
  - Given a valid photo preview is active and the chat is sendable, when the user enters an optional caption and clicks `chat-send` („Senden“), then exactly one photo request is sent with the caption (or `Foto` when empty), the preview is cleared, the caption is cleared, and the existing proposal/chat flow proceeds; no `chat-photo-send` element exists anywhere in the DOM.
  - Given a valid photo preview is active, when the chat is rendered or updated, then `chat-send` is enabled (when not busy and chat is sendable), the preview still shows `chat-photo-remove`, and no **„Foto senden“** text or `chat-photo-send` hook exists.
  - Given no photo preview is active, when the user clicks `chat-send` with text, then the existing text-chat `sendMessage` flow runs unchanged; with empty text the existing German `INVALID_MESSAGE` error behavior is preserved.
  - Given a photo preview is active and the user wants to send text only, when they click **„Foto entfernen“** and then `chat-send`, then the photo is discarded and the text message is sent through the existing text path.
  - Given the AI is unconfigured/offline or the latest turn is pending/failed, when a preview is shown, then `chat-send` and the photo select controls are disabled while `chat-photo-remove` remains usable when not busy, exactly matching the existing gating semantics.
- Priority: Must
- Verification: Playwright e2e tests in `meal-photo-capture.spec.js` updated to use `chat-send` for photo sends and to assert absence of `chat-photo-send`/„Foto senden“; text-chat regression tests in `chat-flow.spec.js`/`chat-fallback.spec.js` stay green; reviewer checks `chat-view.js` has no `photoSendButton`.

### FR-3: Preserve existing photo preparation, busy/error, retry, accessibility, and privacy behavior

- Requirement: Removing `chat-photo-send` must not alter the existing photo lifecycle: file validation/preprocessing, `chat-photo-status` messages (`Foto wird vorbereitet …`, `Foto wird ausgewertet …`), busy/disabled states, ignored stale file change events, retry after inference failure with the preview and caption retained, removal semantics, success cleanup (preview/src/input values/status), no photo persistence, no dialogs, and German `role="alert"` errors. `updateChatControls()` must compute `sendButton.disabled = !canInteract` (no special `pendingPhotoDataUrl` disable) while still disabling all competing controls during `busy`.
- Acceptance criteria (Given/When/Then):
  - Given a photo is being prepared or a photo request is in flight, when the user inspects the chat, then `chat-input`, `chat-send`, `chat-photo-select`, `chat-photo-input`, `chat-photo-remove`, `chat-clear-history`, and applicable retry actions are disabled, the existing status is announced in `chat-photo-status`, and a rapid double click/Enter submits at most one request.
  - Given a photo request fails (HTTP error, invalid response, network/timeout), when the error is shown, then `chat-error` displays the existing German alert, the preview/caption remain for retry or removal, `chat-send` and `chat-photo-remove` are re-enabled when appropriate, no database rows are written, and no `pageerror` occurs.
  - Given a failed request is retried via `chat-send` while the preview remains, then the existing success path runs and clears preview/caption. Given the preview is removed instead, no further request is sent.
  - Given a photo preview is active, when checking network, storage, cache, backup, and console, then no photo data is sent before an explicit `chat-send` click and no photo bytes/data URL are persisted; successful sends persist only existing text/chat/proposal rows.
  - Given keyboard-only use, when navigating controls, then all controls remain native keyboard-operable buttons/inputs with visible focus; the preview no longer exposes a duplicate „Foto senden“ control; no horizontal overflow occurs at 360px.
- Priority: Must
- Verification: Existing and updated `meal-photo-capture.spec.js` scenarios (busy/double-submit, stale change, failure/retry/remove, offline/online, axe/keyboard, 360px, privacy/storage/backup scans), `chat-flow.spec.js`, `chat-fallback.spec.js`, and reviewer audit.

### FR-4: PWA cache version and documentation update

- Requirement: Because runtime files (`day-view.js`, `chat-view.js`) change, `sw.js` increments `CACHE_VERSION` from `'v8'` to `'v9'`, so `CACHE_NAME` becomes `smarter-eat-shell-v9`. `PRECACHE_URLS` remains complete and unchanged because no runtime file is added or removed. `README.md` updates the UI descriptions (copy feedback appears above the entry lists; photo sending uses the shared „Senden“ button when a preview is active, with no separate „Foto senden“ button) and the current cache version (`'v9'` / `smarter-eat-shell-v9`). `docs/arc42/arc42.md` updates its current cache-version references from v8 to v9. No production build, dependency, CSP, schema, or backup change is introduced.
- Acceptance criteria (Given/When/Then):
  - Given the implemented repository, then `sw.js` contains `const CACHE_VERSION = 'v9';` (`CACHE_NAME` derives to `smarter-eat-shell-v9`), `PRECACHE_URLS` still exactly matches all runtime files, and no runtime file is missing.
  - Given the implemented repository, then `README.md` contains `'v9'` and `smarter-eat-shell-v9`, describes photo sending via the shared „Senden“ button and no longer instructs users to click a separate „Foto senden“ button, and continues to contain all existing required photo/privacy/copy documentation strings.
  - Given `docs/arc42/arc42.md`, then its current cache-version references use `'v9'` / `smarter-eat-shell-v9`.
  - Given the app under `/smarter-eat/` with service worker activation, then the cache `smarter-eat-shell-v9` is populated, offline reload works, and no third-party request is added.
- Priority: Must
- Verification: Static repository assertions in updated e2e tests (`meal-photo-capture.spec.js`, `copy-single-log-entry.spec.js`, `data-import-export.spec.js`, `cloudflare-deployment.spec.js`), `offline-pwa.spec.js`, `compatibility.spec.js`, and reviewer documentation check.

## 5. Non-Functional Requirements

### NFR-1: Accessibility and German UX

- Requirement: Moving the copy feedback block must keep `copy-day-status` with `role="status"` and `copy-day-error` with `role="alert"`, preserve German messages, keyboard access, focus behavior, and 360px no-overflow behavior. Removing `chat-photo-send` must leave one native submit button `chat-send` with visible label „Senden“; all remaining chat/photo controls retain their German labels, accessible names, native disabled states, and keyboard operation. No new focus trap, no duplicate focusable control, no horizontal overflow at 360px.
- Measurable acceptance criteria: Axe scan on the past-day view with copy actions and moved feedback shows no serious/critical violations; status/alert roles are asserted; copy status is visible above the lists; axe scan on Today chat with photo preview shows no serious/critical violations; `chat-send` is keyboard operable with visible focus; `chat-photo-send` and the text „Foto senden“ are absent; 360px viewport has no horizontal overflow.
- Verification method: Playwright + `@axe-core/playwright` in `copy-single-log-entry.spec.js`, `meal-photo-capture.spec.js`, `accessibility.spec.js`; reviewer accessibility audit.

### NFR-2: Reliability and data integrity

- Requirement: Both changes are UI-only. Copy persistence, validation, errors, busy state, and past-day rendering remain unchanged. Photo send still uses the existing control validation, single-request behavior, atomic success persistence, no writes on failure, and preview/caption retention on retry. Shared button routing must not duplicate requests or lose the pending photo state. No unhandled rejections or `pageerror` in normal/error flows; disposal guards prevent DOM updates after view destruction.
- Measurable acceptance criteria: Existing copy unit/e2e data-integrity tests remain green; double-click/Enter on `chat-send` with a preview results in at most one request; failed photo send leaves all tables unchanged and preview/caption available; success persists exactly one turn; view destruction during pending copy/photo operation causes no DOM errors; no schema/migration changes (`SCHEMA_VERSION` remains `3`).
- Verification method: Unit tests for copy control unchanged; Playwright e2e diagnostics, DB/backup scans, and failure/retry scenarios; reviewer review of unified submit handler.

### NFR-3: Security and privacy

- Requirement: No new network requests, endpoints, headers, or photo persistence are introduced. Photo data still leaves the device only on explicit `chat-send` while a preview is active, only to the configured chat endpoint via existing control. All new/changed DOM text and attributes use safe DOM APIs (`textContent`, `setAttribute`/properties), not `innerHTML`/unsafe sinks. No token or photo data is added to DOM/storage/cache/logs/backups. CSP in `index.html` remains unchanged.
- Measurable acceptance criteria: Source scan finds no unsafe DOM/eval/console usage and no new literal external URLs; Playwright network log shows no new third-party request; no photo payload in storage/cache/backup/console/DOM after success/removal/destroy; existing security and CSP tests stay green.
- Verification method: ESLint, source diff audit, `security.spec.js`, privacy scans in `meal-photo-capture.spec.js`.

### NFR-4: Offline PWA, subpath, and no-build compatibility

- Requirement: The app continues to work under root and `/smarter-eat/` subpaths, offline shell/local data continue to work, and no build step/runtime dependency is introduced. The cache version is bumped to `v9`; `PRECACHE_URLS` remains complete. Offline/unconfigured behavior for photo select/send remains gated by existing `canSend` state (shared `chat-send` is disabled offline/unconfigured), while removing a preview remains available.
- Measurable acceptance criteria: `PRECACHE_URLS` equals runtime file inventory; cache name is `smarter-eat-shell-v9`; offline reload and local data flows pass; photo controls gated offline/unconfigured; subpath tests pass; `package.json` has no production dependencies/build script.
- Verification method: `offline-pwa.spec.js`, `compatibility.spec.js`, updated version-pinned assertions, reviewer audit.

### NFR-5: Maintainability, BCE placement, and quality gates

- Requirement: Changes remain boundary-only in existing `daily-log/boundary/day-view.js` and `chat-nutrition/boundary/chat-view.js`, plus `sw.js`, `README.md`, and `docs/arc42/arc42.md`. No new BC, no control/entity changes, no duplicated chat send logic (prefer factoring the shared submit flow into small private functions or one clearly branched submit handler), no dead `photoSendButton` code, no production test hooks. All existing quality gates pass after tester updates.
- Measurable acceptance criteria: File placement matches Section 6; no `chat-photo-send`/`photoSendButton`/„Foto senden“ remains in runtime source; no control/entity/schema diff; `npm run lint`, `npm run duplication`, `npm run test:unit`, `npm run test:e2e`, `npm audit --omit=dev --audit-level=high`, and `npm run check` pass; control/entity coverage stays ≥80% lines.
- Verification method: Quality-gate commands, coverage/duplication reports, reviewer structural/diff audit.

## 6. BCE Architecture

### Business components overview

| BC | Status (new/extended/existing) | Responsibility | Layers used |
| --- | --- | --- | --- |
| `daily-log` | Extended (boundary placement only) | Renders the past-day detail view and places the existing copy feedback above the entry lists; copy control/entity unchanged. | Boundary (existing Control/Entity unchanged) |
| `chat-nutrition` | Extended (boundary only) | Uses shared `chat-send` submit button for photo or text; removes separate photo send button; existing control/entity unchanged. | Boundary (existing Control/Entity unchanged) |
| `app-shell` | Existing | Composes Today/history views; no change. | Boundary only |
| `local-store` | Existing | PGlite adapter/schema v3; no change. | Boundary only |
| `data-backup` | Existing | Backup/export/import; no change (no photo persistence). | Boundary, Control, Entity |
| `profile`, `inference-settings`, `calorie-recommendation` | Existing | Unchanged. | Boundary, Control, Entity |

Dependency rules: No new cross-BC calls or imports. `day-view` already calls `dayLog`; only element append order changes. `chat-view` already calls `chatConversation.sendPhotoMessage`/`sendMessage`; the same calls are triggered from the existing form submit path. No control or entity changes.

### `daily-log` (extended boundary only)

- **Boundary** — `src/smarter-eat/daily-log/boundary/day-view.js`:
  - Keep the existing `copySection`, `copyStatus`, `copyError`, their classes/test hooks/roles, and all existing copy handling (`handleCopyEntry`, `updateCopyButtons`, `renderDay`).
  - Change the `section.append(...)` order to:
    `header, errorOutput, metricsHost, copySection, foodSection, movementSection, editHost, addHost`.
  - Result: `.day-copy-action` (with `copy-day-status` and `copy-day-error`) is rendered above `foodSection`/`foodList` (`past-food-list`) and `movementSection`/`movementList` (`past-movement-list`).
  - No changes to copy entry rendering, entry actions, busy/disabled rules, error mapping, navigation, or data loading.
- **Boundary** — `entry-form.js`: unchanged.
- **Control** — `day-log.js`: unchanged.
- **Entities** — unchanged.
- **Dependencies / allowed calls**: unchanged (`day-view` still only calls existing `dayLog` APIs and local `entry-form` helpers).
- **File placement**:
  - Changed: `src/smarter-eat/daily-log/boundary/day-view.js`
  - No other daily-log files changed.

### `chat-nutrition` (extended boundary only)

- **Boundary** — `src/smarter-eat/chat-nutrition/boundary/chat-view.js`:
  - Remove the `photoSendButton` creation (`Foto senden`, `data-testid="chat-photo-send"`) and its `click` listener entirely.
  - Keep `photoActionButtons` with only `photoRemoveButton` (`Foto entfernen`, `chat-photo-remove`) inside `photoPreview`; keep `photoPreview`/`photoImage`/`photoNote`/`photoStatus` and `photoSelectButton`/`photoInput` unchanged.
  - Keep `sendButton` (`type="submit"`, text `Senden`, `data-testid="chat-send"`) inside `chatForm`; do not move it into the preview or change its label.
  - `updateChatControls()`:
    - `canInteract = Boolean(state && state.canSend && !busy && !disposed)` (unchanged formula).
    - `sendButton.disabled = !canInteract` (remove `|| Boolean(pendingPhotoDataUrl)`).
    - `photoRemoveButton.disabled = disposed || busy` remains.
    - All other control states remain as-is.
  - Unify the submit flow:
    - `chatForm` `submit` handler calls `event.preventDefault()`, guards `disposed || busy || !state || !state.canSend` (remove the `pendingPhotoDataUrl` early-return), clears chat error, sets `busy = true`, calls `updateChatControls()`.
    - If `pendingPhotoDataUrl` is truthy: run the existing photo-send logic (currently in the removed `photoSendButton` handler) via `chatConversation.sendPhotoMessage({ photoDataUrl: pendingPhotoDataUrl, text: chatInput.value, isOnline: isOnlineNow() })`:
      - set `chat-photo-status` to `Foto wird ausgewertet …` before awaiting;
      - on success (if not disposed): clear `pendingPhotoDataUrl`, `photoInput.value`, `chatInput.value`, clear photo status, set `state = nextState`, call `renderPhotoPreview()`, `renderState()`, focus `chatInput` if connected;
      - on error (if not disposed): clear photo status, set `chatError` to `chatErrorMessage(error)`, retain preview and caption;
      - finally set `busy = false` and call `updateChatControls()` if not disposed.
    - Otherwise: run the existing text-send logic (`chatConversation.sendMessage(chatInput.value, { isOnline: isOnlineNow() })`) with the existing success/error/finally behavior, unchanged.
    - Optional implementation style: extract small private helpers `submitPendingPhoto()` and `submitTextMessage()` called by the single submit handler; behavior must match above.
  - Keep all existing photo selection/change/remove handlers, statuses, busy guard, disposal guards, and `destroy()` cleanup unchanged.
  - Remove any reference to `photoSendButton`; ensure no dead code and no `chat-photo-send` test hook remains.
- **Boundary** — `photo-input.js`, `manual-fallback-form.js`: unchanged.
- **Control** — `prompt.js`, `chat-conversation.js`: unchanged (`sendPhotoMessage` already supports optional/empty caption).
- **Entities** — unchanged.
- **Dependencies / allowed calls**: unchanged (`chat-view` still only calls existing `chatConversation` methods and local boundary helpers).
- **File placement**:
  - Changed: `src/smarter-eat/chat-nutrition/boundary/chat-view.js`
  - No other chat-nutrition files changed.

### Cross-component flows and contracts

1. **Past-day copy feedback flow**: user opens a past day from Verlauf → `mountDayView` renders header, metrics, then the `.day-copy-action` feedback block, then food/movement lists → user clicks per-entry copy → existing `handleCopyEntry` calls existing `dayLog.copy...EntryToToday` → existing success/error text is written to `copy-day-status`/`copy-day-error`, now visible above the lists.
2. **Shared chat send flow (photo)**: user selects photo → existing preview appears with privacy note and `Foto entfernen` → user optionally types caption and clicks `chat-send` → submit handler sees `pendingPhotoDataUrl` → `chatConversation.sendPhotoMessage(...)` → existing request/parse/proposal/persistence/cleanup flow. No separate `Foto senden` button exists.
3. **Shared chat send flow (text)**: with no pending photo, clicking `chat-send`/submitting runs existing `chatConversation.sendMessage(...)` path unchanged.
4. **Gated/error photo flow**: busy/offline/unconfigured/pending-turn disables `chat-send` via existing `canInteract`; failure shows existing `chat-error` alert and retains preview/caption for retry via `chat-send` or removal.
5. **PWA flow**: changed runtime files are served under new cache `smarter-eat-shell-v9`; no new precache URL is required.

## 7. Data and Interface Contracts

### 7.1 UI contract — past-day view (`day-view.js`)

- `.day-view` child order (required):
  1. `header.view-header` (`Tag` + `day-date`)
  2. `p.error[data-testid="day-error"][role="alert"]`
  3. `div.metrics-host`
  4. `section.day-copy-action` containing:
     - `p.day-copy-status[data-testid="copy-day-status"][role="status"]`
     - `p.error[data-testid="copy-day-error"][role="alert"]`
  5. food `section.entry-section` with `past-food-list`
  6. movement `section.entry-section` with `past-movement-list`
  7. `div.entry-edit-host`
  8. `section.add-entry-section`
- Behavior/text contract unchanged: status text `„<Beschreibung>“ wurde nach heute übernommen.`; error text from existing `entryErrorMessage`; status/error cleared at start of copy attempt and mutually exclusive as today.
- Copy button contract unchanged: `copy-entry-to-today`, label `Nach heute übernehmen`, per-entry aria-label, order copy/edit/delete, disabled while `copyBusy`/disposed.

### 7.2 UI contract — chat view (`chat-view.js`)

| Element | Test ID | Contract |
| --- | --- | --- |
| Main send button | `chat-send` | Native `button type="submit"`, visible label `Senden`; submits chat form; sends active photo + caption if `pendingPhotoDataUrl` is set, otherwise text; disabled when `!canInteract` (no longer disabled merely for an active preview). |
| Photo send button | `chat-photo-send` | **Removed**: no element, no test hook, no visible `Foto senden` label in the chat UI. |
| Photo remove button | `chat-photo-remove` | Native `button type="button"`, label `Foto entfernen`; inside preview action area; clears preview/photo input/status/error and focuses `chat-photo-select`; disabled only when disposed/busy. |
| Photo select/input | `chat-photo-select`, `chat-photo-input` | Unchanged. |
| Preview/status/note | `chat-photo-preview`, `chat-photo-image`, `chat-photo-note`, `chat-photo-status` | Unchanged; `chat-photo-status` keeps `role="status"` and messages `Foto wird vorbereitet …` / `Foto wird ausgewertet …`. |
| Chat error | `chat-error` | Unchanged `role="alert"`; mapped German messages. |

State/behavior matrix for `chat-send`:

| State | `chat-send` |
| --- | --- |
| Chat sendable, no preview, text entered | enabled → sends text via `sendMessage` |
| Chat sendable, no preview, empty text | enabled → `sendMessage` rejects with existing German `INVALID_MESSAGE` |
| Chat sendable, valid preview active (caption optional/empty allowed) | enabled → sends photo (+ caption) via `sendPhotoMessage` |
| Photo preparing or request busy | disabled |
| Preview active, offline/unconfigured/pending-failed latest turn (`canSend` false) | disabled; preview remains, `chat-photo-remove` usable when not busy |
| Disposed | disabled/no DOM updates |

### 7.3 Data/control contract

- No changes to `dayLog`, `chatConversation`, entities, SQL, schema, migrations, backups, or CSP.
- `SCHEMA_VERSION` remains `3`; backup `formatVersion`/`schemaVersion` unchanged.
- Existing `sendPhotoMessage` empty-caption behavior and `sendMessage` validation remain authoritative.

### 7.4 Service worker and documentation contract

- `sw.js`: `const CACHE_VERSION = 'v8';` → `const CACHE_VERSION = 'v9';`; `CACHE_NAME = \`smarter-eat-shell-${CACHE_VERSION}\`` derives `smarter-eat-shell-v9`. `PRECACHE_URLS` unchanged (no new/removed runtime files).
- `README.md`: update photo feature and privacy bullets to say photo sending is triggered by the shared **„Senden“** button when a preview is active (no separate „Foto senden“ wording); optionally note that copy feedback appears above entry lists; update cache references from `'v8'`/`smarter-eat-shell-v8` to `'v9'`/`smarter-eat-shell-v9` (including the deployment note and service-worker section). Retain all existing required documentation strings for photo validation/privacy and per-entry copy.
- `docs/arc42/arc42.md`: update current cache-version references from `'v8'`/`smarter-eat-shell-v8` to `'v9'`/`smarter-eat-shell-v9`.
- `styles/app.css`: no functional change required. Preserve existing `.day-copy-action`, `.day-copy-status`, `.chat-photo-preview`, and `.form-actions` styles; if a small spacing tweak is needed for the relocated feedback block, limit it to existing `.day-copy-action` spacing without changing layout/accessibility behavior.

## 8. Implementation Plan

Ownership: **Implementer owns production files and production documentation/configuration only** and must not modify any file under `tests/**` or `docs/handoffs/**`. **Tester owns `tests/**` only** and must not modify production files or handoffs.

Ordered production changes:

1. **Past-day view placement — `src/smarter-eat/daily-log/boundary/day-view.js`**
   - In `mountDayView`, change the `section.append(...)` order so `copySection` is inserted after `metricsHost` and before `foodSection` (see Section 6/7.1).
   - Keep all other code (copy creation, status/error elements, copy handlers, rendering, destroy) unchanged.
   - Do not add new copy controls or change copy semantics.

2. **Shared chat send button — `src/smarter-eat/chat-nutrition/boundary/chat-view.js`**
   - Remove `photoSendButton` creation, removal of `photoSendButton` from `photoActionButtons.append(...)`, and its `click` event listener.
   - Update `updateChatControls()`: `sendButton.disabled = !canInteract` (remove pending-photo condition); keep all other disabled-state logic.
   - In `chatForm` `submit` handler, remove the `pendingPhotoDataUrl` early-return; after the existing guard/busy setup, branch on `pendingPhotoDataUrl`: run the existing photo-send logic (moved from the removed listener) when a photo is pending, otherwise run the existing text-send logic. Preserve status, error, preview retention, success cleanup, focus, and disposal behavior exactly.
   - Ensure the entire source no longer contains `chat-photo-send`, `photoSendButton`, or visible `Foto senden` text.
   - Keep `photoRemoveButton`, preview markup, photo input/select, privacy note/status, offline/busy gating, and `destroy()` unchanged.

3. **Styling — `styles/app.css`**
   - No required change; only adjust `.day-copy-action` spacing if needed after moving it. Do not introduce new selectors for removed photo-send button.

4. **PWA cache and docs — `sw.js`, `README.md`, `docs/arc42/arc42.md`**
   - `sw.js`: bump `CACHE_VERSION` from `'v8'` to `'v9'`; verify `PRECACHE_URLS` unchanged and complete.
   - `README.md`: update photo-send wording to the shared „Senden“ button (remove „Foto senden“ UI references), note moved copy feedback if desired, and update cache version references to `'v9'` / `smarter-eat-shell-v9`.
   - `docs/arc42/arc42.md`: update current cache version references to `'v9'` / `smarter-eat-shell-v9`.
   - Do not change historical handoff docs.

5. **Implementer verification**
   - Do not edit tests. Run `npm run lint` and `npm run duplication` where possible; note tester-owned tests must be updated for the removed `chat-photo-send` hook, new placement, and cache v9.

Likely production files (changed/new):
- Changed: `src/smarter-eat/daily-log/boundary/day-view.js`, `src/smarter-eat/chat-nutrition/boundary/chat-view.js`, `sw.js`, `README.md`, `docs/arc42/arc42.md`
- Optional spacing-only: `styles/app.css`
- New: none
- Do not modify: `tests/**`, `docs/handoffs/**`, `src/smarter-eat/daily-log/control/**`, `src/smarter-eat/chat-nutrition/control/**`, `src/smarter-eat/**/entity/**`, `src/smarter-eat/local-store/**`, migrations, `index.html`, CSP, `app-shell.js`, `today-view.js`, `history-view.js`, `photo-input.js`.

## 9. Test Plan and Traceability

Ownership: **Tester owns `tests/**` only**; tester must not modify production files or handoffs. Tests must remain deterministic (fixed-clock helpers, fresh contexts) and traceable by requirement IDs. Tester updates existing tests for removed `chat-photo-send`, moved feedback, and cache v9; do not weaken unrelated assertions.

### 9.1 Existing tests requiring tester updates

- `tests/e2e/copy-single-log-entry.spec.js`:
  - Add DOM-order/visual assertions that `.day-copy-action`, `copy-day-status`, and `copy-day-error` appear before `past-food-list` and `past-movement-list` (e.g., `compareDocumentPosition` or sibling index / bounding boxes).
  - Assert copy success/error feedback remains visible above the lists and roles/text remain unchanged.
  - Update cache/README static assertions from `v8`/`smarter-eat-shell-v8` to `v9`/`smarter-eat-shell-v9` (including stored cache name around line 802 and static test around lines 1016–1048).
- `tests/e2e/meal-photo-capture.spec.js`:
  - Replace photo-send interactions (`chat-photo-send`) with `chat-send` in all photo send/retry/error/delayed/keyboard/offline tests.
  - Replace visibility/text assertions for `chat-photo-send` with assertions that `chat-photo-send` has count 0 and the text „Foto senden“ is absent; assert `chat-send` has label „Senden“.
  - Update enabled/disabled expectations: with a valid preview and sendable chat, `chat-send` is enabled (not disabled as before); during busy, offline/unconfigured, or failed/pending latest turn it is disabled; after success, `chat-send` is enabled again. `chat-photo-remove` expectations stay as-is.
  - Update delayed double-click test to invoke `chat-send` twice and assert one request; keep stale-change, status, and disabled matrix assertions.
  - Update keyboard/axe/360px control selectors and focus path to `chat-send`; keep `chat-photo-select`/`chat-photo-remove` checks.
  - Update cache/README version assertions (`v8` → `v9`, `smarter-eat-shell-v8` → `smarter-eat-shell-v9`), keeping precache completeness and README required-content checks.
- `tests/e2e/data-import-export.spec.js`: update pinned `CACHE_VERSION = 'v8'` assertion to `'v9'`.
- `tests/e2e/cloudflare-deployment.spec.js`: update README/arc42 expected cache strings from `'v8'`/`smarter-eat-shell-v8` to `'v9'`/`smarter-eat-shell-v9`.
- `tests/unit/deployment/stage-site.test.js`: its `sw.js` fixture string is synthetic; no change required unless it is intentionally updated to mirror the new repo version (no behavior requirement).
- Existing `chat-flow.spec.js`, `chat-fallback.spec.js`, `offline-pwa.spec.js`, `accessibility.spec.js`, `history-snapshots.spec.js`, `today-view.spec.js`, `security.spec.js`, `data-integrity.spec.js`, `performance.spec.js`, `compatibility.spec.js` must stay green; adjust only if they reference removed selectors/version pins.

### 9.2 Required scenarios (happy, negative, boundary, regression)

**Copy feedback placement (Playwright e2e, `copy-single-log-entry.spec.js`):**
- Happy: past day with food + movement entries → feedback block comes before both lists in DOM order; after copying `Suppe`, `copy-day-status` shows `„Suppe“ wurde nach heute übernommen.` above the lists and `copy-day-error` empty; lists unchanged; status still `role="status"`; error still `role="alert"`.
- Negative/error: forced copy failure → mapped German error in `copy-day-error` above lists, status empty, buttons re-enabled; no `pageerror`.
- Boundary: empty past day → no feedback text; no copy buttons; no layout break; 360px no overflow; axe no serious/critical violations.
- Regression: copy food/movement, duplicates/busy state, snapshot behavior, persistence, offline copy, destroyed-view safety remain as previously asserted.

**Shared photo/text send (Playwright e2e, `meal-photo-capture.spec.js`):**
- Happy photo + caption: select photo, fill caption, click `chat-send` → exactly one multimodal request, caption included, preview cleared, proposal/confirm flow works; `chat-photo-send` count 0.
- Happy photo without caption: select photo, leave input empty, click `chat-send` → request sent, stored user message `Foto`, preview cleared.
- Happy text without photo: fill text, click `chat-send` → existing text request; no photo data in request; empty text still triggers existing German error (boundary/regression).
- Photo-active text-only boundary: preview active → clicking `chat-send` sends photo, not text; after `Foto entfernen` → `chat-send` sends text only and no photo request; no separate „Foto senden“ control exists at any point.
- Negative/error: inference failure via `chat-send` → German `chat-error` alert, preview/caption retained, `chat-send` and `chat-photo-remove` re-enabled, no DB writes/no partial turn; retry via `chat-send` succeeds once; remove after failure sends nothing.
- Busy/double-submit: processing/preview send disables `chat-input`, `chat-send`, `chat-photo-select`, `chat-photo-input`, `chat-photo-remove`, `chat-clear-history`; rapid double click/Enter on `chat-send` with preview → one request; stale file change ignored/reset.
- Gating/boundary: offline/unconfigured/failed/pending latest turn → `chat-send` and photo select disabled, preview stays, `chat-photo-remove` usable when not busy; reconnect re-enables `chat-send`; preview survives offline toggle.
- Privacy/security regression: selection/removal cause zero AI requests; only explicit `chat-send` with preview triggers photo request; no photo data in storage/cache/backup/DOM after success/removal/destroy; no token/CSP leaks; no `pageerror`.
- Accessibility/performance: axe no serious/critical with preview; keyboard reaches and activates `chat-send` with visible focus; 360px no horizontal overflow with preview and `chat-send`/`chat-photo-remove`/`chat-photo-select`; preview/send timing within existing bounds.

**Cache/docs/static checks (e2e):**
- `sw.js` contains `const CACHE_VERSION = 'v9';`, cache name `smarter-eat-shell-v9`, precache list equals runtime files (no new modules), offline reload works, README/arc42 contain `'v9'`/`smarter-eat-shell-v9`; README no longer contains a separate „Foto senden“ instruction, contains shared „Senden“/photo wording and keeps existing required content; source contains no `chat-photo-send`/`photoSendButton`; `day-view.js` places copy section before entry sections; `index.html`/CSP/schema unchanged.

### 9.3 Traceability matrix

| Requirement | Planned tests (files/cases) |
| --- | --- |
| FR-1 | `copy-single-log-entry.spec.js` DOM-order/visibility/status/error placement; existing copy flow tests; reviewer `day-view.js` order check |
| FR-2 | `meal-photo-capture.spec.js` shared `chat-send` photo+caption/empty-caption/text-without-photo flows, absence of `chat-photo-send`/„Foto senden“; `chat-flow.spec.js` regression |
| FR-3 | `meal-photo-capture.spec.js` busy/double-submit, failure/retry/remove, offline/gating, privacy/security, accessibility/360px; `chat-fallback.spec.js` regression |
| FR-4 | `meal-photo-capture.spec.js`, `copy-single-log-entry.spec.js`, `data-import-export.spec.js`, `cloudflare-deployment.spec.js` version/README/arc42 static assertions; `offline-pwa.spec.js`, `compatibility.spec.js` |
| NFR-1 | `copy-single-log-entry.spec.js` axe/roles/360px; `meal-photo-capture.spec.js` axe/keyboard/360px; `accessibility.spec.js` |
| NFR-2 | Existing copy unit tests; `meal-photo-capture.spec.js` failure/retry/double-submit/DB/backup; diagnostics no `pageerror` |
| NFR-3 | `security.spec.js`; privacy scans in `meal-photo-capture.spec.js`; ESLint/source audit |
| NFR-4 | `offline-pwa.spec.js`, `compatibility.spec.js`, precache/cache v9 assertions; reviewer audit |
| NFR-5 | `npm run check` (`lint`, `duplication`, `test:unit`, `test:e2e`, `audit`); coverage ≥80%; reviewer BCE/diff audit |

## 10. Quality Gates and Verification

Repository instructions (`AGENT.md`, `README.md`) require BCE structure, CI/CD quality checks/automated tests, and prepared statements for all database access. This change touches no SQL, but all existing gates still apply:

```bash
npm ci
npm run lint                 # ESLint: 0 errors; no unsafe DOM/eval
npm run duplication          # jscpd in src/ <= 5% duplication
npm run test:unit            # Vitest; control/entity coverage >= 80% lines
npm run test:e2e             # Playwright against tests/static-server.mjs at /smarter-eat/
npm audit --omit=dev --audit-level=high
npm run check                # lint + duplication + unit + e2e + audit (CI gate)
```

Verification notes:
- Functional verification: Section 9 covers FR-1…FR-4 including happy, negative, boundary, and regression scenarios.
- Non-functional verification: accessibility/German/360px (NFR-1), data integrity/busy/retry/disposal (NFR-2), security/privacy/CSP (NFR-3), offline/subpath/cache v9 (NFR-4), BCE/lint/duplication/coverage/audit (NFR-5).
- Static/manual verification: reviewer confirms `day-view.js` appends `copySection` before `foodSection` and preserves feedback hooks/roles; `chat-view.js` has no `photoSendButton`/`chat-photo-send`/„Foto senden“ and routes form submit to `sendPhotoMessage` when `pendingPhotoDataUrl` else `sendMessage`; `sendButton.disabled = !canInteract`; no control/entity/schema/backup/CSP diff; `sw.js` is `'v9'` with complete precache; README/arc42 updated; implementer made no `tests/**` edits.
- Test-owner notes: tester updates `meal-photo-capture.spec.js`, `copy-single-log-entry.spec.js`, `data-import-export.spec.js`, `cloudflare-deployment.spec.js` and adds/updates the scenarios in Section 9; no production test hooks are added.

## 11. Risks, Edge Cases, and Rollout/Rollback

Risks and mitigations:
- **Stale service worker UI:** Cache-first behavior requires the `CACHE_VERSION` bump; missing `'v9'` would leave users with old button/placement. Tests pin v9 and README/arc42 update.
- **Photo-active send ambiguity:** With the shared button, a pending preview takes precedence; users must remove the photo to send text only. This is explicit (Assumption A3), documented in README, and tested. No silent text-only send occurs while a photo is attached.
- **Enabled-state regression:** `chat-send` must not remain disabled when a preview exists but chat is sendable; `updateChatControls()` must remove the old `pendingPhotoDataUrl` condition while still disabling during `busy` and when `canSend` is false. Tests cover enabled/disabled matrix.
- **Empty caption vs empty text:** Photo + empty caption remains valid (`Foto` message); no photo + empty text keeps existing `INVALID_MESSAGE`; tests cover both.
- **Preview lifecycle on removal/success/error:** Removing the old listener must not skip pending photo cleanup on success or retention on failure; existing `renderPhotoPreview`, input reset, status clearing, and focus behavior are preserved and tested.
- **Double-submit:** Busy is set synchronously in the submit handler before awaiting; rapid duplicate submit/Enter yields at most one request. Disposal guards prevent post-destroy DOM updates.
- **Copy feedback move:** Moving the section must not alter `copy-day-status`/`copy-day-error` hooks, roles, or copy handler wiring; DOM order tests and existing error/busy tests guard this. Empty feedback block styling must not cause overflow at 360px; existing styles preserved.
- **Old test references:** Existing e2e tests reference removed `chat-photo-send` and pinned `v8`; tester must update them. No production compatibility alias/test hook remains.
- **Offline/unconfigured:** Shared `chat-send` is disabled via existing `canInteract` when offline/unconfigured/pending-failed turn; preview remains visible and `chat-photo-remove` remains usable when not busy, matching previous photo behavior.

Rollout/rollback:
- Static deployment via existing GitHub Pages/Cloudflare workflows after `npm run check`; no backend, schema, or data migration. Users receive the new service worker cache `smarter-eat-shell-v9` on next update; existing local data is unaffected.
- Rollback is redeploying the previous static commit (or Wrangler rollback). Because there are no schema or data changes, rolling back only reverts UI placement/button behavior; local data remains compatible. No feature flags.

## 12. Open Questions

None

## 13. Handoff Checklist

- [x] Implementer knows production-only scope and will not modify tests.
- [x] Tester knows test-only scope and will not modify production.
- [x] Every FR and NFR has objective acceptance criteria and a verification method.
- [x] Reviewer can verify each requirement from the design and test evidence.
