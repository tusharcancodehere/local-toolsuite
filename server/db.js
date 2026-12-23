const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { Pool, Client } = require('pg');

const VALID_DOC_TYPES = new Set(['doc', 'sheet', 'markdown', 'note']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

let pool = null;
let embeddedPg = null;
let startedEmbedded = false;
let activePgDataDir = null;

function validateLoopbackHost(host, label = 'host') {
  const normalized = String(host || '').trim().toLowerCase();
  if (!LOOPBACK_HOSTS.has(normalized)) {
    throw new Error(
      `Refusing non-loopback ${label}: "${host}". Only 127.0.0.1, localhost, or ::1 are permitted.`
    );
  }
  return normalized === '[::1]' ? '::1' : normalized;
}

function validateDatabaseName(name) {
  const dbName = String(name || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,63}$/.test(dbName)) {
    throw new Error(`Invalid PGDATABASE identifier: "${name}"`);
  }
  return dbName;
}

function resolvePgConfig() {
  let host = process.env.PGHOST || '127.0.0.1';
  let port = Number.parseInt(process.env.PGPORT || '5432', 10);
  let database = process.env.PGDATABASE || 'toolsuite';
  let user = process.env.PGUSER || 'postgres';
  let password = process.env.PGPASSWORD || 'postgres';

  if (process.env.DATABASE_URL) {
    const parsed = new URL(process.env.DATABASE_URL);
    host = validateLoopbackHost(parsed.hostname, 'DATABASE_URL host');
    if (parsed.port) port = Number.parseInt(parsed.port, 10);
    const dbFromUrl = parsed.pathname.replace(/^\/+/, '');
    if (dbFromUrl) database = decodeURIComponent(dbFromUrl);
    if (parsed.username) user = decodeURIComponent(parsed.username);
    if (parsed.password) password = decodeURIComponent(parsed.password);
  }

  host = validateLoopbackHost(host, 'PGHOST');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PGPORT: "${process.env.PGPORT}"`);
  }
  database = validateDatabaseName(database);

  const pgDataEnv = process.env.PGDATA || './data/pgdata';
  const pgDataDir = path.isAbsolute(pgDataEnv)
    ? pgDataEnv
    : path.resolve(__dirname, pgDataEnv);

  const embeddedMode = (process.env.EMBEDDED_PG || 'auto').trim().toLowerCase();
  if (!['auto', 'true', 'false'].includes(embeddedMode)) {
    throw new Error(`Invalid EMBEDDED_PG mode: "${embeddedMode}". Expected auto, true, or false.`);
  }

  return { host, port, database, user, password, pgDataDir, embeddedMode };
}

function isPortReachable(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const targetHost = host === 'localhost' ? '127.0.0.1' : host;
    const socket = net.createConnection({ host: targetHost, port });
    let settled = false;

    const done = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function cleanStalePostmasterPid(pgDataDir) {
  const pidPath = path.join(pgDataDir, 'postmaster.pid');
  if (!fs.existsSync(pidPath)) return;
  try {
    const content = fs.readFileSync(pidPath, 'utf8');
    const firstLine = content.split(/\r?\n/)[0] || '';
    const pid = Number.parseInt(firstLine.trim(), 10);
    if (!isPidAlive(pid)) {
      fs.unlinkSync(pidPath);
      console.log(`[postgres] Removed stale postmaster.pid (dead PID ${pid || 'unknown'})`);
    }
  } catch {
    // Best-effort cleanup
  }
}

function ensureLoopbackListenAddress(pgDataDir) {
  const confPath = path.join(pgDataDir, 'postgresql.conf');
  if (!fs.existsSync(confPath)) return;
  let conf = fs.readFileSync(confPath, 'utf8');
  const activeRe = /^[ \t]*listen_addresses[ \t]*=.*$/m;
  const commentedRe = /^[ \t]*#[ \t]*listen_addresses[ \t]*=.*$/m;

  if (activeRe.test(conf)) {
    conf = conf.replace(activeRe, "listen_addresses = '127.0.0.1'");
  } else if (commentedRe.test(conf)) {
    conf = conf.replace(commentedRe, "listen_addresses = '127.0.0.1'");
  } else {
    conf = `${conf.trimEnd()}\nlisten_addresses = '127.0.0.1'\n`;
  }
  fs.writeFileSync(confPath, conf, 'utf8');
}

async function startEmbeddedPostgres(config) {
  fs.mkdirSync(path.dirname(config.pgDataDir), { recursive: true });

  const pgVersionPath = path.join(config.pgDataDir, 'PG_VERSION');
  if (fs.existsSync(config.pgDataDir) && !fs.existsSync(pgVersionPath)) {
    fs.rmSync(config.pgDataDir, { recursive: true, force: true });
  }

  cleanStalePostmasterPid(config.pgDataDir);

  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  embeddedPg = new EmbeddedPostgres({
    databaseDir: config.pgDataDir,
    port: config.port,
    user: config.user,
    password: config.password,
    authMethod: 'password',
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
    onLog: (msg) => {
      const line = String(msg || '').trim();
      if (line) console.log(`[postgres] ${line}`);
    },
    onError: (err) => {
      console.error('[postgres]', err && err.message ? err.message : err);
    },
  });

  if (!fs.existsSync(pgVersionPath)) {
    await embeddedPg.initialise();
  }

  ensureLoopbackListenAddress(config.pgDataDir);
  cleanStalePostmasterPid(config.pgDataDir);

  try {
    await embeddedPg.start();
    startedEmbedded = true;
    activePgDataDir = config.pgDataDir;
  } catch (err) {
    throw new Error((err && err.message) || 'Failed to start embedded PostgreSQL server');
  }
}

async function ensureDatabaseExists(config) {
  if (config.database === 'postgres') return;
  const adminClient = new Client({
    host: config.host,
    port: config.port,
    database: 'postgres',
    user: config.user,
    password: config.password,
    connectionTimeoutMillis: 5000,
  });
  try {
    await adminClient.connect();
    const res = await adminClient.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      config.database,
    ]);
    if (res.rowCount === 0) {
      await adminClient.query(`CREATE DATABASE "${config.database}"`);
      console.log(`[postgres] Created local database "${config.database}"`);
    }
  } finally {
    await adminClient.end().catch(() => {});
  }
}

async function ensureSchema(activePool) {
  await activePool.query(`
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Untitled',
      type TEXT NOT NULL CHECK (type IN ('doc', 'sheet', 'markdown', 'note')),
      content JSONB NOT NULL DEFAULT '""'::jsonb,
      favorite BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_documents_type_updated
      ON documents (type, updated_at DESC);

    CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function seedOnce(activePool) {
  const seededRes = await activePool.query(
    'SELECT value FROM app_state WHERE key = $1',
    ['db_seeded']
  );
  if (seededRes.rowCount > 0) return;

  const countRes = await activePool.query('SELECT COUNT(*)::int AS cnt FROM documents');
  const existingCount = countRes.rows[0] ? countRes.rows[0].cnt : 0;

  if (existingCount === 0) {
    const starterDocs = [
      {
        id: 'welcome-doc',
        title: 'Welcome to ToolSuite Docs',
        type: 'doc',
        content:
          '<h2>Welcome to ToolSuite</h2><p>This is a 100% local workspace with everyday tools and online editors — <strong>zero external network requests and zero AI API keys required</strong>.</p><ul><li>Edit documents, spreadsheets, Markdown, and PDFs privately on your machine.</li><li>All data persists locally in your offline PostgreSQL database on <code>127.0.0.1</code>.</li><li>Hashing, UUIDs, Base64, passwords, and text analytics run completely locally.</li></ul>',
        favorite: true,
      },
      {
        id: 'budget-sheet',
        title: 'Monthly Budget Planner',
        type: 'sheet',
        content: {
          rows: [
            ['Category', 'Planned', 'Actual', 'Difference'],
            ['Rent', '12000', '12000', '=B2-C2'],
            ['Groceries', '5500', '4800', '=B3-C3'],
            ['Utilities', '2500', '2350', '=B4-C4'],
            ['Transport', '1800', '2100', '=B5-C5'],
            ['Total', '=SUM(B2:B5)', '=SUM(C2:C5)', '=SUM(D2:D5)'],
          ],
        },
        favorite: true,
      },
      {
        id: 'welcome-markdown',
        title: 'Local Markdown Notes',
        type: 'markdown',
        content:
          '# ToolSuite Local Markdown\n\nEverything here stays **100% offline** in your local PostgreSQL database.\n\n- Live split-pane preview\n- Export `.md` or `.html`\n- Zero cloud sync or telemetry\n',
        favorite: false,
      },
      {
        id: 'quick-note',
        title: 'Quick Scratchpad Note',
        type: 'note',
        content: 'Local private note stored in PostgreSQL on 127.0.0.1.',
        favorite: false,
      },
    ];

    for (const item of starterDocs) {
      await activePool.query(
        `INSERT INTO documents (id, title, type, content, favorite)
         VALUES ($1, $2, $3, $4::jsonb, $5)
         ON CONFLICT (id) DO NOTHING`,
        [item.id, item.title, item.type, JSON.stringify(item.content ?? ''), item.favorite]
      );
    }
  }

  await activePool.query(
    `INSERT INTO app_state (key, value)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO NOTHING`,
    ['db_seeded', JSON.stringify(true)]
  );
}

async function connectDB() {
  if (pool) return pool;

  const config = resolvePgConfig();

  if (config.embeddedMode === 'true') {
    await startEmbeddedPostgres(config);
  } else if (config.embeddedMode === 'auto') {
    const reachable = await isPortReachable(config.host, config.port);
    if (!reachable) {
      await startEmbeddedPostgres(config);
    } else {
      console.log(`[postgres] Attaching to existing local PostgreSQL at ${config.host}:${config.port}`);
    }
  } else {
    console.log(`[postgres] Connecting to external local PostgreSQL at ${config.host}:${config.port}`);
  }

  await ensureDatabaseExists(config);

  pool = new Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });

  await ensureSchema(pool);
  await seedOnce(pool);

  console.log(
    `[server] Connected to local PostgreSQL (${config.host}:${config.port}/${config.database})`
  );
  return pool;
}

async function closeDB() {
  if (pool) {
    const currentPool = pool;
    pool = null;
    await currentPool.end().catch(() => {});
  }
  if (embeddedPg && startedEmbedded) {
    const instance = embeddedPg;
    const dataDir = activePgDataDir;
    embeddedPg = null;
    startedEmbedded = false;
    activePgDataDir = null;
    await instance.stop().catch(() => {});
    if (dataDir) {
      cleanStalePostmasterPid(dataDir);
    }
  }
}

function getStorageMode() {
  return 'postgresql';
}

function requirePool() {
  if (!pool) {
    throw new Error('PostgreSQL database is not connected');
  }
  return pool;
}

function serializeDocument(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    title: row.title,
    type: row.type,
    content: row.content,
    favorite: Boolean(row.favorite),
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at).toISOString(),
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : new Date(row.updated_at).toISOString(),
  };
}

async function listDocuments(type) {
  const activePool = requirePool();
  if (type !== undefined && type !== '') {
    if (!VALID_DOC_TYPES.has(type)) {
      const err = new Error(`Invalid document type: "${type}"`);
      err.status = 400;
      throw err;
    }
    const res = await activePool.query(
      `SELECT id, title, type, content, favorite, created_at, updated_at
       FROM documents
       WHERE type = $1
       ORDER BY updated_at DESC`,
      [type]
    );
    return res.rows.map(serializeDocument);
  }

  const res = await activePool.query(
    `SELECT id, title, type, content, favorite, created_at, updated_at
     FROM documents
     ORDER BY updated_at DESC`
  );
  return res.rows.map(serializeDocument);
}

async function getDocument(id) {
  const activePool = requirePool();
  const res = await activePool.query(
    `SELECT id, title, type, content, favorite, created_at, updated_at
     FROM documents
     WHERE id = $1`,
    [String(id)]
  );
  return serializeDocument(res.rows[0]);
}

async function createDocument(payload = {}) {
  const activePool = requirePool();
  const type = payload.type || 'doc';
  if (!VALID_DOC_TYPES.has(type)) {
    const err = new Error(`Invalid document type: "${type}"`);
    err.status = 400;
    throw err;
  }

  const rawId = payload.id || payload._id;
  const id =
    typeof rawId === 'string' && rawId.trim().length > 0
      ? rawId.trim()
      : crypto.randomUUID();
  const title =
    payload.title !== undefined && payload.title !== null && String(payload.title) !== ''
      ? String(payload.title)
      : 'Untitled';
  const contentJson = JSON.stringify(payload.content ?? '');
  const favorite = Boolean(payload.favorite);

  const res = await activePool.query(
    `INSERT INTO documents (id, title, type, content, favorite)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     RETURNING id, title, type, content, favorite, created_at, updated_at`,
    [id, title, type, contentJson, favorite]
  );
  return serializeDocument(res.rows[0]);
}

async function updateDocument(id, payload = {}) {
  const activePool = requirePool();
  const setClauses = [];
  const params = [String(id)];

  if (payload.title !== undefined) {
    params.push(payload.title === null ? 'Untitled' : String(payload.title));
    setClauses.push(`title = $${params.length}`);
  }
  if (payload.type !== undefined) {
    if (!VALID_DOC_TYPES.has(payload.type)) {
      const err = new Error(`Invalid document type: "${payload.type}"`);
      err.status = 400;
      throw err;
    }
    params.push(payload.type);
    setClauses.push(`type = $${params.length}`);
  }
  if (payload.content !== undefined) {
    params.push(JSON.stringify(payload.content ?? ''));
    setClauses.push(`content = $${params.length}::jsonb`);
  }
  if (payload.favorite !== undefined) {
    params.push(Boolean(payload.favorite));
    setClauses.push(`favorite = $${params.length}`);
  }

  setClauses.push('updated_at = NOW()');

  const res = await activePool.query(
    `UPDATE documents
     SET ${setClauses.join(', ')}
     WHERE id = $1
     RETURNING id, title, type, content, favorite, created_at, updated_at`,
    params
  );
  return serializeDocument(res.rows[0]);
}

async function deleteDocument(id) {
  const activePool = requirePool();
  const res = await activePool.query(
    `DELETE FROM documents
     WHERE id = $1
     RETURNING id, title, type, content, favorite, created_at, updated_at`,
    [String(id)]
  );
  return serializeDocument(res.rows[0]);
}

async function getState(key) {
  const activePool = requirePool();
  const res = await activePool.query(
    'SELECT key, value, updated_at FROM app_state WHERE key = $1',
    [String(key)]
  );
  if (res.rowCount === 0) return null;
  const row = res.rows[0];
  return {
    key: row.key,
    value: row.value,
    found: true,
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : new Date(row.updated_at).toISOString(),
  };
}

async function setState(key, value) {
  const activePool = requirePool();
  const serialized = JSON.stringify(value ?? null);
  const res = await activePool.query(
    `INSERT INTO app_state (key, value, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value,
           updated_at = NOW()
     RETURNING key, value, updated_at`,
    [String(key), serialized]
  );
  const row = res.rows[0];
  return {
    key: row.key,
    value: row.value,
    found: true,
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : new Date(row.updated_at).toISOString(),
  };
}

module.exports = {
  VALID_DOC_TYPES,
  validateLoopbackHost,
  connectDB,
  closeDB,
  getStorageMode,
  listDocuments,
  getDocument,
  createDocument,
  updateDocument,
  deleteDocument,
  getState,
  setState,
};
