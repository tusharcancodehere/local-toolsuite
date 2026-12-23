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
        // fallback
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
      PGDATABASE: 'toolsuite_tools_test',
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
      if (res.ok) return { child, baseUrl, logs };
    } catch {
      // retry
    }
    await sleep(300);
  }
  await stopServerAndPg(child, pgDataDir);
  throw new Error(`Timed out waiting for server at ${baseUrl}:\n${logs.join('')}`);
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

test('Tools & Compute API parity + loopback origin guard', async (t) => {
  const pgDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolsuite-pg-tools-'));
  const pgPort = await getFreePort();
  const port = await getFreePort();

  let child = null;
  t.after(async () => {
    await stopServerAndPg(child, pgDataDir);
    fs.rmSync(pgDataDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 250 });
  });

  const srv = await startServer({ port, pgPort, pgDataDir });
  child = srv.child;
  const { baseUrl } = srv;

  // 1. Origin guard: reject non-loopback Origin with 403, allow loopback Origins
  const badOrigin = await apiJson(baseUrl, '/api/health', {
    headers: { Origin: 'https://evil.example.com' },
  });
  assert.equal(badOrigin.status, 403);

  const badOriginHttp = await apiJson(baseUrl, '/api/rust/uuid', {
    headers: { Origin: 'http://192.168.1.50:5173' },
  });
  assert.equal(badOriginHttp.status, 403);

  const goodOrigin127 = await apiJson(baseUrl, '/api/health', {
    headers: { Origin: 'http://127.0.0.1:5173' },
  });
  assert.equal(goodOrigin127.status, 200);

  const goodOriginLocalhost = await apiJson(baseUrl, '/api/health', {
    headers: { Origin: 'http://localhost:5173' },
  });
  assert.equal(goodOriginLocalhost.status, 200);

  // 2. /api/health reports rust.status === 'ok'
  const health = await apiJson(baseUrl, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');
  assert.equal(health.data.storage, 'postgresql');
  assert.equal(health.data.rust?.status, 'ok');

  // 3. /api/rust/uuid
  const uuidRes = await apiJson(baseUrl, '/api/rust/uuid?count=5');
  assert.equal(uuidRes.status, 200);
  assert.equal(uuidRes.data.count, 5);
  assert.equal(uuidRes.data.uuids.length, 5);
  const uuidV4Re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  for (const u of uuidRes.data.uuids) {
    assert.match(u, uuidV4Re);
  }
  assert.equal(new Set(uuidRes.data.uuids).size, 5, 'UUIDs must be distinct');

  // 4. /api/rust/hash exact vectors for 'hello world' and ''
  const hashHello = await apiJson(baseUrl, '/api/rust/hash', {
    method: 'POST',
    body: JSON.stringify({ text: 'hello world' }),
  });
  assert.equal(hashHello.status, 200);
  assert.deepEqual(hashHello.data, {
    sha256: 'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9',
    fnv1a64: '779a65e7023cd2e7',
    crc32: '0d4a1185',
    bytes: 11,
  });

  const hashEmpty = await apiJson(baseUrl, '/api/rust/hash', {
    method: 'POST',
    body: JSON.stringify({ text: '' }),
  });
  assert.equal(hashEmpty.status, 200);
  assert.deepEqual(hashEmpty.data, {
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    fnv1a64: 'cbf29ce484222325',
    crc32: '00000000',
    bytes: 0,
  });

  // 5. /api/rust/password
  const pwStrong = await apiJson(baseUrl, '/api/rust/password', {
    method: 'POST',
    body: JSON.stringify({
      length: 20,
      upper: true,
      lower: true,
      digits: true,
      symbols: true,
      count: 3,
    }),
  });
  assert.equal(pwStrong.status, 200);
  assert.equal(pwStrong.data.passwords.length, 3);
  for (const pw of pwStrong.data.passwords) {
    assert.equal(pw.length, 20);
  }
  assert.ok(pwStrong.data.entropy >= 80);
  assert.equal(pwStrong.data.strength, 'Very Strong');

  const pwLowerDigits = await apiJson(baseUrl, '/api/rust/password', {
    method: 'POST',
    body: JSON.stringify({
      length: 12,
      upper: false,
      lower: true,
      digits: true,
      symbols: false,
      count: 2,
    }),
  });
  assert.equal(pwLowerDigits.status, 200);
  assert.equal(pwLowerDigits.data.passwords.length, 2);
  for (const pw of pwLowerDigits.data.passwords) {
    assert.match(pw, /^[a-z0-9]{12}$/);
  }

  // 6. /api/rust/text/stats
  const sampleText = 'Hello world! Hello ToolSuite.\nSecond line here.';
  const statsRes = await apiJson(baseUrl, '/api/rust/text/stats', {
    method: 'POST',
    body: JSON.stringify({ text: sampleText }),
  });
  assert.equal(statsRes.status, 200);
  assert.equal(statsRes.data.chars, sampleText.length);
  assert.equal(statsRes.data.charsNoSpaces, sampleText.replace(/\s+/g, '').length);
  assert.equal(statsRes.data.words, 7);
  assert.equal(statsRes.data.lines, 2);
  assert.equal(statsRes.data.sentences, 3);
  assert.equal(statsRes.data.bytes, Buffer.byteLength(sampleText, 'utf8'));
  assert.ok(typeof statsRes.data.readingMinutes === 'number');
  assert.ok(
    statsRes.data.topWords.some((w) => w.word === 'hello' && w.count === 2),
    `Expected topWords to contain { word: 'hello', count: 2 }, got ${JSON.stringify(statsRes.data.topWords)}`
  );

  // 7. /api/rust/base64 round-trip and invalid Base64 -> 400
  const plain = 'ToolSuite Local ✓ UTF-8 123!';
  const b64Enc = await apiJson(baseUrl, '/api/rust/base64', {
    method: 'POST',
    body: JSON.stringify({ text: plain, mode: 'encode' }),
  });
  assert.equal(b64Enc.status, 200);
  assert.equal(b64Enc.data.result, Buffer.from(plain, 'utf8').toString('base64'));

  const b64Dec = await apiJson(baseUrl, '/api/rust/base64', {
    method: 'POST',
    body: JSON.stringify({ text: b64Enc.data.result, mode: 'decode' }),
  });
  assert.equal(b64Dec.status, 200);
  assert.equal(b64Dec.data.result, plain);

  const b64BadChar = await apiJson(baseUrl, '/api/rust/base64', {
    method: 'POST',
    body: JSON.stringify({ text: 'bad!char@here===', mode: 'decode' }),
  });
  assert.equal(b64BadChar.status, 400);
  assert.ok(b64BadChar.data.error);

  const b64BadLen = await apiJson(baseUrl, '/api/rust/base64', {
    method: 'POST',
    body: JSON.stringify({ text: 'abc', mode: 'decode' }),
  });
  assert.equal(b64BadLen.status, 400);
  assert.ok(b64BadLen.data.error);
});
