import React, { useEffect, useMemo, useState } from 'react';
import { Download, Plus, Save, Trash2 } from 'lucide-react';
import { listDocuments, createDocument, updateDocument, deleteDocument } from '../api.js';

function renderMarkdown(md) {
  let html = md
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  html = html.replace(/```([\s\S]*?)```/g, '<pre style="background:var(--surface-2);padding:12px;border-radius:8px;overflow:auto;"><code>$1</code></pre>');
  html = html.replace(/^### (.*)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.*)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.*)$/gm, '<h1>$1</h1>');
  html = html.replace(/^> (.*)$/gm, '<blockquote style="border-left:3px solid var(--primary);padding-left:12px;color:var(--text-muted);">$1</blockquote>');
  html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
  html = html.replace(/`([^`]+)`/g, '<code style="background:var(--surface-2);padding:2px 5px;border-radius:4px;">$1</code>');
  html = html.replace(/^- (.*)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>');
  html = html.replace(/\n{2,}/g, '</p><p>');
  return `<p>${html}</p>`;
}

const SAMPLE = `# ToolSuite Notes

Write **bold**, *italic*, or \`inline code\` with live preview.

## Daily Checklist
- Merge & split PDFs locally
- Edit docs & spreadsheets offline
- Run fast local hashing & UUIDs

> 100% local & private — saved to your offline PostgreSQL database!
`;

export default function MarkdownEditor({ notify }) {
  const [notes, setNotes] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [title, setTitle] = useState('Untitled Note');
  const [text, setText] = useState(SAMPLE);
  const [saving, setSaving] = useState(false);

  const preview = useMemo(() => renderMarkdown(text), [text]);

  async function refresh(selectId) {
    try {
      const items = await listDocuments('markdown');
      setNotes(items);
      const targetId = selectId !== undefined ? selectId : activeId;
      const target = items.find((n) => n._id === targetId) || items[0];
      if (target) {
        setActiveId(target._id);
        setTitle(target.title);
        setText(typeof target.content === 'string' ? target.content : '');
      } else {
        setActiveId(null);
        setTitle('Untitled Note');
        setText('');
      }
    } catch {
      notify?.('Backend API unavailable — Markdown edits work locally in session.');
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function handleNew() {
    try {
      const created = await createDocument({
        title: 'Untitled Note',
        type: 'markdown',
        content: '# New Markdown Note\n\nStart writing locally...',
      });
      await refresh(created._id);
      notify?.('Created new Markdown note.');
    } catch (err) {
      notify?.('Create failed: ' + err.message);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      let savedId = activeId;
      if (activeId) {
        await updateDocument(activeId, { title, content: text });
      } else {
        const created = await createDocument({ title, type: 'markdown', content: text });
        savedId = created._id;
        setActiveId(savedId);
      }
      await refresh(savedId);
      notify?.('Markdown note saved!');
    } catch (err) {
      notify?.('Save failed: ' + err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id, e) {
    e.stopPropagation();
    try {
      await deleteDocument(id);
      const nextSelected = id === activeId ? null : activeId;
      if (id === activeId) setActiveId(null);
      await refresh(nextSelected);
      notify?.('Markdown note deleted.');
    } catch (err) {
      notify?.('Delete failed: ' + err.message);
    }
  }

  function download(ext) {
    const content = ext === 'md' ? text : `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${preview}</body></html>`;
    const blob = new Blob([content], { type: ext === 'md' ? 'text/markdown' : 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'notes').replace(/[^a-z0-9-_ ]/gi, '_')}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Markdown Editor</h1>
          <p className="page-desc">
            Split-pane Markdown editor saved to local PostgreSQL with live HTML preview and export.
          </p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => download('md')}><Download size={14} /> .MD</button>
          <button className="btn" onClick={() => download('html')}><Download size={14} /> .HTML</button>
          <button className="btn btn-primary" disabled={saving} onClick={handleSave}>
            <Save size={14} /> {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      <div className="doc-layout">
        <div className="card" style={{ padding: 12 }}>
          <button className="btn btn-primary" style={{ width: '100%', marginBottom: 10 }} onClick={handleNew}>
            <Plus size={15} /> New Markdown
          </button>
          <div className="doc-list">
            {notes.map((n) => (
              <div
                key={n._id}
                className={`doc-item ${activeId === n._id ? 'active' : ''}`}
                onClick={() => {
                  setActiveId(n._id);
                  setTitle(n.title);
                  setText(typeof n.content === 'string' ? n.content : '');
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {n.title}
                </span>
                <Trash2
                  size={13}
                  style={{ opacity: 0.6, flexShrink: 0 }}
                  onClick={(e) => handleDelete(n._id, e)}
                />
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card" style={{ padding: '12px 16px' }}>
            <input
              className="input"
              style={{ fontWeight: 700, fontSize: 16, border: 0, padding: 0 }}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Markdown note title"
            />
          </div>

          <div className="grid-2">
            <div className="card">
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
                MARKDOWN
              </div>
              <textarea
                className="textarea mono"
                style={{ minHeight: 420 }}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
            <div className="card">
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
                LIVE PREVIEW
              </div>
              <div
                style={{ minHeight: 420, lineHeight: 1.65 }}
                dangerouslySetInnerHTML={{ __html: preview }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
