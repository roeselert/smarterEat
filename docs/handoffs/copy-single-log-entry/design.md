# Einzelnen Eintrag nach heute übernehmen — Design Handoff

## 1. Summary

This change replaces the existing whole-day copy action in the past-day detail view with **per-entry copy buttons**. In **Verlauf**, every food and movement entry of a viewed past day gets a native button **„Nach heute übernehmen“** (test hook `copy-entry-to-today`) next to **„Bearbeiten“** and **„Löschen“**. Clicking it copies exactly that one entry into the current local **today**.

- The old day-level button **„Einträge in heute übernehmen“** (`copy-day-to-today`) and the whole-day control operation `copyEntriesToToday` are removed.
- A copied entry preserves its `description` and `kcal`, is inserted into today as a new row with `source = 'manual'`, new ID, and new timestamps. Existing today entries are preserved; the copy is appended and duplicates are allowed.
- The source day, source entry, and source snapshot are never modified. Today's day row is created or refreshed with the current profile snapshot and goal offset through the existing `ensureDayForEntry` path.
- Copying is immediate (no confirmation, no undo), runs in one PGlite transaction, prevents concurrent double submission by disabling all per-entry copy buttons while a copy is running, and reports success/errors in the existing shared feedback area (`copy-day-status` / `copy-day-error`). Success names the copied entry, e.g. `„Suppe“ wurde nach heute übernommen.`
- No schema migration or new runtime module is required (`SCHEMA_VERSION` remains `2`). Modified runtime files require bumping `CACHE_VERSION` in `sw.js` from `v6` to `v7`; `README.md` is updated accordingly.

## 2. Scope

### In scope

- Per-entry copy button in the past-day detail view (`daily-log` boundary `entry-form.js` / `day-view.js`):
  - rendered for every food and movement entry row in the past-day view opened from **Verlauf**;
  - visible label `Nach heute übernehmen`, accessible name `„<Beschreibung>“ nach heute übernehmen`, test hook `data-testid="copy-entry-to-today"`;
  - disabled while a copy is running or after the view is disposed;
  - no copy control in Today view or History list summaries.
- Removal of the day-level copy button `Einträge in heute übernehmen` (`copy-day-to-today`) and the whole-day `copyEntriesToToday` control operation.
- Shared feedback area kept in the past-day view: status (`copy-day-status`, `role="status"`) and error (`copy-day-error`, `role="alert"`).
- New `daily-log` control operations `copyFoodEntryToToday(entryId)` and `copyMovementEntryToToday(entryId)`:
  - validate the source entry and source date (past only);
  - copy one entry into today in one transaction as a new `source = 'manual'` row appended to existing today entries;
  - create/refresh today's day row with the current profile snapshot and goal offset; never mutate the source day/entry/snapshot;
  - typed validation/domain errors mapped to German messages.
- Error handling, busy/double-click protection, offline behavior, accessibility, DOM-safe rendering, parameterized SQL, and regression safety.
- Removal of the obsolete `NO_ENTRIES_TO_COPY` error mapping (no longer produced by any control operation); `COPY_SOURCE_NOT_PAST` remains.
- `sw.js` cache version bump (`v6` → `v7`), `README.md` update, and removal/replacement of old whole-day-copy test coverage by the tester.
- Unit and e2e coverage for single-entry copy content, both entry kinds, manual source, append/duplicate behavior, snapshot behavior, validation/negative cases, transaction rollback, offline use, accessibility, security, contract removal, and regressions.

### Out of scope

- Multi-selection of entries, checkboxes/radio buttons, or copying more than one entry in one click.
- Keeping or aliasing the old `copyEntriesToToday` control method or the `copy-day-to-today` UI.
- Copying a whole day in any other view or from History list rows.
- A copy control on the Today view.
- Copying to a user-chosen target date other than today.
- Replacing/clearing today's entries before copying, deduplicating copied entries, or skipping when today already has entries.
- Undo, confirmation dialogs, or automatic navigation to Today after copying.
- Copying the source day's profile snapshot, goal offset, budget, daily totals, chat messages, turns, proposals, or proposal items.
- Editing or deleting the source entry/day or refreshing the source day's snapshot as part of copying.
- Any AI/inference call or network request.
- Database schema changes, new migrations, new runtime modules, or a production build step.
- Multi-tab coordination (existing single-tab assumption applies).

## 3. Clarifications and Assumptions

### Clarifications (question -> answer)

| # | Question | Answer |
| --- | --- | --- |
| Q1 | How should the user choose the single entry to copy? | Per-entry copy button: a native copy button in each food and movement entry row next to „Bearbeiten“/„Löschen“ in the past-day detail view; each click copies exactly that entry; no selection mode. |
| Q2 | Should the existing day-level copy action and whole-day copy operation be removed? | Remove completely: remove the day-level button (`copy-day-to-today`) and replace `copyEntriesToToday` with a single-entry control operation; keep the shared status/error feedback area. |
| Q3 | Which entries and views expose the per-entry copy action? | Past-day view food + movement only: only entries in the past-day detail view opened from Verlauf, for both food and movement entries; no copy action in Today view or History list summaries. |
| Q4 | What should copying a single entry do? | Copy to today as manual duplicate: immediately copy that one entry into the current local today, no confirmation/undo, same description and kcal, `source = 'manual'`, new ID/timestamps, duplicates allowed, today's day row created/refreshed with current profile snapshot/goal offset, source day/entry/snapshot unchanged, German validation errors, atomic writes. |
| Q5 | Where should success/error feedback appear and what should the success message say? | Shared area, named entry: use the existing shared status/alert area and name the copied entry, e.g. `„Suppe“ wurde nach heute übernommen.` |
| Q6 | What should the per-entry button label and accessible name be? | Visible label `Nach heute übernehmen` with an accessible name including the entry description, e.g. `aria-label="„Suppe“ nach heute übernehmen"`; test hook `copy-entry-to-today` per entry. |

### Assumptions (with impact if wrong)

| # | Assumption | Impact if wrong |
| --- | --- | --- |
| A1 | The shared feedback area keeps the existing test hooks `copy-day-status` (`role="status"`) and `copy-day-error` (`role="alert"`), while the day-level button and its `copy-day-to-today` hook are removed. | Renaming the feedback hooks would change the UI contract and e2e selectors only. |
| A2 | Busy state is view-wide: while one single-entry copy is running, all per-entry copy buttons are disabled; after completion/error they are re-enabled if the view is still mounted. Sequential clicks after completion append duplicates again. | Disabling only the clicked button could allow concurrent interleaved copies; tests and busy semantics would change. |
| A3 | Feedback is cleared at the start of the next copy attempt; success clears the error, failure clears the status. No auto-dismiss or toast is introduced. | Auto-dismiss would require timers and revised test timing. |
| A4 | The per-entry button order in an entry's action group is: copy, edit, delete. | Only visual/order assertions would change; behavior is unaffected. |
| A5 | A copy click never re-renders or changes the viewed past-day entry list; only the shared status/error area changes. Today reflects the new entry on next navigation/refresh. | Refreshing the past day or navigating to Today would be a UX change. |
| A6 | Copied entries are new independent rows; edits/deletes on today's copy never affect the source entry, and later source edits do not change already copied entries. | References/synchronization would require schema changes. |
| A7 | The source day's snapshot and goal offset are not copied; today's budget uses the current profile and goal offset refreshed by `ensureDayForEntry`. | Copying historical budgets into today would require explicit snapshot override behavior. |
| A8 | No schema, migration, backup-format, or service-worker strategy change is needed; copied entries are ordinary `food_entry`/`movement_entry` rows and are covered by existing backup/export/import. The existing single active tab / single PGlite connection assumption (MVP A4) still applies. | Any copy metadata or multi-tab coordination would require schema/backup/runtime changes. |
| A9 | The whole-day copy contract is removed without a compatibility alias: `copyEntriesToToday` is no longer exported and `NO_ENTRIES_TO_COPY` is no longer produced/mapped. | Any external consumer would need the old method; none exists in this repository. |

## 4. Functional Requirements

### FR-1: Past-day view exposes a per-entry copy action and removes the day-level action

- Requirement: In the past-day detail view rendered by `daily-log` boundary `day-view.js` (opened from Verlauf), every food and movement entry row renders a native copy button with visible label **„Nach heute übernehmen“**, accessible name **„<Beschreibung>“ nach heute übernehmen**, and test hook `data-testid="copy-entry-to-today"`, placed alongside **„Bearbeiten“** and **„Löschen“** in the entry's action group. The old day-level button **„Einträge in heute übernehmen“** (`copy-day-to-today`) is not rendered anywhere. The shared feedback area remains in the past-day view with `copy-day-status` (`role="status"`) and `copy-day-error` (`role="alert"`). Copy buttons appear only in the past-day detail view, work offline and independently of AI configuration, are not rendered in the Today view or History list summaries, and are disabled while a copy runs or after the view is disposed. Copying uses no native dialog or confirmation.
- Acceptance criteria (Given/When/Then):
  - Given a past day with food and movement entries and an existing profile, when the user opens that day in Verlauf, then every food and movement entry row shows a copy button labeled `Nach heute übernehmen` with the accessible name `„<Beschreibung>“ nach heute übernehmen` and `data-testid="copy-entry-to-today"`, and the old `copy-day-to-today` button is absent.
  - Given the Today view or History list summaries, when they render, then no `copy-entry-to-today` button and no `copy-day-to-today` button or `Einträge in heute übernehmen` control is present.
  - Given a past day with no entries (opened via date input or after all entries were deleted), when the day view renders, then no entry copy button is rendered and no copy operation can be triggered from that view.
  - Given a copy operation is running, when the user looks at the past-day view, then all per-entry copy buttons are disabled; after completion or error they are re-enabled if the view is still mounted.
  - Given the app is offline and AI is unconfigured, when a past day with entries is opened, then the per-entry copy buttons are enabled and usable.
  - Given the day view is destroyed while on another route, then no copy controls remain and pending async handlers do not update the removed DOM.
- Priority: Must
- Verification: Unit tests for `renderEntryList` with/without copy hook and logging; Playwright e2e for placement, labels, accessible names, absence on Today/History-list, disabled/busy states, offline availability, and destroyed-view safety; reviewer DOM/accessibility audit.

### FR-2: Copy the selected single food or movement entry into today as an appended manual entry

- Requirement: On click of a per-entry copy button, the boundary calls `dayLog.copyFoodEntryToToday(entry.id)` for a food entry or `dayLog.copyMovementEntryToToday(entry.id)` for a movement entry. The control looks up the entry by ID and source day, validates that the source date is a valid past date, and in one `local-store` transaction creates or refreshes today's day row via `ensureDayForEntry(tx, today)` (current profile snapshot and goal offset) and inserts exactly one copied row of the same kind into today using the existing parameterized insert with the source `description` and `kcal` and `source = 'manual'`. The copied row gets a new ID and timestamps from database defaults; existing today entries remain untouched; copied entries are appended, duplicates are allowed, and repeated copies append again. The source day, source entry, source snapshot, and all other entries of the source day are never modified or copied. On success the past-day view remains open, the busy state ends, and the shared status reports the copied entry by name (`„<Beschreibung>“ wurde nach heute übernommen.`). No chat messages, proposals, profile, or inference configuration are changed.
- Acceptance criteria (Given/When/Then):
  - Given past day P with food entries `[Suppe 600, Toast 150]` and movement entries `[Radfahren 250]`, and today T with existing entry `[Apfel 100]`, when the user clicks the copy button on `Suppe`, then T contains `[Apfel 100, Suppe 600]` as food and no new movement entries; the new row has a new ID, `source = 'manual'`, preserved description/kcal, and the existing today row is unchanged in content/ID.
  - Given past day P with movement entry `Radfahren 250`, when the user clicks its copy button, then today gains one movement row with description `Radfahren`, kcal `250`, `source = 'manual'`, and a new ID, while P and its other entries remain unchanged.
  - Given a source entry created by AI (`source = 'ai'`), when copied, then the new today row has `source = 'manual'` and the source row remains `source = 'ai'`.
  - Given today has no day row/entries yet, when copying one past entry, then a today day row is created with the current profile snapshot and goal offset, today's entries contain the copied row, and the source day remains unchanged.
  - Given the profile or goal offset changed after the source day was created, when copying, then today's budget/snapshot uses the current profile/goal offset and not the source day's snapshot; the source day still shows its original immutable snapshot/budget.
  - Given a successful copy, when the user clicks the same entry's copy button again after completion, then the same entry is appended a second time (duplicates allowed, no undo/deduplication).
  - Given a successful copy on the past-day view, then the view stays on that past day, the status message is `„<Beschreibung>“ wurde nach heute übernommen.`, the error area is empty, and navigating to Today shows the appended entry and recalculated metrics.
- Priority: Must
- Verification: Unit tests for `copyFoodEntryToToday`/`copyMovementEntryToToday` with PGlite covering both kinds, manual source, append/duplicates, new IDs, snapshot behavior, source immutability, and repeated calls; Playwright e2e for UI flow, status wording, navigation to Today, and reload persistence.

### FR-3: Validation, busy/double-submit protection, atomicity, German error feedback, and old contract removal

- Requirement: The control validates the source and entry before writing and rejects invalid input/state with typed errors: invalid/non-integer entry ID or missing row → existing `ENTRY_NOT_FOUND`; malformed source date → existing `INVALID_DATE`; source date after today → existing `FUTURE_DATE`; source date equal to today → existing `COPY_SOURCE_NOT_PAST`; no profile when ensuring today → existing `PROFILE_REQUIRED`. All writes to today occur in one transaction; any failure rolls back the copied row and any today snapshot/day-row creation from that attempt, leaving all tables unchanged and never partially copying. The boundary maps errors through `entryErrorMessage` to German messages in `copy-day-error` (`role="alert"`). On click the boundary sets a synchronous busy flag, clears status/error, and disables all per-entry copy buttons before awaiting; concurrent/duplicate clicks while busy are ignored. The buttons are re-enabled after completion/error when the view is not disposed. No confirmation, `window.confirm`, or undo is used. The whole-day operation `copyEntriesToToday` and its UI (`copy-day-to-today`) are removed; `NO_ENTRIES_TO_COPY` is no longer produced or mapped.
- Acceptance criteria (Given/When/Then):
  - Given a past entry with entries, if an insert or later step fails during a copy, then the transaction rolls back: today has no new row from that attempt, existing today rows remain unchanged, any new today snapshot/day row from that attempt is gone, the source day/entry is unchanged, an error alert is shown, and the copy buttons become usable again.
  - Given `copyFoodEntryToToday`/`copyMovementEntryToToday` is called with a malformed/unknown ID, a malformed date, a future date, today's date, or without a profile, then it rejects with `ENTRY_NOT_FOUND`, `INVALID_DATE`, `FUTURE_DATE`, `COPY_SOURCE_NOT_PAST`, or `PROFILE_REQUIRED` respectively, writes nothing, and the boundary renders the corresponding German message.
  - Given an error occurs during copy, then `copy-day-error` shows a German message with `role="alert"`, no unhandled rejection/`pageerror` occurs, the status is cleared, the busy state ends, and all per-entry copy buttons are re-enabled.
  - Given the user double-clicks or triggers multiple copy clicks synchronously while a copy is in progress, then only one copy executes and all copy buttons are disabled during the operation.
  - Given a copy succeeds, then `copy-day-status` shows `„<Beschreibung>“ wurde nach heute übernommen.`, `copy-day-error` is empty, and the copy buttons are re-enabled.
  - Given the repository after implementation, then `dayLog.copyEntriesToToday` is no longer exported, no `copy-day-to-today` control exists, and no production code produces `NO_ENTRIES_TO_COPY`.
- Priority: Must
- Verification: Unit tests for every error code, contract removal, transaction rollback with fault injection, no-profile path, and state checks; Playwright e2e for disabled/busy behavior, double-click single-copy result, error alert, and absence of page errors.

### FR-4: No schema change; PWA cache version and documentation update

- Requirement: The feature adds no tables, columns, constraints, migrations, backup-format fields, or new runtime modules; `SCHEMA_VERSION` remains `2`. Because existing runtime files are modified, `CACHE_VERSION` in `sw.js` is incremented from `v6` to `v7`; `PRECACHE_URLS` remains complete and unchanged because no new runtime file is added (if the implementer adds a runtime module, it must be added to `PRECACHE_URLS`). `README.md` documents the per-entry copy action and its behavior and reflects the current cache version `v7` / `smarter-eat-shell-v7`. All runtime URLs remain relative and the app continues to work under the `/smarter-eat/` subpath with no build step and no runtime dependencies.
- Acceptance criteria (Given/When/Then):
  - Given the repository after implementation, then `SCHEMA_VERSION` is still `2` and no new migration exists; an existing schema v2 database works with the per-entry copy feature.
  - Given the modified runtime files, then `sw.js` contains `const CACHE_VERSION = 'v7';` and every runtime file is listed in `PRECACHE_URLS`; after service worker activation the new app shell is cached and offline copy still works.
  - Given the app runs under `/smarter-eat/`, when using the feature, then all URLs resolve relatively and no third-party network request is made.
  - Given `README.md`, then it describes the per-entry action `Nach heute übernehmen`, says one entry is copied to today as a manual appended entry, and no longer describes a day-level `Einträge in heute übernehmen` whole-day copy action.
- Priority: Must
- Verification: Static repository assertions in e2e (precache list/version/README), offline PWA test, compatibility/subpath tests, and reviewer documentation check.

## 5. Non-Functional Requirements

### NFR-1: Security and privacy
- Requirement: The feature performs no network requests and never reads, logs, renders, or exports the API token beyond existing behavior. All new UI text and accessible labels are created with `textContent`/DOM nodes and attributes only (no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, or `console.*`). All SQL is static and uses `$1..$n` parameters; no entry description, kcal, ID, or date is interpolated into SQL. CSP in `index.html` is unchanged and no literal external URLs are added to source.
- Measurable acceptance criteria: ESLint passes with existing unsafe-DOM/eval rules; source diff contains only static parameterized SQL and reuses existing parameterized insert/select statements; Playwright network log shows no third-party or new external requests during copy; token remains absent from DOM/storage/cache/console after copy; reviewer confirms no token access in the new control path.
- Verification method: Unit SQL/parameter tests, Playwright security/network assertions, ESLint, reviewer code audit.

### NFR-2: Reliability and data integrity
- Requirement: Copying one entry is atomic in one `local-store` transaction, never mutates the source day/entry or existing today entries, refreshes today's snapshot through the existing profile-based path, and leaves all data unchanged on validation/transaction failure. Source-day immutable snapshots remain unchanged. Errors are typed and mapped to German messages without unhandled rejections.
- Measurable acceptance criteria: Forced failure during copy leaves today's entry rows, today's day row, source day rows/snapshot, profile, chat, and config unchanged (row counts/content compared); validation error matrix writes nothing; successful copy persists across reload; no `pageerror` in normal/error flows; source-day snapshot/budget and entry list identical before and after copy.
- Verification method: Unit PGlite transaction/rollback/snapshot tests; Playwright reload and negative-flow diagnostics; reviewer audit of transaction boundaries and SQL.

### NFR-3: Accessibility and German UX
- Requirement: Each per-entry copy control is a native keyboard-operable button with visible focus and an accessible German name that includes the entry description; the shared status element has `role="status"` for success and the shared error element has `role="alert"` for failures. All labels/messages are German. The disabled state is conveyed natively via `disabled`. There is no automatic focus jump and no horizontal overflow at 360px width. Repeated copy buttons remain distinguishable for screen reader users via their per-entry accessible names.
- Measurable acceptance criteria: Axe scan on the past-day view with per-entry copy actions reports no serious/critical violations; keyboard-only user can Tab to and activate a per-entry copy button; status/alert roles are correct; German labels (`Nach heute übernehmen`, `„<Beschreibung>“ nach heute übernehmen`, success/error texts) are asserted; 360px viewport has no horizontal overflow with long labels/descriptions; focus-visible styling applies.
- Verification method: Playwright + `@axe-core/playwright`, keyboard/focus/viewport tests, reviewer accessibility audit.

### NFR-4: Offline PWA, subpath, and compatibility
- Requirement: Per-entry copying works entirely offline after service worker activation, under root and `/smarter-eat/` subpaths, in the supported modern browsers, with no production build or runtime dependency. Service worker cache version is bumped and the precache list covers all runtime files.
- Measurable acceptance criteria: Offline e2e copy succeeds and persists after reload; `PRECACHE_URLS` equals runtime files; new cache name is `smarter-eat-shell-v7`; subpath tests pass; `package.json` has no production dependencies or build script.
- Verification method: Playwright offline/PWA and compatibility specs; static precache/version checks; reviewer audit.

### NFR-5: Performance and responsiveness
- Requirement: The copy operation is asynchronous and does not block UI rendering; it uses a single transaction with one lookup, one snapshot ensure/refresh, and one parameterized insert (no per-entry copying loop, network, or inference calls) and completes promptly for representative local data. The busy state prevents duplicate concurrent submissions without freezing the view.
- Measurable acceptance criteria: With a seeded past day containing representative food and movement entries and existing today entries, clicking a per-entry copy button shows the success status within 1 second in the Playwright environment; the clicked button and other copy buttons are disabled while busy and re-enabled after completion; no synchronous long-running loops in boundary code.
- Verification method: Playwright timing assertions; unit test for single-entry copy; reviewer inspection of async handler.

### NFR-6: Maintainability, BCE placement, code reuse, and quality gates
- Requirement: Changes stay within the existing `daily-log` BC (`boundary/entry-form.js`, `boundary/day-view.js`, `control/day-log.js`), reusing existing entities, `ENTRY_SQL`, `ensureDayForEntry`, and `local-store`; no new BC, no cross-BC dependency additions, no business logic or SQL in the boundary, and no schema/migration changes. The per-entry action reuses `renderEntryList` via an optional copy handler rather than duplicating entry-row rendering. Static CSS and `sw.js`/README updates follow repository conventions. Obsolete whole-day copy code and `NO_ENTRIES_TO_COPY` mapping are removed rather than left dead. All repository quality gates pass after tester updates.
- Measurable acceptance criteria: File placement matches Section 6; boundary calls only `dayLog` copy wrappers/existing helpers; control uses own entities, existing `ENTRY_SQL`, injected `db`, and injected `profileManagement` via `ensureDayForEntry`; no new production dependency/bundler; `npm run lint`, `npm run duplication`, `npm run test:unit` (control/entity lines coverage ≥80%), `npm run test:e2e`, `npm audit --omit=dev --audit-level=high`, and `npm run check` pass.
- Verification method: Quality-gate commands, coverage/duplication reports, reviewer structural/diff audit.

## 6. BCE Architecture

### Business components overview

| BC | Status (new/extended/existing) | Responsibility | Layers used |
| --- | --- | --- | --- |
| `daily-log` | Extended | Per-entry copy action UI, shared feedback, and single-entry copy control operations; reuses existing day/entry entities and SQL/transaction infrastructure. | Boundary, Control, Entity (entities unchanged/reused) |
| `profile` | Existing | Supplies the current profile/snapshot used when refreshing today's day row. | Boundary, Control, Entity |
| `local-store` | Existing | Provides PGlite adapter, transaction routing, migrations, and `SCHEMA_VERSION`; no change. | Boundary only |
| `app-shell` | Existing | Routes between Today/History/Profile/Settings and injects `dayLog`; no production change required. | Boundary only |
| `history-view` | Existing (inside `daily-log`) | Lists past days and mounts `day-view` for a selected past date; no production change required. | Boundary |
| `chat-nutrition` | Existing | Unchanged; copied entries are ordinary daily-log rows and do not interact with chat/proposals. | Boundary, Control, Entity |
| `data-backup` | Existing | Unchanged; copied entries are normal food/movement rows included in existing export/import. | Boundary, Control, Entity |

Dependency rules: `day-view` (boundary) calls only the `dayLog` control passed by `app-shell` and existing `entry-form` helpers. `copyFoodEntryToToday`/`copyMovementEntryToToday` (control) use their own entities/SQL and the injected `db`, plus the existing injected `profileManagement` via `ensureDayForEntry`; they introduce no dependency on other domain BCs. `history-view`/`app-shell`/`today-view` need no code changes.

### `daily-log` (extended)

- **Boundary** — `day-view.js`:
  - Keeps the shared copy feedback section (class `.day-copy-action`) with:
    - status `<p data-testid="copy-day-status" role="status">`;
    - error `<p class="error" data-testid="copy-day-error" role="alert">`.
  - Removes the day-level button creation (`Einträge in heute übernehmen`, `data-testid="copy-day-to-today"`), its click listener, `handleCopy`, and the day-level `updateCopyAction(day)` logic.
  - Adds a view-local `copyBusy` state (already present) and an `updateCopyButtons()` helper that disables/enables all per-entry copy buttons in the day view based on `disposed || copyBusy`.
  - Adds `handleCopyEntry(type, entry)`:
    - guards `disposed`/`copyBusy`; clears status/error; sets `copyBusy = true`; disables all copy buttons synchronously before awaiting;
    - calls `await dayLog.copyFoodEntryToToday(entry.id)` or `await dayLog.copyMovementEntryToToday(entry.id)` based on `type`;
    - on success (if not disposed): sets `copyBusy = false`, updates buttons, writes German status using `result.copiedEntry.description` (`„<Beschreibung>“ wurde nach heute übernommen.`), clears error, and leaves the past-day view and its entries unchanged;
    - on error (if not disposed): sets `copyBusy = false`, updates buttons, clears status, and writes `entryErrorMessage(error)` into `copy-day-error`;
    - never navigates to Today, never calls AI/network, never uses dialogs.
  - Passes `copyTestId: 'copy-entry-to-today'` and `onCopy: handleCopyEntry` to `renderEntryList` for both food and movement lists in `renderDay`.
  - On `destroy()`: sets disposed flag, calls `updateCopyButtons()`, existing cleanup continues; async completion checks `disposed` before DOM updates.
  - Existing load/edit/delete/add behavior in `day-view.js` remains unchanged.
- **Boundary** — `entry-form.js`:
  - Extends `renderEntryList` options with `copyTestId = 'entry-copy'` and `onCopy = null`.
  - When `typeof onCopy === 'function'`, renders a native button in each entry's `.entry-actions` (before `Bearbeiten`/`Löschen`):
    - `type="button"`, text `Nach heute übernehmen`, `data-testid` set to `copyTestId`;
    - `aria-label` = `„${entry.description}“ nach heute übernehmen`;
    - click listener calls `onCopy(type, entry)`.
  - When `onCopy` is not provided (Today view and any other caller), no copy button is rendered; existing entry rendering remains unchanged.
  - Extends/retains `ERROR_MESSAGES`: keeps `COPY_SOURCE_NOT_PAST`; removes the now-unused `NO_ENTRIES_TO_COPY`; existing `ENTRY_NOT_FOUND`, `INVALID_DATE`, `FUTURE_DATE`, `PROFILE_REQUIRED`, and fallback remain.
- **Control** — `day-log.js`:
  - Removes the whole-day `COPY_SQL` constants and `copyEntriesToToday(sourceDateKey)` method/export.
  - Reuses existing static parameterized `ENTRY_SQL[kind].selectWithDay` and `ENTRY_SQL[kind].insert` (no new SQL constants or string interpolation).
  - Adds internal `copyEntry(kind, id)` and public wrappers:
    - `copyFoodEntryToToday(id)` → `copyEntry('food', id)`;
    - `copyMovementEntryToToday(id)` → `copyEntry('movement', id)`.
  - `copyEntry(kind, id)` flow:
    1. Parse/validate the entry ID with existing `parseEntryId(id)`; invalid/non-safe integer → `ENTRY_NOT_FOUND`.
    2. In one `db.transaction(async (tx) => { ... })`:
       - load the source row with `tx.one(queries.selectWithDay, [entryId])`; if missing → `ENTRY_NOT_FOUND`;
       - validate `existing.day_date` via existing `validateDateKey(...)`; malformed → `INVALID_DATE`; future → `FUTURE_DATE`; if `isToday` → throw `COPY_SOURCE_NOT_PAST`;
       - ensure/refresh today via `ensureDayForEntry(tx, today)` (creates today if missing, refreshes snapshot from current profile, throws `PROFILE_REQUIRED` if no profile);
       - insert one copied row with existing `queries.insert` and parameters `[todayRow.id, existing.description, existing.kcal, 'manual']` (database defaults create new ID/timestamps);
       - load and return today's updated `Day` via `loadDayByDate(tx, today)` together with the copied entity and metadata.
    3. Any thrown error aborts/rolls back the transaction; source rows are never written; no partial copies remain.
  - Exports `copyFoodEntryToToday` and `copyMovementEntryToToday` from the returned control object; `copyEntriesToToday` is not exported.
- **Entities** — unchanged:
  - `Day` (`hasEntries()`, date validation, snapshot/budget calculations), `FoodEntry`, `MovementEntry` remain as-is and are reused via `loadDayByDate`/`fromRow`; no entity formula or invariant change.
- **Dependencies / allowed calls**:
  - boundary → own control (`dayLog.copyFoodEntryToToday` / `dayLog.copyMovementEntryToToday`) and existing `entry-form.js` helpers/error mapper;
  - control → own entities/helpers, existing `ENTRY_SQL`, injected `db`, injected `profileManagement` (through existing `ensureDayForEntry`);
  - entities → no new imports or dependencies;
  - no other BC imports `day-view` or calls the copy operations directly.
- **File placement**:
  - Changed: `src/smarter-eat/daily-log/control/day-log.js`
  - Changed: `src/smarter-eat/daily-log/boundary/day-view.js`
  - Changed: `src/smarter-eat/daily-log/boundary/entry-form.js`
  - Changed (styling): `styles/app.css`
  - Changed (repository/PWA docs): `sw.js`, `README.md`
  - No new files, no changes under `tests/**`, no migrations.

### Cross-component flows and contracts

1. **Open past day**: Verlauf (`history-view`) → `dayLog.getDay(dateKey)` → `mountDayView` renders the past day; `renderEntryList` receives `onCopy`/`copyTestId` and adds a copy button to each food and movement entry row. Today view calls `renderEntryList` without `onCopy` and therefore has no copy buttons.
2. **Copy flow**: user clicks a row's `copy-entry-to-today` button → `day-view` busy/disable all copy buttons → `dayLog.copyFoodEntryToToday(entry.id)` or `copyMovementEntryToToday(entry.id)` → one transaction: load/validate source entry (past only), ensure/refresh today snapshot from current profile, insert one manual copy, return result → boundary shows German status naming the entry; source day and its entry list untouched.
3. **Viewing result**: user navigates to Heute → `today-view` loads today through existing `getToday()` and renders the appended entry, recalculated intake/movement/budget/traffic light; the past day still shows its original entries and immutable snapshot.
4. **Error flow**: validation/transaction failure rejects typed error → transaction rolls back → boundary shows mapped German alert in `copy-day-error`, re-enables all copy buttons, keeps view usable; no partial data.
5. **PWA flow**: modified runtime files trigger service worker cache `v7` install; after activation offline per-entry copy still works from local PGlite.

## 7. Data and Interface Contracts

### 7.1 Control contract (`daily-log/control/day-log.js`)

```text
createDayLog({ db, profileManagement, now }) -> dayLog
dayLog.copyFoodEntryToToday(entryId: number|string): Promise<EntryCopyResult>
dayLog.copyMovementEntryToToday(entryId: number|string): Promise<EntryCopyResult>

EntryCopyResult = {
  sourceDateKey: string,        // validated source day YYYY-MM-DD
  targetDateKey: string,        // current local today YYYY-MM-DD
  kind: 'food' | 'movement',
  copiedEntry: FoodEntry | MovementEntry, // new row in today, source 'manual'
  day: Day                      // today's day after copy (snapshot + appended entry)
}
```

Removed contract: `dayLog.copyEntriesToToday` is no longer exported. No compatibility alias is provided (Clarification Q2, Assumption A9).

### 7.2 Validation rules and typed errors

| Condition | Error code | German boundary message |
| --- | --- | --- |
| Entry ID malformed / not a safe integer / row missing | `ENTRY_NOT_FOUND` (existing) | `Der Eintrag wurde nicht gefunden.` |
| Source day date malformed / not a real calendar date | `INVALID_DATE` (existing) | `Bitte wähle ein gültiges Datum.` |
| Source date after today | `FUTURE_DATE` (existing) | `Zukünftige Tage können nicht bearbeitet werden.` |
| Source date equals today | `COPY_SOURCE_NOT_PAST` (existing) | `Nur Einträge vergangener Tage können nach heute übernommen werden.` |
| No profile when ensuring today | `PROFILE_REQUIRED` (existing) | `Bitte lege zuerst dein Profil an.` |
| Any transaction/DB failure | original error → generic boundary fallback | `Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.` |

`NO_ENTRIES_TO_COPY` is no longer produced by any control operation and is removed from the boundary error map.

### 7.3 Data and SQL contract

No new SQL strings are required; the control reuses existing static parameterized statements from `ENTRY_SQL`:

```sql
-- lookup source entry and its day date (existing ENTRY_SQL.food/movement.selectWithDay)
SELECT f.*, d.day_date AS day_date
FROM food_entry f JOIN day d ON d.id = f.day_id
WHERE f.id = $1;

-- insert one copy into today (existing ENTRY_SQL.food/movement.insert)
INSERT INTO food_entry (day_id, description, kcal, source)
VALUES ($1, $2, $3, $4)
RETURNING *;
```

Insert parameters: `[$todayDayId, existing.description, existing.kcal, 'manual']`. Existing defaults supply new `id`, `created_at`, `updated_at`. The source row is read only; no source row is updated/deleted. Today's day row is refreshed/created through existing `ensureDayForEntry(tx, today)` before inserting. No schema columns/tables/constraints change; `SCHEMA_VERSION` remains `2`.

### 7.4 Data effects matrix

| Data | After successful single-entry copy |
| --- | --- |
| Source `day` row/snapshot/goal offset/timestamps | **Unchanged** |
| Source selected `food_entry` / `movement_entry` row | **Unchanged** (ID, description, kcal, source, timestamps) |
| Other entries of the source day | **Unchanged and not copied** |
| Today `day` row | **Created if absent or updated** via `refreshTodaySnapshot` with current profile and goal offset |
| Today existing `food_entry` / `movement_entry` rows | **Unchanged** (preserved) |
| Copied entry | **One new row** in today: new ID/timestamps, same description/kcal/kind as source, `source = 'manual'`, appended |
| `profile`, `inference_config`, `chat_message`, `chat_turn`, `food_proposal`, `proposal_item` | **Unchanged** |
| `schema_migration` | **Unchanged** (no new migration) |

### 7.5 UI contract (`entry-form.js`, `day-view.js`)

- Per-entry placement: inside each `.entry-item` of `past-food-list` / `past-movement-list` in the past-day detail view, within `.entry-actions` next to `Bearbeiten`/`Löschen` (order: copy, edit, delete).
- Per-entry button: label `Nach heute übernehmen`, `type="button"`, `data-testid="copy-entry-to-today"`, `aria-label="„<Beschreibung>“ nach heute übernehmen"`, disabled while busy/disposed. Not rendered on Today or History list summaries.
- Removed: day-level button `Einträge in heute übernehmen` (`data-testid="copy-day-to-today"`) is not rendered anywhere.
- Shared feedback: `data-testid="copy-day-status"` with `role="status"`; success text `„<Beschreibung>“ wurde nach heute übernommen.` using the copied entry description from the control result. `data-testid="copy-day-error"` with `role="alert"`; mapped German message from `entryErrorMessage`.
- Busy/feedback rules: status and error are cleared at the start of each copy attempt; success clears error; failure clears status; all per-entry copy buttons are disabled during the operation and re-enabled after completion/error when mounted.
- No confirmation dialog, no undo control, no automatic route change; the past-day entry list is not re-rendered on copy.
- Styling: keep shared feedback styling (`.day-copy-action`, `.day-copy-status`, `.day-copy-action .error`); remove obsolete `.day-copy-action button` rule if no longer used; ensure the longer per-entry button label wraps and does not cause horizontal overflow at 360px (entry actions already wrap; allow action buttons to wrap/shrink safely); focus-visible behavior inherited from existing `button:focus-visible`; all user-visible text German.

### 7.6 Service worker and repository contract

- `sw.js`: `CACHE_VERSION` changes from `'v6'` to `'v7'` (`CACHE_NAME` derives to `smarter-eat-shell-v7`). `PRECACHE_URLS` stays complete; since the design modifies only existing runtime files, no new URL entry is required. If any new runtime file is introduced, it must be added to `PRECACHE_URLS`.
- `README.md`: replace the whole-day copy bullet with the per-entry `Nach heute übernehmen` action, manual source, append/duplicate behavior, source snapshot preservation, and current-profile budget; update the cache-version example/current version from `v6`/`smarter-eat-shell-v6` to `v7`/`smarter-eat-shell-v7`.
- No schema migration; no production dependencies/build config changes. Old whole-day copy contract is removed from production code and documentation.

## 8. Implementation Plan

Ownership: **implementer owns production files and production configuration only** and must not modify any file under `tests/**` or `docs/handoffs/**`. **Tester owns `tests/**` only** and must not modify production files.

Ordered production changes:

1. **Control layer — `src/smarter-eat/daily-log/control/day-log.js`**
   - Remove `COPY_SQL` and `copyEntriesToToday` method/export.
   - Add internal `copyEntry(kind, id)` and public `copyFoodEntryToToday(id)` / `copyMovementEntryToToday(id)` per Section 6/7: ID parse/lookup (`ENTRY_NOT_FOUND`), source date validation (`INVALID_DATE`, `FUTURE_DATE`, `COPY_SOURCE_NOT_PAST`), transaction with `ensureDayForEntry(tx, today)` (`PROFILE_REQUIRED`), single parameterized insert with `source = 'manual'`, reload today `Day`, return `EntryCopyResult`.
   - Keep existing APIs/SQL behavior unchanged.

2. **Boundary entry list/error map — `src/smarter-eat/daily-log/boundary/entry-form.js`**
   - Extend `renderEntryList` with optional `copyTestId`/`onCopy` to render the per-entry native button with visible label, per-entry `aria-label`, test hook, and click delegation when `onCopy` is supplied; no button when omitted.
   - Remove `NO_ENTRIES_TO_COPY` message; keep `COPY_SOURCE_NOT_PAST` and existing error mappings.

3. **Boundary UI — `src/smarter-eat/daily-log/boundary/day-view.js`**
   - Remove day-level copy button, click listener, `handleCopy`, and `updateCopyAction` day-level disabling.
   - Keep shared status/error feedback elements (`copy-day-status`, `copy-day-error`).
   - Add `handleCopyEntry(type, entry)` using `copyFoodEntryToToday`/`copyMovementEntryToToday`, synchronous busy guard disabling all copy buttons, success status naming `result.copiedEntry.description`, mapped German error handling, and disposal guards.
   - Pass `copyTestId: 'copy-entry-to-today'` and `onCopy: handleCopyEntry` to both `renderEntryList` calls for past-day lists; keep Today view unchanged (no copy handler).
   - Keep past-day editing/adding and snapshot behavior unchanged; no navigation on success.

4. **Styling — `styles/app.css`**
   - Remove obsolete `.day-copy-action button` rule if unused; keep shared feedback styling; adjust entry action buttons to allow the longer label to wrap without overflow at 360px.

5. **PWA and documentation — `sw.js`, `README.md`**
   - Bump `CACHE_VERSION` from `'v6'` to `'v7'`; verify `PRECACHE_URLS` remains complete (no new runtime file).
   - Update `README.md` feature/architecture/cache notes for per-entry copy and remove whole-day copy wording.

6. **Verification by implementer**
   - Do not edit tests; run lint/duplication as applicable. Tester updates/removes old copy tests and version-pinned assertions and adds new coverage.

Likely production files (changed/new):
- Changed: `src/smarter-eat/daily-log/control/day-log.js`, `src/smarter-eat/daily-log/boundary/day-view.js`, `src/smarter-eat/daily-log/boundary/entry-form.js`, `styles/app.css`, `sw.js`, `README.md`
- New: none
- Do not modify: `tests/**`, `docs/handoffs/**`, `src/smarter-eat/local-store/**`, migrations, `index.html`, CSP, `app-shell.js`, `today-view.js` (no change needed), `history-view.js` (no change needed).

## 9. Test Plan and Traceability

Ownership: **tester owns `tests/**` only**; tester must not modify production files or handoffs. Tests must be deterministic (use the existing fixed-clock helpers), isolated (fresh Playwright context per test), and traceable by requirement IDs. Tester must not weaken assertions to accommodate removed production behavior; obsolete whole-day tests are removed/replaced.

### 9.1 Existing tests requiring tester updates/removal

- `tests/e2e/copy-previous-log-entries.spec.js` — tests the removed day-level button/`copyEntriesToToday` contract and its request-time harness markers; remove this spec and add `tests/e2e/copy-single-log-entry.spec.js` covering the single-entry feature (or fully rewrite it).
- `tests/unit/daily-log/day-log.test.js` — remove/replace the `copyEntriesToToday` describe block with `copyFoodEntryToToday`/`copyMovementEntryToToday` coverage; remove assertions for whole-day counts/`COPY_SQL`; assert `copyEntriesToToday` is absent.
- `tests/unit/daily-log/entry-form.test.js` — update error-mapping expectations (remove `NO_ENTRIES_TO_COPY`; keep `COPY_SOURCE_NOT_PAST`/`ENTRY_NOT_FOUND`/fallback) and add `renderEntryList` copy-hook tests.
- Version-pinned cache assertions must change from `v6` to `v7`:
  - `tests/e2e/data-import-export.spec.js` (`const CACHE_VERSION = 'v6';` → `'v7'`);
  - `tests/e2e/meal-photo-capture.spec.js` (v6 static/cache-name/current README assertions → v7);
  - new/rewritten copy spec (v7 and `smarter-eat-shell-v7`).
- `tests/e2e/offline-pwa.spec.js` uses generic `v\d+` and precache completeness; it must continue to pass with `v7` and unchanged `PRECACHE_URLS`.
- Existing `history-snapshots.spec.js`, `today-view.spec.js`, `accessibility.spec.js`, `security.spec.js`, `data-integrity.spec.js`, `performance.spec.js`, `compatibility.spec.js` must remain green; tester adds assertions/coverage for the new action.

### 9.2 Required scenarios (happy, negative, boundary, regression)

**Unit — copy control (`tests/unit/daily-log/day-log.test.js`):**
- Happy path food: past day with multiple food/movement entries, existing today entry → `copyFoodEntryToToday(foodId)` creates exactly one new today food row with same description/kcal, `source = 'manual'`, new ID, `dayId` = today's day; result fields (`sourceDateKey`, `targetDateKey`, `kind`, `copiedEntry`, `day`); existing today rows preserved; other past entries not copied; source day/entry/snapshot unchanged.
- Happy path movement: same for `copyMovementEntryToToday(movementId)`.
- Source entry with `source = 'ai'` is copied as `manual`; original stays `ai`.
- Today absent before copy: creates today day row with current profile snapshot/goal offset; profile/goal changed after source snapshot → today uses current profile, source snapshot unchanged.
- Repeated sequential calls append duplicates again for the same entry; exact duplicate description/kcal allowed.
- Midnight/now injection: target date is current local date from injected `now`; copying an entry from the previous day works; an entry whose day becomes today is rejected with `COPY_SOURCE_NOT_PAST`.
- Error matrix: non-integer/unknown ID (`ENTRY_NOT_FOUND`), malformed source date (`INVALID_DATE`), future source (`FUTURE_DATE`), source today (`COPY_SOURCE_NOT_PAST`), missing profile (`PROFILE_REQUIRED`); assert no rows changed in each case.
- Transaction rollback: inject/force failure after ensure before/after insert → today row, today day row/snapshot, source, and existing data unchanged; no partial copies.
- Contract/SQL: `dayLog.copyEntriesToToday` is undefined; copy inserts use existing static parameterized SQL with literal `'manual'` parameter; no interpolated values.

**Unit — entry list/error map (`tests/unit/daily-log/entry-form.test.js`):**
- `renderEntryList` without `onCopy` renders no copy button (Today-view behavior).
- `renderEntryList` with `copyTestId`/`onCopy` renders per-entry buttons for food and movement with text `Nach heute übernehmen`, `data-testid`, per-entry `aria-label`, and click callback `(type, entry)`.
- Error mapping: `COPY_SOURCE_NOT_PAST` → German message; `ENTRY_NOT_FOUND`; fallback; `NO_ENTRIES_TO_COPY` no longer mapped as a copy error (or verified absent from map).

**Playwright e2e (`tests/e2e/copy-single-log-entry.spec.js`, new/replacement):**
- Placement: open a past day in Verlauf with food + movement entries → each row has `copy-entry-to-today` with visible label `Nach heute übernehmen` and accessible name `„<Beschreibung>“ nach heute übernehmen`; old `copy-day-to-today`/`Einträge in heute übernehmen` absent everywhere; Today view has no `copy-entry-to-today`; History list has no per-entry copy controls.
- Happy path food: seed past day with `[Suppe 600, Toast 150]` and movement `[Radfahren 250]`, seed existing today `[Apfel 100]`; click copy on `Suppe` → status `„Suppe“ wurde nach heute übernommen.`; remain on past day; navigate Today → food contains `[Apfel 100, Suppe 600]` (copied `Manuell`), no new movement, metrics recalculated; source past day still shows both food and movement unchanged.
- Happy path movement: copy `Radfahren` → today movement appended `Manuell`; status names `Radfahren`.
- AI entries: past day containing `KI` entry copied to today displays `Manuell` in Today.
- Snapshot behavior: create past day with old profile snapshot, change profile/goal on Profil, copy a single entry → Today uses current profile/goal budget; past day still shows original budget/snapshot.
- Empty source: select an empty past date via date input (or delete all past entries) → no copy buttons; no DB changes/status/error.
- Duplicates: click the same entry's copy button twice sequentially → two copies appended; rapid double-click while busy results in a single copy; all copy buttons disabled while busy and re-enabled afterwards.
- Error/negative: force a failure path via test-only request-time harness/stub (matching the new control method markers) → German alert in `copy-day-error` with `role="alert"`, no `pageerror`, no partial today entries, buttons re-enabled; no status left.
- Persistence: after successful copy, reload app and navigate Today → copied entry persists; reload History → source unchanged.
- Offline: with service worker active and browser offline, per-entry copy works, survives reload, no third-party requests.
- Destroyed-view safety: navigate away while copy is pending or after disposal → controls gone, no async DOM errors/updates.
- Security: no new network requests; token absent from DOM/storage/cache/console; CSP unchanged; source uses static parameterized SQL; no `innerHTML`/unsafe DOM; README/cache/schema static assertions (`v7`, `smarter-eat-shell-v7`, complete precache, schema v2, no `copyEntriesToToday`/`copy-day-to-today`, README mentions `Nach heute übernehmen`).
- Accessibility: axe scan on past-day view with per-entry copy actions (no serious/critical); keyboard Tab/Enter activates a per-entry copy; per-entry accessible names distinct; status/alert roles; disabled state exposed natively; 360px no horizontal overflow.
- Performance: click-to-status within 1 second for representative past day; UI remains responsive.

**Regression / data integrity:**
- Existing profile/history/today/chat/data-backup flows unaffected; backup export/import includes copied rows as ordinary entries; no schema migration; cache version `v7`; precache completeness; Today view has no copy buttons; History list row click still only opens day.

### 9.3 Traceability matrix

| Requirement | Planned tests (files/cases) |
| --- | --- |
| FR-1 | `entry-form.test.js` renderEntryList copy hook/no-hook; `copy-single-log-entry.spec.js` placement/labels/aria/absence-on-Today/History-list/empty/busy/offline/destroy; `accessibility.spec.js`/new axe assertions; reviewer |
| FR-2 | `day-log.test.js` food/movement single copy/manual source/append/duplicates/new IDs/snapshot/repeat/source immutability; `copy-single-log-entry.spec.js` UI flow/status naming/Today metrics/persistence |
| FR-3 | `day-log.test.js` validation error matrix/rollback/no-profile/contract removal/parameterized SQL; `copy-single-log-entry.spec.js` double-click/error alert/disabled busy/contract absence; diagnostics no `pageerror` |
| FR-4 | `copy-single-log-entry.spec.js` offline/subpath/no-network/README/static cache v7/schema v2/precache; `offline-pwa.spec.js`, `data-import-export.spec.js`, `meal-photo-capture.spec.js` version updates |
| NFR-1 | `security.spec.js` + new copy security/network/token assertions; reviewer audit; ESLint |
| NFR-2 | `day-log.test.js` transactional rollback/source immutability/snapshot; `copy-single-log-entry.spec.js` reload and failure paths |
| NFR-3 | `accessibility.spec.js`/new axe, keyboard, roles, 360px, German label and per-entry aria-label assertions |
| NFR-4 | `offline-pwa.spec.js`, `compatibility.spec.js`, `copy-single-log-entry.spec.js` offline/subpath; static precache/version checks |
| NFR-5 | `copy-single-log-entry.spec.js` timing/responsiveness; `day-log.test.js` single-entry copy; reviewer async inspection |
| NFR-6 | `npm run check` (`lint`, `duplication`, `test:unit`, `test:e2e`, `audit`); coverage report ≥80%; reviewer BCE/SQL/file-placement/reuse audit |

## 10. Quality Gates and Verification

Repository instructions (`AGENT.md`, `README.md`) require BCE structure, CI/CD with code-quality checks and automated tests, and prepared statements for all database access. Concrete gates:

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
- Functional verification: Section 9 covers FR-1…FR-4 with happy, negative, boundary (empty day, missing entry, today/future/invalid sources, missing profile, duplicates, rollback, destroyed view), and regression scenarios.
- Non-functional verification: security/privacy (NFR-1), atomicity/snapshot integrity (NFR-2), accessibility/German/360px (NFR-3), offline/subpath/precache/cache version (NFR-4), performance (NFR-5), BCE/lint/duplication/coverage/audit/reuse (NFR-6).
- Static/manual verification: reviewer confirms boundary calls only `dayLog.copyFoodEntryToToday`/`copyMovementEntryToToday`/existing helpers; entry-form reuses `renderEntryList` hook and no copy button without `onCopy`; control uses existing static parameterized SQL and existing transaction/profile path; `copyEntriesToToday`/`COPY_SQL`/`NO_ENTRIES_TO_COPY` removed; no schema/migration change, `SCHEMA_VERSION` remains `2`, `CACHE_VERSION` is `v7`; no `tests/**` edits by implementer; no `innerHTML`/`eval`/literal external URLs; README updated.
- Test-owner notes: tester removes/replaces `copy-previous-log-entries.spec.js` and old `copyEntriesToToday` unit tests, adds `copy-single-log-entry.spec.js`, and updates version-pinned assertions in `data-import-export.spec.js`, `meal-photo-capture.spec.js`, and any new copy spec to `v7` without editing production code.

## 11. Risks, Edge Cases, and Rollout/Rollback

Risks and mitigations:
- **Breaking removal of whole-day copy**: existing users lose the day-level button and `copyEntriesToToday` API; clarification Q2 explicitly requires complete removal. Tests/documentation referencing the old action must be removed/updated. Copied data remains ordinary rows, so no data migration is needed.
- **Duplicate entries by design**: repeated sequential clicks append duplicates (clarification Q4/A2); busy guard prevents concurrent double submission by disabling all per-entry copy buttons. Status names the entry; no undo per scope. Users can delete individual today entries with existing controls.
- **Per-entry button discoverability/accessibility**: multiple buttons share the visible label `Nach heute übernehmen`; each has a unique `aria-label` with the entry description. Repeated test hooks are scoped by the containing entry item (`li.entry-item[data-entry-id]`), not assumed globally unique.
- **Missing/stale entry**: if the entry ID is invalid or missing, control rejects with `ENTRY_NOT_FOUND`, writes nothing, boundary shows German alert and re-enables buttons.
- **Today/future/invalid source**: UI renders copy controls only in past-day views, and control independently rejects today/future/invalid dates via `COPY_SOURCE_NOT_PAST`/`FUTURE_DATE`/`INVALID_DATE`; no writes occur.
- **Snapshot drift**: Today's snapshot refreshes from current profile on copy, changing today's budget if profile was edited; source day snapshot stays immutable. This is intentional and tested.
- **Transaction failure**: All-or-nothing rollback prevents partial copies and leaves existing today entries/snapshot unchanged; error shown in German alert, buttons re-enabled.
- **Midnight rollover**: Target date is resolved from `now()` at click time; copying from the previously current day after rollover targets the new current day while the source remains a past day. Copying an entry that is now today is rejected. Clock injection tests cover this.
- **Descriptions with special/long characters**: all description text and aria-labels are set via `textContent`/`setAttribute` (no HTML parsing); status message and label handle Unicode/German quotes safely; CSS wrapping prevents overflow at 360px.
- **Cache version discipline**: Missing `CACHE_VERSION` bump would serve stale UI due cache-first service worker; tests assert `v7` and precache completeness. If any new runtime module is added instead of using existing files, it must be added to `PRECACHE_URLS`.
- **Single-tab assumption**: A copy in one tab is not broadcast to another open tab; existing MVP A4 remains.
- **No schema change**: Old/new static deployments remain schema v2-compatible; copied entries are ordinary manual rows and work with existing export/import and history views.
- **Old test harness coupling**: previous e2e harness patched `copyEntriesToToday` markers; its removal means the tester must rewrite/stub against the new single-entry method markers or use a new deterministic harness. No production test hooks are added.

Rollout/rollback:
- Static deployment via existing GitHub Pages workflow after `npm run check`; no backend or schema migration. Users receive the new service worker cache `v7` on next update.
- Rollback is redeploying the previous static commit. Copied entries are normal `food_entry`/`movement_entry` rows with `source = 'manual'`, so prior versions continue to display/edit/delete them; no data cleanup is needed. No feature flags.

## 12. Open Questions

None

## 13. Handoff Checklist

- [x] Implementer knows production-only scope and will not modify tests.
- [x] Tester knows test-only scope and will not modify production.
- [x] Every FR and NFR has objective acceptance criteria and a verification method.
- [x] Reviewer can verify each requirement from the design and test evidence.
