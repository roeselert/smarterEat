# Mahlzeiten per Foto erfassen — Design Handoff

## 1. Summary

This change adds an optional meal-photo capture flow to the existing **KI-Chat** on the **Heute** view. Next to the text input, a new **„Foto hinzufügen“** action lets the user take a photo on supported mobile devices or select an existing image on desktop (`<input type="file" accept="image/*" capture="environment">`).

- After selection, the browser validates the file, decodes and downscales it locally to a bounded JPEG data URL, and shows a preview with a German privacy note (`Das Foto wird an den in den Einstellungen konfigurierten KI-Anbieter gesendet und nicht lokal gespeichert. Das Modell muss Bilder unterstützen.`), **„Foto senden“** and **„Foto entfernen“**. Nothing leaves the device until the user explicitly clicks **„Foto senden“**.
- On send, the photo is sent together with an optional text caption as an OpenAI-compatible multimodal user message (`content` array with a `text` part and an `image_url` data-URL part) to the already configured `POST <baseUrl>/chat/completions` endpoint. The response uses the existing strict JSON contract (clarification/proposal) and the existing proposal review/confirm flow; confirmed entries are ordinary `food_entry`/`movement_entry` rows with `source = 'ai'`.
- The photo is **transient**: it is never written to PGlite, IndexedDB, localStorage/sessionStorage, Cache Storage, backups or logs, and is discarded after success, removal, view destruction or reload. Only the resulting chat text messages, chat turn and proposal are stored. A failed photo request performs no database writes; the preview remains available for retry while the chat view stays open.
- Because no image is persisted, there is **no schema migration** (`SCHEMA_VERSION` remains `2`), **no backup format change** (formatVersion `1`, schemaVersion `2`), **no CSP change** (preview uses `data:` URLs allowed by existing `img-src 'self' data:`; no `blob:` object URLs), and no build step/runtime dependency. New runtime modules are added to `sw.js` `PRECACHE_URLS` and `CACHE_VERSION` is bumped from `v5` to `v6`.
- All UI text is German. Past-day forms and the manual fallback form remain text-only.

## 2. Scope

### In scope

- Photo input in the Today **KI-Chat** area only:
  - hidden/visually hidden file input (`accept="image/*"`, `capture="environment"`, single file) triggered by a keyboard-operable **„Foto hinzufügen“** button;
  - client-side file/MIME/size validation, decode, downscale to max 1024 px longest side, JPEG encoding, and bounded data-URL validation in the `chat-nutrition` boundary;
  - local preview (`<img>` with `data:` URL and German alt text), German privacy/model-hint note, **„Foto senden“** and **„Foto entfernen“**;
  - explicit-send-only upload semantics: preview/remove/reload/navigation never uploads the photo.
- New `chat-nutrition` control operation `sendPhotoMessage({ photoDataUrl, text, isOnline })`:
  - validates photo payload and optional caption (empty caption allowed; max 2000 chars);
  - reuses existing configured-provider, online and unresolved-turn gates;
  - builds multimodal messages from the existing system prompt, up to the last 20 persisted text messages and the current photo message;
  - sends exactly one request through the existing `inferenceClient`/`POST <baseUrl>/chat/completions` path (same headers, model, timeout, error classification);
  - parses/validates the response with the existing response parser;
  - only after a valid response, persists user text message, assistant message, answered chat turn and (for proposals) pending proposal/items in one transaction; no database write on failure.
- New pure entity module for photo/caption constants, validation and error codes; new boundary module for browser photo preprocessing; prompt and error-message extensions; chat-view UI/busy/error/accessibility handling.
- Transient-only privacy guarantees, German error mapping, busy/double-submit protection, offline/unconfigured gating, no schema/backup/CSP/build changes.
- `sw.js` precache/version update (`v5` → `v6`), `styles/app.css` additions, `README.md` documentation.
- Unit and e2e coverage for photo selection/preview/removal, validation boundaries, explicit upload, multimodal request contract, success/failure/rollback, transient/non-persistence, gating/busy states, offline/PWA cache, security/privacy, accessibility, performance and regressions.

### Out of scope

- Persisting, displaying later, exporting/importing or backing up photos (no photo columns/tables, no schema migration, no backup format change).
- Local attachment of photos to manual/past-day entries or to meal entries; photo capture in manual fallback or past-day/day views; photo capture on a route other than Today KI-Chat.
- Sending photos to any endpoint other than the user-configured AI endpoint; automatic upload on file selection; background/queued photo requests; camera live-stream/getUserMedia UI.
- Multiple photos per request, photo editing/cropping/filters, OCR, barcode scanning, video capture, live camera permission UI, or storage of original full-resolution images.
- Changing existing text chat, retry/dismiss/manual-fallback lifecycle, proposal/entry behavior, `data-backup` contract, `local-store` schema/migrations, `inference-settings`, `profile`, or `daily-log` production behavior.
- Retrying a photo request after reload/navigation (photo is transient) or aborting an in-flight request.
- Non-German UI localization, production build/bundler, runtime dependencies, or new CSP directives.
- Multi-tab coordination (existing single-tab assumption remains).

## 3. Clarifications and Assumptions

### Clarifications (question -> answer)

| # | Question | Answer |
| --- | --- | --- |
| Q1 | What is the primary purpose of the photo? | AI meal estimation: the photo is sent to the configured OpenAI-compatible multimodal model and yields a reviewable proposal (description + kcal) through the existing chat proposal/confirm flow; text entry remains available. |
| Q2 | Should captured photos be persisted locally? | No — transient/not stored. The photo is used for preview/AI request and discarded afterwards; only the resulting text entries/proposals are stored (no schema migration, no backup changes). |
| Q3 | Where should photo input be available? | Today KI-Chat only, as a photo action next to the text input; past-day forms and manual fallback stay text-only. |
| Q4 | Must photos be previewed and explicitly sent before upload? | Yes — show a local preview, a German privacy note that the image will be sent to the configured AI provider, and a **„Foto senden“** action; nothing is uploaded until that action; the user can remove/cancel the preview. |
| Q5 | Which photo sources are supported? | Camera + file picker via one `<input type="file" accept="image/*" capture="environment">`; mobile offers the camera, desktop offers a file picker; one photo per request. |
| Q6 | May a photo be accompanied by an optional text note? | Yes — the existing text input can optionally be filled and is sent together with the photo; an empty note is allowed. |

### Assumptions (with impact if wrong)

| # | Assumption | Impact if wrong |
| --- | --- | --- |
| A1 | Photo preprocessing is client-side with browser APIs (`FileReader`, `Image`, `<canvas>`): accept JPEG/PNG/WebP, input ≤ 10 MiB (`10 * 1024 * 1024` bytes), decode failure rejected, reject source dimensions > 12000 px, downscale longest side to 1024 px preserving aspect ratio (fill white background before drawing), encode `image/jpeg` at quality `0.8`, and require resulting data URL length ≤ `4 * 1024 * 1024` characters. One photo per request. | Different quality/size limits or format support would require changing constants and boundary tests; retaining originals or adding formats (e.g. HEIC) would need extra decoding/processing. |
| A2 | The configured provider/model accepts OpenAI-compatible multimodal chat messages with `content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,...' } }]`. If the model does not support images, the provider responds with an HTTP error and the existing inference error path shows a German error while the preview remains for retry/removal and text entry remains available. | A provider-specific multimodal schema or capability pre-check would require adapter logic/settings; if silent text-only ignoring of images occurs, the UI note already states the model must support images. |
| A3 | Target browsers (latest two major versions of Chrome/Edge/Firefox/Safari) support `FileReader.readAsDataURL`, `Image` decode, `canvas.toDataURL`, `capture` attribute fallback behavior, and EXIF orientation handling for decoded images. | Older browsers or inconsistent EXIF handling could reject photos or display rotated images; fallback/processing changes would be needed. |
| A4 | Photo requests are transient: a failed photo request persists no chat turn/message; retry is possible only while the preview remains in the open chat view. After reload/navigation the photo is gone, and later text turns cannot resend or re-see the image (chat history stores only the caption or `Foto`). | Persisting failed photo attempts or resending photos would require storing/encoding image state or schema changes, which Q2 excludes. |
| A5 | The existing single-tab/single-PGlite-connection model applies. An in-flight photo request may complete and persist a normal answered turn after the view is destroyed (same as existing text chat); no request abort is added; boundary DOM updates are skipped after disposal. | Request cancellation or cross-view feedback would need new AbortController/lifecycle work. |
| A6 | Preview uses a `data:` URL (`img-src 'self' data:` already in `index.html`), not `URL.createObjectURL`, so no CSP change is required; preview data exists only in JS memory/DOM while the preview is active and is removed on success/removal/destroy. | Using `blob:` previews or stored images would require CSP/security review and changes. |
| A7 | An empty photo caption is stored as the fixed German user message text `Foto`; a non-empty trimmed caption is stored verbatim as the user `chat_message.content` (max 2000 chars). No photo metadata is stored. | A different marker/format would change chat history display, backup contents (text only) and tests; storing a caption prefix would alter user text. |
| A8 | Existing `state.canSend` gating (AI configured, online, no pending/failed latest turn) applies to the photo action; photo input/send is disabled when the user cannot send chat. A preview already shown when going offline stays visible, send is disabled, and removal remains possible while not busy. | Allowing offline photo preparation/queueing would require new offline state/queue behavior, explicitly out of scope. |
| A9 | The existing OpenAI-compatible response contract (`clarification`/`proposal`, 1–50 items, description 1–200, kcal 0–20000 integer) and 30-second request timeout remain unchanged for photo requests. | A photo-specific response schema or different limits would require parser/prompt/proposal changes. |
| A10 | A photo turn is persisted as a normal answered turn only after a valid response; it appears in chat history/backup as ordinary text messages (`caption` or `Foto` + assistant summary) and is compatible with existing clear-history and backup/import behavior. | Requiring photo markers in backups or history would need a schema/backup contract change. |

## 4. Functional Requirements

### FR-1: Photo input, local validation/preprocessing, preview, privacy note, and explicit send/remove in Today chat

- Requirement: In the Today KI-Chat area only, render a keyboard-operable **„Foto hinzufügen“** button (`data-testid="chat-photo-select"`) associated with a single-file `<input type="file" accept="image/*" capture="environment" data-testid="chat-photo-input">` (one photo per request; mobile may open the camera, desktop the file picker). Selecting a file validates MIME type (`image/jpeg`, `image/png`, `image/webp`) and input size (`≤ 10 * 1024 * 1024` bytes), reads/decodes it, rejects unreadable/corrupt/oversized-dimension images, downscales to max 1024 px longest side preserving aspect ratio, fills a white background, encodes JPEG quality `0.8`, and validates the resulting `data:image/jpeg;base64,...` data URL (≤ `4 * 1024 * 1024` chars). On success, show a local preview (`data-testid="chat-photo-preview"`, `<img data-testid="chat-photo-image">` with German alt text `Vorschau des ausgewählten Fotos`), the exact German privacy note in `data-testid="chat-photo-note"` — `Das Foto wird an den in den Einstellungen konfigurierten KI-Anbieter gesendet und nicht lokal gespeichert. Das Modell muss Bilder unterstützen.` — and buttons **„Foto senden“** (`data-testid="chat-photo-send"`) and **„Foto entfernen“** (`data-testid="chat-photo-remove"`). Selecting or previewing a photo must not perform any network request or database write. Remove clears the preview, data URL, input value, status and photo error, hides the preview and returns focus to `chat-photo-select`; the same file can then be selected again. Invalid selection shows a German error in the existing `chat-error` element (`role="alert"`), shows no preview, clears the file input value and performs no request/write. No photo input/action exists in the manual fallback form or past-day forms.
- Acceptance criteria (Given/When/Then):
  - Given a profile and configured online AI on Today, when the chat renders, then `chat-photo-select` („Foto hinzufügen“) and the single-file input with `accept="image/*"` and `capture="environment"` are present next to the text input; the manual fallback form and past-day entry forms contain no photo input/button.
  - Given a valid JPEG, PNG or WebP ≤ 10 MiB, when the user selects it, then a preview appears with an `<img>` whose `src` is a validated `data:image/jpeg;base64,...` URL and German alt text, `chat-photo-note` contains the exact privacy/model hint, `chat-photo-send` and `chat-photo-remove` are shown, the file input value is reset (same file can be selected again), and no network request or database change occurs.
  - Given a preview is shown, when the user clicks „Foto entfernen“, then the preview is hidden, the image `src` is removed, the pending photo is discarded, status/error are cleared, focus returns to `chat-photo-select`, no request/write occurs, and selecting the same file again works.
  - Given a wrong MIME type (including `image/svg+xml`, `text/plain`, empty type), a file larger than 10 MiB, a corrupt/undecodable image, or a zero-byte file, when selected, then `chat-error` shows a German `role="alert"` message, no preview is shown, the file input is reset, and no request/write occurs.
  - Given the AI is unconfigured, offline, or the latest turn is pending/failed, when the chat is rendered, then the photo select input/button is disabled; a preview already shown remains visible but `chat-photo-send` is disabled until chat is sendable again, while `chat-photo-remove` remains usable when not busy.
  - Given a preview is active and the user navigates away, reloads, or the view is destroyed, then no upload occurs, the preview/DOM image is removed, and no photo data is persisted.
- Priority: Must
- Verification: Unit tests for `meal-photo` constants/validation/error codes and filename/caption rules; Playwright e2e for button/input attributes, preview/note/labels, valid/invalid file matrix, remove/reselect, no request/write on selection/remove, gating and navigation/reload discard, absence in fallback/past forms, 360px/keyboard/axe checks, and DOM/DB/storage inspection.

### FR-2: Send photo with optional text note to configured multimodal AI and use the existing proposal/confirm flow

- Requirement: Clicking **„Foto senden“** with an active preview calls `sendPhotoMessage({ photoDataUrl, text, isOnline })` on the `chat-nutrition` control. The control validates the photo data URL and caption (optional; trimmed; empty allowed; max 2000 chars), requires configured provider, online state, and no pending/failed latest turn, builds messages as `[system prompt, ...last 20 persisted valid chat messages as text, current user message with content [{ type: 'text', text: instructionWithOptionalCaption }, { type: 'image_url', image_url: { url: photoDataUrl } }]]`, and sends exactly one request through the existing `inferenceClient.sendChatCompletion` to `POST <baseUrl>/chat/completions` with the existing `Authorization: Bearer`, `model`, `stream: false` and timeout behavior. The response is parsed/validated by the existing strict contract. On a valid response, persist in one transaction: a user `chat_message` with content equal to the trimmed caption or `Foto` if empty, an assistant `chat_message` with the parsed message, a `chat_turn` with `target_date` = current local today, `status = 'answered'`, no error fields, and `user_message_id`/`assistant_message_id` set; for proposals, create a pending `food_proposal` and its `proposal_item` rows exactly like a text turn. The view clears the preview, pending photo and caption input (and resets the file input) after success, renders the normal chat state/proposal review, and keeps the existing confirm/discard flow: confirming adds food/movement entries with `source = 'ai'` and updates today’s metrics; no entries are created before confirmation. An empty caption is allowed; a non-empty caption is sent to the model as part of the text instruction and stored verbatim (trimmed). Success/failure must not alter any existing schema/backup/CSP contract.
- Acceptance criteria (Given/When/Then):
  - Given a configured online chat and a preview with caption `Mein Mittagessen`, when the user clicks „Foto senden“, then exactly one POST to `${baseUrl}/chat/completions` is made with the existing headers/model/stream, `messages[0]` is the system prompt, prior persisted messages appear as text messages in order (up to 20), the last message is `{ role: 'user', content: [{ type: 'text', text: <contains caption and German photo instruction> }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,...' } }] }`; the preview is cleared; after a proposal fixture the chat shows the user message `Mein Mittagessen`, assistant summary and pending proposal review with items; no `food_entry`/`movement_entry` exists yet; confirming creates entries with `source = 'ai'` and updates intake/movement/metrics.
  - Given an empty caption and a valid photo, when sent, then the request text part still contains the German photo instruction, the persisted user message content is `Foto`, and the proposal/confirm flow works as above.
  - Given a clarification response fixture, when sent, then user message (`caption` or `Foto`), assistant clarification message and an answered turn are persisted, no proposal/entries are created, and a follow-up text message is accepted with the previous messages included as text history.
  - Given a photo turn succeeds, when the app reloads, then the user/assistant messages and any proposal persist as ordinary text chat rows; no image preview/data is restored and no photo data appears in the database or backup; reloaded chat can send a follow-up text message.
  - Given a caption longer than 2000 characters or a missing/invalid/oversized photo data URL, when `sendPhotoMessage` is called, then the corresponding typed error is thrown before any request or database write, and the boundary shows the mapped German message.
  - Given the system prompt is built, it includes an instruction that an attached photo of a meal should be estimated/described in German while preserving the existing JSON-only rules.
- Priority: Must
- Verification: Unit tests for `sendPhotoMessage` (proposal/clarification/empty caption/caption trimming/history/multimodal message shape/single request/atomic success persistence/no DB change on validation or inference errors), `prompt` tests for `buildPhotoMessages` and system prompt, Playwright e2e with AI stub for request body, preview clearing, chat/proposal/confirm flow, reload persistence and follow-up text chat.

### FR-3: Explicit-send semantics, failure handling, busy/double-submit protection, and German error feedback

- Requirement: Selection, processing, preview and removal must never send a network request; only clicking **„Foto senden“** triggers `sendPhotoMessage`. While photo processing or sending is in progress, use the existing chat busy state to disable competing controls (`chat-input`, `chat-send`, `chat-photo-select`, `chat-photo-input`, `chat-photo-send`, `chat-photo-remove`, `chat-clear-history`, retry where applicable), show a German status in `chat-photo-status` (`role="status"`, e.g. `Foto wird vorbereitet …` / `Foto wird ausgewertet …`), and ignore/clear any file `change` received while busy (reset input value). Concurrent/duplicate clicks while busy must execute at most one request. On photo processing/validation/inference success persistence failure, show a German error in `chat-error` (`role="alert"`), clear the busy state, re-enable controls consistently, keep the preview and caption available for retry/removal (unless the failure was file read/validation, where no preview exists), and create no partial database rows. Inference failures (offline, network, timeout, HTTP such as model-without-image-support, invalid response/JSON) must leave all chat/proposal/entry tables unchanged; offline/unconfigured preconditions must reject before any request. No native `window.confirm`/dialog is used. Disposal guards prevent DOM updates after view destruction.
- Acceptance criteria (Given/When/Then):
  - Given a preview is active, when the user does not click „Foto senden“ (e.g. only types a caption, removes the preview, reloads or navigates), then no AI request is made and no database write occurs.
  - Given a file is being processed or a photo request is in flight, then the chat/photo controls are disabled, `chat-photo-status` shows a German status with `role="status"`, a synthetic `change` event on the file input is ignored and its value reset, and rapid double-click/Enter on „Foto senden“ yields at most one request.
  - Given the AI stub returns HTTP 500, malformed JSON, an invalid response contract, times out, or the network fails during a photo request, then `chat-error` shows the mapped German `role="alert"` message, preview and caption remain, the preview can be retried or removed, busy ends and controls re-enable, all table row counts/content remain unchanged, no failed/pending chat turn is created, and no `pageerror`/unhandled rejection occurs.
  - Given offline/unconfigured state or a pending/failed latest turn, when `sendPhotoMessage` is invoked directly, then it rejects with the existing typed error (`INFERENCE_OFFLINE`, `INFERENCE_UNCONFIGURED`, or `CHAT_TURN_UNRESOLVED`), performs no request or database write, and the boundary maps it to German.
  - Given a valid photo request is retried after an inference failure while the preview remains, then a successful response follows the FR-2 success path and the preview is cleared; after failure, removing the preview clears the pending data and no further request is made.
  - Given the view is destroyed while a photo operation is pending, no DOM updates or errors occur after disposal; an in-flight request that later succeeds may persist a normal answered text turn per existing chat behavior without storing the image.
- Priority: Must
- Verification: Unit tests for validation/precondition/inference-failure/transaction-rollback error paths and no DB writes; boundary unit/e2e for busy/disabled states, ignored change reset, double-send guard, status/alert roles, retry/remove flows, and no page errors; Playwright diagnostics and DB table comparisons.

### FR-4: Photo is transient only; no schema migration, backup change, or CSP change

- Requirement: The image file, its data URL, bytes and derived preview must never be persisted: no `photo` column/table, no bytea/blob/blob URL, no IndexedDB/localStorage/sessionStorage/cookie/Cache Storage entry, no log/console output, and no backup export field. The photo data URL exists only in JS memory and as the `img.src` of the active preview; it is removed on success, removal, view destruction and reload. Only the text chat message (`caption` or `Foto`), assistant response and proposal/proposal items are persisted; backup export/import therefore contains only those text rows and stays at `formatVersion: 1`, `schemaVersion: 2`. No database migration is added; `SCHEMA_VERSION` and all existing tables/constraints remain `2`/unchanged (`schema_migration` rows unchanged). `index.html` CSP remains exactly as-is; no `blob:` object URLs, workers, inline scripts/styles, external URLs or unsafe DOM APIs are introduced. All SQL remains static/parameterized and existing prepared statements are used.
- Acceptance criteria (Given/When/Then):
  - Given a photo is selected, sent successfully, sent and failed, or removed, when inspecting all PGlite tables, IndexedDB/localStorage/sessionStorage/cookies/Cache Storage, diagnostics logs and the downloaded backup JSON, then no `data:image`, base64 photo payload, filename/photo metadata or image bytes appear; only expected text chat/proposal rows exist.
  - Given a successful photo turn with a proposal, when exporting a backup and importing it, then the backup has `formatVersion: 1`, `schemaVersion: 2`, no photo fields/data, and the restored chat contains the same user text (`caption` or `Foto`) and assistant/proposal text without any image.
  - Given a fresh schema v2 database, when the app starts after implementation, then no migration v3 runs and `SCHEMA_VERSION` remains `2`; an existing schema v2 database works unchanged.
  - Given the preview is active, then the only photo data in the DOM is the `img[data-testid="chat-photo-image"]` `src` data URL; after success/removal/destroy it is absent. No `URL.createObjectURL`/`blob:` URL is created; `index.html` diff is empty; security static scan finds no new literal external URL/unsafe DOM/eval/console usage.
  - Given all runtime SQL added/used, then queries use static SQL or `$1..$n` placeholders with parameter arrays; no image/caption value is interpolated into SQL.
- Priority: Must
- Verification: Unit tests inspecting PGlite rows after success/failure; Playwright storage/cache/backup/DOM/network/diagnostics scans, backup export/import regression, schema/static assertions; reviewer audit of diff/CSP/SQL.

### FR-5: PWA precache/cache version and documentation update

- Requirement: Two new runtime modules (`chat-nutrition/entity/meal-photo.js`, `chat-nutrition/boundary/photo-input.js`) are added to `sw.js` `PRECACHE_URLS` alongside all modified runtime files. `CACHE_VERSION` is incremented from `'v5'` to `'v6'` (`CACHE_NAME` becomes `smarter-eat-shell-v6`). All runtime URLs remain relative; the app continues to work under root and `/smarter-eat/` subpaths with no build step and no runtime dependencies. `README.md` documents the photo action, the transient/no-local-storage behavior, the privacy/model-support note, explicit send, and the updated cache version. Offline behavior remains: app shell/local data work offline; photo select is disabled when offline or unconfigured; existing text chat/manual fallback behavior continues.
- Acceptance criteria (Given/When/Then):
  - Given the implemented repository, then `sw.js` contains `const CACHE_VERSION = 'v6';`, `PRECACHE_URLS` exactly covers all runtime files including both new modules, and after activation the cache `smarter-eat-shell-v6` contains all precached URLs.
  - Given the app runs under `/smarter-eat/` and after service worker activation offline, then no third-party requests occur, existing offline local-data/text flows work, and photo select is disabled while offline/unconfigured with a clear German state; no photo upload is attempted offline.
  - Given `README.md`, then it documents photo capture in Today KI-Chat, explicit send/preview, transient storage, AI model image-support requirement, and the cache version note.
  - Given `package.json`, then there are no production dependencies and no build script change.
- Priority: Must
- Verification: Static precache/version tests (including updated pinned version assertions), Playwright offline/subpath/PWA tests, compatibility tests, reviewer documentation/diff audit.

## 5. Non-Functional Requirements

### NFR-1: Security and privacy

- Requirement: Photos leave the device only on explicit **„Foto senden“** and only to the configured `POST <baseUrl>/chat/completions` endpoint using the existing `Authorization: Bearer` header; no other network request, analytics, CDN or external asset is added. Photo data is never written to PGlite/IndexedDB/localStorage/sessionStorage/cookies/Cache Storage/logs/console/backups/URLs (other than a `data:` URL in the active preview `<img>`), and the preview is removed on success/removal/destroy. The API token must not appear in DOM, storage, cache, logs, request bodies (other than the existing Authorization header), or errors; provider error details/stacks are not exposed. All user/provider text renders via `textContent`/DOM nodes only (no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, `console.*`). CSP in `index.html` is unchanged; no literal external URLs are added to source. All SQL is static/parameterized. SVG and other non-allowed image MIME types are rejected; image data URLs are strictly pattern/size validated before use in the request or `img.src`.
- Measurable acceptance criteria: Playwright network log contains only same-origin app-shell/PGlite requests and, after explicit send, one POST to the configured AI URL; selection/remove cause zero AI requests; scans of tables/storage/cookies/cache/backup/console contain no `data:image`/photo payload; token absent from DOM/storage/cache/console/body (except Authorization header); static security scan finds no forbidden DOM/eval/console/literal external URL; CSP violation list is empty; ESLint passes; reviewer audits image size/MIME validation and data flow.
- Verification method: Unit entity validation tests; Playwright security/network/storage/token/CSP tests (`security.spec.js` + new e2e cases); reviewer audit; lint gate.

### NFR-2: Reliability and data integrity

- Requirement: Only valid responses cause database writes; success persistence (user message, assistant message, answered turn, proposal/items) is atomic in one PGlite transaction. Any validation/precondition/inference/parse/transaction failure leaves all existing rows unchanged and creates no partial turn/proposal/message; no pending/failed photo turn is left behind. Success turns are ordinary answered v2 rows compatible with reload, history, clear-history and backup/import. File validation errors and processing failures leave the UI usable; disposal guards prevent post-destroy DOM updates; no unhandled rejections or page errors occur in normal/error flows. Cleanup of transient photo state is deterministic on success/removal/destroy.
- Measurable acceptance criteria: Validation/precondition/inference-failure matrices leave all table row counts/content identical; forced fault during the success persistence transaction rolls back every row from that attempt (user/assistant message, turn, proposal, items) with prior rows unchanged; successful turn is atomic and survives reload; no `pageerror`/unhandled rejection in e2e flows; repeated preview remove/success leaves no image data in state/DOM.
- Verification method: Unit PGlite success/rollback/error-matrix tests; Playwright failure/retry/reload and diagnostics tests; reviewer audit of transaction boundary (inference outside transaction, persistence after valid parse inside one transaction).

### NFR-3: Accessibility and German UX

- Requirement: Photo controls use native keyboard-operable buttons (`type="button"`) with visible focus and German accessible names; the file input is associated with the **„Foto hinzufügen“** button and accepts keyboard activation; preview `<img>` has a German `alt`; the privacy note is readable text; **„Foto senden“**/„Foto entfernen“ are native buttons; status uses `role="status"` (`chat-photo-status`) and errors use `role="alert"` (`chat-error`); disabled states use native `disabled`; focus is not trapped; after remove focus returns to `chat-photo-select`; all visible text is German; no native dialogs; no horizontal overflow at 360px; target WCAG 2.2 AA-oriented behavior consistent with the app.
- Measurable acceptance criteria: Axe scan on Today with photo controls and preview shows no serious/critical violations; keyboard-only user can Tab to **„Foto hinzufügen“**, trigger file selection, Tab to **„Foto senden“**/„Foto entfernen“ and activate them; labels/roles/alt/privacy note exact German strings asserted; 360px viewport has no horizontal overflow; disabled states exposed natively; focus-visible styling applies.
- Verification method: Playwright + `@axe-core/playwright`, keyboard/focus/viewport tests, label/role assertions, reviewer accessibility audit.

### NFR-4: Offline PWA compatibility, subpath operation, and no-build constraints

- Requirement: New runtime modules are native ES modules under `src/smarter-eat/chat-nutrition/{entity,boundary}/` using relative URLs; all runtime files are listed in `sw.js` `PRECACHE_URLS`; `CACHE_VERSION` is `v6`. The app works under root and `/smarter-eat/` subpaths, has no production build/bundler/runtime dependency, and keeps the existing cache-first offline shell behavior. Photo upload requires network and configured AI; when offline/unconfigured, photo selection/sending is disabled and existing offline text/local data flows remain intact. Preview/local processing requires no network.
- Measurable acceptance criteria: Precache list equals runtime file list; cache name is `smarter-eat-shell-v6`; offline reload/local flows pass; photo controls disabled offline/unconfigured; subpath tests pass; `package.json` has no production dependencies/build script; no CSP change.
- Verification method: Static precache/version tests (`offline-pwa.spec.js` + updated pinned assertions), Playwright offline/subpath/compatibility tests, reviewer audit.

### NFR-5: Performance and responsiveness

- Requirement: File reading/decoding/downscaling and the AI request are asynchronous and do not block UI rendering; input/output image payload is bounded by A1 limits (≤10 MiB input, ≤1024 px longest side JPEG data URL ≤4M chars); busy states prevent duplicate/competing actions; one request per send; existing 30s inference timeout applies. Typical local photo preparation and request handling remain responsive; no synchronous long-running loops in boundary/control.
- Measurable acceptance criteria: In Playwright, selecting a representative valid 1–2 MiB JPEG/PNG shows the downscaled preview within 2 seconds; the output data URL is a JPEG with longest side ≤1024 px and length ≤4M chars; clicking **„Foto senden“** with a fast stub completes, clears preview and renders result within 2 seconds; a 10 MiB+1 input is rejected promptly without decode; controls show busy/disabled states during processing/send and re-enable after completion/error; no synchronous long-running loops in boundary code.
- Verification method: Playwright timing/size/busy assertions; boundary/e2e boundary-value tests for 10 MiB and dimensions; reviewer inspection of async flow and constants.

### NFR-6: Maintainability, BCE placement, and quality gates

- Requirement: Changes stay in the existing `chat-nutrition` BC plus `styles/app.css`, `sw.js`, `README.md`; new pure entity `meal-photo.js` and boundary preprocessing helper `photo-input.js`; no new BC, no cross-BC dependency additions beyond existing `inferenceClient`/`providerConfiguration`/`db`/`dailyLog` injections, no business logic/SQL in boundary, no schema/migration/backup/CSP changes. `npm run check` passes after tester updates; control/entity coverage stays ≥80% lines (new entity and extended control covered); duplication ≤5%; ESLint unsafe-DOM/eval rules pass.
- Measurable acceptance criteria: File placement matches Section 6; boundary only calls own control/existing boundary helpers/own entity constants and browser APIs; control uses own entity/prompt plus existing injected services, no SQL interpolation; `npm run lint`, `npm run duplication`, `npm run test:unit`, `npm run test:e2e`, `npm audit --omit=dev --audit-level=high`, `npm run check` pass; README updated; no production dependency/build change.
- Verification method: Quality-gate commands, coverage/duplication reports, reviewer structural/diff audit.

## 6. BCE Architecture

### Business components overview

| BC | Status (new/extended/existing) | Responsibility | Layers used |
| --- | --- | --- | --- |
| `chat-nutrition` | Extended | Photo input/preview in Today chat boundary; transient photo preprocessing; multimodal prompt; `sendPhotoMessage` control; persistence of successful text/proposal turn only; German photo errors. | Boundary, Control, Entity |
| `inference-settings` | Existing | Supplies configured base URL/token/model and configured status; no change. | Boundary, Control, Entity |
| `daily-log` | Existing | Creates food/movement entries from confirmed proposals via existing `addEntries`; no change. | Boundary, Control, Entity |
| `local-store` | Existing | PGlite adapter, transactions, schema v2/migrations; no change (no migration). | Boundary only |
| `data-backup` | Existing | Exports/imports schema v2 tables; photo turns are ordinary text chat rows; no change. | Boundary, Control, Entity |
| `app-shell` | Existing | Composes Today view/chat; injects existing `chatConversation`; no production change. | Boundary only |
| `profile` | Existing | Profile gate/snapshot; no change. | Boundary, Control, Entity |

Dependency rules: `chat-view` (boundary) calls only its own `chatConversation` control methods and own boundary helpers (`photo-input.js`, `manual-fallback-form.js`) plus own entity constants/validation; no SQL. `sendPhotoMessage` (control) uses own `meal-photo` entity, own `prompt`, injected `db`/`dailyLog`/`providerConfiguration`/`inferenceClient`; no new cross-BC imports. `meal-photo` entity has no imports from other BCs. `app-shell` needs no import/change because `chat-view` already receives `chatConversation`.

### `chat-nutrition` (extended)

- **Boundary** — `photo-input.js` (new):
  - Browser-only preprocessing helper (no network, no storage, no DB).
  - Imports constants/validation helpers from `../entity/meal-photo.js`.
  - Exports `preparePhotoFile(file)` → `Promise<string>` (validated `data:image/jpeg;base64,...` data URL):
    - guard missing/non-object file with `INVALID_PHOTO`/`PHOTO_READ_FAILED`;
    - validate MIME via entity allowed list (`image/jpeg`, `image/png`, `image/webp`; reject SVG/other/empty) → `PHOTO_UNSUPPORTED`;
    - validate `file.size` integer/non-negative and `≤ MAX_PHOTO_INPUT_BYTES` → `PHOTO_TOO_LARGE`;
    - read via `FileReader.readAsDataURL` (reject read error → `PHOTO_READ_FAILED`), decode with `Image` (`onload`/`onerror`; reject decode/zero dimensions/`> MAX_PHOTO_SOURCE_DIMENSION` → `PHOTO_PROCESS_FAILED` or `PHOTO_READ_FAILED`);
    - create canvas, compute scale `min(1, MAX_PHOTO_DIMENSION / max(width, height))`, dimensions at least 1, fill white background, draw scaled image, `canvas.toDataURL('image/jpeg', PHOTO_JPEG_QUALITY)`; failure/empty → `PHOTO_PROCESS_FAILED`;
    - validate result with entity `validatePhotoDataUrl` (data URL prefix/pattern and max length) and return it.
  - Does not use `URL.createObjectURL`, `fetch`, `console`, storage or `innerHTML`.
- **Boundary** — `chat-view.js` (extended):
  - Adds photo action next to chat input:
    - native button **„Foto hinzufügen“** `type="button"` `data-testid="chat-photo-select"`;
    - hidden single-file `<input type="file" accept="image/*" capture="environment" data-testid="chat-photo-input">` (no `multiple`), triggered by the button;
    - preview host `div` `data-testid="chat-photo-preview"` (hidden initially) containing `<img data-testid="chat-photo-image" alt="Vorschau des ausgewählten Fotos">`, privacy note `<p data-testid="chat-photo-note">` with exact German text from FR-1, status `<p data-testid="chat-photo-status" role="status">`, and native buttons **„Foto senden“** (`data-testid="chat-photo-send"`) and **„Foto entfernen“** (`data-testid="chat-photo-remove"`).
  - View-local state: `pendingPhotoDataUrl` (or null) and shared `busy`; `renderPhotoPreview()` updates preview visibility, `img.src` (assign only validated data URL; `removeAttribute('src')` when cleared), control disabled states; `updateChatControls()` extends existing logic:
    - `chat-input`/`chat-send`/`chat-photo-select`/`chat-photo-input` follow existing `canInteract = state && state.canSend && !busy`;
    - `chat-send` disabled while a preview is pending (prevent sending caption as plain text);
    - `chat-photo-send` disabled when `!canInteract || !pendingPhotoDataUrl`;
    - `chat-photo-remove` disabled when `disposed || busy` (allowed when offline/unconfigured and preview exists);
    - `clearButton`/retry busy behavior unchanged; photo controls disabled while any chat busy operation runs.
  - File input `change` handler:
    - guard disposed/busy; if busy, ignore change and reset `photoInput.value = ''`;
    - clear `chatError`/`chat-photo-status`; clear previous preview/pending; set `busy = true`; `updateChatControls()`; set status `Foto wird vorbereitet …`;
    - `await preparePhotoFile(file)`; if disposed return; on success set `pendingPhotoDataUrl`, render preview, clear status; on error set `chatError` = `chatErrorMessage(error)`, clear preview/status; finally reset `photoInput.value = ''`, `busy = false`, update controls (if not disposed).
  - **„Foto entfernen“** handler: guard disposed/busy; clear pending/photo data URL, preview `src`, file input value, status and `chatError`; update controls; focus `chat-photo-select`.
  - **„Foto senden“** handler: guard disposed/busy/!state?.canSend/!pendingPhotoDataUrl; clear `chatError`; `busy = true`; update controls; set status `Foto wird ausgewertet …`; call `await chatConversation.sendPhotoMessage({ photoDataUrl: pendingPhotoDataUrl, text: chatInput.value, isOnline: isOnlineNow() })`; if disposed return; on success clear pending photo/file input/preview/src, clear caption `chatInput.value = ''`, clear status, set `state = nextState`, `renderState()`, focus `chat-input`; on error keep preview and caption, set `chatError` = `chatErrorMessage(error)`, clear status; finally `busy = false`, update controls if not disposed.
  - `destroy()`: clear pending photo data, remove image `src`, clear preview DOM (existing `container.replaceChildren()`), keep existing listener cleanup; async handlers check `disposed` before DOM/state updates.
  - Existing text send/retry/dismiss/clear/proposals/notifyDayChanged behavior remains unchanged; manual fallback form unchanged.
- **Boundary** — `manual-fallback-form.js` (extended):
  - Adds German mappings to `ERROR_MESSAGES` used by `chatErrorMessage`:
    - `INVALID_PHOTO`: `Bitte wähle zuerst ein Foto aus.`
    - `PHOTO_UNSUPPORTED`: `Bitte wähle ein Foto im Format JPEG, PNG oder WebP.`
    - `PHOTO_TOO_LARGE`: `Das Foto ist zu groß. Bitte wähle ein Foto mit höchstens 10 MB.`
    - `PHOTO_READ_FAILED`: `Das Foto konnte nicht gelesen werden. Bitte wähle ein anderes Foto.`
    - `PHOTO_PROCESS_FAILED`: `Das Foto konnte nicht verarbeitet werden. Bitte wähle ein anderes Foto.`
  - Existing inference-kind mappings and fallbacks stay unchanged.
- **Control** — `prompt.js` (extended):
  - `buildSystemPrompt()` keeps the existing German JSON contract and adds a line such as `- Wenn ein Foto beigefügt ist, schätze die abgebildete Mahlzeit und beschreibe sie auf Deutsch.` (existing contract rules unchanged).
  - Adds `buildPhotoMessages(persistedMessages, { photoDataUrl, caption = '' } = {})`:
    - starts from `buildMessages(persistedMessages)` (system prompt + last 20 valid persisted text messages);
    - trims caption; builds German instruction text including caption when non-empty;
    - appends `{ role: 'user', content: [{ type: 'text', text: instruction }, { type: 'image_url', image_url: { url: photoDataUrl } }] }`;
    - does not mutate input arrays/objects and does not read storage/network.
- **Control** — `chat-conversation.js` (extended):
  - Adds `sendPhotoMessage({ photoDataUrl, text = '', isOnline } = {})`:
    1. `const photo = validatePhotoDataUrl(photoDataUrl)`; `const caption = normalizePhotoCaption(text)` (empty allowed; trim; max 2000; invalid type/too long → `INVALID_MESSAGE`).
    2. Resolve online; load config; reject unconfigured (`INFERENCE_UNCONFIGURED`), offline (`INFERENCE_OFFLINE`), and latest pending/failed turn (`CHAT_TURN_UNRESOLVED`) exactly like `sendMessage`, before any request/persistence.
    3. Compute `targetDate = toLocalDateKey(now())`; load last 20 persisted messages via existing `loadMessagesUpTo(db, null)`; build messages via `buildPhotoMessages(persisted, { photoDataUrl: photo, caption })`.
    4. Call `callAndParse(config, messages, online)` outside any DB transaction; catch/convert any thrown error via `toInferenceError` and rethrow an `InferenceError` (no DB writes, no failed turn). On success `parsed` is the existing validated clarification/proposal object.
    5. Persist success atomically in one `db.transaction`:
       - insert user `chat_message` with content `photoUserMessageText(caption)` (caption or `Foto`) returning row;
       - insert `chat_turn` (`user_message_id`, `target_date`, `status = 'pending'`) returning row;
       - call existing `storeAssistantResult(tx, { turnId: turn.id, parsed })` (inserts assistant message, updates turn to `answered` with null errors, inserts pending proposal/items when proposal).
       - any transaction error rolls back all rows; propagate typed/safe error.
    6. Return `loadState({ isOnline: online })`.
  - Existing `sendMessage`, `retryTurn`, `sendMessage` failure lifecycle, `clearHistory`, `dismissTurn`, `saveManualFallback`, `addManualTodayEntry`, `confirmProposal`, `discardProposal` remain unchanged.
- **Entities** — `meal-photo.js` (new, pure module):
  - Exports constants:
    - `PHOTO_MIME_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp'])`
    - `MAX_PHOTO_INPUT_BYTES = 10 * 1024 * 1024`
    - `MAX_PHOTO_DIMENSION = 1024`
    - `MAX_PHOTO_SOURCE_DIMENSION = 12000`
    - `PHOTO_JPEG_QUALITY = 0.8`
    - `MAX_PHOTO_DATA_URL_LENGTH = 4 * 1024 * 1024`
    - `MAX_PHOTO_CAPTION_LENGTH = 2000`
    - `DEFAULT_PHOTO_MESSAGE = 'Foto'`
  - Exports validation helpers throwing typed errors:
    - `validatePhotoMimeType(type)` → normalized MIME or `PHOTO_UNSUPPORTED`;
    - `validatePhotoFileSize(size)` → size or `PHOTO_TOO_LARGE`/`INVALID_PHOTO`;
    - `validatePhotoDataUrl(value)` → validated string or `INVALID_PHOTO` (non-string/empty/pattern mismatch) / `PHOTO_TOO_LARGE` (length limit); accepts only `data:image/(jpeg|png|webp);base64,<base64>`; rejects newlines/whitespace/SVG/non-data/blob URLs;
    - `normalizePhotoCaption(value)` → trimmed string, empty allowed, max `2000`; non-string or too long → `INVALID_MESSAGE`;
    - `photoUserMessageText(caption)` → trimmed caption if non-empty else `DEFAULT_PHOTO_MESSAGE`.
  - Pure: no DOM/browser/DB imports.
- **Dependencies / allowed calls**:
  - `chat-view` → own `chatConversation.sendPhotoMessage`, own boundary helpers `preparePhotoFile`/`chatErrorMessage`, own entity constants; browser DOM/file APIs.
  - `photo-input` → own entity helpers/constants, browser `FileReader`/`Image`/`canvas`.
  - `chat-conversation` → own entity/prompt, injected `db`/`dailyLog`/`providerConfiguration`/`inferenceClient`, existing local-date helper.
  - `prompt`/`meal-photo` → no cross-BC imports.
- **File placement**:
  - New: `src/smarter-eat/chat-nutrition/entity/meal-photo.js`
  - New: `src/smarter-eat/chat-nutrition/boundary/photo-input.js`
  - Changed: `src/smarter-eat/chat-nutrition/control/prompt.js`
  - Changed: `src/smarter-eat/chat-nutrition/control/chat-conversation.js`
  - Changed: `src/smarter-eat/chat-nutrition/boundary/chat-view.js`
  - Changed: `src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js`
  - Changed styling/docs/PWA: `styles/app.css`, `sw.js`, `README.md`
  - Unchanged: `index.html` (CSP), `inference-client.js`, `response-parser.js`, `local-store/**`, migrations, `data-backup/**`, `app-shell.js`, `daily-log/**`, `profile/**`, `inference-settings/**`.

### Cross-component flows and contracts

1. **Select/preview flow**: user clicks **„Foto hinzufügen“** → hidden file input opens camera/file picker → `change` handler busy/disable → `preparePhotoFile(file)` validates MIME/size, reads/decodes/downscales to JPEG data URL → preview `<img>` + privacy note + send/remove buttons shown; file input reset; no network/DB.
2. **Explicit send success flow**: user optionally types caption and clicks **„Foto senden“** → busy/status → `chatConversation.sendPhotoMessage` validates/checks config+online+turn state → `buildPhotoMessages` → `inferenceClient.sendChatCompletion` one POST to configured `/chat/completions` → response parsed with existing strict contract → transaction inserts user text message (`caption` or `Foto`), assistant message, answered turn and (proposal) pending proposal/items → returns chat state → boundary clears preview/photo/caption, renders state/proposal review. Confirming a proposal uses existing `confirmProposal` → `dailyLog.addEntries(..., source: 'ai')` → entries appear in Today.
3. **Explicit send failure flow**: validation/precondition errors reject before request/persistence; inference/parse errors reject before transaction; boundary shows German `chat-error` alert, keeps preview/caption for retry/removal, clears busy; all tables unchanged; no pending/failed turn. Transaction failure rolls back all SQL rows; boundary shows mapped error; no partial rows.
4. **Privacy/transient flow**: photo data URL exists only in chat-view closure/DOM preview while active; cleared on success/remove/destroy/reload; never in PGlite/storage/cache/logs/backups. Successful photo turns persist text rows only; backup/export/import and clear-history operate on ordinary chat rows.
5. **PWA flow**: modified/new runtime files trigger service worker cache `smarter-eat-shell-v6`; offline app shell/local data still work; photo select/send disabled offline/unconfigured; no third-party request.

## 7. Data and Interface Contracts

### 7.1 UI contract (`chat-view.js` / `photo-input.js`)

| Element | Test ID | Contract |
| --- | --- | --- |
| Photo button | `chat-photo-select` | Native `button type="button"`, visible label `Foto hinzufügen`; triggers file input click; disabled when disposed, busy, or chat not sendable (`!state.canSend`). |
| File input | `chat-photo-input` | Hidden `<input type="file" accept="image/*" capture="environment">`, no `multiple`; value reset after every selection outcome/removal/success; disabled while busy; change while busy ignored and value reset. |
| Preview host | `chat-photo-preview` | Hidden until a validated photo is ready; contains image, note, status, send/remove controls; preview hidden and `img.src` removed when no pending photo. |
| Preview image | `chat-photo-image` | `<img>` with only validated `data:image/jpeg;base64,...` `src` while preview active; `alt="Vorschau des ausgewählten Fotos"`; `src` removed on clear/destroy. |
| Privacy note | `chat-photo-note` | Exact text: `Das Foto wird an den in den Einstellungen konfigurierten KI-Anbieter gesendet und nicht lokal gespeichert. Das Modell muss Bilder unterstützen.` |
| Photo status | `chat-photo-status` | `role="status"`; German transient status `Foto wird vorbereitet …` / `Foto wird ausgewertet …`; cleared on completion/error/remove. |
| Send photo button | `chat-photo-send` | Native `button type="button"`, label `Foto senden`; disabled unless preview exists, not busy, and chat sendable. |
| Remove photo button | `chat-photo-remove` | Native `button type="button"`, label `Foto entfernen`; disabled while busy/disposed; clears preview and focuses `chat-photo-select`. |
| Chat error | `chat-error` (existing) | `role="alert"`; shows German mapped file/validation/precondition/inference errors; cleared on next action/selection. |

- Photo input/action appears only in Today chat form, not in manual fallback or past-day forms.
- Existing `chat-send` is disabled while a preview is pending; `chat-input` remains available for optional caption when chat is sendable.
- Busy/disabled matrix: while processing/sending, `chat-input`, `chat-send`, `chat-photo-select`, `chat-photo-input`, `chat-photo-send`, `chat-photo-remove`, `chat-clear-history` and retry actions are disabled (or guarded) consistently; all re-enable appropriately when busy ends.
- Styling in `styles/app.css` uses existing variables/layout; preview image constrained (`max-width: 100%`), responsive, no horizontal overflow at 360px; focus-visible inherited.

### 7.2 Control contract (`chat-nutrition/control/chat-conversation.js`)

```text
chatConversation.sendPhotoMessage({
  photoDataUrl: string,
  text?: string,        // optional caption; empty allowed after trim
  isOnline?: boolean
}): Promise<ChatState>
```

Validation / error table:

| Condition | Error code / kind | German boundary message (`chatErrorMessage`) |
| --- | --- | --- |
| Missing/non-string/empty/unsupported data URL pattern or non-data/blob URL | `INVALID_PHOTO` | `Bitte wähle zuerst ein Foto aus.` |
| Data URL longer than `4 * 1024 * 1024` chars | `PHOTO_TOO_LARGE` | `Das Foto ist zu groß. Bitte wähle ein Foto mit höchstens 10 MB.` |
| Caption non-string or trimmed length > 2000 | `INVALID_MESSAGE` | `Bitte gib eine Nachricht mit 1 bis 2000 Zeichen ein.` |
| AI not configured | `INFERENCE_UNCONFIGURED` | existing German unconfigured message |
| Offline | `INFERENCE_OFFLINE` | existing German offline message |
| Latest turn pending/failed | `CHAT_TURN_UNRESOLVED` | existing German unresolved-turn message |
| File MIME not JPEG/PNG/WebP | `PHOTO_UNSUPPORTED` | `Bitte wähle ein Foto im Format JPEG, PNG oder WebP.` |
| Input file > 10 MiB | `PHOTO_TOO_LARGE` | `Das Foto ist zu groß. Bitte wähle ein Foto mit höchstens 10 MB.` |
| File read error | `PHOTO_READ_FAILED` | `Das Foto konnte nicht gelesen werden. Bitte wähle ein anderes Foto.` |
| Decode/canvas/dimension/data-URL processing failure | `PHOTO_PROCESS_FAILED` | `Das Foto konnte nicht verarbeitet werden. Bitte wähle ein anderes Foto.` |
| Inference network/timeout/http/invalid response/parse error | `InferenceError` kind (`network`/`timeout`/`http`/`invalid_response`) | existing German inference error mapping |

Success behavior:
- inference runs before any DB write; parsed response must satisfy existing contract;
- one transaction inserts user `chat_message` (`caption` trimmed or `Foto`), assistant `chat_message` (`parsed.message`), `chat_turn` (`target_date` current local today, `status = 'answered'`, null error fields, both message IDs), and for proposals pending `food_proposal` + `proposal_item` rows (positions from 0) using existing SQL helpers;
- returns the existing `loadState({ isOnline })` shape; no new state fields are required;
- no failure path inserts user/assistant/turn/proposal rows or marks a failed turn.

### 7.3 Image preprocessing contract (`photo-input.js` / `meal-photo.js`)

- Accepted input: `file.type` exactly `image/jpeg`, `image/png` or `image/webp`; `file.size` integer 0..`10 * 1024 * 1024` (0 rejected as invalid/unreadable); one file.
- Rejected: SVG, GIF, HEIC/other MIME, empty MIME, >10 MiB, unreadable/corrupt/zero-dimension image, source width or height >12000 px, output data URL length >`4 * 1024 * 1024` chars.
- Processing: `FileReader.readAsDataURL(file)` → `Image` decode → canvas scale to `scale = min(1, 1024 / max(width, height))` with integer dimensions ≥1 → white background fill → `drawImage` → `canvas.toDataURL('image/jpeg', 0.8)` → `validatePhotoDataUrl`.
- Output always `data:image/jpeg;base64,<base64>`; no `URL.createObjectURL`, `fetch`, storage, logging or `innerHTML`.
- Input value reset after selection/error/remove/success so the same file can be selected again.

### 7.4 Multimodal request contract (`prompt.js` / `inference-client.js`)

`buildPhotoMessages(persistedMessages, { photoDataUrl, caption = '' })` returns:

```json
[
  { "role": "system", "content": "<existing German JSON contract + photo sentence>" },
  { "role": "user", "content": "<previous persisted text message>" },
  { "role": "assistant", "content": "<previous persisted text message>" },
  {
    "role": "user",
    "content": [
      {
        "type": "text",
        "text": "Bitte schätze die Mahlzeit auf diesem Foto. Zusätzliche Beschreibung des Nutzers: <caption>"
      },
      {
        "type": "image_url",
        "image_url": { "url": "data:image/jpeg;base64,..." }
      }
    ]
  }
]
```

- When caption is empty, text is `Bitte schätze die Mahlzeit auf diesem Foto.` (no trailing caption label).
- Up to last 20 persisted valid messages (existing `buildMessages` behavior) are included as text messages before the current photo message; the current photo user message is not yet persisted, so it is not duplicated.
- Request body remains `{ model, messages, stream: false }`, `POST <baseUrl>/chat/completions`, `Content-Type: application/json`, `Authorization: Bearer <token>`, existing 30s timeout and error classification; `inference-client.js` requires no production change because it forwards `messages` unchanged.
- Response must match existing strict contract: `kind` `clarification`/`proposal`, German `message` 1..1000, proposal items 1..50 with `kind` `food`/`movement`, description 1..200, integer kcal 0..20000.

### 7.5 Persistence and data effects matrix

| Data | After selection/preview/remove/failure | After successful photo response | After confirming proposal |
| --- | --- | --- | --- |
| Photo file/bytes/data URL | Memory/DOM preview only while active; removed otherwise; never persisted | Removed from memory/DOM; never persisted | Never persisted |
| `chat_message` (user) | **Unchanged** | New row: `role='user'`, content = trimmed caption or `Foto` | Unchanged |
| `chat_message` (assistant) | **Unchanged** | New row: `role='assistant'`, content = parsed German message | Unchanged |
| `chat_turn` | **Unchanged** | New row: target_date = local today, `status='answered'`, both message IDs, errors null | Unchanged |
| `food_proposal` / `proposal_item` | **Unchanged** | For proposal response: pending proposal + items | Proposal `confirmed`, `resolved_at` set (existing) |
| `food_entry` / `movement_entry` | **Unchanged** | **Unchanged** | New rows `source='ai'` from items (existing) |
| `profile`, `inference_config`, `day`, `schema_migration` | **Unchanged** | **Unchanged** (day refreshed by day view/confirm path as existing) | Existing behavior |
| Backup export | **Unchanged** | Text chat rows included as ordinary `chatMessages`; no photo data | Entries included as existing |
| Schema version / migrations | `2` / none | `2` / none | `2` / none |

### 7.6 Service worker and repository contract

- `sw.js`: add `./src/smarter-eat/chat-nutrition/entity/meal-photo.js` and `./src/smarter-eat/chat-nutrition/boundary/photo-input.js` to `PRECACHE_URLS`; bump `CACHE_VERSION` `'v5'` → `'v6'`; keep fetch strategy unchanged (same-origin GET only; POST/AI/chat completions bypassed).
- `README.md`: document Today chat photo capture, camera/file picker, preview/privacy note, explicit send, transient no-storage/no-backup behavior, AI model must support images, manual/text fallback, and cache version update.
- `index.html`: unchanged (CSP `img-src 'self' data:` supports preview; no inline code).
- `package.json`: unchanged; no production dependencies or build step.

## 8. Implementation Plan

Ownership: **implementer owns production files and production configuration only** and must not modify any file under `tests/**` or `docs/handoffs/**`. **Tester owns `tests/**` only** and must not modify production files.

Ordered production changes:

1. **Entity — `src/smarter-eat/chat-nutrition/entity/meal-photo.js` (new)**
   - Add constants and pure validation helpers per Section 6/7.3 (`validatePhotoMimeType`, `validatePhotoFileSize`, `validatePhotoDataUrl`, `normalizePhotoCaption`, `photoUserMessageText`) with typed error codes and German internal messages.
   - Keep module free of DOM/DB/network imports.

2. **Control — `src/smarter-eat/chat-nutrition/control/prompt.js` (changed)**
   - Add the German photo instruction line to `buildSystemPrompt()` without changing existing JSON contract rules.
   - Add `buildPhotoMessages(persistedMessages, { photoDataUrl, caption })` returning system + last 20 history + multimodal current user message per Section 7.4; do not mutate inputs.

3. **Control — `src/smarter-eat/chat-nutrition/control/chat-conversation.js` (changed)**
   - Import photo entity helpers and `buildPhotoMessages`.
   - Implement and export `sendPhotoMessage` per Section 6/7.2: validate photo/caption; resolve online/config/unresolved turn; build messages; call existing inference/parse path; on valid parse persist user/assistant/turn/proposal atomically using existing `storeAssistantResult`; return `loadState`; no DB write on any failure.
   - Keep all existing methods/SQL/behavior unchanged.

4. **Boundary — `src/smarter-eat/chat-nutrition/boundary/photo-input.js` (new)**
   - Implement `preparePhotoFile(file)` per Section 6/7.3: entity validation, FileReader, Image decode, dimension guard, canvas downscale/JPEG encode with white fill, entity data-URL validation; typed errors; no storage/network/logging/object URLs.

5. **Boundary — `src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js` (changed)**
   - Add German `ERROR_MESSAGES` entries for `INVALID_PHOTO`, `PHOTO_UNSUPPORTED`, `PHOTO_TOO_LARGE`, `PHOTO_READ_FAILED`, `PHOTO_PROCESS_FAILED` per Section 6/7.2.

6. **Boundary — `src/smarter-eat/chat-nutrition/boundary/chat-view.js` (changed)**
   - Import `preparePhotoFile`; add photo button/input, preview host/image/privacy note/status/send/remove controls and test hooks per Section 7.1.
   - Add view-local pending photo state, file change processing, remove/send handlers, busy/status/error handling, disposal cleanup and focus behavior; extend `updateChatControls` per Section 7.1.
   - Preserve existing text chat/proposal/retry/dismiss/clear behavior and manual fallback; no photo controls in fallback form.

7. **Styling — `styles/app.css` (changed)**
   - Add minimal additive styles for photo action/preview/note/status and button spacing; responsive at 360px; reuse existing variables/focus-visible rules.

8. **PWA and documentation — `sw.js`, `README.md` (changed)**
   - Add both new modules to `PRECACHE_URLS`; bump `CACHE_VERSION` from `'v5'` to `'v6'`.
   - Update `README.md` feature/architecture/privacy/service-worker notes and rollback/schema note (schema remains v2).

9. **Implementer verification**
   - Do not edit tests. Run lint/duplication as applicable; tester adds/updates unit/e2e tests and version-pinned assertions. Reviewer audits no schema/CSP/backup/security regressions.

Likely production files (changed/new):
- New: `src/smarter-eat/chat-nutrition/entity/meal-photo.js`, `src/smarter-eat/chat-nutrition/boundary/photo-input.js`
- Changed: `src/smarter-eat/chat-nutrition/control/prompt.js`, `src/smarter-eat/chat-nutrition/control/chat-conversation.js`, `src/smarter-eat/chat-nutrition/boundary/chat-view.js`, `src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js`, `styles/app.css`, `sw.js`, `README.md`
- Do not modify: `tests/**`, `docs/handoffs/**`, `index.html`, CSP, `src/smarter-eat/local-store/**`, migrations, `src/smarter-eat/data-backup/**`, `src/smarter-eat/app-shell/**`, `src/smarter-eat/daily-log/**`, `src/smarter-eat/profile/**`, `src/smarter-eat/inference-settings/**`, `src/smarter-eat/chat-nutrition/boundary/inference-client.js`, `src/smarter-eat/chat-nutrition/control/response-parser.js`.

## 9. Test Plan and Traceability

Ownership: **tester owns `tests/**` only**; tester must not modify production files or handoffs. Tests must be deterministic (use existing fixed-clock/AI-stub helpers), isolated (fresh Playwright context per test), and traceable by requirement IDs.

### 9.1 Existing tests requiring tester updates

- `tests/e2e/data-import-export.spec.js` pins `const CACHE_VERSION = 'v5';` → update to `'v6'`.
- `tests/e2e/copy-previous-log-entries.spec.js` pins `CACHE_VERSION = 'v5'` / `smarter-eat-shell-v5` / README `'v5'` → update those static expectations to `v6` (behavior tests remain).
- `tests/e2e/offline-pwa.spec.js` auto-derives runtime file list and checks `v\d+`; it must continue to pass with the two new modules in `PRECACHE_URLS` and `v6`.
- `tests/unit/chat-nutrition/prompt.test.js` existing assertions (system prompt contains JSON/clarification/proposal/food/movement/kcal/Rückfrage, no `system`) must remain green after adding the photo sentence; add photo cases.
- Existing `chat-flow.spec.js`, security, accessibility, data-integrity, performance, compatibility, history, today-view, data-backup tests must remain green; tester adds photo coverage.

### 9.2 Required scenarios (happy, negative, boundary, regression)

**Unit — entity (`tests/unit/chat-nutrition/meal-photo.test.js`, new):**
- Constants match A1 limits; `validatePhotoMimeType` accepts JPEG/PNG/WebP (case? exact MIME), rejects SVG/GIF/HEIC/empty/non-string with `PHOTO_UNSUPPORTED`.
- `validatePhotoFileSize`: 0/negative/non-integer -> `INVALID_PHOTO` (or documented code), exact `10 * 1024 * 1024` accepted, +1 rejected with `PHOTO_TOO_LARGE`.
- `validatePhotoDataUrl`: valid `data:image/jpeg;base64,...`, `png`, `webp` accepted; missing/empty/non-string/blob URL/http URL/svg/data with whitespace/newline/malformed base64 rejected `INVALID_PHOTO`; length `4 * 1024 * 1024` accepted, +1 rejected `PHOTO_TOO_LARGE`.
- `normalizePhotoCaption`: empty/whitespace -> `''`; trimmed caption; 2000 accepted; 2001 rejected `INVALID_MESSAGE`; non-string rejected.
- `photoUserMessageText`: empty -> `Foto`; caption trimmed returned; default constant stable.
- No imports from DOM/browser/DB in entity (static/reviewer).

**Unit — prompt (`tests/unit/chat-nutrition/prompt.test.js`, extended):**
- `buildPhotoMessages` prepends existing system prompt, includes last 20 valid history messages as strings, appends current multimodal user message with `text` (with/without caption) and `image_url.url`; no mutation; empty/invalid history safe; workspace/whitespace caption behavior.
- System prompt still contains existing JSON/kind/items/description/kcal rules and photo instruction; no `system` string regression.

**Unit — control (`tests/unit/chat-nutrition/chat-conversation.test.js`, extended):**
- Success proposal: fake client receives one payload with multimodal last user message, system + history ordering; DB has user message caption/`Foto`, assistant message, answered turn with today target/error nulls, pending proposal/items; no image/data-URL stored in any table (scan row values); existing rows/other tables unchanged; returns state with latest answered/proposal.
- Success clarification: persisted text messages/turn; no proposal/items; follow-up text `sendMessage` includes photo turn text history; works.
- Empty caption and caption trimming; caption 2000 vs 2001; default `Foto`.
- Validation/precondition error matrix (`INVALID_PHOTO`, `PHOTO_TOO_LARGE`, `INVALID_MESSAGE`, `INFERENCE_UNCONFIGURED`, `INFERENCE_OFFLINE`, `CHAT_TURN_UNRESOLVED`): no request for validation/precondition cases and zero DB changes; unresolved turn checks pending and failed.
- Inference error matrix (network/timeout/http/invalid response/invalid JSON/bad contract): rejects `InferenceError`; zero DB changes (message/turn/proposal/entry counts/content identical); no failed/pending turn created; prior chat state untouched; then a successful retry persists only the success turn.
- Transaction rollback: force failure after user/assistant message/proposal insertion (DB wrapper/fault injection) → no partial rows, prior data intact, existing chat rows unchanged.
- Regression: existing text send/retry/dismiss/clear/proposal confirm paths unchanged with photo methods present.
- Error mapping (`tests/unit/chat-nutrition/chat-errors.test.js` or new): new photo error codes map to exact German messages and do not leak codes/underscores; inference kinds still map.

**Playwright e2e (`tests/e2e/meal-photo-capture.spec.js`, new):**
- Fixtures: small valid PNG/JPEG test buffers (test helper may construct minimal valid image buffer or use repo-approved fixture) and an oversized buffer generated to `10 * 1024 * 1024 + 1`; AI stub from existing helpers with proposal/clarification fixtures and configurable delay/status.
- Placement/UI: Today configured chat shows `chat-photo-select`/`chat-photo-input` with exact accept/capture/no multiple; manual fallback (offline/unconfigured/failed) and past-day forms have no photo input/action; text input/send still present.
- Selection/preview: set valid JPEG/PNG/WebP → preview visible, `img.src` starts `data:image/jpeg;base64,`, alt text, exact privacy note, send/remove visible, file input value reset, zero AI requests, DB/storage unchanged; reselect same file works; remove hides preview/removes `src`/focus returns/no request; navigate/reload/destroy clears preview with no request/write.
- Validation negatives: wrong MIME (text/plain, image/svg+xml, empty type), >10 MiB, zero-byte, corrupt bytes → German error in `chat-error` with `role="alert"`, no preview, no request/write, input reset, no `pageerror`.
- Explicit send success (proposal): preview + caption `Mein Mittagessen` → no request before click; click `chat-photo-send` → one POST to configured endpoint, body headers/model/stream correct, system + history + multimodal user content (type/text with caption+instruction, image_url data URL); preview cleared, input cleared, chat shows user caption + assistant + proposal review; no entries before confirm; confirm proposal → entries `source='ai'` rendered as `KI`, intake/movement/metrics updated; reload → text messages/proposal persist and no preview/image.
- Empty caption success: persisted/displayed user message `Foto`; request text contains photo instruction.
- Clarification success: persisted messages/turn, no proposal/entries; send text follow-up succeeds with prior photo turn text history (no image in later request history).
- Failure/retry: stub 500/malformed JSON/invalid contract → German alert, preview/caption retained, busy ends, no chat/turn/proposal/entry table changes, no failed turn/manual fallback created; retry with success fixture clears preview and persists; remove after failure clears without request; stale `change` during busy ignored/reset; double-click send yields one request; controls disabled/status role during delayed request.
- Gating/offline: unconfigured/offline select disabled; preview while going offline send disabled but remove works; online event re-enables; pending/failed latest turn disables photo action; offline local data/text fallback regression.
- Transient/privacy/security: after success/failure/remove, inspect PGlite tables, IndexedDB/localStorage/sessionStorage/cookies/Cache Storage, diagnostics console/page errors, downloaded backup JSON for `data:image`/base64 photo payload/filename → none; photo data URL absent from DOM after clear; token never in DOM/storage/cache/console/request body (except Authorization); network log only configured AI POST on send; CSP violations empty; static scan passes.
- Backup/schema regression: export after photo turn contains ordinary chat text (`caption`/`Foto`) and no photo keys; import/reload restores text without image; `SCHEMA_VERSION` remains 2/no migration applied; existing backup format assertions pass.
- Accessibility/UX: axe on Today with photo preview no serious/critical; keyboard Tab/Enter operability of select/send/remove; labels/alt/privacy note/roles/status/alert/disabled states German; 360px no horizontal overflow; no dialogs.
- Performance/responsiveness: representative 1–2 MiB image preview within 2s, output JPEG longest side ≤1024 and data URL ≤4M chars, send with fast stub completes/clears within 2s; >10MiB rejected without decode; busy state observed.
- PWA/static: `sw.js` `CACHE_VERSION = 'v6'`, precache includes both new modules, cache `smarter-eat-shell-v6` contains all runtime files, offline reload works, subpath compatibility/no third-party requests; README contains photo/transient/model/cache docs; package.json unchanged no build/runtime deps.

**Regression suites:** `security.spec.js`, `accessibility.spec.js`, `data-integrity.spec.js`, `performance.spec.js`, `compatibility.spec.js`, `offline-pwa.spec.js`, `chat-flow.spec.js`, `chat-fallback.spec.js`, `today-view.spec.js`, `history-snapshots.spec.js`, `profile-budget.spec.js`, `cache-and-chat-reset.spec.js`, `data-import-export.spec.js`, `copy-previous-log-entries.spec.js` remain green.

### 9.3 Traceability matrix

| Requirement | Planned tests (files/cases) |
| --- | --- |
| FR-1 | `meal-photo.test.js` constants/validation; `meal-photo-capture.spec.js` placement/accept-capture attributes, preview/note/remove/reselect, invalid file matrix, gating/navigation discard, absent in fallback/past forms; accessibility/security assertions; reviewer |
| FR-2 | `prompt.test.js` `buildPhotoMessages`/system prompt; `chat-conversation.test.js` proposal/clarification/empty caption/trim/history/multimodal request/single request/atomic persist/reload follow-up; `meal-photo-capture.spec.js` explicit send request body/chat/proposal/confirm/reload; reviewer |
| FR-3 | `chat-conversation.test.js` validation/precondition/inference failure/rollback/no DB writes; `meal-photo-capture.spec.js` no-upload-without-send, busy/disabled/status, ignored change, double-send, failure retention/retry/remove, no page errors, disposal; reviewer |
| FR-4 | `chat-conversation.test.js` no image in tables; `meal-photo-capture.spec.js` DB/storage/cookie/cache/backup/diagnostics scans, backup export/import regression, schema v2/no migration, DOM cleanup/CSP/static scan; reviewer |
| FR-5 | `meal-photo-capture.spec.js` static v6/precache/new modules/cache content; `offline-pwa.spec.js` precache completeness/offline; `compatibility.spec.js` subpath; README assertions; `data-import-export.spec.js`/`copy-previous-log-entries.spec.js` version updates |
| NFR-1 | `meal-photo.test.js` MIME/data-URL/security validation; `security.spec.js` + new e2e network/storage/token/CSP/static scan; reviewer audit; ESLint |
| NFR-2 | `chat-conversation.test.js` success atomicity/rollback/error matrix/no failed turn; `meal-photo-capture.spec.js` failure/retry/reload/diagnostics |
| NFR-3 | `accessibility.spec.js`/new axe, keyboard/focus/alt/labels/roles/360px/German assertions; reviewer accessibility audit |
| NFR-4 | `offline-pwa.spec.js`, `compatibility.spec.js`, `meal-photo-capture.spec.js` offline/subpath/precache/v6/no-build; static checks |
| NFR-5 | `meal-photo-capture.spec.js` preview/send timing, output dimension/length, oversized input, busy states; `meal-photo.test.js` size limits; reviewer async inspection |
| NFR-6 | `npm run check` (`lint`, `duplication`, `test:unit`, `test:e2e`, `audit`), coverage ≥80% control/entity, reviewer BCE/file-placement/SQL/CSP/diff audit |

## 10. Quality Gates and Verification

Repository instructions (`AGENT.md`, `README.md`) require BCE structure, CI/CD with code-quality checks and automated tests, and prepared statements for all database access. Concrete gates:

```bash
npm ci
npm run lint                 # ESLint: 0 errors; forbidden unsafe DOM/eval/console/literal external URL rules
npm run duplication          # jscpd in src/ <= 5% duplication
npm run test:unit            # Vitest unit tests; control/entity coverage >= 80% lines
npm run test:e2e             # Playwright Chromium e2e against tests/static-server.mjs at /smarter-eat/
npm audit --omit=dev --audit-level=high   # production dependency vulnerability gate
npm run check                # lint + duplication + unit + e2e + audit (CI command)
```

Verification notes:
- Functional verification: Section 9 covers FR-1…FR-5 with happy, negative, boundary (10 MiB/10 MiB+1, 2000/2001 caption, 1024 px/dimension limits, invalid MIME/corrupt/zero-byte, empty caption, retry/remove, offline/unconfigured/pending/failed, transaction rollback, reload/navigation) and regression scenarios.
- Non-functional verification: security/privacy/transient (NFR-1/FR-4), atomicity/no partial/no failed turn (NFR-2), accessibility/German/360px (NFR-3), offline/subpath/precache/cache v6/no-build/no CSP change (NFR-4), performance/bounded payload (NFR-5), BCE/lint/duplication/coverage/audit (NFR-6).
- Static/manual verification: reviewer confirms boundary calls only own control/existing boundary helpers/own entity; control uses static/parameterized SQL and own entity/prompt; no image persistence/columns/backup/CSP change; `SCHEMA_VERSION` remains `2`; `CACHE_VERSION` is `v6`; both new modules in `PRECACHE_URLS`; no `tests/**` edits by implementer; no `innerHTML`/`eval`/`console`/literal external URLs; README updated.
- Test-owner note: tester updates pinned `v5` assertions to `v6` and adds new unit/e2e coverage without editing production code; existing tests must remain green.

## 11. Risks, Edge Cases, and Rollout/Rollback

Risks and mitigations:
- **Model/provider image support varies**: multimodal request shape assumes OpenAI-compatible `image_url` data URLs; a text-only model returns HTTP error. Preview remains for retry/removal, German error shown, text/manual entry remains; privacy note states model must support images. No capability pre-check is added in scope.
- **Image decoding/format variance**: HEIC/SVG/GIF/wrong MIME, corrupt/zero-byte, huge dimensions, or browser decode failures are rejected before preview/request with German messages; input limited to 10 MiB and output downscaled/JPEG-bounded to protect memory and payload. EXIF orientation relies on target browsers; rotated output would be a browser limitation.
- **Transient semantics/failed requests**: no failed/pending photo turn is stored; retry is only possible while the preview remains in the open view. After reload/navigation the photo is gone and later text turns lack the image. This matches Q2 and is documented; no schema/backup change.
- **Explicit-send/privacy**: selection/processing/removal never call the network; only `Foto senden` triggers one request. Preview data exists only in memory/DOM while active and is cleared on success/remove/destroy; scans/tests verify absence from storage/cache/logs/backups. CSP remains unchanged due `data:` previews.
- **Large inputs/canvas memory**: input size, source dimension and output data-URL limits plus canvas downscale bound resource use; >10 MiB rejected before decode; tests cover boundaries. Busy state disables competing actions.
- **Error/retry/transaction integrity**: inference occurs before the transaction; validation/parse/network/HTTP failures write nothing; persistence of user/assistant/turn/proposal is one transaction with rollback on any failure; no partial rows/orphaned pending turn. Existing unresolved-turn gating prevents concurrent chat states.
- **Multiple tabs/in-flight navigation**: existing single-tab assumption remains; an in-flight photo request may persist a successful answered text turn after view destruction; no image is stored; boundary skips DOM updates when disposed.
- **Captions and history**: empty caption persists as `Foto`; caption max 2000 matches existing chat text; history/backups store only text, so assistant references to the image in later turns are contextual text only.
- **Cache version discipline**: missing `CACHE_VERSION` bump or missing new `PRECACHE_URLS` entries would serve stale UI or fail offline precache; tests assert `v6` and exact precache coverage. Rollback to previous static commit is safe because photo turns are ordinary schema v2 text/chat rows and no migration/backup/CSP change occurred.
- **Background/offline**: no queueing/offline AI; photo action is disabled offline/unconfigured; existing local data/text fallback works offline.

Rollout/rollback:
- Static deployment via existing GitHub Pages workflow after `npm run check`; no backend, schema migration, backup format or dependency change. Users receive the new service worker cache `smarter-eat-shell-v6` on next update; old caches are deleted on activate as existing.
- Rollback is redeploying the previous static commit. Photo turns persisted as ordinary `chat_message`/`chat_turn`/proposal rows remain readable by the previous version (text/chat history); no photo data exists to migrate/clean; no feature flag needed.

## 12. Open Questions

None

## 13. Handoff Checklist

- [x] Implementer knows production-only scope and will not modify tests.
- [x] Tester knows test-only scope and will not modify production.
- [x] Every FR and NFR has objective acceptance criteria and a verification method.
- [x] Reviewer can verify each requirement from the design and test evidence.
