import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutGrid, FileText, FileSpreadsheet, FileCode2, FileImage,
  Type, Terminal, QrCode, Search, Moon, Sun, Wrench, FileUp, Zap
} from 'lucide-react';
import { getHealth, getState, putState } from './api.js';
import PdfStudio from './tools/PdfStudio.jsx';
import DocsEditor from './tools/DocsEditor.jsx';
import SheetsEditor from './tools/SheetsEditor.jsx';
import MarkdownEditor from './tools/MarkdownEditor.jsx';
import ImageStudio from './tools/ImageStudio.jsx';
import TextTools from './tools/TextTools.jsx';
import DevRustTools from './tools/DevRustTools.jsx';
import EverydayTools from './tools/EverydayTools.jsx';

const TOOLS = [
  { id: 'pdf', group: 'Editors & Files', name: 'PDF Studio', desc: 'Merge, split, remove pages, rotate, watermark, page numbers & images to PDF.', icon: FileUp },
  { id: 'docs', group: 'Editors & Files', name: 'Docs Editor', desc: 'Rich text Word-style editor saved to local PostgreSQL with .doc/.html/PDF export.', icon: FileText },
  { id: 'sheets', group: 'Editors & Files', name: 'Sheets Editor', desc: 'Spreadsheet grid with =SUM, =AVG, =MIN, =MAX, =COUNT & CSV import/export.', icon: FileSpreadsheet },
  { id: 'markdown', group: 'Editors & Files', name: 'Markdown Editor', desc: 'Split-pane Markdown writer saved to local PostgreSQL with live HTML preview and export.', icon: FileCode2 },
  { id: 'image', group: 'Media & Text', name: 'Image Studio', desc: 'Resize, compress, rotate, flip, grayscale, watermark & convert PNG/JPG/WebP.', icon: FileImage },
  { id: 'text', group: 'Media & Text', name: 'Text & Writing', desc: 'Word counter, case converter, dedupe, sort lines & local text analytics.', icon: Type, rust: true },
  { id: 'dev', group: 'Utilities & Rust', name: 'Dev & Compute Tools', desc: 'SHA-256/FNV/CRC32 hashing, UUIDs, Base64, JSON formatter & URL encoder.', icon: Terminal, rust: true },
  { id: 'everyday', group: 'Utilities & Rust', name: 'Everyday Utilities', desc: 'QR codes, password generator, unit converter, EMI calculator & Pomodoro.', icon: QrCode, rust: true },
];

export default function App() {
  const [active, setActive] = useState('home');
  const [search, setSearch] = useState('');
  const [theme, setTheme] = useState(() => localStorage.getItem('toolsuite-theme') || 'light');
  const [toast, setToast] = useState('');
  const [health, setHealth] = useState({ api: 'checking', storage: '...', rust: 'checking' });
  const userToggledRef = useRef(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('toolsuite-theme', theme);
  }, [theme]);

  useEffect(() => {
    let mounted = true;
    async function hydratePreferences() {
      try {
        const res = await getState('preferences');
        if (!mounted || userToggledRef.current) return;
        const savedTheme = res?.found ? res?.value?.theme : null;
        if (savedTheme === 'light' || savedTheme === 'dark') {
          setTheme(savedTheme);
        }
      } catch {
        // Offline / localStorage fallback only
      }
    }
    hydratePreferences();
    return () => {
      mounted = false;
    };
  }, []);

  function toggleTheme() {
    userToggledRef.current = true;
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    putState('preferences', { theme: next }).catch(() => {});
  }

  useEffect(() => {
    let mounted = true;
    async function poll() {
      try {
        const h = await getHealth();
        if (!mounted) return;
        setHealth({
          api: 'online',
          storage: h.storage,
          rust: h.rust?.status === 'ok' ? 'online' : 'offline',
        });
      } catch {
        if (!mounted) return;
        setHealth({ api: 'offline', storage: 'offline', rust: 'offline' });
      }
    }
    poll();
    const id = setInterval(poll, 10000);
    return () => {
      mounted = false;
      clearInterval(id);
    };
  }, []);

  function notify(msg) {
    setToast(msg);
    clearTimeout(window.__tsToast);
    window.__tsToast = setTimeout(() => setToast(''), 2800);
  }

  const filtered = TOOLS.filter(
    (t) =>
      t.name.toLowerCase().includes(search.toLowerCase()) ||
      t.desc.toLowerCase().includes(search.toLowerCase())
  );

  const groups = ['Editors & Files', 'Media & Text', 'Utilities & Rust'];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand" onClick={() => setActive('home')}>
          <div className="brand-icon"><Wrench size={18} /></div>
          <div>
            <div className="brand-title">ToolSuite</div>
            <div className="brand-sub">100% Local • PostgreSQL</div>
          </div>
        </div>

        <div className="nav-section">
          <button className={`nav-item ${active === 'home' ? 'active' : ''}`} onClick={() => setActive('home')}>
            <LayoutGrid size={16} /> All Tools
          </button>
        </div>

        {groups.map((g) => (
          <div className="nav-section" key={g}>
            <div className="nav-label">{g}</div>
            {TOOLS.filter((t) => t.group === g).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  className={`nav-item ${active === t.id ? 'active' : ''}`}
                  onClick={() => setActive(t.id)}
                >
                  <Icon size={16} />
                  <span style={{ flex: 1 }}>{t.name}</span>
                  {t.rust && <Zap size={12} style={{ color: 'var(--rust)' }} />}
                </button>
              );
            })}
          </div>
        ))}

        <div className="sidebar-footer">
          <div className="status-row">
            <span><span className={`dot ${health.api === 'online' ? 'ok' : 'off'}`} />Express API</span>
            <span>{health.api}</span>
          </div>
          <div className="status-row">
            <span><span className={`dot ${health.storage === 'postgresql' ? 'ok' : 'off'}`} />Database</span>
            <span>{health.storage}</span>
          </div>
          <div className="status-row">
            <span><span className={`dot ${health.rust === 'online' ? 'ok' : 'warn'}`} />Compute Engine</span>
            <span>{health.rust}</span>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="search-box">
            <Search size={15} style={{ color: 'var(--text-muted)' }} />
            <input
              placeholder="Search PDF, Docs, Sheets, QR, Hash..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (active !== 'home') setActive('home');
              }}
            />
          </div>
          <button
            className="btn btn-sm"
            onClick={toggleTheme}
          >
            {theme === 'light' ? <><Moon size={14} /> Dark</> : <><Sun size={14} /> Light</>}
          </button>
        </header>

        <main className="content">
          {active === 'home' && (
            <>
              <div className="hero">
                <h1>Your everyday tools &amp; offline editors.</h1>
                <p>
                  Built with React, Express, offline PostgreSQL, and a local compute engine —
                  100% private on localhost with zero external requests or AI API keys.
                </p>
                <div className="hero-pills">
                  <span className="hero-pill">React + Vite</span>
                  <span className="hero-pill">Express + PostgreSQL</span>
                  <span className="hero-pill">Local Compute Engine</span>
                  <span className="hero-pill">100% Offline Privacy</span>
                </div>
              </div>

              <div className="grid-cards">
                {filtered.map((t) => {
                  const Icon = t.icon;
                  return (
                    <div key={t.id} className="tool-card" onClick={() => setActive(t.id)}>
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <div className={`tool-card-icon ${t.rust ? 'rust' : ''}`}>
                          <Icon size={20} />
                        </div>
                        {t.rust && <span className="badge rust"><Zap size={10} /> Rust</span>}
                      </div>
                      <h3>{t.name}</h3>
                      <p>{t.desc}</p>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {active === 'pdf' && <PdfStudio notify={notify} />}
          {active === 'docs' && <DocsEditor notify={notify} />}
          {active === 'sheets' && <SheetsEditor notify={notify} />}
          {active === 'markdown' && <MarkdownEditor notify={notify} />}
          {active === 'image' && <ImageStudio notify={notify} />}
          {active === 'text' && <TextTools notify={notify} />}
          {active === 'dev' && <DevRustTools notify={notify} />}
          {active === 'everyday' && <EverydayTools notify={notify} />}
        </main>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
