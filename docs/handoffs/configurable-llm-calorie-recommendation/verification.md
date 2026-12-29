# Configurable LLM Calorie Recommendation — Verification Report

- Feature slug: `configurable-llm-calorie-recommendation`
- Date: 2026-12-29
- Design: `docs/handoffs/configurable-llm-calorie-recommendation/design.md`
- Overall status: **PASSED — tester PASS, reviewer APPROVED**

## 1. Implementation Summary

The deterministic „Tipp für das nächste Mal“ calorie-reduction suggestion was replaced by an opt-in, LLM-generated recommendation:

- Added a „Kalorien-Empfehlung“ section in Einstellungen with a `role="switch"` control (default Off), immediate persistence, privacy note, German status/error feedback, busy guard, and focus preservation during keyboard activation.
- Added a new BCE component `src/smarter-eat/calorie-recommendation/` (boundary, control, entity, prompt, parser) owning the switch, qualifying-meal LLM request, strict response validation, and per-day cache.
- Today automatically and non-blockingly requests a recommendation when the switch is on and a food entry ≥ 500 kcal exists (highest-calorie meal selected). Only the meal’s description and kcal are sent to the configured OpenAI-compatible provider; profile, chat, and day budget are excluded. Responses must be `{"recommendation":"..."}` with 1–500 characters.
- Successful recommendations are cached in PGlite per day and meal snapshot (`meal_description`, `meal_kcal`), regenerated when the snapshot changes, and deleted when no qualifying meal remains. Failures/offline/unconfigured/disabled/no-meal show nothing, with no deterministic fallback or recommendation error box.
- Recommendation display is Today-only; deterministic suggestion rendering was removed from `renderDayMetrics` and past-day views.
- Schema migration v3 adds `app_settings` (default Off) and `calorie_recommendation`; `SCHEMA_VERSION` becomes 3. Backups export schemaVersion 3 with settings/cache and remain backwards-compatible with schemaVersion 2 imports using defaults (switch Off, empty recommendations), while preserving the API token and atomic replacement.
- Service worker `CACHE_VERSION` bumped to `v8` with all new runtime modules precached; styles and README updated.

## 2. Changed Production Files

- `src/smarter-eat/local-store/boundary/migrations.js`
- `src/smarter-eat/calorie-recommendation/entity/calorie-recommendation.js` (new)
- `src/smarter-eat/calorie-recommendation/control/prompt.js` (new)
- `src/smarter-eat/calorie-recommendation/control/parser.js` (new)
- `src/smarter-eat/calorie-recommendation/control/calorie-recommendation.js` (new)
- `src/smarter-eat/calorie-recommendation/boundary/recommendation-settings-section.js` (new)
- `src/smarter-eat/calorie-recommendation/boundary/recommendation-view.js` (new)
- `src/smarter-eat/daily-log/entity/calorie-suggestion.js`
- `src/smarter-eat/daily-log/entity/day.js`
- `src/smarter-eat/daily-log/boundary/entry-form.js`
- `src/smarter-eat/daily-log/boundary/today-view.js`
- `src/smarter-eat/app-shell/boundary/app-shell.js`
- `src/smarter-eat/data-backup/entity/backup-document.js`
- `src/smarter-eat/data-backup/control/backup-management.js`
- `sw.js`
- `styles/app.css`
- `README.md`

## 3. Tests Added/Changed and Commands Run

### Tests added/changed (all under `tests/**`, tester-owned)

- `tests/unit/calorie-recommendation/entity.test.js` — entity validation, limits, freezing, `matchesMeal`, row mapping.
- `tests/unit/calorie-recommendation/parser.test.js` — JSON/code-fence parsing and `INVALID_RECOMMENDATION_RESPONSE` matrix.
- `tests/unit/calorie-recommendation/prompt.test.js` — prompt contract and meal-only content.
- `tests/unit/calorie-recommendation/control.test.js` — settings default/persistence/recovery, recommendation state matrix, cache read/write/upsert/delete, failure preservation, concurrency dedupe, stale sequencing, and regression tests for stale invalidation on no-meal, `setEnabled(false)`, disabled-via-DB, offline, unconfigured, and cache-hit paths.
- `tests/unit/calorie-recommendation/recommendation-settings-section.test.js` — switch roles/texts/revert/busy/focus/keyboard/destroy.
- `tests/unit/calorie-recommendation/recommendation-view.test.js` — rendering, empty states, refresh tokens, listeners, destroy, non-vacuous descendant text checks.
- `tests/unit/daily-log/calorie-suggestion.test.js` — qualifying-meal threshold/selection/tie order and removal of deterministic builder.
- `tests/unit/daily-log/day.test.js` — `qualifyingHighCalorieMeal()` and removed old method.
- `tests/unit/daily-log/entry-form.test.js` — `renderDayMetrics` renders no suggestion.
- `tests/unit/daily-log/today-view.test.js` — recommendation mount integration, non-blocking refresh, visibility refresh, error handling, destroy.
- `tests/unit/local-store/local-database.test.js` — schema v3 fresh/v1/v2 upgrade, idempotency, constraints, FK cascade, default row.
- `tests/unit/data-backup/backup-document.test.js` — schema 3 normalization/validation, v2 compatibility, unsupported versions.
- `tests/unit/data-backup/backup-management.test.js` — schema 3/v2 import/export, defaults, token preservation, sequences, rollback, flush.
- `tests/unit/data-backup/backup-section.test.js` — schema 3 fixture compatibility.
- `tests/helpers/fake-dom.js` — shared fake DOM/window helper.
- `tests/helpers/backup.js` — schema 3 fixture and `createLegacySchema2Backup`.
- `tests/e2e/configurable-llm-calorie-recommendation.spec.js` — settings, Today happy/failure matrix, cache/regeneration, offline cached reload, past-day absence, concurrency/stale races (including switch-off and meal-removal during in-flight request), schema 3/legacy v2 backup, token/privacy/XSS.
- `tests/e2e/today-view.spec.js` — updated for removed deterministic suggestion and opt-in LLM flow.
- `tests/e2e/accessibility.spec.js` — recommendation settings/Today axe, keyboard, focus preservation, 360px checks.
- `tests/e2e/data-import-export.spec.js` — schema 3 expectations, new validation cases, cache v8.
- `tests/e2e/data-integrity.spec.js`, `tests/e2e/app-shell.spec.js`, `tests/e2e/meal-photo-capture.spec.js`, `tests/e2e/copy-single-log-entry.spec.js` — schema/cache/README expectation updates.

### Final commands and results

- `PATH=/opt/node22/bin:$PATH npm run lint` — PASS (0 errors)
- `PATH=/opt/node22/bin:$PATH npm run duplication` — PASS (2.70% duplicated lines / 2.98% tokens; below 5%)
- `PATH=/opt/node22/bin:$PATH npm run test:unit` — PASS (29 files / 339 tests)
- `PATH=/opt/node22/bin:$PATH npx vitest run --config tests/vitest.config.js --coverage` — PASS (339 tests; 97.55% lines overall; new `calorie-recommendation` control 99.01% lines)
- `PATH=/opt/node22/bin:$PATH npx playwright test --config tests/playwright.config.js tests/e2e/configurable-llm-calorie-recommendation.spec.js` — PASS (15/15)
- `PATH=/opt/node22/bin:$PATH npm run test:e2e` — PASS (148/148)
- `PATH=/opt/node22/bin:$PATH npm audit --omit=dev --audit-level=high` — PASS (0 vulnerabilities)

## 4. Functional Requirements Status

| Requirement | Status | Evidence |
| --- | --- | --- |
| FR-1: Configurable switch in Einstellungen (default Off, immediate persistence) | PASS | Unit settings/control/boundary tests; e2e default Off, persist/reload, keyboard/focus, offline toggle, privacy note, forced save failure revert and alert. |
| FR-2: Automatic non-blocking Today LLM recommendation with strict contract | PASS | Prompt/parser/control/view unit tests; e2e request body meal-only, non-blocking held request, success render, failure/offline/unconfigured/disabled matrix showing nothing, retry triggers, Today-only/past-day absence, dedupe and stale protection. |
| FR-3: Persistent per-day/meal-snapshot cache | PASS | Unit cache read/write/upsert/delete, snapshot match/mismatch, failure preservation, switch-off no-mutation, concurrency/stale invalidation on all non-inference transitions; e2e cached offline reload, regeneration, no-meal cleanup, switch-off/meal-removal in-flight races. |
| FR-4: Additive schema migration v3 | PASS | Unit migration tests for fresh v3, v2→v3 upgrade preserving data, idempotent re-init, default `app_settings` row, constraints, FK cascade; e2e schema/migration checks. |
| FR-5: Backup export/import with v2 compatibility | PASS | Unit schema 3 export/validation, v2 defaults, invalid fields, unsupported versions, atomic import/token preservation/rollback/roundtrip; e2e schema 3 roundtrip and legacy v2 import. |
| FR-6: Remove deterministic suggestion text and past-day display | PASS | Unit qualifying-meal selection/threshold/tie tests, `renderDayMetrics` omission, source checks; e2e disabled/unavailable Today absence and past-day absence. |

## 5. Non-Functional Requirements Status

| Requirement | Status | Evidence |
| --- | --- | --- |
| NFR-1: Security and privacy | PASS | Static security scan on all `src` (no unsafe DOM/eval/console/literal external URLs), request-body assertions contain only meal description/kcal and prompt text, token-leak checks, provider-error hiding, CSP unchanged, parameterized SQL. |
| NFR-2: Reliability and data integrity | PASS | Stale results discarded on all non-deduped load transitions without cache writes; migration/backup atomicity, rollback, switch-save revert, no `pageerror`/unhandled rejection tests; manual reproduction confirmed stale returns and null cache. |
| NFR-3: Offline PWA, subpath, runtime assets | PASS | `CACHE_VERSION` v8, complete `PRECACHE_URLS` with six new modules, offline cached/uncached e2e flows, subpath compatibility, no build step/dependencies. |
| NFR-4: Accessibility and German UX | PASS | Axe scans, semantic labels/roles, keyboard Space/Enter, focus preservation during save, German texts, 360px no-overflow checks. |
| NFR-5: Performance and responsiveness | PASS | Held-request test proves Today renders before LLM response; cached reload makes no request; identical refreshes dedupe; no periodic timers/background requests; settings toggle timing; 30s client timeout reused. |
| NFR-6: Maintainability, BCE, quality gates | PASS | BCE placement/dependency rules and static prepared-SQL audit pass; README updated; lint, duplication, unit coverage ≥80%, e2e, and audit gates pass. |

## 6. Reviewer Verdict

**APPROVED** after re-review.

- Initial review requested changes for a major stale in-flight cache race (FR-2/FR-3/NFR-2) plus test-quality findings.
- Implementer fixed sequence/in-flight invalidation for disabled, no-meal, offline, unconfigured, cache-hit, new-request, and `setEnabled(false)` paths.
- Tester added six unit regression tests and two e2e stale-race tests, fixed e2e recommendation-host selectors, and replaced a vacuous fake-DOM text assertion.
- Re-review confirmed all findings resolved, all FR/NFR pass, no blocking or non-blocking findings remain, and file ownership boundaries were respected.

## 7. Unresolved Issues and Residual Risks

None unresolved. Accepted residual risks/assumptions from the design:

- Single active tab / single PGlite connection (A2); cross-tab setting changes are not synchronized live.
- `navigator.onLine` remains the connectivity proxy (A3); failed requests hide silently and retry on later relevant refresh/data change.
- LLM semantic quality (number/helpfulness of suggestions) is prompt-enforced; structural/length validation is machine-enforced (A9).
- Cached recommendations are user data exported in unencrypted backup JSON (A7).
