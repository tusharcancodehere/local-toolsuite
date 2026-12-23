import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const serverEntry = path.join(repoRoot, 'server', 'server.js');
const viteBin = path.join(repoRoot, 'client', 'node_modules', 'vite', 'bin', 'vite.js');
const chromePath =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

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

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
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

async function stopServerAndPg(child, pgDataDir) {
  await stopChild(child);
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

async function waitForHttpOk(url, child, logs, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Process exited early (${child.exitCode}) waiting for ${url}:\n${logs.join('')}`);
    }
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${url}:\n${logs.join('')}`);
}

async function clickByText(page, selector, textMatch) {
  const found = await page.evaluate(
    (sel, match) => {
      const els = Array.from(document.querySelectorAll(sel));
      const target = els.find((el) => el.textContent && el.textContent.includes(match));
      if (!target) return false;
      target.click();
      return true;
    },
    selector,
    textMatch
  );
  assert.ok(found, `Could not find "${selector}" containing "${textMatch}"`);
}

async function waitForBodyText(page, text, timeout = 10000) {
  await page.waitForFunction(
    (t) => document.body && document.body.innerText.includes(t),
    { timeout },
    text
  );
}

async function setInputValue(page, selector, value) {
  await page.waitForSelector(selector);
  const el = await page.$(selector);
  await el.click();
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  if (value.length > 0) {
    await el.type(value);
  }
}

test('Headless Chrome E2E: zero external requests, zero errors, and all 8 tools work locally', async (t) => {
  assert.ok(fs.existsSync(chromePath), `Chrome not found at ${chromePath}`);
  if (!fs.existsSync(path.join(repoRoot, 'client', 'dist', 'index.html'))) {
    const buildRes = spawnSync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['--prefix', 'client', 'run', 'build'],
      {
        cwd: repoRoot,
        shell: process.platform === 'win32',
        encoding: 'utf8',
      }
    );
    assert.equal(buildRes.status, 0, `vite build failed:\n${buildRes.stdout}\n${buildRes.stderr}`);
  }

  const pgDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolsuite-pg-e2e-'));
  const pgPort = await getFreePort();
  const expressPort = await getFreePort();
  const vitePort = await getFreePort();

  let expressChild = null;
  let viteChild = null;
  let browser = null;

  t.after(async () => {
    if (browser) {
      await browser.close().catch(() => {});
    }
    await stopChild(viteChild);
    await stopServerAndPg(expressChild, pgDataDir);
    fs.rmSync(pgDataDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 250 });
  });

  // Start isolated Express + PG backend
  const expressLogs = [];
  expressChild = spawn(process.execPath, [serverEntry], {
    cwd: path.join(repoRoot, 'server'),
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(expressPort),
      EMBEDDED_PG: 'true',
      PGHOST: '127.0.0.1',
      PGPORT: String(pgPort),
      PGDATA: pgDataDir,
      PGDATABASE: 'toolsuite_e2e',
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  expressChild.stdout.on('data', (d) => expressLogs.push(d.toString()));
  expressChild.stderr.on('data', (d) => expressLogs.push(d.toString()));
  await waitForHttpOk(`http://127.0.0.1:${expressPort}/api/health`, expressChild, expressLogs, 60000);

  // Start Vite preview bound strictly to 127.0.0.1 with proxy pointing to test Express server
  const viteLogs = [];
  viteChild = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'],
    {
      cwd: path.join(repoRoot, 'client'),
      env: {
        ...process.env,
        VITE_PORT: String(vitePort),
        API_PROXY_TARGET: `http://127.0.0.1:${expressPort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  viteChild.stdout.on('data', (d) => viteLogs.push(d.toString()));
  viteChild.stderr.on('data', (d) => viteLogs.push(d.toString()));
  await waitForHttpOk(`http://127.0.0.1:${vitePort}/`, viteChild, viteLogs, 30000);

  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const page = await browser.newPage();
  const allowedOriginPrefix = `http://127.0.0.1:${vitePort}`;
  const allowedLocalhostPrefix = `http://localhost:${vitePort}`;

  const externalRequests = [];
  const failedRequests = [];
  const httpErrors = [];
  const consoleErrors = [];
  const pageErrors = [];
  let closing = false;

  page.on('request', (req) => {
    const url = req.url();
    if (
      !url.startsWith(allowedOriginPrefix) &&
      !url.startsWith(allowedLocalhostPrefix) &&
      !url.startsWith('data:') &&
      !url.startsWith('blob:')
    ) {
      externalRequests.push(url);
    }
  });
  page.on('requestfailed', (req) => {
    if (!closing) {
      failedRequests.push({ url: req.url(), error: req.failure()?.errorText || 'unknown' });
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      httpErrors.push({ url: res.url(), status: res.status() });
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  // 1. Load Home dashboard & verify online PG + Compute health
  await page.goto(`${allowedOriginPrefix}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.tool-card');
  await page.waitForFunction(
    () => {
      const footer = document.querySelector('.sidebar-footer')?.innerText || '';
      return footer.includes('online') && footer.includes('postgresql');
    },
    { timeout: 10000 }
  );

  // Search filter
  const initialCardCount = await page.$$eval('.tool-card', (els) => els.length);
  assert.equal(initialCardCount, 8);
  await setInputValue(page, '.search-box input', 'PDF Studio');
  await page.waitForFunction(() => document.querySelectorAll('.tool-card').length === 1);
  await setInputValue(page, '.search-box input', '');
  await page.waitForFunction(() => document.querySelectorAll('.tool-card').length === 8);

  // Theme toggle
  const initialTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  await page.click('.topbar button');
  const nextTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  assert.notEqual(nextTheme, initialTheme);

  // 2. PDF Studio (tab switching)
  await clickByText(page, '.sidebar .nav-item', 'PDF Studio');
  await waitForBodyText(page, 'PDF Studio');
  for (const tabLabel of [
    'Merge PDF',
    'Extract / Split',
    'Remove Pages',
    'Rotate PDF',
    'Watermark',
    'Page Numbers',
    'Images → PDF',
  ]) {
    await clickByText(page, '.tabs .tab', tabLabel);
    const activeTab = await page.$eval('.tabs .tab.active', (el) => el.textContent);
    assert.ok(activeTab.includes(tabLabel));
  }

  // 3. Docs Editor (create, edit, save)
  await clickByText(page, '.sidebar .nav-item', 'Docs Editor');
  await waitForBodyText(page, 'Docs Editor');
  await clickByText(page, 'button', 'New Doc');
  await waitForBodyText(page, 'Created new document');
  await setInputValue(page, 'input[placeholder="Document title"]', 'E2E Test Doc');
  await page.click('.editor-canvas');
  await page.type('.editor-canvas', ' - E2E Content');
  await clickByText(page, 'button', 'Save');
  await waitForBodyText(page, 'Document saved!');
  const docListText = await page.$eval('.doc-list', (el) => el.innerText);
  assert.ok(docListText.includes('E2E Test Doc'));

  // 4. Sheets Editor (formula =SUM(...) + save)
  await clickByText(page, '.sidebar .nav-item', 'Sheets Editor');
  await waitForBodyText(page, 'Sheets Editor');
  await clickByText(page, 'button', 'New Sheet');
  await waitForBodyText(page, 'Created new spreadsheet');
  await setInputValue(page, '.sheet-table tbody tr:nth-child(2) td:nth-child(3) input', '10');
  await setInputValue(page, '.sheet-table tbody tr:nth-child(3) td:nth-child(3) input', '25');
  await setInputValue(page, '.sheet-table tbody tr:nth-child(4) td:nth-child(3) input', '=SUM(B2:B3)');
  // Move focus away from B4 so formula evaluates
  await page.click('.sheet-table tbody tr:nth-child(1) td:nth-child(2) input');
  await page.waitForFunction(() => {
    const inp = document.querySelector('.sheet-table tbody tr:nth-child(4) td:nth-child(3) input');
    return inp && inp.value === '35';
  });
  await clickByText(page, 'button', 'Save');
  await waitForBodyText(page, 'Spreadsheet saved!');

  // 5. Markdown Editor (edit, live HTML preview, save)
  await clickByText(page, '.sidebar .nav-item', 'Markdown Editor');
  await waitForBodyText(page, 'Markdown Editor');
  const hasNewMd = await page.evaluate(() =>
    Array.from(document.querySelectorAll('button')).some((b) => b.textContent.includes('New'))
  );
  if (hasNewMd) {
    await clickByText(page, 'button', 'New');
    await sleep(300);
  }
  await setInputValue(page, 'textarea.textarea', '# E2E Heading\n\n**e2e-strong-text**');
  await page.waitForFunction(
    () =>
      document.body.innerHTML.includes('<h1>E2E Heading</h1>') &&
      document.body.innerHTML.includes('<strong>e2e-strong-text</strong>')
  );
  const hasSaveMd = await page.evaluate(() =>
    Array.from(document.querySelectorAll('button')).some((b) => b.textContent.includes('Save'))
  );
  if (hasSaveMd) {
    await clickByText(page, 'button', 'Save');
    await page.waitForNetworkIdle({ idleTime: 300, timeout: 5000 }).catch(() => {});
  }

  // 6. Image Studio (dropzone renders)
  await clickByText(page, '.sidebar .nav-item', 'Image Studio');
  await waitForBodyText(page, 'Upload an image to edit');

  // 7. Text & Writing Tools (Analyze (Rust))
  await clickByText(page, '.sidebar .nav-item', 'Text & Writing');
  await waitForBodyText(page, 'Text & Writing Tools');
  await clickByText(page, 'button', 'Analyze');
  await waitForBodyText(page, 'TOP WORDS');

  // 8. Dev & Compute Tools (Hash, UUID, JSON, Base64, URL)
  await clickByText(page, '.sidebar .nav-item', 'Dev & Compute Tools');
  await waitForBodyText(page, 'Developer');

  // Hash
  await clickByText(page, 'button', 'Compute Hashes');
  await waitForBodyText(page, 'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9');

  // UUID
  await clickByText(page, '.tabs .tab', 'UUID Generator');
  await clickByText(page, 'button', 'Generate UUIDs');
  await page.waitForFunction(() =>
    /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i.test(
      document.querySelector('.card')?.innerText || ''
    )
  );

  // JSON Formatter
  await clickByText(page, '.tabs .tab', 'JSON Formatter');
  await clickByText(page, 'button', 'Beautify');
  await page.waitForFunction(() => {
    const ta = document.querySelector('.card textarea');
    return ta && ta.value.includes('\n  "stack":');
  });

  // Base64
  await clickByText(page, '.tabs .tab', 'Base64');
  await clickByText(page, '.card button', 'Encode');
  await page.waitForFunction(() => {
    const areas = document.querySelectorAll('.card textarea');
    return areas[1] && areas[1].value.trim().length > 0;
  });

  // URL Encode
  await clickByText(page, '.tabs .tab', 'URL Encode');
  await clickByText(page, '.card button', 'Encode');
  await page.waitForFunction(() => {
    const areas = document.querySelectorAll('.card textarea');
    return areas[1] && areas[1].value.includes('%3A%2F%2F');
  });

  // 9. Everyday Utilities (QR, Password, Unit, EMI, Pomodoro)
  await clickByText(page, '.sidebar .nav-item', 'Everyday Utilities');
  await waitForBodyText(page, 'Everyday Utilities');

  // QR
  await page.waitForFunction(() => {
    const img = document.querySelector('img[alt="QR Code"]');
    return img && img.src.startsWith('data:image/png;base64,');
  });

  // Password
  await clickByText(page, '.tabs .tab', 'Password Generator');
  await clickByText(page, '.card button', 'Generate');
  await waitForBodyText(page, 'bits entropy');

  // Unit Converter
  await clickByText(page, '.tabs .tab', 'Unit Converter');
  await waitForBodyText(page, 'miles');

  // EMI Calc
  await clickByText(page, '.tabs .tab', 'Loan / EMI Calc');
  await waitForBodyText(page, 'Monthly EMI');

  // Pomodoro Timer
  await clickByText(page, '.tabs .tab', 'Pomodoro Timer');
  await waitForBodyText(page, '25:00');
  await clickByText(page, 'button', 'Start');
  await waitForBodyText(page, 'Pause');
  await clickByText(page, 'button', 'Pause');

  await sleep(300);
  closing = true;
  await browser.close();
  browser = null;

  assert.deepEqual(externalRequests, [], `Non-localhost network requests detected: ${externalRequests.join(', ')}`);
  assert.deepEqual(failedRequests, [], `Failed network requests detected: ${JSON.stringify(failedRequests)}`);
  assert.deepEqual(httpErrors, [], `HTTP >= 400 responses detected: ${JSON.stringify(httpErrors)}`);
  assert.deepEqual(consoleErrors, [], `Console errors detected: ${JSON.stringify(consoleErrors)}`);
  assert.deepEqual(pageErrors, [], `Uncaught page errors detected: ${JSON.stringify(pageErrors)}`);
});
