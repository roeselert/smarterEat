# Verification Report — Daten exportieren und importieren

- **Feature slug:** `data-import-export`
- **Date:** 2026-12-28
- **Design handoff:** `docs/handoffs/data-import-export/design.md`
- **Overall status:** **PASS** (tester PASS, reviewer APPROVED; `npm run check` passes)

## 1. Summary

Added an import/export feature to smarterEat: a new **„Daten“** section in Einstellungen with **„Daten exportieren“** and **„Daten importieren“**.

- Export downloads a versioned UTF-8 JSON backup (`smarter-eat-backup-YYYY-MM-DD.json`) containing all user data (profile, days, food/movement entries, chat messages/turns, proposals/items, inference base URL/model) plus format/schema metadata. `schema_migration` rows and `api_token` are excluded.
- Import validates the selected file fully before any database mutation, requires a two-step German inline confirmation, then atomically replaces all user data in one transaction while preserving the currently stored API token (empty on a fresh install). Sequences are reset, committed data is durably flushed to IndexedDB via the new additive `local-store.flush()`, and the app reloads.
- Invalid/unsupported files leave existing data untouched. Post-commit flush failures are reported distinctly (`BACKUP_FLUSH_FAILED`) without claiming data was unchanged.
- No schema migration was added; schema remains v2. Service worker `CACHE_VERSION` was bumped `v3` → `v4` with all new modules precached.

The pre-existing untracked `dist/` directory (from another branch) was deleted at the user's explicit request; after removal, `npm run lint` and `npm run check` fully pass.

## 2. Changed Production Files

New business component `data-backup` (BCE):
- `src/smarter-eat/data-backup/entity/backup-document.js` — pure format/validation entity (`BACKUP_FORMAT`, `BACKUP_FORMAT_VERSION`, `toIsoTimestamp`, `validateBackupDocument`, `buildBackupEnvelope`); enforces all schema-v2 field/range/uniqueness/reference/version invariants and returns a frozen contract-only envelope, ignoring unknown/`apiToken` fields.
- `src/smarter-eat/data-backup/control/backup-management.js` — `createBackupManagement`; read-transaction `exportData` with static SQL (never selects `api_token`/`schema_migration`), `prepareImport` (JSON parse + validation, no DB access), atomic replace `importData` (FK-safe deletes/inserts with explicit IDs/timestamps, token preservation, static `setval` sequence resets), post-commit `db.flush()`, typed error separation (`BACKUP_IMPORT_FAILED` vs `BACKUP_FLUSH_FAILED`).
- `src/smarter-eat/data-backup/boundary/backup-section.js` — `backupErrorMessage`, `mountDataBackupSection`, German „Daten“ UI, Blob download, file extension/size/read validation, inline confirmation/summary/cancel/focus, consistent busy/disabled states with ignored-change input reset, test hooks.

Modified production files:
- `src/smarter-eat/local-store/boundary/local-database.js` — additive `async flush()` awaiting PGlite `raw.syncToFs()` (required because vendored PGlite 0.6.4 skips `syncToFs` during in-transaction COMMIT; without it immediate reload lost imported data). No schema/migration change.
- `src/smarter-eat/app-shell/boundary/app-shell.js` — constructs `dataBackup`, mounts the Daten section in Einstellungen, includes its `ready` and `destroy`.
- `styles/app.css` — `.data-section` and confirmation/summary/file-input styles, 360px-safe.
- `sw.js` — `CACHE_VERSION` `'v3'` → `'v4'`; three new data-backup modules added to `PRECACHE_URLS`.
- `README.md` — export/import documentation, token policy, replace/reload behavior, reset guidance, `data-backup` BCE entry.

No production changes outside this scope. All other domain BCs (`profile`, `inference-settings`, `daily-log`, `chat-nutrition`) are unchanged.

## 3. Tests Added/Changed

Tester-owned files only (`tests/**`):
- `tests/unit/data-backup/backup-document.test.js` — envelope/version/schema validation, field/range/uniqueness/reference invariants, normalization, `apiToken`/unknown-field stripping, freezing, `toIsoTimestamp`, `buildBackupEnvelope` (FR-4, NFR-1, NFR-2).
- `tests/unit/data-backup/backup-management.test.js` — full/empty export, ordering, token/schema_migration exclusion, export failure wrapping, `prepareImport` roundtrip/errors/no DB access, replace/rollback/token preservation/fresh install/profile-less, sequence reset, idempotent roundtrip, flush ordering/await, flush-failure `BACKUP_FLUSH_FAILED` with committed rows retained and retry (FR-1…FR-4, NFR-1, NFR-2).
- `tests/unit/data-backup/backup-section.test.js` — German error mappings including `BACKUP_FLUSH_FAILED`, section structure/hooks/roles/token note, default Blob download, busy/disabled states and ignored-with-reset changes, extension/size/read/validation failures, inline confirmation/summary/focus/cancel/reselect, confirm success/failure/destroy guards, flush-failure alert/no reload/retained confirmation/retry/cancel (FR-1…FR-3, NFR-1, NFR-4, NFR-5).
- `tests/unit/local-store/local-database.test.js` — focused `flush()` tests: calls `raw.syncToFs()` once, awaits deferred sync, propagates rejection unmasked, retry works, queries remain usable (FR-3, NFR-2).
- `tests/helpers/backup.js` — valid/profile-less backup fixtures, download/file-selection helpers, token leak report.
- `tests/e2e/data-import-export.spec.js` — 13 e2e tests: offline/no-profile export, export failure, full export contract/privacy/network/no dialogs/token leak, cancel/reselect, confirm+reload restoration/busy controls/sequence reuse, cross-context token preservation, profile-less restore, invalid/unsupported file matrix, XSS/SQL/apiToken payload handling, offline import/reload + SW precache/version/README, busy-state contract, flush-failure injection (no auto reload, confirmation retained, retry/cancel), axe/keyboard/focus/360px (FR-1…FR-4, NFR-1…NFR-5).

Existing test updated by tester:
- `tests/e2e/data-import-export.spec.js` assertions corrected where the original tests were wrong: proposal item descriptions are input values (`toHaveValue` on `proposal-item-description`), and past-day vs today food entries are asserted in their respective views.

## 4. Commands and Results (final)

Run with Node 22 (`/opt/node22/bin` on PATH), from `/root/projects/smarterEat`:

- `npm run check` — **PASS** (exit 0):
  - `npm run lint` — PASS (0 errors)
  - `npm run duplication` — PASS (11 clones, 2.57% duplicated lines ≤ 5%)
  - `npm run test:unit` — PASS (20 files, 220 tests)
  - `npm run test:e2e` — PASS (99 tests)
  - `npm audit --omit=dev --audit-level=high` — PASS (0 vulnerabilities)
- `npx vitest run --config tests/vitest.config.js --coverage` — PASS (220 tests; 96.9% lines overall; `backup-management.js` 98.05% lines, `backup-document.js` 97.23% lines; threshold ≥80% met)
- `npx playwright test --config tests/playwright.config.js tests/e2e/data-import-export.spec.js` — PASS (13/13)
- `npx eslint tests src sw.js` — PASS (exit 0)

Note: before the user-requested deletion of the pre-existing untracked `dist/` folder, `npm run lint` and `tests/e2e/app-shell.spec.js` ("no bundler artifacts") failed solely because `dist/` existed. This was verified unrelated to the feature; after deletion, both pass.

## 5. Functional Requirements — Status and Evidence

| ID | Status | Evidence |
| --- | --- | --- |
| FR-1 Export backup | PASS | `backup-management.js` read transaction exports all user tables with deterministic ordering, excluding `api_token`/`schema_migration`; boundary downloads `smarter-eat-backup-YYYY-MM-DD.json` and shows German status/error; unit tests `backup-management.test.js`, `backup-section.test.js`, e2e export/offline/no-profile/privacy tests; README updated. |
| FR-2 Validate + two-step confirmation + busy states | PASS | Boundary `.json`/20 MiB/read checks, `prepareImport` before any mutation, inline German confirmation/summary/warning/cancel/focus, busy disabled states and ignored-change reset; unit `backup-document.test.js`, `backup-management.test.js`, `backup-section.test.js`, e2e confirmation/cancel/reselect/invalid matrix/busy/accessibility tests. |
| FR-3 Atomic replace, token preservation, flush durability, reload | PASS | Single transaction FK-safe replace, preserved current token, defensive config insert, static sequence resets, post-commit `db.flush()` via additive `local-store.flush()`; distinct `BACKUP_FLUSH_FAILED` semantics; unit replace/rollback/token/fresh/profile-less/sequence/flush tests, `local-database.test.js` flush tests, e2e confirm+reload/cross-context token/profile-less/offline/flush-failure tests. |
| FR-4 Versioned envelope + strict validation | PASS | `backup-document.js` enforces format/`formatVersion`/`schemaVersion` rules, field/range/unique/reference integrity, timestamp normalization, ignores unknown/`apiToken` fields, returns frozen envelope; `backup-document.test.js` boundary matrix; e2e exported contract and tampered-file matrix. |

## 6. Non-Functional Requirements — Status and Evidence

| ID | Status | Evidence |
| --- | --- | --- |
| NFR-1 Security/privacy | PASS | Export never selects `api_token`; token read only locally inside import transaction; static/parameterized SQL; DOM-safe rendering; no console/eval/literal URLs; token-leak/network/XSS tests and existing `security.spec.js` pass. |
| NFR-2 Reliability/data integrity | PASS | Validation precedes writes; single-transaction rollback verified; invalid files leave data untouched; deterministic idempotent re-import; sequence reset verified; flush called once after commit and import resolves only after it completes; flush failure distinct with committed data retained; no `pageerror`. |
| NFR-3 Offline PWA/subpath/no build | PASS | Native relative ES modules; `sw.js` `CACHE_VERSION` `v4` with all three new modules in `PRECACHE_URLS`; `offline-pwa.spec.js`, compatibility/subpath and offline import/reload e2e pass; no dependencies/build added. |
| NFR-4 Accessibility/German UX | PASS | Semantic section/heading, labelled file input, status/alert roles, keyboard-operable confirmation, focus management, German labels/messages, 360px-safe layout; `accessibility.spec.js` and e2e axe/keyboard/focus/360px tests pass. |
| NFR-5 Performance/busy states | PASS | Async flows with disabled busy controls; e2e timing assertions export < 2s and import+reload render < 5s; busy-state unit/e2e tests pass. |
| NFR-6 Maintainability/BCE/quality gates | PASS | BCE placement matches design; boundary has no SQL/business logic; control uses own entity + `local-store`; only `app-shell` composes `data-backup`; `local-store` diff is additive `flush()` only; coverage ≥80% (96.9% overall); duplication 2.57%; audit 0; `npm run check` passes; README updated. |

## 7. Reviewer Verdict

**APPROVED** (second review round, after first-round `CHANGES_REQUESTED` findings were resolved).

First-round findings resolved:
1. Design handoff updated to document the additive `local-store.flush()` persistence fix and rationale (PGlite in-transaction COMMIT skips `syncToFs`).
2. Post-commit flush failure separated from pre-commit transaction failure: new `BACKUP_FLUSH_FAILED` code with accurate German message, no auto reload, confirmation retained for retry/cancel, no false "data unchanged" claim.
3. Boundary busy states aligned: export disables export + file input, validation disables file input + export, ignored change while busy clears input.
4. Focused `local-database.flush()` unit tests added.
5. Design §7.2/§9.2 version-error classification aligned with tested behavior.

Non-blocking reviewer notes (no change required):
- Confirm/cancel remain visually enabled during an in-progress export when a confirmation is already visible; clicks are safely ignored by the busy guard and this matches the documented busy contract (optional UX polish).
- The e2e flush-failure harness patches a minified vendored PGlite class alias (`syncToFs`); it is page-only and passes, but could be brittle on future PGlite re-vendoring.

## 8. Unresolved Issues and Residual Risks

None blocking. Residual risks/notes documented in the design:
- Backups are unencrypted plaintext JSON; file custody is the user's responsibility.
- Imported data restores `baseUrl`/`model` from the backup while preserving the existing token; on a different device the token must be re-entered.
- PGlite `setval` sequence resets are non-transactional (run last, only affect future IDs).
- Single active tab remains the operating model; other tabs are not notified of an import.
- Backups captured during an in-flight AI request may contain `pending` chat turns (imported faithfully; existing reload lifecycle applies).
- `backup-document.js` duplicates schema-v2 constraints; future schema migrations must update the backup contract/version together.
