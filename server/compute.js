const crypto = require('crypto');

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function clampInt(value, defaultValue, min, max) {
  if (value === undefined || value === null || value === '') return defaultValue;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return defaultValue;
  return Math.min(max, Math.max(min, n));
}

function generateUuids(count = 5) {
  const clamped = clampInt(count, 5, 1, 100);
  const uuids = [];
  for (let i = 0; i < clamped; i++) {
    uuids.push(crypto.randomUUID());
  }
  return { uuids, count: clamped };
}

function computeHashes(text = '') {
  const input = String(text ?? '');
  const buf = Buffer.from(input, 'utf8');

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

  let fnv = 0xcbf29ce484222325n;
  const fnvPrime = 0x100000001b3n;
  const mask64 = 0xffffffffffffffffn;
  for (const b of buf) {
    fnv ^= BigInt(b);
    fnv = (fnv * fnvPrime) & mask64;
  }
  const fnv1a64 = fnv.toString(16).padStart(16, '0');

  let crc = 0xffffffff;
  for (const b of buf) {
    crc = CRC32_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
  }
  const crc32 = ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');

  return {
    sha256,
    fnv1a64,
    crc32,
    bytes: buf.length,
  };
}

function generatePasswords(options = {}) {
  const length = clampInt(options.length, 16, 4, 128);
  const upper = options.upper !== undefined ? Boolean(options.upper) : true;
  const lower = options.lower !== undefined ? Boolean(options.lower) : true;
  const digits = options.digits !== undefined ? Boolean(options.digits) : true;
  const symbols = options.symbols !== undefined ? Boolean(options.symbols) : true;
  const count = clampInt(options.count, 1, 1, 20);

  let charset = '';
  if (lower) charset += 'abcdefghijklmnopqrstuvwxyz';
  if (upper) charset += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (digits) charset += '0123456789';
  if (symbols) charset += '!@#$%^&*()-_=+[]{};:,.?/';
  if (!charset) charset = 'abcdefghijklmnopqrstuvwxyz0123456789';

  const chars = [...charset];
  const entropy = Number((length * Math.log2(chars.length)).toFixed(1));
  const strength =
    entropy >= 80
      ? 'Very Strong'
      : entropy >= 60
        ? 'Strong'
        : entropy >= 40
          ? 'Moderate'
          : 'Weak';

  const passwords = [];
  for (let p = 0; p < count; p++) {
    let pw = '';
    for (let i = 0; i < length; i++) {
      pw += chars[crypto.randomInt(0, chars.length)];
    }
    passwords.push(pw);
  }

  return { passwords, entropy, strength };
}

function analyzeText(text = '') {
  const input = String(text ?? '');
  const codePoints = [...input];
  const chars = codePoints.length;
  const charsNoSpaces = codePoints.filter((c) => !/\s/.test(c)).length;

  const trimmed = input.trim();
  const wordsVec = trimmed ? trimmed.split(/\s+/) : [];
  const words = wordsVec.length;

  let lines = 0;
  if (input.length > 0) {
    let normalized = input;
    if (normalized.endsWith('\r\n')) {
      normalized = normalized.slice(0, -2);
    } else if (normalized.endsWith('\n')) {
      normalized = normalized.slice(0, -1);
    }
    lines = normalized.split(/\r?\n/).length;
  }

  const sentenceMatches = codePoints.filter((c) => c === '.' || c === '!' || c === '?').length;
  const sentences = Math.max(sentenceMatches, words > 0 ? 1 : 0);
  const readingMinutes = Number((words / 200).toFixed(2));
  const bytes = Buffer.byteLength(input, 'utf8');

  const freq = new Map();
  for (const w of wordsVec) {
    const clean = [...w]
      .filter((c) => /[\p{L}\p{N}]/u.test(c))
      .join('')
      .toLowerCase();
    if (clean.length >= 2) {
      freq.set(clean, (freq.get(clean) || 0) + 1);
    }
  }

  const topWords = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, 8)
    .map(([word, count]) => ({ word, count }));

  return {
    chars,
    charsNoSpaces,
    words,
    lines,
    sentences,
    readingMinutes,
    bytes,
    topWords,
  };
}

function transformBase64(text = '', mode = 'encode') {
  const input = String(text ?? '');
  const op = mode === 'decode' ? 'decode' : 'encode';

  if (op === 'decode') {
    const clean = input.replace(/\s+/g, '');
    if (clean.length % 4 !== 0) {
      const err = new Error('Invalid Base64 length');
      err.status = 400;
      throw err;
    }
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
      const err = new Error('Invalid Base64 character');
      err.status = 400;
      throw err;
    }
    const decoded = Buffer.from(clean, 'base64').toString('utf8');
    return { result: decoded };
  }

  return { result: Buffer.from(input, 'utf8').toString('base64') };
}

module.exports = {
  generateUuids,
  computeHashes,
  generatePasswords,
  analyzeText,
  transformBase64,
};
