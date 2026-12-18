'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { URL } = require('node:url');
const { TapDatabase } = require('./db');

const WEB_DIR = path.join(__dirname, '..', 'web');
const ASSET_RE = /^\/assets\/((?:claude|chatgpt|gemini)-(?:idle|watch|doze|hit-left|hit-right|dizzy|panic|counter)\.webp|hammer-cursor(?:-down)?\.svg)$/;

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'self'"
].join('; ');

function sendJson(res, status, data, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.byteLength),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...(status === 413 ? { connection: 'close' } : {}),
    ...extraHeaders
  });
  if (res.req && res.req.method === 'HEAD') res.end();
  else res.end(body);
}

function readBoundedBody(req, maxBytes = 192, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => {
      req.destroy();
      finish(Object.assign(new Error('request_timeout'), { status: 408, code: 'request_timeout' }));
    }, timeoutMs);

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        finish(Object.assign(new Error('payload_too_large'), { status: 413, code: 'payload_too_large' }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => finish(null, Buffer.concat(chunks)));
    req.on('error', (err) => finish(Object.assign(err, { status: 400, code: 'bad_request' })));
  });
}

function createTapServer(options = {}) {
  const host = String(options.host ?? process.env.HOST ?? '127.0.0.1');
  const port = Number(options.port ?? process.env.PORT ?? 8792);
  const dataDir = path.resolve(options.dataDir || process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
  const serveStatic = options.serveStatic !== undefined
    ? Boolean(options.serveStatic)
    : process.env.SERVE_STATIC !== '0';
  const configuredOrigin = options.publicOrigin !== undefined
    ? String(options.publicOrigin).replace(/\/+$/, '')
    : (process.env.PUBLIC_ORIGIN ? String(process.env.PUBLIC_ORIGIN).replace(/\/+$/, '') : '');
  const tapHitOptions = options.tapHitOptions || {};

  const db = new TapDatabase(dataDir);
  let activeOrigin = configuredOrigin || `http://${host}:${port}`;

  function serveStaticFile(req, res, relPath, contentType, cacheControl = 'public, max-age=300', transformHtml = false) {
    const filePath = path.join(WEB_DIR, relPath);
    let buf;
    try {
      buf = fs.readFileSync(filePath);
    } catch (_) {
      return sendJson(res, 404, { error: 'not_found' });
    }
    if (transformHtml) {
      const upgraded = buf.toString('utf8').replace('data-count-endpoint=""', 'data-count-endpoint="/api/token-hits"');
      buf = Buffer.from(upgraded, 'utf8');
    }
    res.writeHead(200, {
      'content-type': contentType,
      'content-length': String(buf.byteLength),
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cross-origin-resource-policy': 'same-origin',
      'content-security-policy': CSP_HEADER
    });
    if (req.method === 'HEAD') res.end();
    else res.end(buf);
  }

  async function handleTokenHits(req, res) {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'POST') {
      return sendJson(res, 405, { error: 'method_not_allowed' });
    }
    const origin = String(req.headers.origin || '').trim();
    const sfs = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    if (origin && origin !== activeOrigin) {
      return sendJson(res, 403, { error: 'origin' });
    }
    if (method === 'GET') {
      if (sfs && sfs !== 'same-origin' && sfs !== 'none') {
        return sendJson(res, 403, { error: 'origin' });
      }
      return sendJson(res, 200, { counts: db.getTapCounts() }, { 'cross-origin-resource-policy': 'same-origin' });
    }

    if (origin !== activeOrigin || (sfs && sfs !== 'same-origin')) {
      return sendJson(res, 403, { error: 'origin' });
    }
    const ct = String(req.headers['content-type'] || '').trim();
    const ce = String(req.headers['content-encoding'] || '').trim().toLowerCase();
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(ct) || (ce && ce !== 'identity')) {
      return sendJson(res, 415, { error: 'unsupported_media_type' });
    }
    let buf;
    try {
      buf = await readBoundedBody(req, 192, 5000);
    } catch (err) {
      if (err.code === 'payload_too_large') return sendJson(res, 413, { error: 'payload_too_large' });
      return sendJson(res, err.status || 400, { error: err.code || 'bad_request' });
    }
    if (!buf.length) {
      return sendJson(res, 400, { error: 'content_length' });
    }
    let obj;
    try {
      const rawText = buf.toString('utf8');
      if ((rawText.match(/"character"\s*:/g) || []).length !== 1 || (rawText.match(/"id"\s*:/g) || []).length !== 1) {
        return sendJson(res, 400, { error: 'invalid_hit' });
      }
      obj = JSON.parse(rawText);
    } catch (_) {
      return sendJson(res, 400, { error: 'invalid_hit' });
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)
      || Object.keys(obj).length !== 2 || !Object.hasOwn(obj, 'character') || !Object.hasOwn(obj, 'id')) {
      return sendJson(res, 400, { error: 'invalid_hit' });
    }
    try {
      const counts = db.recordTapHit(obj.character, obj.id, tapHitOptions);
      return sendJson(res, 200, { counts }, { 'cross-origin-resource-policy': 'same-origin' });
    } catch (err) {
      const extra = err.retryAfter ? { 'retry-after': String(err.retryAfter) } : {};
      return sendJson(res, err.status || 400, { error: err.code || 'invalid_hit' }, extra);
    }
  }

  const server = http.createServer((req, res) => {
    let urlObj;
    try {
      urlObj = new URL(req.url || '/', 'http://tap.local');
    } catch (_) {
      return sendJson(res, 400, { error: 'invalid_url' });
    }
    const pathname = urlObj.pathname;

    if (pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) {
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/token-hits') {
      handleTokenHits(req, res).catch(() => {
        if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' });
      });
      return;
    }
    if (serveStatic && (req.method === 'GET' || req.method === 'HEAD')) {
      if (pathname === '/' || pathname === '/index.html') {
        return serveStaticFile(req, res, 'index.html', 'text/html; charset=utf-8', 'no-cache', true);
      }
      if (pathname === '/style.css') {
        return serveStaticFile(req, res, 'style.css', 'text/css; charset=utf-8', 'no-cache');
      }
      if (pathname === '/cast.js') {
        return serveStaticFile(req, res, 'cast.js', 'application/javascript; charset=utf-8', 'no-cache');
      }
      if (pathname === '/hits.js') {
        return serveStaticFile(req, res, 'hits.js', 'application/javascript; charset=utf-8', 'no-cache');
      }
      if (pathname === '/theme.js') {
        return serveStaticFile(req, res, 'theme.js', 'application/javascript; charset=utf-8', 'no-cache');
      }
      const m = pathname.match(ASSET_RE);
      if (m) {
        const fname = m[1];
        const ct = fname.endsWith('.svg') ? 'image/svg+xml; charset=utf-8' : 'image/webp';
        return serveStaticFile(req, res, path.join('assets', fname), ct, 'public, max-age=86400');
      }
    }
    sendJson(res, 404, { error: 'not_found' });
  });

  return {
    db,
    server,
    async start() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, resolve);
      });
      const boundPort = server.address().port;
      if (!configuredOrigin) {
        activeOrigin = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${boundPort}`;
      }
      return { host, port: boundPort, publicOrigin: activeOrigin };
    },
    async stop() {
      await new Promise((resolve) => server.close(() => resolve()));
      db.close();
    }
  };
}

if (require.main === module) {
  const srv = createTapServer();
  srv.start().then(({ host, port }) => {
    process.stdout.write(`AI Cast Tap listening on http://${host}:${port}/\n`);
  }).catch((err) => {
    process.stderr.write(`Failed to start server: ${err.message}\n`);
    process.exit(1);
  });
}

module.exports = { createTapServer, CSP_HEADER, ASSET_RE };
