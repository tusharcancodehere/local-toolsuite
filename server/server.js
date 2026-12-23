const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const db = require('./db');
const compute = require('./compute');

const LOOPBACK_ORIGIN_RE = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const RUST_PROBE_TIMEOUT_MS = 200;
const RUST_OFFLINE_CACHE_TTL_MS = 10000;

function validateLoopbackUrl(rawUrl, label = 'URL') {
  const parsed = new URL(rawUrl);
  db.validateLoopbackHost(parsed.hostname, label);
  return parsed.toString().replace(/\/+$/, '');
}

const HOST = db.validateLoopbackHost(process.env.HOST || '127.0.0.1', 'HOST');
const PORT = Number.parseInt(process.env.PORT || '5000', 10);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error(`Invalid PORT: "${process.env.PORT}"`);
}

const RUST_URL = validateLoopbackUrl(
  process.env.RUST_ENGINE_URL || 'http://127.0.0.1:8081',
  'RUST_ENGINE_URL'
);

const COMPUTE_MODE = (process.env.COMPUTE_MODE || 'auto').trim().toLowerCase();
if (!['auto', 'in-process', 'rust'].includes(COMPUTE_MODE)) {
  throw new Error(
    `Invalid COMPUTE_MODE: "${COMPUTE_MODE}". Expected auto, in-process, or rust.`
  );
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '15mb' }));
app.use((err, _req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Payload too large' });
  }
  if (
    err &&
    ((err instanceof SyntaxError && err.status === 400 && 'body' in err) ||
      err.type === 'entity.parse.failed')
  ) {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }
  return next(err);
});

// Strict loopback-only Origin & CORS guard
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin !== undefined) {
    if (!LOOPBACK_ORIGIN_RE.test(origin)) {
      return res.status(403).json({
        error: 'Forbidden: non-loopback origin rejected',
      });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

let rustProbeCache = {
  checkedAt: 0,
  online: false,
  info: null,
};

async function probeRustEngine() {
  if (COMPUTE_MODE === 'in-process') {
    return { online: false, info: null };
  }

  const now = Date.now();
  if (now - rustProbeCache.checkedAt < RUST_OFFLINE_CACHE_TTL_MS) {
    return { online: rustProbeCache.online, info: rustProbeCache.info };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RUST_PROBE_TIMEOUT_MS);
  try {
    const r = await fetch(`${RUST_URL}/health`, { signal: controller.signal });
    if (r.ok) {
      const info = await r.json();
      rustProbeCache = { checkedAt: Date.now(), online: true, info };
      return { online: true, info };
    }
  } catch {
    // Sidecar offline — cache negative status so requests do not stall
  } finally {
    clearTimeout(timer);
  }

  rustProbeCache = { checkedAt: Date.now(), online: false, info: null };
  return { online: false, info: null };
}

// Health endpoint showing Express + PostgreSQL + Local/Rust compute status
app.get('/api/health', async (_req, res) => {
  const probe = await probeRustEngine();
  const rust = probe.online
    ? {
        status: 'ok',
        engine: 'rust',
        mode: 'rust-sidecar',
        ...(probe.info || {}),
      }
    : {
        status: 'ok',
        engine: 'node-local',
        mode: 'in-process',
      };

  res.json({
    status: 'ok',
    server: 'express',
    storage: db.getStorageMode(),
    rust,
  });
});

// --- Documents CRUD (Docs, Sheets, Markdown, Notes) ---

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

app.get('/api/documents', async (req, res) => {
  try {
    const docs = await db.listDocuments(req.query.type);
    res.json(docs);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.get('/api/documents/:id', async (req, res) => {
  try {
    const doc = await db.getDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    res.json(doc);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/documents', async (req, res) => {
  try {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Request body must be a JSON object' });
    }
    const doc = await db.createDocument(req.body);
    res.status(201).json(doc);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

app.put('/api/documents/:id', async (req, res) => {
  try {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Request body must be a JSON object' });
    }
    const doc = await db.updateDocument(req.params.id, req.body);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    res.json(doc);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

app.delete('/api/documents/:id', async (req, res) => {
  try {
    const doc = await db.deleteDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// --- Application State Key-Value Store ---

function validateStateKey(rawKey) {
  const key = String(rawKey || '').trim();
  if (!key || key.length > 128 || /\s/.test(key)) {
    const err = new Error('Invalid state key');
    err.status = 400;
    throw err;
  }
  return key;
}

app.get('/api/state/:key', async (req, res) => {
  try {
    const key = validateStateKey(req.params.key);
    const state = await db.getState(key);
    if (!state) {
      return res.status(200).json({ key, value: null, found: false });
    }
    res.status(200).json(state);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.put('/api/state/:key', async (req, res) => {
  try {
    const key = validateStateKey(req.params.key);
    const body = req.body;
    if (!isPlainObject(body)) {
      return res.status(400).json({ error: 'Request body must be a JSON object' });
    }
    const value = Object.prototype.hasOwnProperty.call(body, 'value') ? body.value : body;
    const state = await db.setState(key, value);
    res.status(200).json(state);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// --- Local Compute Routes (optional Rust sidecar with seamless in-process fallback) ---

async function handleCompute(req, res, rustPath, method, localFn) {
  if (COMPUTE_MODE !== 'in-process') {
    const probe = await probeRustEngine();
    if (probe.online) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      try {
        const url = new URL(`${RUST_URL}${rustPath}`);
        if (method === 'GET') {
          Object.entries(req.query || {}).forEach(([k, v]) => {
            if (Array.isArray(v)) {
              v.forEach((item) => {
                if (item !== undefined) {
                  url.searchParams.append(k, String(item));
                }
              });
            } else if (v !== undefined) {
              url.searchParams.set(k, String(v));
            }
          });
        }
        const r = await fetch(url, {
          method,
          headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
          body: method === 'POST' ? JSON.stringify(req.body || {}) : undefined,
          signal: controller.signal,
        });
        if (r.status === 204) {
          return res.sendStatus(204);
        }
        const text = await r.text();
        let isValidJson = false;
        if (text) {
          try {
            JSON.parse(text);
            isValidJson = true;
          } catch {
            isValidJson = false;
          }
        }
        if (r.status >= 500 || !isValidJson) {
          rustProbeCache = { checkedAt: Date.now(), online: false, info: null };
        } else {
          return res
            .status(r.status)
            .type(r.headers.get('content-type') || 'application/json')
            .send(text);
        }
      } catch {
        rustProbeCache = { checkedAt: Date.now(), online: false, info: null };
      } finally {
        clearTimeout(timer);
      }
    }
  }

  try {
    const result = localFn();
    return res.status(200).json(result);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }
}

app.get('/api/rust/uuid', (req, res) =>
  handleCompute(req, res, '/api/uuid', 'GET', () => compute.generateUuids(req.query.count))
);

app.post('/api/rust/hash', (req, res) =>
  handleCompute(req, res, '/api/hash', 'POST', () => compute.computeHashes((req.body || {}).text))
);

app.post('/api/rust/password', (req, res) =>
  handleCompute(req, res, '/api/password', 'POST', () => compute.generatePasswords(req.body || {}))
);

app.post('/api/rust/text/stats', (req, res) =>
  handleCompute(req, res, '/api/text/stats', 'POST', () =>
    compute.analyzeText((req.body || {}).text)
  )
);

app.post('/api/rust/base64', (req, res) =>
  handleCompute(req, res, '/api/base64', 'POST', () => {
    const body = req.body || {};
    return compute.transformBase64(body.text, body.mode);
  })
);

// --- Optional Static Serving of Built Client (client/dist) ---

const shouldServeDist =
  process.argv.includes('--serve-dist') ||
  String(process.env.SERVE_CLIENT || '').toLowerCase() === 'true';

if (shouldServeDist) {
  const distDir = path.resolve(__dirname, '../client/dist');
  const indexHtml = path.join(distDir, 'index.html');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      if (fs.existsSync(indexHtml)) return res.sendFile(indexHtml);
      return res.status(404).send('Client build not found');
    });
  }
}

let httpServer = null;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] Received ${signal}, shutting down cleanly...`);

  if (httpServer) {
    await new Promise((resolve) => {
      httpServer.close(() => resolve());
    });
  }
  await db.closeDB();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGBREAK', () => shutdown('SIGBREAK'));
process.on('message', (msg) => {
  if (msg === 'shutdown') shutdown('IPC');
});

(async () => {
  await db.connectDB();
  httpServer = app.listen(PORT, HOST, () => {
    console.log(`[server] Express API listening strictly on http://${HOST}:${PORT}`);
  });
})();
