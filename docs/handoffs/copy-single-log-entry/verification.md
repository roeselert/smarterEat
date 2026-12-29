# Verification — copy-single-log-entry

- **Feature slug:** `copy-single-log-entry`
- **Date:** 2026-12-29
- **Design:** `docs/handoffs/copy-single-log-entry/design.md`
- **Overall status:** PASS — tester passed all suites; reviewer approved.

## Implementation summary

Replaced the whole-day copy action in the past-day detail view with per-entry copy buttons. Every food and movement row in the past-day view now has a native `Nach heute übernehmen` button that copies exactly that entry into today as an appended `source = 'manual'` row, using one transaction and refreshing today's snapshot from the current profile. The old day-level `Einträge in heute übernehmen` button, `copyEntriesToToday` control operation, `COPY_SQL`, and `NO_ENTRIES_TO_COPY` error mapping were removed. Shared German status/error feedback area was retained.

### Changed production files

- `src/smarter-eat/daily-log/control/day-log.js` — removed `COPY_SQL` and `copyEntriesToToday`; added transactional `copyEntry(kind, id)` plus `copyFoodEntryToToday` / `copyMovementEntryToToday` (ID lookup, past-date validation, `ensureDayForEntry` snapshot refresh, single parameterized insert with `source = 'manual'`, `EntryCopyResult`).
- `src/smarter-eat/daily-log/boundary/entry-form.js` — removed `NO_ENTRIES_TO_COPY`; extended `renderEntryList` with optional `copyTestId` / `onCopy` to render per-entry button with visible label, German `aria-label`, test hook, and `(type, entry)` callback.
- `src/smarter-eat/daily-log/boundary/day-view.js` — removed day-level copy UI/handler; kept shared `copy-day-status` (`role="status"`) and `copy-day-error` (`role="alert"`); added busy/disposed guards, per-entry copy handler, German status naming the copied entry.
- `styles/app.css` — removed obsolete `.day-copy-action button` rule; kept shared feedback styles; ensured entry action wrapping at 360px.
- `sw.js` — `CACHE_VERSION` bumped `v6` → `v7`; `PRECACHE_URLS` unchanged and complete.
- `README.md` — updated for per-entry copy action and cache version `v7`.

## Tests added / changed

- **Added** `tests/e2e/copy-single-log-entry.spec.js` (14 tests): placement/labels/aria, old-control removal, food/movement copy flows, AI→manual, snapshot refresh, empty day, busy/double-click/duplicates, typed and rollback errors, destroyed-view safety, offline persistence, security/token/CSP, accessibility/axe/keyboard/360px, static cache/README/SQL/precache assertions, backup export.
- **Removed** `tests/e2e/copy-previous-log-entries.spec.js` (obsolete whole-day copy contract).
- **Updated** `tests/unit/daily-log/day-log.test.js` — replaced whole-day tests with single-entry copy coverage (happy paths, AI→manual, snapshot, duplicates, midnight rollover, error matrix, rollback, contract removal, parameterized SQL).
- **Updated** `tests/unit/daily-log/entry-form.test.js` — error-map and `renderEntryList` copy hook/no-hook tests.
- **Updated** `tests/e2e/data-import-export.spec.js` — cache version assertion `v6` → `v7`.
- **Updated** `tests/e2e/meal-photo-capture.spec.js` — version-pinned README/cache assertions `v6` → `v7`.

## Commands and results

Run with `PATH=/opt/node22/bin:$PATH` (default Node 18.19.1 fails Vitest with missing `node:util.styleText`).

| Command | Result |
| --- | --- |
| `npm run lint` | PASS — 0 errors |
| `npm run duplication` | PASS — 12 clones, 2.67% duplicated lines / 2.91% tokens |
| `npm run test:unit` | PASS — 22 files / 264 tests |
| `npx vitest run --config tests/vitest.config.js --coverage` | PASS — 264 tests; 97.18% lines, `day-log.js` 96.99% |
| `npm run test:e2e` | PASS — 131 tests across 17 spec files |
| `npm audit --omit=dev --audit-level=high` | PASS — 0 vulnerabilities |

## Functional requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| FR-1 Per-entry copy action in past-day view; day-level action removed | PASS | `entry-form.test.js` copy-hook tests; `copy-single-log-entry.spec.js` placement, labels/aria, absence on Today/History list, empty day, busy, destroyed view; reviewer code audit |
| FR-2 Copy one food/movement entry to today as appended manual row | PASS | `day-log.test.js` single-entry food/movement, manual source, new IDs, snapshot, duplicates, source immutability; `copy-single-log-entry.spec.js` UI flow, status naming, Today metrics, persistence |
| FR-3 Validation, busy guard, atomicity, German errors, old contract removal | PASS | `day-log.test.js` full error matrix, rollback before/after insert, contract/SQL removal; `copy-single-log-entry.spec.js` double-click, typed errors, alert/fallback, no `pageerror`, mid-transaction rollback |
| FR-4 No schema change; cache `v7`; docs updated | PASS | `migrations.js` unchanged (`SCHEMA_VERSION = 2`); `sw.js` `v7`; `PRECACHE_URLS` complete; README updated; static and offline e2e assertions |

## Non-functional requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| NFR-1 Security and privacy | PASS | DOM-only rendering, static parameterized SQL reuse, lint rules, no new network requests, token/CSP e2e checks; reviewer audit |
| NFR-2 Reliability and data integrity | PASS | Single-transaction copy, rollback and immutability unit/e2e tests, reload persistence, source snapshot unchanged |
| NFR-3 Accessibility and German UX | PASS | Native buttons with per-entry `aria-label`, `role="status"`/`role="alert"`, axe clean, keyboard activation, 360px no overflow |
| NFR-4 Offline PWA, subpath, compatibility | PASS | Offline copy persists after reload; cache `smarter-eat-shell-v7`; precache complete; subpath/compatibility tests pass |
| NFR-5 Performance and responsiveness | PASS | Click-to-status `<1000ms` e2e assertion; single transaction, no loops/network |
| NFR-6 Maintainability, BCE placement, reuse, quality gates | PASS | Changes confined to `daily-log` BC + CSS/PWA docs; `renderEntryList` reused; lint/duplication/unit/e2e/audit all pass; coverage 97.18% |

## Reviewer verdict

**APPROVED** — all FR-1..FR-4 and NFR-1..NFR-6 independently verified; BCE boundaries, file ownership separation, and all quality gates pass with no blocking findings.

### Non-blocking findings

- **[Nit]** E2E route-interception harness in `tests/e2e/copy-single-log-entry.spec.js` patches served `day-log.js` using literal markers, so refactoring `copyEntry` text will require harness updates (expected per design; no change required).
- **[Nit]** `day-view.js` status description uses defensive fallback `result?.copiedEntry?.description ?? entry.description`; by design `result.copiedEntry.description` is used when present (no change required).

## Unresolved issues and residual risks

None blocking. Notes:

- Backup import of a specifically copied row is not separately exercised; export includes copied rows as ordinary manual entries and existing import paths cover ordinary rows.
- Single-tab assumption remains as designed (no multi-tab broadcast).
- All changes are uncommitted; no commit/push performed.
