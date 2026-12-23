import React, { useState } from 'react';
import { rustTextStats } from '../api.js';
import { Copy, Zap } from 'lucide-react';

function localStats(text) {
  const words = text.trim() ? text.trim().split(/\s+/) : [];
  const lines = text ? text.split(/\r?\n/).length : 0;
  const sentences = text.split(/[.!?]+/).filter((s) => s.trim()).length;
  return {
    chars: text.length,
    charsNoSpaces: text.replace(/\s+/g, '').length,
    words: words.length,
    lines,
    sentences,
    readingMinutes: Math.round((words.length / 200) * 100) / 100,
    bytes: new Blob([text]).size,
    topWords: [],
  };
}

export default function TextTools({ notify }) {
  const [text, setText] = useState(
    'ToolSuite runs 100% locally with offline PostgreSQL and a local compute engine.\nEdit text, clean duplicates, sort lines, and analyze word counts effortlessly.'
  );
  const [stats, setStats] = useState(localStats(text));
  const [engine, setEngine] = useState('instant-js');

  async function analyzeWithRust() {
    try {
      const data = await rustTextStats(text);
      setStats(data);
      setEngine('rust');
      notify('Analyzed with Rust engine (:8081)!');
    } catch {
      setStats(localStats(text));
      setEngine('instant-js');
      notify('Rust engine offline — used local JS analyzer.');
    }
  }

  function apply(fn, label) {
    const out = fn(text);
    setText(out);
    setStats(localStats(out));
    notify(label);
  }

  function copy() {
    navigator.clipboard.writeText(text);
    notify('Copied to clipboard!');
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Text &amp; Writing Tools</h1>
          <p className="page-desc">
            Word counter, case converter, duplicate remover, line sorter, and Rust-powered analytics.
          </p>
        </div>
        <span className={`badge ${engine === 'rust' ? 'rust' : ''}`}>
          Engine: {engine === 'rust' ? 'Rust (:8081)' : 'Browser JS'}
        </span>
      </div>

      <div className="grid-stats" style={{ marginBottom: 16 }}>
        <div className="stat-box"><div className="stat-value">{stats.words}</div><div className="stat-label">Words</div></div>
        <div className="stat-box"><div className="stat-value">{stats.chars}</div><div className="stat-label">Characters</div></div>
        <div className="stat-box"><div className="stat-value">{stats.charsNoSpaces}</div><div className="stat-label">No Spaces</div></div>
        <div className="stat-box"><div className="stat-value">{stats.lines}</div><div className="stat-label">Lines</div></div>
        <div className="stat-box"><div className="stat-value">{stats.sentences}</div><div className="stat-label">Sentences</div></div>
        <div className="stat-box"><div className="stat-value">{stats.readingMinutes}m</div><div className="stat-label">Read Time</div></div>
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 12 }}>
          <button className="btn btn-primary btn-sm" onClick={analyzeWithRust}>
            <Zap size={14} /> Analyze (Rust)
          </button>
          <button className="btn btn-sm" onClick={() => apply((t) => t.toUpperCase(), 'Converted to UPPERCASE')}>UPPERCASE</button>
          <button className="btn btn-sm" onClick={() => apply((t) => t.toLowerCase(), 'Converted to lowercase')}>lowercase</button>
          <button className="btn btn-sm" onClick={() => apply((t) => t.replace(/\b\w/g, (c) => c.toUpperCase()), 'Converted to Title Case')}>Title Case</button>
          <button className="btn btn-sm" onClick={() => apply((t) => [...new Set(t.split(/\r?\n/))].join('\n'), 'Removed duplicate lines')}>Dedupe Lines</button>
          <button className="btn btn-sm" onClick={() => apply((t) => t.split(/\r?\n/).sort().join('\n'), 'Sorted lines A-Z')}>Sort A-Z</button>
          <button className="btn btn-sm" onClick={() => apply((t) => t.replace(/[ \t]+/g, ' ').trim(), 'Trimmed extra spaces')}>Clean Spaces</button>
          <button className="btn btn-sm" onClick={copy}><Copy size={13} /> Copy</button>
        </div>

        <textarea
          className="textarea"
          style={{ minHeight: 240 }}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setStats(localStats(e.target.value));
          }}
        />

        {stats.topWords?.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
              TOP WORDS (RUST ENGINE)
            </div>
            <div className="row">
              {stats.topWords.map((w) => (
                <span key={w.word} className="badge rust">
                  {w.word} × {w.count}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
