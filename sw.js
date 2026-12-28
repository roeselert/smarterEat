/*
 * smarterEat service worker.
 *
 * Cache version bump policy (documented in README.md):
 * Whenever any runtime asset under index.html, manifest.webmanifest, styles/,
 * icons/, src/, or vendor/ changes, increment CACHE_VERSION below and update
 * PRECACHE_URLS when files are added or removed. Cache-first responses mean
 * clients keep the previous version until the cache name changes.
 *
 * OAuth endpoints on huggingface.co and inference requests to
 * router.huggingface.co are cross-origin and are never intercepted or
 * cached; tokens are never stored in the cache.
 */
const CACHE_VERSION = 'v5';
const CACHE_NAME = `smarter-eat-shell-${CACHE_VERSION}`;
const APP_SHELL_URL = './index.html';

const PRECACHE_URLS = [
  './index.html',
  './manifest.webmanifest',
  './styles/app.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './src/smarter-eat/app-shell/boundary/app-shell.js',
  './src/smarter-eat/app-shell/boundary/app-cache.js',
  './src/smarter-eat/app-shell/boundary/pwa-registration.js',
  './src/smarter-eat/data-backup/entity/backup-document.js',
  './src/smarter-eat/data-backup/control/backup-management.js',
  './src/smarter-eat/data-backup/boundary/backup-section.js',
  './src/smarter-eat/hf-auth/entity/auth-error.js',
  './src/smarter-eat/hf-auth/entity/auth-session.js',
  './src/smarter-eat/hf-auth/entity/oauth-config.js',
  './src/smarter-eat/hf-auth/control/pkce.js',
  './src/smarter-eat/hf-auth/control/oauth-flow.js',
  './src/smarter-eat/hf-auth/control/session-lifecycle.js',
  './src/smarter-eat/hf-auth/boundary/session-store.js',
  './src/smarter-eat/hf-auth/boundary/oauth-browser.js',
  './src/smarter-eat/hf-auth/boundary/login-gate.js',
  './src/smarter-eat/hf-auth/boundary/auth-status.js',
  './src/smarter-eat/local-store/boundary/pglite-loader.js',
  './src/smarter-eat/local-store/boundary/local-database.js',
  './src/smarter-eat/local-store/boundary/migrations.js',
  './src/smarter-eat/local-store/boundary/legacy-data.js',
  './src/smarter-eat/profile/entity/sex.js',
  './src/smarter-eat/profile/entity/goal-offset.js',
  './src/smarter-eat/profile/entity/profile-snapshot.js',
  './src/smarter-eat/profile/entity/profile.js',
  './src/smarter-eat/profile/control/profile-management.js',
  './src/smarter-eat/profile/boundary/profile-form.js',
  './src/smarter-eat/inference-settings/entity/inference-config.js',
  './src/smarter-eat/inference-settings/control/provider-configuration.js',
  './src/smarter-eat/inference-settings/boundary/inference-settings-form.js',
  './src/smarter-eat/daily-log/entity/traffic-light.js',
  './src/smarter-eat/daily-log/entity/calorie-suggestion.js',
  './src/smarter-eat/daily-log/entity/food-entry.js',
  './src/smarter-eat/daily-log/entity/movement-entry.js',
  './src/smarter-eat/daily-log/entity/day.js',
  './src/smarter-eat/daily-log/control/local-date.js',
  './src/smarter-eat/daily-log/control/day-log.js',
  './src/smarter-eat/daily-log/boundary/entry-form.js',
  './src/smarter-eat/daily-log/boundary/today-view.js',
  './src/smarter-eat/daily-log/boundary/history-view.js',
  './src/smarter-eat/daily-log/boundary/day-view.js',
  './src/smarter-eat/chat-nutrition/entity/inference-error.js',
  './src/smarter-eat/chat-nutrition/entity/chat-message.js',
  './src/smarter-eat/chat-nutrition/entity/chat-turn.js',
  './src/smarter-eat/chat-nutrition/entity/food-proposal.js',
  './src/smarter-eat/chat-nutrition/entity/proposal-item.js',
  './src/smarter-eat/chat-nutrition/control/prompt.js',
  './src/smarter-eat/chat-nutrition/control/response-parser.js',
  './src/smarter-eat/chat-nutrition/control/chat-conversation.js',
  './src/smarter-eat/chat-nutrition/boundary/inference-client.js',
  './src/smarter-eat/chat-nutrition/boundary/manual-fallback-form.js',
  './src/smarter-eat/chat-nutrition/boundary/chat-view.js',
  './vendor/pglite/index.js',
  './vendor/pglite/pglite.js',
  './vendor/pglite/initdb.js',
  './vendor/pglite/templating.js',
  './vendor/pglite/chunk-3LNCYGQA.js',
  './vendor/pglite/chunk-7UUTIDJI.js',
  './vendor/pglite/chunk-BVTJVUF5.js',
  './vendor/pglite/chunk-CN4FP43F.js',
  './vendor/pglite/chunk-I3XONW5N.js',
  './vendor/pglite/chunk-M6BQQ6KB.js',
  './vendor/pglite/chunk-QYLHZBC4.js',
  './vendor/pglite/chunk-TOAXALXS.js',
  './vendor/pglite/chunk-YUK7XDDU.js',
  './vendor/pglite/pglite.wasm',
  './vendor/pglite/initdb.wasm',
  './vendor/pglite/pglite.data',
  './vendor/pglite/LICENSE',
  './vendor/pglite/VERSION.txt',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => key.startsWith('smarter-eat-shell-') && key !== CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;

  // Only same-origin GET requests are served by the app-shell cache.
  // Non-GET requests (including AI POST requests), cross-origin OAuth and
  // inference requests, and AI endpoints always go straight to the network.
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  if (url.pathname.endsWith('/chat/completions')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      caches
        .open(CACHE_NAME)
        .then((cache) => cache.match(APP_SHELL_URL))
        .then((cached) => cached || fetch(request)),
    );
    return;
  }

  event.respondWith(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.match(request))
      .then((cached) => cached || fetch(request)),
  );
});
