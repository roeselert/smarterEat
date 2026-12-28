import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
});

function sendText(res, status, text, extraHeaders = {}) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    ...extraHeaders,
  });
  res.end(body);
}

export function startDistServer(distRoot) {
  const root = path.resolve(distRoot);
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
      return;
    }

    let pathname;
    try {
      const url = new URL(
        req.url,
        `http://${req.headers.host || '127.0.0.1'}`,
      );
      pathname = decodeURIComponent(url.pathname);
    } catch {
      sendText(res, 404, 'Not Found');
      return;
    }

    if (
      pathname.includes('\0') ||
      pathname.includes('\\') ||
      pathname.split('/').includes('..')
    ) {
      sendText(res, 404, 'Not Found');
      return;
    }

    let relativePath = pathname.replace(/^\/+/, '');
    if (relativePath === '' || relativePath.endsWith('/')) {
      relativePath = `${relativePath}index.html`;
    }

    const absolutePath = path.resolve(root, relativePath);
    const rootWithSep = root + path.sep;
    if (absolutePath !== root && !absolutePath.startsWith(rootWithSep)) {
      sendText(res, 404, 'Not Found');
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
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[extension] || 'application/octet-stream',
      'Content-Length': stats.size,
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(absolutePath);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise((resolveClose, rejectClose) => {
            server.close((error) => {
              if (error) rejectClose(error);
              else resolveClose();
            });
          }),
      });
    });
  });
}

export function httpRequest(baseUrl, rawPath, method = 'GET') {
  const { hostname, port } = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname, port, path: rawPath, method },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}
