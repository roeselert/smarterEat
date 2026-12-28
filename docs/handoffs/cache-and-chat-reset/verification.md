# Cache leeren und Chat-Verlauf löschen — Verification Report

- **Feature slug:** `cache-and-chat-reset`
- **Date:** 2026-12-28
- **Design:** [docs/handoffs/cache-and-chat-reset/design.md](design.md)
- **Overall status:** PASS — tester passed all suites and reviewer approved with no blocking findings.

## 1. Implementation summary

Two maintenance features were added while preserving all PGlite data:

1. **App-Cache leeren und neu laden** in Einstellungen: online-only button that deletes Cache Storage entries prefixed `smarter-eat-shell-`, unregisters app-scoped service workers, and reloads the page without touching IndexedDB/PGlite or unrelated caches. The PWA update hint now points users to this control.
2. **Chat-Verlauf löschen** in the Today KI-Chat: immediate button that transactionally deletes all `chat_message` rows while preserving turns, proposals, proposal items, daily log entries, profile, and inference config. It is disabled when empty/busy/pending, works offline, and rejects `CHAT_BUSY` while the latest turn is pending.
3. **Schema migration v2** makes `chat_turn.user_message_id` nullable with `ON DELETE SET NULL`; preserved turns map to `null` message ids, `retryTurn` rejects `TURN_MESSAGE_MISSING`, and Retry is omitted for cleared-message turns.

### Production files changed

- `src/smarter-eat/local-store/boundary/migrations.js` — `SCHEMA_VERSION = 2`; additive static migration v2 for nullable `user_message_id` and `ON DELETE SET NULL`.
- `src/smarter-eat/chat-nutrition/entity/chat-turn.js` — nullable `userMessageId`; `canRetry()` requires a non-null user message.
- `src/smarter-eat/chat-nutrition/control/chat-conversation.js` — null-safe `mapTurn`; `retryTurn` rejects `TURN_MESSAGE_MISSING`; transactional `clearHistory()` with latest-pending `CHAT_BUSY` guard and static `DELETE FROM chat_message`; exported `clearHistory`.
- `src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js` — German error mappings for `CHAT_BUSY` and `TURN_MESSAGE_MISSING`.
- `src/smarter-eat/chat-nutrition/boundary/chat-view.js` — `.chat-header` with `chat-clear-history` button, immediate clear action, disabled states, error handling, Retry omitted when `userMessageId` is `null`.
- `src/smarter-eat/app-shell/boundary/app-cache.js` — **new** boundary module: `APP_CACHE_PREFIX`, `cacheErrorMessage`, `clearAppCaches(...)`, `mountAppCacheSection(...)`.
- `src/smarter-eat/app-shell/boundary/app-shell.js` — settings route composes inference form and App-Cache section with clean destroy.
- `src/smarter-eat/app-shell/boundary/pwa-registration.js` — update hint points to Einstellungen cache clearing.
- `sw.js` — `CACHE_VERSION` bumped to `v2`; `app-cache.js` added to `PRECACHE_URLS`.
- `styles/app.css` — App-Cache section and chat header/clear styles.
- `README.md` — documented both maintenance actions, data-retention behavior, and schema v2.

## 2. Tests added/changed

All test changes were made by the tester under `tests/**`; production files were not edited by the tester.

- **Added**
  - `tests/unit/app-shell/app-cache.test.js` — prefix/scope filtering, other-cache retention, offline/unsupported/failure mappings, DOM structure/status/error/reload/busy/disposed behavior.
  - `tests/unit/app-shell/pwa-registration.test.js` — updated update hint and fallback statuses.
  - `tests/unit/chat-nutrition/chat-errors.test.js` — German `CHAT_BUSY` and `TURN_MESSAGE_MISSING` mappings.
  - `tests/e2e/cache-and-chat-reset.spec.js` — cache-clear happy/offline/failure/unsupported/retention paths; chat clear happy/failed-turn/pending/offline/pending-proposal-target-date/reload paths; token/network/CSP checks.
- **Updated**
  - `tests/helpers/repo.js` — `serviceWorkerCacheName()` derives cache name from `sw.js`.
  - `tests/unit/local-store/local-database.test.js` — schema v2 expectations; fresh v2, v1→v2 upgrade, FK `SET NULL` with turn/proposal retention, idempotent re-run.
  - `tests/unit/chat-nutrition/chat-conversation.test.js` — clearHistory retention matrix, proposals, pending guard, retry guard, manual fallback/dismiss, post-clear new-message context, transaction rollback, idempotency, offline/unconfigured.
  - `tests/unit/chat-nutrition/entities.test.js` — nullable `ChatTurn` message ids and `canRetry()`.
  - `tests/e2e/offline-pwa.spec.js` — cache name derived from `sw.js` (v2) and precache completeness.
  - `tests/e2e/data-integrity.spec.js`, `tests/e2e/app-shell.spec.js` — migration versions `[1, 2]`.
  - `tests/e2e/accessibility.spec.js` — axe, keyboard, focus, roles, German labels, 360px overflow for both controls.

### Commands and results (tester, independently re-run by reviewer)

| Command | Result |
| --- | --- |
| `npm run test:unit` | PASS — 16 files, 159 tests |
| `npx vitest run --config tests/vitest.config.js --coverage` | PASS — lines 96.62%, branches 94.69%, functions 97.77% (80% line threshold met) |
| `npm run test:e2e` | PASS — 85 tests (~3.4–3.8m) |
| `npm run lint` | PASS — ESLint 0 errors |
| `npm run duplication` | PASS — 3.01% duplicated lines (threshold 5%), 10 clones |
| `npm audit --omit=dev --audit-level=high` | PASS — 0 vulnerabilities |
| `git diff --check` (reviewer) | PASS |

## 3. Functional requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| FR-1: Clear app caches and reload | PASS | `app-cache.js` implements online guard, prefix-filtered cache deletion, app-scope SW unregistration, status/reload, German errors, feature detection, `{element, ready, destroy}`. `app-shell.js` composes App-Cache in settings; `pwa-registration.js` hint updated; `sw.js` v2 + precache entry. Unit coverage in `app-cache.test.js`/`pwa-registration.test.js`; e2e `cache-and-chat-reset.spec.js` covers online delete/reload/retention, unrelated cache retention, PGlite retention, offline block, failure/unsupported errors, and SW re-registration. |
| FR-2: Clear chat history (displayed messages only) | PASS | `chat-conversation.js` transactional `clearHistory()` with `CHAT_BUSY` latest-pending guard and static `DELETE FROM chat_message`; `chat-view.js` immediate `Chat-Verlauf löschen` button with disabled logic and German errors; Retry omitted when user message cleared. Unit `chat-conversation.test.js` covers deletion/retention, pending/confirmed/discarded proposals, pending guard, offline/unconfigured, context exclusion, rollback, idempotency; e2e covers immediate click, retained data, failed-turn/manual fallback/dismiss, pending guard, pending proposal across reload, offline clear. |
| FR-3: Schema migration v2 nullable turn references | PASS | `migrations.js` v2 static DDL changes `chat_turn.user_message_id` to nullable `ON DELETE SET NULL`; entity/control map nulls safely and reject `TURN_MESSAGE_MISSING` on retry. Unit `local-database.test.js` verifies fresh v2 schema, v1→v2 upgrade, SET NULL deletion preserving turns/proposals/items, and idempotency; `entities.test.js` and `chat-conversation.test.js` verify nullable mapping and retry guard. |

## 4. Non-functional requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| NFR-1: Security and privacy | PASS | Static audit confirms no `innerHTML`/`eval`, DOM text APIs only, static DDL/parameter-free delete, no IndexedDB access in cache clear; e2e token-leak checks (DOM/storage/cookies/cache/console) and same-origin request checks; existing `security.spec.js` and ESLint pass. |
| NFR-2: Reliability and data integrity | PASS | Transactional chat clear with rollback tests; pending guard; offline/failure cache clear performs no reload and leaves state intact; migration idempotent; no `pageerror` in new e2e flows; control coverage above threshold. |
| NFR-3: Accessibility and German UX | PASS | Semantic headings/labels, native disabled buttons, `role="status"`/`role="alert"`, German strings; new `accessibility.spec.js` axe keyboard/focus/360px checks pass for both controls. |
| NFR-4: Compatibility and offline PWA consistency | PASS | `sw.js` `CACHE_VERSION = v2` and precache completeness asserted; app-scope computation supports `/smarter-eat/` subpath; offline chat clear and offline cache-clear block verified; feature detection for cache/SW APIs; relative URLs verified by compatibility tests. |
| NFR-5: Maintainability, BCE placement, quality gates | PASS | New `app-cache.js` is boundary-only in `app-shell`; chat logic in `chat-nutrition` control/entity; migration centralized in `local-store`; no deps/bundler added; lint, duplication, unit, e2e, and audit pass; reviewer confirmed file ownership boundaries. |

## 5. Reviewer verdict

- **Verdict:** `STATUS: APPROVED`
- **Blocking findings:** None.
- **Non-blocking findings:**
  - **[Minor, fixed]** README previously retained stale pre-feature notes (schema `v1` and browser-site-data-only reset description). The implementer updated `README.md` to document both new maintenance actions and schema v2. Documentation-only change after review; no code/test impact.
  - **[Nit, unresolved]** Cache-clear happy-path e2e asserts profile/entry/chat-message/config retention, while turn/proposal retention after cache clear is covered indirectly by chat-clear e2e and migration/control unit tests. Low risk because cache clearing only touches Cache Storage/SW.
  - **[Nit, unresolved]** Playwright automation runs Chromium only under `/smarter-eat/`; cross-browser (Firefox/Safari) and root-path deployment remain static-audit/CI-matrix residual risks rather than executable automated checks.

## 6. Unresolved issues and residual risks

- **Browser HTTP cache:** Cache Storage clearing does not control the browser HTTP cache or GitHub Pages headers; users may still need a normal refresh depending on deployment headers (design assumption A4).
- **Stale online signal:** `navigator.onLine` may report online while network is actually unavailable; clearing caches then could leave the reload unable to fetch until connectivity returns (design assumption A1).
- **Multi-tab:** Clearing chat in one tab does not update another open tab's in-memory state (existing single-active-tab assumption A5).
- **Downgrade:** Reverting to pre-v2 code after migration v2/chat clear is unsupported. Forward deployment is required.
- **Preserved failed turns after chat clear:** Intentionally remain visible (blocking new sends until resolved) with Retry unavailable because the original message was deleted, per clarification Q5/Q7.
- **Cross-browser/root-path automation:** Not executed in automated tests (Chromium/subpath only); standard browser APIs and relative URLs were statically audited.
