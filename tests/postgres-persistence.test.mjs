import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const serverEntry = path.join(repoRoot, 'server', 'server.js');
const docsJsonPath = path.join(repoRoot, 'server', 'data', 'documents.json');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function findPgCtl() {
  const candidates = [
    path.join(repoRoot, 'server', 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'bin', 'pg_ctl.exe'),
    path.join(repoRoot, 'server', 'node_modules', '@embedded-postgres', 'linux-x64', 'native', 'bin', 'pg_ctl'),
    path.join(repoRoot, 'server', 'node_modules', '@embedded-postgres', 'darwin-arm64', 'native', 'bin', 'pg_ctl'),
    path.join(repoRoot, 'server', 'node_modules', '@embedded-postgres', 'darwin-x64', 'native', 'bin', 'pg_ctl'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function stopServerAndPg(child, pgDataDir) {
  if (child && child.exitCode === null) {
    const exitPromise = new Promise((resolve) => child.once('exit', resolve));
    if (typeof child.send === 'function' && child.connected) {
      try {
        child.send('shutdown');
      } catch {
        // fallback to signal
      }
      await Promise.race([exitPromise, sleep(8000)]);
    }
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([exitPromise, sleep(5000)]);
    }
    if (child.exitCode === null) {
      child.kill('SIGKILL');
      await Promise.race([exitPromise, sleep(3000)]);
    }
  }

  // Fallback if process exited uncleanly and postgres.exe still holds PGDATA
  const pidFile = path.join(pgDataDir, 'postmaster.pid');
  if (fs.existsSync(pidFile)) {
    const firstLine = fs.readFileSync(pidFile, 'utf8').split(/\r?\n/)[0]?.trim();
    const pgPid = parseInt(firstLine, 10);
    if (isPidAlive(pgPid)) {
      const pgCtl = findPgCtl();
      if (pgCtl) {
        spawnSync(pgCtl, ['stop', '-D', pgDataDir, '-m', 'fast', '-w'], {
          encoding: 'utf8',
          timeout: 15000,
        });
      }
      if (isPidAlive(pgPid)) {
        try {
          process.kill(pgPid, 'SIGTERM');
        } catch {
          // ignore
        }
        await sleep(1000);
      }
    }
  }
}

async function startServer({ port, pgPort, pgDataDir }) {
  const logs = [];
  const child = spawn(process.execPath, [serverEntry], {
    cwd: path.join(repoRoot, 'server'),
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      EMBEDDED_PG: 'true',
      PGHOST: '127.0.0.1',
      PGPORT: String(pgPort),
      PGDATA: pgDataDir,
      PGDATABASE: 'toolsuite_test',
      COMPUTE_MODE: 'in-process',
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  child.stdout.on('data', (d) => logs.push(d.toString()));
  child.stderr.on('data', (d) => logs.push(d.toString()));

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early with code ${child.exitCode}:\n${logs.join('')}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        return { child, baseUrl, logs };
      }
    } catch {
      // retry until ready
    }
    await sleep(300);
  }
  await stopServerAndPg(child, pgDataDir);
  throw new Error(`Timed out waiting for server health at ${baseUrl}:\n${logs.join('')}`);
}

async function apiJson(baseUrl, urlPath, options = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

test('PostgreSQL CRUD across all 4 types, app_state, and persistence across server restart', async (t) => {
  const pgDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolsuite-pg-persist-'));
  const pgPort = await getFreePort();
  const docsJsonBeforeExists = fs.existsSync(docsJsonPath);
  const docsJsonBeforeMtime = docsJsonBeforeExists ? fs.statSync(docsJsonPath).mtimeMs : null;

  let activeChild = null;
  t.after(async () => {
    await stopServerAndPg(activeChild, pgDataDir);
    fs.rmSync(pgDataDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 250 });
  });

  // 1. Start initial server instance
  const port1 = await getFreePort();
  const srv1 = await startServer({ port: port1, pgPort, pgDataDir });
  activeChild = srv1.child;

  // Health check
  const health1 = await apiJson(srv1.baseUrl, '/api/health');
  assert.equal(health1.status, 200);
  assert.equal(health1.data.status, 'ok');
  assert.equal(health1.data.storage, 'postgresql');

  // Missing app_state returns 200 { found: false }
  const missingState = await apiJson(srv1.baseUrl, '/api/state/nonexistent');
  assert.equal(missingState.status, 200);
  assert.equal(missingState.data.found, false);
  assert.equal(missingState.data.value, null);

  // Write app_state
  const stateVal = { theme: 'dark', testRun: 'pg-persist-1', count: 42 };
  const putState = await apiJson(srv1.baseUrl, '/api/state/test-pref', {
    method: 'PUT',
    body: JSON.stringify({ value: stateVal }),
  });
  assert.equal(putState.status, 200);
  assert.equal(putState.data.found, true);
  assert.deepEqual(putState.data.value, stateVal);

  // CRUD across all 4 types: doc, sheet, markdown, note
  const fixtures = [
    {
      type: 'doc',
      initialTitle: 'PG Doc Initial',
      initialContent: '<p>Initial doc HTML</p>',
      updatedTitle: 'PG Doc Updated',
      updatedContent: '<h1>Updated Doc</h1><p>Persisted in PostgreSQL</p>',
    },
    {
      type: 'sheet',
      initialTitle: 'PG Sheet Initial',
      initialContent: { rows: [['Item', 'Qty'], ['Alpha', '2']] },
      updatedTitle: 'PG Sheet Updated',
      updatedContent: { rows: [['Item', 'Qty'], ['Alpha', '10'], ['Total', '=SUM(B2:B2)']] },
    },
    {
      type: 'markdown',
      initialTitle: 'PG Markdown Initial',
      initialContent: '# Draft',
      updatedTitle: 'PG Markdown Updated',
      updatedContent: '# Persisted Markdown\n\n- Offline\n- PostgreSQL',
    },
    {
      type: 'note',
      initialTitle: 'PG Note Initial',
      initialContent: 'Initial note body',
      updatedTitle: 'PG Note Updated',
      updatedContent: 'Updated private local note body',
    },
  ];

  const keptRecords = [];
  const deletedIds = [];

  for (const fx of fixtures) {
    // Create record to keep & update
    const createdKeep = await apiJson(srv1.baseUrl, '/api/documents', {
      method: 'POST',
      body: JSON.stringify({
        title: fx.initialTitle,
        type: fx.type,
        content: fx.initialContent,
      }),
    });
    assert.equal(createdKeep.status, 201, `POST /api/documents failed for ${fx.type}`);
    assert.ok(createdKeep.data._id);
    assert.equal(createdKeep.data.type, fx.type);
    assert.deepEqual(createdKeep.data.content, fx.initialContent);

    // Create record to delete
    const createdDel = await apiJson(srv1.baseUrl, '/api/documents', {
      method: 'POST',
      body: JSON.stringify({
        title: `${fx.type} to delete`,
        type: fx.type,
        content: fx.initialContent,
      }),
    });
    assert.equal(createdDel.status, 201);

    // Read list by type
    const listed = await apiJson(srv1.baseUrl, `/api/documents?type=${fx.type}`);
    assert.equal(listed.status, 200);
    assert.ok(listed.data.some((d) => d._id === createdKeep.data._id));
    assert.ok(listed.data.some((d) => d._id === createdDel.data._id));

    // Read single
    const fetched = await apiJson(srv1.baseUrl, `/api/documents/${createdKeep.data._id}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.data.title, fx.initialTitle);

    // Update kept record
    const updated = await apiJson(srv1.baseUrl, `/api/documents/${createdKeep.data._id}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: fx.updatedTitle,
        content: fx.updatedContent,
        favorite: true,
      }),
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.title, fx.updatedTitle);
    assert.deepEqual(updated.data.content, fx.updatedContent);
    assert.equal(updated.data.favorite, true);

    keptRecords.push({ id: createdKeep.data._id, ...fx });

    // Delete second record
    const delRes = await apiJson(srv1.baseUrl, `/api/documents/${createdDel.data._id}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.deleted, true);

    const afterDelGet = await apiJson(srv1.baseUrl, `/api/documents/${createdDel.data._id}`);
    assert.equal(afterDelGet.status, 404);
    deletedIds.push(createdDel.data._id);
  }

  // 2. Gracefully stop server and restart fresh server on SAME PGDATA + PGPORT
  await stopServerAndPg(srv1.child, pgDataDir);
  activeChild = null;

  const port2 = await getFreePort();
  const srv2 = await startServer({ port: port2, pgPort, pgDataDir });
  activeChild = srv2.child;

  const health2 = await apiJson(srv2.baseUrl, '/api/health');
  assert.equal(health2.status, 200);
  assert.equal(health2.data.storage, 'postgresql');

  // Verify kept records across all 4 types survived restart accurately
  for (const rec of keptRecords) {
    const res = await apiJson(srv2.baseUrl, `/api/documents/${rec.id}`);
    assert.equal(res.status, 200, `Kept ${rec.type} record ${rec.id} missing after restart`);
    assert.equal(res.data.type, rec.type);
    assert.equal(res.data.title, rec.updatedTitle);
    assert.deepEqual(res.data.content, rec.updatedContent);
    assert.equal(res.data.favorite, true);
  }

  // Verify deleted records stay 404 after restart
  for (const delId of deletedIds) {
    const res = await apiJson(srv2.baseUrl, `/api/documents/${delId}`);
    assert.equal(res.status, 404, `Deleted record ${delId} reappeared after restart`);
  }

  // Verify app_state survived restart
  const stateAfter = await apiJson(srv2.baseUrl, '/api/state/test-pref');
  assert.equal(stateAfter.status, 200);
  assert.equal(stateAfter.data.found, true);
  assert.deepEqual(stateAfter.data.value, stateVal);

  // Verify no documents.json was created or modified
  if (!docsJsonBeforeExists) {
    assert.equal(fs.existsSync(docsJsonPath), false, 'server/data/documents.json must not be created');
  } else {
    assert.equal(
      fs.statSync(docsJsonPath).mtimeMs,
      docsJsonBeforeMtime,
      'server/data/documents.json must not be modified'
    );
  }
});
