# Mahlzeiten per Foto erfassen — Verification Report

- **Feature slug:** `meal-photo-capture`
- **Date:** 2026-12-29
- **Design:** `docs/handoffs/meal-photo-capture/design.md`
- **Overall status:** PASS / APPROVED — implemented, tested, and reviewer-approved; no blocking issues.

## Implementation summary

Added an optional meal-photo capture flow to the Today **KI-Chat** in the existing `chat-nutrition` business component. Users can take a photo (mobile camera) or select an image (desktop file picker) via one hidden `<input type="file" accept="image/*" capture="environment">`, see a local downscaled JPEG preview with a German privacy/model-support note, and explicitly send it with an optional caption (empty allowed) using **„Foto senden“** or discard it with **„Foto entfernen“**. Sending performs one OpenAI-compatible multimodal `POST <baseUrl>/chat/completions` request using the existing inference/parser/proposal-confirm flow. The photo is transient: it is never persisted in PGlite/IndexedDB/localStorage/Cache Storage/backups/logs and exists only in memory/DOM preview while active. Successful photo turns persist ordinary text chat rows (`caption` or `Foto`), an answered chat turn, and any pending proposal atomically after a valid response; failures write nothing and keep the preview/caption for retry.

No schema migration (`SCHEMA_VERSION` remains `2`), no backup format change, no CSP change, no production dependency/build change.

### Production files changed/new

- `src/smarter-eat/chat-nutrition/entity/meal-photo.js` (new)
- `src/smarter-eat/chat-nutrition/boundary/photo-input.js` (new)
- `src/smarter-eat/chat-nutrition/control/prompt.js`
- `src/smarter-eat/chat-nutrition/control/chat-conversation.js`
- `src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js`
- `src/smarter-eat/chat-nutrition/boundary/chat-view.js`
- `styles/app.css`
- `sw.js` (`CACHE_VERSION` `'v5'` → `'v6'`; new modules added to `PRECACHE_URLS`)
- `README.md`

Unchanged by design: `index.html` (CSP), `package.json`, `src/smarter-eat/local-store/**`, migrations, `src/smarter-eat/data-backup/**`, `app-shell`, `daily-log`, `profile`, `inference-settings`, `inference-client.js`, `response-parser.js`.

## Tests added/changed

Only files under `tests/**` were changed by the tester:

- `tests/e2e/meal-photo-capture.spec.js` (new, 18 E2E tests covering FR-1..FR-5 and NFR-1..NFR-6)
- `tests/helpers/images.js` (new deterministic PNG/JPEG/WebP fixture generator)
- `tests/unit/chat-nutrition/meal-photo.test.js` (new entity constants/validation tests)
- `tests/unit/chat-nutrition/prompt.test.js` (extended multimodal message tests)
- `tests/unit/chat-nutrition/chat-errors.test.js` (extended German photo error mappings)
- `tests/unit/chat-nutrition/chat-conversation.test.js` (extended photo send/persistence/rollback/gating tests)
- `tests/e2e/accessibility.spec.js` (tab order now includes `chat-photo-select`)
- `tests/e2e/data-integrity.spec.js` and `tests/e2e/data-import-export.spec.js` (XSS `<img>` assertions exclude the intentionally hidden `chat-photo-image` and assert it has no `src`; backup cache pin `v5` → `v6`)
- `tests/e2e/copy-previous-log-entries.spec.js` (cache pin `v5` → `v6`; deterministic DB query before hard reload to address a pre-existing PGlite `syncToFs` race)

### Commands and results

Executed by tester and independently re-run by reviewer using Node v22 (`/opt/node22/bin`, required by `engines.node >= 20`):

| Command | Result |
| --- | --- |
| `npm run lint` | PASS (0 errors) |
| `npm run duplication` | PASS (2.68% duplicated lines, threshold 5%) |
| `npm run test:unit` | PASS (22 files, 261 tests) |
| `npx vitest run --config tests/vitest.config.js --coverage` | PASS (97.2% stmts / 94.62% branch / 98.03% funcs / 97.18% lines; `meal-photo.js` 100% lines; thresholds satisfied) |
| `npx playwright test --config tests/playwright.config.js tests/e2e/meal-photo-capture.spec.js` | PASS (18/18) |
| `npx playwright test --config tests/playwright.config.js` | PASS (128/128, ~5.4m) |
| `npm audit --omit=dev --audit-level=high` | PASS (0 vulnerabilities) |
| `npm run check` | PASS (exit 0; lint + duplication + unit + e2e + audit) |
| `git diff --check` | PASS |

## Functional requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| FR-1 Photo input, local validation/preprocessing, preview, privacy note, explicit send/remove in Today chat | PASS | `photo-input.js` validates MIME (JPEG/PNG/WebP), size (0 < size ≤ 10 MiB), decode/dimensions, downscales to 1024 px with white fill and JPEG 0.8, validates data URL; `chat-view.js` renders photo button/input (`accept="image/*"`, `capture="environment"`, no `multiple`), preview, exact German note/alt, send/remove, input reset, focus return on remove; absent in manual fallback and past-day forms. Covered by `meal-photo.test.js` and `meal-photo-capture.spec.js` (valid JPEG/PNG/WebP, invalid MIME/zero-byte/>10 MiB/corrupt, remove/reselect, navigation/reload discard, no request/DB write). |
| FR-2 Send photo with optional caption via multimodal AI and existing proposal/confirm flow | PASS | `chat-conversation.js` `sendPhotoMessage` validates photo/caption, applies configured/online/unresolved-turn gates, builds messages via `buildPhotoMessages`, performs inference outside any transaction, then atomically persists user message (`caption` or `Foto`), assistant message, answered turn, and pending proposal/items. `prompt.js` system prompt + multimodal message match design §7.4. Verified by `prompt.test.js`, `chat-conversation.test.js`, `meal-photo-capture.spec.js` (request body/headers/model/stream, empty/trimmed/2000-char captions, clarification follow-up, proposal confirm, reload, backup). |
| FR-3 Explicit-send semantics, failure handling, busy/double-submit protection, German feedback | PASS | Selection/preview/remove make no network request; busy state disables chat/photo/clear/retry controls; stale `change` ignored and input reset; double-click sends one request; German status/alert messages mapped for all error codes; inference failure retains preview/caption, writes no rows and creates no failed/pending turn; transaction rollback leaves no partial rows; disposal guards skip post-destroy DOM updates. Verified by `chat-conversation.test.js` and `meal-photo-capture.spec.js`. |
| FR-4 Photo transient only; no schema/backup/CSP change | PASS | Forbidden diff (`index.html`, `local-store`, migrations, `data-backup`) empty; `SCHEMA_VERSION` remains `2`; storage/cookie/cache/diagnostics/backup scans find no `data:image`/base64/filename; preview `src` removed on clear/destroy; no `URL.createObjectURL`/`blob:`/unsafe DOM/logging/external URLs; SQL is static/parameterized. Verified by `meal-photo-capture.spec.js` and static scans in `security.spec.js`/`data-integrity.spec.js`. |
| FR-5 PWA precache/cache version and documentation update | PASS | `sw.js` `CACHE_VERSION = 'v6'`, both new modules in `PRECACHE_URLS`; precache-equality and runtime cache-content tests pass (`meal-photo-capture.spec.js`, `offline-pwa.spec.js`); README documents photo flow, transient storage, privacy/model note, explicit send, cache v6 and schema v2; `package.json` unchanged. |

## Non-functional requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| NFR-1 Security and privacy | PASS | Explicit send only; one POST to configured `/chat/completions` with existing Bearer header; photo payload absent from DOM/storage/cookies/cache/console/backup; token not leaked; CSP violations empty; static security scan and ESLint pass; strict MIME/data-URL validation rejects SVG/blob/http/newlines/whitespace. |
| NFR-2 Reliability and data integrity | PASS | Inference precedes transaction; forced transaction fault rollback test proves zero partial rows and intact prior rows; inference failure matrix writes no rows and leaves no failed/pending turn; successful turn survives reload; no `pageerror`/unhandled rejections in E2E flows. |
| NFR-3 Accessibility and German UX | PASS (minor non-blocking findings below) | Native keyboard-operable buttons, German labels/alt/exact privacy note, `role="status"`/`role="alert"`, remove returns focus to `chat-photo-select`, keyboard-only flow works, axe serious/critical clean, no horizontal overflow at 360 px, no dialogs. |
| NFR-4 Offline PWA compatibility, subpath, no-build | PASS | New native ES modules under `chat-nutrition/{entity,boundary}` with relative URLs; full precache coverage; cache `smarter-eat-shell-v6`; offline reload/local flows pass; photo controls disabled offline/unconfigured; subpath compatibility passes; no production dependencies/build; CSP unchanged. |
| NFR-5 Performance and responsiveness | PASS | 1.49 MiB PNG → preview 228 ms and send 265 ms in Playwright; output JPEG 1024×419, 315,791 chars (≤ 4M, ≤ 1024 px); >10 MiB rejected before read/decode; async flow, busy states, single request. |
| NFR-6 Maintainability, BCE placement, quality gates | PASS | BC placement/dependency directions match design §6 (`meal-photo.js` pure; `photo-input.js` imports only own entity; control uses own entity/prompt + existing injections; no SQL in boundary); lint pass; duplication ≤ 5%; coverage ≥ 80%; audit clean; ownership boundaries observed (implementer did not touch tests/handoffs; tester did not touch production/docs). |

## Reviewer verdict

**STATUS: APPROVED** — reviewer independently verified all FR/NFR acceptance criteria, BCE adherence, test quality, repository quality gates, and ownership boundaries.

### Non-blocking findings (not blocking approval)

1. **Preparation status inside hidden preview host (design contradiction, owner: analyst-designer):** `chat-photo-status` (`Foto wird vorbereitet …`, `role="status"`) is placed inside `chat-photo-preview` per design §7.1, but that host is hidden while a file is being prepared. Send-phase status is visible and tested. Root cause is a design/spec conflict rather than implementation error.
2. **Focus after successful photo send (minor, owner: implementer):** `chatView` attempts to focus `chat-input` while `busy` still disables it, so after keyboard send the focus may fall back to `body`. `finally` re-enables controls without restoring focus.
3. **Two boundary branches lack runtime tests (minor, owner: tester):** the `>12000 px` source-dimension guard (`PHOTO_PROCESS_FAILED`) and `FileReader` read-failure path (`PHOTO_READ_FAILED`) are implemented and error mappings are tested, but no E2E/unit test executes those branches directly.

## Unresolved issues and residual risks

- No blocking unresolved issues.
- Minor non-blocking findings above remain documented; none affects the approved acceptance criteria.
- Residual risks:
  - Configured provider/model must support OpenAI-compatible multimodal `image_url` content; unsupported models surface the existing German inference error while the preview stays retryable.
  - Client-side validation can only check source dimensions after the browser decodes the image; a ≤10 MiB compressed image with large dimensions still consumes decode memory before rejection.
  - EXIF orientation handling relies on target browsers.
  - Real mobile camera performance/UX was validated in headless Chromium only; manual device verification is advisable.
- Nothing was committed or pushed; all changes remain in the working tree.
