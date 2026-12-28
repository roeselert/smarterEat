// Dependency-free static file server for the smarterEat e2e tests.
// Serves the repository's runtime files under the /smarter-eat/ subpath
// (mirroring the HF static Space runtime allowlist) and never exposes tests,
// docs, scripts, or Node tooling.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const MOUNT_PATH = '/smarter-eat/';
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 4173);

const RUNTIME_PREFIXES = [
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'styles/',
  'icons/',
  'src/',
  'vendor/',
];

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.data': 'application/octet-stream',
  '.svg': 'image/svg+xml',
});

function sendText(res, status, text, extraHeaders = {}) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    ...extraHeaders,
  });
  res.end(body);
}

function isAllowedRuntimePath(relativePath) {
  if (relativePath.includes('\0') || relativePath.includes('\\')) {
    return false;
  }
  if (relativePath.split('/').includes('..')) {
    return false;
  }
  return RUNTIME_PREFIXES.some(
    (prefix) => relativePath === prefix || relativePath.startsWith(prefix),
  );
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    return;
  }

  let pathname;
  try {
    const requestUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    pathname = decodeURIComponent(requestUrl.pathname);
  } catch {
    sendText(res, 400, 'Bad Request');
    return;
  }

  if (pathname === '/smarter-eat') {
    res.writeHead(302, { Location: MOUNT_PATH });
    res.end();
    return;
  }

  if (pathname === '/__test__/iframe-wrapper.html') {
    const wrapper = `<!DOCTYPE html>
<html lang="de">
  <head><meta charset="utf-8"><title>smarterEat iframe wrapper</title></head>
  <body>
    <iframe data-testid="app-frame" title="smarterEat" src="${MOUNT_PATH}" width="1200" height="900"></iframe>
  </body>
</html>`;
    const body = Buffer.from(wrapper, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(body);
    return;
  }

  if (!pathname.startsWith(MOUNT_PATH)) {
    sendText(res, 404, 'Not Found');
    return;
  }

  let relativePath = pathname.slice(MOUNT_PATH.length);
  if (relativePath === '' || relativePath === '/') {
    relativePath = 'index.html';
  }
  relativePath = relativePath.replace(/^\/+/, '');

  if (!isAllowedRuntimePath(relativePath)) {
    sendText(res, 404, 'Not Found');
    return;
  }

  const absolutePath = path.resolve(REPO_ROOT, relativePath);
  const repoRootWithSep = REPO_ROOT + path.sep;
  if (absolutePath !== REPO_ROOT && !absolutePath.startsWith(repoRootWithSep)) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  let stats;
  try {
    stats = fs.statSync(absolutePath);
  } catch {
    sendText(res, 404, 'Not Found');
    return;
  }
  if (!stats.isFile()) {
    sendText(res, 404, 'Not Found');
    return;
  }

  const extension = path.extname(absolutePath).toLowerCase();
  const contentType = MIME_TYPES[extension] || 'application/octet-stream';
  const headers = {
    'Content-Type': contentType,
    'Content-Length': stats.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  };
  if (relativePath === 'sw.js') {
    headers['Service-Worker-Allowed'] = MOUNT_PATH;
  }

  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(absolutePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      sendText(res, 500, 'Internal Server Error');
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`[static-server] serving ${REPO_ROOT} at http://${HOST}:${PORT}${MOUNT_PATH}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
