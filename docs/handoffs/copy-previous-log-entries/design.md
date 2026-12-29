# Einträge vergangener Tage nach heute übernehmen — Design Handoff

## 1. Summary

This change adds a copy action to the existing past-day detail view in **Verlauf** (`mountDayView`), placed next to the day's food and movement entries. The button **„Einträge in heute übernehmen“** copies all food and movement entries of the currently viewed past day into **today's** log.

- Copied entries preserve each source entry's `description` and `kcal` and are inserted as new rows with `source = 'manual'`, new IDs and new timestamps.
- Today's existing entries are preserved; copied entries are appended and duplicates are allowed.
- The source day and its immutable snapshot are not modified. Today's snapshot is refreshed from the current profile through the existing `ensureDayForEntry`/`refreshTodaySnapshot` path; the source day's snapshot/budget is never copied.
- Copying is immediate (no confirmation, no undo), runs in one PGlite transaction, and prevents concurrent double submission with a busy guard and disabled button. A German status message reports the copied count.
- No schema migration is required (schema stays v2). No new runtime modules are required; modified runtime files require bumping `CACHE_VERSION` in `sw.js` from `v4` to `v5`. All UI text is German and the action works offline.

## 2. Scope

### In scope

- A copy action on the past-day detail view (`daily-log` boundary `day-view.js`) next to the day's entry sections:
  - button „Einträge in heute übernehmen“ (`data-testid="copy-day-to-today"`), visible on past-day views and disabled when the viewed day has no entries or while a copy is running;
  - German status message (`role="status"`) and German error message (`role="alert"`);
  - no copy action on the Today view.
- New `daily-log` control operation `copyEntriesToToday(sourceDateKey)`:
  - validates that the source date is a valid past date (strictly before today);
  - copies all food and movement entries from the source day into today in one transaction;
  - appends to existing today entries, allows duplicates, writes `source = 'manual'`;
  - refreshes/creates today's day row with the current profile snapshot and never mutates the source day;
  - typed validation/domain errors mapped to German messages.
- Error handling, busy/double-click protection, offline behavior, accessibility, DOM-safe rendering, parameterized SQL, and regression safety.
- `sw.js` cache version bump (`v4` → `v5`) and documentation update in `README.md`.
- Unit and e2e coverage for copy content, append/duplicate behavior, manual source, snapshot behavior, validation/negative cases, transaction rollback, offline use, accessibility, security, and regressions.

### Out of scope

- A copy control on the Today view, in the History list row itself, or a free-choice target date other than today.
- Replacing/clearing today's entries before copying, deduplicating copied entries, or skipping when today is non-empty.
- Undo, confirmation dialogs, or automatic navigation to Today after copying.
- Copying the source day's profile snapshot, goal offset, budget, daily totals, chat messages, turns, proposals, or proposal items.
- Editing or deleting the source day's entries or refreshing the source day's snapshot as part of copying.
- Any AI/inference call or network request.
- Database schema changes, new migrations, new runtime modules, or a production build step.
- Multi-tab coordination (existing single-tab assumption applies).

## 3. Clarifications and Assumptions

### Clarifications (question -> answer)

| # | Question | Answer |
| --- | --- | --- |
| Q1 | Which previous day(s) should the button copy from? | The copy button is on recent days and copies to today. |
| Q2 | What should be copied? | Food and movement entries only (`description` and `kcal`); do not copy the source day's snapshot/budget. Today's snapshot continues to use the current profile. |
| Q3 | Which `source` value should copied entries have? | Mark copied entries with `source = 'manual'`. |
| Q4 | What happens when today already has entries? | Append copied entries as new rows, preserve today's existing entries, and allow duplicates. |
| Q5 | Confirmation/undo behavior? | Immediate on click, no confirmation, no undo; disable controls while running to prevent double submission; show a German status message. |
| Q6 | Where is the control placed? | On previous days next to the entries. |

Interpretation of Q1 + Q6: the action lives in the existing past-day detail view opened from **Verlauf** (not on Today and not as a separate History-list row action) and copies the viewed day into today.

### Assumptions (with impact if wrong)

| # | Assumption | Impact if wrong |
| --- | --- | --- |
| A1 | “Recent days” means any earlier valid date opened in the existing past-day detail view (from the Verlauf list or date picker); no additional lookback window is introduced and the button appears on every past-day view, disabled when the day has no entries. | A fixed recent window (for example the last 7 days) or a History-list-row action would require date filtering and/or additional boundary UI. |
| A2 | “Today” is the current local calendar date from the existing `toLocalDateKey(now())` convention; the target date is resolved at click time, so a midnight rollover targets the new current day while the viewed older date remains a past day. | UTC-based dates or pinning the target to the day the view was opened would change midnight behavior and tests. |
| A3 | All entries of the source day are copied; the existing 1–50 item limit for chat proposal confirmation does not apply to copying a user's day. | If a maximum is required, a new validation error and partial-copy policy would be needed. |
| A4 | Only concurrent double submission is prevented; deliberate repeated clicks after completion append duplicates again because duplicates and no undo were requested. | Idempotency/deduplication or an undo action would require additional state or UI. |
| A5 | Copied entries are new independent rows; edits/deletes on today's copies never affect the source day, and later source-day edits do not change already copied entries. | References or synchronization between source and copied entries would require schema changes. |
| A6 | The source day's snapshot and goal offset are not copied; today's budget uses the current profile and goal offset. | Copying historical budgets into today would require explicit snapshot override behavior. |
| A7 | After a successful copy the user remains on the past-day view; Today reflects the new entries on next navigation/refresh. | An automatic navigation to Today or cross-view refresh event would be a UX change. |
| A8 | No schema, migration, backup-format, or service-worker strategy change is needed; copied entries are ordinary `food_entry`/`movement_entry` rows and are covered by existing backup/export/import. | Any copy metadata would require schema/backup contract changes. |
| A9 | The existing single active tab/single PGlite connection assumption (MVP A4) still applies; another open tab is not notified. | Multi-tab invalidation would be required. |

## 4. Functional Requirements

### FR-1: Past-day view exposes the copy action next to the day's entries

- Requirement: In the past-day detail view rendered by `daily-log` boundary `day-view.js` (opened from Verlauf), render an action area near the food/movement entry sections containing a native button labelled **„Einträge in heute übernehmen“** (`data-testid="copy-day-to-today"`), a German status element (`data-testid="copy-day-status"`, `role="status"`), and a German error element (`data-testid="copy-day-error"`, `role="alert"`). The action is available on any past-day view, works offline and independently of AI configuration, and is not rendered on the Today view. The button is visible but disabled when the viewed day has no entries, and disabled while a copy is running or after the view is disposed. The action uses no native dialog or confirmation.
- Acceptance criteria (Given/When/Then):
  - Given a past day with at least one food or movement entry and an existing profile, when the user opens that day in Verlauf, then the past-day view displays „Einträge in heute übernehmen“ next to the day's entries and the button is enabled.
  - Given a past day with no entries (opened via date input or after all entries were deleted), when the day view renders, then the copy button is visible and disabled and no copy operation is triggered by clicking it.
  - Given the Today view, when it renders, then no copy-to-today button (`copy-day-to-today`) and no „Einträge in heute übernehmen“ control are present.
  - Given the app is offline and AI is unconfigured, when a past day with entries is opened, then the copy button is enabled and usable.
  - Given the day view is destroyed while on another route, then no copy action controls remain and pending async handlers do not update the removed DOM.
- Priority: Must
- Verification: Playwright e2e for placement, enabled/disabled states, absence on Today, offline availability, and destroyed-view safety; reviewer DOM/accessibility audit.

### FR-2: Copy all food and movement entries from the viewed past day into today as appended manual entries

- Requirement: On click of `copy-day-to-today`, the boundary calls `dayLog.copyEntriesToToday(dateKey)` for the viewed past day. The control copies every food entry and every movement entry of the source day into today in one `local-store` transaction: each copied row keeps the source `description` and `kcal`, receives a new ID/timestamps from the database defaults, and uses `source = 'manual'` regardless of whether the source entry was `ai` or `manual`. Existing today entries remain untouched; copied entries are appended, duplicates are allowed, and repeated copies append again. Today's day row is created if absent or refreshed with the current profile snapshot and goal offset via the existing `ensureDayForEntry` path; the source day's snapshot/budget is not copied. The source day and its entries/snapshot are never modified. On success the past-day view remains open, the busy state ends, and a German status reports the copied count (for example `2 Einträge wurden nach heute übernommen.`, singular `1 Eintrag wurde nach heute übernommen.`). No chat messages, proposals, profile, or inference configuration are changed.
- Acceptance criteria (Given/When/Then):
  - Given past day P with food entries `[Suppe 600, Toast 150]` and movement entries `[Radfahren 250]`, and today T with existing entries `[Apfel 100]`, when the user clicks the copy button on P, then T contains `[Apfel 100, Suppe 600, Toast 150]` as food and `[Radfahren 250]` as movement; the three copied rows have new IDs, `source = 'manual'`, preserved descriptions/kcal, and existing today rows are unchanged in content/IDs.
  - Given source entries created by AI (`source = 'ai'`), when copied, then the new today rows have `source = 'manual'` and the source rows remain `source = 'ai'`.
  - Given today has no day row/entries yet, when copying from a past day, then a today day row is created with the current profile snapshot and goal offset, today's entries contain the copied rows, and the source day remains unchanged.
  - Given the profile or goal offset changed after the source day was created, when copying, then today's budget/snapshot uses the current profile/goal offset and not the source day's snapshot; the source day still shows its original immutable snapshot/budget.
  - Given a source day with only food entries or only movement entries, when copied, then only the existing kinds are copied and the status count matches the total copied rows.
  - Given a source day with more than 50 entries, when copied, then all entries are copied (the chat proposal limit does not apply).
  - Given a successful copy, when the user clicks copy again after completion, then the same entries are appended a second time (duplicates allowed, no undo/deduplication).
  - Given a successful copy on the past-day view, then the view stays on that past day, the status message contains the copied count, and navigating to Today shows the appended entries and recalculated metrics.
- Priority: Must
- Verification: Unit tests for `copyEntriesToToday` with PGlite covering both kinds, manual source, append/duplicates, new IDs, snapshot behavior, >50 entries, source immutability, and repeated calls; Playwright e2e for UI flow, count status, navigation to Today, and reload persistence.

### FR-3: Validation, busy/double-submit protection, atomicity, and German error feedback

- Requirement: `copyEntriesToToday(sourceDateKey)` validates the source before or inside the transaction and rejects invalid input/state with typed errors: malformed date → existing `INVALID_DATE`; source after today → existing `FUTURE_DATE`; source equal to today → `COPY_SOURCE_NOT_PAST`; source day missing or without entries → `NO_ENTRIES_TO_COPY`; no profile when ensuring today → existing `PROFILE_REQUIRED`. All writes to today occur in one transaction; any failure rolls back all copies and any today snapshot/day-row creation, leaving all tables unchanged and never partially copying. The boundary maps errors through `entryErrorMessage` to German messages in `copy-day-error` (`role="alert"`). On click the boundary sets a synchronous busy flag and disables the copy button before awaiting; concurrent/duplicate clicks while busy are ignored. The button is re-enabled after completion/error when the source still has entries and the view is not disposed. No confirmation, `window.confirm`, or undo is used.
- Acceptance criteria (Given/When/Then):
  - Given a past day with entries, if an insert fails partway through a copy, then the transaction rolls back: today has no new rows from that attempt, existing today rows remain unchanged, any new today snapshot/day row from that attempt is gone, source day is unchanged, an error alert is shown, and the button becomes usable again.
  - Given `copyEntriesToToday` is called with an invalid date, a future date, today's date, a missing/empty day, or without a profile, then it rejects with `INVALID_DATE`, `FUTURE_DATE`, `COPY_SOURCE_NOT_PAST`, `NO_ENTRIES_TO_COPY`, or `PROFILE_REQUIRED` respectively, writes nothing, and the boundary renders the corresponding German message.
  - Given an error occurs during copy, then `copy-day-error` shows a German message with `role="alert"`, no unhandled rejection/`pageerror` occurs, the status is cleared, the busy state ends, and the button is re-enabled if the source has entries.
  - Given the user double-clicks or triggers multiple clicks synchronously while a copy is in progress, then only one copy executes and the button is disabled during the operation.
  - Given a copy succeeds, then `copy-day-status` shows the German count message, `copy-day-error` is empty, and the button is re-enabled because the source day still has entries.
- Priority: Must
- Verification: Unit tests for every error code, transaction rollback with fault injection, no-profile path, and idempotent state checks; Playwright e2e for disabled/busy behavior, double-click single-copy result, error alert, and absence of page errors.

### FR-4: No schema change; PWA cache version and documentation update

- Requirement: The feature adds no tables, columns, constraints, migrations, backup-format fields, or new runtime modules; `SCHEMA_VERSION` remains `2`. Because existing runtime files are modified, `CACHE_VERSION` in `sw.js` is incremented from `v4` to `v5`; `PRECACHE_URLS` remains complete and unchanged when no new runtime files are added (if the implementer adds a runtime module, it must be added to `PRECACHE_URLS`). `README.md` documents the copy action and its behavior. All runtime URLs remain relative and the app continues to work under the `/smarter-eat/` subpath with no build step and no runtime dependencies.
- Acceptance criteria (Given/When/Then):
  - Given the repository after implementation, then `SCHEMA_VERSION` is still `2` and no new migration exists; an existing schema v2 database works with the copy feature.
  - Given the modified runtime files, then `sw.js` contains `const CACHE_VERSION = 'v5';` and every runtime file is listed in `PRECACHE_URLS`; after service worker activation the new app shell is cached and offline copy still works.
  - Given the app runs under `/smarter-eat/`, when using the feature, then all URLs resolve relatively and no third-party network request is made.
  - Given `README.md`, then it mentions the past-day copy action and that copied entries are appended as manual entries.
- Priority: Must
- Verification: Static repository assertions in e2e (precache list/version), offline PWA test, compatibility/subpath tests, and reviewer documentation check.

## 5. Non-Functional Requirements

### NFR-1: Security and privacy
- Requirement: The feature performs no network requests and never reads, logs, renders, or exports the API token beyond existing behavior. All new UI text is created with `textContent`/DOM nodes only (no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, or `console.*`). All SQL is static and uses `$1..$n` parameters; no entry value or date is interpolated into SQL. CSP in `index.html` is unchanged and no literal external URLs are added to source.
- Measurable acceptance criteria: ESLint passes with existing unsafe-DOM/eval rules; source diff contains only static parameterized SQL; Playwright network log shows no third-party or new external requests during copy; token remains absent from DOM/storage/cache/console after copy; reviewer confirms no token access in the new control path.
- Verification method: Unit SQL/parameter tests, Playwright security/network assertions, ESLint, reviewer code audit.

### NFR-2: Reliability and data integrity
- Requirement: Copying is atomic in one `local-store` transaction, never mutates the source day or existing today entries, refreshes today's snapshot through the existing profile-based path, and leaves all data unchanged on validation/transaction failure. Source-day immutable snapshots remain unchanged. Errors are typed and mapped to German messages without unhandled rejections.
- Measurable acceptance criteria: Forced failure during copy leaves today's entry rows, today's day row, source day rows/snapshot, profile, chat, and config unchanged (row counts/content compared); validation error matrix writes nothing; successful copy persists across reload; no `pageerror` in normal/error flows; source-day snapshot/budget identical before and after copy.
- Verification method: Unit PGlite transaction/rollback/snapshot tests; Playwright reload and negative-flow diagnostics; reviewer audit of transaction boundaries and SQL.

### NFR-3: Accessibility and German UX
- Requirement: The copy action uses a native keyboard-operable button with visible focus and an accessible German name, a status element with `role="status"` for success, and an error element with `role="alert"` for failures. All labels/messages are German. The disabled state is conveyed natively via `disabled`. There is no automatic focus jump and no horizontal overflow at 360px width. The action is reachable and understandable with screen readers.
- Measurable acceptance criteria: Axe scan on the past-day view with the copy action reports no serious/critical violations; keyboard-only user can Tab to and activate the button; status/error roles are correct; German labels are asserted; 360px viewport has no horizontal overflow; focus-visible styling applies.
- Verification method: Playwright + `@axe-core/playwright`, keyboard/focus/viewport tests, reviewer accessibility audit.

### NFR-4: Offline PWA, subpath, and compatibility
- Requirement: Copying works entirely offline after service worker activation, under root and `/smarter-eat/` subpaths, in the supported modern browsers, with no production build or runtime dependency. Service worker cache version is bumped and the precache list covers all runtime files.
- Measurable acceptance criteria: Offline e2e copy succeeds and persists after reload; `PRECACHE_URLS` equals runtime files; new cache name is `smarter-eat-shell-v5`; subpath tests pass; `package.json` has no production dependencies or build script.
- Verification method: Playwright offline/PWA and compatibility specs; static precache/version checks; reviewer audit.

### NFR-5: Performance and responsiveness
- Requirement: The copy operation is asynchronous and does not block UI rendering; it uses a single transaction with static/set-based inserts (no per-row network or inference calls) and completes promptly for representative local data. Busy state prevents duplicate concurrent submissions without freezing the view.
- Measurable acceptance criteria: With a seeded past day containing representative food and movement entries and existing today entries, clicking the copy button shows the success status within 1 second in the Playwright environment; a source day with >50 entries copies successfully within the same budget; the button is disabled while busy and re-enabled after completion; no synchronous long-running loops in boundary code.
- Verification method: Playwright timing assertions; unit test for large day copy; reviewer inspection of async handler.

### NFR-6: Maintainability, BCE placement, and quality gates
- Requirement: Changes stay within the existing `daily-log` BC (`boundary/day-view.js`, `boundary/entry-form.js`, `control/day-log.js`), reusing existing entities and `local-store`; no new BC, no cross-BC dependency additions, no business logic or SQL in the boundary, and no schema/migration changes. Static CSS and `sw.js`/README updates follow repository conventions. All repository quality gates pass after tester updates.
- Measurable acceptance criteria: File placement matches Section 6; boundary calls only `dayLog`/existing helpers; control uses own entities and injected `db`/`profileManagement`; no new production dependency/bundler; `npm run lint`, `npm run duplication`, `npm run test:unit` (control/entity lines coverage ≥80%), `npm run test:e2e`, `npm audit --omit=dev --audit-level=high`, and `npm run check` pass.
- Verification method: Quality-gate commands, coverage/duplication reports, reviewer structural/diff audit.

## 6. BCE Architecture

### Business components overview

| BC | Status (new/extended/existing) | Responsibility | Layers used |
| --- | --- | --- | --- |
| `daily-log` | Extended | Past-day copy action UI and `copyEntriesToToday` control operation; reuses existing day/entry entities and SQL/transaction infrastructure. | Boundary, Control, Entity (entities unchanged/reused) |
| `profile` | Existing | Supplies the current profile/snapshot used when refreshing today's day row. | Boundary, Control, Entity |
| `local-store` | Existing | Provides PGlite adapter, transaction routing, migrations, and `SCHEMA_VERSION`; no change. | Boundary only |
| `app-shell` | Existing | Routes between Today/History/Profile/Settings and injects `dayLog`; no production change required. | Boundary only |
| `history-view` | Existing (inside `daily-log`) | Lists past days and mounts `day-view` for a selected past date; no production change required. | Boundary |
| `chat-nutrition` | Existing | Unchanged; copied entries are ordinary daily-log rows and do not interact with chat/proposals. | Boundary, Control, Entity |
| `data-backup` | Existing | Unchanged; copied entries are normal food/movement rows included in existing export/import. | Boundary, Control, Entity |

Dependency rules: `day-view` (boundary) calls only the `dayLog` control passed by `app-shell` and existing `entry-form` helpers. `copyEntriesToToday` (control) uses its own entities/SQL, the injected `db`, and the existing injected `profileManagement` via `ensureDayForEntry`; it introduces no dependency on other domain BCs. `history-view`/`app-shell` need no code changes.

### `daily-log` (extended)

- **Boundary** — `day-view.js`:
  - Adds a copy action container (e.g. `<section class="day-copy-action">`) placed beside/above the day's food and movement entry sections, containing:
    - button `type="button"` `class="secondary"` (or existing primary styling) with label `Einträge in heute übernehmen` and `data-testid="copy-day-to-today"`;
    - status `<p data-testid="copy-day-status" role="status">`;
    - error `<p class="error" data-testid="copy-day-error" role="alert">`.
  - Maintains view-local `busy` state. `updateCopyAction(day)` sets `button.disabled = disposed || busy || !day || !day.hasEntries()` and is called after `renderDay`/`loadAndRender`, after day mutations that change entry counts, and around the copy operation.
  - Click handler:
    - guards `disposed`/`busy`; clears status/error; sets `busy = true`; disables the button synchronously before awaiting;
    - calls `await dayLog.copyEntriesToToday(dateKey)`;
    - on success (if not disposed): sets `busy = false`, updates button state, writes German status using `result.copiedCount` (`1 Eintrag wurde nach heute übernommen.` / `${n} Einträge wurden nach heute übernommen.`), leaves the past-day view and its entries unchanged;
    - on error (if not disposed): sets `busy = false`, updates button state, writes `entryErrorMessage(error)` into `copy-day-error`;
    - never navigates to Today, never calls AI/network, never uses dialogs.
  - On `destroy()`: sets disposed flag, existing cleanup continues; async completion checks `disposed` before DOM updates.
  - Existing load/edit/delete/add behavior in `day-view.js` remains unchanged.
- **Boundary** — `entry-form.js`:
  - Extends `ERROR_MESSAGES` with German mappings:
    - `COPY_SOURCE_NOT_PAST`: `Nur Einträge vergangener Tage können nach heute übernommen werden.`
    - `NO_ENTRIES_TO_COPY`: `Für diesen Tag gibt es keine Einträge zum Übernehmen.`
  - Existing `entryErrorMessage` fallback remains for unexpected errors.
- **Control** — `day-log.js`:
  - Adds static `COPY_SQL` constants using parameterized `INSERT ... SELECT` (or equivalent static parameterized inserts):
    - `food`: `INSERT INTO food_entry (day_id, description, kcal, source) SELECT $1, description, kcal, $2 FROM food_entry WHERE day_id = $3 ORDER BY id ASC`
    - `movement`: same shape against `movement_entry`.
  - Adds `async copyEntriesToToday(sourceDateKey)`:
    1. Resolve source validation via existing `validateDateKey(sourceDateKey)`; malformed → `INVALID_DATE`; future → `FUTURE_DATE`; if `isToday` → `COPY_SOURCE_NOT_PAST`. Use the returned `today` as the target date for this operation.
    2. In one `db.transaction(async (tx) => { ... })`:
       - load source day with `loadDayByDate(tx, sourceDateKey)`; if `null` or `!hasEntries()` → throw `NO_ENTRIES_TO_COPY`;
       - ensure/refresh today via `ensureDayForEntry(tx, today)` (creates today if missing, refreshes snapshot from current profile, throws `PROFILE_REQUIRED` if no profile);
       - insert copies with `COPY_SQL.food` parameters `[todayRow.id, 'manual', sourceDay.id]` and `COPY_SQL.movement` parameters `[todayRow.id, 'manual', sourceDay.id]`; no 1–50 proposal limit; database defaults create new IDs/timestamps; existing today entries are not selected/deleted;
       - load and return today's updated `Day` with `{ sourceDateKey, targetDateKey: today, copiedFoodCount, copiedMovementCount, copiedCount, day }`.
    3. Any thrown error aborts/rolls back the transaction; source rows are never written; no partial copies remain.
  - Exports `copyEntriesToToday` from the returned control object alongside existing methods.
- **Entities** — unchanged:
  - `Day` (`hasEntries()`, date validation, snapshot/budget calculations), `FoodEntry`, `MovementEntry` remain as-is and are reused via `loadDayByDate`; no entity formula or invariant change.
- **Dependencies / allowed calls**:
  - boundary → own control (`dayLog.copyEntriesToToday`) and existing `entry-form.js` error mapper;
  - control → own entities/helpers, injected `db`, injected `profileManagement` (through existing `ensureDayForEntry`);
  - entities → no new imports or dependencies;
  - no other BC imports `day-view` or calls `copyEntriesToToday` directly.
- **File placement**:
  - Changed: `src/smarter-eat/daily-log/control/day-log.js`
  - Changed: `src/smarter-eat/daily-log/boundary/day-view.js`
  - Changed: `src/smarter-eat/daily-log/boundary/entry-form.js`
  - Changed (styling): `styles/app.css`
  - Changed (repository/PWA docs): `sw.js`, `README.md`
  - No new files, no changes under `tests/**`, no migrations.

### Cross-component flows and contracts

1. **Open past day**: Verlauf (`history-view`) → `dayLog.getDay(dateKey)` → `mountDayView` renders the past day; copy button is enabled if `day.hasEntries()` and `dateKey` is a valid past date.
2. **Copy flow**: user clicks `copy-day-to-today` → `day-view` busy/disable → `dayLog.copyEntriesToToday(dateKey)` → one transaction: validate past source, load source entries, ensure/refresh today snapshot from current profile, `INSERT ... SELECT` food and movement with `source = 'manual'` → return today's `Day` and counts → boundary shows German status; source day untouched.
3. **Viewing result**: user navigates to Heute → `today-view` loads today through existing `getToday()` and renders appended entries, recalculated intake/movement/budget/traffic light; past day still shows its original entries and immutable snapshot.
4. **Error flow**: validation/transaction failure rejects typed error → transaction rolls back → boundary shows mapped German alert in `copy-day-error`, re-enables button, keeps view usable; no partial data.
5. **PWA flow**: modified runtime files trigger service worker cache `v5` install; after activation offline past-day copy still works from local PGlite.

## 7. Data and Interface Contracts

### 7.1 Control contract (`daily-log/control/day-log.js`)

```text
createDayLog({ db, profileManagement, now }) -> dayLog
dayLog.copyEntriesToToday(sourceDateKey: string): Promise<CopyResult>

CopyResult = {
  sourceDateKey: string,        // validated source YYYY-MM-DD
  targetDateKey: string,        // current local today YYYY-MM-DD
  copiedFoodCount: number,
  copiedMovementCount: number,
  copiedCount: number,          // copiedFoodCount + copiedMovementCount
  day: Day                      // today's day after copy (snapshot + appended entries)
}
```

Validation rules and typed errors:

| Condition | Error code | German boundary message |
| --- | --- | --- |
| Source date malformed / not a real calendar date | `INVALID_DATE` (existing) | `Bitte wähle ein gültiges Datum.` |
| Source date after today | `FUTURE_DATE` (existing) | `Zukünftige Tage können nicht bearbeitet werden.` |
| Source date equals today | `COPY_SOURCE_NOT_PAST` (new) | `Nur Einträge vergangener Tage können nach heute übernommen werden.` |
| Source day does not exist or has zero food/movement entries | `NO_ENTRIES_TO_COPY` (new) | `Für diesen Tag gibt es keine Einträge zum Übernehmen.` |
| No profile when ensuring today | `PROFILE_REQUIRED` (existing) | `Bitte lege zuerst dein Profil an.` |
| Any transaction/DB failure | original error → generic boundary fallback | `Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.` |

### 7.2 Data and SQL contract

Static parameterized SQL only (no interpolation of dates/descriptions/kcal/IDs):

```sql
-- copy food entries
INSERT INTO food_entry (day_id, description, kcal, source)
SELECT $1, description, kcal, $2
FROM food_entry
WHERE day_id = $3
ORDER BY id ASC;

-- copy movement entries
INSERT INTO movement_entry (day_id, description, kcal, source)
SELECT $1, description, kcal, $2
FROM movement_entry
WHERE day_id = $3
ORDER BY id ASC;
```

Parameters: `[$todayDayId, 'manual', $sourceDayId]`. Existing defaults supply new `id`, `created_at`, `updated_at`. The source rows are read in the same transaction; no source row is updated/deleted. Today's day row is refreshed/created through existing `ensureDayForEntry(tx, today)` before inserting. No schema columns/tables/constraints change; `SCHEMA_VERSION` remains `2`.

### 7.3 Data effects matrix

| Data | After successful copy |
| --- | --- |
| Source `day` row/snapshot/goal offset/timestamps | **Unchanged** |
| Source `food_entry` / `movement_entry` rows | **Unchanged** (IDs, descriptions, kcal, source, timestamps) |
| Today `day` row | **Created if absent or updated** via `refreshTodaySnapshot` with current profile and goal offset |
| Today existing `food_entry` / `movement_entry` rows | **Unchanged** (preserved) |
| Copied entries | **New rows** in today: new IDs/timestamps, same description/kcal as source, `source = 'manual'`, appended |
| `profile`, `inference_config`, `chat_message`, `chat_turn`, `food_proposal`, `proposal_item` | **Unchanged** |
| `schema_migration` | **Unchanged** (no new migration) |

### 7.4 UI contract (`day-view.js`)

- Placement: inside the past-day detail view beside/above the entry sections (`Essen`/`Bewegung`), not on Today and not on History list rows.
- Button: label `Einträge in heute übernehmen`, `type="button"`, `data-testid="copy-day-to-today"`; disabled when the viewed day has no entries, while busy, and after destroy.
- Status: `data-testid="copy-day-status"`, `role="status"`; success text `1 Eintrag wurde nach heute übernommen.` for one entry, `${n} Einträge wurden nach heute übernommen.` otherwise.
- Error: `data-testid="copy-day-error"`, `role="alert"`; mapped German message from `entryErrorMessage`.
- No confirmation dialog, no undo control, no automatic route change.
- Styling: minimal additive CSS in `styles/app.css` using existing variables/layout; focus-visible behavior inherited from existing `button:focus-visible`; no horizontal overflow at 360px; all user-visible text German.

### 7.5 Service worker and repository contract

- `sw.js`: `CACHE_VERSION` changes from `'v4'` to `'v5'` (`CACHE_NAME` derives to `smarter-eat-shell-v5`). `PRECACHE_URLS` stays complete; since the design modifies only existing runtime files, no new URL entry is required. If any new runtime file is introduced, it must be added to `PRECACHE_URLS`.
- `README.md`: document the copy action, manual source, append/duplicate behavior, and cache/version note consistent with existing style.
- No schema migration; no production dependencies/build config changes.

## 8. Implementation Plan

Ownership: **implementer owns production files and production configuration only** and must not modify any file under `tests/**` or `docs/handoffs/**`. **Tester owns `tests/**` only** and must not modify production files.

Ordered production changes:

1. **Control layer — `src/smarter-eat/daily-log/control/day-log.js`**
   - Add static `COPY_SQL` constants for food and movement copy inserts.
   - Implement `copyEntriesToToday(sourceDateKey)` per Section 6/7: date validation (`INVALID_DATE`, `FUTURE_DATE`, `COPY_SOURCE_NOT_PAST`), transaction with source load/empty check (`NO_ENTRIES_TO_COPY`), `ensureDayForEntry(tx, today)`, set-based inserts with `source = 'manual'`, reload today `Day`, return `CopyResult`.
   - Export `copyEntriesToToday` from the control object; keep existing APIs/SQL behavior unchanged.

2. **Boundary error map — `src/smarter-eat/daily-log/boundary/entry-form.js`**
   - Add `COPY_SOURCE_NOT_PAST` and `NO_ENTRIES_TO_COPY` German messages to `ERROR_MESSAGES`.

3. **Boundary UI — `src/smarter-eat/daily-log/boundary/day-view.js`**
   - Add copy action section near entry sections with button/status/error and test hooks/labels from Section 7.4.
   - Add view-local busy state, disabled-state updater based on `day.hasEntries()`/`busy`/`disposed`, click handler calling `dayLog.copyEntriesToToday(dateKey)`, success status and mapped error handling, disposal guards.
   - Keep past-day editing/adding and snapshot behavior unchanged; no navigation on success.

4. **Styling — `styles/app.css`**
   - Add minimal styles for `.day-copy-action` and its status/error spacing consistent with existing responsive/focus rules.

5. **PWA and documentation — `sw.js`, `README.md`**
   - Bump `CACHE_VERSION` from `'v4'` to `'v5'`; verify `PRECACHE_URLS` remains complete (no new runtime file).
   - Update `README.md` feature/architecture notes for the copy action and behavior.

6. **Verification by implementer**
   - Do not edit tests; run lint/duplication as applicable. Tester updates version-pinned test assertions and adds new coverage.

Likely production files (changed/new):
- Changed: `src/smarter-eat/daily-log/control/day-log.js`, `src/smarter-eat/daily-log/boundary/day-view.js`, `src/smarter-eat/daily-log/boundary/entry-form.js`, `styles/app.css`, `sw.js`, `README.md`
- New: none
- Do not modify: `tests/**`, `docs/handoffs/**`, `src/smarter-eat/local-store/**`, migrations, `index.html`, CSP, `app-shell.js` (no change needed).

## 9. Test Plan and Traceability

Ownership: **tester owns `tests/**` only**; tester must not modify production files or handoffs. Tests must be deterministic (use the existing fixed-clock helpers), isolated (fresh Playwright context per test), and traceable by requirement IDs.

### 9.1 Existing tests requiring tester updates

- `tests/e2e/data-import-export.spec.js` pins `const CACHE_VERSION = 'v4';` (static assertion) → update to `v5`.
- Any other version-sensitive tests should derive the cache version from `sw.js` where possible; `tests/e2e/offline-pwa.spec.js` already checks generic `v\d+` and precache completeness, so it must continue to pass with `v5` and unchanged `PRECACHE_URLS`.
- Existing `history-snapshots.spec.js`, `today-view.spec.js`, `accessibility.spec.js`, `security.spec.js`, `data-integrity.spec.js`, `performance.spec.js`, `compatibility.spec.js` must remain green; tester adds assertions/coverage for the new action.

### 9.2 Required scenarios (happy, negative, boundary, regression)

**Unit — copy control (`tests/unit/daily-log/day-log.test.js`):**
- Happy path: past day with food + movement entries → `copyEntriesToToday(PAST)` creates today entries with same descriptions/kcal, `source = 'manual'`, new IDs, counts in result; existing today entries preserved; source day entries/snapshot unchanged.
- Source entry with `source = 'ai'` is copied as `manual`; original stays `ai`.
- Only-food and only-movement source days copy the existing kind and return correct counts.
- Today absent before copy: creates today day row with current profile snapshot/goal offset; profile/goal changed after source snapshot → today uses current profile, source snapshot unchanged.
- Repeated calls append duplicates again; duplicate descriptions/kcal allowed.
- More than 50 source entries copy completely.
- Midnight/now injection: target date is current local date from injected `now`; a previously current day becomes a valid source after rollover.
- Error matrix: malformed date (`INVALID_DATE`), future date (`FUTURE_DATE`), source today (`COPY_SOURCE_NOT_PAST`), missing day/empty day (`NO_ENTRIES_TO_COPY`), missing profile (`PROFILE_REQUIRED`); assert no rows changed in each case.
- Transaction rollback: inject/force failure after at least one insert (for example via wrapped DB/query fault) → today rows, day row, and source remain unchanged; no partial copies.
- `day-view` boundary behavior if tested directly (optional unit with DOM harness) and/or covered by e2e: disabled without entries, busy guard, status/error text, cleanup after destroy.

**Playwright e2e (`tests/e2e/copy-previous-log-entries.spec.js`, new):**
- Placement: open a past day in Verlauf with entries → `copy-day-to-today` visible and enabled next to entries; Today view has no `copy-day-to-today`/`Einträge in heute übernehmen` control.
- Happy path: seed past day with food + movement, seed existing today entry; click copy → status reports count; remain on past day; navigate Today → both copied entries appended with `Manuell`, existing today entry preserved, intake/movement/metrics recalculated; source past day still unchanged when revisited.
- Snapshot behavior: create past day with old profile snapshot, change profile/goal on Profil, copy from past day → Today uses current profile/goal budget; past day still shows original budget/snapshot.
- Empty source: select an empty past date via date input (or delete all past entries) → copy button visible disabled; no DB changes/status.
- Duplicates: click copy twice sequentially (after first completes) → entries duplicated (append allowed); rapid double-click while busy results in a single copy.
- Offline: with service worker active and browser offline, past-day copy works, survives reload, no third-party requests.
- Error/negative: force a failure path (if feasible via injected/stubbed boundary/db or direct control coverage) shows German alert in `copy-day-error` with `role="alert"`, no `pageerror`, button re-enabled; no partial today entries.
- Persistence: after successful copy, reload app and navigate Today → copied entries persist; reload History → source unchanged.
- AI entries: past day containing `KI` entries copied to today displays `Manuell` in Today.

**Security / regression / accessibility / performance (Playwright + reviewer):**
- Security: no new network requests; token absent from DOM/storage/cache/console; no `innerHTML`/unsafe DOM in new code; SQL parameterization review.
- Data integrity/regression: existing profile/history/today/chat/data-backup flows unaffected; backup export/import includes copied rows as ordinary entries; no schema migration; cache version `v5`; precache completeness.
- Accessibility: axe scan on past-day view with copy action (no serious/critical); keyboard Tab/Enter activates copy; status/alert roles; German labels; 360px no horizontal overflow; disabled state exposed natively.
- Performance: click-to-status within 1 second for representative past day; >50 entries copy completes within budget; UI remains responsive.

### 9.3 Traceability matrix

| Requirement | Planned tests (files/cases) |
| --- | --- |
| FR-1 | `copy-previous-log-entries.spec.js` placement/enabled/disabled/absence-on-Today/offline/destroy; `accessibility.spec.js`/new axe assertions; reviewer |
| FR-2 | `day-log.test.js` copy both kinds/manual source/append/duplicates/new IDs/snapshot/>50/repeat; `copy-previous-log-entries.spec.js` UI flow/status/Today metrics/persistence |
| FR-3 | `day-log.test.js` validation error matrix/rollback/no-profile; `copy-previous-log-entries.spec.js` double-click/error alert/disabled busy; diagnostics no `pageerror` |
| FR-4 | `copy-previous-log-entries.spec.js` offline/subpath/no-network; static `sw.js` version `v5` and precache test updates in `offline-pwa.spec.js`/`data-import-export.spec.js`; reviewer README check |
| NFR-1 | `security.spec.js` + new copy security/network/token assertions; reviewer audit; ESLint |
| NFR-2 | `day-log.test.js` transactional rollback/source immutability/snapshot; `copy-previous-log-entries.spec.js` reload and failure paths |
| NFR-3 | `accessibility.spec.js`/new axe, keyboard, roles, 360px, German label assertions |
| NFR-4 | `offline-pwa.spec.js`, `compatibility.spec.js`, `copy-previous-log-entries.spec.js` offline/subpath; static precache/version checks |
| NFR-5 | `copy-previous-log-entries.spec.js` timing/responsiveness; `day-log.test.js` large-day copy; reviewer async inspection |
| NFR-6 | `npm run check` (`lint`, `duplication`, `test:unit`, `test:e2e`, `audit`); coverage report ≥80%; reviewer BCE/SQL/file-placement audit |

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
- Functional verification: Section 9 covers FR-1…FR-4 with happy, negative, boundary (empty day, no entries, >50 entries, duplicates, today/future/invalid sources, missing profile, rollback), and regression scenarios.
- Non-functional verification: security/privacy (NFR-1), atomicity/snapshot integrity (NFR-2), accessibility/German/360px (NFR-3), offline/subpath/precache/cache version (NFR-4), performance (NFR-5), BCE/lint/duplication/coverage/audit (NFR-6).
- Static/manual verification: reviewer confirms boundary calls only `dayLog.copyEntriesToToday`/existing helpers, control uses static parameterized SQL and existing transaction/profile path, no schema/migration change, `SCHEMA_VERSION` remains `2`, `CACHE_VERSION` is `v5`, no `tests/**` edits by implementer, no `innerHTML`/`eval`/literal external URLs.
- Test-owner note: tester updates `tests/e2e/data-import-export.spec.js` cache-version assertion to `v5` and adds new unit/e2e coverage without editing production code.

## 11. Risks, Edge Cases, and Rollout/Rollback

Risks and mitigations:
- **Duplicate entries by design**: Repeated copies append duplicates (clarification Q4/Q5); busy guard only prevents concurrent double submission. Status message reports count; no undo per scope. Users can delete individual today entries with existing controls.
- **Empty/missing source**: UI disables for empty day and control rejects with `NO_ENTRIES_TO_COPY`; no today day row is created when source has no entries because source is checked before `ensureDayForEntry`.
- **Today/future source**: UI only renders on past-day views, and control independently rejects today/future/invalid dates; no writes occur.
- **Snapshot drift**: Today's snapshot refreshes from current profile on copy, changing today's budget if profile was edited; source day snapshot stays immutable. This is intentional and tested.
- **Large source day**: Copying uses set-based static SQL in one transaction; no 1–50 proposal limit. Very large local days still execute locally; performance test covers representative and >50 entries.
- **Transaction failure**: All-or-nothing rollback prevents partial copies and leaves existing today entries/snapshot unchanged; error shown in German alert, button re-enabled.
- **Midnight rollover**: Target date is resolved from `now()` at click time; copying from the previously current day after rollover targets the new current day while the source remains a past day. Clock injection tests cover this.
- **Cache version discipline**: Missing `CACHE_VERSION` bump would serve stale UI due cache-first service worker; tests assert `v5` and precache completeness. If any new runtime module is added instead of using existing files, it must be added to `PRECACHE_URLS`.
- **Single-tab assumption**: A copy in one tab is not broadcast to another open tab; existing MVP A4 remains.
- **No schema change**: Old/new static deployments remain schema v2-compatible; copied entries are ordinary manual rows and work with existing export/import and history views.

Rollout/rollback:
- Static deployment via existing GitHub Pages workflow after `npm run check`; no backend or schema migration. Users receive the new service worker cache `v5` on next update.
- Rollback is redeploying the previous static commit. Copied entries are normal `food_entry`/`movement_entry` rows with `source = 'manual'`, so prior versions continue to display/edit/delete them; no data cleanup is needed. No feature flags.

## 12. Open Questions

None

## 13. Handoff Checklist

- [x] Implementer knows production-only scope and will not modify tests.
- [x] Tester knows test-only scope and will not modify production.
- [x] Every FR and NFR has objective acceptance criteria and a verification method.
- [x] Reviewer can verify each requirement from the design and test evidence.
