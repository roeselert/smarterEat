# Daten exportieren und importieren — Design Handoff

## 1. Summary

This change adds a local data backup feature to smarterEat: a new **„Daten“** section in the Einstellungen view provides **„Daten exportieren“** and **„Daten importieren“**.

- Export downloads a single UTF-8 JSON backup file with a versioned envelope containing all user data (profile, day snapshots, food/movement entries, chat messages, turns, proposals, proposal items, and inference settings `baseUrl`/`model`) plus format/schema metadata. Internal `schema_migration` rows and the API token are excluded.
- Import reads and fully validates a backup file before showing an explicit two-step German inline confirmation. On confirmation, all existing user data is replaced atomically in one PGlite transaction. The currently stored API token is left unchanged (empty on a fresh install); base URL and model come from the backup. After a successful import, the app reloads so all views show the restored data. Invalid or unsupported files are rejected without changing existing data.
- Persistence durability: `local-store` gains an additive `async flush()` boundary method (`raw.syncToFs()`), and `importData()` awaits it after the replace transaction commits and before resolving/reloading, because vendored PGlite 0.6.4 skips filesystem sync while a transaction is active (including its in-transaction COMMIT). A post-commit flush failure throws the distinct `BACKUP_FLUSH_FAILED` error, shows an accurate German error, and does not trigger an automatic reload.
- No schema migration is required: the database stays at schema v2. New runtime modules must be added to `sw.js` `PRECACHE_URLS`, and `CACHE_VERSION` must be bumped from `v3` to `v4`.

All UI text is German. The feature works offline and independently of whether a profile exists. No production build step, bundler, or runtime dependency is introduced.

## 2. Scope

### In scope

- New business component `data-backup` with entity, control, and boundary layers:
  - versioned backup envelope and strict validation/invariants;
  - read-only export of all user tables (without `api_token` and `schema_migration`);
  - atomic replace import preserving the current `api_token`, restoring explicit IDs/timestamps/relationships, and resetting serial sequences.
- Additive `local-store` boundary helper `flush()` awaiting PGlite `raw.syncToFs()`, awaited by `importData()` after the replace transaction commits and before reload to guarantee `idb://` persistence (no schema or migration change).
- New „Daten“ section in the Einstellungen view, composed by `app-shell`:
  - „Daten exportieren“ downloads `smarter-eat-backup-YYYY-MM-DD.json`;
  - „Daten importieren“ file picker for a single `.json` file, early validation, German inline confirmation with backup summary, confirm/cancel actions, and reload after success;
  - permanent German note explaining that the API token is not exported, remains unchanged on import, and must be re-entered after restoring on another device.
- Error handling with typed codes mapped to German messages, no partial data changes on invalid input or failed transactions.
- Offline availability, subpath compatibility, accessibility, DOM-safe rendering, and parameterized/static SQL.
- Service worker precache/version update and README documentation update.
- Unit and e2e coverage for export, validation, confirmation, atomic replace, token preservation, sequence reset, post-commit `flush()` persistence and flush-failure error path, busy/disabled states, invalid/unsupported files, offline use, security, accessibility, and regression behavior.

### Out of scope

- Database schema changes or a new migration (schema stays v2).
- Exporting or importing the API token; encrypting/password-protecting backup files.
- Merging backups, importing subsets/individual entities, or choosing merge-vs-replace mode (import always replaces all user data).
- Automatic or periodic cloud backups, file system sync, multi-device sync, or server-side storage.
- Changing existing `profile`, `inference-settings`, `daily-log`, `chat-nutrition` behavior or schemas, or changing the `local-store` schema/migrations (`local-store` receives only the additive post-commit `flush()` helper described in Sections 6, 7.3, and 8; schema stays v2).
- Changing chat lifecycle behavior for orphaned `pending` turns (existing behavior applies after reload/import).
- Clearing site data, resetting individual tables, or changing the existing App-Cache / chat-clear actions.
- Cancelling an in-flight AI request, multi-tab coordination, or UI localization beyond German.

## 3. Clarifications and Assumptions

### Clarifications (question -> answer)

| # | Question | Answer |
| --- | --- | --- |
| Q1 | What must a backup contain? | All user data: profile, day snapshots, food and movement entries, chat messages, chat turns, proposals, proposal items, and inference settings (base URL and model), plus format/schema metadata; exclude internal `schema_migration` rows. |
| Q2 | How is the API token handled? | Exclude the token from exports for privacy. On import, keep the currently stored token unchanged (or leave it empty on a fresh install) and explain in the UI that the token must be entered again after restoring on another device. |
| Q3 | What is the import mode? | Replace all existing user data atomically after fully validating the file. Reject invalid/unsupported files without changing existing data. |
| Q4 | Is confirmation required? | Require an explicit German confirmation step in the UI before replacing data (two-step inline confirmation, accessible and testable). |
| Q5 | Where is the UI placed and when is it available? | New „Daten“ section in the Einstellungen view with „Daten exportieren“ and „Daten importieren“; available offline and regardless of whether a profile exists. |
| Q6 | What format and post-import behavior are required? | Single UTF-8 JSON backup file with a versioned envelope and `.json` extension; after a successful import, reload the app so all views reflect restored data. |
| Q7 | What happens if the post-commit persistence flush fails? | The replace transaction has already committed, so data changed in PGlite memory. Raise the distinct `BACKUP_FLUSH_FAILED` code with a German message stating the import was applied but could not be safely saved and may be lost on reload; show the existing alert, re-enable controls, keep the confirmation so the user can retry confirm or cancel, and do not reload automatically. Transaction failures before commit remain `BACKUP_IMPORT_FAILED` with the “no changes” message. |

### Assumptions (with impact if wrong)

| # | Assumption | Impact if wrong |
| --- | --- | --- |
| A1 | Single active tab / single PGlite connection remains the operating model (existing MVP A4). Import reloads only the current tab; other tabs are not notified. | Multi-tab coordination or cache invalidation would be needed; existing assumption remains. |
| A2 | Only exact backup format version `1` with the current schema version (`2`) is accepted; older/newer backup formats or schema versions are rejected with an unsupported-version error. | Backward/forward compatibility would require version adapters or backup migrations. |
| A3 | Backups include database row IDs and timestamps so relationships and history are preserved exactly. IDs must be positive safe integers and the single-profile `id = 1` schema is assumed. | Multi-profile or non-numeric-ID schemas would require a different format and import mapping. |
| A4 | A single backup file is limited to 20 MiB (`20 * 1024 * 1024` bytes) and must have a `.json` filename extension (case-insensitive). | Very large histories would need a larger limit, streaming, or chunked export/import. |
| A5 | Existing token + restored `baseUrl`/`model` means the current token will be used with the restored endpoint if AI is subsequently used. The UI note states that token stays while base URL/model are restored, so the user can review settings. | If product requires resetting the token on endpoint change, a different token policy and UI flow are needed. |
| A6 | A backup may contain a `pending` chat turn (for example if exported during an in-flight AI request); it is imported faithfully. Like an existing reload during a pending request, such a turn has no active request after reload. | If orphaned pending turns must be automatically resolved/rejected, a separate chat-lifecycle change is required. |
| A7 | Timestamps are exported as ISO-8601 UTC strings (`Date#toISOString()`); import accepts parseable ISO date-time strings and normalizes them to the same format. | Exact preservation of original timezone-offset text would require treating timestamps as opaque strings. |
| A8 | Target browsers (latest two major versions of Chrome/Edge/Firefox/Safari) support `Blob`, `URL.createObjectURL`, `<a download>`, `<input type="file">`, and `File#text()` for local export/import. | A fallback path or additional browser API would be required for older browsers. |
| A9 | The backup file is unencrypted plaintext JSON and contains private user data; file custody/security is the user's responsibility. | If confidentiality of backup files is required, encryption/password protection becomes a separate feature. |
| A10 | Vendored PGlite 0.6.4 suppresses `syncToFs()` while its transaction flag is set, including for its in-transaction COMMIT, so an immediate `location.reload()` on `idb://` can read stale persisted state. Import therefore awaits an explicit post-commit `local-store.flush()` (`raw.syncToFs()`) before reload. | If vendor behavior changes, the explicit flush remains safe/idempotent; if the flush were omitted or moved before commit, imported data could be lost on immediate reload. |

## 4. Functional Requirements

### FR-1: Export all user data as a versioned UTF-8 JSON backup

- Requirement: Provide a „Daten“ section in Einstellungen with a „Daten exportieren“ button and a permanent German token note. Export reads all user data in one read transaction, builds a versioned envelope, and downloads it as a single UTF-8 JSON file named `smarter-eat-backup-YYYY-MM-DD.json` with `.json` extension. The envelope contains `profile` (or `null`), `days`, `foodEntries`, `movementEntries`, `chatMessages`, `chatTurns`, `foodProposals`, `proposalItems`, and `inferenceConfig` (`baseUrl`, `model`, `updatedAt`) plus `format`, `formatVersion`, `schemaVersion`, and `exportedAt`. Export excludes `schema_migration` and must never read, include, log, or render `api_token`. Export works offline, without a profile, and without network access; export failures show a German error and re-enable the action.
- Acceptance criteria (Given/When/Then):
  - Given a profile, days/entries, chat messages/turns/proposals/items, and an inference config with token, when the user clicks „Daten exportieren“ online or offline in Einstellungen, then one `.json` download is triggered, its contents parse as UTF-8 JSON with `format: "smarter-eat-backup"`, `formatVersion: 1`, `schemaVersion: 2`, an ISO `exportedAt`, and all expected data arrays/objects; the token does not appear anywhere in the file and `schema_migration` is absent; a status message is shown and no network request is made.
  - Given a fresh install with no profile and no entries, when the user opens Einstellungen and clicks export, then the section is available and the downloaded envelope contains `profile: null`, empty data arrays, and the default inference config (`baseUrl`, `model`, `updatedAt`) without token.
  - Given the data layer/export call fails, when the user clicks export, then a German error is shown with `role="alert"`, no download occurs, the button becomes enabled again, and the app remains usable.
  - Given the „Daten“ section is rendered, then it always shows the German note that the API token is not exported, that the current token remains on import, and that the token must be re-entered in Einstellungen on another device.
- Priority: Must
- Verification: Unit tests for `exportData()` envelope/content/privacy/empty-data/error paths; Playwright e2e for download, filename, UTF-8 JSON content, offline export, no-profile export, token absence, status/error roles, and no third-party requests.

### FR-2: Validate import file and require explicit two-step inline confirmation

- Requirement: In the „Daten“ section, provide a labeled file input „Daten importieren“ accepting one `.json` backup file. On selection, the boundary checks `.json` extension and size (≤ 20 MiB), reads the file as UTF-8 text, parses and fully validates it through the backup control/entity **before any database mutation**, and either shows a German validation error or an inline confirmation area. Invalid/unsupported files show a German error, do not show confirmation, do not reload, and leave all existing data untouched. For a valid file, show an inline confirmation containing a warning that all existing data will be replaced, a summary of backup contents, „Import bestätigen“ and „Abbrechen“. Selecting a file or showing confirmation must not mutate data; confirming is required. Cancel clears the pending file/confirmation without changes and allows selecting the same file again. Validation errors also reset the file input so the same file can be retried. Busy state must be consistent: while an export is in progress, export and the file input are disabled; while a selected file is being read/validated, the file input and export are disabled; if a file `change` event is received while busy it is ignored without starting processing and the input value is reset so no stale selection remains; controls re-enable on completion or error. No `window.confirm`/dialog is used.
- Acceptance criteria (Given/When/Then):
  - Given an existing profile and data, when the user selects a valid backup file, then an inline confirmation (`data-import-confirmation`) appears with the replace warning, backup summary, „Import bestätigen“ and „Abbrechen“; existing database rows are unchanged, no reload occurs, and no dialog is shown.
  - Given the inline confirmation is visible, when the user clicks „Abbrechen“ (or re-selects a different file), then the confirmation is hidden/pending data discarded, no database rows change, no reload occurs, and the file input can be used again.
  - Given a file with wrong extension, excessive size, unreadable content, invalid JSON, wrong `format`, unsupported `formatVersion`/`schemaVersion`, missing/mistyped fields, constraint violations, duplicate IDs/dates, or dangling references, when selected, then a German error is shown in `data-import-error` with `role="alert"`, no confirmation is shown, no reload occurs, all existing rows remain unchanged, no `pageerror` occurs, and the file input is cleared for another attempt.
  - Given the user selects a valid file and double-clicks/presses confirm repeatedly, then only one import operation runs while busy; controls are disabled during processing.
  - Given export or file validation is in progress, when the user attempts to select a file (or a synthetic `change` event is dispatched), then the disabled state prevents competing actions (export and file input disabled during export/validation), no `prepareImport`/`importData` is called while busy, any ignored selection leaves the file input value empty/reset, and all controls re-enable after completion or error.
  - Given the confirmation or error is shown, then all text is German, control is keyboard-operable, status/error use `role="status"`/`role="alert"`, and no horizontal overflow occurs at 360px.
- Priority: Must
- Verification: Unit tests for `prepareImport` validation/error codes and no DB access; boundary unit tests for busy/disabled state and ignored-change reset; Playwright e2e for file selection, confirmation/cancel, invalid file matrix, no database mutation before confirm, repeated click guard, accessibility, 360px layout, and absence of native dialogs.

### FR-3: Atomically replace all user data on confirmed import, preserve token, reload app

- Requirement: When the user confirms a validated backup, `data-backup` control revalidates the prepared envelope and replaces all user data inside exactly one `local-store` transaction: delete all existing rows from `proposal_item`, `food_proposal`, `chat_turn`, `chat_message`, `food_entry`, `movement_entry`, `day`, and `profile`; insert backup rows with explicit IDs, timestamps, and relationships; update `inference_config` (`base_url`, `model`, `updated_at`) from the backup while preserving the currently stored `api_token` unchanged (or empty if no token/row existed); leave `schema_migration` untouched. Reset each table's `BIGSERIAL` sequence so subsequent inserts receive IDs greater than the maximum imported ID. After the replace transaction commits, `importData()` awaits `db.flush()` (`local-store.flush()`, which awaits PGlite `raw.syncToFs()`) before resolving so the committed data is persisted to `idb://` before any reload. On success (transaction committed and flush completed), show a German success status and reload the app so Today/History/Profile/Settings and chat render restored data. On any transaction failure before commit, roll back completely, keep all prior data and token unchanged, show the `BACKUP_IMPORT_FAILED` German error, do not reload, and re-enable controls. On a post-commit flush failure, the transaction stays committed (no rollback); throw `BACKUP_FLUSH_FAILED`, show the German error stating that the import was applied but could not be safely saved and may be lost on reload, do not reload automatically, and re-enable controls while keeping the confirmation available so the user can retry confirm (which re-runs the idempotent replace and flush) or cancel; no dedicated retry/reload button is added. Import works offline, on fresh installs, and when the backup has no profile.
- Acceptance criteria (Given/When/Then):
  - Given existing data and a different valid backup, when the user confirms import, then all prior user rows are replaced by exactly the backup rows (counts, content, IDs, timestamps, relationships, statuses, null vs 0 goal offsets, and null turn message references preserved); `schema_migration` rows remain unchanged; the page reloads; after reload Today, History, Profile, Settings, chat messages/proposals, and inference base URL/model reflect the backup; a new entry/message created after reload receives an ID greater than the highest imported ID without primary-key errors.
  - Given a device with a stored API token `T`, when importing a backup that has no token, then after reload the stored token is still `T` in PGlite (settings shows „Token gespeichert …“ placeholder, configured status reflects base URL/model/token) and `T` never appears in the backup, UI, DOM, console, or network traffic.
  - Given a fresh install with no stored token and a backup whose inference config has base URL/model, when importing, then base URL/model are restored, the token remains empty, and after reload AI is unconfigured (`KI ist nicht konfiguriert.`) until the user enters a token.
  - Given a backup with `profile: null` and empty data, when imported into a device with existing profile/data, then after reload the profile setup gate is shown and all user rows (profile/days/entries/chat/proposals) are empty except `schema_migration` and `inference_config`.
  - Given a forced failure during the import transaction after some deletes/inserts, when import fails, then prior profile, days, entries, chat, proposals, config, and token are all unchanged (rollback), `BACKUP_IMPORT_FAILED` is shown with the German error stating no data was changed, no reload occurs, and controls re-enable.
  - Given the replace transaction commits and `db.flush()` succeeds, when import completes, then `importData()` resolves only after the flush completes and the page reloads; an immediate reload on `idb://` (online or offline) shows the imported data.
  - Given the replace transaction commits but `db.flush()` rejects, when import completes, then `BACKUP_FLUSH_FAILED` is shown in `data-import-error` with `role="alert"` and the German message that the data was imported but could not be safely saved and may be lost on reload; no automatic reload occurs; export, file input, confirm, and cancel are re-enabled; the confirmation remains available so re-confirming retries the import and flush or cancel clears it; no rollback occurs.
  - Given the app is offline (service worker active) and the user imports a previously downloaded backup, then the import succeeds locally, reloads offline, and restored data is displayed.
- Priority: Must
- Verification: Unit tests with PGlite for full replace, token preservation, fresh install, no-profile backup, sequence reset, rollback via injected failure, `schema_migration` retention, offline-equivalent (control has no network), post-commit `flush()` ordering/await and flush-failure `BACKUP_FLUSH_FAILED`; local-store unit tests for `flush()`/`syncToFs()`; boundary unit tests for flush-error UI/retry; Playwright e2e for confirmation-to-reload flow, cross-context restore, existing-token preservation, reused IDs after reload, offline import/reload, profile-gate behavior, and immediate reload persistence.

### FR-4: Versioned backup envelope and strict validation/version contract

- Requirement: Define and enforce a single backup format contract: top-level envelope `{ format, formatVersion, schemaVersion, exportedAt, data }` with `format = "smarter-eat-backup"`, integer `formatVersion = 1`, integer `schemaVersion` equal to the running `SCHEMA_VERSION` (currently `2`), ISO timestamp `exportedAt`, and `data` with exactly the required keys `profile`, `days`, `foodEntries`, `movementEntries`, `chatMessages`, `chatTurns`, `foodProposals`, `proposalItems`, `inferenceConfig`. Validate field types, ranges, uniqueness, and referential integrity equivalent to schema v2 constraints before any write. `formatVersion` must be a number and safe integer; a missing/non-number/non-safe-integer value is malformed (`INVALID_BACKUP`), while any other safe integer is unsupported (`UNSUPPORTED_BACKUP_VERSION`). For `schemaVersion`, a missing value, `null`, object/array, or boolean is malformed (`INVALID_BACKUP`), while any present value not strictly equal to the expected safe-integer schema version — including numeric strings such as `"2"` and non-integer numbers such as `2.5` — is unsupported (`UNSUPPORTED_BACKUP_VERSION`). Reject malformed other content with `INVALID_BACKUP`. An `apiToken` property, if present in an imported file, is ignored and never used; exports never include it. No database migration is introduced.
- Acceptance criteria (Given/When/Then):
  - Given any exported backup, then its envelope/data keys, field names, camelCase field shapes, ISO timestamps, array ordering (IDs ascending; proposal items by proposal id/position), and `schemaVersion: 2` match Section 7.1.
  - Given a backup with a different `format`, malformed JSON, missing required key, wrong type, `ageYears: 0`, negative kcal, duplicate day date/id, dangling `dayId`/`messageId`/`proposalId`/`turnId`, duplicate non-null turn message references, duplicate `(proposalId, position)`, invalid status/source/role, or unparseable timestamp, when validated, then the appropriate `INVALID_BACKUP`/`INVALID_BACKUP_JSON` error is thrown and the database is not touched.
  - Given a backup with a safe-integer `formatVersion` other than `1` (e.g. `formatVersion: 2` or `0`), or a `schemaVersion` value not equal to the running schema version (e.g. `1`, `3`, numeric string `"2"`, `2.5`), when validated, then `UNSUPPORTED_BACKUP_VERSION` is thrown and no data changes.
  - Given a backup with missing/non-number/non-safe-integer `formatVersion` (e.g. `"1"`, `1.5`, `true`, `null`) or missing/null/object/array/boolean `schemaVersion`, when validated, then `INVALID_BACKUP` is thrown and no data changes.
  - Given a backup with `profile: null` and `days: []`, then validation succeeds; given `profile: null` with at least one day, or a day whose `profileId` is not `1`, then validation fails.
  - Given a backup containing `apiToken: "leak"` inside `inferenceConfig`, when validated/imported, then no error relies on it, it is not copied to the validated result, and the stored token remains unchanged.
  - Given export → import → export roundtrip of all supported data including `goalOffsetKcal: 0` vs `null`, entry sources, turn statuses, null turn message IDs, and resolved/pending proposals, then semantic content is identical.
- Priority: Must
- Verification: Unit tests for envelope constants, validation boundaries, referential/uniqueness/range checks, version errors, normalization, token-field ignoring, and roundtrip; e2e tests validate that exported files match the contract and tampered fixtures are rejected.

## 5. Non-Functional Requirements

### NFR-1: Security and privacy

- Requirement: The API token must not appear in exports, backup files, logs, DOM, console, localStorage/sessionStorage, Cache Storage, or error messages. The export query selects only `base_url`, `model`, `updated_at` from `inference_config` and never selects `api_token`; import reads the current token inside the transaction only to preserve it and never reads/uses any token-like field from the backup. Export/import perform no network requests; the download uses a local Blob URL. All new UI renders user/imported text via `textContent`/DOM nodes only (no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, or `console.*`). CSP in `index.html` remains unchanged. All SQL is static or uses `$1..$n` parameters; no user/import value is interpolated into SQL. New source code must not contain literal external URLs (use protocol checks such as `'http:'`/`'https:'`), preserving the existing security static scan.
- Measurable acceptance criteria: Exported JSON and Playwright token-leak report show the token absent from file, DOM, storage, cookies, cache, and console; export/import network log contains no third-party or new external requests; new source passes existing security static scan (no unsafe DOM/eval/console/literal URLs); reviewer audit confirms token is only read inside import transaction to preserve it and never logged/returned; ESLint passes.
- Verification method: Unit export/token tests; Playwright security/network/token-leak assertions; existing `security.spec.js`; reviewer code audit.

### NFR-2: Reliability and data integrity

- Requirement: Import validation completes before any write. Replacement is atomic in one transaction; failures roll back all changes including token and sequences must not cause data loss (sequence adjustments are last and only advance next IDs). Invalid/unsupported files never mutate data. Imported data preserves relationships, IDs, timestamps, statuses, and null values (`goalOffsetKcal: null`, null turn message IDs, `resolvedAt: null`). Export reads a consistent snapshot in one read transaction. After the import replace transaction commits, `importData()` awaits `local-store.flush()` (`raw.syncToFs()`) before resolving so committed data is persisted to `idb://` before reload; a flush failure throws the distinct `BACKUP_FLUSH_FAILED` and is never misreported as a rolled-back `BACKUP_IMPORT_FAILED`. Errors map to German feedback and cause no unhandled rejections/page errors.
- Measurable acceptance criteria: Forced transaction failure after deletes/inserts leaves every prior row and token unchanged and rejects `BACKUP_IMPORT_FAILED`; invalid file matrix leaves all table row counts/content unchanged; `schema_migration` is unchanged; re-importing the same backup is deterministic/idempotent in content; creating a new day/entry/chat row after import succeeds (sequence reset tested); successful import calls `db.flush()` after commit and resolves only after it completes, and an immediate reload on `idb://` shows the imported rows; a rejecting `db.flush()` after commit rejects `BACKUP_FLUSH_FAILED` (committed in-memory rows retained), triggers no automatic reload, shows the accurate German alert, and re-enables controls; no `pageerror` or unhandled rejection in normal/error flows.
- Verification method: Unit PGlite transaction/rollback/roundtrip/sequence tests; local-store `flush()`/`syncToFs()` unit tests; control post-commit flush ordering/success/failure tests; Playwright immediate reload/offline persistence and negative flows with diagnostics; reviewer audit of transaction boundaries and SQL.

### NFR-3: Offline PWA compatibility, subpath operation, and maintainability of runtime assets

- Requirement: Export and import work fully offline and regardless of profile existence. New runtime modules are native ES modules under `src/smarter-eat/data-backup/`, use relative URLs, and are added to `sw.js` `PRECACHE_URLS`; `CACHE_VERSION` is incremented from `v3` to `v4`. No production bundler/build step or runtime dependency is added. The app continues to work under the `/smarter-eat/` subpath.
- Measurable acceptance criteria: `PRECACHE_URLS` exactly covers all runtime files including the three new data-backup modules; cache name reflects new version; offline export downloads and offline import+reload succeed after service worker activation; all runtime URLs are relative; `package.json` has no production dependencies/build script; existing offline/PWA and compatibility tests pass.
- Verification method: Static precache/version tests (`offline-pwa.spec.js`), Playwright offline/subpath flows, reviewer static audit.

### NFR-4: Accessibility and German UX

- Requirement: The „Daten“ section uses semantic headings, a labelled section, labelled file input, native buttons with visible focus, `role="status"` for status messages and `role="alert"` for errors, keyboard-operable confirmation, and clear focus management (after successful file validation, focus moves into/onto the confirmation heading or confirm button; after cancel, focus returns to the file input). All user-visible text is German, no native dialogs are used, and the layout has no horizontal overflow at 360px. Target WCAG 2.2 AA-oriented behavior consistent with the existing app.
- Measurable acceptance criteria: Axe scan on Einstellungen with Daten section and confirmation reports no serious/critical violations; keyboard-only user can select file (via file input), confirm, and cancel; labels/test hooks present; error/status roles correct; no horizontal overflow at 360px; German labels asserted.
- Verification method: Playwright + `@axe-core/playwright`, keyboard/focus/viewport tests, reviewer.

### NFR-5: Performance and responsiveness

- Requirement: File reading, JSON parsing/validation, export serialization, and database replacement are asynchronous and do not block UI rendering; busy states disable duplicate/conflicting actions with consistent disabled states (export button and file input during export or validation; export button, file input, confirm, and cancel during import) and ignore-with-reset any file change received while busy. Typical local datasets export and import responsively.
- Measurable acceptance criteria: In the Playwright test environment with seeded representative data (profile, multiple days/entries and chat/proposals), clicking export produces the download within 2 seconds; after confirming import, the page reloads and restored Today view renders within 5 seconds; UI shows disabled/busy controls during operations (file input and export disabled during export/validation; all controls re-enabled on completion/error; a forced change event while busy does not process the file and leaves input value empty); no synchronous long-running loops in boundary/control.
- Verification method: Playwright timing/busy-state assertions for export and import+reload; boundary unit tests for disabled states and ignored change reset; reviewer inspection of async flow.

### NFR-6: Maintainability, BCE placement, and quality gates

- Requirement: The feature is implemented as a new `data-backup` BC (Boundary → own Control → own Entity/local-store), composed by `app-shell`; existing domain BCs are not coupled to `data-backup`. `local-store` receives only the additive `flush()` persistence helper (no schema/migration change). All SQL uses prepared parameters or static statements; schema changes are not introduced. `npm run check` passes after tester updates; control/entity coverage stays ≥80% lines; duplication ≤5%; ESLint rules (unsafe DOM/eval) pass.
- Measurable acceptance criteria: File placement matches Section 6; no boundary business logic or SQL; no control imports from other domain BCs except `local-store`; `local-store` diff is limited to additive `flush()`/adapter wiring; `npm run lint`, `npm run duplication`, `npm run test:unit`, `npm run test:e2e`, `npm audit --omit=dev --audit-level=high`, and `npm run check` pass; coverage report ≥80% lines for new control/entity; README documents export/import and updated reset guidance.
- Verification method: Quality-gate commands, coverage/duplication reports, reviewer structural audit.

## 6. BCE Architecture

### Business components overview

| BC | Status (new/extended/existing) | Responsibility | Layers used |
| --- | --- | --- | --- |
| `data-backup` | New | Versioned backup envelope contract, export snapshot of all user data, validation of import files, atomic replace import with token preservation and sequence reset. | Boundary, Control, Entity |
| `app-shell` | Extended | Compose the new „Daten“ section in the Einstellungen route with clean ready/destroy handling; construct/inject `dataBackup` control. | Boundary only |
| `local-store` | Extended | Provides PGlite adapter, transactions, and `SCHEMA_VERSION`; adds additive post-commit `flush()` (`raw.syncToFs()`) for import durability; no schema/migration change. | Boundary only |
| `profile` | Existing | Unchanged; its data is exported/restored by `data-backup` through tables and used by views after reload. | Boundary, Control, Entity |
| `inference-settings` | Existing | Unchanged; `base_url`/`model` exported/restored, `api_token` preserved on import, token UI note lives in data-backup boundary. | Boundary, Control, Entity |
| `daily-log` | Existing | Unchanged; days/entries exported/restored and displayed by existing views after reload. | Boundary, Control, Entity |
| `chat-nutrition` | Existing | Unchanged; messages/turns/proposals/items exported/restored and displayed by existing views after reload. | Boundary, Control, Entity |

Dependency rules: boundaries call only their own BC control; controls may use their own entities and the `local-store` boundary (including `db.flush()` after import commit). `data-backup` is a cross-cutting data portability BC and intentionally reads/writes the schema v2 tables directly through `local-store` inside one transaction rather than extending every domain control with backup APIs. No other domain BC depends on `data-backup`; only `app-shell` imports and composes it.

### `data-backup` (new)

- **Boundary** — `backup-section.js`:
  - Internal constants: `MAX_IMPORT_FILE_BYTES = 20 * 1024 * 1024`; `DEFAULT_FILENAME_PREFIX = 'smarter-eat-backup-'`.
  - Exports `backupErrorMessage(error)` mapping typed error codes to German messages per Section 7.4.
  - Exports `mountDataBackupSection(container, { dataBackup, reload = () => globalThis.location.reload(), download = defaultDownload } = {})` returning `{ element, ready, destroy }`.
  - Renders `<section class="data-section" data-testid="data-section">` with heading `Daten`, description, token note, export block and import block. Uses `textContent` and DOM nodes only.
  - **Export handler**: clear status/error → busy → disable export button and file input → `dataBackup.exportData()` → serialize `JSON.stringify(envelope, null, 2) + '\n'` → derive filename `smarter-eat-backup-${envelope.exportedAt.slice(0, 10)}.json` → invoke injected `download(filename, json)` → status `Sicherung wurde exportiert.` On error show mapped German message, keep app usable. In all cases re-enable export button and file input unless disposed. No online check.
  - **Default download helper** (`downloadJsonFile(filename, text)`): creates `Blob([text], { type: 'application/json;charset=utf-8' })`, temporary object URL via `URL.createObjectURL`, temporary `<a download=filename>`, clicks it, removes it, and revokes URL. Uses DOM APIs only.
  - **Import file selection handler**: guard disposed/busy; if a `change` event arrives while busy, ignore it and reset the file input value so no stale selection remains; reset confirmation/status/error; obtain first file; validate extension `.json` (case-insensitive) and `file.size <= MAX_IMPORT_FILE_BYTES` (boundary constant `20 * 1024 * 1024`, i.e. 20 MiB), read `await file.text()` (read failure → `BACKUP_FILE_READ_FAILED`); call `dataBackup.prepareImport(text)` (parse + full validation, no DB writes). Busy state disables file input and export button while reading/validating. On error: clear pending, hide confirmation, show mapped German error in `data-import-error`, reset file input value; on success: store prepared envelope only in controller memory, render confirmation with warning + summary (`buildImportSummary(prepared)`), show `data-import-confirmation`, move focus to confirmation heading/confirm button. File input value may remain until cancel/confirm; controls re-enable unless disposed.
  - **Confirmation**: `<div data-testid="data-import-confirmation">` containing heading „Import bestätigen“, warning text (`Alle vorhandenen Daten werden durch die Sicherung ersetzt. Der aktuelle API-Token bleibt erhalten.`), summary (`Profil: vorhanden|keines · Tage: N · Essenseinträge: N · Bewegungseinträge: N · Chat-Nachrichten: N · Chat-Durchläufe: N · Vorschläge: N · Vorschlagseinträge: N` with `data-testid="data-import-summary"`), buttons `Import bestätigen` (`data-import-confirm`) and `Abbrechen` (`data-import-cancel`).
  - **Confirm handler**: guard pending/busy; disable export/file input/confirm/cancel; clear error; `await dataBackup.importData(pending)`; on success status `Daten importiert. Seite wird neu geladen …` then call `reload()`; on error (including `BACKUP_FLUSH_FAILED` after a committed transaction) show mapped German error, keep confirmation controls available and re-enable; no automatic reload. `BACKUP_FLUSH_FAILED` keeps the pending confirmation so re-confirming retries the idempotent replace and flush, or cancel clears it. Double invocation protected by busy flag and disposed check.
  - **Cancel handler**: clear pending, hide confirmation, clear its contents, clear error/status, reset file input value to allow re-selecting same file, restore focus to file input.
  - Status element `role="status"`; error elements class `error` and `role="alert"`; busy state uses native `disabled` attributes with consistent disable/re-enable of export button, file input, confirm, and cancel as applicable.
  - `ready: Promise.resolve()` (no initial async load; section is available without profile/online/AI configuration).
  - `destroy()` sets disposed flag and clears container; async handlers check disposed before DOM updates/reload.
- **Control** — `backup-management.js`:
  - Exports `createBackupManagement({ db, now = () => new Date(), schemaVersion = SCHEMA_VERSION } = {})`; requires `db`.
  - `exportData(): Promise<BackupEnvelope>`:
    - Runs selects inside one `db.transaction` read for a consistent snapshot.
    - Queries all user tables ordered deterministically: `profile` (id=1), `day` (id asc), `food_entry` (id asc), `movement_entry` (id asc), `chat_message` (id asc), `chat_turn` (id asc), `food_proposal` (id asc), `proposal_item` (proposal_id asc, position asc), and `SELECT base_url, model, updated_at FROM inference_config WHERE id = 1` (explicitly not `api_token`).
    - Maps rows to the camelCase envelope contract in Section 7.1: numeric IDs via `Number(...)`, nullable fields preserved (`null` for absent `goal_offset_kcal`, `user_message_id`, `assistant_message_id`, `error_kind`, `error_status`, `resolved_at`), timestamps normalized with `toIsoTimestamp` (`Date` or parseable string → `new Date(...).toISOString()`).
    - Missing `inference_config` row (should not occur after migration) or any read/normalization failure → wrap as typed `BACKUP_EXPORT_FAILED`; never include raw DB error or token in the error.
  - `prepareImport(text): BackupEnvelope`:
    - Requires string text; `JSON.parse` in try/catch; syntax failure → `INVALID_BACKUP_JSON`.
    - Calls `validateBackupDocument(parsed, { schemaVersion })` from its entity; returns the frozen normalized envelope. Performs no DB access.
  - `importData(prepared): Promise<void>`:
    - Revalidates input via `validateBackupDocument(prepared, { schemaVersion })` (defensive, ensures callers cannot bypass validation).
    - Runs one `db.transaction(async (tx) => ...)` in the order specified in Section 7.3, preserving `api_token` read at the start, deleting in FK-safe order, inserting in FK-safe order with explicit IDs/timestamps, updating `inference_config` base URL/model/updated timestamp without changing token, and resetting all seven `BIGSERIAL` sequences last.
    - After the transaction promise resolves (COMMIT complete), awaits `db.flush()` (provided by `local-store`; a defensive `typeof db.flush === 'function'` guard may remain for test doubles) before resolving, so committed data is persisted to `idb://` before reload.
    - Wraps any transaction/write error before commit as typed `BACKUP_IMPORT_FAILED` without leaking raw SQL/DB details; wraps a post-commit flush failure as typed `BACKUP_FLUSH_FAILED` (transaction already committed; no rollback); validation errors (if revalidation fails) propagate their own codes. Returns `undefined` only after the transaction commits and flush succeeds.
- **Entities** — `backup-document.js`:
  - Pure module (no DOM, browser, or DB access). Exports:
    - `BACKUP_FORMAT = 'smarter-eat-backup'`;
    - `BACKUP_FORMAT_VERSION = 1`;
    - `validateBackupDocument(document, { schemaVersion })` → frozen normalized envelope or throws typed error (`INVALID_BACKUP`, `UNSUPPORTED_BACKUP_VERSION`);
    - `toIsoTimestamp(value)` / internal helpers for export/validation if useful;
    - `buildBackupEnvelope({ data, exportedAt, schemaVersion })` optional composition helper for control.
  - Enforces all invariants in Section 7.2 (format/version, field types/ranges, timestamps, IDs, uniqueness, referential integrity) and returns only contract fields (ignoring unknown fields such as any imported `apiToken`).
  - Error helper produces `Error` objects with `.code` (`INVALID_BACKUP`, `UNSUPPORTED_BACKUP_VERSION`). Entity error messages are German/internal; boundary maps codes.
- **Dependencies / allowed calls**:
  - boundary → own control methods and browser APIs (`Blob`, anchor download, `File#text`); no SQL.
  - control → own entity, `local-store` `db`/transactions/`flush()`, and read-only `SCHEMA_VERSION` constant import from `local-store/boundary/migrations.js`.
  - entity → no imports from other BCs; mirrors schema v2 rules internally.
  - No other BC depends on `data-backup`.
- **File placement**:
  - `src/smarter-eat/data-backup/entity/backup-document.js`
  - `src/smarter-eat/data-backup/control/backup-management.js`
  - `src/smarter-eat/data-backup/boundary/backup-section.js`

### `app-shell` (extended)

- **Boundary** — `app-shell.js`:
  - Imports `createBackupManagement` and `mountDataBackupSection`; constructs `const dataBackup = createBackupManagement({ db })` once during `startApp`.
  - In the settings route, adds a third host `<div>` in `.settings-view` after the inference settings and app-cache hosts; mounts `mountDataBackupSection(dataHost, { dataBackup })`.
  - Settings controller `ready` awaits all three controllers' `ready` promises; `destroy()` destroys all three and clears main. No business logic or SQL added.
- Control / Entities: none (app-shell remains boundary-only).
- **File placement**: changed `src/smarter-eat/app-shell/boundary/app-shell.js`.

### `local-store` (existing, extended — additive `flush()` only)

- **Boundary** — `local-database.js`:
  - Keeps existing adapter behavior (`query`, `one`, `many`, `transaction`, `close`) and migrations/`SCHEMA_VERSION` (2) unchanged.
  - Adds `async flush()` to the returned adapter: `await raw.syncToFs()`, persisting the PGlite in-memory filesystem to the configured `dataDir` (`idb://smarter-eat`).
  - Rationale: vendored PGlite 0.6.4 skips `syncToFs()` while its transaction flag is set, including its in-transaction COMMIT, so resolving a `db.transaction` alone does not guarantee durability for an immediate `location.reload()` on `idb://`. Explicit post-commit sync is required for FR-3 durability and was validated by reload/offline/import coverage.
  - Callers: `data-backup` control `importData()` awaits `db.flush()` after its replace transaction commits; existing domain controls keep their current per-operation behavior.
- **Control / Entities**: none.
- **Dependencies / allowed calls**: none added beyond existing PGlite `raw`.
- **File placement**: changed `src/smarter-eat/local-store/boundary/local-database.js`.

### Other domain BCs (existing, unchanged)

- `profile`, `inference-settings`, `daily-log`, `chat-nutrition` require no production changes. Their tables are exported/restored by `data-backup`, and the post-import reload causes their existing views/controls to read the restored rows. `inference_config.api_token` is preserved in place; `inference-settings` UI then reflects whether token exists via existing `hasToken` behavior.

### Cross-component flows and contracts

1. **Export flow**: `app-shell` settings route mounts `backup-section` → user clicks `data-export` → boundary calls `dataBackup.exportData()` → control reads all tables in a read transaction (excluding token/schema_migration) → entity-shaped envelope → boundary serializes and downloads via injected `download` → status shown. No reload.
2. **Validation/confirmation flow**: user selects file at `data-import-file` → boundary checks `.json`/size/read error → `dataBackup.prepareImport(text)` parses JSON and validates with entity (pure, no DB) → on success boundary renders inline confirmation/summary; on failure shows German error and clears input. No data changes yet.
3. **Import replace flow**: user clicks `data-import-confirm` → boundary calls `dataBackup.importData(prepared)` → control revalidates → one `db.transaction`: read existing `api_token`; delete user tables in FK-safe order; insert backup rows with explicit IDs and timestamps; update `inference_config` preserving token; reset sequences → commit → control awaits `db.flush()` (`local-store.flush()` → PGlite `raw.syncToFs()`) so committed data is persisted to `idb://` → boundary shows status and calls `reload()` only after `importData()` resolves.
4. **Post-reload flow**: app bootstrap initializes PGlite (no migration needed) → Today view loads profile/day/entries from restored and flushed DB; nav to Verlauf/Profil/Einstellungen/chat renders restored data; `inference-settings` sees restored base URL/model plus preserved token (or unconfigured on fresh install).
5. **Failure flow**:
   - Validation error before transaction or SQL/transaction error before commit → rollback if transaction started → boundary shows German alert (`BACKUP_IMPORT_FAILED` for transaction/write failure), re-enables controls, no reload; existing pages/tables remain intact.
   - Post-commit `db.flush()` failure → transaction remains committed (in-memory PGlite data changed) → control throws `BACKUP_FLUSH_FAILED` → boundary shows the accurate German alert, keeps confirmation available, re-enables controls, does not reload automatically; user may retry confirm (idempotent replace + flush) or cancel.
6. **Service worker flow**: `sw.js` installs new cache with all runtime modules; offline reload after import serves new modules and local data.

## 7. Data and Interface Contracts

### 7.1 Backup envelope format (formatVersion 1, schemaVersion 2)

Single UTF-8 JSON file, pretty-printed by boundary, `.json` extension. Field names are camelCase. Unknown extra fields are ignored (only contract fields are copied); `apiToken` is never part of the contract and is never read.

```json
{
  "format": "smarter-eat-backup",
  "formatVersion": 1,
  "schemaVersion": 2,
  "exportedAt": "2026-05-15T10:00:00.000Z",
  "data": {
    "profile": {
      "sex": "male",
      "ageYears": 30,
      "heightCm": 180,
      "weightKg": 80,
      "goalOffsetKcal": null,
      "updatedAt": "2026-05-15T09:55:00.000Z"
    },
    "days": [
      {
        "id": 1,
        "dayDate": "2026-05-15",
        "profileId": 1,
        "snapshotSex": "male",
        "snapshotAgeYears": 30,
        "snapshotHeightCm": 180,
        "snapshotWeightKg": 80,
        "restingEnergyKcal": 1780,
        "goalOffsetKcal": null,
        "createdAt": "2026-05-15T08:00:00.000Z",
        "updatedAt": "2026-05-15T10:00:00.000Z"
      }
    ],
    "foodEntries": [
      {
        "id": 1,
        "dayId": 1,
        "description": "Apfel",
        "kcal": 80,
        "source": "manual",
        "createdAt": "2026-05-15T09:00:00.000Z",
        "updatedAt": "2026-05-15T09:00:00.000Z"
      }
    ],
    "movementEntries": [
      {
        "id": 1,
        "dayId": 1,
        "description": "30 Minuten Joggen",
        "kcal": 300,
        "source": "ai",
        "createdAt": "2026-05-15T09:05:00.000Z",
        "updatedAt": "2026-05-15T09:05:00.000Z"
      }
    ],
    "chatMessages": [
      {
        "id": 1,
        "role": "user",
        "content": "Ich hatte einen Apfel",
        "createdAt": "2026-05-15T09:10:00.000Z"
      }
    ],
    "chatTurns": [
      {
        "id": 1,
        "userMessageId": 1,
        "assistantMessageId": null,
        "targetDate": "2026-05-15",
        "status": "failed",
        "errorKind": "network",
        "errorStatus": null,
        "createdAt": "2026-05-15T09:10:00.100Z",
        "updatedAt": "2026-05-15T09:10:01.000Z"
      }
    ],
    "foodProposals": [
      {
        "id": 1,
        "turnId": 1,
        "status": "discarded",
        "createdAt": "2026-05-15T09:10:00.200Z",
        "resolvedAt": "2026-05-15T09:20:00.000Z"
      }
    ],
    "proposalItems": [
      {
        "id": 1,
        "proposalId": 1,
        "kind": "food",
        "description": "Haferflocken mit Milch",
        "kcal": 350,
        "position": 0
      }
    ],
    "inferenceConfig": {
      "baseUrl": "https://router.huggingface.co/v1",
      "model": "test-model",
      "updatedAt": "2026-05-15T08:30:00.000Z"
    }
  }
}
```

Envelope rules:

- `profile` is `null` or a single profile object (never an array; single-profile schema).
- Arrays are always present (empty arrays for no rows). `inferenceConfig` is always an object (migration seeds one row).
- Export array ordering: table rows by ascending `id`; `proposalItems` by `proposalId` ascending then `position` ascending.
- `profile` excludes DB `id` (always 1); `days.profileId` must be `1`.
- Excluded by design: `schema_migration` rows, any DB sequence state, and `inference_config.api_token`.

### 7.2 Validation invariants

All validation occurs in `validateBackupDocument(document, { schemaVersion })` before any mutation. Numbers are strict JSON numbers (no numeric strings); timestamps must be parseable strings normalized to ISO UTC.

| Area | Invariants |
| --- | --- |
| Envelope | Root is a non-null, non-array object; `format === "smarter-eat-backup"`; `formatVersion` must be a number (`typeof number`) and safe integer — missing/non-number/non-safe-integer values (e.g. `undefined`, `null`, `"1"`, `1.5`, `NaN`, `Infinity`, `true`) → `INVALID_BACKUP`, while any other safe integer (e.g. `0`, `2`, `-1`) → `UNSUPPORTED_BACKUP_VERSION`; `schemaVersion` missing, `null`, object/array, or boolean → `INVALID_BACKUP`, while any present value not strictly equal to the expected safe-integer schema version (including numeric strings such as `"2"` and non-integer numbers such as `2.5`) → `UNSUPPORTED_BACKUP_VERSION`; `schemaVersion` option, if provided, must be a safe integer or validation throws `INVALID_BACKUP`; `exportedAt` is a valid timestamp string; `data` is a non-null non-array object with all required keys. |
| IDs | Every entity `id` is a positive safe integer and unique within its table (`days`, `foodEntries`, `movementEntries`, `chatMessages`, `chatTurns`, `foodProposals`, `proposalItems`). |
| Timestamps | `updatedAt`/`createdAt` are required valid timestamp strings for their entities; `resolvedAt` is `null` or valid timestamp string. All are normalized to ISO UTC. |
| Profile | `null` or object: `sex ∈ {"male","female"}`; `ageYears` integer 1..120; `heightCm` integer 50..250; `weightKg` finite number 20..400; `goalOffsetKcal` null or integer −5000..5000; `updatedAt` timestamp. |
| Days | `dayDate` matches `YYYY-MM-DD` and is a real calendar date; unique across days. `profileId === 1`. If `days` is non-empty, `profile` must be non-null. Snapshot: `snapshotSex ∈ {"male","female"}`, `snapshotAgeYears` int 1..120, `snapshotHeightCm` int 50..250, `snapshotWeightKg` finite 20..400, `restingEnergyKcal` int ≥ 0; `goalOffsetKcal` null or int −5000..5000; timestamps valid. |
| Entries | `dayId` must reference an existing day id; `description` string with `length <= 200` and `trim().length >= 1`; `kcal` integer 0..20000; `source ∈ {"ai","manual"}`; timestamps valid. Same rules for food and movement. |
| Chat messages | `role ∈ {"user","assistant"}`; `content` string with `length <= 10000` and `trim().length >= 1`; `createdAt` valid. |
| Chat turns | `userMessageId` and `assistantMessageId` are `null` or reference existing `chatMessages` ids. Non-null `userMessageId` values are unique across turns; non-null `assistantMessageId` values are unique across turns (matches UNIQUE constraints; multiple `null`s allowed). `targetDate` valid calendar date. `status ∈ {"pending","answered","failed","manual","dismissed"}`. `errorKind` null or one of `{"unconfigured","offline","network","timeout","http","invalid_response"}`. `errorStatus` null or integer. Valid timestamps. Null message references are valid even with answered/failed/manual/dismissed status (chat-clear state). |
| Proposals | `turnId` references existing `chatTurns` id and is unique across proposals; `status ∈ {"pending","confirmed","discarded"}`; `createdAt` valid; `resolvedAt` null or valid timestamp. |
| Proposal items | `proposalId` references existing `foodProposals` id; `kind ∈ {"food","movement"}`; `description` length ≤ 200 and trimmed length ≥ 1; `kcal` integer 0..20000; `position` integer ≥ 0; `(proposalId, position)` unique. |
| Inference config | Object with `baseUrl` string: trimmed, length 1..2048, valid `http:`/`https:` URL with hostname, normalized by stripping trailing slashes; strip-result 1..2048. `model` string trimmed length 0..200. `updatedAt` valid timestamp. Any `apiToken`/extra fields ignored and not returned. |
| Orphans/dangling references | Every child reference (`dayId`, `userMessageId`, `assistantMessageId`, `turnId`, `proposalId`) must resolve; `profileId` must equal 1. No orphans allowed. |

Validation failures (other than version mismatch) throw an Error with `.code = 'INVALID_BACKUP'` and a German internal message. JSON syntax failure is handled by control with `.code = 'INVALID_BACKUP_JSON'`.

### 7.3 Import transaction, token preservation, sequences

`importData(prepared)` executes inside exactly one `db.transaction(async (tx) => { ... })` with static SQL constants and `$1..$n` parameters only (no table-name or value interpolation):

1. **Read current token**: `SELECT api_token FROM inference_config WHERE id = 1`; `const preservedToken = row?.api_token ?? ''`. Token stays in local variable only; never returned/logged/rendered.
2. **Delete existing user data** in FK-safe order:
   `DELETE FROM proposal_item;`
   `DELETE FROM food_proposal;`
   `DELETE FROM chat_turn;`
   `DELETE FROM chat_message;`
   `DELETE FROM food_entry;`
   `DELETE FROM movement_entry;`
   `DELETE FROM day;`
   `DELETE FROM profile;`
   Do not delete `schema_migration` or `inference_config`.
3. **Insert backup data** in FK-safe order with explicit `id` and timestamp values, using static `INSERT` statements per table with parameter arrays:
   profile (if non-null) → days → food entries → movement entries → chat messages → chat turns → food proposals → proposal items.
   - `profile`: `id = 1`, `sex`, `age_years`, `height_cm`, `weight_kg`, `goal_offset_kcal`, `updated_at`.
   - `day`: `id`, `day_date`, `profile_id`, snapshot columns, `resting_energy_kcal`, `goal_offset_kcal`, `created_at`, `updated_at`.
   - `food_entry` / `movement_entry`: `id`, `day_id`, `description`, `kcal`, `source`, `created_at`, `updated_at`.
   - `chat_message`: `id`, `role`, `content`, `created_at`.
   - `chat_turn`: `id`, `user_message_id`, `assistant_message_id`, `target_date`, `status`, `error_kind`, `error_status`, `created_at`, `updated_at` (null message IDs and null `error_kind`/`error_status` bound as SQL NULL).
   - `food_proposal`: `id`, `turn_id`, `status`, `created_at`, `resolved_at`.
   - `proposal_item`: `id`, `proposal_id`, `kind`, `description`, `kcal`, `position`.
4. **Update inference config while preserving token**:
   - If row exists (normal): `UPDATE inference_config SET base_url = $1, model = $2, updated_at = $3 WHERE id = 1` with `[baseUrl, model, updatedAt]`; `api_token` column untouched.
   - If no row existed (defensive): `INSERT INTO inference_config (id, base_url, api_token, model, updated_at) VALUES (1, $1, $2, $3, $4)` with `[baseUrl, preservedToken, model, updatedAt]`.
5. **Reset sequences** (last step; static SQL per table, no interpolation). For each of `day`, `food_entry`, `movement_entry`, `chat_message`, `chat_turn`, `food_proposal`, `proposal_item`:
   ```sql
   SELECT setval(pg_get_serial_sequence('<table>', 'id'), COALESCE((SELECT MAX(id) FROM <table>), 0) + 1, false)
   ```
   (written as seven static statements; `<table>` is a literal string in each static SQL constant, not template interpolation). This makes the next generated ID `maxImportedId + 1` (or `1` for an empty table).
6. **Commit**. Any transaction error before commit rolls back all data changes; sequence `setval` changes are not transactional in PostgreSQL but occur last and only affect future ID values (no data loss; documented residual behavior in Section 11).
7. **Post-commit persistence sync (`flush`)**. After `db.transaction(...)` resolves (COMMIT completed), `importData()` awaits `db.flush()` (`local-store.flush()` awaits PGlite `raw.syncToFs()`) before resolving. Vendored PGlite 0.6.4 skips `syncToFs()` while the transaction flag is set, including for its in-transaction COMMIT, so without this explicit post-commit sync an immediate `location.reload()` on `idb://` can read stale persisted state and lose the imported data. The flush runs only after commit and never rolls back committed data. `importData()` resolves only after flush succeeds; the boundary reloads only after that resolution. If flush fails/rejects after commit, `importData()` throws `BACKUP_FLUSH_FAILED` (not `BACKUP_IMPORT_FAILED`): the in-memory PGlite rows remain changed, the boundary shows the accurate German error, does not reload automatically, re-enables controls, and keeps the confirmation for retry/cancel.

### 7.4 Control/boundary API and error codes

```text
data-backup/control/backup-management:
  createBackupManagement({ db, now = () => new Date(), schemaVersion = SCHEMA_VERSION }):
    exportData(): Promise<BackupEnvelope>
    prepareImport(text: string): BackupEnvelope   // JSON parse + validate; no DB access
    importData(prepared: BackupEnvelope): Promise<void>  // revalidate + atomic replace

data-backup/boundary/backup-section:
  backupErrorMessage(error): string
  mountDataBackupSection(container, { dataBackup, reload?, download? }):
    { element, ready, destroy }

data-backup/entity/backup-document:
  BACKUP_FORMAT, BACKUP_FORMAT_VERSION
  validateBackupDocument(document, { schemaVersion }): BackupEnvelope

local-store/boundary/local-database:
  createLocalDatabase({ PGliteClass, dataDir }): adapter {
    query, one, many, transaction, close,
    flush(): Promise<void>  // awaits raw.syncToFs() to persist PGlite FS to idb://
  }
```

Error codes and stable German messages:

| Code | Raised by | German UI message |
| --- | --- | --- |
| `BACKUP_FILE_TYPE` | Boundary (extension check) | `Bitte wähle eine JSON-Datei (.json) aus.` |
| `BACKUP_FILE_TOO_LARGE` | Boundary (size check) | `Die ausgewählte Datei ist zu groß für den Import.` |
| `BACKUP_FILE_READ_FAILED` | Boundary (`file.text()` failure) | `Die ausgewählte Datei konnte nicht gelesen werden.` |
| `INVALID_BACKUP_JSON` | Control (`JSON.parse`) | `Die ausgewählte Datei ist keine gültige JSON-Datei.` |
| `UNSUPPORTED_BACKUP_VERSION` | Entity (format/schema version mismatch) | `Diese Sicherungsdatei wird von dieser App-Version nicht unterstützt.` |
| `INVALID_BACKUP` | Entity (shape/range/relation violations) | `Die Sicherungsdatei ist ungültig oder beschädigt. Es wurden keine Daten verändert.` |
| `BACKUP_IMPORT_FAILED` | Control (transaction/write failure before commit) | `Der Import ist fehlgeschlagen. Deine vorhandenen Daten wurden nicht verändert.` |
| `BACKUP_FLUSH_FAILED` | Control (post-commit `db.flush()` failure) | `Die Daten wurden importiert, konnten aber nicht sicher gespeichert werden. Beim Neuladen der Seite gehen sie möglicherweise verloren. Die Seite wird nicht automatisch neu geladen.` |
| `BACKUP_EXPORT_FAILED` | Control (read/mapping failure) | `Der Export ist fehlgeschlagen. Bitte versuche es erneut.` |

`backupErrorMessage(error)` maps any unknown error/missing code to `Der Vorgang ist fehlgeschlagen. Bitte versuche es erneut.` Error objects shown to UI never include raw SQL/DB/token details.

Error semantics boundary: `BACKUP_IMPORT_FAILED` is used only for transaction/write failures before commit (rollback completed, existing data unchanged). `BACKUP_FLUSH_FAILED` is used only after the replace transaction committed; the boundary shows the alert, does not reload automatically, re-enables export/file input/confirm/cancel, and keeps the pending confirmation so the user can retry confirm (which re-runs the idempotent replace and flush) or cancel. No dedicated retry/reload button is added; manual reload is possible but the message warns imported data may not survive it.

### 7.5 UI contract and test hooks

Stable German labels:

- Section heading: `Daten`; description: `Hier kannst du alle lokal gespeicherten Daten als Sicherung exportieren oder eine Sicherung wiederherstellen.`
- Permanent token note (`data-testid="data-token-note"`): `Der API-Token wird aus Sicherheitsgründen nicht exportiert. Beim Import bleibt der aktuell gespeicherte Token erhalten, während Basis-URL und Modell aus der Sicherung übernommen werden. Auf einem anderen Gerät musst du den Token in den Einstellungen erneut eingeben.`
- Export: button `Daten exportieren`; success status `Sicherung wurde exportiert.`
- Import: file input label `Daten importieren` (input hint/aria description `Backup-Datei (.json) auswählen`); confirmation heading `Import bestätigen`; confirmation warning `Alle vorhandenen Daten werden durch die Sicherung ersetzt. Der aktuelle API-Token bleibt erhalten.`; buttons `Import bestätigen` and `Abbrechen`; success status `Daten importiert. Seite wird neu geladen …`.
- Summary line format: `Profil: vorhanden|keines · Tage: N · Essenseinträge: N · Bewegungseinträge: N · Chat-Nachrichten: N · Chat-Durchläufe: N · Vorschläge: N · Vorschlagseinträge: N`.

Test hooks (`data-testid`):

| Hook | Element / purpose |
| --- | --- |
| `data-section` | `<section class="data-section">` |
| `data-token-note` | permanent token explanation paragraph |
| `data-export` | export button |
| `data-export-status` | export success status (`role="status"`) |
| `data-export-error` | export error (`role="alert"`, `.error`) |
| `data-import-file` | `<input type="file" accept=".json,application/json">` |
| `data-import-confirmation` | inline confirmation container (hidden/absent until valid file) |
| `data-import-summary` | backup summary line inside confirmation |
| `data-import-confirm` | confirm import button |
| `data-import-cancel` | cancel button |
| `data-import-status` | import success status (`role="status"`) |
| `data-import-error` | import validation/import error (`role="alert"`, `.error`) |

No `window.confirm`/`alert`/`prompt`; no dialogs. Buttons use native `disabled` during busy operations. Confirmation is inline within the Daten section, in keyboard DOM order (file input → confirmation → confirm/cancel).

Busy state contract: while export is running, export and file input are disabled; while a selected file is being read/validated, file input and export are disabled; while import is running, export, file input, confirm, and cancel are disabled. A file `change` event while busy is ignored and the input value is cleared so no stale selection remains. Controls re-enable on success/error; on `BACKUP_FLUSH_FAILED`, the confirmation remains visible and no automatic reload occurs.

## 8. Implementation Plan

Ownership: **implementer owns production files and production configuration only** (never tests, test fixtures/configs, test data, or `docs/handoffs/**`). **Tester owns `tests/**` only** (test code, test configs, static server, fixtures) and never modifies production files.

Ordered production changes:

1. **Backup entity contract** — create `src/smarter-eat/data-backup/entity/backup-document.js`.
   - Implement constants (`BACKUP_FORMAT`, `BACKUP_FORMAT_VERSION`), timestamp normalization helper, error creation, and `validateBackupDocument(document, { schemaVersion })` with all invariants from Section 7.2.
   - Return only contract fields; ignore `apiToken`/unknown fields; freeze normalized result. No DOM/browser/DB/console/URL literals.

2. **Local-store additive persistence helper** — modify `src/smarter-eat/local-store/boundary/local-database.js`.
   - Add `async flush()` to the returned adapter that awaits `raw.syncToFs()` to persist the PGlite filesystem to `dataDir` (`idb://smarter-eat`).
   - Keep existing `query`/`one`/`many`/`transaction`/`close` behavior, migrations, and `SCHEMA_VERSION` unchanged (schema stays v2, no migration).
   - Rationale: vendored PGlite 0.6.4 skips `syncToFs()` while a transaction flag is set (including its in-transaction COMMIT), so an explicit post-commit flush is required for FR-3 durability.

3. **Backup control** — create `src/smarter-eat/data-backup/control/backup-management.js`.
   - Implement `createBackupManagement({ db, now, schemaVersion = SCHEMA_VERSION })`.
   - Implement `exportData()` with static SELECTs in a read transaction, row→camelCase mapping, ISO timestamp normalization, explicit exclusion of `api_token` and `schema_migration`, and `BACKUP_EXPORT_FAILED` wrapping.
   - Implement `prepareImport(text)` with JSON parse (`INVALID_BACKUP_JSON`) + entity validation.
   - Implement `importData(prepared)` with defensive revalidation, single transaction, FK-safe deletes/inserts, token preservation read/update (including defensive insert), static per-table SQL with parameters, and static sequence-reset statements; after the transaction resolves, await `db.flush()` (the real local-store adapter always provides it; a defensive `typeof db.flush === 'function'` guard may remain for test doubles). Map transaction/write errors before commit to `BACKUP_IMPORT_FAILED` and post-commit flush failures to `BACKUP_FLUSH_FAILED` in separate error scopes.
   - All SQL lines must be static or parameterized (no `${}` interpolation).

4. **Backup boundary UI** — create `src/smarter-eat/data-backup/boundary/backup-section.js`.
   - Implement `backupErrorMessage` (including `BACKUP_FLUSH_FAILED`), default Blob download helper, `mountDataBackupSection` with export/import blocks, token note, file validation/reading, inline two-step confirmation, summary, cancel/reset behavior, busy/disposed guards, roles/status/errors, and reload only after successful import.
   - Implement consistent busy disabled states: disable export and file input during export; disable file input and export during file read/validation; disable export/file input/confirm/cancel during import; ignore-with-reset file changes received while busy; re-enable controls on completion/error; on `BACKUP_FLUSH_FAILED` keep confirmation visible and do not reload automatically.
   - Use only `textContent`/DOM nodes; no dialogs/console/URL literals; include all test hooks from Section 7.5.

5. **App-shell composition** — modify `src/smarter-eat/app-shell/boundary/app-shell.js`.
   - Import `createBackupManagement` and `mountDataBackupSection`; construct `dataBackup` during startup.
   - Add data host/controller in the settings route, include its `ready` in combined ready promise and destroy it in `destroy()`.

6. **Styles** — modify `styles/app.css`.
   - Add `.data-section` to the existing section spacing/card selector groups (same visual pattern as `.app-cache-section`); add minimal styles for the file input, confirmation container, action rows, and summary text; preserve focus styles and 360px responsiveness.

7. **Service worker** — modify `sw.js`.
   - Bump `CACHE_VERSION` from `'v3'` to `'v4'`.
   - Add relative entries to `PRECACHE_URLS`: `./src/smarter-eat/data-backup/boundary/backup-section.js`, `./src/smarter-eat/data-backup/control/backup-management.js`, `./src/smarter-eat/data-backup/entity/backup-document.js`.

8. **Documentation** — modify `README.md`.
   - Add export/import to the feature list; document backup scope, no-token policy, replace-on-import behavior, and UI location.
   - Replace the statement that reset requires clearing browser data / no export-import exists with the new backup/reset guidance.
   - Add `data-backup` to the BCE architecture table/summary and note the updated cache version discipline if version referenced.

Likely production files (new/changed):
- New: `src/smarter-eat/data-backup/entity/backup-document.js`, `src/smarter-eat/data-backup/control/backup-management.js`, `src/smarter-eat/data-backup/boundary/backup-section.js`
- Changed: `src/smarter-eat/local-store/boundary/local-database.js` (additive `flush()` only), `src/smarter-eat/app-shell/boundary/app-shell.js`, `sw.js`, `styles/app.css`, `README.md`
- Unchanged by design: `src/smarter-eat/local-store/boundary/migrations.js` (schema/migrations stay v2), all other BC files except the additive `local-store` flush, `index.html`, `manifest.webmanifest`, `package.json`
- Do not modify any file under `tests/**` or `docs/handoffs/**`.

## 9. Test Plan and Traceability

Ownership: **tester owns `tests/**` only**; tester must not modify production or handoffs. Tests must be deterministic, isolated (fresh PGlite memory/Playwright context per test; fixed clock where relevant), and traceable by requirement IDs in test names/comments.

### 9.1 Existing tests to consider

- `tests/e2e/offline-pwa.spec.js` dynamically derives `CACHE_VERSION` from `sw.js` and asserts `PRECACHE_URLS` equals all runtime files under `src/`; adding the three new modules and bumping `CACHE_VERSION` is required, no hard-coded update expected beyond production.
- `tests/e2e/security.spec.js` scans all `src/` files for `console.*`, unsafe DOM/eval, and literal external URLs; new modules must comply (use `'http:'`/`'https:'` protocol checks, no literal URLs).
- `tests/e2e/accessibility.spec.js` covers Einstellungen including app-cache and 360px overflow; extend/verify new Daten section and confirmation state.
- `tests/unit/local-store/local-database.test.js`, `data-integrity.spec.js`, `app-shell.spec.js`, `performance.spec.js` expect schema version 2 / migrations `[1,2]`; this feature adds **no migration**, so those expectations remain valid; extend `local-database.test.js` with focused `flush()` unit tests because `local-database.js` changes additively.
- New test files planned: `tests/unit/data-backup/backup-document.test.js`, `tests/unit/data-backup/backup-management.test.js`, `tests/e2e/data-import-export.spec.js` (boundary unit `tests/unit/data-backup/backup-section.test.js` is recommended following the fake-DOM pattern of `tests/unit/app-shell/app-cache.test.js`).

### 9.2 Required scenarios (happy, negative, boundary, regression)

**Unit — local-store (`tests/unit/local-store/local-database.test.js`):**
- `flush()` is exposed on the adapter, calls the underlying PGlite `raw.syncToFs()` exactly once, and resolves only after `syncToFs` completes (use a PGlite subclass/spy or controlled raw stub with deferred sync).
- `flush()` propagates rejection from `syncToFs` without masking; a later `flush()` can be retried; existing schema v2/migration/transaction tests remain unchanged.

**Unit — entity (`tests/unit/data-backup/backup-document.test.js`):**
- Valid minimal envelope with `profile: null`, empty arrays, valid `inferenceConfig` accepted; result frozen/normalized; timestamps normalized to ISO UTC.
- Format/version errors: wrong `format`; `formatVersion` missing/non-number/non-safe-integer (`undefined`, `null`, `"1"`, `1.5`, `NaN`, `Infinity`, `true`) → `INVALID_BACKUP`; safe-integer `formatVersion` mismatch (`0`, `2`, `-1`) → `UNSUPPORTED_BACKUP_VERSION`; `schemaVersion` missing/null/object/array/boolean → `INVALID_BACKUP`; `schemaVersion` mismatch including `1`, `3`, numeric string `"2"`, `2.5` → `UNSUPPORTED_BACKUP_VERSION`; invalid `schemaVersion` option (`"2"`, `2.5`, `NaN`) → `INVALID_BACKUP`; malformed `exportedAt`.
- Profile validation boundaries: absent (`null`) valid; sex invalid; age 0/1/120/121; height 49/50/250/251; weight 19.9/20/400/400.1; goal offset −5001/−5000/0/5000/5001/null.
- Day validation: invalid calendar dates (`2026-02-30`), non-`YYYY-MM-DD`; `profileId !== 1`; days present with `profile: null`; duplicate day dates/ids; snapshot field boundaries; negative resting energy; null vs 0 goal.
- Entry validation: duplicate ids; dangling `dayId`; description empty/whitespace/200/201 chars; kcal −1/0/20000/20001/non-integer; source invalid; invalid timestamps. Same for movement.
- Chat validation: message role invalid, content empty/whitespace/10000/10001; turn references missing message; duplicate non-null `userMessageId`/`assistantMessageId`; multiple `null` refs allowed; turn status/errorKind/errorStatus boundaries; null refs with answered/failed states accepted (chat-clear case); invalid `targetDate`.
- Proposal validation: missing/duplicate turn reference; duplicate `turnId`; status invalid; invalid `resolvedAt`; proposal item missing proposal, invalid kind/kcal/position, duplicate `(proposalId, position)`; valid multi-position ordering preserved.
- Inference config: missing/invalid URL, non-http(s) protocol, empty/too-long URL/model, trailing slash normalization; `apiToken` property ignored and absent from result; non-object config rejected.
- Unknown extra properties ignored; input object not mutated; all error objects expose correct `.code`.

**Unit — control with PGlite (`tests/unit/data-backup/backup-management.test.js`):**
- Seed full dataset: profile (including explicit `goalOffset: 0` vs `null`), past + today days with snapshots, food/movement entries (`ai` and `manual`), chat messages, turns in all statuses including null message references (after chat clear), pending/confirmed/discarded proposals, proposal items, inference config with token. `exportData()`: assert envelope format/version/schemaVersion/exportedAt, all arrays/content/IDs/timestamps/relations preserved, ordering deterministic, inference config has baseUrl/model/updatedAt, `api_token` absent from serialized JSON, `schema_migration` absent, and `api_token` column is never selected/leaked.
- Empty DB export: `profile: null`, empty arrays, default inference config; no error.
- Export failure path: inject DB/query failure → `BACKUP_EXPORT_FAILED`, no token/details leaked.
- `prepareImport`: roundtrip `JSON.stringify(exportData())` accepted with identical content; invalid JSON → `INVALID_BACKUP_JSON`; unsupported versions → `UNSUPPORTED_BACKUP_VERSION`; invalid data → `INVALID_BACKUP`; assert no DB mutation occurs on validation errors (existing rows unchanged).
- Replace import: existing DB A (different profile/days/entries/chat/proposals/config/token) imports backup B → all A user rows gone, exactly B rows present with IDs/timestamps/relations/statuses; token from A preserved (not B/none); config baseUrl/model/updatedAt from B; `schema_migration` rows `[1,2]` unchanged; repeated import of same backup yields same content (idempotent content).
- Post-commit flush success/order: wrapped/spy `db` with deferred `flush` proves `importData` calls `flush` once after the transaction commit, does not call `flush` when the transaction fails, and resolves only after the deferred flush resolves.
- Post-commit flush failure: wrapped `db` whose transaction succeeds and `flush` rejects → `BACKUP_FLUSH_FAILED` (not `BACKUP_IMPORT_FAILED`), no raw error/token leak; committed backup rows remain in PGlite memory; retrying after a recovered flush succeeds.
- Fresh install import: empty DB with default config token `''` imports backup with config baseUrl/model → profile/data restored, baseUrl/model restored, token remains `''`; config unconfigured as expected.
- Backup without profile: import into DB with profile/data → all profile/days/entries/chat/proposals cleared; config restored; token preserved; export afterwards yields `profile: null`/empty arrays.
- Token preservation matrix: existing token non-empty + backup (no token) → token unchanged; existing token `''` + backup → remains `''`; crafted backup with `inferenceConfig.apiToken: "evil"` → ignored, stored token unchanged.
- Null/boundary data roundtrip: null goal offsets, explicit 0 goal offsets, null turn message references, null `resolvedAt`, empty chat, proposal item positions, unicode/SQL/HTML payload strings preserved literally.
- Sequence reset: import backup with high explicit IDs (e.g., day id 50, entry id 500, chat message id 900, proposal id 70) into fresh DB; then use normal controls (`dayLog.addFoodEntry`, `chat.sendMessage`, proposal insert) and assert new IDs are greater than imported maxima with no PK conflicts; also empty import → next IDs start at 1.
- Forced transaction failure: wrap `db`/executor to throw after deletes and some inserts (or during final sequence/config update) → rejects `BACKUP_IMPORT_FAILED`; every original table row and token restored/unchanged; no partial backup rows; no raw DB error message exposed; `flush` is not called.
- Wrong `importData` input bypassing `prepareImport`: invalid envelope rejected by revalidation with no deletions.

**Boundary unit (`tests/unit/data-backup/backup-section.test.js`, fake DOM pattern):**
- `backupErrorMessage` mappings for all codes including `BACKUP_FLUSH_FAILED` exact message + unknown fallback.
- Export click invokes injected `download` with filename `smarter-eat-backup-YYYY-MM-DD.json` and JSON text; busy disables export button and file input; failure shows alert and re-enables both.
- Busy/disabled state: during file read/validation export button and file input are disabled; a synthetic `change` while busy (export or validation) is ignored, does not call `prepareImport`/`importData`, and resets input value; controls re-enable after success/error.
- File selection: invalid extension/size/read error/validation error shows error, clears file input, no confirmation; valid file invokes `prepareImport`, renders confirmation/summary, no `importData` call until confirm.
- Confirm calls `importData` once, status then injected `reload`; failure shows error and re-enables; `BACKUP_FLUSH_FAILED` shows exact alert message, no reload, keeps confirmation visible and controls re-enabled so retry confirm/cancel works; cancel clears pending and restores focus/file input; double-click guarded.

**Playwright e2e (`tests/e2e/data-import-export.spec.js`):**
- **UI placement/availability/offline/no-profile**: fresh app without profile → nav Einstellungen available; `data-section` visible with heading `Daten`, token note, export button, labeled import input („Daten importieren“); offline (with SW active) export click downloads valid JSON with `profile: null`. With profile and seeded data offline → same controls work.
- **Export content & privacy**: seed profile, today + past entries (food/movement), chat clarification + proposal (pending + confirmed), config with token via UI; click export; capture Playwright download; assert filename regex `^smarter-eat-backup-\d{4}-\d{2}-\d{2}\.json$`; parse UTF-8 JSON; assert contract keys/values, all rows/content/timestamps/IDs, no `api_token`/token string anywhere, no `schema_migration`, no page errors, no third-party requests, no dialogs; status role/text.
- **Import two-step/cancel**: export fixture; change existing data; select exported file via `data-import-file`; assert confirmation visible with summary and warning, existing data still rendered/unchanged before confirm, no reload marker lost; click `data-import-cancel` → confirmation hidden, file input reset, existing data unchanged, no reload; re-select same file succeeds.
- **Import replace + reload + full view restoration**: seed device with data A; prepare backup B (different profile, past/today days, entries, chat messages/turns/proposals/items, config baseUrl/model); import B; confirm; observe reload; verify Today, History (past day), Profile, Settings base URL/model/status reflect B; old A data gone; chat messages/proposals render; `schema_migration` not needed in backup; import works without window dialogs. Immediate reload on `idb://` renders imported rows, demonstrating post-commit flush persistence.
- **Token preservation / cross-device**: Device A token `token-A` exports backup; Device B (fresh Playwright context) imports after configuring no token → baseUrl/model restored, token empty, status `KI ist nicht konfiguriert.`, token note visible; then enter token manually and verify AI configured. Device C configures token `token-C` and imports Device A backup → baseUrl/model from A, stored token still `token-C` (settings placeholder shows stored token; configured state reflects non-empty token; optional stub AI request `Authorization: Bearer token-C`). Token strings absent from downloaded file and DOM/cache/console.
- **Profile-less / empty backup**: import backup containing `profile: null` into device with data → after reload profile gate visible, Today/History no old entries; config restored/token preserved.
- **Invalid/unsupported file matrix (negative)**: wrong extension (`.txt`), invalid JSON, empty file, wrong `format`, `formatVersion: 2`, `schemaVersion: 1`/`3`/numeric string `"2"` (→ unsupported), missing/null `schemaVersion` (→ invalid), missing `data` key, profile null with days, dangling `dayId`, duplicate day id/date, duplicate non-null turn message ids, malformed status/source, out-of-range kcal/fields, oversized file check (stub File/`size`), unreadable file simulation; for each: German error in `data-import-error` with `role="alert"`, no confirmation, no reload, existing data and profile unchanged, input reset for retry, zero `pageerror`, existing controls accessible. Include a file containing `apiToken` and verify token preserved/not echoed.
- **Atomic failure and flush failure (e2e where feasible; unit covers rollback/flush)**: if production `importData` can be induced to fail via a controlled page override/injected failure, verify `BACKUP_IMPORT_FAILED` alert, no reload, existing data intact; if post-commit `flush` rejection is injectable, verify `BACKUP_FLUSH_FAILED` exact alert, no automatic reload, confirmation retained, controls re-enabled; otherwise unit/boundary tests are authoritative and e2e covers no partial state via invalid files and reload durability.
- **Offline import/reload + PWA**: after SW active, go offline, export backup (download succeeds), modify/import it, reload offline; restored views render; no external requests. Static assertion new modules in `PRECACHE_URLS` and cache version bumped; existing `offline-pwa.spec.js` passes.
- **Security/XSS/SQL**: backup containing malicious `<img src=x onerror=...>`, quote/SQL payload descriptions/messages and unicode; import and verify rendered as literal text in Today/History/chat (no `img`, no script execution, no CSP violation, tables intact, no `pageerror`); token leak report remains clean.
- **Accessibility/keyboard/viewport/German**: axe on Einstellungen with Daten section and during confirmation → no serious/critical; keyboard reaches file input/export/confirm/cancel; focus moves to confirmation after valid selection and back to file input after cancel; roles/labels asserted; 360px no horizontal overflow; no native dialogs.
- **Performance**: representative dataset export download < 2s; import confirm → reloaded Today view within 5s; busy controls disabled while operation runs (including file input during export/validation; ignored change leaves input empty).
- **Regression**: existing cache/chat reset, inference settings, chat flow/fallback, history, profile, offline/PWA, data-integrity, security, compatibility, accessibility suites continue passing; `settings-view` still contains AI settings and App-Cache sections alongside Daten; app still loads under `/smarter-eat/`.

### 9.3 Traceability matrix

| Requirement | Planned tests (files/cases) |
| --- | --- |
| FR-1 | `backup-management.test.js` export full/empty/error/no-token/no-schema_migration/ordering; `backup-document.test.js` envelope contract; `data-import-export.spec.js` UI export download/offline/no-profile/token/privacy/status/error/no network; boundary unit export/download/busy/error |
| FR-2 | `backup-document.test.js` validation boundaries/version codes; `backup-management.test.js` `prepareImport` roundtrip/error/no-mutation; boundary unit confirmation/cancel/error/busy/disabled state/ignored-change reset; `data-import-export.spec.js` confirmation/cancel/reselect/invalid matrix/no dialogs/keyboard/axe/360px |
| FR-3 | `local-database.test.js` `flush()`/`syncToFs()`; `backup-management.test.js` replace/token/fresh/no-profile/schema_migration/sequence/rollback/roundtrip/post-commit flush order/flush failure; boundary unit `BACKUP_FLUSH_FAILED` UI/retry/controls; `data-import-export.spec.js` confirm reload/immediate reload persistence/views restored/cross-device token/fresh token empty/offline/reused IDs/no partial state |
| FR-4 | `backup-document.test.js` all envelope/field/range/ref/unique/version/token-field/roundtrip cases (including `formatVersion` vs `schemaVersion` type/mismatch classification); `backup-management.test.js` export shape + import revalidation; e2e exported-file contract and tampered files |
| NFR-1 | `backup-management.test.js` token absent/no log; `data-import-export.spec.js` token in download/DOM/storage/cache/console/network; existing `security.spec.js` static scan; boundary unit no console/unsafe DOM; reviewer SQL audit |
| NFR-2 | `local-database.test.js` `flush()` success/rejection; `backup-management.test.js` rollback/atomicity/no-mutation/sequences/idempotent content/preserved relations/post-commit flush durability/flush-failure distinction; `data-import-export.spec.js` invalid matrix no change + immediate/offline reload persistence + diagnostics no `pageerror`; reviewer transaction/SQL audit |
| NFR-3 | `offline-pwa.spec.js` precache/version exact; `data-import-export.spec.js` offline export/import/reload + subpath; `compatibility.spec.js` subpath; reviewer no-build/relative-URL audit |
| NFR-4 | `accessibility.spec.js` extended e2e axe/keyboard/360px/German; `data-import-export.spec.js` roles/focus/confirmation/labels/no dialogs; boundary unit semantic hooks |
| NFR-5 | `data-import-export.spec.js` export/import timing + busy disabled states; boundary unit busy/disabled/ignored-change reset; `performance.spec.js` regression; reviewer async-flow audit |
| NFR-6 | `npm run check` (`lint`, `duplication`, `test:unit`, `test:e2e`, `audit`); coverage report ≥80% lines for new control/entity; reviewer BCE/file-placement/SQL/token/README and additive-only `local-store` flush audit |

## 10. Quality Gates and Verification

Repository instructions (AGENT.md) require BCE structure, CI/CD with code-quality checks and automated tests, and prepared statements for all database access. Concrete gates:

```bash
npm ci
npm run lint                 # ESLint: 0 errors; forbidden unsafe DOM/eval, no console; no unused vars
npm run duplication          # jscpd in src/ <= 5% duplication
npm run test:unit            # Vitest unit tests; control/entity coverage >= 80% lines
npm run test:e2e             # Playwright Chromium e2e against tests/static-server.mjs at /smarter-eat/
npm audit --omit=dev --audit-level=high   # production dependency vulnerability gate
npm run check                # lint + duplication + unit + e2e + audit (CI command)
```

Verification notes:
- Functional verification: Section 9 tests map FR-1…FR-4, including happy paths, negative (malformed/unsupported/tampered files, forced pre-commit transaction failure, post-commit flush failure, token handling, busy-state races), boundary (empty backup, profile null, 0 vs null goal, null turn message refs, duplicate/uniqueness edges, max sizes/kcal/ages, sequence boundaries, version type vs mismatch classification), and regression (existing feature suites, schema version unchanged, settings composition).
- Non-functional verification: token/network/static scan (NFR-1), transaction rollback/no-mutation/sequence reliability plus post-commit flush durability and distinct flush-failure semantics (NFR-2), offline/subpath/precache/version (NFR-3), axe/keyboard/focus/roles/360px/German (NFR-4), timing/consistent busy/disabled states (NFR-5), lint/duplication/coverage/audit/BCE/SQL audit (NFR-6).
- Static/manual verification: reviewer confirms new modules are native relative-URL ES modules; `data-backup` boundary has no SQL/business logic; `local-database.js` only adds additive `flush()` awaiting `raw.syncToFs()` (schema/migrations unchanged at v2); control uses only static/parameterized SQL, never selects/logs `api_token` in export, awaits `flush()` after import commit, and separates `BACKUP_IMPORT_FAILED` (pre-commit transaction failure) from `BACKUP_FLUSH_FAILED` (post-commit flush failure); boundary maps all error codes including `BACKUP_FLUSH_FAILED` to the exact German message, keeps confirmation on flush failure without automatic reload, and enforces consistent disabled states plus ignored-change input reset while busy; entity validates all invariants including exact `formatVersion`/`schemaVersion` classification; no `innerHTML`/`console`/literal external URLs in new code; `sw.js` `CACHE_VERSION` bumped and all new runtime files precached; no migration added; README updated; implementer did not modify `tests/**`, tester did not modify production files.

## 11. Risks, Edge Cases, and Rollout/Rollback

Risks and edge cases:
- **Token not portable by design**: Restoring on another device leaves AI unconfigured until the user enters a token; restoring on the same device keeps the old token and applies restored base URL/model. The permanent UI note explains this. Backup files are unencrypted plaintext JSON containing private data; users must store them securely (A9).
- **Token + changed base URL**: On an existing device, a preserved token will be sent to the restored `baseUrl` on future AI requests. UI warns that token remains while base URL/model are restored; if this is undesirable, user can clear/replace token in Einstellungen before using AI. No automatic token reset per clarification Q2.
- **Orphaned pending chat turn**: A backup captured during an in-flight AI request contains `pending`; after import/reload no request exists, and existing chat lifecycle may block new sends/clear similarly to a reload during a pending request. Not introduced or altered by this feature; documented residual edge case (A6). Users can still clear only if pending guard allows; recovery would require a separate chat-lifecycle design.
- **Post-commit flush failure**: If `raw.syncToFs()` rejects after the replace transaction committed, the transaction cannot be rolled back; imported data exists in PGlite memory but durability to `idb://` is uncertain. The distinct `BACKUP_FLUSH_FAILED` error tells the user the import was applied but may not survive reload, no automatic reload occurs, and confirmation remains for retry confirm/cancel (retry re-runs idempotent replace + flush). Manual reload may revert to older persisted state. Do not reuse `BACKUP_IMPORT_FAILED` here because its “no changes” message would be false. Covered by local-store/control/boundary unit tests and (where injectable) e2e.
- **PGlite transaction sync behavior**: Vendored PGlite 0.6.4 skips `syncToFs()` while its transaction flag is set, including in-transaction COMMIT. The explicit post-commit `flush()` is required so immediate reload on `idb://` does not lose imported data (A10). If future vendor updates change sync behavior, the explicit flush remains safe/idempotent; removing it would reintroduce data-loss risk.
- **Busy-state input race**: If export/validation is in progress and the file input remains interactive, a selection can be silently ignored with a stale input value. The boundary contract disables export/file input consistently while busy and ignores-with-reset any incoming change; tests cover disabled state and ignored-change reset.
- **Sequence reset failure/rollback semantics**: PostgreSQL `setval` changes are not transactional. Resets run last, after all inserts; if commit subsequently fails, data rolls back and sequences may be advanced (gaps in IDs) but no data is lost/corrupted. Tests cover next-ID collision avoidance on successful import.
- **Large backup size / memory**: 20 MiB cap bounds file size; file text, parse, and transaction run in memory and could be slow on low-end devices. If exceeded, user gets `BACKUP_FILE_TOO_LARGE` without state change. If future histories routinely exceed cap, increase limit or stream (A4).
- **Browser download/file APIs**: Export relies on anchor `download` with Blob URL; some browsers may restrict downloads without user activation (click supplies activation) or in private modes. If a browser silently blocks download, status might show success; residual compatibility risk. Import relies on `File#text()` (A8).
- **Version compatibility**: Old backups or backups from future schema/format versions are rejected (`UNSUPPORTED_BACKUP_VERSION`). Rolling forward with schema migrations requires updating backup format/adapters; rolling back to pre-feature app is safe because DB schema is unchanged (v2) and old app ignores new UI; existing users' data remains readable.
- **Concurrent tabs/writes**: No multi-tab synchronization (A1); an import in one tab does not notify other tabs. Another tab may hold stale in-memory state and overwrite data if it writes later.
- **Import replaces all data including profile**: Importing a backup without a profile intentionally clears the current profile and returns to the profile gate. Confirmation summary shows `Profil: keines` so the user can see this before confirming (Q3/Q5).
- **Service worker caching**: Forgetting to add new modules to `PRECACHE_URLS` or bump `CACHE_VERSION` would break offline use of the Daten section; existing `offline-pwa` test enforces exact precache coverage and dynamic cache version.
- **Validation/schema drift**: Backup invariant rules duplicate schema constraints; if future migrations change tables/constraints, `backup-document.js` and backup format version must be updated together. Schema remains v2 for this feature.

Rollout/rollback:
- Static deployment via existing Pages workflow after `npm run check`; no backend, no schema migration, no feature flags.
- Existing clients load the new app shell when the service worker cache version changes; old cached v3 caches are removed on activation.
- Rollback is redeploying the prior static commit; browser PGlite data/schema v2 remains fully compatible with the old app. Backup files created with format/schema v1/v2 are plain data and unaffected.
- No data migration required; users can export before rollback if desired.

## 12. Open Questions

None

## 13. Handoff Checklist

- [x] Implementer knows production-only scope and will not modify tests.
- [x] Tester knows test-only scope and will not modify production.
- [x] Every FR and NFR has objective acceptance criteria and a verification method.
- [x] Reviewer can verify each requirement from the design and test evidence.
