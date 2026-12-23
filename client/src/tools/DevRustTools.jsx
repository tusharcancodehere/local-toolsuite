import React, { useState } from 'react';
import { rustHash, rustUuids, rustBase64 } from '../api.js';
import { Copy, Zap } from 'lucide-react';

function computeFnv1a64(bytes) {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const b of bytes) {
    hash ^= BigInt(b);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

function computeCrc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 1) ? ((crc >>> 1) ^ 0xedb88320) : (crc >>> 1);
    }
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

export default function DevRustTools({ notify }) {
  const [tab, setTab] = useState('hash');
  const [hashInput, setHashInput] = useState('hello world');
  const [hashes, setHashes] = useState(null);
  const [uuidCount, setUuidCount] = useState(5);
  const [uuids, setUuids] = useState([]);
  const [jsonText, setJsonText] = useState('{"stack":"Local+PostgreSQL","aiKeys":false,"tools":["PDF","Docs","Sheets"]}');
  const [b64Input, setB64Input] = useState('ToolSuite Local Compute');
  const [b64Out, setB64Out] = useState('');
  const [urlInput, setUrlInput] = useState('http://127.0.0.1:5173/search?q=hello world&lang=en');
  const [urlOut, setUrlOut] = useState('');

  function copy(val) {
    navigator.clipboard.writeText(val);
    notify('Copied!');
  }

  async function doHash() {
    try {
      const data = await rustHash(hashInput);
      setHashes(data);
      notify('Hashed with local compute engine!');
    } catch {
      const enc = new TextEncoder().encode(hashInput);
      const buf = await crypto.subtle.digest('SHA-256', enc);
      const sha256 = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      const fnv1a64 = computeFnv1a64(enc);
      const crc32 = computeCrc32(enc);
      setHashes({ sha256, fnv1a64, crc32, bytes: enc.length });
      notify('API offline — computed hashes locally in browser.');
    }
  }

  async function doUuid() {
    try {
      const data = await rustUuids(uuidCount);
      setUuids(data.uuids || []);
      notify(`Generated ${uuidCount} UUIDs via Rust!`);
    } catch {
      const list = Array.from({ length: Number(uuidCount) }, () => crypto.randomUUID());
      setUuids(list);
      notify('Rust offline — generated via Web Crypto.');
    }
  }

  async function doBase64(mode) {
    try {
      const data = await rustBase64(b64Input, mode);
      setB64Out(data.result);
      notify(`Base64 ${mode}d via Rust!`);
    } catch {
      try {
        setB64Out(mode === 'encode' ? btoa(unescape(encodeURIComponent(b64Input))) : decodeURIComponent(escape(atob(b64Input))));
        notify(`Base64 ${mode}d locally!`);
      } catch (e) {
        notify('Invalid Base64 input');
      }
    }
  }

  function formatJson(pretty) {
    try {
      const parsed = JSON.parse(jsonText);
      setJsonText(JSON.stringify(parsed, null, pretty ? 2 : 0));
      notify(pretty ? 'JSON beautified!' : 'JSON minified!');
    } catch (e) {
      notify('Invalid JSON: ' + e.message);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Developer &amp; Rust Compute Tools</h1>
          <p className="page-desc">
            SHA-256 hashing, UUID v4, Base64 (powered by Rust <code>:8081</code> with automatic Web Crypto fallback), JSON &amp; URL tools.
          </p>
        </div>
        <span className="badge rust">
          <Zap size={12} /> Rust Powered
        </span>
      </div>

      <div className="tabs">
        {[
          { id: 'hash', label: 'Hash (SHA-256 / CRC32)' },
          { id: 'uuid', label: 'UUID Generator' },
          { id: 'json', label: 'JSON Formatter' },
          { id: 'base64', label: 'Base64' },
          { id: 'url', label: 'URL Encode / Decode' },
        ].map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="card">
        {tab === 'hash' && (
          <>
            <textarea className="textarea mono" value={hashInput} onChange={(e) => setHashInput(e.target.value)} />
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn btn-primary" onClick={doHash}><Zap size={14} /> Compute Hashes</button>
            </div>
            {hashes && (
              <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {['sha256', 'fnv1a64', 'crc32'].map((k) => (
                  <div key={k} className="row" style={{ justifyContent: 'space-between', background: 'var(--surface-2)', padding: '10px 12px', borderRadius: 8 }}>
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{k}</div>
                      <div className="mono" style={{ fontSize: 13, wordBreak: 'break-all' }}>{hashes[k]}</div>
                    </div>
                    <button className="btn btn-sm" onClick={() => copy(hashes[k])}><Copy size={13} /></button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'uuid' && (
          <>
            <div className="row" style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 13, fontWeight: 600 }}>Count:</label>
              <input className="input" type="number" min="1" max="100" style={{ width: 90 }} value={uuidCount} onChange={(e) => setUuidCount(e.target.value)} />
              <button className="btn btn-primary" onClick={doUuid}><Zap size={14} /> Generate UUIDs</button>
              {uuids.length > 0 && <button className="btn" onClick={() => copy(uuids.join('\n'))}><Copy size={13} /> Copy All</button>}
            </div>
            <div className="mono" style={{ background: 'var(--surface-2)', padding: 14, borderRadius: 8, minHeight: 120, lineHeight: 1.9 }}>
              {uuids.length ? uuids.map((u) => <div key={u}>{u}</div>) : 'Click Generate UUIDs'}
            </div>
          </>
        )}

        {tab === 'json' && (
          <>
            <textarea className="textarea mono" style={{ minHeight: 260 }} value={jsonText} onChange={(e) => setJsonText(e.target.value)} />
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn btn-primary" onClick={() => formatJson(true)}>Beautify (2 spaces)</button>
              <button className="btn" onClick={() => formatJson(false)}>Minify</button>
              <button className="btn" onClick={() => copy(jsonText)}><Copy size={13} /> Copy</button>
            </div>
          </>
        )}

        {tab === 'base64' && (
          <>
            <textarea className="textarea mono" value={b64Input} onChange={(e) => setB64Input(e.target.value)} />
            <div className="row" style={{ margin: '12px 0' }}>
              <button className="btn btn-primary" onClick={() => doBase64('encode')}>Encode</button>
              <button className="btn" onClick={() => doBase64('decode')}>Decode</button>
              {b64Out && <button className="btn" onClick={() => copy(b64Out)}><Copy size={13} /> Copy Output</button>}
            </div>
            <textarea className="textarea mono" readOnly value={b64Out} placeholder="Result..." />
          </>
        )}

        {tab === 'url' && (
          <>
            <textarea className="textarea mono" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} />
            <div className="row" style={{ margin: '12px 0' }}>
              <button className="btn btn-primary" onClick={() => setUrlOut(encodeURIComponent(urlInput))}>Encode</button>
              <button className="btn" onClick={() => { try { setUrlOut(decodeURIComponent(urlInput)); } catch { notify('Invalid URI sequence'); } }}>Decode</button>
              {urlOut && <button className="btn" onClick={() => copy(urlOut)}><Copy size={13} /> Copy</button>}
            </div>
            <textarea className="textarea mono" readOnly value={urlOut} placeholder="Result..." />
          </>
        )}
      </div>
    </div>
  );
}
