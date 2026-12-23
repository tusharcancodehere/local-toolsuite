import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function listFilesRecursive(dir, exts = null) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      results.push(...listFilesRecursive(full, exts));
    } else if (!exts || exts.includes(path.extname(entry.name).toLowerCase())) {
      results.push(full);
    }
  }
  return results;
}

function rel(p) {
  return path.relative(repoRoot, p).replace(/\\/g, '/');
}

function extractHttpUrls(text) {
  return text.match(/https?:\/\/[^\s'"`<>\\)]+/gi) || [];
}

function isAllowedDistJsUrl(url) {
  // Local loopback endpoints
  if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url)) {
    return true;
  }
  // Inert W3C XML / SVG / MathML / XHTML namespace URIs
  if (/^https?:\/\/www\.w3\.org\//i.test(url)) {
    return true;
  }
  // Known inert non-network third-party library string literals (react-dom & pdf-lib)
  if (
    /^https:\/\/reactjs\.org\/docs\/error-decoder\.html/i.test(url) ||
    /^https:\/\/react\.dev\/errors/i.test(url) ||
    /^https:\/\/github\.com\/Hopding\/pdf-lib/i.test(url)
  ) {
    return true;
  }
  return false;
}

function isLoopbackUrl(url) {
  return (
    /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url) ||
    /^https?:\/\/\$\{HOST\}(:\$\{PORT\})?(\/|$)/.test(url)
  );
}

test('Client production build succeeds cleanly', () => {
  const res = spawnSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['--prefix', 'client', 'run', 'build'],
    {
      cwd: repoRoot,
      shell: process.platform === 'win32',
      encoding: 'utf8',
    }
  );
  assert.equal(
    res.status,
    0,
    `vite build failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`
  );
  assert.ok(
    fs.existsSync(path.join(repoRoot, 'client', 'dist', 'index.html')),
    'client/dist/index.html was not produced'
  );
});

test('Static privacy audit: zero external CDNs, fonts, MongoDB, or 0.0.0.0 bindings', () => {
  const distAssetsDir = path.join(repoRoot, 'client', 'dist', 'assets');
  const distCssFiles = listFilesRecursive(distAssetsDir, ['.css']);
  const distJsFiles = listFilesRecursive(distAssetsDir, ['.js']);
  const distWoffFiles = listFilesRecursive(distAssetsDir, ['.woff', '.woff2']);
  const clientSrcFiles = listFilesRecursive(path.join(repoRoot, 'client', 'src'), [
    '.js',
    '.jsx',
    '.css',
    '.html',
  ]);
  const serverJsFiles = listFilesRecursive(path.join(repoRoot, 'server'), ['.js']).filter(
    (p) => path.dirname(p) === path.join(repoRoot, 'server')
  );

  const clientIndexHtml = path.join(repoRoot, 'client', 'index.html');
  const distIndexHtml = path.join(repoRoot, 'client', 'dist', 'index.html');
  const serverEnvExample = path.join(repoRoot, 'server', '.env.example');
  const viteConfig = path.join(repoRoot, 'client', 'vite.config.js');

  assert.ok(distCssFiles.length > 0, 'Expected built CSS bundle in client/dist/assets');
  assert.ok(distJsFiles.length > 0, 'Expected built JS bundle in client/dist/assets');
  assert.ok(distWoffFiles.length > 0, 'Expected locally bundled @fontsource woff2 fonts in client/dist/assets');

  const alwaysForbiddenPatterns = [
    { name: 'fonts.googleapis.com', re: /fonts\.googleapis\.com/i },
    { name: 'fonts.gstatic.com', re: /fonts\.gstatic\.com/i },
    { name: 'cdn.', re: /https?:\/\/[^/\s]*\bcdn\./i },
    { name: 'unpkg.com', re: /unpkg\.com/i },
    { name: 'jsdelivr', re: /jsdelivr/i },
    { name: 'example.com', re: /example\.com/i },
    { name: 'mongoose', re: /\bmongoose\b/i },
    { name: 'mongodb://', re: /mongodb(\+srv)?:\/\//i },
  ];

  const allFiles = [
    clientIndexHtml,
    distIndexHtml,
    viteConfig,
    serverEnvExample,
    ...distCssFiles,
    ...distJsFiles,
    ...clientSrcFiles,
    ...serverJsFiles,
  ].filter((f) => fs.existsSync(f));

  for (const file of allFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const pat of alwaysForbiddenPatterns) {
      assert.ok(
        !pat.re.test(content),
        `Forbidden reference "${pat.name}" found in ${rel(file)}`
      );
    }
  }

  // Zero 0.0.0.0 references in client/, dist/, vite.config, and .env.example
  for (const file of [
    clientIndexHtml,
    distIndexHtml,
    viteConfig,
    serverEnvExample,
    ...distCssFiles,
    ...distJsFiles,
    ...clientSrcFiles,
  ]) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(
      !/0\.0\.0\.0/.test(content),
      `Forbidden 0.0.0.0 reference found in ${rel(file)}`
    );
  }

  // In server/*.js, 0.0.0.0 must never be used as a bind host, listen argument, or URL
  for (const file of serverJsFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(
      !/https?:\/\/0\.0\.0\.0/i.test(content),
      `Forbidden http://0.0.0.0 URL found in ${rel(file)}`
    );
    assert.ok(
      !/\.listen\([^)]*0\.0\.0\.0/.test(content),
      `Forbidden 0.0.0.0 listen binding found in ${rel(file)}`
    );
  }

  // Zero http:// or https:// URLs in client/index.html, client/dist/index.html, and client/dist/assets/*.css
  for (const file of [clientIndexHtml, distIndexHtml, ...distCssFiles]) {
    const content = fs.readFileSync(file, 'utf8');
    const urls = extractHttpUrls(content);
    assert.deepEqual(
      urls,
      [],
      `Expected zero http(s):// URLs in ${rel(file)}, found: ${urls.join(', ')}`
    );
  }

  // client/src/**, server/*.js, server/.env.example, vite.config.js: only loopback URLs allowed
  for (const file of [...clientSrcFiles, ...serverJsFiles, serverEnvExample, viteConfig]) {
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, 'utf8');
    const urls = extractHttpUrls(content);
    const bad = urls.filter((u) => !isLoopbackUrl(u) && !/^https?:\/\/www\.w3\.org\//i.test(u));
    assert.deepEqual(
      bad,
      [],
      `Non-loopback URL(s) in ${rel(file)}: ${bad.join(', ')}`
    );
  }

  // client/dist/assets/*.js: every http(s):// match must be loopback, W3C XML namespace, or known inert vendor literal
  for (const file of distJsFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const urls = extractHttpUrls(content);
    const bad = urls.filter((u) => !isAllowedDistJsUrl(u));
    assert.deepEqual(
      bad,
      [],
      `Disallowed URL(s) in built JS ${rel(file)}: ${bad.join(', ')}`
    );
  }
});

test('Localhost (127.0.0.1) bindings configured in Express, PostgreSQL, and Vite', () => {
  const serverJs = fs.readFileSync(path.join(repoRoot, 'server', 'server.js'), 'utf8');
  const dbJs = fs.readFileSync(path.join(repoRoot, 'server', 'db.js'), 'utf8');
  const viteJs = fs.readFileSync(path.join(repoRoot, 'client', 'vite.config.js'), 'utf8');

  assert.match(serverJs, /127\.0\.0\.1/, 'server/server.js must default/bind to 127.0.0.1');
  assert.match(
    serverJs,
    /\.listen\s*\(\s*(?:PORT|port|\d+)\s*,\s*(?:HOST|host|['"]127\.0\.0\.1['"])/,
    'server/server.js must pass loopback HOST to app.listen(PORT, HOST, ...)'
  );

  assert.match(dbJs, /127\.0\.0\.1/, 'server/db.js must default/bind PostgreSQL to 127.0.0.1');

  assert.match(
    viteJs,
    /server\s*:\s*\{[\s\S]*?host\s*:\s*['"]127\.0\.0\.1['"]/,
    'vite.config.js server.host must be 127.0.0.1'
  );
  assert.match(
    viteJs,
    /preview\s*:\s*\{[\s\S]*?host\s*:\s*['"]127\.0\.0\.1['"]/,
    'vite.config.js preview.host must be 127.0.0.1'
  );
});
